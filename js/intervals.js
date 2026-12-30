// Interval rules; a port of IntervalRepo and IntervalEditor (src/core).
// Intervals never overlap, and at most one is running. A gap shorter than a
// minute between two intervals of the same date is not a break: Play resumes
// the paused interval, and an edit that leaves such a gap merges the two.
import { newId, RuleError } from "./model.js";
import { addDays, addSecs, at, dateOf, hhmm, secsBetween } from "./time.js";
const MinBreakSecs = 60;
const MaxSecs = 24 * 3600;
// A running interval keeps yesterday on the page until this hour.
const LateWorkUntil = "06";
export const running = (rows) => rows.find(w => w.end === null);
export const forDate = (rows, date) => rows.filter(w => w.workDate === date).sort((a, b) => (a.start < b.start ? -1 : 1));
// The day being worked on: today, or yesterday while an interval started
// then is still running and it is before 06:00.
export function workDay(rows, now) {
    const today = dateOf(now);
    const r = running(rows);
    return r && r.workDate === addDays(today, -1) && now.slice(11, 13) < LateWorkUntil
        ? r.workDate : today;
}
// The running interval if Pause was forgotten on an earlier day.
export function staleInterval(rows, now) {
    const r = running(rows);
    return r && r.workDate < workDay(rows, now) ? r : undefined;
}
// The day to show: the wanted past day, or the day being worked on. Later
// days cannot be opened.
export function dayToShow(rows, wanted, now) {
    const current = workDay(rows, now);
    return wanted !== null && wanted < current ? wanted : current;
}
// Suggested 'HH:mm' times for a new interval, for the user to set; "" if
// there is nothing to suggest.
export function suggestNew(rows, date, now) {
    const last = forDate(rows, date).at(-1);
    if (date === workDay(rows, now)) { // from the last end up to now
        return [last ? (last.end ? hhmm(last.end) : "") : "08:00",
            hhmm(last && !last.end ? last.start : now)];
    }
    // A past day: an hour after the last interval if it fits in the day.
    if (last?.end && dateOf(last.end) === date && hhmm(last.end) < "23:00")
        return [hhmm(last.end), hhmm(addSecs(last.end, 3600))];
    return last ? ["", ""] : ["08:00", "16:00"];
}
// Per interval never negative (clock set back).
export const workedSeconds = (rows, now) => rows.reduce((sum, w) => sum + Math.max(0, secsBetween(w.start, w.end ?? now)), 0);
// Whole minutes of the day's total, so that rounding never adds up.
export const workedMinutes = (rows, now) => Math.floor(workedSeconds(rows, now) / 60);
function checkNoOverlap(rows, id, start, end) {
    for (const w of rows) {
        if (w.id !== id && (end === null || w.start < end) && (w.end === null || start < w.end))
            throw new RuleError("The time overlaps another interval");
    }
}
function insert(rows, start, end, source, now) {
    if (end !== null && end <= start)
        throw new RuleError("The end must be after the start");
    checkNoOverlap(rows, "", start, end);
    const row = {
        id: newId(), workDate: dateOf(start), start, end, source, createdAt: now, updatedAt: now,
    };
    return [[...rows, row], row.id];
}
function update(rows, id, start, end, source, now) {
    if (end !== null && end <= start)
        throw new RuleError("The end must be after the start");
    get(rows, id);
    checkNoOverlap(rows, id, start, end);
    return rows.map(w => w.id === id
        ? { ...w, workDate: dateOf(start), start, end, source, updatedAt: now } : w);
}
function get(rows, id) {
    const w = rows.find(x => x.id === id);
    if (!w)
        throw new RuleError("No such interval");
    return w;
}
// b's end goes to a, b is removed.
const join = (rows, a, b, now) => update(rows.filter(w => w.id !== b.id), a.id, a.start, b.end, "edited", now);
function mergeNeighbours(rows, id, now) {
    const day = forDate(rows, get(rows, id).workDate);
    const i = day.findIndex(w => w.id === id);
    const near = (a, b) => !!a && !!b && a.end !== null && a.end <= b.start && secsBetween(a.end, b.start) < MinBreakSecs;
    let w = day[i];
    const prev = day[i - 1];
    const next = day[i + 1];
    if (prev && near(prev, w)) {
        rows = join(rows, prev, w, now);
        w = get(rows, prev.id);
    }
    if (next && near(w, next))
        rows = join(rows, w, next, now);
    return rows;
}
const withRows = (data, intervals) => ({ ...data, intervals });
// Play: starts an interval, or resumes the latest one if it is today's and
// ended less than a minute ago, or if its rounded-up end is still ahead.
export function play(data, now) {
    const rows = data.intervals;
    if (running(rows))
        throw new RuleError("An interval is already running");
    const today = dateOf(now);
    const last = [...forDate(rows, addDays(today, -1)), ...forDate(rows, today)].at(-1);
    if (last && last.end !== null && last.start <= now) {
        const gap = secsBetween(last.end, now); // negative: the end is ahead
        if (gap > -60 && gap < (last.workDate === today ? MinBreakSecs : 0))
            return withRows(data, update(rows, last.id, last.start, null, last.source, now));
    }
    return withRows(data, insert(rows, now, null, "button", now)[0]);
}
// Pause: the interval's length is rounded up to whole minutes, so its end
// can be up to a minute ahead. Paused in the second it started: discarded.
export function pause(data, now) {
    const rows = data.intervals;
    const r = running(rows);
    if (!r)
        throw new RuleError("Nothing is running");
    const secs = secsBetween(r.start, now);
    if (secs < 0)
        throw new RuleError("The phone's clock is before the start of the interval");
    if (secs === 0)
        return remove(data, r.id);
    const end = addSecs(r.start, Math.ceil(secs / 60) * 60);
    // Not an edit: the source stays.
    return withRows(data, update(rows, r.id, r.start, end, r.source, now));
}
// The stored time if it is in the picked minute (it keeps its seconds),
// else the picked whole minute.
const pick = (picked, stored) => stored !== null && stored.slice(0, 16) === picked.slice(0, 16) ? stored : picked;
// Sets both ends, dates included. end null leaves a running interval running.
export function setRange(data, id, start, end, now) {
    const w = get(data.intervals, id);
    if (end === null && w.end !== null)
        throw new RuleError("The interval needs an end");
    const s = pick(start, w.start);
    const e = end === null ? null : pick(end, w.end);
    if (s === w.start && e === w.end)
        return data;
    if (e !== null && secsBetween(s, e) > MaxSecs)
        throw new RuleError("An interval can be at most 24 hours long");
    return withRows(data, mergeNeighbours(update(data.intervals, id, s, e, "edited", now), id, now));
}
// Adds a missing interval on date; times are 'HH:mm'. A neighbour less than
// a minute away, or overlapping by seconds only (stored times keep their
// seconds, picked ones have none), is merged with it.
export function addInterval(data, date, from, to, now) {
    let s = at(date, from);
    let e = at(date, to);
    if (e <= s)
        throw new RuleError("The end must be after the start");
    for (const w of [...forDate(data.intervals, addDays(date, -1)), ...forDate(data.intervals, date)]) {
        if (w.end !== null && w.start < s && s < w.end && w.end < addSecs(s, MinBreakSecs))
            s = w.end;
        if (addSecs(e, -MinBreakSecs) < w.start && w.start < e && (w.end === null || e < w.end))
            e = w.start;
    }
    if (e <= s)
        throw new RuleError("The time overlaps another interval");
    const [rows, id] = insert(data.intervals, s, e, "manual", now);
    return withRows(data, mergeNeighbours(rows, id, now));
}
export function remove(data, id) {
    return withRows(data, data.intervals.filter(w => w.id !== id));
}
// The end for a picked 'HH:mm': on the start's date, or the next day if that
// is before the start and already past (work past midnight).
export function endFor(start, time, now) {
    const same = at(dateOf(start), time);
    const next = at(addDays(dateOf(start), 1), time);
    return same <= start && next <= now ? next : same;
}
