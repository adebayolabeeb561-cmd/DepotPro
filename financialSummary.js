import { formatNaira, escapeHtml } from "../utils.js";

// "pnl" comes from getProfitAndLoss(). Gross and net profit are CALCULATED
// in financeService, never typed in, so this file only displays them.
export function createFinancialSummary(pnl, periodLabel) {
  const netClass = pnl.netProfitKobo >= 0 ? "net-positive" : "net-negative";

  const rows = [
    { label: "Sales revenue", kobo: pnl.revenueKobo },
    { label: "Cost of goods sold", kobo: pnl.costOfGoodsKobo },
    { label: "Gross profit", kobo: pnl.grossProfitKobo, strong: true },
    { label: "Expenses", kobo: pnl.expensesKobo },
    
    { label: "Stock write-offs (net)", kobo: pnl.stockAdjustmentsKobo },
  ];

  const rowsHtml = rows
    .map(
      (row) => `
      <div class="fin-row ${row.strong ? "fin-row--strong" : ""}">
        <span>${escapeHtml(row.label)}</span>
        <span>${formatNaira(row.kobo)}</span>
      </div>`
    )
    .join("");

  return `
    <section class="panel">
      <div class="panel-header">
        <h2 class="panel-title"><i data-lucide="file-text"></i> Financial Summary</h2>
        <span class="panel-note">${escapeHtml(periodLabel)}</span>
      </div>
      ${rowsHtml}
      <div class="fin-net ${netClass}">
        <div class="fin-net-label"><i data-lucide="trophy"></i> Net profit</div>
        <div class="fin-net-value">${formatNaira(pnl.netProfitKobo)}</div>
      </div>
      <p class="panel-note fin-footnote">
        Revenue counts credit sales when they are made, not when they are paid.
      </p>
    </section>
  `;
}