import { normalizeLocale, translateString, type Locale } from "./index";

type TextRecord = { source: string; applied: string; locale: Locale };
type AttrRecord = { source: string; applied: string; locale: Locale };

const ATTR_NAMES = ["placeholder", "title", "aria-label"];
const SKIP_TAGS = "script,style,noscript,textarea,code,pre,[data-no-i18n]";
const CYRILLIC = /[А-Яа-яЁё]/;

const textRecords = new WeakMap<Text, TextRecord>();
const attrRecords = new WeakMap<Element, Map<string, AttrRecord>>();

let currentLocale: Locale = "en";
let observer: MutationObserver | null = null;

function isSkipped(node: Node): boolean {
  const element =
    node.nodeType === Node.ELEMENT_NODE
      ? (node as Element)
      : node.parentElement;
  return Boolean(element?.closest(SKIP_TAGS));
}

function translateTextNode(node: Text) {
  if (isSkipped(node)) return;
  const value = node.nodeValue ?? "";
  if (!value.trim()) return;

  const record = textRecords.get(node);
  let source: string | null = null;
  if (record) {
    if (value === record.applied) {
      if (record.locale === currentLocale) return;
      source = record.source;
    } else if (value === record.source) {
      source = record.source;
    } else {
      source = value;
    }
  } else {
    source = value;
  }

  if (!CYRILLIC.test(source)) {
    textRecords.delete(node);
    return;
  }

  const lead = /^\s*/.exec(source)?.[0] ?? "";
  const trail = /\s*$/.exec(source)?.[0] ?? "";
  const core = source.slice(lead.length, source.length - trail.length);
  if (!core) return;
  const translated = translateString(core, currentLocale);
  const applied = lead + translated + trail;
  textRecords.set(node, { source, applied, locale: currentLocale });
  if (node.nodeValue !== applied) node.nodeValue = applied;
}

function translateAttribute(element: Element, name: string) {
  if (isSkipped(element)) return;
  const value = element.getAttribute(name);
  if (value === null) return;

  let records = attrRecords.get(element);
  const record = records?.get(name);
  let source: string | null = null;
  if (record) {
    if (value === record.applied) {
      if (record.locale === currentLocale) return;
      source = record.source;
    } else if (value === record.source) {
      source = record.source;
    } else {
      source = value;
    }
  } else {
    source = value;
  }

  if (!CYRILLIC.test(source)) {
    records?.delete(name);
    return;
  }

  const lead = /^\s*/.exec(source)?.[0] ?? "";
  const trail = /\s*$/.exec(source)?.[0] ?? "";
  const core = source.slice(lead.length, source.length - trail.length);
  if (!core) return;
  const applied = lead + translateString(core, currentLocale) + trail;
  if (!records) {
    records = new Map();
    attrRecords.set(element, records);
  }
  records.set(name, { source, applied, locale: currentLocale });
  if (value !== applied) element.setAttribute(name, applied);
}

function translateTree(node: Node) {
  if (node.nodeType === Node.TEXT_NODE) {
    translateTextNode(node as Text);
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE && node.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) {
    return;
  }
  if (isSkipped(node)) return;
  if (node.nodeType === Node.ELEMENT_NODE) {
    const element = node as Element;
    for (const name of ATTR_NAMES) translateAttribute(element, name);
  }
  for (const child of Array.from(node.childNodes)) translateTree(child);
}

function observeDocument() {
  if (!observer || !document.documentElement) return;
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ATTR_NAMES,
  });
}

function ensureObserver() {
  if (observer || typeof MutationObserver === "undefined" || !document.documentElement) {
    return;
  }
  observer = new MutationObserver((mutations) => {
    observer?.disconnect();
    try {
      for (const mutation of mutations) {
        if (mutation.type === "characterData") {
          translateTextNode(mutation.target as Text);
        } else if (mutation.type === "attributes" && mutation.attributeName) {
          if (ATTR_NAMES.includes(mutation.attributeName)) {
            translateAttribute(mutation.target as Element, mutation.attributeName);
          }
        } else if (mutation.type === "childList") {
          for (const added of Array.from(mutation.addedNodes)) translateTree(added);
        }
      }
    } finally {
      observeDocument();
    }
  });
  observeDocument();
}

/** Applies the current locale to the whole DOM and keeps watching for new nodes. */
export function setDomLocale(locale: string) {
  currentLocale = normalizeLocale(locale);
  if (typeof document === "undefined") return;
  document.documentElement.lang = currentLocale;
  observer?.disconnect();
  try {
    if (document.body) translateTree(document.body);
  } finally {
    if (observer) observeDocument();
    else ensureObserver();
  }
}
