// Finnish holidays and working days; a port of holidays.cpp and
// workcalendar.cpp (src/core).
import { addDays, isoWeekday } from "./time.js";
// The "anonymous Gregorian algorithm"; what it does is told in holidays.cpp.
export function easterSunday(year) {
    const div = (x, y) => Math.floor(x / y);
    const a = year % 19;
    const b = div(year, 100);
    const c = year % 100;
    const d = div(b, 4);
    const e = b % 4;
    const f = div(b + 8, 25);
    const g = div(b - f + 1, 3);
    const h = (19 * a + b - d - g + 15) % 30;
    const i = div(c, 4);
    const k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7;
    const m = div(a + 11 * h + 22 * l, 451);
    const n = h + l - 7 * m + 114;
    return addDays(`${year}-0${div(n, 31)}-01`, n % 31); // March or April
}
// Days off that can fall on a weekday, in date order. Those that are always
// on a weekend are left out, as they never change the working days.
export function finnishHolidays(year, eves = true) {
    const easter = easterSunday(year);
    // The Friday between 19 and 25 June.
    const june19 = `${year}-06-19`;
    const midsummerEve = addDays(june19, (5 - isoWeekday(june19) + 7) % 7);
    const day = (date, name, eve = false) => ({ date, name, eve });
    return [
        day(`${year}-01-01`, "New Year's Day"),
        day(`${year}-01-06`, "Epiphany"),
        day(addDays(easter, -2), "Good Friday"),
        day(addDays(easter, 1), "Easter Monday"),
        day(`${year}-05-01`, "May Day"),
        day(addDays(easter, 39), "Ascension Day"),
        day(midsummerEve, "Midsummer Eve", true),
        day(`${year}-12-06`, "Independence Day"),
        day(`${year}-12-24`, "Christmas Eve", true),
        day(`${year}-12-25`, "Christmas Day"),
        day(`${year}-12-26`, "St Stephen's Day"),
    ].filter(h => eves || !h.eve)
        // Ascension Day can come before May Day.
        .sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0));
}
// Working days are Monday to Friday minus Finnish public holidays.
export class WorkCalendar {
    eves; // the eves are holidays
    #years = new Map();
    constructor(eves = true) {
        this.eves = eves;
    }
    isHoliday(date) {
        const year = Number(date.slice(0, 4));
        let dates = this.#years.get(year);
        if (!dates)
            this.#years.set(year, dates = new Set(finnishHolidays(year, this.eves).map(h => h.date)));
        return dates.has(date);
    }
    isWorkingDay(date) {
        return isoWeekday(date) <= 5 && !this.isHoliday(date);
    }
    workingDays({ first, last }) {
        let count = 0;
        for (let d = first; d <= last; d = addDays(d, 1))
            count += this.isWorkingDay(d) ? 1 : 0;
        return count;
    }
}
