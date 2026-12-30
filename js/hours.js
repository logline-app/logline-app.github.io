// Typed and shown hours; a port of src/core/hours.cpp. Minutes are integers.
// Minutes from "7.3", "7,3" or "7:18"; null if the text is none of these.
export function parseHours(text) {
    const s = text.trim();
    const hm = /^(\d{1,5}):([0-5]\d)$/.exec(s);
    if (hm)
        return Number(hm[1]) * 60 + Number(hm[2]);
    const dec = /^(\d{0,5})(?:[.,](\d{0,4}))?$/.exec(s);
    if (!dec)
        return null;
    const h = dec[1] ?? "";
    const f = dec[2] ?? "";
    if (h === "" && f === "")
        return null;
    // f/scale hours in minutes, rounded half up, in integers.
    const scale = 10 ** f.length;
    return Number(h) * 60 + Math.floor((Number(f) * 120 + scale) / (2 * scale));
}
// "50", "62.5" or "62,5"; null if the text is none of these.
export function parseNumber(text) {
    const s = text.trim();
    return /^\d{1,5}([.,]\d{1,2})?$/.test(s) ? Number(s.replace(",", ".")) : null;
}
// Decimal hours with at most two decimals. Reads back to the same minutes.
export function formatHours(minutes) {
    const hundredths = Math.floor((Math.abs(minutes) * 200 + 60) / 120);
    const frac = String(hundredths % 100).padStart(2, "0").replace(/0+$/, "");
    return (minutes < 0 ? "-" : "") + Math.floor(hundredths / 100) + (frac ? "." + frac : "");
}
export const hoursText = (minutes) => `${formatHours(minutes)} h`;
export const signedHours = (minutes) => (minutes > 0 ? "+" : "") + hoursText(minutes);
// "18" or "1.5", and with the word: "1 day", "1.5 days"
export const daysNumber = (days) => String(Math.round(days * 10) / 10);
export const daysText = (days) => {
    const text = daysNumber(days);
    return `${text} ${text === "1" ? "day" : "days"}`;
};
