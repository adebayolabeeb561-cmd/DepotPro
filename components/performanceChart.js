import { formatNaira, formatNairaCompact, withAlpha } from "../utils.js";

let chartInstance = null; // kept so we can destroy it when leaving the page

export function createPerformanceCard() {
  return `
    <section class="panel">
      <div class="panel-header">
        <h2 class="panel-title"><i data-lucide="bar-chart-3"></i> Business Performance</h2>
      </div>
      <div class="chart-wrap">
        <canvas id="performance-chart" role="img"
                aria-label="Line chart of sales, purchases and expenses over the selected dates"></canvas>
      </div>
      <p class="muted alert-note">Purchases are stock bought. They become a cost only when the stock is sold.</p>
    </section>
  `;
}

export function destroyPerformanceChart() {
  if (chartInstance) {
    chartInstance.destroy();
    chartInstance = null;
  }
}

// trend comes from getPerformanceTrend(): { labels, sales, purchases, expenses } (kobo)
export function initPerformanceChart(trend) {
  const canvas = document.getElementById("performance-chart");
  if (!canvas) return;

  if (typeof Chart === "undefined") {
    canvas.parentElement.textContent =
      "The chart library could not be loaded. Check your internet connection.";
    return;
  }

  destroyPerformanceChart();

  const css = getComputedStyle(document.documentElement);
  const colorOf = (name) => css.getPropertyValue(name).trim();
  Chart.defaults.color = colorOf("--text-muted");
  Chart.defaults.font.family = '"Inter", system-ui, sans-serif';

  const line = (label, data, color) => ({
    label,
    data,
    borderColor: color,
    backgroundColor: withAlpha(color, 0.1),
    fill: true,
    tension: 0.35,
    pointRadius: trend.labels.length > 45 ? 0 : 3, // many points: hide the dots
    pointHoverRadius: 6,
  });

  chartInstance = new Chart(canvas, {
    type: "line",
    data: {
      labels: trend.labels,
      datasets: [
        line("Sales", trend.sales, colorOf("--primary")),
        line("Purchases", trend.purchases, colorOf("--success")),
        line("Expenses", trend.expenses, colorOf("--warning")),
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { labels: { usePointStyle: true, boxWidth: 8 } },
        tooltip: {
          callbacks: { label: (context) => `${context.dataset.label}: ${formatNaira(context.parsed.y)}` },
        },
      },
      scales: {
        y: {
          beginAtZero: true,
          grid: { color: colorOf("--border") },
          ticks: { callback: (value) => formatNairaCompact(value) },
        },
        x: { grid: { color: colorOf("--border") } },
      },
    },
  });
}