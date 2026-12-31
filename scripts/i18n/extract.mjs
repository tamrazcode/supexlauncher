import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const root = process.cwd();
const cyr = /[А-Яа-яЁё]/;
const exact = new Set();
const templates = new Set();

function norm(s) {
  return s.replace(/\s+/g, " ").trim();
}

function addLiteral(text) {
  if (!text || !cyr.test(text)) return;
  if (/\{[0-9]+\}/.test(text)) templates.add(text);
  else exact.add(text);
}

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (p.replace(/\\/g, "/").includes("/i18n/locales")) continue;
      walk(p, out);
    } else if (/\.(tsx?|ts)$/.test(e.name)) out.push(p);
  }
  return out;
}

for (const file of walk(path.join(root, "src"))) {
  const source = fs.readFileSync(file, "utf8");
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  function visit(node) {
    if (ts.isJsxText(node)) {
      const text = norm(node.text);
      if (text && cyr.test(text)) exact.add(text);
    } else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      addLiteral(node.text);
    } else if (ts.isTemplateExpression(node)) {
      const parts = [node.head.text];
      node.templateSpans.forEach((span, i) => {
        parts.push(`{${i}}`);
        parts.push(span.literal.text);
      });
      if (cyr.test(parts.join(""))) templates.add(parts.join(""));
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);
}

// Rust: string literals with Cyrillic (UI errors, tray labels, notifications).
function walkRust(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkRust(p, out);
    else if (e.name.endsWith(".rs")) out.push(p);
  }
  return out;
}
for (const file of walkRust(path.join(root, "src-tauri", "src"))) {
  const source = fs.readFileSync(file, "utf8");
  const re = /"((?:[^"\\]|\\.)*)"/g;
  let m;
  while ((m = re.exec(source))) {
    let text = m[1]
      .replace(/\\n/g, "\n")
      .replace(/\\t/g, "\t")
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, "\\");
    if (!cyr.test(text)) continue;
    // Rust format! placeholders: {} or {name} -> {0}, {1}, ...
    let idx = 0;
    let converted = text.replace(/\{\{|\}\}|\{([A-Za-z_][A-Za-z0-9_]*)?(?::[^}]*)?\}/g, (match) => {
      if (match === "{{" || match === "}}") return match;
      return `{${idx++}}`;
    });
    if (converted.includes("{{") || converted.includes("}}")) {
      if (!/\{[0-9]+\}/.test(converted)) exact.add(converted);
      continue;
    }
    if (/\{[0-9]+\}/.test(converted)) templates.add(converted);
    else exact.add(converted);
  }
}

const catalog = {
  generatedAt: new Date().toISOString(),
  exact: [...exact].sort((a, b) => a.localeCompare(b, "ru")),
  templates: [...templates].sort((a, b) => a.localeCompare(b, "ru")),
};
fs.mkdirSync(path.join(root, "src", "i18n"), { recursive: true });
fs.writeFileSync(path.join(root, "src", "i18n", "source-catalog.json"), JSON.stringify(catalog, null, 2) + "\n");
console.log(`exact=${catalog.exact.length} templates=${catalog.templates.length} total=${catalog.exact.length + catalog.templates.length}`);
console.log("templates:", JSON.stringify(catalog.templates.slice(0, 12), null, 1));
