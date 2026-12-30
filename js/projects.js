// Project and project-hours rules; a port of ProjectRepo and DayController.
import { formatHours } from "./hours.js";
import { newId, RuleError } from "./model.js";
export const Colors = ["#4fa3e0", "#62c370", "#f2b134", "#e8743b", "#d9534f", "#c06c84",
    "#9b6fd6", "#3fbfb0", "#8d9aa5"];
export const inOrder = (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name);
export const projectsWith = (data, status) => data.projects.filter(p => p.status === status).sort(inOrder);
const get = (data, id) => {
    const p = data.projects.find(x => x.id === id);
    if (!p)
        throw new RuleError("No such project");
    return p;
};
// Names must differ by more than case. Keeping the current one is allowed.
function checkName(data, id, name) {
    if (name === "")
        throw new RuleError("The project needs a name");
    for (const p of data.projects) {
        if (p.id !== id && p.name.toLowerCase() === name.toLowerCase())
            throw new RuleError(`A project named "${p.name}" already exists`);
    }
}
const nextOrder = (data) => data.projects.reduce((max, p) => Math.max(max, p.sortOrder), -1) + 1;
export function addProject(data, name, code, color, now) {
    name = name.trim();
    checkName(data, "", name);
    const p = {
        id: newId(), name, code: code.trim(), color, status: "active", sortOrder: nextOrder(data),
        createdAt: now, updatedAt: now, archivedAt: null,
    };
    return { ...data, projects: [...data.projects, p] };
}
const change = (data, id, fields, now) => ({
    ...data,
    projects: data.projects.map(p => (p.id === id ? { ...p, ...fields, updatedAt: now } : p)),
});
export function updateProject(data, id, name, code, color, now) {
    name = name.trim();
    if (get(data, id).name !== name)
        checkName(data, id, name);
    return change(data, id, { name, code: code.trim(), color }, now);
}
export const archiveProject = (data, id, now) => change(data, get(data, id).id, { status: "archived", archivedAt: now }, now);
// Back to the end of the list.
export const restoreProject = (data, id, now) => change(data, get(data, id).id, { status: "active", archivedAt: null, sortOrder: nextOrder(data) }, now);
// A 0 h tag is not use.
export const isUsed = (data, id) => data.allocations.some(a => a.projectId === id && a.minutes > 0);
export function removeProject(data, id) {
    if (isUsed(data, id))
        throw new RuleError("The project has hours; archive it instead");
    return {
        ...data,
        projects: data.projects.filter(p => p.id !== id),
        allocations: data.allocations.filter(a => a.projectId !== id),
    };
}
// The day's project hours, in project order.
export function dayAllocations(data, date) {
    return data.allocations.filter(a => a.workDate === date)
        .map(row => ({ row, project: get(data, row.projectId) }))
        .sort((a, b) => inOrder(a.project, b.project));
}
export const taggedMinutes = (data, date) => data.allocations.reduce((sum, a) => sum + (a.workDate === date ? a.minutes : 0), 0);
export function tagProject(data, date, projectId, now) {
    if (data.allocations.some(a => a.workDate === date && a.projectId === projectId))
        return data;
    if (get(data, projectId).status !== "active")
        throw new RuleError("No such active project");
    const row = {
        id: newId(), workDate: date, projectId, minutes: 0, createdAt: now, updatedAt: now,
    };
    return { ...data, allocations: [...data.allocations, row] };
}
export const untagProject = (data, date, projectId) => ({
    ...data,
    allocations: data.allocations.filter(a => a.workDate !== date || a.projectId !== projectId),
});
// Tagged hours may not exceed worked time. Lowering is always allowed, also
// when the day is already over-tagged (its intervals were shortened).
export function setHours(data, date, projectId, minutes, worked, now) {
    const row = data.allocations.find(a => a.workDate === date && a.projectId === projectId);
    if (!row)
        throw new RuleError("The project is not tagged on this day");
    if (minutes === row.minutes)
        return data;
    const untagged = worked - taggedMinutes(data, date);
    if (minutes - row.minutes > Math.max(0, untagged)) {
        throw new RuleError(untagged > 0
            ? `Only ${formatHours(untagged)} h of worked time is untagged`
            : "All worked time is already tagged");
    }
    return {
        ...data,
        allocations: data.allocations.map(a => (a === row ? { ...a, minutes, updatedAt: now } : a)),
    };
}
// A step up adds at most what is still untagged; a step down stops at 0.
export function stepHours(data, date, projectId, delta, worked, now) {
    const row = data.allocations.find(a => a.workDate === date && a.projectId === projectId);
    const untagged = worked - taggedMinutes(data, date);
    if (delta > 0 && untagged > 0)
        delta = Math.min(delta, untagged);
    return setHours(data, date, projectId, Math.max(0, (row?.minutes ?? 0) + delta), worked, now);
}
