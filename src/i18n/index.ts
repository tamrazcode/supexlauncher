import en from "./locales/en.json";

const LOCALE_LOADERS: Record<
  Exclude<Locale, "ru" | "en">,
  () => Promise<{ default: Record<string, string> }>
> = {
  es: () => import("./locales/es.json"),
  de: () => import("./locales/de.json"),
  fr: () => import("./locales/fr.json"),
  it: () => import("./locales/it.json"),
  "pt-BR": () => import("./locales/pt-BR.json"),
  pl: () => import("./locales/pl.json"),
  uk: () => import("./locales/uk.json"),
  tr: () => import("./locales/tr.json"),
  "zh-CN": () => import("./locales/zh-CN.json"),
  ja: () => import("./locales/ja.json"),
  ko: () => import("./locales/ko.json"),
};

/** Order is part of the product standard: English first (default), Russian second. */
export const LOCALES = [
  { id: "en", label: "English" },
  { id: "ru", label: "Русский" },
  { id: "es", label: "Español" },
  { id: "de", label: "Deutsch" },
  { id: "fr", label: "Français" },
  { id: "it", label: "Italiano" },
  { id: "pt-BR", label: "Português (Brasil)" },
  { id: "pl", label: "Polski" },
  { id: "uk", label: "Українська" },
  { id: "tr", label: "Türkçe" },
  { id: "zh-CN", label: "简体中文" },
  { id: "ja", label: "日本語" },
  { id: "ko", label: "한국어" },
] as const;

export type Locale = (typeof LOCALES)[number]["id"];
export const DEFAULT_LOCALE: Locale = "en";

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && LOCALES.some((l) => l.id === value);
}

export function normalizeLocale(value: unknown): Locale {
  return isLocale(value) ? value : DEFAULT_LOCALE;
}

const enDict: Record<string, string> = en;
const DICTIONARIES: Partial<Record<Exclude<Locale, "ru">, Record<string, string>>> = {
  en: enDict,
};

/** Lazily loads a locale dictionary on demand (English is always bundled). */
export async function ensureLocaleLoaded(locale: Locale): Promise<void> {
  if (locale === "ru" || locale === "en" || DICTIONARIES[locale]) return;
  const loader = LOCALE_LOADERS[locale];
  const mod = await loader();
  DICTIONARIES[locale] = mod.default;
  templateCache.delete(locale);
}

type TemplateEntry = {
  re: RegExp;
  values: number[];
  template: string;
};

const templateCache = new Map<string, TemplateEntry[]>();

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildTemplate(key: string, template: string): TemplateEntry {
  const parts = key.split(/(\{\d+\})/g);
  let regex = "^";
  const values: number[] = [];
  for (const part of parts) {
    const placeholder = /^\{(\d+)\}$/.exec(part);
    if (placeholder) {
      regex += "(.+?)";
      values.push(Number(placeholder[1]));
    } else {
      regex += escapeRegex(part);
    }
  }
  regex += "$";
  return { re: new RegExp(regex, "s"), values, template };
}

function getTemplates(locale: Exclude<Locale, "ru">): TemplateEntry[] {
  let list = templateCache.get(locale);
  if (list) return list;
  const dict: Record<string, string> = DICTIONARIES[locale] ?? enDict;
  list = Object.keys(dict)
    .filter((key) => /\{\d+\}/.test(key))
    .map((key) => buildTemplate(key, dict[key]))
    .sort((a, b) => b.template.length - a.template.length);
  templateCache.set(locale, list);
  return list;
}

function fillTemplate(entry: TemplateEntry, captures: string[]): string {
  const used = new Map<number, number>();
  return entry.template.replace(/\{(\d+)\}/g, (match, rawIndex: string) => {
    const index = Number(rawIndex);
    const from = used.get(index) ?? 0;
    const pos = entry.values.indexOf(index, from);
    if (pos < 0) return match;
    used.set(index, pos + 1);
    return captures[pos] ?? match;
  });
}

/**
 * Translates a Russian UI string (exact match or template with `{0}` slots).
 * Unknown strings and the Russian locale are returned unchanged.
 */
export function translateString(source: string, locale: string): string {
  if (!source) return source;
  const normalized = normalizeLocale(locale);
  if (normalized === "ru") return source;
  const dict: Record<string, string> = DICTIONARIES[normalized] ?? enDict;
  const exact = dict[source];
  if (exact !== undefined) return exact;
  if (!source.includes(" ")) return source;
  for (const entry of getTemplates(normalized)) {
    const match = entry.re.exec(source);
    if (match) return fillTemplate(entry, match.slice(1));
  }
  return source;
}

const legacyRu = {
  appTitle: "Supex",
  nav: {
    instances: "Инстансы",
    accounts: "Аккаунты",
    settings: "Настройки",
  },
  instances: {
    title: "Инстансы",
    subtitle: "Изолированные сборки Minecraft",
    newInstance: "Новый инстанс",
    searchPlaceholder: "Поиск сборок...",
    emptyTitle: "Сборок пока нет",
    emptyDesc:
      "Создайте первый инстанс Minecraft (например, 1.21.4 или 1.12.2) и запустите игру в один клик.",
    play: "Играть",
    stop: "Остановить",
    running: "Запущено",
    preparing: "Подготовка...",
    downloading: "Загрузка...",
    launching: "Запуск...",
    crashed: "Краш",
    playtime: "В игре",
    neverPlayed: "Не запускался",
    openFolder: "Открыть папку",
    deleteConfirm: "Удалить инстанс и все его файлы безвозвратно?",
  },
  createModal: {
    title: "Создать инстанс",
    name: "Название",
    namePlaceholder: "Например, Vanilla 1.21",
    group: "Группа (необязательно)",
    groupPlaceholder: "Выживание, Тест...",
    version: "Версия Minecraft",
    searchVersion: "Поиск версии...",
    releases: "Релизы",
    snapshots: "Снапшоты",
    oldBeta: "Beta",
    oldAlpha: "Alpha",
    memory: "Максимум ОЗУ (МБ)",
    recommendedJava: "Рекомендуется Java",
    create: "Создать",
    cancel: "Отмена",
  },
  detail: {
    back: "К инстансам",
    overview: "Обзор",
    console: "Консоль",
    settings: "Настройки",
    save: "Сохранить изменения",
    saved: "Сохранено",
    deleteInstance: "Удалить инстанс",
    javaAuto: "Автоподбор по версии Minecraft",
    jvmArgs: "Дополнительные аргументы JVM (через пробел)",
    windowSize: "Размер окна (необязательно)",
    fullscreen: "Полноэкранный режим",
  },
  accounts: {
    title: "Аккаунты",
    subtitle:
      "Управление профилями Minecraft (Microsoft и Yggdrasil будут добавлены в Фазе 2)",
    addOffline: "Добавить оффлайн-аккаунт",
    username: "Никнейм",
    usernamePlaceholder: "Steve",
    customUuid: "Кастомный UUID (необязательно)",
    allowNonStandard: "Разрешить нестандартные символы в нике",
    addBtn: "Добавить",
    active: "Активный",
    select: "Выбрать",
    noAccount: "Нет аккаунта",
    offlineBadge: "Оффлайн",
  },
  settings: {
    title: "Настройки",
    general: "Общие",
    java: "Java-рантаймы",
    system: "Система и хранилище",
    language: "Язык интерфейса",
    maxDownloads: "Потоков загрузки",
    defaultRam: "ОЗУ по умолчанию (МБ)",
    detectJava: "Найти Java в системе",
    installJava: "Установить Adoptium Temurin",
    managed: "Управляется Supex",
    systemJava: "Системная",
    dataRoot: "Корневая папка данных",
    saveSettings: "Сохранить настройки",
  },
  console: {
    search: "Поиск по логам...",
    autoScroll: "Автоскролл",
    clear: "Очистить",
    copy: "Копировать",
    kill: "Принудительно завершить",
    empty: "Логи появятся после запуска инстанса.",
  },
};

type LegacyDict = typeof legacyRu;

function localizeLegacy<T>(value: T, locale: Locale): T {
  if (typeof value === "string") return translateString(value, locale) as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      out[key] = localizeLegacy(child, locale);
    }
    return out as T;
  }
  return value;
}

const dictCache = new Map<Locale, LegacyDict>();

/** Backward-compatible nested dictionary used by existing components. */
export function getDict(locale: string): LegacyDict {
  const normalized = normalizeLocale(locale);
  if (normalized === "ru") return legacyRu;
  let cached = dictCache.get(normalized);
  if (!cached) {
    cached = localizeLegacy(legacyRu, normalized);
    dictCache.set(normalized, cached);
  }
  return cached;
}
