import { formatNaira, formatNairaCompact, escapeHtml } from "../utils.js";

let chartInstance = null;

// Categories aren't a fixed list, so colours are handed out in order.
// (Hex values matching the theme: blue, green, amber, purple, red, sky, pink, grey.)
const PALETTE = ["#1f6bff", "#22c55e", "#f59e0b", "#8b5cf6", "#ef4444", "#38bdf8", "#f472b6", "#94a3b8"];
const colorAt = (index) => PALETTE[index % PALETTE.length];

// "breakdown" comes from getExpenseBreakdown(): { totalKobo, items: [{ name, totalKobo, percent }] }
export function createExpenseCategoryCard(breakdown) {
  const title = `<div class="panel-header"><h2 class="panel-title"><i data-lucide="tag"></i> Expenses by Category</h2></div>`;

  if (breakdown.totalKobo === 0) {
    return `<section class="panel">${title}<p class="empty-state">No expenses in this period.</p></section>`;
  }

  const legend = breakdown.items
    .map(
      (item, index) => `
      <li class="legend-item">
        <span class="legend-dot" style="background: ${colorAt(index)}"></span>
        <div>
          <div class="legend-label">${escapeHtml(item.name)}</div>
          <div class="legend-count">${formatNaira(item.totalKobo)} (${item.percent}%)</div>
        </div>
      </li>`
    )
    .join("");

  return `
    <section class="panel">
      ${title}
      <div class="donut-layout">
        <div class="donut-wrap">
          <canvas id="expense-donut" role="img" aria-label="Doughnut chart of expenses by category"></canvas>
          <div class="donut-center">
            <strong>${formatNairaCompact(breakdown.totalKobo)}</strong>
            <span>Total</span>
          </div>
        </div>
        <ul class="legend expense-legend">${legend}</ul>
      </div>
    </section>
  `;
}

export function destroyExpenseCategoryChart() {
  if (chartInstance) {
    chartInstance.destroy();
    chartInstance = null;
  }
}

export function initExpenseCategoryChart(breakdown) {
  const canvas = document.getElementById("expense-donut");
  if (!canvas) return; // the "no expenses" version has no canvas

  if (typeof Chart === "undefined") {
    canvas.parentElement.textContent =
      "The chart library could not be loaded. Check your internet connection.";
    return;
  }

  destroyExpenseCategoryChart();
  const css = getComputedStyle(document.documentElement);

  chartInstance = new Chart(canvas, {
    type: "doughnut",
    data: {
      labels: breakdown.items.map((item) => item.name),
      datasets: [
        {
          data: breakdown.items.map((item) => item.totalKobo),
          backgroundColor: breakdown.items.map((_, index) => colorAt(index)),
          borderColor: css.getPropertyValue("--surface").trim(),
          borderWidth: 3,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: "70%",
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: { label: (context) => `${context.label}: ${formatNaira(context.parsed)}` },
        },
      },
    },
  });
}