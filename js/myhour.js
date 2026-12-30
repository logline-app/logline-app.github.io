// MyHour: up to an hour of wellbeing time a week that counts as worked; a
// port of MyHourController and MyHourRepo (src/core). One entry in an ISO
// week, on a weekday. One that is not used by Friday is lost.
import { Contracts } from "./contracts.js";
import { newId, RuleError } from "./model.js";
import { addDays, isoWeekday, monday, shortDate, weekday } from "./time.js";
export const MaxMinutes = 60;
export const myHourOf = (data, date) => data.myHours.find(m => monday(m.workDate) === monday(date));
// On that very day, not only in its week.
export const myHourOn = (data, date) => data.myHours.find(m => m.workDate === date)?.minutes ?? 0;
export const myHourByDate = (data) => new Map(data.myHours.map(m => [m.workDate, m.minutes]));
// Shown if the contract of today has it, or if it is used: what is logged
// counts even if the contract is changed later.
export const hasMyHour = (data, today) => myHourOf(data, today) !== undefined
    || data.contracts.find(c => c.start === new Contracts(data.contracts).at(today)?.start)?.myHour === true;
// An unused one can still be logged.
export const isOpen = (today) => isoWeekday(today) <= 5;
const dayText = (d) => `${weekday(d).slice(0, 3)} ${shortDate(d)}`;
export function myHourText(data, today) {
    const m = myHourOf(data, today);
    if (m)
        return `${m.minutes} min, ${dayText(m.workDate)}`;
    return !isOpen(today) ? "Expired" : isoWeekday(today) === 5 ? "Unused, expires today" : "Unused, expires Friday";
}
// Monday to Friday of the week of today.
export const myHourDays = (today) => [0, 1, 2, 3, 4].map(i => addDays(monday(today), i))
    .map(date => ({ date, text: dayText(date) + (date === today ? " (today)" : "") }));
// Logs this week's MyHour, or changes it.
export function saveMyHour(data, date, minutes, note, today, now) {
    const old = myHourOf(data, today);
    if (!old && !isOpen(today))
        throw new RuleError("This week's MyHour expired on Friday");
    if (!myHourDays(today).some(d => d.date === date))
        throw new RuleError("MyHour can be logged from Monday to Friday of this week");
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > MaxMinutes)
        throw new RuleError(`MyHour is from 1 to ${MaxMinutes} minutes`);
    note = note.trim();
    if (old && old.workDate === date && old.minutes === minutes && old.note === note)
        return data;
    const row = { id: old?.id ?? newId(), workDate: date, minutes, note,
        createdAt: old?.createdAt ?? now, updatedAt: now };
    return { ...data, myHours: [...data.myHours.filter(m => m !== old), row] };
}
export const removeMyHour = (data, id) => ({ ...data, myHours: data.myHours.filter(m => m.id !== id) });
