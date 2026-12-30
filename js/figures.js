// What the pages show of the contract: the progress bars, the balance year
// by year and the targets of a report; a port of ProgressController and
// BalanceController (src/core). The rules are in progress.ts and balance.ts.
import { buildBalance } from "./balance.js";
import { Contracts } from "./contracts.js";
import { Calendar, sumOff } from "./daysoff.js";
import { daysNumber, daysText, formatHours, hoursText, signedHours } from "./hours.js";
import { workDay, workedByDate } from "./intervals.js";
import { myHourByDate } from "./myhour.js";
import { absenceMap, clamp, leaveMap, periodProgress, yearProgress } from "./progress.js";
import { addDays, dayMonth, isoWeek, rangeOf, shortDate, weekday } from "./time.js";
const Dot = " · ";
const balanceInput = (data, now) => ({
    calendar: Calendar, contracts: new Contracts(data.contracts), worked: workedByDate(data.intervals, now),
    myHour: myHourByDate(data), absences: data.daysOff, adjustments: data.adjustments,
});
// The contract's year that today is in; undefined without a contract today.
const currentYear = (input, today) => buildBalance(input, today, true).find(b => b.current);
// A week or month against its working days. Hours before the first contract
// are left out, as those days have no target.
function progressIn(input, { first, last }, today) {
    const start = input.contracts.periods[0]?.start ?? first;
    const from = start > first ? start : first;
    let done = 0;
    for (const [date, minutes] of [...input.worked, ...input.myHour])
        done += from <= date && date <= last ? minutes : 0;
    return periodProgress(Calendar, { first: from, last }, today, input.contracts, done, (input.worked.get(today) ?? 0) + (input.myHour.get(today) ?? 0), absenceMap(input.absences));
}
// The same for the graphs, of a year too; null if no contract has begun by
// the end of the range.
export function progressOf(data, range, now) {
    const input = balanceInput(data, now);
    const start = input.contracts.periods[0]?.start;
    return start && start <= range.last ? progressIn(input, range, workDay(data.intervals, now)) : null;
}
// "2026", "Apr – Dec 2026" or "15 Jun – 31 Dec 2026"
export function rangeText({ first, last }) {
    const year = rangeOf("year", first);
    if (first === year.first && last === year.last)
        return first.slice(0, 4);
    const months = first.endsWith("-01") && last === rangeOf("month", last).last;
    const text = (d) => (months ? shortDate(d).split(" ")[1] : shortDate(d));
    const end = `${text(last)} ${last.slice(0, 4)}`;
    return text(first) === text(last) ? end : `${text(first)} – ${end}`;
}
export const toneOf = (minutes) => (minutes > 0 ? "good" : minutes < 0 ? "error" : "");
const part = (n, whole) => (whole > 0 ? clamp(0, n / whole, 1) : 0);
function periodBar(kind, title, p) {
    const done = p.expectedMin + p.overUnderMin;
    const whole = Math.max(p.targetMin, done, p.expectedMin);
    return {
        kind, title, value: `${formatHours(done)} / ${hoursText(p.targetMin)}`,
        done: part(done, whole), expected: part(p.expectedMin, whole),
        left: `Expected ${hoursText(p.expectedMin)} by today`,
        right: signedHours(p.overUnderMin), tone: toneOf(p.overUnderMin),
    };
}
function yearBar(input, b, today) {
    const title = rangeText(b.range);
    if (b.period.kind === "daily")
        return periodBar("year", title, progressIn(input, b.range, today));
    // Being ill today counts like hours worked today.
    const y = yearProgress(Calendar, today, b.targetMin, b.period.dayLengthMin, b.doneMin, b.todayMin + b.todaySickMin, b.range.last, leaveMap(input.absences));
    const reached = y.remainingMin <= 0;
    const right = reached ? (y.remainingMin < 0 ? signedHours(-y.remainingMin) : "")
        : y.finish === today ? "Finish today"
            : y.finish ? `Finish ${weekday(y.finish).slice(0, 3)} ${shortDate(y.finish)}`
                : y.shortfallMin > 0 ? `${hoursText(y.shortfallMin)} short this year` : "";
    return {
        kind: "year", title, value: `${formatHours(b.doneMin)} / ${hoursText(b.targetMin)}`,
        done: part(b.doneMin, Math.max(b.targetMin, b.doneMin)), expected: null,
        left: reached ? "Target reached" : `${hoursText(y.remainingMin)} to go`,
        right, tone: reached ? "good" : y.shortfallMin > 0 ? "error" : "",
    };
}
// Year, month and week; none without a contract today.
export function progressBars(data, now) {
    const today = workDay(data.intervals, now);
    const input = balanceInput(data, now);
    const year = currentYear(input, today);
    if (!year)
        return [];
    return [
        yearBar(input, year, today),
        periodBar("month", dayMonth(today).split(" ")[1], progressIn(input, rangeOf("month", today), today)),
        periodBar("week", `Week ${isoWeek(today).week}`, progressIn(input, rangeOf("week", today), today)),
    ];
}
function currentDetail(b) {
    return [
        b.carriedInMin !== 0 && `carried in ${signedHours(b.carriedInMin)}`,
        b.adjustmentMin !== 0 && `adjusted ${signedHours(b.adjustmentMin)}`,
        `flex ${signedHours(b.flexMin)}`,
        b.period.kind === "annual" ? `leave left ${daysText(b.leaveLeft)}`
            : b.period.vacationDays > 0 && `vacation left ${daysText(b.leaveLeft)}`,
    ].filter(Boolean).join(Dot);
}
// The contract's days before the first logged hours, which count as not
// worked: most likely Logline was taken into use later than the contract
// began. null if there are none, or if an adjustment by then makes up for
// them (an opening balance).
function gapBeforeHours(input, today) {
    const first = buildBalance(input, today, true)[0]?.range.first;
    if (!first)
        return null;
    const logged = [...input.worked.keys(), ...input.myHour.keys()].reduce((a, b) => (b < a ? b : a), today);
    const gap = { first, last: addDays(logged, -1) }; // empty if hours were logged before the contract
    return Calendar.workingDays(gap) > sumOff(absenceMap(input.absences), gap)
        && !input.adjustments.some(a => a.workDate <= logged) ? gap : null;
}
// null without a contract up to today.
export function balance(data, now) {
    const today = workDay(data.intervals, now);
    const input = balanceInput(data, now);
    const years = buildBalance(input, today);
    const year = years.find(b => b.current);
    if (!year)
        return null;
    return {
        totalMin: year.period.carry ? year.cumulativeMin : null,
        detail: currentDetail(year),
        rows: years.map(b => ({
            title: rangeText(b.range), current: b.current,
            minutes: b.current ? b.flexMin : b.balanceMin,
            hours: `${hoursText(b.workedMin)}${b.myHourMin > 0 ? ` + ${hoursText(b.myHourMin)} MyHour` : ""}${b.sickMin > 0 ? ` + ${hoursText(b.sickMin)} sick` : ""}, target ${hoursText(b.targetMin)}`,
            detail: b.current ? currentDetail(b) : b.adjustmentMin !== 0 ? `adjusted ${signedHours(b.adjustmentMin)}` : "",
            cumulative: b.period.carry ? `Balance ${signedHours(b.cumulativeMin)}` : "Not carried over",
        })).reverse(),
        gap: gapBeforeHours(input, today),
    };
}
// The target of the week, month or year that date is in; null if no contract
// has begun by its end, or for a year with nothing in the balance.
export function reportTarget(data, period, date, now) {
    const today = workDay(data.intervals, now);
    const input = balanceInput(data, now);
    const range = rangeOf(period, date);
    const start = input.contracts.periods[0]?.start;
    if (!start || start > range.last)
        return null;
    const soFar = range.last >= today;
    const from = start > range.first ? `${Dot}from ${dayMonth(start)}` : "";
    const byDays = (targetMin, days) => {
        const off = sumOff(absenceMap(data.daysOff), days);
        return `Target ${hoursText(targetMin)}${Dot}${Calendar.workingDays(days)} working days`
            + (off > 0 ? `, ${daysNumber(off)} off` : "") + from;
    };
    if (period !== "year") {
        const p = progressIn(input, range, today);
        const days = { first: start > range.first ? start : range.first, last: range.last };
        return { targetMin: p.targetMin, text: byDays(p.targetMin, days), differenceMin: p.overUnderMin,
            soFar, annual: false };
    }
    // Each contract of the year by its own kind; one still to come is not in it.
    const years = buildBalance(input, today).filter(b => range.first <= b.range.first && b.range.last <= range.last);
    if (years.length === 0)
        return null;
    let targetMin = 0, differenceMin = 0, sickMin = 0;
    for (const b of years) {
        const annual = b.period.kind === "annual";
        targetMin += annual ? b.targetMin : progressIn(input, b.range, today).targetMin;
        differenceMin += b.current ? b.flexMin : b.balanceMin;
        sickMin += annual ? b.sickMin : 0;
    }
    const annual = years.some(b => b.period.kind === "annual");
    const text = annual
        ? `Target ${hoursText(targetMin)}${sickMin > 0 ? `${Dot}${hoursText(sickMin)} of sick days counted` : ""}${from}`
        : byDays(targetMin, { first: years[0].range.first, last: years.at(-1).range.last });
    return { targetMin, text, differenceMin, soFar, annual };
}
// "3 h over by today", "On target"
export function differenceText({ differenceMin: d, soFar }) {
    const by = soFar ? " by today" : "";
    return d === 0 ? `On target${by}` : `${hoursText(Math.abs(d))} ${d > 0 ? "over" : "under"}${by || " the target"}`;
}
