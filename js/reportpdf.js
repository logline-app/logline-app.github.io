// The reports as PDF files, laid out as in the Sailfish app; a port of
// reportwriter.cpp and graphpainter.cpp (src/core). A4, with the period's
// graph above the table.
import { differenceText } from "./figures.js";
import { clockText, dayTicks, loggedRuns, ticksOf, timeAxis, totalsAxis } from "./graphs.js";
import { daysNumber, daysText, formatHours, hoursText } from "./hours.js";
import { lineHeight, Pdf, textWidth, wrap } from "./pdf.js";
import { percentText } from "./reports.js";
import { dayMonth, shortDate, stampText, timeText, weekday } from "./time.js";
const Dot = " · ";
const Mm = 72 / 25.4;
const Margin = 15 * Mm;
const Pad = 0.8 * Mm;
const TitleFont = { size: 14, bold: true };
const SummaryFont = { size: 9 };
const NoteFont = { size: 7.5 };
const CellFont = { size: 8 };
const BoldFont = { size: 8, bold: true };
const FootFont = { size: 7 };
const Dim = "#505050";
const left = (title, width) => ({ title, width, align: "left" });
const right = (title, width) => ({ title, width, align: "right" });
function tablePdf(t, c) {
    const [short, long] = [210 * Mm, 297 * Mm];
    const pdf = new Pdf(`${t.title}${Dot}${c.name}`, t.landscape ? long : short, t.landscape ? short : long);
    const width = pdf.width - 2 * Margin;
    const footTop = pdf.height - 12 * Mm - lineHeight(FootFont);
    const bottom = footTop - 2 * Mm;
    const columns = t.columns.filter(k => k !== null);
    const scale = width / columns.reduce((sum, k) => sum + k.width, 0);
    let at = Margin;
    const cells = columns.map((k, i) => {
        // Text after a column of numbers gets some room.
        const gap = k.align === "left" && columns[i - 1]?.align === "right" ? 3 * Mm : 0;
        const cell = { x: at + gap, width: k.width * scale - gap, align: k.align };
        at += k.width * scale;
        return cell;
    });
    const row = (texts, font) => ({
        lines: texts.filter((_, i) => t.columns[i] !== null)
            .map((text, i) => wrap(text, cells[i].width - 2 * Pad, font)),
        font,
    });
    const heightOf = (r) => Math.max(...r.lines.map(l => l.length)) * lineHeight(r.font) + 2 * Pad;
    const drawRow = (top, r) => r.lines.forEach((lines, i) => {
        const { x, width: w, align } = cells[i];
        lines.forEach((line, n) => pdf.text(align === "right" ? x + w - Pad : x + Pad, top + Pad + n * lineHeight(r.font), line, r.font, "#000000", align));
    });
    const header = row(t.columns.map(k => k?.title ?? ""), BoldFont);
    // A row that is taller than a page goes on on the next one.
    const most = Math.floor((bottom - Margin - heightOf(header) - 2 * Pad) / lineHeight(CellFont));
    const split = (r) => Array.from({ length: Math.ceil(Math.max(...r.lines.map(l => l.length)) / most) }, (_, i) => ({ ...r, lines: r.lines.map(l => l.slice(i * most, (i + 1) * most)) }));
    let y = Margin;
    const paragraph = (text, font, color) => {
        for (const line of wrap(text, width, font)) {
            pdf.text(Margin, y, line, font, color);
            y += lineHeight(font);
        }
    };
    const drawHeader = () => {
        pdf.rect(Margin, y, width, heightOf(header), "#e8e8e8");
        drawRow(y, header);
        y += heightOf(header);
    };
    paragraph(`${t.title}${Dot}${c.name}`, TitleFont);
    y += Mm;
    for (const line of summary(c))
        paragraph(line, SummaryFont);
    if (t.note) {
        y += Mm;
        paragraph(t.note, NoteFont, Dim);
    }
    y += 3 * Mm;
    if (c.graph.worked.at(-1) > 0) {
        const height = (t.landscape ? 80 : 65) * Mm; // upright, a year with four projects fits on one page
        drawGraph(pdf, { x: Margin, y, width, height }, c.graph);
        y += height + 4 * Mm;
    }
    const rows = [...t.rows.map(r => row(r, CellFont)), ...(t.total ? [row(t.total, BoldFont)] : [])].flatMap(split);
    rows.forEach((r, i) => {
        const height = heightOf(r);
        if (y + (i === 0 ? heightOf(header) : 0) + height > bottom) {
            pdf.newPage();
            y = Margin;
            drawHeader();
        }
        else if (i === 0) {
            drawHeader();
        }
        if (r.font.bold)
            pdf.line([[Margin, y], [Margin + width, y]], { color: "#000000", width: 0.3 * Mm });
        drawRow(y, r);
        y += height;
        pdf.line([[Margin, y], [Margin + width, y]], { color: "#c0c0c0", width: 0.15 * Mm });
    });
    for (let page = 1; page <= pdf.pages; ++page) {
        pdf.text(Margin, footTop, `Logline${Dot}generated ${stampText(c.now)}`, FootFont, Dim, "left", page);
        pdf.text(Margin + width, footTop, `Page ${page} / ${pdf.pages}`, FootFont, Dim, "right", page);
    }
    return pdf.bytes();
}
// The lines under the title.
function summary({ report: r, target }) {
    return [
        (r.myHourMinutes > 0
            ? `Worked ${hoursText(r.workedMinutes)} + MyHour ${hoursText(r.myHourMinutes)} = ${hoursText(r.workedMinutes + r.myHourMinutes)}`
            : `Worked ${hoursText(r.workedMinutes)}`) + `${Dot}${daysText(r.daysWorked)}`,
        ...(target ? [`${target.text}${Dot}${differenceText(target)}`] : []),
        ...(r.remoteMinutes > 0 ? [`Remote ${hoursText(r.remoteMinutes)}${Dot}${daysText(r.remoteDays)}`] : []),
    ];
}
// --- Graph -----------------------------------------------------------------
// The logged times on the left axis and the hours adding up on the right one,
// in one graph; the Graphs page has them in two.
function drawGraph(pdf, area, g) {
    const font = NoteFont;
    const line = lineHeight(font);
    const grid = { color: "#c8c8c8", width: 0.12 * Mm };
    const nominal = { color: "#303030", width: 0.35 * Mm };
    const worked = { color: "#c0391b", width: 0.55 * Mm };
    const annual = { color: "#707070", width: 0.3 * Mm, dash: [1.8 * Mm, 1.2 * Mm] };
    const [bar, free, absent] = ["#9fc5e8", "#f0f0f0", "#fbe5b6"];
    const yearly = g.days.length > 31; // weekends are only noise there
    const shade = (d) => (d.absent ? absent : !d.workingDay && !yearly ? free : null);
    const shades = new Set(g.days.map(shade));
    // Wrapped to the width.
    const legend = [];
    let x = 0, row = 0;
    const swatch = 5 * Mm;
    const add = (text, look) => {
        const width = swatch + Mm + textWidth(text, font);
        if (x > 0 && x + width > area.width) {
            x = 0;
            ++row;
        }
        legend.push({ text, look, x, row });
        x += width + 4 * Mm;
    };
    add("Logged time (left axis)", bar);
    add(`Cumulative worked${g.myHourMin > 0 ? ", with MyHour" : ""} (right axis)`, worked);
    if (g.nominal)
        add("Cumulative nominal, less days off (right axis)", nominal);
    if (g.annualMin > 0)
        add(`Annual target ${hoursText(g.annualMin)}`, annual);
    if (shades.has(free))
        add("Weekend or holiday", free);
    if (shades.has(absent))
        add("Day off", absent);
    const time = timeAxis(g.days);
    const hours = totalsAxis(g);
    const legendHeight = (row + 1) * line;
    const plotLeft = area.x + textWidth("00:00", font) + 1.5 * Mm;
    const plotRight = area.x + area.width - textWidth(`${hours.last / 60} h`, font) - 2 * Mm;
    const top = area.y + line / 2;
    const bottom = area.y + area.height - line - legendHeight - 2 * Mm;
    const column = (plotRight - plotLeft) / g.days.length;
    const dayX = (day) => plotLeft + day * column;
    const timeY = (minute) => top + (minute - time.first) / (time.last - time.first) * (bottom - top);
    const hoursY = (minutes) => bottom - minutes / hours.last * (bottom - top);
    g.days.forEach((d, i) => {
        const color = shade(d);
        if (color)
            pdf.rect(dayX(i), top, column, bottom - top, color);
    });
    for (const m of ticksOf(time)) {
        // Only across days with hours, as on the Graphs page.
        for (const r of loggedRuns(g.days))
            pdf.line([[dayX(r.first), timeY(m)], [dayX(r.first + r.count), timeY(m)]], grid);
        pdf.text(plotLeft - Mm, timeY(m) - line / 2, clockText(m), font, Dim, "right");
    }
    for (const d of dayTicks(g.days)) {
        const at = (part) => plotLeft + part * (plotRight - plotLeft);
        if (d.line !== null)
            pdf.line([[at(d.line), top], [at(d.line), bottom]], grid);
        pdf.text(at(d.at), bottom + 0.5 * Mm, d.text, font, Dim, "center");
    }
    g.days.forEach((d, i) => {
        for (const b of d.spans)
            pdf.rect(dayX(i + 0.1), timeY(b.from), 0.8 * column, timeY(b.to) - timeY(b.from), bar);
    });
    const frame = { color: Dim, width: 0.2 * Mm };
    pdf.line([[plotLeft, top], [plotLeft, bottom], [plotRight, bottom], [plotRight, top]], frame);
    for (const m of ticksOf(hours)) {
        pdf.line([[plotRight, hoursY(m)], [plotRight + Mm, hoursY(m)]], frame);
        pdf.text(plotRight + 1.5 * Mm, hoursY(m) - line / 2, `${m / 60} h`, font, Dim);
    }
    // Each day's total is at the end of its column.
    const totals = (values, from, stroke) => pdf.line(values.map((n, i) => [dayX(from + i), hoursY(n)]), stroke);
    if (g.annualMin > 0)
        pdf.line([[plotLeft, hoursY(g.annualMin)], [plotRight, hoursY(g.annualMin)]], annual);
    if (g.nominal)
        totals(g.nominal.totals, g.nominal.from, nominal);
    totals(g.worked, 0, worked);
    for (const { text, look, x: at, row: n } of legend) {
        const y = area.y + area.height - legendHeight + n * line;
        if (typeof look === "string")
            pdf.rect(area.x + at, y + 0.2 * line, swatch, 0.6 * line, look, grid);
        else
            pdf.line([[area.x + at, y + line / 2], [area.x + at + swatch, y + line / 2]], look);
        pdf.text(area.x + at + swatch + Mm, y, text, font, Dim);
    }
}
// --- Reports ---------------------------------------------------------------
const orEmpty = (minutes) => (minutes > 0 ? formatHours(minutes) : "");
const signed = (minutes) => (minutes > 0 ? "+" : "") + formatHours(minutes);
const projectLines = (projects) => projects.map(p => `${p.project.name} ${formatHours(p.minutes)}`).join("\n");
// Every day of a week or month.
export function daysPdf(c) {
    const r = c.report;
    return tablePdf({
        title: "Days", landscape: true, note: "",
        // In mm of the 267 mm line; the numbers fit "1600.37".
        columns: [left("Date", 22), right("Start", 13), right("End", 16), right("Breaks", 15), right("Worked", 16),
            r.remoteMinutes > 0 ? right("Remote", 16) : null, r.myHourMinutes > 0 ? right("MyHour", 16) : null,
            left("Projects", 55), left("Tasks", 98)],
        rows: r.days.map(d => [
            `${weekday(d.date).slice(0, 3)} ${shortDate(d.date)}`,
            d.start ? timeText(d.start, d.date) : "", d.end ? timeText(d.end, d.date) : d.running ? "running" : "",
            orEmpty(d.breakMinutes), d.start ? formatHours(d.workedMinutes) : "", orEmpty(d.remoteMinutes),
            orEmpty(d.myHourMinutes), projectLines(d.projects), d.tasks,
        ]),
        total: ["Total", "", "", formatHours(r.days.reduce((sum, d) => sum + d.breakMinutes, 0)), formatHours(r.workedMinutes),
            formatHours(r.remoteMinutes), formatHours(r.myHourMinutes), projectLines(r.projects), ""],
    }, c);
}
// Every month of a year.
export function monthsPdf(c) {
    const { report: r, target } = c;
    const targets = r.months.map(m => c.monthTarget(m.first));
    const sum = (of) => targets.reduce((all, t) => all + (t ? of(t) : 0), 0);
    // The months of annual working time do not add up to the contract's total.
    const adds = target !== null && !target.annual;
    return tablePdf({
        title: "Months", landscape: false,
        note: [
            target?.annual && "Months are compared with their working days, the year with the contract's total, which leaves room for vacation.",
            targets.some(t => t?.soFar) && "The difference of the current month is by today.",
            targets.some(t => t) && r.myHourMinutes > 0 && "MyHour is in the difference.",
        ].filter(Boolean).join(" "),
        // In mm of the 180 mm line.
        columns: [left("Month", 22), right("Days worked", 16), r.remoteMinutes > 0 ? right("Remote days", 16) : null,
            right("Worked", 17), r.myHourMinutes > 0 ? right("MyHour", 16) : null,
            ...(targets.some(t => t) ? [right("Target", 17), right("Difference", 21)] : [null, null]),
            left("Projects", 55)],
        rows: r.months.map((m, i) => {
            const t = targets[i];
            return [dayMonth(m.first).split(" ")[1], String(m.daysWorked), m.remoteMinutes > 0 ? daysNumber(m.remoteDays) : "",
                formatHours(m.workedMinutes), orEmpty(m.myHourMinutes),
                t ? formatHours(t.targetMin) : "", t ? signed(t.differenceMin) : "", projectLines(m.projects)];
        }),
        total: ["Total", String(r.daysWorked), daysNumber(r.remoteDays), formatHours(r.workedMinutes),
            formatHours(r.myHourMinutes), adds ? formatHours(sum(t => t.targetMin)) : "",
            adds ? signed(sum(t => t.differenceMin)) : "", projectLines(r.projects)],
    }, c);
}
// The totals of each project in the period.
export function projectsPdf(c) {
    const r = c.report;
    const row = (name, code, minutes, days) => [name, code, formatHours(minutes), String(days), percentText(minutes, r.workedMinutes)];
    const rows = r.projects.map(p => row(p.project.name + (p.project.status === "archived" ? " (archived)" : ""), p.project.code, p.minutes, p.days));
    if (r.untaggedMinutes > 0)
        rows.push(row("Untagged", "", r.untaggedMinutes, r.untaggedDays));
    return tablePdf({
        title: "Projects", landscape: false,
        note: (r.myHourMinutes > 0 ? "% of worked is of worked time without MyHour." : "")
            + (r.overMinutes > 0 ? ` Some days have more project hours than worked time, ${hoursText(r.overMinutes)} in all.` : ""),
        columns: [left("Project", 80), r.projects.some(p => p.project.code) ? left("Code", 30) : null,
            right("Hours", 22), right("Days", 18), right("% of worked", 30)],
        rows: rows.length > 0 ? rows : [["No project hours", "", "", "", ""]],
        total: null,
    }, c);
}
