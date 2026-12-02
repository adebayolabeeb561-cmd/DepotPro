import { PAYMENT_LABELS } from "../config.js";
import { formatNaira, formatNairaCompact, escapeHtml } from "../utils.js";

let chartInstance = null;

// Each payment method has its own colour (CSS variable names from style.css).
const COLORS = { cash: "--success", card: "--primary", transfer: "--warning", credit: "--purple" };

// "breakdown" comes from getPaymentBreakdown(): { totalKobo, items: [{method, totalKobo, percent}] }
export function createPaymentMethodCard(breakdown) {
  if (breakdown.totalKobo === 0) {
    return `
      <section class="panel">
        <div class="panel-header"><h2 class="panel-title">Sales by Payment Method</h2></div>
        <p class="empty-state">No sales in this period.</p>
      </section>`;
  }

  const legend = breakdown.items
    .map(
      (item) => `
      <li class="legend-item">
        <span class="legend-dot" style="background: var(${COLORS[item.method]})"></span>
        <div>
          <div class="legend-label">${escapeHtml(PAYMENT_LABELS[item.method] ?? item.method)}</div>
          <div class="legend-count">${item.percent}% · ${formatNaira(item.totalKobo)}</div>
        </div>
      </li>`
    )
    .join("");

  return `
    <section class="panel">
      <div class="panel-header"><h2 class="panel-title">Sales by Payment Method</h2></div>
      <div class="donut-layout">
        <div class="donut-wrap">
          <canvas id="payment-donut" role="img" aria-label="Doughnut chart of sales by payment method"></canvas>
          <div class="donut-center">
            <strong>${formatNairaCompact(breakdown.totalKobo)}</strong>
            <span>Total</span>
          </div>
        </div>
        <ul class="legend">${legend}</ul>
      </div>
    </section>
  `;
}

export function destroyPaymentChart() {
  if (chartInstance) {
    chartInstance.destroy();
    chartInstance = null;
  }
}

export function initPaymentChart(breakdown) {
  const canvas = document.getElementById("payment-donut");
  if (!canvas) return; // the "no sales" version has no canvas

  if (typeof Chart === "undefined") {
    canvas.parentElement.textContent =
      "The chart library could not be loaded. Check your internet connection.";
    return;
  }

  destroyPaymentChart();
  const css = getComputedStyle(document.documentElement);

  chartInstance = new Chart(canvas, {
    type: "doughnut",
    data: {
      labels: breakdown.items.map((item) => PAYMENT_LABELS[item.method] ?? item.method),
      datasets: [
        {
          data: breakdown.items.map((item) => item.totalKobo),
          backgroundColor: breakdown.items.map((item) =>
            css.getPropertyValue(COLORS[item.method]).trim()
          ),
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