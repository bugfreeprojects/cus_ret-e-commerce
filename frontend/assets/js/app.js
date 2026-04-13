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
import {
  getCurrentSession,
  initializeAuthClient,
  loginWithPassword,
  logoutCurrentUser,
  onAuthStateChange,
  registerWithPassword,
} from "./auth.js";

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
  customerCategory: "all",
  activeCustomerProductId: customerCatalog[0]?.id ?? "",
  cart: [],
  authView: "login",
  authRole: "customer",
  authConfig: null,
  authUser: null,
  authToken: null,
  authSubscription: null,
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

function setAuthStatus(message, variant = "info") {
  const node = document.getElementById("authStatus");
  if (!node) {
    return;
  }

  node.className = `status-message ${variant}`;
  node.textContent = message;
}

function showAuthView(view) {
  state.authView = view === "register" ? "register" : "login";

  const loginForm = document.getElementById("loginForm");
  const registerForm = document.getElementById("registerForm");
  const tabButtons = document.querySelectorAll("[data-auth-view]");

  loginForm?.classList.toggle("hidden", state.authView !== "login");
  registerForm?.classList.toggle("hidden", state.authView !== "register");

  tabButtons.forEach((button) => {
    if (!(button instanceof HTMLButtonElement)) {
      return;
    }

    button.classList.toggle("active", button.dataset.authView === state.authView);
  });

  const authShell = document.getElementById("authShell");
  if (authShell) {
    authShell.dataset.authView = state.authView;
  }
}

function setAuthRole(role) {
  state.authRole = role === "retailer" ? "retailer" : "customer";
  const buttons = document.querySelectorAll("[data-auth-role]");
  buttons.forEach((button) => {
    if (!(button instanceof HTMLButtonElement)) {
      return;
    }

    button.classList.toggle("active", button.dataset.authRole === state.authRole);
  });

  const selectedRoleBadge = document.getElementById("selectedRoleBadge");
  if (selectedRoleBadge) {
    selectedRoleBadge.textContent = state.authRole === "retailer" ? t("auth.roles.retailer") : t("auth.roles.customer");
  }

  const authShell = document.getElementById("authShell");
  if (authShell) {
    authShell.dataset.authRole = state.authRole;
  }
}

function setApplicationVisibility(isAuthenticated) {
  const authShell = document.getElementById("authShell");
  const appShell = document.getElementById("appShell");
  authShell?.classList.toggle("hidden", isAuthenticated);
  appShell?.classList.toggle("hidden", !isAuthenticated);
}

function setSessionChrome() {
  const user = state.authUser;
  const sessionPill = document.getElementById("sessionPill");
  const logoutBtn = document.getElementById("logoutBtn");
  const portalSelector = document.getElementById("portalSelector");

  if (!user) {
    sessionPill?.classList.add("hidden");
    logoutBtn?.classList.add("hidden");
    if (portalSelector instanceof HTMLSelectElement) {
      portalSelector.disabled = false;
    }
    return;
  }

  setTextById("sessionUserName", user.full_name || user.email);
  setTextById("sessionUserRole", user.role);
  sessionPill?.classList.remove("hidden");
  logoutBtn?.classList.remove("hidden");

  if (portalSelector instanceof HTMLSelectElement) {
    portalSelector.value = user.role;
    portalSelector.disabled = true;
  }
}

async function fetchJson(url, init = {}) {
  const headers = new Headers(init.headers ?? {});
  if (state.authToken && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${state.authToken}`);
  }

  const response = await fetch(url, {
    ...init,
    headers,
  });

  let payload = {};
  try {
    payload = await response.json();
  } catch (error) {
    payload = {};
  }

  if (!response.ok) {
    const message = typeof payload.detail === "string" ? payload.detail : "Request failed.";
    throw new Error(message);
  }

  return payload;
}

async function loadPublicConfig() {
  return fetchJson("/api/public-config", { method: "GET" });
}

async function refreshAuthenticatedProfile() {
  if (!state.authToken) {
    state.authUser = null;
    setSessionChrome();
    return false;
  }

  try {
    const payload = await fetchJson("/api/session", { method: "GET" });
    state.authUser = payload.user;
    setPortal(payload.recommended_portal);
    setSessionChrome();
    setApplicationVisibility(true);
    window.requestAnimationFrame(() => {
      renderAll();
      setPortal(payload.recommended_portal);
    });
    return true;
  } catch (error) {
    console.error("Session verification failed", error);
    state.authUser = null;
    state.authToken = null;
    setSessionChrome();
    setApplicationVisibility(false);
    setAuthStatus(t("auth.status.sessionFailed"), "error");
    return false;
  }
}

function validatePasswordStrength(password) {
  return password.length >= 8 &&
    /[A-Z]/.test(password) &&
    /[a-z]/.test(password) &&
    /\d/.test(password) &&
    /[^A-Za-z0-9]/.test(password);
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
  const currency = (state.authConfig?.defaultCurrency || "usd").toUpperCase();
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    maximumFractionDigits: value % 1 === 0 ? 0 : 2,
  }).format(value);
}

function createProductMedia(product, className = "product-art") {
  const media = document.createElement("div");
  media.className = className;

  const fallback = document.createElement("span");
  fallback.className = "product-art-fallback";
  fallback.textContent = product.art || product.name;
  media.appendChild(fallback);

  if (typeof product.image === "string" && product.image.trim() !== "") {
    const image = document.createElement("img");
    image.src = product.image;
    image.alt = product.name;
    image.loading = "lazy";
    image.addEventListener("load", () => {
      media.classList.add("has-image");
    });
    image.addEventListener("error", () => {
      image.remove();
      media.classList.remove("has-image");
    });
    media.appendChild(image);
  }

  return media;
}

function getCustomerCategories() {
  return [...new Set(customerCatalog.map((product) => product.category))].sort((left, right) => left.localeCompare(right));
}

function getCustomerSellerCount() {
  return customerCatalog.reduce((sum, product) => sum + product.sellers.length, 0);
}

function getCustomerProduct(productId) {
  return customerCatalog.find((item) => item.id === productId) ?? customerCatalog[0];
}

function getFilteredCustomerProducts() {
  const query = state.customerSearchQuery.trim().toLowerCase();
  return customerCatalog.filter((product) => {
    const matchesCategory = state.customerCategory === "all" || product.category === state.customerCategory;
    const matchesQuery = !query ||
      product.name.toLowerCase().includes(query) ||
      product.category.toLowerCase().includes(query) ||
      product.description.toLowerCase().includes(query);
    return matchesCategory && matchesQuery;
  });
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

  const art = createProductMedia(product);

  const title = document.createElement("h3");
  title.textContent = `${product.name} - ${product.sellers.length} ${t("customer.listing.sellersAvailable")}`;

  const subtitle = document.createElement("p");
  subtitle.className = "customer-subtitle";
  subtitle.textContent = product.description;

  const bestPrice = getLowestPriceSeller(product);
  const fastest = getFastestSeller(product);

  const meta = document.createElement("div");
  meta.className = "product-card-meta";
  const category = document.createElement("span");
  category.textContent = product.category;
  const priceTag = document.createElement("span");
  priceTag.className = "price-tag";
  priceTag.textContent = formatCurrency(bestPrice.price);
  meta.appendChild(category);
  meta.appendChild(priceTag);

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

function createCategoryButton(category, containerId) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `customer-category-button${state.customerCategory === category ? " active" : ""}`;
  button.dataset.action = "set-category";
  button.dataset.category = category;
  button.dataset.targetContainer = containerId;
  button.textContent = category;
  return button;
}

function renderCustomerCategoryFilters(containerId) {
  const container = document.getElementById(containerId);
  if (!container) {
    return;
  }

  container.textContent = "";
  const allButton = document.createElement("button");
  allButton.type = "button";
  allButton.className = `customer-category-button${state.customerCategory === "all" ? " active" : ""}`;
  allButton.dataset.action = "set-category";
  allButton.dataset.category = "all";
  allButton.dataset.targetContainer = containerId;
  allButton.textContent = t("customer.listing.allCategories");
  container.appendChild(allButton);

  getCustomerCategories().forEach((category) => {
    container.appendChild(createCategoryButton(category, containerId));
  });
}

function renderCustomerHeroStats() {
  const container = document.getElementById("customerHeroStats");
  if (!container) {
    return;
  }

  container.textContent = "";
  const lowestStartingPrice = Math.min(...customerCatalog.map((product) => getLowestPriceSeller(product).price));
  const stats = [
    { label: t("customer.home.heroStatProducts"), value: String(customerCatalog.length) },
    { label: t("customer.home.heroStatSellers"), value: String(getCustomerSellerCount()) },
    { label: t("customer.home.heroStatBestPrice"), value: formatCurrency(lowestStartingPrice) },
  ];

  stats.forEach((entry) => {
    const card = document.createElement("div");
    card.className = "hero-stat-card";
    const value = document.createElement("strong");
    value.textContent = entry.value;
    const label = document.createElement("span");
    label.textContent = entry.label;
    card.appendChild(value);
    card.appendChild(label);
    container.appendChild(card);
  });
}

function renderCustomerHome() {
  fillList("customerHeroHighlights", [
    t("customer.home.highlightOne"),
    t("customer.home.highlightTwo"),
    t("customer.home.highlightThree"),
  ], t("upload.noDataHint"));
  renderCustomerHeroStats();
  renderCustomerCategoryFilters("customerCategoryFilters");

  const catalogSummary = document.getElementById("customerCatalogSummary");
  if (catalogSummary) {
    catalogSummary.textContent = `${customerCatalog.length} ${t("customer.home.catalogProducts")} | ${getCustomerSellerCount()} ${t("customer.home.catalogSellers")}`;
  }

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

  renderCustomerCategoryFilters("listingCategoryFilters");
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

  const filters = [];
  if (state.customerCategory !== "all") {
    filters.push(state.customerCategory);
  }
  if (state.customerSearchQuery) {
    filters.push(`"${state.customerSearchQuery}"`);
  }
  const filterSuffix = filters.length > 0 ? ` | ${filters.join(" | ")}` : "";
  summary.textContent = `${products.length} ${t("customer.listing.productsFound")}${filterSuffix}`;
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

  const detailArt = document.getElementById("detailProductArt");
  if (detailArt) {
    const media = createProductMedia(product, "product-art detail-product-art");
    detailArt.replaceWith(media);
    media.id = "detailProductArt";
  }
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
  const detailHighlights = document.getElementById("detailHighlights");
  if (detailHighlights) {
    detailHighlights.textContent = "";
    [
      `${t("customer.detail.lowestPrice")}: ${lowestPriceSeller.name}`,
      `${t("customer.detail.fastest")}: ${fastestSeller.name}`,
      `${t("customer.detail.highestRating")}: ${highestRatedSeller.name}`,
    ].forEach((label) => {
      const chip = document.createElement("span");
      chip.className = "detail-highlight-pill";
      chip.textContent = label;
      detailHighlights.appendChild(chip);
    });
  }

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
      const headerCopy = document.createElement("div");
      const heading = document.createElement("h4");
      heading.textContent = item.productName;
      const sellerName = document.createElement("p");
      sellerName.className = "customer-subtitle";
      sellerName.textContent = item.sellerName;
      headerCopy.appendChild(heading);
      headerCopy.appendChild(sellerName);
      const total = document.createElement("strong");
      total.textContent = formatCurrency(item.price * item.quantity);
      header.appendChild(headerCopy);
      header.appendChild(total);

      const footer = document.createElement("div");
      footer.className = "cart-item-footer";

      const quantityControls = document.createElement("div");
      quantityControls.className = "quantity-controls";
      const decreaseBtn = document.createElement("button");
      decreaseBtn.type = "button";
      decreaseBtn.dataset.action = "decrease-cart";
      decreaseBtn.dataset.productId = item.productId;
      decreaseBtn.dataset.sellerId = item.sellerId;
      decreaseBtn.textContent = "-";
      const quantity = document.createElement("span");
      quantity.textContent = String(item.quantity);
      const increaseBtn = document.createElement("button");
      increaseBtn.type = "button";
      increaseBtn.dataset.action = "increase-cart";
      increaseBtn.dataset.productId = item.productId;
      increaseBtn.dataset.sellerId = item.sellerId;
      increaseBtn.textContent = "+";
      quantityControls.appendChild(decreaseBtn);
      quantityControls.appendChild(quantity);
      quantityControls.appendChild(increaseBtn);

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
    const name = document.createElement("strong");
    name.textContent = item.productName;
    const detail = document.createElement("p");
    detail.className = "customer-subtitle";
    detail.textContent = `${item.sellerName} - ${item.quantity} x ${formatCurrency(item.price)}`;
    summaryItem.appendChild(name);
    summaryItem.appendChild(detail);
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
  if (state.authUser?.role === "retailer") {
    state.portal = "retailer";
  } else if (state.authUser?.role === "customer") {
    state.portal = "customer";
  } else {
    state.portal = portalType === "customer" ? "customer" : "retailer";
  }

  const retailerPortal = document.getElementById("retailerPortal");
  const customerPortal = document.getElementById("customerPortal");
  const portalNotice = document.getElementById("portalNotice");
  const retailerNav = document.getElementById("retailerNav");
  const customerNav = document.getElementById("customerNav");

  const isRetailer = state.portal === "retailer";
  document.body.classList.toggle("customer-mode", !isRetailer);
  document.body.classList.toggle("retailer-mode", isRetailer);
  document.querySelector(".app-shell")?.classList.toggle("customer-mode", !isRetailer);

  retailerPortal?.classList.toggle("hidden", !isRetailer);
  customerPortal?.classList.toggle("hidden", isRetailer);
  retailerNav?.classList.toggle("hidden", !isRetailer);
  customerNav?.classList.toggle("hidden", isRetailer);
  portalNotice?.classList.add("hidden");

  const portalSelector = document.getElementById("portalSelector");
  if (portalSelector instanceof HTMLSelectElement) {
    portalSelector.value = state.portal;
  }

  const brandSubtitle = document.querySelector(".brand-block p");
  if (brandSubtitle) {
    brandSubtitle.textContent = isRetailer ? t("app.subtitle") : t("app.customerSubtitle");
  }

  const defaultSection = isRetailer ? "dashboardOverview" : "customerHome";
  const nextSection = isRetailer
    ? (document.getElementById(state.activeSection)?.closest("#retailerPortal") ? state.activeSection : defaultSection)
    : (document.getElementById(state.activeSection)?.closest("#customerPortal") ? state.activeSection : defaultSection);

  switchSection(nextSection);
  setSessionChrome();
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

async function initializeAuthentication() {
  state.authConfig = await loadPublicConfig();
  initializeAuthClient(state.authConfig);

  if (!state.authConfig?.supabaseEnabled) {
    setApplicationVisibility(false);
    setAuthStatus(t("auth.status.configMissing"), "error");
    return;
  }

  if (state.authSubscription?.data?.subscription) {
    state.authSubscription.data.subscription.unsubscribe();
  }

  state.authSubscription = onAuthStateChange(async (_event, session) => {
    state.authToken = session?.access_token ?? null;
    if (!state.authToken) {
      state.authUser = null;
      setSessionChrome();
      setApplicationVisibility(false);
      return;
    }

    await refreshAuthenticatedProfile();
  });

  try {
    const { data, error } = await getCurrentSession();
    if (error) {
      throw error;
    }

    state.authToken = data.session?.access_token ?? null;
    if (!state.authToken) {
      setApplicationVisibility(false);
      showAuthView("login");
      return;
    }

    await refreshAuthenticatedProfile();
  } catch (error) {
    console.error("Session bootstrap failed", error);
    setApplicationVisibility(false);
    setAuthStatus(t("auth.status.sessionFailed"), "error");
  }
}

function bindEvents() {
  const authTabButtons = document.querySelectorAll("[data-auth-view]");
  authTabButtons.forEach((button) => {
    button.addEventListener("click", () => {
      if (button instanceof HTMLButtonElement) {
        showAuthView(button.dataset.authView ?? "login");
        setAuthStatus("", "info");
      }
    });
  });

  const authRoleButtons = document.querySelectorAll("[data-auth-role]");
  authRoleButtons.forEach((button) => {
    button.addEventListener("click", () => {
      if (button instanceof HTMLButtonElement) {
        setAuthRole(button.dataset.authRole ?? "customer");
      }
    });
  });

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
      return;
    }

    if (action === "set-category") {
      state.customerCategory = target.dataset.category ?? "all";
      renderCustomerHome();
      renderCustomerListing();
      if (state.activeSection !== "customerHome" && state.activeSection !== "customerListing") {
        return;
      }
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
    setAuthRole(state.authRole);
    showAuthView(state.authView);
    renderAll();
    setPortal(state.portal);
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

  const loginForm = document.getElementById("loginForm");
  loginForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    setAuthStatus(t("auth.status.loading"), "info");

    const email = document.getElementById("loginEmail")?.value?.trim?.() ?? "";
    const password = document.getElementById("loginPassword")?.value ?? "";

    try {
      const { data, error } = await loginWithPassword({ email, password });
      if (error) {
        throw error;
      }

      state.authToken = data.session?.access_token ?? null;
      const profileLoaded = await refreshAuthenticatedProfile();
      if (profileLoaded) {
        setAuthStatus(t("auth.status.loginSuccess"), "success");
      }
    } catch (error) {
      console.error("Login failed", error);
      const message = String(error?.message ?? "");
      const friendlyMessage = message.toLowerCase().includes("invalid login credentials")
        ? t("auth.status.loginMaybeUnverified")
        : (message || t("auth.status.loginFailed"));
      setAuthStatus(friendlyMessage, "error");
    }
  });

  const registerForm = document.getElementById("registerForm");
  registerForm?.addEventListener("submit", async (event) => {
    event.preventDefault();

    const fullName = document.getElementById("registerName")?.value?.trim?.() ?? "";
    const email = document.getElementById("registerEmail")?.value?.trim?.() ?? "";
    const password = document.getElementById("registerPassword")?.value ?? "";
    const confirmPassword = document.getElementById("registerConfirmPassword")?.value ?? "";

    if (!fullName) {
      setAuthStatus(t("auth.status.nameRequired"), "error");
      return;
    }

    if (!state.authRole) {
      setAuthStatus(t("auth.status.roleRequired"), "error");
      return;
    }

    if (password !== confirmPassword) {
      setAuthStatus(t("auth.status.passwordMismatch"), "error");
      return;
    }

    if (!validatePasswordStrength(password)) {
      setAuthStatus(t("auth.status.passwordWeak"), "error");
      return;
    }

    setAuthStatus(t("auth.status.loading"), "info");

    try {
      const { data, error } = await registerWithPassword({
        email,
        password,
        fullName,
        role: state.authRole,
      });
      if (error) {
        throw error;
      }

      const hasSession = Boolean(data.session?.access_token);
      state.authToken = data.session?.access_token ?? null;

      if (hasSession) {
        const profileLoaded = await refreshAuthenticatedProfile();
        if (profileLoaded) {
          setAuthStatus(t("auth.status.registerSuccess"), "success");
        }
      } else {
        setAuthStatus(t("auth.status.registerNeedsVerification"), "success");
        showAuthView("login");
      }
    } catch (error) {
      console.error("Registration failed", error);
      setAuthStatus(error.message || t("auth.status.registerFailed"), "error");
    }
  });

  const logoutBtn = document.getElementById("logoutBtn");
  logoutBtn?.addEventListener("click", async () => {
    try {
      await logoutCurrentUser();
    } catch (error) {
      console.error("Logout failed", error);
    } finally {
      state.authToken = null;
      state.authUser = null;
      setSessionChrome();
      setApplicationVisibility(false);
      showAuthView("login");
      setAuthStatus(t("auth.status.loggedOut"), "success");
    }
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
  showAuthView("login");
  setAuthRole("customer");
  renderAll();
  bindEvents();
  setPortal("retailer");
  switchSection("dashboardOverview");
  await initializeAuthentication();

  const horizon = clampInt(Number.parseInt(document.getElementById("forecastRange")?.value ?? "30", 10), 7, 180, 30);
  const includePromotion = Boolean(document.getElementById("promoToggle")?.checked);
  const includeHoliday = Boolean(document.getElementById("holidayToggle")?.checked);
  await runDefaultForecast(horizon, includePromotion, includeHoliday, "upload.statusDefaultLoaded");
}

initializeApp().catch((error) => {
  console.error("Initialization failed", error);
  setUploadStatus(t("upload.statusFailed"), "error");
});
