// CSV as Excel in a Finnish locale reads it; a port of src/core/csv.cpp:
// UTF-8 with a byte order mark, ';' between fields, CRLF between rows.
export const Bom = "\uFEFF";
const field = (value) => /[;"\r\n]|^ | $/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
export const csvRow = (fields) => fields.map(field).join(";") + "\r\n";
