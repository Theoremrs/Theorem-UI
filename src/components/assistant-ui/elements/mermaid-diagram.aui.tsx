"use client";

import { memo } from "react";
import type { FC } from "react";
import { useAuiState } from "@assistant-ui/react";
import type { SyntaxHighlighterProps } from "@assistant-ui/react-markdown";
import {
  MermaidDiagram as MermaidDiagramBase,
  MermaidZoom,
  isIncompleteDiagramCode,
  isMermaidFenceClosed,
} from "./mermaid-diagram";

export type MermaidDiagramProps = SyntaxHighlighterProps & {
  className?: string;
};

const startLineOf = (node: SyntaxHighlighterProps["node"]): number | undefined => {
  const line = (
    node as { position?: { start?: { line?: unknown } } } | undefined
  )?.position?.start?.line;
  return typeof line === "number" ? line : undefined;
};

/**
 * Computes whether a Mermaid block should still show its streaming skeleton.
 * Returns `false` as soon as the block's own closing fence has arrived AND the
 * diagram source is structurally complete, even while the rest of the assistant
 * message is still streaming.
 */
export function shouldDeferMermaidRender(options: {
  partRunning: boolean;
  messageRunning: boolean;
  fullText: string;
  code: string;
  startLine?: number;
}): boolean {
  const { partRunning, messageRunning, fullText, code, startLine } = options;
  if (!partRunning && !messageRunning) return false;
  if (
    isMermaidFenceClosed(fullText, code, startLine) &&
    !isIncompleteDiagramCode(code)
  ) {
    return false;
  }
  return true;
}

/**
 * Use it by passing to `componentsByLanguage` for mermaid in `markdown-text.tsx`.
 *
 * A closed and structurally valid Mermaid fence settles and renders BEFORE the
 * surrounding assistant response finishes streaming, and ignores subsequent
 * streaming tokens so neither the SVG nor scroll anchor jumps.
 */
const MermaidDiagramImpl: FC<MermaidDiagramProps> = ({
  code,
  className,
  node,
  components: _components,
  language: _language,
}) => {
  const startLine = startLineOf(node);
  const isStreaming = useAuiState((s) => {
    const partRunning = s.optional.part?.status.type === "running";
    const message = s.optional.message;
    const messageRunning = message?.status?.type === "running";
    if (!partRunning && !messageRunning) return false;
    const parts = message?.parts ?? [];
    const fullText = parts
      .flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join("\n\n");
    return shouldDeferMermaidRender({
      partRunning,
      messageRunning,
      fullText,
      code,
      startLine,
    });
  });

  return (
    <MermaidDiagramBase
      code={code}
      {...(className !== undefined ? { className } : {})}
      streaming={isStreaming}
    />
  );
};

export const sameMermaidProps = (
  prev: MermaidDiagramProps,
  next: MermaidDiagramProps,
) =>
  prev.code === next.code &&
  prev.className === next.className &&
  prev.language === next.language &&
  startLineOf(prev.node) === startLineOf(next.node);

const MermaidDiagram = memo(
  MermaidDiagramImpl,
  sameMermaidProps,
) as unknown as FC<MermaidDiagramProps> & {
  Zoom: typeof MermaidZoom;
};

MermaidDiagram.displayName = "MermaidDiagram";
MermaidDiagram.Zoom = MermaidZoom;

export { MermaidDiagram, MermaidZoom };
