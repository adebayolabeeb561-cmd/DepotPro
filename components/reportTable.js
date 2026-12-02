import {
  formatNaira,
  formatNumber,
  escapeHtml,
  koboToNairaText,
  toCSV,
  toISODate,
} from "../utils.js";

const isNumeric = (type) => type !== "text";

// One table cell, formatted by its column type.
function cellHtml(value, type) {
  if (type === "text") return escapeHtml(value ?? "");
  if (value === undefined || value === "") return ""; // e.g. a total that doesn't apply
  if (value === null) return '<span class="muted">—</span>';
  if (type === "money") return `<span class="${value < 0 ? "owes" : ""}">${formatNaira(value)}</span>`; // a loss shows in red
  if (type === "percent") return `${value}%`;
  return formatNumber(value); // "int" and "qty"
}

// The table for any report: { columns, rows, totals }.
export function createReportTable(report) {
  if (report.rows.length === 0) {
    return `<p class="empty-state empty-state--big">No data for this period.</p>`;
  }

  const head = report.columns
    .map((c) => `<th class="${isNumeric(c.type) ? "num" : ""}">${escapeHtml(c.label)}</th>`)
    .join("");

  const body = report.rows
    .map(
      (row) => `
      <tr class="${row.strong ? "row-strong" : ""}">
        ${report.columns.map((c) => `<td class="${isNumeric(c.type) ? "num" : ""}">${cellHtml(row[c.key], c.type)}</td>`).join("")}
      </tr>`
    )
    .join("");

  const foot = report.totals
    ? `<tfoot><tr>${report.columns
        .map((c, index) =>
          index === 0
            ? "<td>Total</td>"
            : `<td class="${isNumeric(c.type) ? "num" : ""}">${cellHtml(report.totals[c.key], c.type)}</td>`
        )
        .join("")}</tr></tfoot>`
    : "";

  return `
    <div class="table-scroll report-scroll">
      <table class="data-table report-table">
        <thead><tr>${head}</tr></thead>
        <tbody>${body}</tbody>
        ${foot}
      </table>
    </div>`;
}

// ==========================================================
// CSV: money as plain naira numbers (500000 kobo -> 5000.00)
// ==========================================================
function csvValue(value, type) {
  if (value === null || value === undefined || value === "") return "";
  if (type === "money") return koboToNairaText(value, true);
  return value;
}

export function reportToCsv(report) {
  const rows = [report.columns.map((c) => c.label)];
  for (const row of report.rows) {
    rows.push(report.columns.map((c) => csvValue(row[c.key], c.type)));
  }
  if (report.totals) {
    rows.push(report.columns.map((c, index) => (index === 0 ? "Total" : csvValue(report.totals[c.key], c.type))));
  }
  return toCSV(rows);
}

// ==========================================================
// PRINT: the full table (no scrolling) is built in a hidden area that only
// shows when printing, then the print dialog opens ("Save as PDF" is in it).
// ==========================================================
export function printReportTable(report, subtitle) {
  let area = document.getElementById("print-area");
  if (!area) {
    area = document.createElement("div");
    area.id = "print-area";
    document.body.appendChild(area);
  }

  const align = (c) => (isNumeric(c.type) ? ' style="text-align:right"' : "");
  const head = report.columns.map((c) => `<th${align(c)}>${escapeHtml(c.label)}</th>`).join("");
  const body = report.rows
    .map(
      (row) => `<tr${row.strong ? ' style="font-weight:bold"' : ""}>${report.columns
        .map((c) => `<td${align(c)}>${cellHtml(row[c.key], c.type)}</td>`)
        .join("")}</tr>`
    )
    .join("");
  const foot = report.totals
    ? `<tr style="font-weight:bold">${report.columns
        .map((c, index) => `<td${align(c)}>${index === 0 ? "Total" : cellHtml(report.totals[c.key], c.type)}</td>`)
        .join("")}</tr>`
    : "";

  area.innerHTML = `
        ${getPrintHeaderHtml()}
    <h1>${escapeHtml(report.title)}</h1>
    <p>${escapeHtml(subtitle)}<br>Printed on ${escapeHtml(toISODate())}</p>
    <table><thead><tr>${head}</tr></thead><tbody>${body}${foot}</tbody></table>
    <p style="font-size:11px">${escapeHtml(report.note)}</p>`;
  window.print();
}