import { backupName, backupOverdueDays, backupText, parseBackup, summary } from "./backup.js";
import { Contracts, removeAdjustment, removeContract, saveAdjustment, saveContract } from "./contracts.js";
import * as days from "./days.js";
import * as off from "./daysoff.js";
import * as db from "./db.js";
import { field, h, icon, message, sheet, swatch } from "./dom.js";
import { formatHours, parseHours, parseNumber } from "./hours.js";
import { installPage } from "./install.js";
import * as iv from "./intervals.js";
import { RuleError } from "./model.js";
import * as pr from "./projects.js";
import * as rp from "./reports.js";
import * as t from "./time.js";
import { Version } from "./version.js";
const view = document.getElementById("view");
const tabs = document.getElementById("tabs");
const notices = document.getElementById("notices");
let state;
let page = "today";
let pastDay = null; // open on the Today page instead of today
let period = "month";
let reportDate = null; // in the period shown; null: the current one
let offMonth = null; // a date in the month of the Days off page; null: this one
let offKind = "vacation"; // what a tap there marks
let offHalf = false;
let errorText = "";
let errorTimer;
let applyUpdate = null;
let storageSafe = null;
// --- Changing data ---------------------------------------------------------
async function save(rule) {
    state = await db.change(rule);
    render();
}
// For buttons on the page itself: an error goes to the top of the page. Taps
// while the previous one is being saved are dropped.
let saving = false;
async function tap(action) {
    if (saving)
        return;
    saving = true;
    try {
        await action();
    }
    catch (e) {
        showError(message(e));
    }
    finally {
        saving = false;
    }
}
// The tasks text as typed, until it is saved: 1 s after typing stops, when
// the field loses focus and when the page or the app is left.
const drafts = new Map();
let draftTimer;
// Leaves the page as it is, so the keyboard and the cursor stay.
async function saveDrafts() {
    clearTimeout(draftTimer);
    const unsaved = [...drafts];
    if (unsaved.length === 0)
        return;
    const now = t.nowLocal();
    state = await db.change(data => unsaved.reduce((d, [date, text]) => days.setTasksText(d, date, text, now), data));
    for (const [date, text] of unsaved) {
        if (drafts.get(date) === text)
            drafts.delete(date);
    }
}
const autosave = () => void saveDrafts().catch((e) => showError(message(e)));
const isTyping = () => document.activeElement?.id === "tasks";
function showError(text) {
    errorText = text;
    clearTimeout(errorTimer);
    errorTimer = setTimeout(() => { errorText = ""; renderNotices(); }, 6000);
    renderNotices();
}
// --- Today -----------------------------------------------------------------
const clock = (secs) => {
    const two = (n) => String(n).padStart(2, "0");
    return `${Math.floor(secs / 3600)}:${two(Math.floor(secs / 60) % 60)}:${two(secs % 60)}`;
};
// With the year if it is not this one.
const dayText = (d) => t.dateText(d) + (d.slice(0, 4) === t.nowLocal().slice(0, 4) ? "" : ` ${d.slice(0, 4)}`);
const isToday = (d) => d === iv.workDay(state.data.intervals, t.nowLocal());
function shown(now) {
    const rows = state.data.intervals;
    const date = iv.workDay(rows, now);
    const today = iv.forDate(rows, date);
    return { date, today, stale: iv.staleInterval(rows, now), worked: iv.workedMinutes(today, now) };
}
function openDay(date) {
    pastDay = isToday(date) ? null : date;
    render();
    scrollTo(0, 0);
}
// The title, the date (tap to choose another) and the arrows.
function dayHeader(date, current) {
    const ago = t.daysBetween(date, current);
    const arrow = (shape, label, days) => h("button", { class: "arrow", label, disabled: days > ago, onclick: () => openDay(t.addDays(date, days)) }, icon(shape));
    return h("header", { class: "day" }, h("div", {}, h("h1", {}, ago === 0 ? "Today" : ago === 1 ? "Yesterday" : `${ago} days ago`), h("button", { class: "link date", label: `${dayText(date)}. Choose a day`, onclick: () => daySheet(date) }, dayText(date))), arrow("previous", "Previous day", -1), arrow("next", "Next day", 1));
}
function daySheet(date) {
    const current = iv.workDay(state.data.intervals, t.nowLocal());
    const input = h("input", { type: "date", value: date, max: current });
    sheet("Choose a day", [field("Date", input)], [{
            text: "Open", kind: "primary",
            run: () => {
                if (!t.isLocalDate(input.value))
                    throw new RuleError("Choose a date");
                if (input.value > current)
                    throw new RuleError("Days after today cannot be opened");
                openDay(input.value);
            },
        }]);
}
function pastDayPage(date, now) {
    const rows = iv.forDate(state.data.intervals, date);
    const stale = iv.staleInterval(state.data.intervals, now);
    const worked = iv.workedMinutes(rows, now);
    return [
        dayHeader(date, iv.workDay(state.data.intervals, now)),
        h("section", { class: "clock past" }, h("output", {}, `${formatHours(worked)} h`), h("p", {}, rows.some(w => w.end === null) ? "Still counting: Pause was forgotten" : "Worked")),
        // Until it has an end, nothing can be added after it.
        stale && stale.workDate <= date ? h("section", {}, hint(`Pause was forgotten on ${dayText(stale.workDate)}.`), h("button", { class: "primary wide", onclick: () => intervalSheet(stale) }, "Set the missing end time")) : null,
        section("Intervals", ["Add", () => addSheet(date)], timeline(rows, date)),
        section("Tasks", null, [tasksField(date)]),
        section("Projects", ["Add", () => tagSheet(date)], projectHours(date, worked)),
    ].filter(e => e !== null);
}
function todayPage(now) {
    const { date, today, stale, worked } = shown(now);
    const isRunning = today.some(w => w.end === null);
    const status = stale ? `Still running from ${dayText(stale.workDate)}`
        : isRunning ? (iv.running(today).remote ? "Logging, remote" : "Logging") : today.length ? "Paused" : "Not started";
    const [shape, label] = stale ? ["attention", "Set the missing end time"]
        : isRunning ? ["pause", "Pause"] : ["play", "Play"];
    const press = () => {
        if (stale)
            intervalSheet(stale);
        else
            void tap(() => save(d => (isRunning ? iv.pause : iv.play)(d, t.nowLocal())));
    };
    return [
        dayHeader(date, date),
        h("section", { class: "clock" + (isRunning ? " running" : "") }, h("output", { id: "clock" }, clock(iv.workedSeconds(today, now))), h("button", { class: "play", label, onclick: press }, icon(shape)), h("p", { id: "status" }, status), stale ? h("p", { class: "hint" }, "Pause was forgotten. Tap the button to set when that work ended.") : null),
        section("Intervals", ["Add", () => addSheet(date)], timeline(today, date)),
        section("Tasks", null, [tasksField(date)]),
        section("Projects", ["Add", () => tagSheet(date)], projectHours(date, worked)),
    ];
}
function section(title, action, body) {
    return h("section", {}, h("div", { class: "heading" }, h("h2", {}, title), action && h("button", { class: "link", label: `${action[0]}: ${title}`, onclick: action[1] }, action[0])), ...body);
}
const hint = (text) => h("p", { class: "hint" }, text);
function timeline(today, date) {
    if (today.length === 0)
        return [hint(isToday(date) ? "Nothing logged yet. Tap play when you start working." : "Nothing logged on this day.")];
    const rows = [];
    today.forEach((w, i) => {
        const pause = iv.breakMinutes(today[i - 1], w);
        if (pause > 0)
            rows.push(h("li", { class: "break" }, `Break, ${pause} min`));
        const times = `${t.timeText(w.start, date)} – ${w.end ? t.timeText(w.end, date) : "now"}`;
        rows.push(h("li", { class: "interval" }, h("button", { class: "row", onclick: () => intervalSheet(w) }, h("span", {}, times), h("span", { class: "value" }, w.end ? `${formatHours(iv.workedMinutes([w], w.end))} h` : "running")), h("button", { class: "remote", label: `Remote work: ${times}`, "aria-pressed": String(w.remote),
            onclick: () => void tap(() => save(d => iv.setRemote(d, w.id, !w.remote, t.nowLocal()))) }, icon("home"))));
    });
    const stale = iv.staleInterval(today, t.nowLocal());
    return [
        h("ul", { class: "card" }, ...rows),
        h("div", { class: "below" }, hint("The house marks remote work."), stale ? null : h("button", { onclick: () => void tap(() => save(d => iv.addLunch(d, date, t.nowLocal()))) }, "+1 h lunch")),
    ];
}
function tasksField(date) {
    const input = h("textarea", { id: "tasks", rows: "3", label: "Tasks", placeholder: "What did you work on?" });
    input.value = drafts.get(date) ?? days.tasksText(state.data, date);
    input.addEventListener("input", () => {
        drafts.set(date, input.value);
        clearTimeout(draftTimer);
        draftTimer = setTimeout(autosave, 1000);
        fitText(input);
    });
    input.addEventListener("blur", autosave);
    return input;
}
// Grows with the text. It shrinks only when drawn again, as that would make
// the page jump while typing.
function fitText(input) {
    if (input.scrollHeight > input.clientHeight)
        input.style.height = `${input.scrollHeight + input.offsetHeight - input.clientHeight}px`;
}
function projectHours(date, worked) {
    const rows = pr.dayAllocations(state.data, date);
    const untagged = worked - pr.taggedMinutes(state.data, date);
    const step = (id, delta) => void tap(() => save(d => {
        const now = t.nowLocal();
        return pr.stepHours(d, date, id, delta, iv.workedMinutes(iv.forDate(d.intervals, date), now), now);
    }));
    const text = untagged > 0 ? `Untagged ${formatHours(untagged)} h of ${formatHours(worked)} h worked`
        : untagged < 0 ? `Tagged ${formatHours(-untagged)} h more than worked`
            : worked > 0 ? "All worked time tagged" : "";
    if (rows.length === 0)
        return [hint(text || "Add a project to divide the day's hours between projects.")];
    return [
        h("ul", { class: "card" }, ...rows.map(({ row, project }) => h("li", { class: "stepper" }, swatch(project.color), h("span", { class: "name" }, project.name), h("button", { class: "step", label: `Less: ${project.name}`, disabled: row.minutes === 0,
            onclick: () => step(project.id, -30) }, "−"), h("button", { class: "hours", label: `Hours: ${project.name}`,
            onclick: () => hoursSheet(date, project, row.minutes) }, formatHours(row.minutes)), h("button", { class: "step", label: `More: ${project.name}`, disabled: untagged <= 0,
            onclick: () => step(project.id, 30) }, "+")))),
        h("p", { class: untagged < 0 ? "hint error" : "hint" }, text),
    ];
}
const timeInput = (value) => h("input", { type: "time", value });
function picked(input) {
    // iOS can clear a time input.
    if (!/^\d\d:\d\d/.test(input.value))
        throw new RuleError("Set both times");
    return input.value.slice(0, 5);
}
function intervalSheet(w) {
    const from = timeInput(t.hhmm(w.start));
    // A running interval has no end to change, unless Pause was forgotten.
    const forgotten = iv.staleInterval(state.data.intervals, t.nowLocal())?.id === w.id;
    const to = w.end || forgotten ? timeInput(w.end ? t.hhmm(w.end) : "") : null;
    const length = h("p", { class: "hint" });
    const range = () => {
        const start = t.at(w.workDate, picked(from));
        if (!to)
            return [start, null];
        const end = picked(to);
        // An untouched end keeps its date, too.
        return [start, w.end && t.hhmm(w.end) === end ? w.end : iv.endFor(start, end, t.nowLocal())];
    };
    const showLength = () => {
        let text = to ? "" : "Still running.";
        if (to && from.value && to.value) {
            const [start, end] = range();
            const mins = Math.floor(t.secsBetween(start, end) / 60);
            if (mins > 0)
                text = `${formatHours(mins)} h` + (t.dateOf(end) > w.workDate ? `, ends on ${t.dateText(t.dateOf(end))}` : "");
        }
        length.textContent = text;
    };
    from.addEventListener("input", showLength);
    to?.addEventListener("input", showLength);
    showLength();
    sheet(forgotten ? `Work on ${dayText(w.workDate)}` : "Edit interval", [h("div", { class: "pair" }, field("Start", from), to && field("End", to)), length], [
        { text: "Save", kind: "primary",
            run: () => {
                const [start, end] = range();
                return save(d => iv.setRange(d, w.id, start, end, t.nowLocal()));
            } },
        { text: "Delete interval", kind: "danger",
            run: () => confirmSheet("Delete this interval?", `${dayText(w.workDate)}, ${t.hhmm(w.start)} – ${w.end ? t.hhmm(w.end) : "now"}. This cannot be undone.`, "Delete", () => save(d => iv.remove(d, w.id))) },
    ]);
}
function confirmSheet(title, text, button, run) {
    sheet(title, [h("p", {}, text)], [{ text: button, kind: "danger", run }]);
}
function addSheet(date) {
    const dayMin = new Contracts(state.data.contracts).at(date)?.dayLengthMin;
    const [from, to] = iv.suggestNew(state.data.intervals, date, t.nowLocal(), dayMin).map(timeInput);
    sheet("Add interval", [isToday(date) ? null : h("p", {}, dayText(date)), h("div", { class: "pair" }, field("Start", from), field("End", to))], [
        { text: "Add", kind: "primary",
            run: () => {
                const [a, b] = [picked(from), picked(to)];
                return save(d => iv.addInterval(d, date, a, b, t.nowLocal()));
            } },
    ]);
}
function tagSheet(date) {
    const tagged = new Set(pr.dayAllocations(state.data, date).map(a => a.project.id));
    const free = pr.projectsWith(state.data, "active").filter(p => !tagged.has(p.id));
    if (free.length === 0) {
        projectSheet(null, name => save(d => {
            const p = d.projects.find(x => x.name === name);
            return pr.tagProject(d, date, p.id, t.nowLocal());
        }));
        return;
    }
    const list = h("div", { class: "choices" }, ...free.map(p => h("button", {
        type: "button", class: "row",
        onclick: () => {
            list.closest("dialog").close();
            void tap(() => save(d => pr.tagProject(d, date, p.id, t.nowLocal())));
        },
    }, swatch(p.color), h("span", { class: "name" }, p.name), p.code && h("span", { class: "value" }, p.code))));
    sheet(isToday(date) ? "Add a project to today" : `Add a project to ${dayText(date)}`, [list], [{
            text: "New project",
            run: () => projectSheet(null, name => save(d => pr.tagProject(d, date, d.projects.find(x => x.name === name).id, t.nowLocal()))),
        }]);
}
function hoursSheet(date, project, minutes) {
    const input = h("input", { type: "text", inputmode: "decimal", autocomplete: "off", autofocus: true,
        placeholder: formatHours(minutes) });
    sheet(project.name, [field(`Hours ${isToday(date) ? "today" : `on ${dayText(date)}`}, as 7.5 or 7,5`, input)], [
        { text: "Save", kind: "primary",
            run: () => {
                if (input.value.trim() === "")
                    return; // left empty: as it was
                const wanted = parseHours(input.value);
                if (wanted === null)
                    throw new RuleError(`"${input.value.trim()}" is not a number of hours (use 7.5, 7,5 or 7:30)`);
                return save(d => {
                    const now = t.nowLocal();
                    return pr.setHours(d, date, project.id, wanted, iv.workedMinutes(iv.forDate(d.intervals, date), now), now);
                });
            } },
        { text: isToday(date) ? "Remove from today" : "Remove from this day", kind: "danger",
            run: () => save(d => pr.untagProject(d, date, project.id)) },
    ]);
}
// --- Reports ---------------------------------------------------------------
const Dot = " · ";
const hoursText = (minutes) => `${formatHours(minutes)} h`;
const daysNumber = (days) => rp.daysText(Math.round(days * 10) / 10);
const daysText = (days) => {
    const text = daysNumber(days);
    return `${text} ${text === "1" ? "day" : "days"}`;
};
function reportsPage(now) {
    const today = iv.workDay(state.data.intervals, now);
    const date = reportDate ?? today;
    const range = t.rangeOf(period, date);
    const report = rp.buildReport(state.data, range, now);
    const open = (next, d) => {
        const r = t.rangeOf(next, d);
        period = next;
        reportDate = r.first <= today && today <= r.last ? null : d;
        render();
    };
    const arrow = (shape, label, forward) => h("button", { class: "arrow", label, disabled: forward && range.last >= today,
        onclick: () => open(period, rp.step(period, date, forward)) }, icon(shape));
    const short = (d) => t.dayMonth(d).replace(/ (...).*/, " $1");
    const name = rp.periodText(period, date);
    const has = report.days.length > 0;
    return [
        h("header", {}, h("h1", {}, "Reports")),
        h("div", { class: "periods" }, ...["week", "month", "year"].map(p => 
        // From a past period to the one its first day is in.
        h("button", { "aria-pressed": String(p === period), onclick: () => open(p, reportDate ? range.first : today) }, p[0].toUpperCase() + p.slice(1)))),
        h("div", { class: "period" }, arrow("previous", `Previous ${period}`, false), h("div", {}, h("h2", {}, name), period === "week" && hint(`${short(range.first)} – ${short(range.last)} ${range.last.slice(0, 4)}`)), arrow("next", `Next ${period}`, true)),
        h("section", { class: "clock past" }, h("output", {}, hoursText(report.workedMinutes)), h("p", {}, `Worked on ${daysText(report.daysWorked)}`), report.remoteMinutes > 0 ? hint(`Remote ${hoursText(report.remoteMinutes)}${Dot}${daysText(report.remoteDays)}`) : null),
        has ? section("Projects", null, projectTotals(report)) : hint(`Nothing logged in this ${period}.`),
        has ? section(period === "year" ? "Months" : "Days", null, [period === "year" ? monthList(report, m => { open("month", m); scrollTo(0, 0); }) : dayList(report)]) : null,
        has ? h("button", { class: "wide", onclick: () => csvSheet(report, name, rp.periodName(period, date)) }, "Save as CSV") : null,
    ].filter(e => e !== null);
}
function projectTotals(report) {
    const row = (color, name, minutes, days, archived) => h("li", { class: "total" }, swatch(color), h("div", {}, h("span", { class: "name" }, name), hint(`${daysText(days)}${archived ? `${Dot}archived` : ""}`)), h("div", { class: "value" }, h("b", {}, hoursText(minutes)), report.workedMinutes > 0 ? hint(`${rp.percentText(minutes, report.workedMinutes)} %`) : null));
    const rows = report.projects.map(p => row(p.project.color, p.project.name, p.minutes, p.days, p.project.status === "archived"));
    if (report.untaggedMinutes > 0)
        rows.push(row("transparent", "Untagged", report.untaggedMinutes, report.untaggedDays, false));
    return [
        rows.length > 0 ? h("ul", { class: "card" }, ...rows) : hint("No project hours."),
        report.overMinutes > 0
            ? h("p", { class: "hint error" }, `Some days have more project hours than worked time, ${hoursText(report.overMinutes)} in all.`)
            : null,
    ].filter(e => e !== null);
}
const projectsText = (projects) => projects.map(p => `${p.project.name} ${formatHours(p.minutes)}`).join(Dot);
// Newest first. A tap opens the day.
function dayList(report) {
    return h("ul", { class: "card" }, ...[...report.days].reverse().map(d => {
        const times = d.start && `${t.timeText(d.start, d.date)} – ${d.end ? t.timeText(d.end, d.date) : "running"}`;
        const remote = d.remoteMinutes === 0 ? ""
            : d.remoteMinutes < d.workedMinutes ? `Remote ${hoursText(d.remoteMinutes)}` : "Remote";
        return entry(t.dateText(d.date), d.start ? hoursText(d.workedMinutes) : "", [[times, remote].filter(Boolean).join(Dot), projectsText(d.projects)], d.tasks, () => { page = "today"; openDay(d.date); });
    }));
}
function monthList(report, open) {
    return h("ul", { class: "card" }, ...[...report.months].reverse().map(m => entry(rp.periodText("month", m.first).split(" ")[0], hoursText(m.workedMinutes), [`Worked on ${daysText(m.daysWorked)}${m.remoteMinutes > 0 ? `${Dot}Remote ${daysText(m.remoteDays)}` : ""}`,
        projectsText(m.projects)], "", () => open(m.first))));
}
function entry(title, value, lines, tasks, onclick) {
    return h("li", {}, h("button", { class: "row entry", onclick }, h("span", { class: "title" }, h("span", {}, title), h("span", { class: "value" }, value)), ...lines.filter(Boolean).map(l => h("span", { class: "hint" }, l)), tasks && h("span", { class: "hint tasks" }, tasks)));
}
function csvSheet(report, name, fileName) {
    const comma = h("input", { type: "checkbox", checked: true });
    const file = (what, text) => () => shareFile(new File([text(report, comma.checked ? "," : ".")], `logline-${what}-${fileName}.csv`, { type: "text/csv" }));
    sheet("Save as CSV", [
        h("p", {}, `${name}, for a spreadsheet: every day with its times, project hours and tasks, or the totals of each project.`),
        h("label", { class: "check" }, comma, "Decimal comma (7,5)"),
    ], [
        { text: "Days", kind: "primary", run: file("days", rp.daysCsv) },
        { text: "Projects", kind: "primary", run: file("projects", rp.projectsCsv) },
    ]);
}
// --- Days off --------------------------------------------------------------
const Kinds = [["vacation", "Vacation"], ["sick", "Sick"], ["other", "Other"]];
const kindText = (kind) => Kinds.find(([k]) => k === kind)[1];
function daysOffPage(now) {
    const today = iv.workDay(state.data.intervals, now);
    const month = t.rangeOf("month", offMonth ?? today);
    const open = (d) => { offMonth = d; render(); };
    const arrow = (shape, label, forward) => h("button", { class: "arrow", label, onclick: () => open(rp.step("month", month.first, forward)) }, icon(shape));
    const half = h("input", { type: "checkbox", checked: offHalf });
    half.addEventListener("change", () => { offHalf = half.checked; });
    const isNow = month.first <= today && today <= month.last;
    return [
        h("header", {}, h("h1", {}, "Days off")),
        h("div", { class: "period" }, arrow("previous", "Previous month", false), h("h2", {}, rp.periodText("month", month.first)), arrow("next", "Next month", true)),
        h("div", { class: "periods" }, ...Kinds.map(([kind, text]) => h("button", { class: `kind ${kind}`, "aria-pressed": String(kind === offKind),
            onclick: () => { offKind = kind; render(); } }, text))),
        h("label", { class: "check" }, half, "Half days"),
        monthGrid(month, today),
        hint("Tap a day to mark it, again to remove the mark. Paler days are planned."),
        ...monthFigures(month.first, today),
        isNow ? null : h("button", { class: "wide", onclick: () => open(null) }, "This month"),
        h("button", { class: "wide", onclick: () => show("contract") }, "Contract"),
    ].filter(e => e !== null);
}
function monthGrid(month, today) {
    const marks = new Map();
    for (const a of state.data.daysOff)
        marks.set(a.workDate, [...(marks.get(a.workDate) ?? []), a]);
    const cells = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(d => h("span", { class: "head" }, d));
    // Always six weeks, so that the text below stays put.
    for (let i = 0; i < 42; ++i) {
        const d = t.addDays(t.monday(month.first), i);
        const monday = t.monday(d);
        if (d === monday)
            cells.push(h("span", { class: "head" }, monday <= month.last ? String(t.isoWeek(d).week) : ""));
        if (d < month.first || d > month.last) {
            cells.push(h("span"));
            continue;
        }
        const own = marks.get(d) ?? [];
        const working = off.Calendar.isWorkingDay(d);
        const what = own.map(a => `${a.fraction < 1 ? "half a day " : ""}${kindText(a.kind)}`);
        cells.push(h("button", {
            class: `cell${working ? "" : " free"}${d === today ? " now" : ""}`,
            label: [t.dateText(d), ...what].join(", "), "aria-pressed": String(own.length > 0),
            disabled: !working && own.length === 0, // can only be cleared
            // Not tap(): days are marked quickly one after another, and each
            // change is a transaction of its own.
            onclick: () => void save(data => off.toggleDayOff(data, d, offKind, offHalf ? 0.5 : 1, t.nowLocal()))
                .catch((e) => showError(message(e))),
        }, ...own.map(a => h("i", { class: `${a.kind}${a.fraction < 1 ? " half" : ""}${d > today ? " planned" : ""}` })), h("span", {}, String(Number(d.slice(8))))));
    }
    return h("div", { class: "month" }, ...cells);
}
function monthFigures(month, today) {
    const s = off.monthSummary(state.data, month, today);
    const year = s.year.map(k => `${kindText(k.kind)} ${daysText(k.days)}`
        + (k.planned > 0 ? ` (${daysNumber(k.planned)} planned)` : ""));
    const figures = [
        h("p", {}, (s.targetMin === null ? "No contract" : `Target ${hoursText(s.targetMin)}`)
            + `${Dot}${s.workingDays} working days${s.daysOff > 0 ? `, ${daysNumber(s.daysOff)} off` : ""}`),
        h("p", {}, `${month.slice(0, 4)}: ${year.join(Dot) || "no days off"}`),
    ];
    if (s.leave) {
        const { left, allowance, leaveYear } = s.leave;
        figures.push(h("p", { class: Math.round(left * 10) < 0 ? "error" : "" }, allowance === null
            ? `Leave left ${daysText(left)}`
            : `Vacation left ${daysNumber(left)} of ${daysText(allowance)}${Dot}${withYear(leaveYear.first)} – ${withYear(leaveYear.last)}`));
    }
    return figures;
}
// --- Contract --------------------------------------------------------------
const contractText = (c) => [
    c.kind === "annual" ? `Annual working time, ${hoursText(c.annualMin)} a year`
        : `Regular working hours, ${c.percent} % of full time`,
    `full day ${hoursText(c.dayLengthMin)}`,
    c.vacationDays > 0 && `${daysText(c.vacationDays)} of vacation`,
    !c.carry && "balance not carried over",
].filter(Boolean).join(Dot);
const withYear = (d) => `${t.dayMonth(d)} ${d.slice(0, 4)}`;
function contractPage() {
    const contracts = new Contracts(state.data.contracts);
    const periods = [...state.data.contracts].sort((a, b) => (a.start < b.start ? 1 : -1));
    const adjustments = [...state.data.adjustments].sort((a, b) => (a.workDate < b.workDate ? 1 : -1));
    return [
        h("header", { class: "day" }, h("button", { class: "arrow", label: "Back", onclick: () => show(hasDaysOff() ? "daysoff" : "backup") }, icon("previous")), h("div", {}, h("h1", {}, "Contract"))),
        section("Contracts", ["Add", () => contractSheet(null)], [
            periods.length ? h("ul", { class: "card" }, ...periods.map(c => entry(`From ${withYear(c.start)}`, "", [contractText(c)], "", () => contractSheet(c)))) : hint("No contract yet."),
            hint("A contract lasts until the next one starts. If yours changes, add a new one instead of changing the old."),
        ]),
        periods.length + adjustments.length === 0 ? null
            : section("Balance adjustments", ["Add", () => adjustmentSheet(null)], [
                adjustments.length ? h("ul", { class: "card" }, ...adjustments.map(a => entry(withYear(a.workDate), signed(a.minutes), [a.note, contracts.at(a.workDate)?.carry ? "" : "Not in the balance: no contract that is carried over on this day"], "", () => adjustmentSheet(a)))) : null,
                hint("Hours paid out, written off or corrected. For hours you already have when you start, add them on the contract's first day."),
                hint("The balance itself is not shown yet; it comes in a later version."),
            ].filter(e => e !== null)),
    ].filter(e => e !== null);
}
const signed = (minutes) => (minutes > 0 ? "+" : "") + hoursText(minutes);
const numberInput = (value) => h("input", { type: "text", inputmode: "decimal", autocomplete: "off", value });
// Two choices; read .value.
function choice(name, title, options, current) {
    const inputs = options.map(([value]) => h("input", { type: "radio", name, value, checked: value === current }));
    return {
        element: h("fieldset", { class: "options" }, h("legend", {}, title), ...options.map(([, text], i) => h("label", { class: "check" }, inputs[i], text))),
        get value() { return inputs.find(i => i.checked).value; },
    };
}
function hoursFrom(input, what) {
    const minutes = parseHours(input.value);
    if (minutes === null)
        throw new RuleError(input.value.trim() === "" ? `Give ${what}` : `"${input.value.trim()}" is not a number of hours (use 7.5, 7,5 or 7:30)`);
    return minutes;
}
function numberFrom(input, what) {
    const n = parseNumber(input.value);
    if (n === null)
        throw new RuleError(input.value.trim() === "" ? `Give ${what}` : `"${input.value.trim()}" is not a number`);
    return n;
}
// Adds (c null) or changes a contract. Its figures are never suggested: they
// differ from one contract to another.
function contractSheet(c) {
    const start = h("input", { type: "date", value: c?.start ?? "" });
    const kind = choice("kind", "Kind", [["annual", "Annual working time: a total for the year"],
        ["daily", "Regular working hours: the same on every working day"]], c?.kind ?? "annual");
    const annual = numberInput(c?.kind === "annual" ? formatHours(c.annualMin) : "");
    const percent = numberInput(c?.kind === "daily" ? String(c.percent) : "100");
    const day = numberInput(c ? formatHours(c.dayLengthMin) : "");
    const vacation = numberInput(c?.vacationDays ? String(c.vacationDays) : "");
    const carry = h("input", { type: "checkbox", checked: c?.carry ?? true });
    const annualField = field("Hours a year", annual);
    const percentField = field("% of full time", percent);
    const vacationField = field("Vacation, working days from 1 April to 31 March (optional)", vacation);
    const showKind = () => {
        const daily = kind.value === "daily";
        annualField.hidden = daily;
        percentField.hidden = vacationField.hidden = !daily;
    };
    kind.element.addEventListener("change", showKind);
    showKind();
    const actions = [{
            text: c ? "Save" : "Add", kind: "primary",
            run: () => {
                const daily = kind.value === "daily";
                if (!start.value)
                    throw new RuleError("Choose the day the contract starts");
                const period = {
                    start: start.value, kind: daily ? "daily" : "annual",
                    annualMin: daily ? 0 : hoursFrom(annual, "the hours a year"),
                    percent: daily ? numberFrom(percent, "the percentage") : 100,
                    dayLengthMin: hoursFrom(day, "the length of a full day"),
                    vacationDays: daily && vacation.value.trim() !== "" ? numberFrom(vacation, "the vacation days") : 0,
                    carry: carry.checked,
                };
                return save(d => saveContract(d, c?.id ?? null, period, t.nowLocal()));
            },
        }];
    if (c)
        actions.push({ text: "Delete contract", kind: "danger",
            run: () => confirmSheet("Delete this contract?", `From ${withYear(c.start)}. Logged hours and days off stay.`, "Delete", () => save(d => removeContract(d, c.id))) });
    sheet(c ? "Change contract" : "New contract", [
        field("Starts", start), kind.element, annualField, percentField,
        field("Length of a full day, hours", day), vacationField,
        h("label", { class: "check" }, carry, "Carry the balance over to the next year and contract"),
    ], actions);
}
function adjustmentSheet(a) {
    const date = h("input", { type: "date", value: a?.workDate ?? t.dateOf(t.nowLocal()) });
    const sign = choice("sign", "Balance", [["-", "Take hours off"], ["+", "Add hours"]], a && a.minutes > 0 ? "+" : "-");
    const hours = numberInput(a ? formatHours(Math.abs(a.minutes)) : "");
    const note = h("input", { type: "text", autocomplete: "off", maxlength: "200", value: a?.note ?? "" });
    const actions = [{
            text: a ? "Save" : "Add", kind: "primary",
            run: () => {
                const minutes = hoursFrom(hours, "the hours") * (sign.value === "+" ? 1 : -1);
                return save(d => saveAdjustment(d, a?.id ?? null, date.value, minutes, note.value, t.nowLocal()));
            },
        }];
    if (a)
        actions.push({ text: "Delete adjustment", kind: "danger",
            run: () => confirmSheet("Delete this adjustment?", `${withYear(a.workDate)}, ${signed(a.minutes)}. This cannot be undone.`, "Delete", () => save(d => removeAdjustment(d, a.id))) });
    sheet(a ? "Change adjustment" : "New adjustment", [field("Date", date), sign.element, field("Hours", hours), field("Note, such as paid out (optional)", note)], actions);
}
// --- Projects --------------------------------------------------------------
function projectsPage() {
    const active = pr.projectsWith(state.data, "active");
    const archived = pr.projectsWith(state.data, "archived");
    const list = (projects) => h("ul", { class: "card" }, ...projects.map(p => h("li", {}, h("button", { class: "row", onclick: () => projectSheet(p) }, swatch(p.color), h("span", { class: "name" }, p.name), p.code && h("span", { class: "value" }, p.code)))));
    return [
        h("header", {}, h("h1", {}, "Projects")),
        section("Active", ["New", () => projectSheet(null)], [active.length ? list(active) : hint("No projects yet.")]),
        ...(archived.length ? [section("Archived", null, [list(archived)])] : []),
    ];
}
// Adds (p null) or edits a project. added() runs after a new one is saved.
function projectSheet(p, added) {
    const name = h("input", { type: "text", value: p?.name ?? "", autocomplete: "off", maxlength: "80",
        autofocus: p === null });
    const code = h("input", { type: "text", value: p?.code ?? "", autocomplete: "off", maxlength: "40" });
    const used = state.data.projects.length;
    const current = p?.color ?? pr.Colors[used % pr.Colors.length];
    const colors = h("fieldset", { class: "colors" }, h("legend", {}, "Colour"), ...pr.Colors.map((c, i) => h("label", {}, h("input", { type: "radio", name: "color", value: c, checked: c === current, label: `Colour ${i + 1}` }), swatch(c))));
    const color = () => colors.querySelector("input:checked")?.value ?? current;
    const actions = [{
            text: p ? "Save" : "Add", kind: "primary",
            run: async () => {
                const now = t.nowLocal();
                const [n, c, col] = [name.value, code.value, color()];
                await save(d => p ? pr.updateProject(d, p.id, n, c, col, now) : pr.addProject(d, n, c, col, now));
                await added?.(n.trim());
            },
        }];
    if (p?.status === "active")
        actions.push({ text: "Archive", run: () => save(d => pr.archiveProject(d, p.id, t.nowLocal())) });
    if (p?.status === "archived")
        actions.push({ text: "Restore", run: () => save(d => pr.restoreProject(d, p.id, t.nowLocal())) });
    if (p && !pr.isUsed(state.data, p.id)) {
        actions.push({ text: "Delete project", kind: "danger",
            run: () => confirmSheet(`Delete ${p.name}?`, "It has no hours. This cannot be undone.", "Delete", () => save(d => pr.removeProject(d, p.id))) });
    }
    sheet(p ? "Edit project" : "New project", [field("Name", name), field("Code (optional)", code), colors], actions);
}
// --- Backup ----------------------------------------------------------------
function backupPage() {
    const file = h("input", { type: "file", accept: ".json,application/json", class: "file", label: "Backup file" });
    file.addEventListener("change", () => {
        const f = file.files?.[0];
        file.value = ""; // so that the same file can be chosen again
        if (f)
            void tap(() => restoreFrom(f));
    });
    return [
        h("header", {}, h("h1", {}, "Backup")),
        h("section", {}, h("p", {}, "Your hours are only on this phone. If you delete Logline from the home screen or lose the phone, they are gone unless you have a backup file."), h("p", { id: "last-backup" }, state.lastBackupAt ? `Last backup: ${t.stampText(state.lastBackupAt)}` : "No backup saved yet."), h("button", { class: "primary wide", onclick: () => void tap(backUp) }, "Save a backup"), hint("Choose Save to Files, then iCloud Drive or a folder of your own.")),
        h("section", {}, h("h2", {}, "Restore"), h("p", {}, "Replaces everything in the app with a backup file."), h("label", { class: "button wide" }, "Choose a backup file", file), state.snapshotAt && h("button", { class: "wide", onclick: () => confirmSheet("Undo the last restore?", `Brings back the hours that were replaced on ${t.stampText(state.snapshotAt)}. Anything logged since then is swapped out.`, "Undo restore", async () => { state = await db.undoRestore(); render(); }) }, "Undo the last restore")),
        // The only thing about contracts in the app until there is one.
        h("section", {}, h("h2", {}, "Contract"), hasDaysOff() ? null : h("p", {}, "Optional: with your working time contract, Logline also has a calendar for days off and counts the leave you have left."), h("button", { class: "wide", onclick: () => show("contract") }, hasDaysOff() ? "Contract" : "Set up a contract")),
        h("section", { class: "about" }, hint(`In the app: ${summary(state.data)}.`), storageSafe === null ? null : hint(storageSafe
            ? "The phone keeps this data even when it runs low on space."
            : "The phone may clear this data if it runs low on space, so keep backups."), hint(`Logline ${Version}. No account, and nothing is sent anywhere.`)),
    ];
}
// Hands a file to the share sheet, or downloads it. False if it was closed
// without saving. The share sheet must open straight from the tap, so nothing
// may be awaited before this.
async function shareFile(file) {
    // Files only: with a title or text, iOS saves an extra text file.
    const shared = { files: [file] };
    let share = false;
    try {
        share = navigator.canShare?.(shared) ?? false;
        if (share)
            await navigator.share(shared);
    }
    catch (e) {
        if (e instanceof DOMException && e.name === "AbortError")
            return false;
        share = false;
    }
    if (!share) {
        const url = URL.createObjectURL(file);
        h("a", { href: url, download: file.name }).click();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
    }
    return true;
}
async function backUp() {
    const now = t.nowLocal();
    const file = new File([backupText(state.data, now)], backupName(now), { type: "application/json" });
    if (!await shareFile(file))
        return;
    state = await db.markBackedUp(now);
    render();
}
async function restoreFrom(file) {
    const backup = parseBackup(await file.text());
    sheet("Restore this backup?", [
        h("p", {}, `Saved ${t.stampText(backup.exportedAt)}: ${summary(backup.data)}.`),
        h("p", {}, `It replaces what is in the app now: ${summary(state.data)}.`),
    ], [{
            text: "Restore", kind: "danger",
            run: async () => {
                state = await db.restore(backup.data, backup.exportedAt);
                render();
            },
        }]);
}
// --- Page ------------------------------------------------------------------
const Pages = [["today", "today", "Today"], ["reports", "reports", "Reports"], ["daysoff", "daysoff", "Days off"],
    ["projects", "projects", "Projects"], ["backup", "backup", "Backup"]];
// The Days off tab is there once it is needed.
const hasDaysOff = () => state.data.contracts.length + state.data.daysOff.length > 0;
function show(next) {
    page = next;
    pastDay = null; // the Today tab leads back to today
    offMonth = null;
    render();
    scrollTo(0, 0);
}
let drawn = "";
let drawnToday = "";
function render() {
    autosave(); // the field is replaced
    const now = t.nowLocal();
    // Also when the past day has become the one being worked on.
    const date = iv.dayToShow(state.data.intervals, pastDay, now);
    if (isToday(date))
        pastDay = null;
    view.replaceChildren(...(page === "today" ? (pastDay ? pastDayPage(date, now) : todayPage(now))
        : page === "reports" ? reportsPage(now)
            : page === "daysoff" ? daysOffPage(now) : page === "projects" ? projectsPage()
                : page === "contract" ? contractPage() : backupPage()));
    const tasks = document.getElementById("tasks");
    if (tasks)
        fitText(tasks);
    const tab = page !== "contract" ? page : hasDaysOff() ? "daysoff" : "backup";
    tabs.replaceChildren(...Pages.filter(([id]) => id !== "daysoff" || hasDaysOff()).map(([id, shape, text]) => h("button", { "aria-current": id === tab ? "page" : undefined, onclick: () => show(id) }, icon(shape), text)));
    const s = shown(now);
    drawn = drawnKey(s);
    drawnToday = s.date;
    renderNotices();
}
function renderNotices() {
    const overdue = state && backupOverdueDays(state.data, state.lastBackupAt, state.lastChangeAt, t.nowLocal());
    notices.replaceChildren(...[
        errorText && h("p", { class: "notice error" }, errorText),
        applyUpdate && h("p", { class: "notice" }, "A new version is ready. Your hours are kept.", h("button", { class: "link", onclick: applyUpdate }, "Update")),
        overdue && page !== "backup" && h("p", { class: "notice" }, state.lastBackupAt ? `Last backup was ${overdue} days ago.` : `${overdue} days of hours and no backup yet.`, h("button", { class: "link", onclick: () => show("backup") }, "Back up")),
    ].filter(n => n instanceof Node));
}
// What makes the Today and Reports pages look different, apart from the seconds.
const drawnKey = (s) => [s.date, s.stale?.id, s.worked].join();
function tick() {
    if ((page !== "today" && page !== "reports") || document.hidden)
        return;
    const now = t.nowLocal();
    const s = shown(now);
    // Not while typing: that would close the keyboard.
    if (drawnKey(s) !== drawn && !isTyping())
        render();
    else if (page === "today" && !pastDay)
        document.getElementById("clock").textContent = clock(iv.workedSeconds(s.today, now));
}
// In step with the phone's clock, so that the seconds change when they should.
function tickOnTheSecond() {
    tick();
    setTimeout(tickOnTheSecond, 1010 - Date.now() % 1000);
}
// --- Start -----------------------------------------------------------------
function watchForUpdates() {
    if (!("serviceWorker" in navigator) || Version === "dev")
        return;
    let updating = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (updating)
            location.reload();
    });
    const offer = (worker) => {
        applyUpdate = () => void tap(async () => {
            await saveDrafts();
            updating = true;
            worker.postMessage("update");
        });
        renderNotices();
    };
    navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then(reg => {
        if (reg.waiting && navigator.serviceWorker.controller)
            offer(reg.waiting);
        reg.addEventListener("updatefound", () => {
            const worker = reg.installing;
            worker?.addEventListener("statechange", () => {
                // Without a controller this is the first install, not an update.
                if (worker.state === "installed" && navigator.serviceWorker.controller)
                    offer(worker);
            });
        });
        document.addEventListener("visibilitychange", () => {
            if (!document.hidden)
                reg.update().catch(() => undefined); // offline
        });
    }).catch(() => undefined); // offline before the first install finished
}
async function start() {
    const installed = navigator.standalone === true
        || matchMedia("(display-mode: standalone)").matches;
    // On the development computer the app runs in a tab.
    if (!installed && !["localhost", "127.0.0.1"].includes(location.hostname)) {
        view.replaceChildren(installPage());
        return;
    }
    // First, so that a version that fails to start can still be replaced.
    watchForUpdates();
    try {
        state = await db.load();
    }
    catch (e) {
        view.replaceChildren(h("section", {}, h("h1", {}, "Logline could not open your hours"), h("p", { class: "error" }, message(e)), h("p", {}, "Close the app and open it again. Do not delete it from the home screen: that would delete the hours."), h("button", { class: "primary wide", onclick: () => location.reload() }, "Try again")));
        return;
    }
    tabs.hidden = false;
    render();
    tickOnTheSecond();
    document.addEventListener("visibilitychange", () => {
        if (document.hidden) {
            autosave();
            return;
        }
        db.load().then(s => {
            state = s;
            if (!isToday(drawnToday))
                pastDay = null; // left open since an earlier day: start from today
            else if (isTyping())
                return;
            render();
        }, (e) => showError(message(e)));
    });
    // Safari grants this to home screen apps without asking. No guarantee.
    if (navigator.storage?.persist) {
        storageSafe = await navigator.storage.persist().catch(() => false);
        if (page === "backup")
            render();
    }
}
void start();
