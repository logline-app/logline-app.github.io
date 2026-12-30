// Contract periods and what they make of a day or a year; a port of
// contracts.cpp and ContractRepo (src/core). Minutes are integers, halves rounded up.
import { newId, RuleError } from "./model.js";
import { addDays, daysBetween, isLocalDate, rangeOf } from "./time.js";
// The length of a full day when there is no contract at all.
const DayLengthMin = 438;
export class Contracts {
    periods; // by start date
    constructor(periods) {
        this.periods = [...periods].sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
    }
    // Index of the period date is in, or -1 before the first one.
    indexAt(date) {
        return this.periods.filter(p => p.start <= date).length - 1;
    }
    at(date) {
        return this.periods[this.indexAt(date)];
    }
    // The period's days within range; last < first if there are none.
    within(index, { first, last }) {
        const start = this.periods[index].start;
        const next = this.periods[index + 1];
        const end = next ? addDays(next.start, -1) : last;
        return { first: start > first ? start : first, last: end < last ? end : last };
    }
    // Nominal minutes of a working day on date. Rounded per day, so that days,
    // months and years add up. 0 before the first period.
    workingDayMin(date) {
        const p = this.at(date);
        if (!p)
            return 0;
        return p.kind === "annual" ? p.dayLengthMin : Math.round(p.dayLengthMin * p.percent / 100);
    }
    // The length of a full day on date, whatever the percentage. Before the
    // first period, that period's.
    dayLengthMin(date) {
        return (this.at(date) ?? this.periods[0])?.dayLengthMin ?? DayLengthMin;
    }
    // The annual total if one annual period covers the whole year, else 0.
    annualTotalMin(year) {
        const index = this.indexAt(`${year}-01-01`);
        const p = this.periods[index];
        return p?.kind === "annual" && index === this.indexAt(`${year}-12-31`) ? p.annualMin : 0;
    }
}
// Part of an annual total that falls on range, by months: a whole month is
// 1/12, part of a month its share of that month's days.
export function proratedMinutes(annualMin, { first, last }) {
    let months = 0;
    for (let d = first; d <= last;) {
        const month = rangeOf("month", d);
        const end = last < month.last ? last : month.last;
        months += (daysBetween(d, end) + 1) / (daysBetween(month.first, month.last) + 1);
        d = addDays(end, 1);
    }
    return Math.round(annualMin * months / 12);
}
// The leave year date is in: 1 April to 31 March.
export function leaveYearOf(date) {
    const year = Number(date.slice(0, 4)) - (date.slice(5, 7) >= "04" ? 0 : 1);
    return { first: `${year}-04-01`, last: `${year + 1}-03-31` };
}
// --- Stored periods and adjustments ----------------------------------------
// Why the period cannot be saved, or "". others: the periods beside it.
export function contractProblem(p, others) {
    if (!isLocalDate(p.start))
        return "Choose the day the contract starts";
    if (p.kind === "annual" && !(p.annualMin > 0))
        return "The hours a year must be above 0";
    if (p.kind === "daily" && !(p.percent > 0 && p.percent <= 100))
        return "The percentage must be above 0 and at most 100";
    if (!(p.dayLengthMin > 0 && p.dayLengthMin <= 24 * 60))
        return "The length of a full day must be above 0 and at most 24 hours";
    if (!(p.vacationDays >= 0 && p.vacationDays <= 366))
        return "The vacation days must be from 0 to 366";
    return others.some(x => x.start === p.start) ? "Another contract starts on that day" : "";
}
// Adds the period (id null) or changes the one with that id.
export function saveContract(data, id, p, now) {
    const old = find(data.contracts, id);
    const others = data.contracts.filter(c => c !== old);
    const problem = contractProblem(p, others);
    if (problem)
        throw new RuleError(problem);
    const row = { id: old?.id ?? newId(), ...p, myHour: p.myHour ?? false,
        createdAt: old?.createdAt ?? now, updatedAt: now };
    return { ...data, contracts: [...others, row] };
}
export const removeContract = (data, id) => ({ ...data, contracts: data.contracts.filter(c => c.id !== id) });
// Adds the adjustment (id null) or changes the one with that id.
export function saveAdjustment(data, id, workDate, minutes, note, now) {
    if (!isLocalDate(workDate))
        throw new RuleError("Choose a date");
    if (minutes === 0)
        throw new RuleError("An adjustment cannot be 0 h");
    const old = find(data.adjustments, id);
    const row = { id: old?.id ?? newId(), workDate, minutes, note: note.trim(),
        createdAt: old?.createdAt ?? now, updatedAt: now };
    return { ...data, adjustments: [...data.adjustments.filter(a => a !== old), row] };
}
export const removeAdjustment = (data, id) => ({ ...data, adjustments: data.adjustments.filter(a => a.id !== id) });
function find(rows, id) {
    const row = rows.find(r => r.id === id);
    if (id !== null && !row)
        throw new RuleError("It no longer exists");
    return row;
}
