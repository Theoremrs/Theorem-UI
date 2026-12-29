"use client";

import { useCdfPortalAttributes } from '@/components/ui/cdf-profile-scope'
import type { renderMermaidSVG } from "beautiful-mermaid";
import { Minus } from "lucide-react";
import { Icon } from "@/components/icons";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore
} from "react";
import type { FC, ReactNode, ComponentProps } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";
import { useScopedAppearance } from "@/lib/appearance";
import { describeMermaidDiagram } from "@/lib/speech/mermaid-describe";

type RenderMermaidSVG = typeof renderMermaidSVG;

// beautiful-mermaid and its ELK layout engine are most of the chat bundle, so
// they load the first time a diagram renders rather than with the page.
let rendererLoad: Promise<RenderMermaidSVG> | undefined;
let loadedRenderer: RenderMermaidSVG | undefined;

// The renderer's <style> imports its web font from Google Fonts: every view of a
// diagram would tell a third party the reader's address. Dropped here, for every
// surface, so the font stack after it (system-ui, sans-serif) draws.
const CSS_IMPORT =
  /@import\s*(?:url\(\s*(?:"[^"]*"|'[^']*'|[^)]*)\s*\)|"[^"]*"|'[^']*')[^;]*(?:;|$)/gi;
const STYLE_BLOCK = /(<style\b[^>]*>)([\s\S]*?)(<\/style>)/g;

/** CSS without its `@import` rules (a quoted URL may hold `;`). */
export const withoutImportRules = (css: string) => css.replace(CSS_IMPORT, "");

/** The renderer's SVG without the `@import` rules of its `<style>` blocks. */
const withoutCssImports = (svg: string) =>
  svg.replace(
    STYLE_BLOCK,
    (_, open: string, css: string, close: string) =>
      open + withoutImportRules(css) + close,
  );

function loadRenderer() {
  rendererLoad ??= import("beautiful-mermaid").then(
    (module) =>
      (loadedRenderer = (code, options) =>
        withoutCssImports(module.renderMermaidSVG(code, options))),
    (error: unknown) => {
      rendererLoad = undefined;
      throw error;
    },
  );
  return rendererLoad;
}

const DIAGRAM_COLORS = {
  bg: "var(--diagram-field, var(--surface-code, var(--background)))",
  fg: "var(--diagram-fg, var(--ink, var(--foreground)))",
  line: "var(--diagram-line, var(--ink-muted, var(--muted-foreground)))",
  accent: "var(--diagram-accent, var(--ochre, var(--ink, var(--foreground))))",
  muted: "var(--diagram-muted, var(--ink-muted, var(--muted-foreground)))",
  surface: "var(--diagram-surface, var(--surface-raised, var(--background)))",
  border: "var(--diagram-border, var(--line-control, var(--border)))",
  font: "IBM Plex Sans Variable, IBM Plex Sans, ui-sans-serif, system-ui, sans-serif",
  padding: 20,
  nodeSpacing: 16,
  layerSpacing: 26,
  transparent: true,
};

/** A diagram as SVG markup, for a view that only takes markup, such as a code block's preview. */
export async function renderMermaidSvg(code: string): Promise<string> {
  const render = await loadRenderer();
  return render(code, DIAGRAM_COLORS);
}

function useRenderer() {
  const [state, setState] = useState<{
    render?: RenderMermaidSVG;
    error?: Error;
  }>(() => (loadedRenderer ? { render: loadedRenderer } : {}));
  const ready = Boolean(state.render ?? state.error);
  useEffect(() => {
    if (ready) return;
    let current = true;
    loadRenderer().then(
      (render) => current && setState({ render }),
      (error: unknown) =>
        current &&
        setState({
          error: error instanceof Error ? error : new Error(String(error)),
        }),
    );
    return () => {
      current = false;
    };
  }, [ready]);
  return state;
}

export type MermaidDiagramProps = {
  code: string;
  className?: string;
  /** Renders a skeleton instead of the diagram while `true`. */
  streaming?: boolean;
};

const MIN_SCALE = 0.5;
const MAX_SCALE = 4;

const DANGLING_LINK = /(?:--|==|-\.|~~)[-.=~]*[>ox]?\s*(?:\|[^|]*\|)?$/;
const DANGLING_LABELED_LINK = /(?:--|==|-\.)\s+[^-\n=>]+$/;

const SEQUENCE_ARROW_TOKENS = [
  "<<-->>",
  "<<->>",
  "-->>",
  "->>",
  "-->",
  "->",
  "--x",
  "-x",
  "--)",
  "-)",
] as const;

const isSequenceParticipantChar = (ch: string): boolean => {
  const code = ch.charCodeAt(0);
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    ch === "_" ||
    ch === "." ||
    ch === "-" ||
    ch === " " ||
    ch === "\t"
  );
};

const isAllSequenceParticipantChars = (text: string): boolean => {
  for (let i = 0; i < text.length; i++) {
    if (!isSequenceParticipantChar(text[i]!)) return false;
  }
  return true;
};

/**
 * Pure-string check for a Mermaid sequence-diagram transition line that has an
 * arrow token but no `:` message separator (e.g. `A->>B` mid-stream).
 */
const isDanglingSequenceArrow = (line: string): boolean => {
  if (line.includes(":")) return false;
  for (const token of SEQUENCE_ARROW_TOKENS) {
    const idx = line.indexOf(token);
    if (idx <= 0) continue;
    const sender = line.slice(0, idx).trim();
    if (!sender || !isAllSequenceParticipantChars(sender)) continue;
    let rest = line.slice(idx + token.length).trim();
    if (rest.startsWith("+") || rest.startsWith("-")) {
      rest = rest.slice(1).trim();
    }
    if (isAllSequenceParticipantChars(rest)) return true;
  }
  return false;
};

/**
 * Checks whether Mermaid source code appears structurally incomplete (e.g.
 * mid-stream before a link target, subgraph block, or bracketed label closes).
 */
export const isIncompleteDiagramCode = (code: string): boolean => {
  const lines = code
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("%%"));
  if (lines.length < 2) return true;
  const header = lines[0] ?? "";
  const body = lines.slice(1);

  // Unclosed subgraph / block keywords
  let openBlocks = 0;
  for (const line of body) {
    if (/^(?:subgraph|loop|alt|opt|par|critical|rect|box)\b/i.test(line)) {
      openBlocks++;
    } else if (/^end\b/i.test(line)) {
      openBlocks = Math.max(0, openBlocks - 1);
    }
  }
  if (openBlocks > 0) return true;

  // Unclosed bracket or quote on the last line
  const lastLine = body[body.length - 1] ?? "";
  const opens = (lastLine.match(/[[({]/g) ?? []).length;
  const closes = (lastLine.match(/[\])}]/g) ?? []).length;
  if (opens > closes) return true;
  if (((lastLine.match(/"/g) ?? []).length % 2) === 1) return true;

  if (/^(?:graph|flowchart)\b/i.test(header)) {
    return body.some(
      (line) => DANGLING_LINK.test(line) || DANGLING_LABELED_LINK.test(line),
    );
  }
  if (/^sequenceDiagram\b/i.test(header)) {
    if (isDanglingSequenceArrow(lastLine)) {
      return true;
    }
  }
  if (/^stateDiagram(?:-v2)?\b/i.test(header)) {
    if (lastLine.trimEnd().endsWith("-->")) return true;
  }
  return false;
};

const isIncompleteDiagram = (code: string, svg: string) => {
  if (/^<svg\b[^>]*\swidth="0"/.test(svg)) return true;
  return isIncompleteDiagramCode(code);
};

interface FencedMermaidBlock {
  content: string;
  closed: boolean;
  startLine: number;
}

const normalizeFenceCode = (code: string) =>
  code.replace(/\r\n?/g, "\n").replace(/\n+$/, "");

/**
 * Parses fenced `mermaid` code blocks in a streaming Markdown message and
 * returns true when the block matching `code` already has its closing fence.
 */
export function isMermaidFenceClosed(
  markdown: string,
  code: string,
  startLine?: number,
): boolean {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const blocks: FencedMermaidBlock[] = [];
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;
  let isMermaid = false;
  let fenceStartLine = 0;
  let buffer: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (!inFence) {
      const openMatch = /^[ ]{0,3}(`{3,}|~{3,})([^\n]*)$/.exec(line);
      if (openMatch?.[1]) {
        const marker = openMatch[1];
        const info = (openMatch[2] ?? "").trim();
        // CommonMark: backtick info strings cannot contain backticks
        if (marker[0] === "`" && info.includes("`")) continue;
        inFence = true;
        fenceChar = marker[0] ?? "`";
        fenceLen = marker.length;
        isMermaid = /^mermaid(?:\s|$)/i.test(info);
        fenceStartLine = i + 1;
        buffer = [];
      }
    } else {
      const closeRe =
        fenceChar === "`"
          ? new RegExp(`^[ ]{0,3}\`{${fenceLen},}[ \\t]*$`)
          : new RegExp(`^[ ]{0,3}~{${fenceLen},}[ \\t]*$`);
      if (closeRe.test(line)) {
        if (isMermaid) {
          blocks.push({
            content: normalizeFenceCode(buffer.join("\n")),
            closed: true,
            startLine: fenceStartLine,
          });
        }
        inFence = false;
        isMermaid = false;
        buffer = [];
      } else if (isMermaid) {
        buffer.push(line);
      }
    }
  }

  if (inFence && isMermaid) {
    blocks.push({
      content: normalizeFenceCode(buffer.join("\n")),
      closed: false,
      startLine: fenceStartLine,
    });
  }

  const normalized = normalizeFenceCode(code);
  if (!normalized) return false;

  if (startLine !== undefined) {
    const exact = blocks.find(
      (b) =>
        b.content === normalized &&
        Math.abs(b.startLine - startLine) <= 2,
    );
    if (exact) return exact.closed;
  }

  const matching = blocks.filter((b) => b.content === normalized);
  if (matching.length === 0) return false;
  // If any matching block is closed and none of the matching blocks is open, it's closed.
  // If an earlier identical block is closed while a trailing identical block is still open,
  // prefer false unless disambiguated by startLine.
  return matching.some((b) => b.closed) && matching.every((b) => b.closed);
}

function escapeXmlText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Injects accessible `<title>`, `<desc>`, `role="img"`, and `aria-label` into
 * rendered Mermaid SVG markup so screen readers hear a structural summary.
 */
export function injectSvgAccessibility(
  svg: string,
  title: string,
  desc: string,
): string {
  const safeTitle = escapeXmlText(title);
  const safeDesc = escapeXmlText(desc);
  const openTagMatch = /^<svg\b[^>]*>/i.exec(svg);
  if (!openTagMatch) return svg;

  let openTag = openTagMatch[0];
  const widthMatch = /\bwidth="([0-9.]+)"/i.exec(openTag);
  const heightMatch = /\bheight="([0-9.]+)"/i.exec(openTag);
  const naturalWidth = widthMatch ? Number(widthMatch[1]) : 0;
  const naturalHeight = heightMatch ? Number(heightMatch[1]) : 0;
  if (
    naturalWidth > 0 &&
    naturalHeight > 0 &&
    !/\bviewBox=/i.test(openTag)
  ) {
    openTag = openTag.replace(
      />$/,
      ` viewBox="0 0 ${naturalWidth} ${naturalHeight}">`,
    );
  }
  if (naturalWidth > 1040) {
    openTag = openTag.replace(/>$/, ' data-mermaid-wide="true">');
  }
  if (!/\brole=/i.test(openTag)) {
    openTag = openTag.replace(/>$/, ' role="img">');
  }
  if (/\baria-label=/i.test(openTag)) {
    openTag = openTag.replace(
      /\baria-label="[^"]*"/i,
      `aria-label="${safeDesc}"`,
    );
  } else {
    openTag = openTag.replace(/>$/, ` aria-label="${safeDesc}">`);
  }

  let body = svg.slice(openTagMatch[0].length);
  body = body
    .replace(/<title\b[^>]*>[\s\S]*?<\/title>/i, "")
    .replace(/<desc\b[^>]*>[\s\S]*?<\/desc>/i, "");

  return `${openTag}<title>${safeTitle}</title><desc>${safeDesc}</desc>${body}`;
}

const SVG_CACHE_LIMIT = 64;
const renderedSvgCache = new Map<
  string,
  { svg: string; error: null } | { svg: null; error: Error }
>();

function getCachedDiagramRender(
  key: string,
  render: RenderMermaidSVG,
  code: string,
  title: string,
  summary: string,
): { svg: string; error: null } | { svg: null; error: Error } {
  const cached = renderedSvgCache.get(key);
  if (cached) {
    // Refresh insertion order for LRU eviction.
    renderedSvgCache.delete(key);
    renderedSvgCache.set(key, cached);
    return cached;
  }

  let computed: { svg: string; error: null } | { svg: null; error: Error };
  try {
    const rawSvg = render(code, DIAGRAM_COLORS);
    if (isIncompleteDiagram(code, rawSvg)) {
      throw new Error("Incomplete mermaid diagram");
    }
    computed = {
      svg: injectSvgAccessibility(rawSvg, title, summary),
      error: null,
    };
  } catch (err) {
    computed = {
      svg: null,
      error: err instanceof Error ? err : new Error(String(err)),
    };
  }

  if (renderedSvgCache.size >= SVG_CACHE_LIMIT) {
    const oldestKey = renderedSvgCache.keys().next().value;
    if (oldestKey !== undefined) renderedSvgCache.delete(oldestKey);
  }
  renderedSvgCache.set(key, computed);
  return computed;
}

const SVG_STYLE = /<style\b[^>]*>([\s\S]*?)<\/style>/;

const splitSvgStyles = (svg: string) => {
  let css = "";
  let markup = svg;
  // Removing one <style> can splice the text around it into another, so each
  // pass takes the first block and rescans.
  for (
    let match = SVG_STYLE.exec(markup);
    match;
    match = SVG_STYLE.exec(markup)
  ) {
    css += match[1];
    markup =
      markup.slice(0, match.index) +
      markup.slice(match.index + match[0].length);
  }
  return {
    markup: markup.replace(
      /(<[^>]*?)\sstyle="([^"]*)"/g,
      '$1 data-aui-style="$2"',
    ),
    css: css.trim(),
  };
};

type StyleRoot = Document | ShadowRoot;
type AdoptedSheet = { sheet: CSSStyleSheet; count: number };

const adoptedStyles = new WeakMap<StyleRoot, Map<string, AdoptedSheet>>();

const SCOPE = "[data-aui-mermaid-svg]";

const adoptStyles = (root: StyleRoot, css: string) => {
  const sheets = adoptedStyles.get(root) ?? new Map<string, AdoptedSheet>();
  adoptedStyles.set(root, sheets);
  let entry = sheets.get(css);
  if (!entry) {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    for (const rule of sheet.cssRules) {
      if (rule instanceof CSSStyleRule) {
        rule.selectorText = `:where(${SCOPE}) :is(${rule.selectorText})`;
      }
    }
    root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
    entry = { sheet, count: 0 };
    sheets.set(css, entry);
  }
  entry.count++;
  const adopted = entry;
  return () => {
    if (--adopted.count > 0) return;
    root.adoptedStyleSheets = root.adoptedStyleSheets.filter(
      (s) => s !== adopted.sheet,
    );
    sheets.delete(css);
  };
};

const subscribeNothing = () => () => {};

const supportsAdoptedStyles = () =>
  typeof CSSStyleSheet === "function" &&
  "replaceSync" in CSSStyleSheet.prototype &&
  "adoptedStyleSheets" in document;

type MermaidSvgProps = Omit<
  ComponentProps<"div">,
  "dangerouslySetInnerHTML"
> & {
  svg: string;
};

/**
 * Renders beautiful-mermaid's SVG without inline `<style>` or `style=""`,
 * which a Content Security Policy without 'unsafe-inline' blocks: its CSS
 * goes into a constructed stylesheet scoped to the diagram and its inline
 * styles are set through the CSSOM. Server and hydration renders, and browsers without
 * constructable stylesheets, keep the original markup.
 */
function MermaidSvg({ svg, ...props }: MermaidSvgProps) {
  const ref = useRef<HTMLDivElement>(null);
  const constructable = useSyncExternalStore(
    subscribeNothing,
    supportsAdoptedStyles,
    () => false,
  );
  const { markup, css } = useMemo(() => splitSvgStyles(svg), [svg]);

  useLayoutEffect(() => {
    const container = ref.current;
    if (!constructable || !container) return;
    for (const el of container.querySelectorAll<SVGElement>(
      "[data-aui-style]",
    )) {
      for (const declaration of (el.dataset["auiStyle"] ?? "").split(";")) {
        const colon = declaration.indexOf(":");
        if (colon <= 0) continue;
        el.style.setProperty(
          declaration.slice(0, colon).trim(),
          declaration.slice(colon + 1).trim(),
        );
      }
    }
    if (!css) return;
    const root = container.getRootNode();
    const styleRoot =
      root instanceof ShadowRoot ? root : container.ownerDocument;
    if (!("adoptedStyleSheets" in styleRoot)) return;
    return adoptStyles(styleRoot, css);
  }, [constructable, markup, css]);

  return (
    <div
      ref={ref}
      {...props}
      data-aui-mermaid-svg=""
      dangerouslySetInnerHTML={{ __html: constructable ? markup : svg }}
    />
  );
}

type MermaidZoomProps = {
  svg: string;
  children: ReactNode;
  extraActions?: ReactNode;
};

function MermaidZoom({ svg, children, extraActions }: MermaidZoomProps) {
  const { dataAttributes, scopeStyle } = useCdfPortalAttributes()
  const [isOpen, setIsOpen] = useState(false);
  const [transform, setTransform] = useState({ x: 0, y: 0, scale: 1 });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);
  const transformRef = useRef(transform);
  transformRef.current = transform;

  const zoomSvg = useMemo(
    () =>
      svg
        .replace(/id="([^"]+)"/g, 'id="$1-zoom"')
        .replace(/url\(#([^)]+)\)/g, "url(#$1-zoom)")
        .replace(/(href|xlink:href)="#([^"]+)"/g, '$1="#$2-zoom"'),
    [svg],
  );

  const handleClose = useCallback(() => {
    setIsOpen(false);
    setTransform({ x: 0, y: 0, scale: 1 });
    triggerRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        handleClose();
        return;
      }
      if (e.key !== "Tab") return;
      const focusables = overlayRef.current?.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      const first = focusables?.[0];
      const last = focusables?.[focusables.length - 1];
      if (!first || !last) return;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, handleClose]);

  useEffect(() => {
    if (!isOpen) return;
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = originalOverflow;
    };
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) closeRef.current?.focus();
  }, [isOpen]);

  const zoomBy = useCallback((factor: number, cx?: number, cy?: number) => {
    setTransform((t) => {
      const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, t.scale * factor));
      const ratio = scale / t.scale;
      if (cx === undefined || cy === undefined) {
        const viewport = viewportRef.current;
        cx = (viewport?.clientWidth ?? 0) / 2;
        cy = (viewport?.clientHeight ?? 0) / 2;
      }
      return {
        scale,
        x: cx - (cx - t.x) * ratio,
        y: cy - (cy - t.y) * ratio,
      };
    });
  }, []);

  const onWheel = useCallback(
    (e: React.WheelEvent) => {
      const viewport = viewportRef.current;
      if (!viewport) return;
      const rect = viewport.getBoundingClientRect();
      zoomBy(
        Math.exp(-e.deltaY * 0.0015),
        e.clientX - rect.left,
        e.clientY - rect.top,
      );
    },
    [zoomBy],
  );

  const onPointerDown = useCallback((e: React.PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const t = transformRef.current;
    drag.current = {
      startX: e.clientX,
      startY: e.clientY,
      originX: t.x,
      originY: t.y,
    };
  }, []);

  const onPointerMove = useCallback((e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    setTransform((t) => ({
      ...t,
      x: d.originX + e.clientX - d.startX,
      y: d.originY + e.clientY - d.startY,
    }));
  }, []);

  const onPointerUp = useCallback(() => {
    drag.current = null;
  }, []);

  return (
    <div
      data-slot="mermaid-zoom-wrap"
      className="aui-mermaid-zoom-wrap group/mermaid relative"
    >
      {children}
      <div
        data-slot="mermaid-inline-actions"
        className="aui-mermaid-inline-actions absolute top-2 right-2 flex items-center gap-1 opacity-0 transition-opacity duration-150 group-hover/mermaid:opacity-100 group-focus-within/mermaid:opacity-100 [@media(hover:none)]:opacity-100"
      >
        {extraActions}
        <button
          ref={triggerRef}
          type="button"
          data-slot="mermaid-zoom-trigger"
          aria-label="Expand diagram"
          onClick={() => setIsOpen(true)}
          className="aui-mermaid-zoom-trigger text-muted-foreground hover:text-foreground hover:border-muted-foreground/60 border-border/70 bg-background/85 cursor-pointer rounded-md border p-1.5 backdrop-blur-xs transition"
        >
          <Icon.Expand className="size-3.5" />
        </button>
      </div>
      {isOpen &&
        createPortal(
          <div
            ref={overlayRef}
            {...dataAttributes}
            style={scopeStyle}
            data-slot="mermaid-zoom-overlay"
            role="dialog"
            aria-modal="true"
            aria-label="Diagram"
            className="aui-mermaid-zoom-overlay fade-in animate-in bg-background fixed inset-0 z-50 duration-200"
          >
            <div
              ref={viewportRef}
              className="aui-mermaid-zoom-viewport h-full w-full cursor-grab touch-none overflow-hidden active:cursor-grabbing"
              onWheel={onWheel}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
            >
              <MermaidSvg
                data-slot="mermaid-zoom-content"
                className="aui-mermaid-zoom-content flex h-full w-full items-center justify-center [&_svg]:max-h-[80vh] [&_svg]:max-w-[90vw]"
                style={{
                  transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale})`,
                  transformOrigin: "0 0",
                }}
                svg={zoomSvg}
              />
            </div>
            <div
              data-slot="mermaid-zoom-toolbar"
              className="aui-mermaid-zoom-toolbar border-border bg-background absolute top-4 right-4 flex items-center gap-1 rounded-lg border p-1"
            >
              <button
                type="button"
                aria-label="Zoom in"
                onClick={() => zoomBy(1.25)}
                className="text-muted-foreground hover:text-foreground cursor-pointer rounded-sm p-1.5"
              >
                <Icon.Add className="size-4" />
              </button>
              <button
                type="button"
                aria-label="Zoom out"
                onClick={() => zoomBy(0.8)}
                className="text-muted-foreground hover:text-foreground cursor-pointer rounded-sm p-1.5"
              >
                <Minus className="size-4" />
              </button>
              <button
                type="button"
                aria-label="Reset zoom"
                onClick={() => setTransform({ x: 0, y: 0, scale: 1 })}
                className="text-muted-foreground hover:text-foreground cursor-pointer rounded-sm p-1.5"
              >
                <Icon.Refresh className="size-4" />
              </button>
              <button
                ref={closeRef}
                type="button"
                aria-label="Close"
                onClick={handleClose}
                className="text-muted-foreground hover:text-foreground cursor-pointer rounded-sm p-1.5"
              >
                <Icon.Close className="size-4" />
              </button>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}

const MermaidDiagramImpl: FC<MermaidDiagramProps> = ({
  code,
  className,
  streaming = false,
}) => {
  // Reserve the same responsive viewport during loading and display. Very
  // tall graphs scroll inside it and remain available at full size in Zoom.
  const diagramHeight = `min(60vh, ${Math.max(10, Math.min(36, 6 + code.trim().split(/\n|;/).length * 2))}rem)`
  const renderer = useRenderer()
  const scopedApp = useScopedAppearance()
  const [sourceOpen, setSourceOpen] = useState(false)
  const themeKey = `${scopedApp.palette}:${scopedApp.preset}:${scopedApp.cdfProfileId}`
  const description = useMemo(() => describeMermaidDiagram(code), [code])
  const result = useMemo(() => {
    if (renderer.error) return { svg: null, error: renderer.error };
    if (streaming || !renderer.render) return null;
    const cacheKey = `${themeKey}\0${code}`;
    return getCachedDiagramRender(
      cacheKey,
      renderer.render,
      code,
      description.title,
      description.summary,
    )
  }, [
    renderer,
    streaming,
    code,
    themeKey,
    description.title,
    description.summary,
  ])

  if (!result) {
    return (
      <div
        data-mermaid-diagram=""
        data-slot="mermaid-skeleton"
        style={{ height: diagramHeight }}
        aria-label="Rendering diagram"
        className={cn(
          'aui-mermaid-skeleton bg-muted flex w-full max-w-(--cdf-diagram-max-width,57.5rem) animate-pulse items-center justify-center gap-3 rounded-b-lg p-4',
          className,
        )}
      >
        <div className="bg-muted-foreground/20 h-8 w-20 rounded-md" />
        <div className="bg-muted-foreground/20 h-px w-10" />
        <div className="bg-muted-foreground/20 h-8 w-20 rounded-md" />
        <div className="bg-muted-foreground/20 h-px w-10" />
        <div className="bg-muted-foreground/20 h-8 w-20 rounded-md" />
      </div>
    );
  }

  if (result.error) {
    return (
      <div
        data-mermaid-diagram=""
        data-slot="mermaid-fallback"
        aria-label={description.summary}
        className={cn(
          "aui-mermaid-fallback bg-muted/75 w-full max-w-(--cdf-diagram-max-width,57.5rem) rounded-b-lg",
          className,
        )}
      >
        <p className="text-foreground border-border border-b px-4 py-2 text-xs">
          {description.summary}
        </p>
        <pre className="overflow-x-auto p-4 text-sm">
          <code>{code.trim()}</code>
        </pre>
        <p className="text-muted-foreground border-border border-t px-4 py-1.5 text-xs">
          diagram could not be rendered
        </p>
      </div>
    );
  }

  return (
    <figure
      data-mermaid-diagram=""
      aria-label={description.summary}
      className="aui-mermaid-figure w-full"
    >
      <MermaidZoom
        svg={result.svg}
        extraActions={
          <button
            type="button"
            data-slot="mermaid-source-toggle"
            aria-label={sourceOpen ? "Hide diagram source" : "View diagram source"}
            aria-expanded={sourceOpen}
            onClick={() => setSourceOpen((cur) => !cur)}
            className="text-muted-foreground hover:text-foreground hover:border-muted-foreground/60 border-border/70 bg-background/85 cursor-pointer rounded-md border p-1.5 backdrop-blur-xs transition"
          >
            <Icon.Code className="size-3.5" />
          </button>
        }
      >
        <MermaidSvg
          data-slot="mermaid-diagram"
          style={{ height: diagramHeight, overflow: 'auto' }}
          role="img"
          aria-label={description.summary}
          className={cn(
            "aui-mermaid-diagram w-full overflow-x-auto rounded-(--appearance-radius-artifact) px-4 py-3.5 [&_svg]:mx-auto [&_svg]:block [&_svg]:h-auto [&_svg:not([data-mermaid-wide])]:max-w-full [&_svg[data-mermaid-wide]]:max-w-none",
            className,
          )}
          svg={result.svg}
        />
      </MermaidZoom>
      {sourceOpen ? (
        <div
          data-slot="mermaid-source"
          className="aui-mermaid-source border-border/60 bg-popover/80 text-muted-foreground mt-2 rounded-(--appearance-radius-field) border px-3.5 py-2.5 text-xs"
        >
          <p className="text-muted-foreground">{description.summary}</p>
          <pre className="text-foreground mt-1.5 overflow-x-auto font-mono text-xs leading-relaxed">
            <code>{code.trim()}</code>
          </pre>
        </div>
      ) : null}
    </figure>
  );
};

const MermaidDiagram = memo(
  MermaidDiagramImpl,
) as unknown as FC<MermaidDiagramProps> & {
  Zoom: typeof MermaidZoom;
};

MermaidDiagram.displayName = "MermaidDiagram";
MermaidDiagram.Zoom = MermaidZoom;

export { MermaidDiagram, MermaidZoom };
