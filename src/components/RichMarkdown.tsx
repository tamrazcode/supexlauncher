import { useMemo } from "react";
import { marked } from "marked";
import DOMPurify from "dompurify";
import { api } from "../lib/tauri";

marked.setOptions({
  gfm: true,
  breaks: true,
});

interface RichMarkdownProps {
  content: string;
  format?: string;
  className?: string;
}

export function RichMarkdown({ content, format, className = "" }: RichMarkdownProps) {
  const sanitizedHtml = useMemo(() => {
    if (!content.trim()) return "";
    const rawHtml =
      format === "html"
        ? content
        : (marked.parse(content, { async: false }) as string);

    return DOMPurify.sanitize(rawHtml, {
      USE_PROFILES: { html: true },
      ADD_ATTR: ["target", "rel", "align", "width", "height"],
      FORBID_TAGS: ["script", "style", "iframe", "object", "embed", "form", "input"],
    });
  }, [content, format]);

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const anchor = (e.target as HTMLElement).closest("a");
    if (!anchor) return;
    const href = anchor.getAttribute("href");
    if (href && (href.startsWith("http://") || href.startsWith("https://"))) {
      e.preventDefault();
      api.openExternalUrl(href);
    }
  };

  return (
    <div
      onClick={handleClick}
      className={`prose-obsidian ${className}`}
      data-no-i18n="true"
      dangerouslySetInnerHTML={{ __html: sanitizedHtml }}
    />
  );
}
