// The backup file: one JSON document with everything, and its checks.
import { RuleError } from "./model.js";
import { daysBetween, dateOf, isLocalDate, isLocalTime } from "./time.js";
const Format = "logline-web-backup";
// Raise when a row changes shape, and keep reading the older files:
// 2 (0.3.0): intervals have remote, days have the tasks text.
const Version = 2;
export const RemindAfterDays = 7;
export const backupName = (now) => `logline-${dateOf(now)}-${now.slice(11, 13)}${now.slice(14, 16)}.json`;
export const backupText = (data, now) => JSON.stringify({ format: Format, version: Version, exportedAt: now, ...data }, null, 1);
const isText = (v) => typeof v === "string";
const isId = (v) => isText(v) && v !== "";
const isCount = (v) => Number.isSafeInteger(v) && v >= 0;
// Each reader picks the known fields, so nothing else gets into the database.
function readInterval(r) {
    const { id, workDate, start, end, source, remote, createdAt, updatedAt } = r;
    return isId(id) && isLocalTime(start) && workDate === dateOf(start)
        && (end === null || (isLocalTime(end) && end > start))
        && (source === "button" || source === "manual" || source === "edited")
        && typeof remote === "boolean" && isLocalTime(createdAt) && isLocalTime(updatedAt)
        ? { id, workDate, start, end, source, remote, createdAt, updatedAt } : null;
}
function readProject(r) {
    const { id, name, code, color, status, sortOrder, createdAt, updatedAt, archivedAt } = r;
    return isId(id) && isId(name) && isText(code) && isText(color) && /^#[0-9a-f]{6}$/i.test(color)
        && (status === "active" || status === "archived") && isCount(sortOrder)
        && isLocalTime(createdAt) && isLocalTime(updatedAt)
        && (archivedAt === null || isLocalTime(archivedAt))
        ? { id, name, code, color, status, sortOrder, createdAt, updatedAt, archivedAt } : null;
}
function readAllocation(r) {
    const { id, workDate, projectId, minutes, createdAt, updatedAt } = r;
    return isId(id) && isLocalDate(workDate) && isId(projectId) && isCount(minutes)
        && isLocalTime(createdAt) && isLocalTime(updatedAt)
        ? { id, workDate, projectId, minutes, createdAt, updatedAt } : null;
}
function readDay(r) {
    const { id, workDate, tasksText, createdAt, updatedAt } = r;
    return isId(id) && isLocalDate(workDate) && isText(tasksText) && tasksText !== ""
        && isLocalTime(createdAt) && isLocalTime(updatedAt)
        ? { id, workDate, tasksText, createdAt, updatedAt } : null;
}
const damaged = (what) => new RuleError(`The backup file is damaged (${what}). Nothing was changed.`);
function readRows(value, what, read) {
    if (!Array.isArray(value))
        throw damaged(`no ${what}`);
    const rows = value.map((r, i) => {
        const row = typeof r === "object" && r !== null ? read(r) : null;
        if (!row)
            throw damaged(`${what}, row ${i + 1}`);
        return row;
    });
    if (new Set(rows.map(r => r.id)).size !== rows.length)
        throw damaged(`${what} listed twice`);
    return rows;
}
// Reads and checks a backup file. Throws a RuleError for the user if it is
// not one, is damaged or breaks the rules the app relies on.
export function parseBackup(text) {
    let doc;
    try {
        doc = JSON.parse(text);
    }
    catch {
        throw new RuleError("This is not a Logline backup file.");
    }
    if (typeof doc !== "object" || doc === null || doc["format"] !== Format)
        throw new RuleError("This is not a Logline backup file.");
    const d = doc;
    if (!isCount(d["version"]) || d["version"] < 1)
        throw damaged("version");
    if (d["version"] > Version)
        throw new RuleError("This backup is from a newer version of Logline. Update the app first.");
    if (!isLocalTime(d["exportedAt"]))
        throw damaged("date");
    const old = d["version"] === 1; // all office work, no tasks text
    const intervals = readRows(d["intervals"], "intervals", r => readInterval(old ? { ...r, remote: false } : r));
    const projects = readRows(d["projects"], "projects", readProject);
    const allocations = readRows(d["allocations"], "project hours", readAllocation);
    const days = old ? [] : readRows(d["days"], "tasks", readDay);
    const sorted = [...intervals].sort((a, b) => (a.start < b.start ? -1 : 1));
    for (let i = 1; i < sorted.length; ++i) {
        const end = sorted[i - 1].end; // null: running, so nothing may follow
        if (end === null || sorted[i].start < end)
            throw damaged("overlapping intervals");
    }
    const ids = new Set(projects.map(p => p.id));
    if (allocations.some(a => !ids.has(a.projectId)))
        throw damaged("hours without a project");
    if (new Set(allocations.map(a => a.workDate + a.projectId)).size !== allocations.length)
        throw damaged("project hours listed twice");
    if (new Set(days.map(x => x.workDate)).size !== days.length)
        throw damaged("tasks listed twice");
    return { exportedAt: d["exportedAt"], data: { intervals, projects, allocations, days } };
}
// "12 intervals on 5 days, 3 projects"
export function summary(data) {
    const n = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;
    const days = new Set(data.intervals.map(w => w.workDate)).size;
    return `${n(data.intervals.length, "interval")} on ${n(days, "day")}, `
        + n(data.projects.length, "project");
}
// Days since the data was last safe in a file, or null if no reminder is
// due: nothing changed since the last backup, or it is under a week old.
export function backupOverdueDays(data, lastBackupAt, lastChangeAt, now) {
    if (data.intervals.length === 0 || lastChangeAt === null)
        return null;
    if (lastBackupAt !== null && lastChangeAt <= lastBackupAt)
        return null;
    const since = lastBackupAt
        ?? data.intervals.reduce((min, w) => (w.createdAt < min ? w.createdAt : min), now);
    const days = daysBetween(dateOf(since), dateOf(now));
    return days >= RemindAfterDays ? days : null;
}
