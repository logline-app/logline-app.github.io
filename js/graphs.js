// What the Graphs page draws for a week, month or year: the logged times of
// each day, and the hours adding up beside the nominal ones; a port of
// graphs.cpp (src/core). main.ts turns it into a picture.
import { Contracts } from "./contracts.js";
import { Calendar } from "./daysoff.js";
import { progressOf } from "./figures.js";
import { workDay, workedByDate } from "./intervals.js";
import { myHourByDate } from "./myhour.js";
import { absenceMap, nominalMinutes } from "./progress.js";
import { addDays, dateOf, daysBetween, rangeOf, weekday, dayMonth } from "./time.js";
const DayMin = 24 * 60;
const LatestMin = 30 * 60;
// Wall-clock minutes from midnight of date, so that a change to or from
// summer time does not move the bars.
const minuteOf = (date, time) => daysBetween(date, dateOf(time)) * DayMin + Number(time.slice(11, 13)) * 60 + Number(time.slice(14, 16));
// The period that date is in. A running interval counts up to now. Its bar
// stops at midnight if Pause was forgotten, and others at 06:00 the next
// morning, so that a mistake does not squash the whole graph.
export function buildGraph(data, period, date, now) {
    const range = rangeOf(period, date);
    const today = workDay(data.intervals, now);
    const contracts = new Contracts(data.contracts);
    const intervalMin = workedByDate(data.intervals, now);
    const myHours = myHourByDate(data);
    const off = absenceMap(data.daysOff);
    const start = contracts.periods[0]?.start;
    const days = [];
    const worked = [0];
    let workedDays = 0, total = 0, myHourMin = 0;
    let nominal = null;
    for (let d = range.first; d <= range.last; d = addDays(d, 1)) {
        if (start && start <= d) {
            nominal ??= { from: days.length, totals: [total] };
            nominal.totals.push(nominal.totals.at(-1) + nominalMinutes(Calendar, d, contracts.workingDayMin(d), off));
        }
        const dayMin = (intervalMin.get(d) ?? 0) + (myHours.get(d) ?? 0);
        total += dayMin;
        myHourMin += myHours.get(d) ?? 0;
        worked.push(total);
        const workingDay = Calendar.isWorkingDay(d);
        days.push({ date: d, spans: [], workingDay, absent: workingDay && (off.get(d) ?? 0) > 0 });
        if (d <= today || dayMin > 0)
            workedDays = days.length;
    }
    for (const w of data.intervals) {
        if (w.workDate < range.first || w.workDate > range.last)
            continue;
        const from = minuteOf(w.workDate, w.start);
        const limit = w.end === null && w.workDate < today ? DayMin : LatestMin;
        // At least a minute, so that every interval is visible.
        const to = Math.max(from + 1, Math.min(limit, minuteOf(w.workDate, w.end ?? now)));
        days[daysBetween(range.first, w.workDate)].spans.push({ from, to });
    }
    for (const d of days)
        d.spans.sort((a, b) => a.from - b.from);
    return {
        days, worked: worked.slice(0, workedDays + 1), myHourMin, nominal,
        progress: progressOf(data, range, now),
        annualMin: period === "year" ? contracts.annualTotalMin(Number(date.slice(0, 4))) : 0,
    };
}
export function ticksOf({ first, last, step }) {
    return Array.from({ length: Math.round((last - first) / step) + 1 }, (_, i) => first + i * step);
}
// Time of day in minutes: covers all spans and at least 08:00-16:00, on
// whole steps of 1-6 h, at most 8 of them.
export function timeAxis(days) {
    let from = 8 * 60, to = 16 * 60;
    for (const s of days.flatMap(d => d.spans)) {
        from = Math.min(from, s.from);
        to = Math.max(to, s.to);
    }
    return axisIn([1, 2, 3, 4, 6], 8, from, to);
}
// Minutes from 0 to at least max in round steps of hours, at most 5 of them.
export const hoursAxis = (max) => axisIn([1, 2, 5, 10, 20, 50, 100, 200, 400, 500, 1000, 2000], 5, 0, Math.max(1, max));
// The hours axis of the graph: covers both lines and the annual total.
export const totalsAxis = (g) => hoursAxis(Math.max(g.annualMin, g.worked.at(-1), g.nominal?.totals.at(-1) ?? 0));
// With the first step that is long enough, or the last one.
function axisIn(hours, most, from, to) {
    const axes = hours.map((n) => {
        const step = n * 60;
        return { first: Math.floor(from / step) * step, last: Math.ceil(to / step) * step, step };
    });
    return axes.find(a => a.last - a.first <= most * a.step) ?? axes.at(-1);
}
// "08:00"; past midnight "01:00".
export const clockText = (minute) => `${String(Math.floor(minute / 60) % 24).padStart(2, "0")}:00`;
// Every weekday of a week, every 7th date of a month, or the initials of a
// year's months, with a line between them.
export function dayTicks(days) {
    const n = days.length;
    return days.flatMap(({ date }, i) => {
        const at = (i + 0.5) / n;
        if (n <= 7)
            return [{ at, line: null, text: weekday(date).slice(0, 3) }];
        if (n <= 31)
            return i % 7 === 0 ? [{ at, line: null, text: String(Number(date.slice(8))) }] : [];
        if (!date.endsWith("-01"))
            return [];
        const length = Number(rangeOf("month", date).last.slice(8));
        return [{ at: (i + length / 2) / n, line: i > 0 ? i / n : null, text: dayMonth(date).split(" ")[1][0] }];
    });
}
// Stretches of days with logged intervals: the index of the first, and how many.
export function loggedRuns(days) {
    const runs = [];
    days.forEach((d, i) => {
        const last = runs.at(-1);
        if (d.spans.length === 0)
            return;
        if (last && last.first + last.count === i)
            last.count += 1;
        else
            runs.push({ first: i, count: 1 });
    });
    return runs;
}
