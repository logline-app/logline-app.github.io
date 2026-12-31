import { backupName, backupOverdueDays, backupText, hasOwnRows, parseBackup, summary } from "./backup.js";
import { Contracts, removeAdjustment, removeContract, saveAdjustment, saveContract } from "./contracts.js";
import * as days from "./days.js";
import * as off from "./daysoff.js";
import * as db from "./db.js";
import { field, h, icon, message, s, sheet, swatch } from "./dom.js";
import * as fig from "./figures.js";
import * as gr from "./graphs.js";
import { daysNumber, daysText, formatHours, hoursText, parseHours, parseNumber, signedHours } from "./hours.js";
import { installPage } from "./install.js";
import * as iv from "./intervals.js";
import { RuleError } from "./model.js";
import * as mh from "./myhour.js";
import { handleBack, isAndroid, syncHistory } from "./platform.js";
import * as pr from "./projects.js";
import { daysPdf, monthsPdf, projectsPdf } from "./reportpdf.js";
import * as rp from "./reports.js";
import * as t from "./time.js";
import { Version } from "./version.js";
const view = document.getElementById("view");
const tabs = document.getElementById("tabs");
const notices = document.getElementById("notices");
let state;
let page = "today";
let pastDay = null; // open on the Today page instead of today
let fromReports = false; // a day opened there; Android's Back returns to it
let period = "month"; // of Reports and Graphs
let reportDate = null; // in the period shown; null: the current one
let offMonth = null; // a date in the month of the Days off page; null: this one
let offKind = "vacation"; // what a tap there marks
let offHalf = false;
let barShown = 0; // year, month or week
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
        h("section", { class: "clock past" }, h("output", {}, `${formatHours(worked)} h`), h("p", {}, rows.some(w => w.end === null) ? "Still counting: Pause was forgotten" : "Worked"), myHourHint(date)),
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
        h("section", { class: "clock" + (isRunning ? " running" : "") }, h("output", { id: "clock" }, clock(iv.workedSeconds(today, now))), h("button", { class: "play", label, onclick: press }, icon(shape)), h("p", { id: "status" }, status), doneAtText(now) ? h("p", { class: "hint", id: "done-at" }, doneAtText(now)) : null, myHourHint(date), stale ? h("p", { class: "hint" }, "Pause was forgotten. Tap the button to set when that work ended.") : null),
        progressBar(now),
        section("Intervals", ["Add", () => addSheet(date)], timeline(today, date)),
        section("Tasks", null, [tasksField(date)]),
        section("Projects", ["Add", () => tagSheet(date)], projectHours(date, worked)),
        mh.hasMyHour(state.data, date) ? section("MyHour", null, [myHourRow(date)]) : null,
    ].filter(e => e !== null);
}
// It is not in the clock, as project hours are tagged against that.
function myHourHint(date) {
    const minutes = mh.myHourOn(state.data, date);
    return minutes > 0 ? hint(`+ ${minutes} min MyHour`) : null;
}
// This week's.
function myHourRow(today) {
    const m = mh.myHourOf(state.data, today);
    return h("ul", { class: "card" }, h("li", {}, h("button", { class: "row entry", disabled: !m && !mh.isOpen(today), onclick: () => myHourSheet(today) }, h("span", { class: "title" }, mh.myHourText(state.data, today)), m?.note && h("span", { class: "hint" }, m.note))));
}
function myHourSheet(today) {
    const m = mh.myHourOf(state.data, today);
    const select = (options, value) => {
        const el = h("select", {}, ...options.map(([v, text]) => h("option", { value: v }, text)));
        el.value = value;
        return el;
    };
    const days = mh.myHourDays(today);
    const day = select(days.map(d => [d.date, d.text]), m?.workDate ?? today);
    const lengths = new Set([m?.minutes ?? 60, ...Array.from({ length: 12 }, (_, i) => 60 - 5 * i)]);
    const length = select([...lengths].sort((a, b) => b - a).map(n => [String(n), `${n} min`]), String(m?.minutes ?? 60));
    const note = h("input", { type: "text", autocomplete: "off", maxlength: "200", value: m?.note ?? "" });
    const actions = [{
            text: m ? "Save" : "Log", kind: "primary",
            run: () => save(d => {
                const now = t.nowLocal();
                return mh.saveMyHour(d, day.value, Number(length.value), note.value, iv.workDay(d.intervals, now), now);
            }),
        }];
    if (m)
        actions.push({ text: "Remove MyHour", kind: "danger",
            run: () => confirmSheet("Remove this week's MyHour?", mh.isOpen(today) ? `${mh.myHourText(state.data, today)}.`
                : `${mh.myHourText(state.data, today)}. It cannot be logged again this week.`, "Remove", () => save(d => mh.removeMyHour(d, m.id))) });
    sheet("MyHour", [field("Day", day), field("Length", length), field("What you did (optional)", note)], actions);
}
// "" without a contract today, or while a Pause is forgotten.
function doneAtText(now) {
    const { date, today, stale } = shown(now);
    const contracts = new Contracts(state.data.contracts);
    if (stale || !contracts.at(date))
        return "";
    const { time, reached } = iv.doneAt(today, now, Math.max(0, contracts.dayLengthMin(date) - mh.myHourOn(state.data, date)));
    const text = t.timeText(time, date);
    return reached ? `Full day reached at ${text}`
        : `Done at ${text}` + (today.length === 0 ? " if you start now" : iv.running(today) ? "" : " if you continue now");
}
// One bar at a time; a tap shows the next. null without a contract.
function progressBar(now) {
    const bars = fig.progressBars(state.data, now);
    const bar = bars[barShown];
    if (!bar)
        return null;
    const piece = (kind, from, to) => {
        const el = h("i", { class: kind });
        el.style.left = `${from * 100}%`;
        el.style.width = `${(to - from) * 100}%`;
        return el;
    };
    const { done, expected } = bar;
    const next = (barShown + 1) % bars.length;
    const el = h("button", {
        class: "bar", label: `${bar.title}: ${[bar.value, bar.left, bar.right].filter(Boolean).join(", ")}. Show the ${bars[next].kind}`,
        onclick: () => {
            barShown = next;
            el.replaceWith(progressBar(t.nowLocal()) ?? "");
            document.querySelector(".bar")?.focus();
        },
    }, h("span", { class: "ends" }, h("b", {}, bar.title), h("span", {}, bar.value)), h("span", { class: "track" }, piece("done", 0, expected === null ? done : Math.min(done, expected)), expected !== null && piece(done > expected ? "over" : "under", Math.min(done, expected), Math.max(done, expected)), expected !== null && piece("mark", expected, expected)), h("span", { class: "ends hint" }, h("span", {}, bar.left), h("span", { class: bar.tone }, bar.right)), h("span", { class: "dots" }, ...bars.map((_, i) => h("i", { class: i === barShown ? "on" : "" }))));
    return el;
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
function openPeriod(next, date, today) {
    const r = t.rangeOf(next, date);
    period = next;
    reportDate = r.first <= today && today <= r.last ? null : date;
    render();
}
// Week, month or year, and which one; Reports and Graphs show the same.
function periodPicker(today) {
    const date = reportDate ?? today;
    const range = t.rangeOf(period, date);
    const arrow = (shape, label, forward) => h("button", { class: "arrow", label, disabled: forward && range.last >= today,
        onclick: () => openPeriod(period, rp.step(period, date, forward), today) }, icon(shape));
    return [
        h("div", { class: "periods" }, ...["week", "month", "year"].map(p => 
        // From a past period to the one its first day is in.
        h("button", { "aria-pressed": String(p === period), onclick: () => openPeriod(p, reportDate ? range.first : today, today) }, p[0].toUpperCase() + p.slice(1)))),
        h("div", { class: "period" }, arrow("previous", `Previous ${period}`, false), h("div", {}, h("h2", {}, rp.periodText(period, date)), period === "week" && hint(`${t.shortDate(range.first)} – ${t.shortDate(range.last)} ${range.last.slice(0, 4)}`)), arrow("next", `Next ${period}`, true)),
    ];
}
function reportsPage(now) {
    const today = iv.workDay(state.data.intervals, now);
    const date = reportDate ?? today;
    const range = t.rangeOf(period, date);
    const report = rp.buildReport(state.data, range, now);
    const target = fig.reportTarget(state.data, period, date, now);
    const name = rp.periodText(period, date);
    const has = report.days.length > 0;
    return [
        h("header", {}, h("h1", {}, "Reports")),
        balanceLine(now),
        ...periodPicker(today),
        h("section", { class: "clock past" }, h("output", {}, hoursText(report.workedMinutes)), h("p", {}, `Worked on ${daysText(report.daysWorked)}`), report.remoteMinutes > 0 ? hint(`Remote ${hoursText(report.remoteMinutes)}${Dot}${daysText(report.remoteDays)}`) : null, report.myHourMinutes > 0 ? hint(myHourPlus(report.myHourMinutes)) : null, ...(target ? [hint(target.text), h("p", { class: fig.toneOf(target.differenceMin) }, fig.differenceText(target))] : [])),
        h("button", { class: "wide", onclick: () => show("graphs") }, "Graphs"),
        has ? section("Projects", null, projectTotals(report)) : hint(`Nothing logged in this ${period}.`),
        has ? section(period === "year" ? "Months" : "Days", null, period !== "year" ? [dayList(report)] : [
            monthList(report, now, m => { openPeriod("month", m, today); scrollTo(0, 0); }),
            ...(target?.annual ? [hint("Months are compared with their working days, the year with the contract's total, which leaves room for vacation.")] : []),
        ]) : null,
        has ? h("button", { class: "wide", onclick: () => pdfSheet(report, target, name, date, now) }, "Save as PDF") : null,
        has ? h("button", { class: "wide", onclick: () => csvSheet(report, target, name, rp.periodName(period, date)) }, "Save as CSV") : null,
    ].filter(e => e !== null);
}
const myHourPlus = (minutes) => (minutes > 0 ? `+ ${hoursText(minutes)} MyHour` : "");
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
        return entry(t.dateText(d.date), d.start ? hoursText(d.workedMinutes) : "", [[times, remote, myHourPlus(d.myHourMinutes)].filter(Boolean).join(Dot), projectsText(d.projects)], d.tasks, () => { page = "today"; fromReports = true; openDay(d.date); });
    }));
}
function monthList(report, now, open) {
    const against = (month) => {
        const target = fig.reportTarget(state.data, "month", month, now);
        return target ? `Target ${hoursText(target.targetMin)}${Dot}${signedHours(target.differenceMin)}${target.soFar ? " by today" : ""}` : "";
    };
    return h("ul", { class: "card" }, ...[...report.months].reverse().map(m => entry(rp.periodText("month", m.first).split(" ")[0], hoursText(m.workedMinutes), [`Worked on ${daysText(m.daysWorked)}${m.remoteMinutes > 0 ? `${Dot}Remote ${daysText(m.remoteDays)}` : ""}`,
        myHourPlus(m.myHourMinutes), against(m.first),
        projectsText(m.projects)], "", () => open(m.first))));
}
function entry(title, value, lines, tasks, onclick) {
    return h("li", {}, h("button", { class: "row entry", onclick }, h("span", { class: "title" }, h("span", {}, title), h("span", { class: "value" }, value)), ...lines.filter(Boolean).map(l => h("span", { class: "hint" }, l)), tasks && h("span", { class: "hint tasks" }, tasks)));
}
function csvSheet(report, target, name, fileName) {
    const comma = h("input", { type: "checkbox", checked: true });
    const file = (what, text) => () => shareFile(new File([text(report, comma.checked ? "," : ".", target)], `logline-${what}-${fileName}.csv`, { type: "text/csv" }));
    sheet("Save as CSV", [
        h("p", {}, `${name}, for a spreadsheet: every day with its times, project hours and tasks, or the totals of each project.`),
        h("label", { class: "check" }, comma, "Decimal comma (7,5)"),
    ], [
        { text: "Days", kind: "primary", run: file("days", rp.daysCsv) },
        { text: "Projects", kind: "primary", run: file("projects", rp.projectsCsv) },
    ]);
}
// The report as it is on the page behind the sheet.
function pdfSheet(report, target, name, date, now) {
    const yearly = period === "year";
    const table = yearly ? "Months" : "Days";
    const contents = { report, target, graph: gr.buildGraph(state.data, period, date, now), name, now,
        monthTarget: (month) => fig.reportTarget(state.data, "month", month, now) };
    const file = (what, write) => () => shareFile(new File([write(contents)], `logline-${what}-${rp.periodName(period, date)}.pdf`, { type: "application/pdf" }));
    sheet("Save as PDF", [
        h("p", {}, `${name}, to print or send: the totals, a graph and ${yearly ? "every month with its project hours"
            : "every day with its times, project hours and tasks"}, or the totals of each project.`),
    ], [
        { text: table, kind: "primary", run: file(table.toLowerCase(), yearly ? monthsPdf : daysPdf) },
        { text: "Projects", kind: "primary", run: file("projects", projectsPdf) },
    ]);
}
// --- Graphs ----------------------------------------------------------------
// Opened from Reports, on the period shown there.
function graphsPage(now) {
    const today = iv.workDay(state.data.intervals, now);
    const date = reportDate ?? today;
    const g = gr.buildGraph(state.data, period, date, now);
    const { progress: p, days } = g;
    const { last } = t.rangeOf(period, date);
    const name = rp.periodText(period, date);
    const done = g.worked.at(-1);
    const from = g.nominal && g.nominal.from > 0 ? days[g.nominal.from].date : null;
    const logged = days.filter(d => d.spans.length > 0).length;
    const key = (kind, text, value = "", tone = "") => h("li", {}, h("i", { class: `key ${kind}` }), h("span", {}, text), h("b", { class: tone }, value));
    const shades = [
        ...(days.some(isShadedFree) ? [key("free", "Weekend or holiday")] : []),
        ...(days.some(d => d.absent) ? [key("absent", "Day off")] : []),
    ];
    return [
        h("header", { class: "day" }, h("button", { class: "arrow", label: "Back", onclick: () => show("reports") }, icon("previous")), h("div", {}, h("h1", {}, "Graphs"))),
        ...periodPicker(today),
        section("Working hours", null, [
            timesChart(g, `Logged times of each day, ${name}: ${daysText(logged)} with hours`),
            logged === 0 ? hint(`Nothing logged in this ${period}.`) : null,
            shades.length > 0 ? h("ul", { class: "legend" }, ...shades) : null,
        ].filter(e => e !== null)),
        section(p ? "Worked and nominal" : "Worked in all", null, [
            totalsChart(g, `Hours adding up, ${name}: worked ${hoursText(done)}${p ? `, nominal ${hoursText(p.expectedMin)}` : ""}`),
            h("ul", { class: "legend" }, key("worked", g.myHourMin > 0 ? "Worked, with MyHour" : "Worked", hoursText(done)), ...(p ? [
                key("nominal", last >= today ? "Nominal by today" : "Nominal", hoursText(p.expectedMin)),
                ...(g.annualMin > 0 ? [key("annual", "Annual target", hoursText(g.annualMin))] : []),
                key("", "Difference", signedHours(p.overUnderMin), fig.toneOf(p.overUnderMin)),
            ] : [])),
            p ? hint("Nominal is the length of the working days, without days off."
                + (from ? ` Hours are compared from ${withYear(from)}, when the contract starts.` : "")) : null,
        ].filter(e => e !== null)),
    ];
}
// Too many to be of use in a year.
const isShadedFree = (d) => !d.workingDay && period !== "year";
// The plot area of the charts, in the units of their viewBox. On an iPhone
// one is about a pixel.
const Plot = { left: 52, top: 10, width: 304, height: 210 };
const rect = (kind, x, y, width, height) => s("rect", { class: kind, x, y, width, height });
const line = (kind, points) => s("polyline", { class: kind, points: points.map(p => p.map(n => n.toFixed(2)).join()).join(" ") });
const label = (kind, x, y, text) => s("text", { class: kind, x, y }, text);
// Axis labels round what is drawn. rows: the labels on the left, 0 to 1 from the top.
function chart(title, days, rows, ...drawn) {
    const { left, top, width, height } = Plot;
    const x = (part) => left + part * width;
    const ticks = gr.dayTicks(days);
    return h("div", { class: "card chart" }, s("svg", { viewBox: `0 0 ${left + width + 4} ${top + height + 24}`, role: "img", "aria-label": title }, ...rows.map(r => label("left", left - 6, top + r.at * height + 4, r.text)), ...ticks.map(d => label("below", x(d.at), top + height + 17, d.text)), ...ticks.filter(d => d.line !== null).map(d => line("grid", [[x(d.line), top], [x(d.line), top + height]])), ...drawn));
}
// A bar from start to end of each interval, the morning at the top.
function timesChart(g, title) {
    const { left, top, width, height } = Plot;
    const axis = gr.timeAxis(g.days);
    const part = (minute) => (minute - axis.first) / (axis.last - axis.first);
    const y = (minute) => top + part(minute) * height;
    const day = width / g.days.length;
    const gap = day >= 4 ? day * 0.2 : 0;
    const ticks = gr.ticksOf(axis);
    return chart(title, g.days, ticks.map(m => ({ at: part(m), text: gr.clockText(m) })), ...g.days.flatMap((d, i) => (d.absent || isShadedFree(d)
        ? [rect(d.absent ? "absent" : "free", left + i * day, top, day, height)] : [])), 
    // Only across days with hours, or the lines would hide the empty ones.
    ...gr.loggedRuns(g.days).flatMap(r => ticks.map(m => line("grid", [[left + r.first * day, y(m)], [left + (r.first + r.count) * day, y(m)]]))), ...g.days.flatMap((d, i) => d.spans.map(b => rect("logged", left + i * day + gap / 2, y(b.from), day - gap, Math.max(1, y(b.to) - y(b.from))))));
}
// Each day's total is at the end of its column.
function totalsChart(g, title) {
    const { left, top, width, height } = Plot;
    const axis = gr.totalsAxis(g);
    const y = (minutes) => top + height - minutes / axis.last * height;
    const across = (kind, minutes) => line(kind, [[left, y(minutes)], [left + width, y(minutes)]]);
    const totals = (kind, values, from) => line(kind, values.map((n, i) => [left + (from + i) / g.days.length * width, y(n)]));
    const ticks = gr.ticksOf(axis);
    return chart(title, g.days, ticks.map(m => ({ at: 1 - m / axis.last, text: `${m / 60} h` })), ...ticks.map(m => across("grid", m)), ...(g.annualMin > 0 ? [across("annual", g.annualMin)] : []), ...(g.nominal ? [totals("nominal", g.nominal.totals, g.nominal.from)] : []), totals("worked", g.worked, 0));
}
// --- Balance ---------------------------------------------------------------
// At the top of Reports, whatever period is shown. null without a contract.
function balanceLine(now) {
    const b = fig.balance(state.data, now);
    return b && h("ul", { class: "card balance" }, entry("Balance", b.totalMin === null ? "" : signedHours(b.totalMin), [b.totalMin === null ? "Not carried over. Tap for the years" : b.detail], "", () => show("balance")));
}
function balancePage(now) {
    const b = fig.balance(state.data, now);
    const annual = new Contracts(state.data.contracts).at(iv.workDay(state.data.intervals, now))?.kind === "annual";
    return [
        h("header", { class: "day" }, h("button", { class: "arrow", label: "Back", onclick: () => show("reports") }, icon("previous")), h("div", {}, h("h1", {}, "Balance"))),
        b?.totalMin == null
            ? hint(b ? "The current contract does not carry its balance over." : "No contract yet.")
            : h("section", { class: "clock past" }, h("output", {}, signedHours(b.totalMin)), h("p", {}, b.detail), hint("Flex is hours done against the working days so far."
                + (annual ? " Leave still unused at the end of the year is added to the balance." : ""))),
        gapHint(b),
        b && section("Years", null, [h("ul", { class: "card" }, ...b.rows.map(r => h("li", { class: "year" }, h("p", { class: "ends" }, h("span", {}, r.title + (r.current ? ", so far" : "")), h("b", { class: fig.toneOf(r.minutes) }, signedHours(r.minutes))), hint(r.hours), r.detail && hint(r.detail), h("p", {}, r.cumulative))))]),
        h("button", { class: "wide", onclick: () => show("contract") }, "Contract and adjustments"),
    ].filter(e => e !== null);
}
// Logline was taken into use later than the contract began.
function gapHint(b) {
    if (!b?.gap)
        return null;
    const { first, last } = b.gap;
    return h("p", { class: "note" }, `Nothing is logged from ${withYear(first)} to ${withYear(last)}, so the working days between count as not worked. `
        + `If you started using Logline later, set the contract to start on ${withYear(t.addDays(last, 1))}, and add the balance you had then as an adjustment on that day.`);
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
    // The finish date is the year bar's, so for this year only.
    const bar = fig.progressBars(state.data, t.nowLocal())[0];
    if (bar && bar.expected === null && month.slice(0, 4) === today.slice(0, 4))
        figures.push(h("p", {}, `${bar.left}${bar.right ? `${Dot}${bar.right}` : ""}`));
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
    c.myHour && "MyHour",
    !c.carry && "balance not carried over",
].filter(Boolean).join(Dot);
const withYear = (d) => `${t.dayMonth(d)} ${d.slice(0, 4)}`;
function contractPage(now) {
    const today = iv.workDay(state.data.intervals, now);
    const contracts = new Contracts(state.data.contracts);
    const periods = [...state.data.contracts].sort((a, b) => (a.start < b.start ? 1 : -1));
    const adjustments = [...state.data.adjustments].sort((a, b) => (a.workDate < b.workDate ? 1 : -1));
    return [
        h("header", { class: "day" }, h("button", { class: "arrow", label: "Back", onclick: () => show(parentOf("contract")) }, icon("previous")), h("div", {}, h("h1", {}, "Contract"))),
        section("Contracts", ["Add", () => contractSheet(null)], [
            periods.length ? h("ul", { class: "card" }, ...periods.map(c => entry(`From ${withYear(c.start)}`, "", [contractText(c)], "", () => contractSheet(c)))) : hint("No contract yet."),
            gapHint(fig.balance(state.data, now)),
            hint("A contract lasts until the next one starts. If yours changes, add a new one instead of changing the old."),
        ].filter(e => e !== null)),
        periods.length + adjustments.length === 0 ? null
            : section("Balance adjustments", ["Add", () => adjustmentSheet(null)], [
                adjustments.length ? h("ul", { class: "card" }, ...adjustments.map(a => entry(withYear(a.workDate), signedHours(a.minutes), [a.note, contracts.at(a.workDate)?.carry ? (a.workDate > today ? "Counts from that day on" : "") : "Not in the balance: no contract that is carried over on this day"], "", () => adjustmentSheet(a)))) : null,
                hint("Hours paid out, written off or corrected. For hours you already have when you start, add them on the contract's first day."),
            ].filter(e => e !== null)),
    ].filter(e => e !== null);
}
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
    const myHour = h("input", { type: "checkbox", checked: c?.myHour ?? false });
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
                    carry: carry.checked, myHour: myHour.checked,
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
        h("label", { class: "check" }, myHour, "MyHour: up to an hour a week of wellbeing time that counts as worked"),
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
            run: () => confirmSheet("Delete this adjustment?", `${withYear(a.workDate)}, ${signedHours(a.minutes)}. This cannot be undone.`, "Delete", () => save(d => removeAdjustment(d, a.id))) });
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
// Android goes by the type alone, and files from a cloud drive or a chat
// often have a vague one.
const BackupTypes = ".json,application/json" + (isAndroid ? ",text/plain,application/octet-stream" : "");
function backupPage() {
    const file = h("input", { type: "file", accept: BackupTypes, class: "file", label: "Backup file" });
    file.addEventListener("change", () => {
        const f = file.files?.[0];
        file.value = ""; // so that the same file can be chosen again
        if (f)
            void tap(() => restoreFrom(f));
    });
    const empty = Object.values(state.data).every(rows => rows.length === 0);
    const isExample = !empty && !hasOwnRows(state.data);
    return [
        h("header", {}, h("h1", {}, "Backup")),
        empty && h("section", {}, h("h2", {}, "Example data"), h("p", {}, "A made-up year of work, to see what the reports and graphs look like. Delete it before you log your own hours."), h("button", { class: "wide", onclick: () => void tap(tryExample) }, "Try the example data")),
        h("section", {}, h("p", {}, isAndroid
            ? "Your hours are only on this phone. If you uninstall Logline, clear Chrome's site data or lose the phone, they can be gone unless you have a backup file."
            : "Your hours are only on this phone. If you delete Logline from the home screen or lose the phone, they are gone unless you have a backup file."), h("p", { id: "last-backup" }, isExample ? "The app has the example data now, not hours of your own." : lastBackupText()), h("button", { class: "primary wide", onclick: () => void tap(backUp) }, "Save a backup"), hint(isAndroid
            ? "Choose a cloud drive if the phone asks where to. Otherwise the file goes to Downloads: copy it off the phone."
            : "Choose Save to Files, then iCloud Drive or a folder of your own.")),
        h("section", {}, h("h2", {}, "Restore"), h("p", {}, "Replaces everything in the app with a backup file."), h("label", { class: "button wide" }, "Choose a backup file", file), state.snapshotAt && h("button", { class: "wide", onclick: () => confirmSheet("Bring back the replaced data?", `Brings back what was replaced or deleted on ${t.stampText(state.snapshotAt)}. It changes places with what is in the app now, so you can also change back.`, "Bring back", async () => { state = await db.undoRestore(); render(); }) }, "Bring back replaced data")),
        // The only thing about contracts in the app until there is one.
        h("section", {}, h("h2", {}, "Contract"), hasDaysOff() ? null : h("p", {}, "Optional: with your working time contract, Logline also shows how your hours add up to its target, your balance, and a calendar for days off."), h("button", { class: "wide", onclick: () => show("contract") }, hasDaysOff() ? "Contract" : "Set up a contract")),
        empty ? null : h("section", {}, h("h2", {}, "Start over"), h("p", {}, `Empties the app${isExample ? ", so that you can log your own hours" : ""}.`), h("button", { class: "danger wide", onclick: deleteSheet }, "Delete everything")),
        h("section", { class: "about" }, h("a", { class: "button wide", href: "manual.html" }, "Manual"), hint(`In the app: ${summary(state.data)}.`), storageSafe === null ? null : hint(storageSafe
            ? "The phone keeps this data even when it runs low on space."
            : "The phone may clear this data if it runs low on space, so keep backups."), hint(`Logline ${Version}. No account, and nothing is sent anywhere.`)),
    ].filter(e => e instanceof HTMLElement);
}
const lastBackupText = () => state.lastBackupAt ? `Last backup: ${t.stampText(state.lastBackupAt)}` : "No backup saved yet.";
function deleteSheet() {
    const own = hasOwnRows(state.data);
    sheet("Delete everything?", [
        h("p", {}, `${own ? "This is in the app" : "The app has the example data"}: ${summary(state.data)}.`),
        own && h("p", {}, `${lastBackupText().replace(/\.$/, "")}. "Bring back replaced data" undoes this, but only until something else is deleted or restored.`),
        own && state.snapshotAt && h("p", {}, `What was replaced on ${t.stampText(state.snapshotAt)} can no longer be brought back after this.`),
    ], [{
            text: "Delete everything", kind: "danger",
            run: async () => {
                state = await db.deleteAll();
                render();
                scrollTo(0, 0);
            },
        }]);
}
// Only offered while the app is empty. Opens the last month that has hours.
async function tryExample() {
    const response = await fetch("logline-example.json").catch(() => null);
    if (!response?.ok)
        throw new Error("The example data could not be loaded. Try again while online.");
    const { data } = parseBackup(await response.text());
    const now = t.nowLocal();
    state = await db.restore(data, now);
    const last = data.intervals.reduce((max, w) => (w.workDate > max ? w.workDate : max), "");
    show("reports");
    openPeriod("month", last, iv.workDay(data.intervals, now));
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
// Where Back leads.
const parentOf = (p) => p === "graphs" || p === "balance" ? "reports" : p === "contract" ? (hasDaysOff() ? "daysoff" : "backup") : "today";
const isSubpage = () => (page === "today" ? fromReports : parentOf(page) !== "today");
// How many times Android's Back can be used before it leaves the app.
const backLevel = () => (isSubpage() ? 2 : page !== "today" || pastDay ? 1 : 0);
function show(next) {
    page = next;
    fromReports = false;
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
                : page === "contract" ? contractPage(now) : page === "balance" ? balancePage(now)
                    : page === "graphs" ? graphsPage(now) : backupPage()));
    const tasks = document.getElementById("tasks");
    if (tasks)
        fitText(tasks);
    const tab = page === "balance" || page === "graphs" ? "reports" : page !== "contract" ? page : hasDaysOff() ? "daysoff" : "backup";
    tabs.replaceChildren(...Pages.filter(([id]) => id !== "daysoff" || hasDaysOff()).map(([id, shape, text]) => h("button", { "aria-current": id === tab ? "page" : undefined, onclick: () => show(id) }, icon(shape), text)));
    const s = shown(now);
    drawn = drawnKey(s);
    drawnToday = s.date;
    renderNotices();
    syncHistory();
}
function renderNotices() {
    const overdue = state && backupOverdueDays(state.data, state.lastBackupAt, state.lastChangeAt, t.nowLocal());
    notices.replaceChildren(...[
        errorText && h("p", { class: "notice error" }, errorText),
        applyUpdate && h("p", { class: "notice" }, "A new version is ready. Your hours are kept.", h("button", { class: "link", onclick: applyUpdate }, "Update")),
        overdue && page !== "backup" && hasOwnRows(state.data) && h("p", { class: "notice" }, state.lastBackupAt ? `Last backup was ${overdue} days ago.` : `${overdue} days of hours and no backup yet.`, h("button", { class: "link", onclick: () => show("backup") }, "Back up")),
    ].filter(n => n instanceof Node));
}
// What makes the Today, Reports, Graphs and Balance pages look different, apart from the seconds.
const drawnKey = (s) => [s.date, s.stale?.id, s.worked].join();
function tick() {
    if (!["today", "reports", "graphs", "balance"].includes(page) || document.hidden)
        return;
    const now = t.nowLocal();
    const s = shown(now);
    // Not while typing: that would close the keyboard.
    if (drawnKey(s) !== drawn && !isTyping())
        render();
    else if (page === "today" && !pastDay) {
        document.getElementById("clock").textContent = clock(iv.workedSeconds(s.today, now));
        const doneAt = document.getElementById("done-at");
        if (doneAt)
            doneAt.textContent = doneAtText(now); // moves on while nothing is counted
    }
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
        if (reg.waiting && reg.active)
            offer(reg.waiting);
        reg.addEventListener("updatefound", () => {
            const worker = reg.installing;
            worker?.addEventListener("statechange", () => {
                // Without an older version this is the first install, not an update.
                // (It may control the page already when this runs.)
                if (worker.state === "installed" && reg.active && reg.active !== worker)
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
    document.documentElement.classList.toggle("android", isAndroid);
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
        view.replaceChildren(h("section", {}, h("h1", {}, "Logline could not open your hours"), h("p", { class: "error" }, message(e)), h("p", {}, "Close the app and open it again. Do not delete it from the home screen or clear its data: that would delete the hours."), h("button", { class: "primary wide", onclick: () => location.reload() }, "Try again")));
        return;
    }
    tabs.hidden = false;
    render();
    handleBack(backLevel, () => show(page === "today" && fromReports ? "reports" : parentOf(page)));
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
    // Safari and Chrome grant this to home screen apps without asking. No guarantee.
    if (navigator.storage?.persist) {
        storageSafe = await navigator.storage.persist().catch(() => false);
        if (page === "backup")
            render();
    }
}
void start();
