import { getSalesTrend } from "../services/dashboardService.js";
import { formatNaira, formatNairaCompact, withAlpha } from "../utils.js";

const RANGES = ["7D", "30D", "90D", "1Y"];
const DEFAULT_RANGE = "30D";

let chartInstance = null; // kept so we can update it and destroy it later

export function createSalesChartCard(title = "Sales Overview") {
  const buttons = RANGES.map(
    (range) => `
      <button class="range-btn ${range === DEFAULT_RANGE ? "active" : ""}"
              data-range="${range}">${range}</button>`
  ).join("");

  return `
    <section class="panel">
      <div class="panel-header">
        <h2 class="panel-title"><i data-lucide="bar-chart-3"></i> ${title}</h2>
        <div class="range-buttons" id="range-buttons">${buttons}</div>
      </div>
      <div class="chart-wrap">
        <canvas id="sales-chart" role="img" aria-label="Line chart of sales over time"></canvas>
      </div>
    </section>
  `;
}

export function destroySalesChart() {
  if (chartInstance) {
    chartInstance.destroy();
    chartInstance = null;
  }
}

// endDate = the last day the chart covers (it looks BACKWARDS from it).
// showProfit = false draws sales only (the Sales page); the dashboard keeps both lines.
export function initSalesChart(endDate, { showProfit = true } = {}) {
  const canvas = document.getElementById("sales-chart");
  if (!canvas) return;

  if (typeof Chart === "undefined") {
    canvas.parentElement.textContent =
      "The chart library could not be loaded. Check your internet connection.";
    return;
  }

  destroySalesChart();

  const css = getComputedStyle(document.documentElement);
  const colorPrimary = css.getPropertyValue("--primary").trim();
  const colorSuccess = css.getPropertyValue("--success").trim();
  const colorMuted = css.getPropertyValue("--text-muted").trim();
  const colorBorder = css.getPropertyValue("--border").trim();

  Chart.defaults.color = colorMuted;
  Chart.defaults.font.family = '"Inter", system-ui, sans-serif';

  const start = getSalesTrend(DEFAULT_RANGE, endDate);

  const datasets = [
    {
      label: "Sales",
      data: start.sales,
      borderColor: colorPrimary,
      backgroundColor: withAlpha(colorPrimary, 0.18),
      fill: true,
      tension: 0.35,
      pointRadius: 3,
      pointHoverRadius: 6,
    },
  ];
  if (showProfit) {
    datasets.push({
      label: "Gross profit", // revenue minus cost of goods (expenses not included)
      data: start.grossProfit,
      borderColor: colorSuccess,
      backgroundColor: withAlpha(colorSuccess, 0.15),
      fill: true,
      tension: 0.35,
      pointRadius: 3,
      pointHoverRadius: 6,
    });
  }

  chartInstance = new Chart(canvas, {
    type: "line",
    data: { labels: start.labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { display: showProfit, labels: { usePointStyle: true, boxWidth: 8 } },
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

  const buttonsBox = document.getElementById("range-buttons");
  buttonsBox.addEventListener("click", (event) => {
    const button = event.target.closest(".range-btn");
    if (!button) return;

    const trend = getSalesTrend(button.dataset.range, endDate);
    chartInstance.data.labels = trend.labels;
    chartInstance.data.datasets[0].data = trend.sales;
    // The profit line only exists on the dashboard.
    if (chartInstance.data.datasets[1]) chartInstance.data.datasets[1].data = trend.grossProfit;
    chartInstance.update();

    buttonsBox.querySelectorAll(".range-btn").forEach((b) => {
      b.classList.toggle("active", b === button);
    });
  });
}