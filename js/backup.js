// The backup file: one JSON document with everything, and its checks.
import { contractProblem } from "./contracts.js";
import { RuleError } from "./model.js";
import { MaxMinutes } from "./myhour.js";
import { daysBetween, dateOf, isLocalDate, isLocalTime, isoWeekday, monday } from "./time.js";
const Format = "logline-web-backup";
// Raise when a row changes shape, and keep reading the older files:
// 2 (0.3.0): intervals have remote, days have the tasks text.
// 3 (0.5.0): contracts, days off and balance adjustments.
// 4 (0.7.0): MyHour, and which contracts have it.
const Version = 4;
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
const isNumber = (v) => typeof v === "number" && Number.isFinite(v);
function readContract(r) {
    const { id, start, kind, annualMin, percent, dayLengthMin, vacationDays, carry, myHour, createdAt, updatedAt } = r;
    if (!(isId(id) && isLocalDate(start) && (kind === "annual" || kind === "daily") && isCount(annualMin)
        && isNumber(percent) && isCount(dayLengthMin) && isNumber(vacationDays) && typeof carry === "boolean"
        && typeof myHour === "boolean"
        && isLocalTime(createdAt) && isLocalTime(updatedAt)))
        return null;
    const row = { id, start, kind, annualMin, percent, dayLengthMin, vacationDays, carry, myHour,
        createdAt, updatedAt };
    return contractProblem(row, []) === "" ? row : null;
}
function readDayOff(r) {
    const { id, workDate, kind, fraction, createdAt, updatedAt } = r;
    return isId(id) && isLocalDate(workDate) && (kind === "vacation" || kind === "sick" || kind === "other")
        && isNumber(fraction) && fraction > 0 && fraction <= 1
        && isLocalTime(createdAt) && isLocalTime(updatedAt)
        ? { id, workDate, kind, fraction, createdAt, updatedAt } : null;
}
function readAdjustment(r) {
    const { id, workDate, minutes, note, createdAt, updatedAt } = r;
    return isId(id) && isLocalDate(workDate) && isNumber(minutes) && Number.isSafeInteger(minutes) && minutes !== 0
        && isText(note) && isLocalTime(createdAt) && isLocalTime(updatedAt)
        ? { id, workDate, minutes, note, createdAt, updatedAt } : null;
}
function readMyHour(r) {
    const { id, workDate, minutes, note, createdAt, updatedAt } = r;
    return isId(id) && isLocalDate(workDate) && isoWeekday(workDate) <= 5
        && isCount(minutes) && minutes >= 1 && minutes <= MaxMinutes
        && isText(note) && isLocalTime(createdAt) && isLocalTime(updatedAt)
        ? { id, workDate, minutes, note, createdAt, updatedAt } : null;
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
    const noContracts = d["version"] < 3;
    const noMyHour = d["version"] < 4;
    const contracts = noContracts ? [] : readRows(d["contracts"], "contracts", r => readContract(noMyHour ? { ...r, myHour: false } : r));
    const daysOff = noContracts ? [] : readRows(d["daysOff"], "days off", readDayOff);
    const adjustments = noContracts ? [] : readRows(d["adjustments"], "adjustments", readAdjustment);
    const myHours = noMyHour ? [] : readRows(d["myHours"], "MyHour", readMyHour);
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
    if (new Set(contracts.map(c => c.start)).size !== contracts.length)
        throw damaged("contracts that start on the same day");
    if (new Set(daysOff.map(a => a.workDate + a.kind)).size !== daysOff.length)
        throw damaged("days off listed twice");
    if (new Set(myHours.map(m => monday(m.workDate))).size !== myHours.length)
        throw damaged("two MyHours in a week");
    return { exportedAt: d["exportedAt"],
        data: { intervals, projects, allocations, days, contracts, daysOff, adjustments, myHours } };
}
// "12 intervals on 5 days, 3 projects", and what there is of the rest
export function summary(data) {
    const n = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;
    const days = new Set(data.intervals.map(w => w.workDate)).size;
    const off = new Set(data.daysOff.map(a => a.workDate)).size;
    return `${n(data.intervals.length, "interval")} on ${n(days, "day")}, `
        + n(data.projects.length, "project")
        + (data.contracts.length ? `, ${n(data.contracts.length, "contract")}` : "")
        + (off ? `, ${n(off, "day")} off` : "")
        + (data.adjustments.length ? `, ${n(data.adjustments.length, "balance adjustment")}` : "")
        + (data.myHours.length ? `, ${n(data.myHours.length, "MyHour")}` : "");
}
// Days since the data was last safe in a file, or null if no reminder is
// due: nothing changed since the last backup, or it is under a week old.
// False for an empty app and for the example data (tools/make_example.py), whose
// ids are short: every row that is added in the app gets a UUID.
export const hasOwnRows = (data) => Object.values(data).some((rows) => rows.some(r => r.id.length === 36));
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
