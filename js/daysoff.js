// Days off: marking them, and the figures under the calendar; a port of
// DaysOffController (src/core).
import { vacationLeft } from "./balance.js";
import { Contracts, leaveYearOf, proratedMinutes } from "./contracts.js";
import { WorkCalendar } from "./holidays.js";
import { newId, RuleError } from "./model.js";
import { absenceMap, clamp, leaveMap, periodProgress } from "./progress.js";
import { dateText, rangeOf } from "./time.js";
// Christmas Eve and Midsummer Eve are always days off in the web app.
export const Calendar = new WorkCalendar();
// Marks date, or removes the mark if it is there already. Another length or
// kind changes the mark; two halves of different kinds fit on one day. A
// weekend or a holiday can only be cleared.
export function toggleDayOff(data, date, kind, fraction, now) {
    const existing = data.daysOff.filter(a => a.workDate === date);
    const without = (gone) => data.daysOff.filter(a => !gone.includes(a));
    if (!Calendar.isWorkingDay(date)) {
        if (existing.length === 0)
            throw new RuleError(`${dateText(date)} is not a working day`);
        return { ...data, daysOff: without(existing) };
    }
    const same = existing.find(a => a.kind === kind);
    if (same?.fraction === fraction)
        return { ...data, daysOff: without([same]) };
    const others = existing.filter(a => a !== same);
    const full = others.reduce((sum, a) => sum + a.fraction, fraction) > 1;
    const row = { id: same?.id ?? newId(), workDate: date, kind, fraction,
        createdAt: same?.createdAt ?? now, updatedAt: now };
    return { ...data, daysOff: [...without(full ? existing : same ? [same] : []), row] };
}
// Days off on the working days of the range.
export function sumOff(off, { first, last }) {
    let sum = 0;
    for (const [date, fraction] of off) {
        if (first <= date && date <= last && Calendar.isWorkingDay(date))
            sum += clamp(0, fraction, 1);
    }
    return sum;
}
// What is left of the leave in the year of date, as in buildBalance() but
// for years ahead too. null without a contract or an allowance.
function leaveOn(contracts, daysOff, date) {
    const period = contracts.at(date);
    if (!period)
        return null;
    const leaveYear = leaveYearOf(date);
    if (period.kind === "daily") {
        return period.vacationDays > 0
            ? { left: vacationLeft(Calendar, contracts, daysOff, date), allowance: period.vacationDays, leaveYear } : null;
    }
    const range = contracts.within(contracts.indexAt(date), rangeOf("year", date));
    return {
        left: Calendar.workingDays(range) - proratedMinutes(period.annualMin, range) / period.dayLengthMin
            - sumOff(leaveMap(daysOff), range),
        allowance: null, leaveYear,
    };
}
// month is any date in it.
export function monthSummary(data, month, today) {
    const contracts = new Contracts(data.contracts);
    const range = rangeOf("month", month);
    const off = absenceMap(data.daysOff);
    const p = periodProgress(Calendar, range, today, contracts, 0, 0, off);
    const inYear = data.daysOff.filter(a => a.workDate.slice(0, 4) === month.slice(0, 4) && Calendar.isWorkingDay(a.workDate));
    const days = (rows) => rows.reduce((sum, a) => sum + a.fraction, 0);
    // In the month a contract starts, that one's leave.
    const at = contracts.at(range.first) ? range.first : range.last;
    return {
        workingDays: p.workingDays,
        daysOff: sumOff(off, range),
        targetMin: contracts.at(range.last) ? p.targetMin : null,
        year: ["vacation", "sick", "other"].map(kind => {
            const rows = inYear.filter(a => a.kind === kind);
            return { kind, days: days(rows), planned: days(rows.filter(a => a.workDate > today)) };
        }).filter(k => k.days > 0),
        leave: leaveOn(contracts, data.daysOff, at),
    };
}
