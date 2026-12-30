export const EmptyData = { intervals: [], projects: [], allocations: [], days: [] };
// A refusal with a message for the user. Nothing has changed.
export class RuleError extends Error {
}
export const newId = () => crypto.randomUUID();
