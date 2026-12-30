// The day's own text; a port of DayRepo.
import { newId } from "./model.js";
export const tasksText = (data, date) => data.days.find(d => d.workDate === date)?.tasksText ?? "";
// Stored as typed, line breaks included. A day without text has no row.
export function setTasksText(data, date, text, now) {
    if (text.trim() === "")
        text = "";
    if (text === tasksText(data, date))
        return data;
    const old = data.days.find(d => d.workDate === date);
    const others = data.days.filter(d => d !== old);
    if (text === "")
        return { ...data, days: others };
    const row = old ? { ...old, tasksText: text, updatedAt: now }
        : { id: newId(), workDate: date, tasksText: text, createdAt: now, updatedAt: now };
    return { ...data, days: [...others, row] };
}
