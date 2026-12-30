import { backupName, backupOverdueDays, backupText, parseBackup, summary } from "./backup.js";
import * as db from "./db.js";
import { field, h, icon, message, sheet, swatch } from "./dom.js";
import { formatHours, parseHours } from "./hours.js";
import { installPage } from "./install.js";
import * as iv from "./intervals.js";
import { RuleError } from "./model.js";
import * as pr from "./projects.js";
import * as t from "./time.js";
import { Version } from "./version.js";
const view = document.getElementById("view");
const tabs = document.getElementById("tabs");
const notices = document.getElementById("notices");
let state;
let page = "today";
let pastDay = null; // open on the Today page instead of today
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
// "12:30", or "01:00 +1" on a later day than date.
function timeText(time, date) {
    const days = t.daysBetween(date, t.dateOf(time));
    return t.hhmm(time) + (days > 0 ? ` +${days}` : "");
}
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
        section("Projects", ["Add", () => tagSheet(date)], projectHours(date, worked)),
    ].filter(e => e !== null);
}
function todayPage(now) {
    const { date, today, stale, worked } = shown(now);
    const isRunning = today.some(w => w.end === null);
    const status = stale ? `Still running from ${dayText(stale.workDate)}`
        : isRunning ? "Logging" : today.length ? "Paused" : "Not started";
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
        const before = today[i - 1]?.end;
        if (before) {
            // As shown, in whole minutes; under a minute is not a break.
            const mins = t.secsBetween(before.slice(0, 16) + ":00", w.start.slice(0, 16) + ":00") / 60;
            if (mins > 0)
                rows.push(h("li", { class: "break" }, `Break, ${mins} min`));
        }
        rows.push(h("li", {}, h("button", { class: "row", onclick: () => intervalSheet(w) }, h("span", {}, `${timeText(w.start, date)} – ${w.end ? timeText(w.end, date) : "now"}`), h("span", { class: "value" }, w.end ? `${formatHours(iv.workedMinutes([w], w.end))} h` : "running"))));
    });
    return [h("ul", { class: "card" }, ...rows)];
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
    const [from, to] = iv.suggestNew(state.data.intervals, date, t.nowLocal()).map(timeInput);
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
        h("section", { class: "about" }, hint(`In the app: ${summary(state.data)}.`), storageSafe === null ? null : hint(storageSafe
            ? "The phone keeps this data even when it runs low on space."
            : "The phone may clear this data if it runs low on space, so keep backups."), hint(`Logline ${Version}. No account, and nothing is sent anywhere.`)),
    ];
}
// The share sheet must open straight from the tap, so nothing is awaited
// before navigator.share().
async function backUp() {
    const now = t.nowLocal();
    const text = backupText(state.data, now);
    const file = new File([text], backupName(now), { type: "application/json" });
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
            return; // closed without saving
        share = false;
    }
    if (!share) {
        const url = URL.createObjectURL(file);
        h("a", { href: url, download: file.name }).click();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
    }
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
const Pages = [["today", "today", "Today"], ["projects", "projects", "Projects"], ["backup", "backup", "Backup"]];
function show(next) {
    page = next;
    pastDay = null; // the Today tab leads back to today
    render();
    scrollTo(0, 0);
}
let drawn = "";
let drawnToday = "";
function render() {
    const now = t.nowLocal();
    // Also when the past day has become the one being worked on.
    const date = iv.dayToShow(state.data.intervals, pastDay, now);
    if (isToday(date))
        pastDay = null;
    view.replaceChildren(...(page === "today" ? (pastDay ? pastDayPage(date, now) : todayPage(now)) : page === "projects" ? projectsPage() : backupPage()));
    tabs.replaceChildren(...Pages.map(([id, shape, text]) => h("button", { "aria-current": id === page ? "page" : undefined, onclick: () => show(id) }, icon(shape), text)));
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
// What makes the Today page look different, apart from the seconds.
const drawnKey = (s) => [s.date, s.stale?.id, s.worked].join();
function tick() {
    if (page !== "today" || document.hidden)
        return;
    const now = t.nowLocal();
    const s = shown(now);
    if (drawnKey(s) !== drawn)
        render();
    else if (!pastDay)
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
        applyUpdate = () => {
            updating = true;
            worker.postMessage("update");
        };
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
        if (document.hidden)
            return;
        db.load().then(s => {
            state = s;
            if (!isToday(drawnToday))
                pastDay = null; // left open since an earlier day: start from today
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
