// Quotes every cell, and defuses spreadsheet formulas in text that may come from OCR (vendor names etc).
export function toCsv(rows) {
    const cell = (v) => {
        let s = String(v ?? "");
        if (typeof v === "string" && /^[=+\-@\t\r]/.test(s))
            s = `'${s}`;
        return `"${s.replace(/"/g, '""')}"`;
    };
    return rows.map((r) => r.map(cell).join(",")).join("\n");
}
