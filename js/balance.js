// The balance from year to year and contract to contract; a port of
// balance.cpp (src/core), see plan.md section 4. Minutes are integers.
import { leaveYearOf, proratedMinutes } from "./contracts.js";
import { absenceMap, clamp, periodProgress, sickMap } from "./progress.js";
import { rangeOf } from "./time.js";
const inRange = (date, { first, last }) => first <= date && date <= last;
const sumIn = (minutes, range) => [...minutes].reduce((sum, [date, n]) => sum + (inRange(date, range) ? n : 0), 0);
// Every year of every contract period up to today, by date. Empty years
// before the first logged hours are left out, so that they make no debt;
// adjustments in them still reach the balance if the period carries it. With
// carriedOnly, only the periods that carry their balance and the current one.
export function buildBalance(input, today, carriedOnly = false) {
    const { calendar, contracts, worked, myHour, adjustments } = input;
    const thisYear = rangeOf("year", today);
    const currentIndex = contracts.indexAt(today);
    const wanted = contracts.periods.map((period, index) => ({ period, index }))
        .filter(({ period, index }) => index <= currentIndex && (!carriedOnly || index === currentIndex || period.carry));
    const oldest = wanted[0]?.period;
    if (!oldest)
        return [];
    // Without carry-over the current period needs only this year.
    const all = {
        first: carriedOnly && !oldest.carry && oldest.start < thisYear.first ? thisYear.first : oldest.start,
        last: thisYear.last,
    };
    const absences = absenceMap(input.absences);
    const sick = sickMap(input.absences);
    const firstLogged = [...worked.keys(), ...myHour.keys()].filter(d => inRange(d, all))
        .reduce((a, b) => (b < a ? b : a), today);
    const result = [];
    let carried = 0;
    for (const { period, index } of wanted) {
        const days = contracts.within(index, all);
        for (let year = Number(days.first.slice(0, 4)); year <= Number(days.last.slice(0, 4)); ++year) {
            const range = contracts.within(index, rangeOf("year", `${year}-01-01`));
            const adjustmentMin = adjustments
                .filter(a => inRange(a.workDate, range) && a.workDate <= today)
                .reduce((sum, a) => sum + a.minutes, 0);
            if (range.last < firstLogged) {
                carried += period.carry ? adjustmentMin : 0;
                continue;
            }
            const current = inRange(today, range);
            const workedMin = sumIn(worked, range);
            const myHourMin = sumIn(myHour, range);
            const todayMin = current ? (worked.get(today) ?? 0) + (myHour.get(today) ?? 0) : 0;
            const { workingDays, expectedMin } = periodProgress(calendar, range, today, contracts, workedMin + myHourMin, todayMin, absences);
            let sickMin = 0;
            let todaySickMin = 0;
            let daysOff = 0;
            for (const [date, off] of absences) {
                if (!inRange(date, range) || !calendar.isWorkingDay(date))
                    continue;
                const ill = clamp(0, sick.get(date) ?? 0, 1);
                const illMin = Math.round(contracts.workingDayMin(date) * ill);
                daysOff += clamp(0, off, 1) - ill;
                sickMin += date <= today ? illMin : 0;
                todaySickMin += date === today ? illMin : 0;
            }
            const annual = period.kind === "annual";
            const targetMin = annual ? proratedMinutes(period.annualMin, range) : expectedMin + sickMin;
            const leaveLeft = annual ? workingDays - targetMin / period.dayLengthMin - daysOff
                : current ? vacationLeft(calendar, contracts, input.absences, today) : 0;
            const doneMin = workedMin + myHourMin + sickMin;
            const balanceMin = doneMin - targetMin;
            const flexMin = workedMin + myHourMin - expectedMin;
            const carriedInMin = period.carry ? carried : 0;
            const cumulativeMin = carriedInMin + adjustmentMin + (current ? flexMin : balanceMin);
            if (period.carry)
                carried = cumulativeMin;
            result.push({ range, period, current, workedMin, myHourMin, sickMin, doneMin, targetMin, expectedMin,
                adjustmentMin, carriedInMin, daysOff, leaveLeft, todayMin, todaySickMin,
                balanceMin, flexMin, cumulativeMin });
        }
    }
    return result;
}
// Vacation left of the allowance of date's daily contract period, in the
// leave year of date: less the days marked as vacation on its working days,
// taken or planned. Other days off do not use it, nor does vacation in an
// annual contract. 0 if there is no allowance.
export function vacationLeft(calendar, contracts, absences, date) {
    const period = contracts.at(date);
    if (period?.kind !== "daily" || period.vacationDays <= 0)
        return 0;
    const leaveYear = leaveYearOf(date);
    return absences
        .filter(a => a.kind === "vacation" && inRange(a.workDate, leaveYear)
        && calendar.isWorkingDay(a.workDate) && contracts.at(a.workDate)?.kind === "daily")
        .reduce((left, a) => left - a.fraction, period.vacationDays);
}
