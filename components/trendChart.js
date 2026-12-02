import { formatNaira, formatNairaCompact, withAlpha, escapeHtml } from "../utils.js";

const RANGES = ["7D", "30D", "90D", "1Y"];

let chartInstance = null; // kept so we can update it and destroy it later

// icon = a Lucide icon name; canvasId / buttonsId must be unique on the page.
export function createTrendChartCard({ title, icon = "bar-chart-3", canvasId, buttonsId, ariaLabel, defaultRange = "30D" }) {
  const buttons = RANGES.map(
    (range) => `
      <button class="range-btn ${range === defaultRange ? "active" : ""}"
              data-range="${range}">${range}</button>`
  ).join("");

  return `
    <section class="panel">
      <div class="panel-header">
        <h2 class="panel-title"><i data-lucide="${icon}"></i> ${escapeHtml(title)}</h2>
        <div class="range-buttons" id="${buttonsId}">${buttons}</div>
      </div>
      <div class="chart-wrap">
        <canvas id="${canvasId}" role="img" aria-label="${escapeHtml(ariaLabel)}"></canvas>
      </div>
    </section>
  `;
}

export function destroyTrendChart() {
  if (chartInstance) {
    chartInstance.destroy();
    chartInstance = null;
  }
}

// getTrend(range) must return { labels: [...], totals: [...] } (totals in kobo).
// endDate = the last day the chart covers (it looks BACKWARDS from it).
export function initTrendChart({ canvasId, buttonsId, endDate, getTrend, label, colorVar = "--primary", defaultRange = "30D" }) {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return;

  if (typeof Chart === "undefined") {
    canvas.parentElement.textContent =
      "The chart library could not be loaded. Check your internet connection.";
    return;
  }

  destroyTrendChart();

  const css = getComputedStyle(document.documentElement);
  const color = css.getPropertyValue(colorVar).trim();
  const colorMuted = css.getPropertyValue("--text-muted").trim();
  const colorBorder = css.getPropertyValue("--border").trim();

  Chart.defaults.color = colorMuted;
  Chart.defaults.font.family = '"Inter", system-ui, sans-serif';

  const start = getTrend(defaultRange);

  chartInstance = new Chart(canvas, {
    type: "line",
    data: {
      labels: start.labels,
      datasets: [
        {
          label,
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
          callbacks: { label: (context) => `${context.dataset.label}: ${formatNaira(context.parsed.y)}` },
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

  const buttonsBox = document.getElementById(buttonsId);
  buttonsBox.addEventListener("click", (event) => {
    const button = event.target.closest(".range-btn");
    if (!button) return;

    const trend = getTrend(button.dataset.range);
    chartInstance.data.labels = trend.labels;
    chartInstance.data.datasets[0].data = trend.totals;
    chartInstance.update();

    buttonsBox.querySelectorAll(".range-btn").forEach((b) => {
      b.classList.toggle("active", b === button);
    });
  });
}