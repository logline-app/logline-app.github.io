// Local wall-clock times as 'yyyy-MM-ddTHH:mm:ss' strings and dates as
// 'yyyy-MM-dd', as in the Sailfish app. They sort as text. Differences read
// them as UTC, so time zones and summer time never come into it.
const Days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const Months = ["January", "February", "March", "April", "May", "June", "July", "August",
    "September", "October", "November", "December"];
const pad = (n) => String(n).padStart(2, "0");
const ms = (t) => Date.parse(t + "Z");
const fromMs = (n) => new Date(n).toISOString().slice(0, 19);
export function nowLocal(d = new Date()) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
        + `T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
export function isLocalTime(v) {
    return typeof v === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(v)
        && !Number.isNaN(ms(v)) && fromMs(ms(v)) === v;
}
export function isLocalDate(v) {
    return typeof v === "string" && isLocalTime(v + "T00:00:00");
}
export const dateOf = (t) => t.slice(0, 10);
export const hhmm = (t) => t.slice(11, 16);
// "12:30", or "01:00 +1" on a later day than date.
export function timeText(time, date) {
    const days = daysBetween(date, dateOf(time));
    return hhmm(time) + (days > 0 ? ` +${days}` : "");
}
// time is 'HH:mm', as an <input type="time"> gives it.
export const at = (date, time) => `${date}T${time}:00`;
export const secsBetween = (a, b) => (ms(b) - ms(a)) / 1000;
export const addSecs = (t, secs) => fromMs(ms(t) + secs * 1000);
export const addDays = (d, days) => dateOf(addSecs(d + "T00:00:00", days * 86400));
export const daysBetween = (a, b) => secsBetween(a + "T00:00:00", b + "T00:00:00") / 86400;
// "Tuesday 29 December", in English whatever the phone's language.
export function dateText(d) {
    return `${weekday(d)} ${dayMonth(d)}`;
}
export const weekday = (d) => Days[new Date(ms(d + "T00:00:00")).getUTCDay()];
export const dayMonth = (d) => `${Number(d.slice(8, 10))} ${Months[Number(d.slice(5, 7)) - 1]}`;
// "29 Dec"
export const shortDate = (d) => dayMonth(d).replace(/ (...).*/, " $1");
// 1 = Monday ... 7 = Sunday
export const isoWeekday = (d) => new Date(ms(d + "T00:00:00")).getUTCDay() || 7;
export const monday = (d) => addDays(d, 1 - isoWeekday(d));
// ISO 8601: a week belongs to the year its Thursday is in.
export function isoWeek(d) {
    const thursday = addDays(monday(d), 3);
    const year = thursday.slice(0, 4);
    return { year: Number(year), week: Math.floor(daysBetween(`${year}-01-01`, thursday) / 7) + 1 };
}
// The week (Monday first), month or year that date is in.
export function rangeOf(period, date) {
    if (period === "week")
        return { first: monday(date), last: addDays(monday(date), 6) };
    if (period === "year")
        return { first: `${date.slice(0, 4)}-01-01`, last: `${date.slice(0, 4)}-12-31` };
    const first = `${date.slice(0, 7)}-01`;
    const next = `${addDays(first, 31).slice(0, 7)}-01`;
    return { first, last: addDays(next, -1) };
}
// "29 December 2026, 15:30"
export const stampText = (t) => `${dayMonth(dateOf(t))} ${t.slice(0, 4)}, ${hhmm(t)}`;
