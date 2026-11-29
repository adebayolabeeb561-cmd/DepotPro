import { formatNaira, formatNairaCompact, escapeHtml } from "../utils.js";

let chartInstance = null;

// Names are handed colours in order. (Hex values matching the theme.)
const PALETTE = ["#1f6bff", "#22c55e", "#f59e0b", "#8b5cf6", "#ef4444", "#38bdf8", "#f472b6", "#94a3b8"];
const colorAt = (index) => PALETTE[index % PALETTE.length];

export function createBreakdownCard({ title, icon, canvasId, centerLabel, breakdown, emptyText }) {
  const header = `<div class="panel-header"><h2 class="panel-title"><i data-lucide="${icon}"></i> ${escapeHtml(title)}</h2></div>`;

  if (breakdown.totalKobo === 0) {
    return `<section class="panel">${header}<p class="empty-state">${escapeHtml(emptyText)}</p></section>`;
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
      ${header}
      <div class="donut-layout">
        <div class="donut-wrap">
          <canvas id="${canvasId}" role="img" aria-label="${escapeHtml(title)} doughnut chart"></canvas>
          <div class="donut-center">
            <strong>${formatNairaCompact(breakdown.totalKobo)}</strong>
            <span>${escapeHtml(centerLabel)}</span>
          </div>
        </div>
        <ul class="legend expense-legend">${legend}</ul>
      </div>
    </section>
  `;
}

export function destroyBreakdownChart() {
  if (chartInstance) {
    chartInstance.destroy();
    chartInstance = null;
  }
}

export function initBreakdownChart({ canvasId, breakdown }) {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return; // the "no data" version has no canvas

  if (typeof Chart === "undefined") {
    canvas.parentElement.textContent =
      "The chart library could not be loaded. Check your internet connection.";
    return;
  }

  destroyBreakdownChart();
  const surface = getComputedStyle(document.documentElement).getPropertyValue("--surface").trim();

  chartInstance = new Chart(canvas, {
    type: "doughnut",
    data: {
      labels: breakdown.items.map((item) => item.name),
      datasets: [
        {
          data: breakdown.items.map((item) => item.totalKobo),
          backgroundColor: breakdown.items.map((_, index) => colorAt(index)),
          borderColor: surface,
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
        tooltip: { callbacks: { label: (context) => `${context.label}: ${formatNaira(context.parsed)}` } },
      },
    },
  });
}