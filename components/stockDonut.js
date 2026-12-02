import { formatNumber, escapeHtml } from "../utils.js";

let chartInstance = null;

function percentOf(count, total) {
  return total === 0 ? 0 : Math.round((count / total) * 100); // avoid "NaN%"
}

// "counts" comes from the dashboard service: { inStock, lowStock, outOfStock }
export function createStockDonutCard(counts) {
  const total = counts.inStock + counts.lowStock + counts.outOfStock;

  const rows = [
    { label: "In Stock", count: counts.inStock, color: "--success" },
    { label: "Low Stock", count: counts.lowStock, color: "--warning" },
    { label: "Out of Stock", count: counts.outOfStock, color: "--danger" },
  ];

  const legend = rows
    .map(
      (row) => `
      <li class="legend-item">
        <span class="legend-dot" style="background: var(${row.color})"></span>
        <div>
          <div class="legend-label">${escapeHtml(row.label)}</div>
          <div class="legend-count">${formatNumber(row.count)} (${percentOf(row.count, total)}%)</div>
        </div>
      </li>`
    )
    .join("");

  return `
    <section class="panel">
      <div class="panel-header">
        <h2 class="panel-title"><i data-lucide="package"></i> Stock Status</h2>
      </div>
      <div class="donut-layout">
        <div class="donut-wrap">
          <canvas id="stock-donut" role="img"
                  aria-label="Doughnut chart of products in stock, low on stock and out of stock"></canvas>
          <div class="donut-center">
            <strong>${formatNumber(total)}</strong>
            <span>Products</span>
          </div>
        </div>
        <ul class="legend">${legend}</ul>
      </div>
    </section>
  `;
}

export function destroyStockDonut() {
  if (chartInstance) {
    chartInstance.destroy();
    chartInstance = null;
  }
}

export function initStockDonut(counts) {
  const canvas = document.getElementById("stock-donut");
  if (!canvas) return;

  if (typeof Chart === "undefined") {
    canvas.parentElement.textContent =
      "The chart library could not be loaded. Check your internet connection.";
    return;
  }

  destroyStockDonut();
  const css = getComputedStyle(document.documentElement);

  chartInstance = new Chart(canvas, {
    type: "doughnut",
    data: {
      labels: ["In Stock", "Low Stock", "Out of Stock"],
      datasets: [
        {
          data: [counts.inStock, counts.lowStock, counts.outOfStock],
          backgroundColor: [
            css.getPropertyValue("--success").trim(),
            css.getPropertyValue("--warning").trim(),
            css.getPropertyValue("--danger").trim(),
          ],
          borderColor: css.getPropertyValue("--surface").trim(),
          borderWidth: 3,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: "72%",
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: { label: (context) => `${context.label}: ${context.parsed} products` },
        },
      },
    },
  });
}