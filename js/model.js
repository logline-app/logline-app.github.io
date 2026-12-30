export const EmptyData = { intervals: [], projects: [], allocations: [], days: [],
    contracts: [], daysOff: [], adjustments: [], myHours: [] };
// A refusal with a message for the user. Nothing has changed.
export class RuleError extends Error {
}
export const newId = () => crypto.randomUUID();
