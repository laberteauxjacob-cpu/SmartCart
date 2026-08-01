import { useEffect, useId, useRef, useState } from "react";
import ReactMarkdown, { type Components, type UrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";

export type RenderedMessageRole = "user" | "assistant" | "status" | "error";

export const ASSISTANT_COLLAPSE_LINE_THRESHOLD = 22;
export const ASSISTANT_COLLAPSE_MAX_HEIGHT_PX = 352;

const SAFE_MARKDOWN_ELEMENTS = [
  "a",
  "blockquote",
  "br",
  "code",
  "del",
  "em",
  "h1",
  "h2",
  "h3",
  "h4",
  "hr",
  "input",
  "li",
  "ol",
  "p",
  "pre",
  "strong",
  "table",
  "tbody",
  "td",
  "th",
  "thead",
  "tr",
  "ul",
];

export interface AssistantMessageLayoutMetrics {
  renderedHeightPx: number;
  collapsedHeightPx?: number;
  renderedLineCount?: number;
}

export function shouldCollapseAssistantMessage(metrics: AssistantMessageLayoutMetrics): boolean {
  if (
    metrics.renderedLineCount !== undefined &&
    metrics.renderedLineCount > ASSISTANT_COLLAPSE_LINE_THRESHOLD
  ) {
    return true;
  }
  return metrics.renderedHeightPx > (metrics.collapsedHeightPx ?? ASSISTANT_COLLAPSE_MAX_HEIGHT_PX);
}

export function messageClassName(role: RenderedMessageRole): string {
  return `message ${role}${role === "assistant" ? " selectable-message" : ""}`;
}

export function safeMarkdownUrl(url: string, key = "href"): string | undefined {
  if (key !== "href") {
    return undefined;
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return undefined;
  }
  if (isPrivateWalmartUrl(parsed)) {
    return undefined;
  }
  return parsed.toString();
}

export function assistantMessageWordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

export function assistantCollapseButtonLabel(expanded: boolean): string {
  return expanded ? "Show less" : "Show details";
}

export function AssistantMessageContent({ text }: { text: string }) {
  const contentId = useId();
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [canCollapse, setCanCollapse] = useState(false);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    const element = contentRef.current;
    if (!element) {
      return undefined;
    }
    const measure = () => {
      const lineHeight = Number.parseFloat(window.getComputedStyle(element).lineHeight);
      const renderedLineCount = Number.isFinite(lineHeight)
        ? Math.ceil(element.scrollHeight / lineHeight)
        : undefined;
      const metrics: AssistantMessageLayoutMetrics = { renderedHeightPx: element.scrollHeight };
      if (renderedLineCount !== undefined) {
        metrics.renderedLineCount = renderedLineCount;
      }
      const nextCanCollapse = shouldCollapseAssistantMessage(metrics);
      setCanCollapse(nextCanCollapse);
      if (!nextCanCollapse) {
        setExpanded(false);
      }
    };
    measure();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [text]);

  return (
    <div
      className={`assistant-message-shell${
        canCollapse ? " is-collapsible" : ""
      }${canCollapse && !expanded ? " is-collapsed" : ""}`}
      data-character-count={text.length}
      data-word-count={assistantMessageWordCount(text)}
      data-collapsed={canCollapse && !expanded ? "true" : "false"}
    >
      <div
        id={contentId}
        ref={contentRef}
        className="assistant-markdown"
        style={
          canCollapse && !expanded
            ? { maxHeight: `${ASSISTANT_COLLAPSE_MAX_HEIGHT_PX}px` }
            : undefined
        }
      >
        <ReactMarkdown
          allowedElements={SAFE_MARKDOWN_ELEMENTS}
          components={markdownComponents}
          remarkPlugins={[remarkGfm]}
          skipHtml
          urlTransform={safeMarkdownUrl as UrlTransform}
        >
          {text}
        </ReactMarkdown>
      </div>
      {canCollapse ? (
        <button
          type="button"
          className="assistant-collapse-button"
          aria-controls={contentId}
          aria-expanded={expanded}
          onClick={() => setExpanded((current) => !current)}
        >
          {assistantCollapseButtonLabel(expanded)}
        </button>
      ) : null}
    </div>
  );
}

const markdownComponents: Components = {
  a({ children, href }) {
    const safeHref = href ? safeMarkdownUrl(href) : undefined;
    if (!safeHref) {
      return <span className="unsafe-link-text">{children}</span>;
    }
    return (
      <a href={safeHref} rel="noopener noreferrer" target="_blank">
        {children}
      </a>
    );
  },
};

function isPrivateWalmartUrl(url: URL): boolean {
  const host = url.hostname.toLowerCase();
  if (host !== "walmart.com" && !host.endsWith(".walmart.com")) {
    return false;
  }
  const path = url.pathname.toLowerCase();
  return /(^|\/)(account|cart|checkout|payment|payments|wallet|orders)(\/|$)/.test(path);
}
