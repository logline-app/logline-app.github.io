// Days off, and the year, month and week bars; a port of stats.cpp and
// DayRepo's absence maps (src/core). Minutes are integers, halves rounded up.
import { addDays, rangeOf } from "./time.js";
export const clamp = (low, value, high) => Math.max(low, Math.min(value, high));
// Summed over the kinds of a date.
export function absenceMap(absences) {
    const map = new Map();
    for (const a of absences)
        map.set(a.workDate, (map.get(a.workDate) ?? 0) + a.fraction);
    return map;
}
export const sickMap = (absences) => absenceMap(absences.filter(a => a.kind === "sick"));
// Without sick days, which count as hours done in an annual contract: the
// days off that move the projected finish date.
export function leaveMap(absences) {
    const sick = sickMap(absences);
    return new Map([...absenceMap(absences)].map(([date, off]) => [date, clamp(0, off, 1) - clamp(0, sick.get(date) ?? 0, 1)]));
}
// dayLengthMin on a working day, less the part off; 0 on other days.
export function nominalMinutes(calendar, date, dayLengthMin, off) {
    return calendar.isWorkingDay(date)
        ? Math.round(dayLengthMin * (1 - clamp(0, off.get(date) ?? 0, 1))) : 0;
}
// Month or week bar. A day in progress never shows as under-time. Days off
// lower the target here, but never the year's.
export function periodProgress(calendar, range, today, contracts, doneMin, workedTodayMin, absences = new Map()) {
    const p = { workingDays: 0, workingDaysElapsed: 0, targetMin: 0, expectedMin: 0 };
    for (let d = range.first; d <= range.last; d = addDays(d, 1)) {
        if (!calendar.isWorkingDay(d))
            continue;
        const nominal = nominalMinutes(calendar, d, contracts.workingDayMin(d), absences);
        p.workingDays += 1;
        p.workingDaysElapsed += d <= today ? 1 : 0;
        p.targetMin += nominal;
        p.expectedMin += d < today ? nominal : d === today ? clamp(0, workedTodayMin, nominal) : 0;
    }
    return { ...p, overUnderMin: doneMin - p.expectedMin };
}
// What today can still add.
const leftToday = (calendar, today, dayLengthMin, workedTodayMin, leave) => Math.max(0, nominalMinutes(calendar, today, dayLengthMin, leave) - workedTodayMin);
// The day the target is reached if every working day from today on is worked
// for dayLengthMin, days off skipped. null if it is reached already.
export function projectFinish(calendar, today, targetMin, dayLengthMin, doneMin, workedTodayMin, leave = new Map()) {
    let needed = targetMin - doneMin;
    if (needed <= 0 || dayLengthMin <= 0)
        return null;
    if (calendar.isWorkingDay(today)) {
        needed -= leftToday(calendar, today, dayLengthMin, workedTodayMin, leave);
        if (needed <= 0)
            return today;
    }
    // Only absurd targets get as far as the limit.
    const limit = `${Number(today.slice(0, 4)) + 50}${today.slice(4)}`;
    for (let d = addDays(today, 1); d <= limit; d = addDays(d, 1)) {
        const nominal = nominalMinutes(calendar, d, dayLengthMin, leave);
        needed -= nominal;
        if (nominal > 0 && needed <= 0)
            return d;
    }
    return null;
}
// Year bar. doneMin includes today's workedTodayMin. last is the last day to
// reach the target on: the end of the year, or of the contract if earlier.
export function yearProgress(calendar, today, targetMin, dayLengthMin, doneMin, workedTodayMin, last = rangeOf("year", today).last, leave = new Map()) {
    const remainingMin = targetMin - doneMin;
    if (remainingMin <= 0 || dayLengthMin <= 0)
        return { remainingMin, finish: null, shortfallMin: 0 };
    const finish = projectFinish(calendar, today, targetMin, dayLengthMin, doneMin, workedTodayMin, leave);
    if (finish !== null && finish <= last)
        return { remainingMin, finish, shortfallMin: 0 };
    let capacity = leftToday(calendar, today, dayLengthMin, workedTodayMin, leave);
    for (let d = addDays(today, 1); d <= last; d = addDays(d, 1))
        capacity += nominalMinutes(calendar, d, dayLengthMin, leave);
    return { remainingMin, finish: null, shortfallMin: Math.max(0, remainingMin - capacity) };
}
