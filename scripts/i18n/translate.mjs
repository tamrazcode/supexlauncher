import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const catalog = JSON.parse(fs.readFileSync(path.join(root, "src", "i18n", "source-catalog.json"), "utf8"));
const keys = [...catalog.exact, ...catalog.templates];

// English is the default, Russian is second; the rest are alphabetical after them.
const LOCALES = [
  { id: "en", google: "en" },
  { id: "es", google: "es" },
  { id: "de", google: "de" },
  { id: "fr", google: "fr" },
  { id: "it", google: "it" },
  { id: "pt-BR", google: "pt" },
  { id: "pl", google: "pl" },
  { id: "uk", google: "uk" },
  { id: "tr", google: "tr" },
  { id: "zh-CN", google: "zh-CN" },
  { id: "ja", google: "ja" },
  { id: "ko", google: "ko" },
];

const only = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const targets = LOCALES.filter((l) => (only.length ? only.includes(l.id) : true));

// Russian "сборка" is used for both instances and modpacks. Give the machine
// translator the right term per string instead of literal "assembly/build".
const MT_SOURCE_OVERRIDES = {
  "Все сборки →": "Все инстансы →",
  "Горячие сборки #": "Горячие модпаки #",
  "Для поиска сборок на CurseForge укажите API-ключ в Настройках → Сеть и маркетплейс.": "Для поиска модпаков на CurseForge укажите API-ключ в Настройках → Сеть и маркетплейс.",
  "Изолированные сборки Minecraft": "Изолированные инстансы Minecraft",
  "Изолированные сборки, общее хранилище ресурсов и быстрая загрузка.": "Изолированные инстансы, общее хранилище ресурсов и быстрая загрузка.",
  "Магазин сборок": "Магазин модпаков",
  "Нажмите «Играть», чтобы проверить файлы, Java и запустить сборку.": "Нажмите «Играть», чтобы проверить файлы, Java и запустить инстанс.",
  "Назад в магазин сборок": "Назад в магазин модпаков",
  "Найдено сборок:": "Найдено модпаков:",
  "Недавние сборки": "Недавние инстансы",
  "Нет сборок": "Нет инстансов",
  "Описание сборки": "Описание инстанса",
  "Отображать текущую сборку и время в игре в профиле Discord": "Отображать текущий инстанс и время в игре в профиле Discord",
  "По выбранным фильтрам сборки не найдены.": "По выбранным фильтрам модпаки не найдены.",
  "Поиск сборок (Fabulously Optimized, RLCraft, Create...)": "Поиск модпаков (Fabulously Optimized, RLCraft, Create...)",
  "Поиск сборок...": "Поиск инстансов...",
  "Сборки": "Инстансы",
  "Сборок пока нет": "Инстансов пока нет",
  "Создайте свою первую сборку Minecraft или установите готовый модпак из Маркетплейса в 1 клик.": "Создайте первый инстанс Minecraft или установите готовый модпак из Маркетплейса в 1 клик.",
  "Создание нового инстанса и скачивание сборки": "Создание нового инстанса и скачивание модпака",
  "Установить сборку": "Установить модпак",
  "Имя сборки ({0})": "Имя модпака ({0})",
  "Сборка «{0}» установлена": "Модпак «{0}» установлен",
  "Сборок: {0}": "Инстансов: {0}",
  "Установка сборки «{0}»...": "Установка модпака «{0}»...",
};

const EN_OVERRIDES = {
  "Производительность": "Performance",
  "Проклятое": "Cursed",
  "Технологии": "Technology",
};

function mtSource(key) {
  return MT_SOURCE_OVERRIDES[key] ?? key;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function tokenize(s) {
  return s
    .replace(/\{(\d+)\}/g, "⟦$1⟧")
    .replace(/\n/g, "⟦NL⟧");
}
function untokenize(s) {
  return s
    .replace(/⟦(\d+)⟧/g, "{$1}")
    .replace(/⟦NL⟧/g, "\n");
}
function placeholders(s) {
  return [...s.matchAll(/\{(\d+)\}/g)].map((m) => m[1]).sort().join(",");
}

async function requestBatch(text, google) {
  // clients5 endpoint has a separate quota from translate.googleapis.com
  // (the latter starts answering 429 after a few hundred batched lines).
  const url = `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=ru&tl=${google}&dt=t`;
  const body = "q=" + encodeURIComponent(text);
  let lastErr;
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
        body,
        signal: AbortSignal.timeout(20_000),
      });
      if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (typeof data === "string") return data;
      if (Array.isArray(data) && typeof data[0] === "string") return data[0];
      if (Array.isArray(data)) return data.flat(Infinity).filter((x) => typeof x === "string").join("");
      throw new Error("Unexpected translation response");
    } catch (e) {
      lastErr = e;
      await sleep(800 * Math.pow(2, attempt));
    }
  }
  throw lastErr;
}

async function translateOne(source, google) {
  const text = await requestBatch(tokenize(mtSource(source)), google);
  const out = untokenize(text).trim();
  if (!out) return source;
  if (placeholders(out) !== placeholders(source)) return source;
  return out;
}

async function translateBatch(batch, google) {
  if (batch.length === 1) {
    return [await translateOne(batch[0], google)];
  }
  const prepared = batch.map((k) => tokenize(mtSource(k))).join("\n");
  try {
    const text = await requestBatch(prepared, google);
    const lines = text.split("\n").map((l) => untokenize(l));
    if (lines.length !== batch.length) {
      // Retry in smaller chunks.
      const mid = Math.ceil(batch.length / 2);
      const a = await translateBatch(batch.slice(0, mid), google);
      const b = await translateBatch(batch.slice(mid), google);
      return [...a, ...b];
    }
    return lines.map((line, i) => {
      const out = line.trim();
      if (!out || placeholders(out) !== placeholders(batch[i])) return null;
      return out;
    });
  } catch {
    const mid = Math.ceil(batch.length / 2);
    const a = await translateBatch(batch.slice(0, mid), google);
    const b = await translateBatch(batch.slice(mid), google);
    return [...a, ...b];
  }
}

const outDir = path.join(root, "src", "i18n", "locales");
fs.mkdirSync(outDir, { recursive: true });

for (const target of targets) {
  const file = path.join(outDir, `${target.id}.json`);
  let dict = {};
  if (fs.existsSync(file)) {
    try { dict = JSON.parse(fs.readFileSync(file, "utf8")); } catch {}
  }
  // Identical values in pl/uk can be failed-batch fallbacks; retry them.
  const missing = keys.filter((k) => !dict[k] || dict[k] === k);
  console.log(`[${target.id}] total=${keys.length} missing=${missing.length}`);
  if (missing.length === 0) continue;
  const BATCH = 40;
  for (let i = 0; i < missing.length; i += BATCH) {
    const batch = missing.slice(i, i + BATCH);
    let translated;
    try {
      translated = await translateBatch(batch, target.google);
    } catch (e) {
      console.error(`[${target.id}] batch ${i} failed: ${e.message}`);
      await sleep(2000);
      translated = [];
    }
    batch.forEach((key, idx) => {
      const value = translated[idx];
      if (value) dict[key] = value;
      else if (translated.length === 0) dict[key] = key; // fallback, will be empty/identical
    });
    fs.writeFileSync(file, JSON.stringify(dict, null, 2) + "\n");
    process.stdout.write(`\r[${target.id}] ${Math.min(i + BATCH, missing.length)}/${missing.length}`);
    await sleep(250);
  }
  if (target.id === "en") {
    for (const [key, value] of Object.entries(EN_OVERRIDES)) dict[key] = value;
    fs.writeFileSync(file, JSON.stringify(dict, null, 2) + "\n");
  }
  process.stdout.write("\n");
}
console.log("done");
