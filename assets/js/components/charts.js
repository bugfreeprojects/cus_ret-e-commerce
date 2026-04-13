const chartStore = new Map();

function ensureChartAvailable() {
  if (!window.Chart) {
    throw new Error("Chart.js not loaded");
  }
}

function destroyChart(id) {
  const chart = chartStore.get(id);
  if (chart) {
    chart.destroy();
    chartStore.delete(id);
  }
}

function renderChart(id, config) {
  ensureChartAvailable();
  const canvas = document.getElementById(id);
  if (!canvas) {
    return;
  }

  destroyChart(id);
  const chart = new window.Chart(canvas, config);
  chartStore.set(id, chart);
}

const sharedOptions = {
  responsive: true,
  maintainAspectRatio: false,
  plugins: {
    legend: {
      position: "top",
      labels: {
        boxWidth: 12,
      },
    },
  },
};

export function renderDashboardCharts(data) {
  renderChart("actualVsPredictedChart", {
    type: "line",
    data: {
      labels: data.labels,
      datasets: [
        {
          label: "Actual",
          data: data.actualSales,
          borderColor: "#1f6feb",
          backgroundColor: "rgba(31, 111, 235, 0.18)",
          tension: 0.28,
          fill: true,
        },
        {
          label: "Predicted",
          data: data.predictedSales,
          borderColor: "#f39c12",
          backgroundColor: "rgba(243, 156, 18, 0.16)",
          tension: 0.28,
          fill: true,
        },
      ],
    },
    options: sharedOptions,
  });

  renderChart("inventoryRiskChart", {
    type: "doughnut",
    data: {
      labels: data.riskDistribution.labels,
      datasets: [
        {
          data: data.riskDistribution.values,
          backgroundColor: ["#d94841", "#2f9e44", "#f08c00"],
        },
      ],
    },
    options: {
      ...sharedOptions,
      cutout: "60%",
    },
  });
}

export function renderForecastStudioChart(series) {
  renderChart("forecastStudioChart", {
    type: "line",
    data: {
      labels: series.labels,
      datasets: [
        {
          label: "Forecast",
          data: series.values,
          borderColor: "#0b7285",
          backgroundColor: "rgba(11, 114, 133, 0.2)",
          fill: true,
          tension: 0.22,
        },
      ],
    },
    options: sharedOptions,
  });
}

export function renderStockVsDemandChart(data) {
  renderChart("stockVsDemandChart", {
    type: "bar",
    data: {
      labels: data.labels,
      datasets: [
        {
          label: "Stock",
          data: data.stock,
          backgroundColor: "rgba(31, 111, 235, 0.7)",
        },
        {
          label: "Predicted Demand",
          data: data.demand,
          backgroundColor: "rgba(214, 51, 108, 0.7)",
        },
      ],
    },
    options: sharedOptions,
  });
}

export function renderSalesPatternCharts(weekday, monthly) {
  renderChart("weekdaySalesChart", {
    type: "line",
    data: {
      labels: weekday.labels,
      datasets: [
        {
          label: "Sales",
          data: weekday.values,
          borderColor: "#364fc7",
          backgroundColor: "rgba(54, 79, 199, 0.2)",
          fill: true,
          tension: 0.18,
        },
      ],
    },
    options: sharedOptions,
  });

  renderChart("monthSalesChart", {
    type: "bar",
    data: {
      labels: monthly.labels,
      datasets: [
        {
          label: "Sales",
          data: monthly.values,
          backgroundColor: "rgba(46, 134, 193, 0.75)",
        },
      ],
    },
    options: sharedOptions,
  });
}

export function renderShapChart(data) {
  renderChart("shapImportanceChart", {
    type: "bar",
    data: {
      labels: data.labels,
      datasets: [
        {
          label: "Importance",
          data: data.values,
          backgroundColor: ["#5c7cfa", "#339af0", "#22b8cf", "#66d9e8"],
        },
      ],
    },
    options: {
      ...sharedOptions,
      scales: {
        y: {
          beginAtZero: true,
          suggestedMax: 0.5,
        },
      },
    },
  });
}

export function renderSimulationChart(simulation) {
  renderChart("simResultChart", {
    type: "bar",
    data: {
      labels: simulation.labels,
      datasets: [
        {
          label: "Units",
          data: simulation.values,
          backgroundColor: ["#1f6feb", "#f08c00"],
        },
      ],
    },
    options: sharedOptions,
  });
}
