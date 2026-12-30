// Interval rules; a port of IntervalRepo and IntervalEditor (src/core).
// Intervals never overlap, and at most one is running. A gap shorter than a
// minute between two intervals of the same date is not a break: Play resumes
// the paused interval, and an edit that leaves such a gap merges the two.
// Remote flag: edits keep it, both parts of a split interval have it, and
// merged intervals take the earlier one's.
import { newId, RuleError } from "./model.js";
import { addDays, addSecs, at, dateOf, hhmm, secsBetween } from "./time.js";
const MinBreakSecs = 60;
const MaxSecs = 24 * 3600;
const LunchSecs = 3600;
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
// there is nothing to suggest. dayMin is the length of a day's work.
export function suggestNew(rows, date, now, dayMin = 480) {
    const last = forDate(rows, date).at(-1);
    if (date === workDay(rows, now)) { // from the last end up to now
        return [last ? (last.end ? hhmm(last.end) : "") : "08:00",
            hhmm(last && !last.end ? last.start : now)];
    }
    // A past day: an hour after the last interval if it fits in the day.
    if (last?.end && dateOf(last.end) === date && hhmm(last.end) < "23:00")
        return [hhmm(last.end), hhmm(addSecs(last.end, 3600))];
    return last ? ["", ""]
        : ["08:00", hhmm(addSecs(at(date, "08:00"), Math.min(dayMin, 15 * 60) * 60))];
}
// Per interval never negative (clock set back).
export const workedSeconds = (rows, now) => rows.reduce((sum, w) => sum + Math.max(0, secsBetween(w.start, w.end ?? now)), 0);
// Whole minutes of the day's total, so that rounding never adds up.
export const workedMinutes = (rows, now) => Math.floor(workedSeconds(rows, now) / 60);
// When the day's work reaches dayMin, counting only the breaks taken; a guess
// until it has. After a pause, or before the first interval, as if work went
// on now. A port of the done-at of buildTimeline (src/core).
export function doneAt(rows, now, dayMin) {
    let need = dayMin * 60;
    for (const w of rows) {
        const secs = Math.max(0, secsBetween(w.start, w.end ?? now));
        if (secs >= need)
            return { time: addSecs(w.start, need), reached: true };
        need -= secs;
    }
    // Pause rounds up, so the end can be ahead.
    const end = rows.at(-1)?.end;
    return { time: addSecs(end && end > now ? end : now, need), reached: false };
}
// workedMinutes() of each date with intervals.
export function workedByDate(rows, now) {
    const byDate = new Map();
    for (const w of rows) {
        const day = byDate.get(w.workDate);
        if (day)
            day.push(w);
        else
            byDate.set(w.workDate, [w]);
    }
    return new Map([...byDate].map(([date, day]) => [date, workedMinutes(day, now)]));
}
// As shown, between whole minutes. 0 without an interval before.
export const breakMinutes = (before, w) => before?.end ? Math.max(0, secsBetween(before.end.slice(0, 16) + ":00", w.start.slice(0, 16) + ":00") / 60) : 0;
function checkNoOverlap(rows, id, start, end) {
    for (const w of rows) {
        if (w.id !== id && (end === null || w.start < end) && (w.end === null || start < w.end))
            throw new RuleError("The time overlaps another interval");
    }
}
function insert(rows, start, end, source, remote, now) {
    if (end !== null && end <= start)
        throw new RuleError("The end must be after the start");
    checkNoOverlap(rows, "", start, end);
    const row = {
        id: newId(), workDate: dateOf(start), start, end, source, remote, createdAt: now, updatedAt: now,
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
// A new one is remote if the day's previous one is; the first is office.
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
    const remote = last?.workDate === today && last.remote;
    return withRows(data, insert(rows, now, null, "button", remote, now)[0]);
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
    // Remote as the interval before it on the date. As the next one if there
    // is none before, or if it merges with the next only (else a short
    // addition would change that one's flag).
    const day = forDate(data.intervals, date);
    const prev = day.filter(w => w.start < s).at(-1);
    const next = day.find(w => w.start >= s);
    const near = (a, b) => secsBetween(a, b) < MinBreakSecs;
    const joinsPrev = !!prev?.end && near(prev.end, s);
    const joinsNext = !!next && near(e, next.start);
    const remote = (!prev || (joinsNext && !joinsPrev) ? next : prev)?.remote ?? false;
    const [rows, id] = insert(data.intervals, s, e, "manual", remote, now);
    return withRows(data, mergeNeighbours(rows, id, now));
}
export function remove(data, id) {
    return withRows(data, data.intervals.filter(w => w.id !== id));
}
// Not an edit of the times: the source stays.
export function setRemote(data, id, remote, now) {
    if (get(data.intervals, id).remote === remote)
        return data;
    return withRows(data, data.intervals.map(w => (w.id === id ? { ...w, remote, updatedAt: now } : w)));
}
// Makes [from, to) unworked: intervals inside it are removed, ones reaching
// into it are trimmed, one spanning it is split (a running one runs on from to).
function cutBreak(data, from, to, now) {
    const hit = data.intervals.filter(w => w.start < to && (w.end === null || from < w.end));
    if (hit.length === 0)
        throw new RuleError(`No work is logged between ${hhmm(from)} and ${hhmm(to)}`);
    let rows = data.intervals;
    for (const w of hit) {
        const before = w.start < from;
        const after = w.end === null || to < w.end;
        if (before)
            rows = update(rows, w.id, w.start, from, "edited", now);
        if (before && after)
            rows = insert(rows, to, w.end, "edited", w.remote, now)[0];
        else if (after)
            rows = update(rows, w.id, to, w.end, "edited", now);
        else if (!before)
            rows = rows.filter(x => x.id !== w.id);
    }
    return withRows(data, rows);
}
// The "+1 h lunch" button. While logging on date the break ends now, else it
// starts at the day's first start + 4 h (seconds dropped).
export function addLunch(data, date, now) {
    const day = forDate(data.intervals, date);
    if (day.length === 0)
        throw new RuleError("Nothing is logged on this day");
    if (staleInterval(day, now))
        throw new RuleError("Set the missing end time first");
    const from = running(day) ? addSecs(now, -LunchSecs)
        : addSecs(day[0].start, 4 * 3600).slice(0, 16) + ":00";
    return cutBreak(data, from, addSecs(from, LunchSecs), now);
}
// The end for a picked 'HH:mm': on the start's date, or the next day if that
// is before the start and already past (work past midnight).
export function endFor(start, time, now) {
    const same = at(dateOf(start), time);
    const next = at(addDays(dateOf(start), 1), time);
    return same <= start && next <= now ? next : same;
}
