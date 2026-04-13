const DEFAULT_LANGUAGE = "en";
const LANGUAGE_STORAGE_KEY = "dual-portal-language";

export const SUPPORTED_LANGUAGES = [
  { code: "en", label: "English" },
  { code: "hi", label: "Hindi" },
  { code: "te", label: "Telugu" },
  { code: "ta", label: "Tamil" },
  { code: "kn", label: "Kannada" },
  { code: "mr", label: "Marathi" },
  { code: "bn", label: "Bengali" },
  { code: "es", label: "Spanish" },
  { code: "fr", label: "French" },
  { code: "de", label: "German" },
  { code: "ar", label: "Arabic" },
];

let dictionary = {};

function safeGet(source, path) {
  return path.split(".").reduce((acc, part) => {
    if (acc && Object.prototype.hasOwnProperty.call(acc, part)) {
      return acc[part];
    }
    return undefined;
  }, source);
}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function deepMerge(base, override) {
  const merged = { ...base };
  Object.entries(override).forEach(([key, value]) => {
    if (isPlainObject(value) && isPlainObject(base[key])) {
      merged[key] = deepMerge(base[key], value);
      return;
    }

    merged[key] = value;
  });
  return merged;
}

async function fetchLanguageFile(languageCode) {
  const response = await fetch(`/assets/i18n/${languageCode}.json`, {
    method: "GET",
    cache: "no-store",
    headers: {
      Accept: "application/json",
    },
  });

  if (!response.ok) {
    throw new Error(`Translation load failed (${response.status})`);
  }

  return response.json();
}

export function t(key) {
  return safeGet(dictionary, key) ?? key;
}

export function getPreferredLanguage() {
  try {
    const saved = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (saved && SUPPORTED_LANGUAGES.some((item) => item.code === saved)) {
      return saved;
    }
  } catch (error) {
    console.error("Unable to read saved language preference.", error);
  }

  return DEFAULT_LANGUAGE;
}

export function savePreferredLanguage(languageCode) {
  try {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, languageCode);
  } catch (error) {
    console.error("Unable to save language preference.", error);
  }
}

export async function loadLanguage(languageCode) {
  const safeCode = SUPPORTED_LANGUAGES.some((item) => item.code === languageCode)
    ? languageCode
    : DEFAULT_LANGUAGE;

  try {
    const baseDictionary = await fetchLanguageFile(DEFAULT_LANGUAGE);
    if (safeCode === DEFAULT_LANGUAGE) {
      dictionary = baseDictionary;
      return DEFAULT_LANGUAGE;
    }

    const selectedDictionary = await fetchLanguageFile(safeCode);
    dictionary = deepMerge(baseDictionary, selectedDictionary);
    return safeCode;
  } catch (error) {
    console.error("Unable to load language pack.", error);
    if (safeCode !== DEFAULT_LANGUAGE) {
      return loadLanguage(DEFAULT_LANGUAGE);
    }

    dictionary = {};
    return DEFAULT_LANGUAGE;
  }
}

export function applyTranslations() {
  const translatableNodes = document.querySelectorAll("[data-i18n]");
  translatableNodes.forEach((node) => {
    const key = node.getAttribute("data-i18n");
    const translated = t(key);
    node.textContent = translated;
  });

  const placeholderNodes = document.querySelectorAll("[data-i18n-placeholder]");
  placeholderNodes.forEach((node) => {
    const key = node.getAttribute("data-i18n-placeholder");
    const translated = t(key);
    if ("placeholder" in node) {
      node.placeholder = translated;
    }
  });

  document.documentElement.lang = getPreferredLanguage();
  document.documentElement.dir = getPreferredLanguage() === "ar" ? "rtl" : "ltr";
}
