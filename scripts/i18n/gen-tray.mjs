import fs from "node:fs";
const keys = {
  tray_show: "Показать лаунчер",
  tray_hide: "Скрыть в трей",
  tray_instances: "Инстансы",
  tray_no_inst: "Нет сборок",
  tray_marketplace: "Маркетплейс",
  tray_lan: "Сетевая игра / LAN",
  tray_settings: "Настройки",
  tray_updates: "Проверить обновления",
  tray_data_dir: "Открыть папку данных",
  tray_restart: "Перезапуск",
  tray_quit: "Выход",
};
const locales = ["en","ru","es","de","fr","it","pt-BR","pl","uk","tr","zh-CN","ja","ko"];
const dicts = {};
for (const l of locales) dicts[l] = l === "ru" ? null : JSON.parse(fs.readFileSync(`src/i18n/locales/${l}.json`, "utf8"));
let out = `// Generated from src/i18n/locales/*.json (tray menu strings).\n// Re-run scripts/i18n/gen-tray.mjs after changing tray labels.\n\npub fn tray(locale: &str, key: &str) -> &'static str {\n    let locale = match locale {\n        "en" | "ru" | "es" | "de" | "fr" | "it" | "pt-BR" | "pl" | "uk" | "tr" | "zh-CN" | "ja" | "ko" => locale,\n        _ => "en",\n    };\n    match (locale, key) {\n`;
for (const l of locales) {
  for (const [k, ru] of Object.entries(keys)) {
    const value = l === "ru" ? ru : (dicts[l][ru] ?? ru);
    out += `        (${JSON.stringify(l)}, ${JSON.stringify(k)}) => ${JSON.stringify(value)},\n`;
  }
}
out += `        _ => "",\n    }\n}\n`;
fs.writeFileSync("src-tauri/src/i18n.rs", out);
console.log("generated", out.length, "bytes");
