import { getPurchasesTrend } from "../services/purchaseService.js";
import { formatNaira, formatNairaCompact, withAlpha } from "../utils.js";

const RANGES = ["7D", "30D", "90D", "1Y"];
const DEFAULT_RANGE = "30D";

let chartInstance = null; // kept so we can update it and destroy it later

export function createPurchasesChartCard() {
  const buttons = RANGES.map(
    (range) => `
      <button class="range-btn ${range === DEFAULT_RANGE ? "active" : ""}"
              data-range="${range}">${range}</button>`
  ).join("");

  return `
    <section class="panel">
      <div class="panel-header">
        <h2 class="panel-title"><i data-lucide="bar-chart-3"></i> Purchases Analytics</h2>
        <div class="range-buttons" id="purchases-range-buttons">${buttons}</div>
      </div>
      <div class="chart-wrap">
        <canvas id="purchases-chart" role="img" aria-label="Line chart of purchases over time"></canvas>
      </div>
    </section>
  `;
}

export function destroyPurchasesChart() {
  if (chartInstance) {
    chartInstance.destroy();
    chartInstance = null;
  }
}

// endDate = the last day the chart covers (it looks BACKWARDS from it).
export function initPurchasesChart(endDate) {
  const canvas = document.getElementById("purchases-chart");
  if (!canvas) return;

  if (typeof Chart === "undefined") {
    canvas.parentElement.textContent =
      "The chart library could not be loaded. Check your internet connection.";
    return;
  }

  destroyPurchasesChart();

  const css = getComputedStyle(document.documentElement);
  const color = css.getPropertyValue("--primary").trim();
  const colorMuted = css.getPropertyValue("--text-muted").trim();
  const colorBorder = css.getPropertyValue("--border").trim();

  Chart.defaults.color = colorMuted;
  Chart.defaults.font.family = '"Inter", system-ui, sans-serif';

  const start = getPurchasesTrend(DEFAULT_RANGE, endDate);

  chartInstance = new Chart(canvas, {
    type: "line",
    data: {
      labels: start.labels,
      datasets: [
        {
          label: "Purchases",
          data: start.totals,
          borderColor: color,
          backgroundColor: withAlpha(color, 0.18),
          fill: true,
          tension: 0.35,
          pointRadius: 3,
          pointHoverRadius: 6,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (context) => `${context.dataset.label}: ${formatNaira(context.parsed.y)}`,
          },
        },
      },
      scales: {
        y: {
          beginAtZero: true,
          grid: { color: colorBorder },
          ticks: { callback: (value) => formatNairaCompact(value) },
        },
        x: { grid: { color: colorBorder } },
      },
    },
  });

  const buttonsBox = document.getElementById("purchases-range-buttons");
  buttonsBox.addEventListener("click", (event) => {
    const button = event.target.closest(".range-btn");
    if (!button) return;

    chartInstance.data.labels = getPurchasesTrend(button.dataset.range, endDate).labels;
    chartInstance.data.datasets[0].data = getPurchasesTrend(button.dataset.range, endDate).totals;
    chartInstance.update();

    buttonsBox.querySelectorAll(".range-btn").forEach((b) => {
      b.classList.toggle("active", b === button);
    });
  });
}