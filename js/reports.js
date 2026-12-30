// Reports of a week, month or year; a port of buildReport and the CSV files
// of reportwriter.cpp. The targets of a contract are in figures.ts.
import { Bom, csvRow } from "./csv.js";
import { formatHours } from "./hours.js";
import { breakMinutes, workedMinutes } from "./intervals.js";
import { inOrder } from "./projects.js";
import { addDays, dayMonth, isoWeek, rangeOf, timeText, weekday } from "./time.js";
// --- Periods ---------------------------------------------------------------
// A date in the period after (or before) the one that date is in.
export const step = (period, date, forward) => {
    const { first, last } = rangeOf(period, date);
    return forward ? addDays(last, 1) : addDays(first, -1);
};
// "Week 53", "December 2026" or "2026"
export function periodText(period, date) {
    if (period === "week")
        return `Week ${isoWeek(date).week}`;
    return period === "year" ? date.slice(0, 4) : `${dayMonth(date).split(" ")[1]} ${date.slice(0, 4)}`;
}
// "2026-W53", "2026-12" or "2026", for file names
export function periodName(period, date) {
    const { year, week } = isoWeek(date);
    return period === "week" ? `${year}-W${String(week).padStart(2, "0")}`
        : date.slice(0, period === "year" ? 4 : 7);
}
const tagged = (d) => d.projects.reduce((sum, p) => sum + p.minutes, 0);
export const untagged = (d) => Math.max(0, d.workedMinutes - tagged(d));
function totals(days) {
    const projects = new Map();
    const sum = {
        daysWorked: 0, workedMinutes: 0, remoteMinutes: 0, remoteDays: 0, myHourMinutes: 0,
        untaggedMinutes: 0, untaggedDays: 0, overMinutes: 0,
    };
    for (const d of days) {
        sum.daysWorked += d.start ? 1 : 0;
        sum.workedMinutes += d.workedMinutes;
        sum.remoteMinutes += d.remoteMinutes;
        sum.remoteDays += d.workedMinutes > 0 ? d.remoteMinutes / d.workedMinutes : 0;
        sum.myHourMinutes += d.myHourMinutes;
        sum.untaggedMinutes += untagged(d);
        sum.untaggedDays += untagged(d) > 0 ? 1 : 0;
        sum.overMinutes += Math.max(0, tagged(d) - d.workedMinutes);
        for (const { project, minutes } of d.projects) {
            const p = projects.get(project.id) ?? { project, minutes: 0, days: 0 };
            projects.set(project.id, { project, minutes: p.minutes + minutes, days: p.days + 1 });
        }
    }
    return { ...sum, projects: [...projects.values()].sort((a, b) => inOrder(a.project, b.project)) };
}
export function buildReport(data, { first, last }, now) {
    const byDate = new Map();
    const at = (date) => {
        let d = byDate.get(date);
        if (!d)
            byDate.set(date, d = { rows: [], projects: [], tasks: "", myHour: 0 });
        return d;
    };
    const inRange = (r) => first <= r.workDate && r.workDate <= last;
    const known = new Map(data.projects.map(p => [p.id, p]));
    for (const w of data.intervals.filter(inRange))
        at(w.workDate).rows.push(w);
    for (const a of data.allocations.filter(inRange)) {
        const project = known.get(a.projectId);
        if (project && a.minutes > 0)
            at(a.workDate).projects.push({ project, minutes: a.minutes, days: 1 });
    }
    for (const d of data.days.filter(inRange))
        at(d.workDate).tasks = d.tasksText;
    for (const m of data.myHours.filter(inRange))
        at(m.workDate).myHour = m.minutes;
    const days = [...byDate].sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, d]) => {
        const rows = d.rows.sort((a, b) => (a.start < b.start ? -1 : 1));
        const end = rows.at(-1)?.end ?? null;
        return {
            date, start: rows[0]?.start ?? null, end, running: rows.length > 0 && end === null,
            breakMinutes: rows.reduce((sum, w, i) => sum + breakMinutes(rows[i - 1], w), 0),
            workedMinutes: workedMinutes(rows, now),
            remoteMinutes: workedMinutes(rows.filter(w => w.remote), now),
            myHourMinutes: d.myHour,
            projects: d.projects.sort((a, b) => inOrder(a.project, b.project)),
            tasks: d.tasks,
        };
    });
    const months = [];
    if (days.length > 0) {
        const end = days.at(-1).date;
        for (let m = rangeOf("month", days[0].date); m.first <= end; m = rangeOf("month", addDays(m.last, 1)))
            months.push({ first: m.first, ...totals(days.filter(d => m.first <= d.date && d.date <= m.last)) });
    }
    return { ...totals(days), days, months };
}
// "35.2", "0.0" when whole is 0.
export const percentText = (part, whole) => (whole > 0 ? Math.round(1000 * part / whole) / 10 : 0).toFixed(1);
// "18" or "1.5"
export const daysText = (days) => days.toFixed(1).replace(/\.0$/, "");
const withPoint = (point) => (text) => text.replace(".", point);
// One row per day, one column per project, and a row of totals. MyHour has a
// column if there is any.
export function daysCsv(r, point) {
    const num = withPoint(point);
    const hours = (minutes) => num(formatHours(minutes));
    const orEmpty = (minutes) => (minutes > 0 ? hours(minutes) : "");
    const myHour = (text) => (r.myHourMinutes > 0 ? [text] : []);
    const rows = r.days.map(d => [
        d.date, weekday(d.date).slice(0, 3),
        d.start ? timeText(d.start, d.date) : "",
        d.end ? timeText(d.end, d.date) : d.running ? "running" : "",
        d.start ? hours(d.breakMinutes) : "", d.start ? hours(d.workedMinutes) : "", orEmpty(d.remoteMinutes),
        ...myHour(orEmpty(d.myHourMinutes)),
        ...r.projects.map(p => orEmpty(d.projects.find(x => x.project.id === p.project.id)?.minutes ?? 0)),
        orEmpty(untagged(d)), d.tasks,
    ]);
    return Bom + [
        ["Date", "Weekday", "Start", "End", "Breaks (h)", "Worked (h)", "Remote (h)", ...myHour("MyHour (h)"),
            ...r.projects.map(p => `${p.project.name} (h)`), "Untagged (h)", "Tasks"],
        ...rows,
        ["Total", "", "", "", hours(r.days.reduce((sum, d) => sum + d.breakMinutes, 0)),
            hours(r.workedMinutes), hours(r.remoteMinutes), ...myHour(hours(r.myHourMinutes)),
            ...r.projects.map(p => hours(p.minutes)), hours(r.untaggedMinutes), ""],
    ].map(csvRow).join("");
}
// With a contract, target adds what the hours are compared with.
export function projectsCsv(r, point, target = null) {
    const num = withPoint(point);
    const hours = (minutes) => num(formatHours(minutes));
    const share = (minutes) => num(percentText(minutes, r.workedMinutes));
    return Bom + [
        ["Project", "Code", "Status", "Hours", "Days", "% of worked"],
        ...r.projects.map(({ project, minutes, days }) => [project.name, project.code, project.status, hours(minutes), String(days), share(minutes)]),
        [],
        ["Worked", "", "", hours(r.workedMinutes), String(r.daysWorked)],
        ["Untagged", "", "", hours(r.untaggedMinutes), String(r.untaggedDays), share(r.untaggedMinutes)],
        ["Remote", "", "", hours(r.remoteMinutes), num(daysText(r.remoteDays)), share(r.remoteMinutes)],
        ...(r.myHourMinutes > 0 ? [["MyHour", "", "", hours(r.myHourMinutes)]] : []),
        ...(target ? [["Target", "", "", hours(target.targetMin)],
            [target.soFar ? "Difference so far" : "Difference", "", "", hours(target.differenceMin)]] : []),
    ].map(csvRow).join("");
}
