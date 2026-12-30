// A small PDF writer: text, lines and boxes on pages, for the reports. It uses
// the PDF's own Helvetica, so nothing is embedded or downloaded, and it runs at
// once: the share sheet must open straight from a tap. The font has the letters
// of Western Europe only; others lose their accents or become "?".
// --- Text ------------------------------------------------------------------
// Widths of the characters 32 to 255 in thousandths of the font size.
const RegularWidths = `
  278 278 355 556 556 889 667 191 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 278
  278 584 584 584 556 1015 667 667 722 722 667 611 778 722 278 500 667 556 833 722 778 667 778 722 667 611 722
  667 944 667 667 611 278 278 278 469 556 333 556 556 500 556 556 278 556 556 222 222 500 222 833 556 556 556
  556 333 500 278 556 500 722 500 500 500 334 260 334 584 0 556 0 222 556 333 1000 556 556 333 1000 667 333
  1000 0 611 0 0 222 222 333 333 350 556 1000 333 1000 500 333 944 0 500 667 278 333 556 556 556 556 260 556
  333 737 370 556 584 333 737 333 400 584 333 333 333 556 537 278 333 333 365 556 834 834 834 611 667 667 667
  667 667 667 1000 722 667 667 667 667 278 278 278 278 722 722 778 778 778 778 778 584 778 722 722 722 722 667
  667 611 556 556 556 556 556 556 889 500 556 556 556 556 278 278 278 278 556 556 556 556 556 556 556 584 611
  556 556 556 556 500 556 500`.trim().split(/\s+/).map(Number);
const BoldWidths = `
  278 333 474 556 556 889 722 238 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 333
  333 584 584 584 611 975 722 722 722 722 667 611 778 722 278 556 722 611 833 722 778 667 778 722 667 611 722
  667 944 667 667 611 333 278 333 584 556 333 556 611 556 611 556 333 611 611 278 278 556 278 889 611 611 611
  611 389 556 333 611 556 778 556 556 500 389 280 389 584 0 556 0 278 556 500 1000 556 556 333 1000 667 333
  1000 0 611 0 0 278 278 500 500 350 556 1000 333 1000 556 333 944 0 500 667 278 333 556 556 556 556 280 556
  333 737 370 556 584 333 737 333 400 584 333 333 333 611 556 278 333 333 365 556 834 834 834 611 722 722 722
  722 722 722 1000 722 667 667 667 667 278 278 278 278 722 722 778 778 778 778 778 584 778 722 722 722 722 667
  667 611 556 556 556 556 556 556 889 556 556 556 556 556 278 278 278 278 611 611 611 611 611 611 611 584 611
  611 611 611 611 556 611 556`.trim().split(/\s+/).map(Number);
// Characters 128 to 159 of the PDF's encoding (Windows-1252).
const Windows = "\u20ac\0\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\0\u017d\0"
    + "\0\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\0\u017e\u0178";
const Similar = {
    "\u2192": "->", "\u2190": "<-", "\u2212": "-", "\u2010": "-", "\u2011": "-", "\u2264": "<=", "\u2265": ">=",
    "\u0141": "L", "\u0142": "l", "\u0110": "D", "\u0111": "d", "\t": " ",
};
function encodeChar(c) {
    const code = c.codePointAt(0);
    if ((code >= 32 && code < 127) || (code >= 160 && code < 256))
        return c;
    const at = code > 0 ? Windows.indexOf(c) : -1;
    if (at >= 0)
        return String.fromCharCode(128 + at);
    const similar = Similar[c];
    if (similar !== undefined)
        return similar;
    // Control characters, and what only changes the character before it.
    if (/^[\p{C}\p{M}\p{Emoji_Modifier}]$/u.test(c))
        return "";
    const plain = c.normalize("NFKD");
    return plain === c ? "?" : [...plain].map(encodeChar).join("");
}
// One character code per byte of the PDF.
export const encode = (text) => [...text.normalize("NFC")].map(encodeChar).join("");
const encodedWidth = (bytes, { size, bold }) => {
    const widths = bold ? BoldWidths : RegularWidths;
    let sum = 0;
    for (let i = 0; i < bytes.length; ++i)
        sum += widths[bytes.charCodeAt(i) - 32];
    return sum * size / 1000;
};
export const textWidth = (text, font) => encodedWidth(encode(text), font);
export const lineHeight = ({ size }) => size * 1.2;
// The lines of a text in the given width: broken at spaces, or inside a word
// that is too long for a line of its own.
export function wrap(text, width, font) {
    return text.split(/\r\n|\r|\n/).flatMap(paragraph => {
        const lines = [];
        let line = "";
        for (const word of paragraph.trimEnd().split(" ")) {
            const longer = line === "" && lines.length === 0 ? word : `${line} ${word}`;
            if (textWidth(longer, font) <= width) {
                line = longer;
                continue;
            }
            if (line !== "")
                lines.push(line);
            line = "";
            for (const c of word) {
                if (line !== "" && textWidth(line + c, font) > width) {
                    lines.push(line);
                    line = "";
                }
                line += c;
            }
        }
        return [...lines, line];
    });
}
const num = (n) => String(Math.round(n * 100) / 100);
const rgb = (color) => [1, 3, 5].map(i => num(parseInt(color.slice(i, i + 2), 16) / 255)).join(" ");
const string = (bytes) => `(${bytes.replace(/[\\()]/g, "\\$&")})`;
// Sizes and positions are in points from the top left corner of the page.
export class Pdf {
    width;
    height;
    #title;
    #pages = [];
    constructor(title, width, height) {
        this.#title = title;
        this.width = width;
        this.height = height;
        this.newPage();
    }
    get pages() {
        return this.#pages.length;
    }
    newPage() {
        this.#pages.push([]);
    }
    // One line of text. y is the top of the line; x is its left or right end or
    // its centre. page: another one than the last.
    text(x, y, text, font, color = "#000000", align = "left", page = this.pages) {
        const bytes = encode(text);
        if (bytes === "")
            return;
        const left = x - (align === "left" ? 0 : encodedWidth(bytes, font) / (align === "right" ? 1 : 2));
        const base = y + lineHeight(font) / 2 + font.size * 0.35; // capitals are in the middle
        this.#pages[page - 1].push(`BT /${font.bold ? "F2" : "F1"} ${num(font.size)} Tf ${rgb(color)} rg `
            + `${num(left)} ${num(this.height - base)} Td ${string(bytes)} Tj ET`);
    }
    rect(x, y, width, height, fill, border) {
        this.#pages.at(-1).push(`${rgb(fill)} rg ${border ? this.#pen(border) : ""}`
            + `${num(x)} ${num(this.height - y - height)} ${num(width)} ${num(height)} re ${border ? "B" : "f"}`);
    }
    line(points, stroke) {
        this.#pages.at(-1).push(this.#pen(stroke)
            + points.map(([x, y], i) => `${num(x)} ${num(this.height - y)} ${i === 0 ? "m" : "l"}`).join(" ") + " S");
    }
    #pen({ color, width, dash }) {
        return `${rgb(color)} RG ${num(width)} w 1 j [${dash ? dash.map(num).join(" ") : ""}] 0 d `;
    }
    // The finished file.
    bytes() {
        const font = (name) => `<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`;
        const first = 6; // the objects of the pages, two for each
        const objects = [
            "<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /DisplayDocTitle true >> >>",
            `<< /Type /Pages /Count ${this.pages} /Kids [${this.#pages.map((_, i) => `${first + 2 * i} 0 R`).join(" ")}]`
                + ` /MediaBox [0 0 ${num(this.width)} ${num(this.height)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> >>`,
            font("Helvetica"), font("Helvetica-Bold"),
            `<< /Title ${utf16(this.#title)} /Creator (Logline) >>`,
            ...this.#pages.flatMap((drawn, i) => {
                const content = drawn.join("\n");
                return [`<< /Type /Page /Parent 2 0 R /Contents ${first + 2 * i + 1} 0 R >>`,
                    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`];
            }),
        ];
        let file = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n";
        const offsets = objects.map((object, i) => {
            const at = file.length;
            file += `${i + 1} 0 obj\n${object}\nendobj\n`;
            return at;
        });
        const table = file.length;
        file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
            + offsets.map(at => `${String(at).padStart(10, "0")} 00000 n \n`).join("")
            + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${table}\n%%EOF\n`;
        return Uint8Array.from(file, c => c.charCodeAt(0));
    }
}
// The title is not drawn, so it can have any characters.
const utf16 = (text) => `<FEFF${Array.from({ length: text.length }, (_, i) => text.charCodeAt(i).toString(16).padStart(4, "0")).join("")}>`;
