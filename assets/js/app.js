import {
  renderDashboardCharts,
  renderForecastStudioChart,
  renderSalesPatternCharts,
  renderShapChart,
  renderSimulationChart,
  renderStockVsDemandChart,
} from "./components/charts.js";
import { customerCatalog } from "./data/customerData.js";
import {
  applyTranslations,
  getPreferredLanguage,
  loadLanguage,
  savePreferredLanguage,
  SUPPORTED_LANGUAGES,
  t,
} from "./i18n.js";

const ALLOWED_EXTENSIONS = [".csv", ".xlsx", ".xls"];

function getEmptyForecastPayload() {
  return {
    businessInsights: [],
    metrics: {
      totalProducts: 0,
      predictedDemand: 0,
      understockAlerts: 0,
      overstockAlerts: 0,
    },
    dashboard: {
      labels: [],
      actualSales: [],
      predictedSales: [],
      riskDistribution: {
        labels: ["Understock", "Balanced", "Overstock"],
        values: [0, 0, 0],
      },
    },
    forecastStudio: {
      labels: [],
      values: [],
    },
    inventory: {
      stockVsDemand: {
        labels: [],
        stock: [],
        demand: [],
      },
      riskSummary: [],
    },
    salesPattern: {
      weekday: {
        labels: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
        values: [0, 0, 0, 0, 0, 0, 0],
      },
      monthly: {
        labels: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
        values: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      },
    },
    promotionRecommendations: [],
    shapImportance: {
      labels: ["Promotion", "Holiday", "Month", "Day of Week"],
      values: [0, 0, 0, 0],
    },
    shapExplanation: {
      summaryPoints: [],
      actionPoints: [],
    },
    alerts: [],
    scheduler: {
      frequency: "-",
      nextRun: "-",
    },
    simulationModel: {
      baseDemand: 0,
      promoUnitLift: 0,
      averageUnitPrice: 0,
      seasonalityMultiplier: {
        low: 0.9,
        normal: 1,
        peak: 1.2,
      },
    },
  };
}

const state = {
  portal: "retailer",
  language: "en",
  activeSection: "dashboardOverview",
  sourceType: "default",
  lastUploadedFile: null,
  forecastData: getEmptyForecastPayload(),
  customerSearchQuery: "",
  activeCustomerProductId: customerCatalog[0]?.id ?? "",
  cart: [],
};

function setTextById(id, value) {
  const node = document.getElementById(id);
  if (node) {
    node.textContent = String(value);
  }
}

function clampInt(value, min, max, fallback) {
  if (!Number.isFinite(value)) {
    return fallback;
  }

  return Math.min(Math.max(Math.trunc(value), min), max);
}

function sanitizePayload(payload) {
  if (!payload || typeof payload !== "object") {
    return getEmptyForecastPayload();
  }

  const safe = getEmptyForecastPayload();
  return {
    ...safe,
    ...payload,
    businessInsights: Array.isArray(payload.businessInsights) ? payload.businessInsights : safe.businessInsights,
    metrics: { ...safe.metrics, ...(payload.metrics ?? {}) },
    dashboard: {
      ...safe.dashboard,
      ...(payload.dashboard ?? {}),
      riskDistribution: {
        ...safe.dashboard.riskDistribution,
        ...((payload.dashboard && payload.dashboard.riskDistribution) ?? {}),
      },
    },
    forecastStudio: { ...safe.forecastStudio, ...(payload.forecastStudio ?? {}) },
    inventory: {
      ...safe.inventory,
      ...(payload.inventory ?? {}),
      stockVsDemand: {
        ...safe.inventory.stockVsDemand,
        ...((payload.inventory && payload.inventory.stockVsDemand) ?? {}),
      },
    },
    salesPattern: {
      ...safe.salesPattern,
      ...(payload.salesPattern ?? {}),
      weekday: { ...safe.salesPattern.weekday, ...((payload.salesPattern && payload.salesPattern.weekday) ?? {}) },
      monthly: { ...safe.salesPattern.monthly, ...((payload.salesPattern && payload.salesPattern.monthly) ?? {}) },
    },
    shapImportance: { ...safe.shapImportance, ...(payload.shapImportance ?? {}) },
    shapExplanation: { ...safe.shapExplanation, ...(payload.shapExplanation ?? {}) },
    scheduler: { ...safe.scheduler, ...(payload.scheduler ?? {}) },
    simulationModel: {
      ...safe.simulationModel,
      ...(payload.simulationModel ?? {}),
      seasonalityMultiplier: {
        ...safe.simulationModel.seasonalityMultiplier,
        ...((payload.simulationModel && payload.simulationModel.seasonalityMultiplier) ?? {}),
      },
    },
  };
}

function populateLanguageSelector() {
  const selector = document.getElementById("languageSelector");
  if (!(selector instanceof HTMLSelectElement)) {
    return;
  }

  selector.textContent = "";
  SUPPORTED_LANGUAGES.forEach((language) => {
    const option = document.createElement("option");
    option.value = language.code;
    option.textContent = language.label;
    selector.appendChild(option);
  });
}

function setUploadStatus(message, variant = "info") {
  const node = document.getElementById("uploadStatus");
  if (!node) {
    return;
  }

  node.className = `status-message ${variant}`;
  node.textContent = message;
}

function setCheckoutStatus(message, variant = "info") {
  const node = document.getElementById("checkoutStatus");
  if (!node) {
    return;
  }

  node.className = `status-message ${variant}`;
  node.textContent = message;
}

function setButtonsDisabled(disabled) {
  const uploadButton = document.querySelector("#datasetUploadForm button[type='submit']");
  const forecastButton = document.querySelector("#forecastForm button[type='submit']");
  const defaultButton = document.getElementById("useDefaultDatasetBtn");

  if (uploadButton instanceof HTMLButtonElement) {
    uploadButton.disabled = disabled;
  }

  if (forecastButton instanceof HTMLButtonElement) {
    forecastButton.disabled = disabled;
  }

  if (defaultButton instanceof HTMLButtonElement) {
    defaultButton.disabled = disabled;
  }
}

function setDataSourceLabel() {
  const node = document.getElementById("dataSourceLabel");
  if (!node) {
    return;
  }

  node.textContent = state.sourceType === "uploaded" ? t("upload.sourceUploaded") : t("upload.sourceDefault");
}

function setBadge(td, severity) {
  td.textContent = "";
  const normalized = severity === "high" || severity === "medium" || severity === "low" ? severity : "low";
  const badge = document.createElement("span");
  badge.className = `badge ${normalized}`;
  badge.textContent = normalized.toUpperCase();
  td.appendChild(badge);
}

function fillList(listId, values, emptyText) {
  const list = document.getElementById(listId);
  if (!list) {
    return;
  }

  list.textContent = "";
  if (!Array.isArray(values) || values.length === 0) {
    const item = document.createElement("li");
    item.textContent = emptyText;
    list.appendChild(item);
    return;
  }

  values.forEach((entry) => {
    const item = document.createElement("li");
    item.textContent = String(entry);
    list.appendChild(item);
  });
}

function renderMetricCards(metrics) {
  const metricGrid = document.getElementById("metricGrid");
  if (!metricGrid) {
    return;
  }

  metricGrid.textContent = "";

  const metricMap = [
    { key: "totalProducts", label: t("metrics.totalProducts") },
    { key: "predictedDemand", label: t("metrics.predictedDemand") },
    { key: "understockAlerts", label: t("metrics.understockAlerts") },
    { key: "overstockAlerts", label: t("metrics.overstockAlerts") },
  ];

  metricMap.forEach(({ key, label }) => {
    const card = document.createElement("article");
    card.className = "metric-card";

    const title = document.createElement("h3");
    title.textContent = label;

    const value = document.createElement("p");
    value.textContent = String(metrics[key] ?? 0);

    card.appendChild(title);
    card.appendChild(value);
    metricGrid.appendChild(card);
  });
}

function renderAlertTable(alerts) {
  const tableBody = document.getElementById("alertTableBody");
  if (!tableBody) {
    return;
  }

  tableBody.textContent = "";
  if (!Array.isArray(alerts) || alerts.length === 0) {
    const row = document.createElement("tr");
    const cell = document.createElement("td");
    cell.colSpan = 4;
    cell.textContent = t("upload.noDataHint");
    row.appendChild(cell);
    tableBody.appendChild(row);
    return;
  }

  alerts.forEach((alert) => {
    const row = document.createElement("tr");
    const productTd = document.createElement("td");
    productTd.textContent = String(alert.product ?? "-");

    const typeTd = document.createElement("td");
    typeTd.textContent = String(alert.type ?? "-");

    const severityTd = document.createElement("td");
    setBadge(severityTd, String(alert.severity ?? "low").toLowerCase());

    const messageTd = document.createElement("td");
    messageTd.textContent = String(alert.message ?? "-");

    row.appendChild(productTd);
    row.appendChild(typeTd);
    row.appendChild(severityTd);
    row.appendChild(messageTd);
    tableBody.appendChild(row);
  });
}

function renderSchedule(scheduler) {
  setTextById("scheduleFrequency", scheduler.frequency ?? "-");
  setTextById("scheduleNextRun", scheduler.nextRun ?? "-");
}

function renderRetailerCharts(payload) {
  renderDashboardCharts(payload.dashboard);
  renderForecastStudioChart(payload.forecastStudio);
  renderStockVsDemandChart(payload.inventory.stockVsDemand);
  renderSalesPatternCharts(payload.salesPattern.weekday, payload.salesPattern.monthly);
  renderShapChart(payload.shapImportance);
}

function updateSimulation() {
  const model = state.forecastData.simulationModel;
  const promotionPct = Number.parseInt(document.getElementById("simPromotion")?.value ?? "10", 10);
  const inventory = Number.parseInt(document.getElementById("simInventory")?.value ?? "1200", 10);
  const seasonality = document.getElementById("simSeasonality")?.value ?? "normal";

  const safePromotionPct = clampInt(promotionPct, 0, 80, 10);
  const safeInventory = clampInt(inventory, 1, 5000000, 1200);
  const seasonalityFactor = model.seasonalityMultiplier[seasonality] ?? model.seasonalityMultiplier.normal;
  const predictedDemand = Math.max(
    0,
    Math.round((model.baseDemand + safePromotionPct * model.promoUnitLift) * seasonalityFactor),
  );
  const inventoryGap = safeInventory - predictedDemand;
  const projectedRevenue = Math.round(predictedDemand * model.averageUnitPrice);

  const gapText = inventoryGap >= 0
    ? `${t("sim.overstockBy")} ${inventoryGap}`
    : `${t("sim.understockBy")} ${Math.abs(inventoryGap)}`;

  setTextById(
    "simResultText",
    `${t("sim.predictedDemand")} ${predictedDemand} | ${gapText} | ${t("sim.projectedRevenue")} INR ${projectedRevenue}`,
  );

  renderSimulationChart({
    labels: [t("sim.inventoryLevel"), t("sim.predictedDemandLabel")],
    values: [safeInventory, predictedDemand],
  });
}

function renderRetailerPortal() {
  const payload = state.forecastData;
  renderMetricCards(payload.metrics);
  fillList("insightsList", payload.businessInsights, t("upload.noDataHint"));
  fillList("riskSummaryList", payload.inventory.riskSummary, t("upload.noDataHint"));
  fillList("promotionRecommendations", payload.promotionRecommendations, t("upload.noDataHint"));
  fillList("shapSummaryList", payload.shapExplanation.summaryPoints, t("upload.noDataHint"));
  fillList("shapActionList", payload.shapExplanation.actionPoints, t("upload.noDataHint"));
  renderAlertTable(payload.alerts);
  renderSchedule(payload.scheduler);
  renderRetailerCharts(payload);
  updateSimulation();
  setDataSourceLabel();
}

function formatCurrency(value) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(value);
}

function getCustomerProduct(productId) {
  return customerCatalog.find((item) => item.id === productId) ?? customerCatalog[0];
}

function getFilteredCustomerProducts() {
  const query = state.customerSearchQuery.trim().toLowerCase();
  if (!query) {
    return customerCatalog;
  }

  return customerCatalog.filter((product) =>
    product.name.toLowerCase().includes(query) ||
    product.category.toLowerCase().includes(query) ||
    product.description.toLowerCase().includes(query));
}

function getBestValueSeller(product) {
  return [...product.sellers].sort((left, right) => {
    const leftScore = left.rating * 100 - left.price / 35 - left.deliveryDays * 10;
    const rightScore = right.rating * 100 - right.price / 35 - right.deliveryDays * 10;
    return rightScore - leftScore;
  })[0];
}

function getFastestSeller(product) {
  return [...product.sellers].sort((left, right) => left.deliveryDays - right.deliveryDays || left.price - right.price)[0];
}

function getHighestRatedSeller(product) {
  return [...product.sellers].sort((left, right) => right.rating - left.rating || left.price - right.price)[0];
}

function getLowestPriceSeller(product) {
  return [...product.sellers].sort((left, right) => left.price - right.price || right.rating - left.rating)[0];
}

function createProductCard(product, cardType = "listing") {
  const card = document.createElement("article");
  card.className = "customer-product-card";

  const art = document.createElement("div");
  art.className = "product-art";
  art.textContent = product.art;

  const title = document.createElement("h3");
  title.textContent = `${product.name} - ${product.sellers.length} ${t("customer.listing.sellersAvailable")}`;

  const subtitle = document.createElement("p");
  subtitle.className = "customer-subtitle";
  subtitle.textContent = product.description;

  const bestPrice = getLowestPriceSeller(product);
  const fastest = getFastestSeller(product);

  const meta = document.createElement("div");
  meta.className = "product-card-meta";
  meta.innerHTML = `<span>${product.category}</span><span class="price-tag">${formatCurrency(bestPrice.price)}</span>`;

  const badges = document.createElement("div");
  badges.className = "customer-card-actions";

  const sellerBadge = document.createElement("span");
  sellerBadge.className = "seller-count-badge";
  sellerBadge.textContent = `${product.sellers.length} ${t("customer.listing.sellerCountBadge")}`;

  const fastBadge = document.createElement("span");
  fastBadge.className = "recommendation-badge";
  fastBadge.textContent = `${t("customer.listing.fastest")} ${fastest.deliveryDays}d`;

  badges.appendChild(sellerBadge);
  badges.appendChild(fastBadge);

  const actions = document.createElement("div");
  actions.className = "customer-card-actions";

  const viewBtn = document.createElement("button");
  viewBtn.type = "button";
  viewBtn.className = "btn-customer-primary";
  viewBtn.dataset.action = "view-product";
  viewBtn.dataset.productId = product.id;
  viewBtn.textContent = t("customer.listing.viewProduct");

  const quickAddBtn = document.createElement("button");
  quickAddBtn.type = "button";
  quickAddBtn.className = "btn-customer-ghost";
  quickAddBtn.dataset.action = "add-best-seller";
  quickAddBtn.dataset.productId = product.id;
  quickAddBtn.textContent = cardType === "home"
    ? t("customer.home.quickAdd")
    : t("customer.listing.quickAdd");

  actions.appendChild(viewBtn);
  actions.appendChild(quickAddBtn);

  card.appendChild(art);
  card.appendChild(title);
  card.appendChild(subtitle);
  card.appendChild(meta);
  card.appendChild(badges);
  card.appendChild(actions);
  return card;
}

function renderCustomerHome() {
  fillList("customerHeroHighlights", [
    t("customer.home.highlightOne"),
    t("customer.home.highlightTwo"),
    t("customer.home.highlightThree"),
  ], t("upload.noDataHint"));

  const trendingGrid = document.getElementById("trendingProductsGrid");
  const dealsGrid = document.getElementById("featuredDealsGrid");

  if (trendingGrid) {
    trendingGrid.textContent = "";
    customerCatalog.filter((item) => item.trending).slice(0, 4).forEach((product) => {
      trendingGrid.appendChild(createProductCard(product, "home"));
    });
  }

  if (dealsGrid) {
    dealsGrid.textContent = "";
    customerCatalog.filter((item) => item.featured).slice(0, 4).forEach((product) => {
      dealsGrid.appendChild(createProductCard(product, "home"));
    });
  }
}

function renderCustomerListing() {
  const grid = document.getElementById("customerListingGrid");
  const summary = document.getElementById("listingSummary");
  if (!grid || !summary) {
    return;
  }

  const products = getFilteredCustomerProducts();
  grid.textContent = "";
  products.forEach((product) => {
    grid.appendChild(createProductCard(product));
  });

  if (products.length === 0) {
    const emptyState = document.createElement("div");
    emptyState.className = "empty-state";
    emptyState.textContent = t("customer.listing.empty");
    grid.appendChild(emptyState);
  }

  const queryLabel = state.customerSearchQuery ? ` - "${state.customerSearchQuery}"` : "";
  summary.textContent = `${products.length} ${t("customer.listing.productsFound")}${queryLabel}`;
}

function renderRecommendationPanel(product) {
  const panel = document.getElementById("sellerRecommendationPanel");
  if (!panel) {
    return;
  }

  panel.textContent = "";
  const recommendations = [
    {
      title: t("customer.detail.bestValue"),
      seller: getBestValueSeller(product),
      note: t("customer.detail.bestValueNote"),
    },
    {
      title: t("customer.detail.fastestDelivery"),
      seller: getFastestSeller(product),
      note: t("customer.detail.fastestDeliveryNote"),
    },
  ];

  recommendations.forEach((entry) => {
    const card = document.createElement("article");
    card.className = "seller-recommendation-card";
    const heading = document.createElement("h4");
    heading.textContent = `${entry.title}: ${entry.seller.name}`;
    const copy = document.createElement("p");
    copy.className = "customer-subtitle";
    copy.textContent = `${entry.note} ${formatCurrency(entry.seller.price)}, ${entry.seller.deliveryDays} ${t("customer.detail.days")}, ${entry.seller.rating}/5.`;
    card.appendChild(heading);
    card.appendChild(copy);
    panel.appendChild(card);
  });
}

function renderCustomerDetail() {
  const product = getCustomerProduct(state.activeCustomerProductId);
  if (!product) {
    return;
  }

  setTextById("detailProductArt", product.art);
  setTextById("detailProductCategory", product.category);
  setTextById("detailProductName", product.name);
  setTextById("detailProductDescription", product.description);
  setTextById("detailSellerCount", `${product.sellers.length} ${t("customer.detail.sellersAvailable")}`);

  const lowest = getLowestPriceSeller(product);
  const highest = [...product.sellers].sort((left, right) => right.price - left.price)[0];
  setTextById("detailPriceRange", `${formatCurrency(lowest.price)} - ${formatCurrency(highest.price)}`);
  renderRecommendationPanel(product);

  const lowestPriceSeller = getLowestPriceSeller(product);
  const fastestSeller = getFastestSeller(product);
  const highestRatedSeller = getHighestRatedSeller(product);

  const tableBody = document.getElementById("sellerTableBody");
  if (!tableBody) {
    return;
  }

  tableBody.textContent = "";
  product.sellers.forEach((seller) => {
    const row = document.createElement("tr");
    const sellerName = document.createElement("td");
    const tags = [];

    if (seller.id === lowestPriceSeller.id) {
      tags.push(t("customer.detail.lowestPrice"));
    }
    if (seller.id === fastestSeller.id) {
      tags.push(t("customer.detail.fastest"));
    }
    if (seller.id === highestRatedSeller.id) {
      tags.push(t("customer.detail.highestRating"));
    }

    sellerName.textContent = tags.length > 0 ? `${seller.name} (${tags.join(", ")})` : seller.name;

    const price = document.createElement("td");
    price.textContent = formatCurrency(seller.price);

    const delivery = document.createElement("td");
    delivery.textContent = `${seller.deliveryDays} ${t("customer.detail.days")}`;

    const rating = document.createElement("td");
    rating.textContent = `${seller.rating}/5`;

    const stock = document.createElement("td");
    stock.textContent = String(seller.stock);

    const action = document.createElement("td");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn-customer-ghost";
    button.dataset.action = "add-seller";
    button.dataset.productId = product.id;
    button.dataset.sellerId = seller.id;
    button.textContent = t("customer.detail.addToCart");
    action.appendChild(button);

    row.appendChild(sellerName);
    row.appendChild(price);
    row.appendChild(delivery);
    row.appendChild(rating);
    row.appendChild(stock);
    row.appendChild(action);
    tableBody.appendChild(row);
  });
}

function getCartSummary() {
  return state.cart.reduce((acc, item) => {
    acc.items += item.quantity;
    acc.subtotal += item.price * item.quantity;
    return acc;
  }, { items: 0, subtotal: 0 });
}

function addToCart(productId, sellerId) {
  const product = getCustomerProduct(productId);
  if (!product) {
    return;
  }

  const seller = product.sellers.find((entry) => entry.id === sellerId) ?? getBestValueSeller(product);
  const existing = state.cart.find((item) => item.productId === product.id && item.sellerId === seller.id);
  if (existing) {
    existing.quantity += 1;
  } else {
    state.cart.push({
      productId: product.id,
      productName: product.name,
      sellerId: seller.id,
      sellerName: seller.name,
      price: seller.price,
      deliveryDays: seller.deliveryDays,
      quantity: 1,
    });
  }

  renderCustomerCart();
  renderCheckoutSummary();
}

function updateCartItem(productId, sellerId, nextQuantity) {
  const item = state.cart.find((entry) => entry.productId === productId && entry.sellerId === sellerId);
  if (!item) {
    return;
  }

  if (nextQuantity <= 0) {
    state.cart = state.cart.filter((entry) => !(entry.productId === productId && entry.sellerId === sellerId));
  } else {
    item.quantity = nextQuantity;
  }

  renderCustomerCart();
  renderCheckoutSummary();
}

function renderCustomerCart() {
  const cartList = document.getElementById("cartItemsList");
  if (!cartList) {
    return;
  }

  cartList.textContent = "";
  if (state.cart.length === 0) {
    const emptyState = document.createElement("div");
    emptyState.className = "empty-state";
    emptyState.textContent = t("customer.cart.empty");
    cartList.appendChild(emptyState);
  } else {
    state.cart.forEach((item) => {
      const card = document.createElement("article");
      card.className = "cart-item";

      const header = document.createElement("div");
      header.className = "cart-item-header";
      header.innerHTML = `<div><h4>${item.productName}</h4><p class="customer-subtitle">${item.sellerName}</p></div><strong>${formatCurrency(item.price * item.quantity)}</strong>`;

      const footer = document.createElement("div");
      footer.className = "cart-item-footer";

      const quantityControls = document.createElement("div");
      quantityControls.className = "quantity-controls";
      quantityControls.innerHTML = `
        <button type="button" data-action="decrease-cart" data-product-id="${item.productId}" data-seller-id="${item.sellerId}">-</button>
        <span>${item.quantity}</span>
        <button type="button" data-action="increase-cart" data-product-id="${item.productId}" data-seller-id="${item.sellerId}">+</button>
      `;

      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "btn-customer-ghost";
      removeBtn.dataset.action = "remove-cart";
      removeBtn.dataset.productId = item.productId;
      removeBtn.dataset.sellerId = item.sellerId;
      removeBtn.textContent = t("customer.cart.remove");

      footer.appendChild(quantityControls);
      footer.appendChild(removeBtn);

      card.appendChild(header);
      card.appendChild(footer);
      cartList.appendChild(card);
    });
  }

  const summary = getCartSummary();
  const shipping = summary.items > 0 ? 149 : 0;
  setTextById("cartItemsCount", String(summary.items));
  setTextById("cartSubtotal", formatCurrency(summary.subtotal));
  setTextById("cartShipping", formatCurrency(shipping));
  setTextById("cartTotal", formatCurrency(summary.subtotal + shipping));
}

function renderCheckoutSummary() {
  const list = document.getElementById("checkoutSummaryList");
  if (!list) {
    return;
  }

  list.textContent = "";
  if (state.cart.length === 0) {
    const emptyState = document.createElement("div");
    emptyState.className = "empty-state";
    emptyState.textContent = t("customer.checkout.empty");
    list.appendChild(emptyState);
    setTextById("checkoutTotal", formatCurrency(0));
    return;
  }

  state.cart.forEach((item) => {
    const summaryItem = document.createElement("div");
    summaryItem.className = "checkout-summary-item";
    summaryItem.innerHTML = `<strong>${item.productName}</strong><p class="customer-subtitle">${item.sellerName} - ${item.quantity} x ${formatCurrency(item.price)}</p>`;
    list.appendChild(summaryItem);
  });

  const summary = getCartSummary();
  setTextById("checkoutTotal", formatCurrency(summary.subtotal + 149));
}

function renderCustomerPortal() {
  renderCustomerHome();
  renderCustomerListing();
  renderCustomerDetail();
  renderCustomerCart();
  renderCheckoutSummary();
}

function renderAll() {
  renderRetailerPortal();
  renderCustomerPortal();
}

function switchSection(sectionId) {
  state.activeSection = sectionId;
  const sections = document.querySelectorAll(".page-section");
  const navButtons = document.querySelectorAll(".nav-item");

  sections.forEach((section) => {
    const inActivePortal = state.portal === "retailer"
      ? section.closest("#retailerPortal") !== null
      : section.closest("#customerPortal") !== null;
    section.classList.toggle("active", section.id === sectionId && inActivePortal);
  });

  navButtons.forEach((button) => {
    const target = button.getAttribute("data-target");
    button.classList.toggle("active", target === sectionId);
  });
}

function setPortal(portalType) {
  state.portal = portalType === "customer" ? "customer" : "retailer";

  const retailerPortal = document.getElementById("retailerPortal");
  const customerPortal = document.getElementById("customerPortal");
  const portalNotice = document.getElementById("portalNotice");
  const retailerNav = document.getElementById("retailerNav");
  const customerNav = document.getElementById("customerNav");

  const isRetailer = state.portal === "retailer";
  retailerPortal?.classList.toggle("hidden", !isRetailer);
  customerPortal?.classList.toggle("hidden", isRetailer);
  retailerNav?.classList.toggle("hidden", !isRetailer);
  customerNav?.classList.toggle("hidden", isRetailer);
  portalNotice?.classList.add("hidden");

  const defaultSection = isRetailer ? "dashboardOverview" : "customerHome";
  const nextSection = isRetailer
    ? (document.getElementById(state.activeSection)?.closest("#retailerPortal") ? state.activeSection : defaultSection)
    : (document.getElementById(state.activeSection)?.closest("#customerPortal") ? state.activeSection : defaultSection);

  switchSection(nextSection);
}

function validateFile(file) {
  if (!(file instanceof File)) {
    return t("upload.statusNeedFile");
  }

  const lowered = file.name.toLowerCase();
  const hasAllowedExtension = ALLOWED_EXTENSIONS.some((ext) => lowered.endsWith(ext));
  if (!hasAllowedExtension) {
    return t("upload.statusInvalidType");
  }

  return null;
}

async function fetchUploadForecast(file, { horizon, includePromotion, includeHoliday }) {
  const formData = new FormData();
  formData.append("file", file);
  formData.append("horizon", String(horizon));
  formData.append("include_promotion", includePromotion ? "1" : "0");
  formData.append("include_holidays", includeHoliday ? "1" : "0");

  const response = await fetch("/api/forecast/upload", {
    method: "POST",
    body: formData,
  });

  let payload = {};
  try {
    payload = await response.json();
  } catch (error) {
    payload = {};
  }

  if (!response.ok) {
    const message = typeof payload.detail === "string" ? payload.detail : t("upload.statusFailed");
    throw new Error(message);
  }

  return sanitizePayload(payload);
}

async function fetchDefaultForecast({ horizon, includePromotion, includeHoliday }) {
  const params = new URLSearchParams({
    horizon: String(horizon),
    include_promotion: includePromotion ? "1" : "0",
    include_holidays: includeHoliday ? "1" : "0",
  });

  const response = await fetch(`/api/forecast/default?${params.toString()}`, {
    method: "GET",
  });

  let payload = {};
  try {
    payload = await response.json();
  } catch (error) {
    payload = {};
  }

  if (!response.ok) {
    const message = typeof payload.detail === "string" ? payload.detail : t("upload.statusDefaultFailed");
    throw new Error(message);
  }

  return sanitizePayload(payload);
}

async function runUploadForecast(file, horizon, includePromotion, includeHoliday) {
  setUploadStatus(t("upload.statusUploading"), "info");
  setButtonsDisabled(true);

  try {
    const payload = await fetchUploadForecast(file, {
      horizon,
      includePromotion,
      includeHoliday,
    });

    state.forecastData = payload;
    state.lastUploadedFile = file;
    state.sourceType = "uploaded";
    renderRetailerPortal();
    setUploadStatus(t("upload.statusSuccess"), "success");
  } catch (error) {
    console.error("Upload forecast request failed", error);
    setUploadStatus(error.message || t("upload.statusFailed"), "error");
  } finally {
    setButtonsDisabled(false);
  }
}

async function runDefaultForecast(horizon, includePromotion, includeHoliday, statusKey = "upload.statusDefaultLoaded") {
  setUploadStatus(t("upload.statusLoadingDefault"), "info");
  setButtonsDisabled(true);

  try {
    const payload = await fetchDefaultForecast({
      horizon,
      includePromotion,
      includeHoliday,
    });
    state.forecastData = payload;
    state.lastUploadedFile = null;
    state.sourceType = "default";
    renderRetailerPortal();
    setUploadStatus(t(statusKey), "success");
  } catch (error) {
    console.error("Default forecast request failed", error);
    setUploadStatus(error.message || t("upload.statusDefaultFailed"), "error");
  } finally {
    setButtonsDisabled(false);
  }
}

function bindEvents() {
  const navButtons = document.querySelectorAll(".nav-item");
  navButtons.forEach((button) => {
    button.addEventListener("click", () => {
      const targetSection = button.getAttribute("data-target");
      if (targetSection) {
        switchSection(targetSection);
      }
    });
  });

  document.addEventListener("click", (event) => {
    const target = event.target instanceof HTMLElement ? event.target.closest("[data-action]") : null;
    if (!(target instanceof HTMLElement)) {
      return;
    }

    const action = target.dataset.action;
    const productId = target.dataset.productId ?? "";
    const sellerId = target.dataset.sellerId ?? "";

    if (action === "view-product") {
      state.activeCustomerProductId = productId;
      renderCustomerDetail();
      switchSection("customerDetail");
      return;
    }

    if (action === "add-best-seller") {
      const product = getCustomerProduct(productId);
      const seller = getBestValueSeller(product);
      addToCart(product.id, seller.id);
      return;
    }

    if (action === "add-seller") {
      addToCart(productId, sellerId);
      return;
    }

    if (action === "increase-cart") {
      const item = state.cart.find((entry) => entry.productId === productId && entry.sellerId === sellerId);
      if (item) {
        updateCartItem(productId, sellerId, item.quantity + 1);
      }
      return;
    }

    if (action === "decrease-cart") {
      const item = state.cart.find((entry) => entry.productId === productId && entry.sellerId === sellerId);
      if (item) {
        updateCartItem(productId, sellerId, item.quantity - 1);
      }
      return;
    }

    if (action === "remove-cart") {
      updateCartItem(productId, sellerId, 0);
    }
  });

  const portalSelector = document.getElementById("portalSelector");
  portalSelector?.addEventListener("change", (event) => {
    const value = event.target instanceof HTMLSelectElement ? event.target.value : "retailer";
    setPortal(value);
  });

  const languageSelector = document.getElementById("languageSelector");
  languageSelector?.addEventListener("change", async (event) => {
    const nextLanguage = event.target instanceof HTMLSelectElement ? event.target.value : "en";
    state.language = await loadLanguage(nextLanguage);
    savePreferredLanguage(state.language);
    if (event.target instanceof HTMLSelectElement) {
      event.target.value = state.language;
    }
    applyTranslations();
    renderAll();
  });

  const datasetUploadForm = document.getElementById("datasetUploadForm");
  datasetUploadForm?.addEventListener("submit", async (event) => {
    event.preventDefault();

    const fileInput = document.getElementById("datasetFile");
    const file = fileInput instanceof HTMLInputElement ? fileInput.files?.[0] : null;
    const validationError = validateFile(file);
    if (validationError) {
      setUploadStatus(validationError, "error");
      return;
    }

    const horizonInput = document.getElementById("uploadHorizon");
    const horizon = clampInt(Number.parseInt(horizonInput?.value ?? "30", 10), 7, 180, 30);
    const includePromotion = Boolean(document.getElementById("promoToggle")?.checked);
    const includeHoliday = Boolean(document.getElementById("holidayToggle")?.checked);

    const forecastRangeInput = document.getElementById("forecastRange");
    if (forecastRangeInput instanceof HTMLInputElement) {
      forecastRangeInput.value = String(horizon);
    }

    await runUploadForecast(file, horizon, includePromotion, includeHoliday);
  });

  const useDefaultBtn = document.getElementById("useDefaultDatasetBtn");
  useDefaultBtn?.addEventListener("click", async () => {
    const horizon = clampInt(Number.parseInt(document.getElementById("forecastRange")?.value ?? "30", 10), 7, 180, 30);
    const includePromotion = Boolean(document.getElementById("promoToggle")?.checked);
    const includeHoliday = Boolean(document.getElementById("holidayToggle")?.checked);
    await runDefaultForecast(horizon, includePromotion, includeHoliday, "upload.statusDefaultSwitchSuccess");
  });

  const forecastForm = document.getElementById("forecastForm");
  forecastForm?.addEventListener("submit", async (event) => {
    event.preventDefault();

    const horizon = clampInt(Number.parseInt(document.getElementById("forecastRange")?.value ?? "30", 10), 7, 180, 30);
    const includePromotion = Boolean(document.getElementById("promoToggle")?.checked);
    const includeHoliday = Boolean(document.getElementById("holidayToggle")?.checked);

    if (state.lastUploadedFile) {
      await runUploadForecast(state.lastUploadedFile, horizon, includePromotion, includeHoliday);
      return;
    }

    await runDefaultForecast(horizon, includePromotion, includeHoliday, "upload.statusDefaultLoaded");
  });

  const strategyForm = document.getElementById("strategyForm");
  strategyForm?.addEventListener("submit", (event) => {
    event.preventDefault();
    updateSimulation();
  });

  const customerSearchForm = document.getElementById("customerSearchForm");
  customerSearchForm?.addEventListener("submit", (event) => {
    event.preventDefault();
    const input = document.getElementById("customerSearchInput");
    state.customerSearchQuery = input instanceof HTMLInputElement ? input.value.trim() : "";
    renderCustomerListing();
    switchSection("customerListing");
  });

  const goToCheckoutBtn = document.getElementById("goToCheckoutBtn");
  goToCheckoutBtn?.addEventListener("click", () => {
    switchSection("customerCheckout");
  });

  const checkoutForm = document.getElementById("checkoutForm");
  checkoutForm?.addEventListener("submit", (event) => {
    event.preventDefault();
    if (state.cart.length === 0) {
      setCheckoutStatus(t("customer.checkout.empty"), "error");
      return;
    }

    setCheckoutStatus(t("customer.checkout.success"), "success");
  });
}

async function initializeApp() {
  populateLanguageSelector();
  state.language = await loadLanguage(getPreferredLanguage());
  savePreferredLanguage(state.language);

  const selector = document.getElementById("languageSelector");
  if (selector instanceof HTMLSelectElement) {
    selector.value = state.language;
  }

  applyTranslations();
  renderAll();
  bindEvents();
  setPortal("retailer");
  switchSection("dashboardOverview");

  const horizon = clampInt(Number.parseInt(document.getElementById("forecastRange")?.value ?? "30", 10), 7, 180, 30);
  const includePromotion = Boolean(document.getElementById("promoToggle")?.checked);
  const includeHoliday = Boolean(document.getElementById("holidayToggle")?.checked);
  await runDefaultForecast(horizon, includePromotion, includeHoliday, "upload.statusDefaultLoaded");
}

initializeApp().catch((error) => {
  console.error("Initialization failed", error);
  setUploadStatus(t("upload.statusFailed"), "error");
});
