"use client";

// SOURCING: Adapted from Assistant UI elements/link-preview at pinned upstream
// commit d3378677fdbb88b735a4f837a16ad204d07b6155 (MIT). Reconciled for
// SPEC-THEOREM-UI-SEMANTIC-DESIGN-1.1 (S-01, S-02, M-01, T-01, T-02, T-04):
// - Pure single-surface Card anatomy (16:9 lead image above site, title, and
//   concise description; zero internal dividers or bottom chrome subsection).
// - Concentric inner/outer radii with progressive `corner-shape: squircle` and
//   perceptual OKLab surface tokens in `src/appearance.css`.
// - Trusted `imageOrigins` allowlist via `approvedPreviewMediaSrc` (refuses
//   wildcard `*`, arbitrary publisher URLs, and arbitrary same-origin paths).
// - Reserved 16:9 image slot during pending media with deferred collapse while
//   focused/inspected, and deliberate text-only fallback.
// - Scalable Theorem text recipes (`source.title`, `source.description`, `metadata`).
import { useState } from "react";
import type { ComponentProps } from "react";
import { approvedPreviewMediaSrc } from "@/lib/theorem/source-collection";
import { cn } from "@/lib/utils";
import { hostOf, safeHref } from "../utils/href";
import { field } from "./surfaces";

export type LinkPreviewMediaState =
  | "pending"
  | "ready"
  | "absent"
  | "denied"
  | "failed"
  | "overloaded"
  | "expired";

export interface LinkPreviewProps extends Omit<
  ComponentProps<"article">,
  "children" | "title"
> {
  href?: string | undefined;
  title?: string | undefined;
  description?: string | undefined;
  image?: string | undefined;
  imageAlt?: string | undefined;
  siteName?: string | undefined;
  favicon?: string | undefined;
  /** Explicitly trusted owned delivery origins (wildcard `*` is refused). */
  imageOrigins?: readonly string[] | undefined;
  /** Honest media acquisition state (S-02/M-05). */
  mediaState?: LinkPreviewMediaState | undefined;
  /** Defer collapsing a reserved image slot while the card owns focus or an
   *  open inspector so controls do not shift under the user (S-02/AC-07). */
  deferMediaCollapse?: boolean | undefined;
  layout?: "card" | "compact" | undefined;
}

const LEADING_PICTOGRAM_RE = /^\p{Extended_Pictographic}/u;
const FIRST_ALNUM_RE = /[\p{L}\p{N}]/u;

function deriveSiteInitial(site: string | undefined): {
  initial: string;
  hasLeadingPictogram: boolean;
} {
  if (!site) return { initial: "?", hasLeadingPictogram: false };
  if (LEADING_PICTOGRAM_RE.test(site)) {
    return { initial: "", hasLeadingPictogram: true };
  }
  const alnum = FIRST_ALNUM_RE.exec(site)?.[0];
  const fallback = Array.from(site)[0];
  return {
    initial: (alnum ?? fallback ?? "?").toUpperCase(),
    hasLeadingPictogram: false,
  };
}

export function LinkPreview({
  href,
  title,
  description,
  image,
  imageAlt,
  siteName,
  favicon,
  imageOrigins,
  mediaState,
  deferMediaCollapse = false,
  layout = "card",
  className,
  ...props
}: LinkPreviewProps) {
  const [failedImage, setFailedImage] = useState<string | undefined>();
  const [failedFavicon, setFailedFavicon] = useState<string | undefined>();
  const [loadedImage, setLoadedImage] = useState<string | undefined>();

  const safeUrl = safeHref(href);
  const host = hostOf(href);
  const site = siteName?.trim() || host;
  const label = title?.trim() || host || safeUrl || "Untitled link";
  const summary = description?.trim() || undefined;
  const { initial: siteInitial, hasLeadingPictogram } = deriveSiteInitial(site);

  const trustedImage = approvedPreviewMediaSrc(image, { imageOrigins });
  const trustedFavicon = approvedPreviewMediaSrc(favicon, { imageOrigins });

  const imageFailed =
    trustedImage !== undefined && failedImage === trustedImage;
  const hasImage = trustedImage !== undefined && !imageFailed;
  const hasFavicon =
    trustedFavicon !== undefined && failedFavicon !== trustedFavicon;

  // Reserve the 16:9 image frame while card media is pending (or when a
  // terminal failure occurs while the card is actively focused/inspected).
  const isPendingCardMedia =
    layout === "card" &&
    !hasImage &&
    (mediaState === "pending" ||
      (deferMediaCollapse &&
        (imageFailed ||
          mediaState === "absent" ||
          mediaState === "failed" ||
          mediaState === "denied" ||
          mediaState === "expired")));

  const resolvedMediaState: LinkPreviewMediaState = hasImage
    ? loadedImage === trustedImage
      ? "ready"
      : (mediaState ?? "pending")
    : imageFailed
      ? "failed"
      : (mediaState ?? "absent");

  const showsMediaSlot = hasImage || isPendingCardMedia;

  const imageFrame = hasImage ? (
    <div
      data-slot="link-preview-image"
      data-media-state={resolvedMediaState}
      className={cn(
        "relative shrink-0 overflow-clip bg-foreground/[0.03] dark:bg-foreground/[0.04]",
        layout === "card" ? "aspect-video w-full" : "size-14",
      )}
    >
      <img
        src={trustedImage}
        alt={imageAlt ?? ""}
        loading="lazy"
        decoding="async"
        className="block size-full object-cover"
        onLoad={() => setLoadedImage(trustedImage)}
        onError={() => setFailedImage(trustedImage)}
      />
    </div>
  ) : isPendingCardMedia ? (
    <div
      aria-hidden="true"
      data-slot="link-preview-image-placeholder"
      data-media-state={mediaState === "pending" ? "pending" : "deferred"}
      className="aspect-video w-full shrink-0 bg-foreground/[0.03] dark:bg-foreground/[0.04]"
    />
  ) : null;

  return (
    <article
      data-slot="link-preview"
      data-layout={layout}
      data-media-state={resolvedMediaState}
      data-appearance-radius-role={layout === "card" ? "card" : "response"}
      className={cn(
        "group/preview relative flex w-full min-w-0 outline-none",
        layout === "card" ? "flex-col" : "items-stretch",
        className,
      )}
      {...props}
    >
      {imageFrame}
      <div
        data-slot="link-preview-body"
        className="flex min-w-0 flex-1 flex-col gap-0.5 px-(--appearance-padding-card,0.625rem) py-2"
      >
        <div className="flex min-w-0 items-center gap-1.5">
          {hasFavicon ? (
            <img
              data-slot="link-preview-favicon"
              src={trustedFavicon}
              alt=""
              loading="lazy"
              decoding="async"
              className="block size-3.5 shrink-0 object-cover"
              onError={() => setFailedFavicon(trustedFavicon)}
            />
          ) : !hasLeadingPictogram ? (
            <span
              aria-hidden="true"
              data-slot="link-preview-site-initial"
              className={cn(
                field,
                "text-ink-muted flex size-3.5 shrink-0 items-center justify-center text-[9px] leading-none font-medium",
              )}
            >
              {siteInitial}
            </span>
          ) : null}
          {site ? (
            <span
              data-slot="link-preview-site"
              data-appearance-recipe="source.site"
              className="text-ink-muted truncate"
            >
              {site}
            </span>
          ) : null}
        </div>
        {safeUrl ? (
          <a
            data-slot="link-preview-title"
            data-appearance-recipe="source.title"
            href={safeUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-ink line-clamp-2 wrap-break-word outline-none after:absolute after:inset-0 after:z-10"
          >
            {label}
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        ) : (
          <span
            data-slot="link-preview-title"
            data-appearance-recipe="source.title"
            className="text-ink line-clamp-2 wrap-break-word"
          >
            {label}
          </span>
        )}
        {summary ? (
          <p
            data-slot="link-preview-description"
            data-appearance-recipe="source.description"
            className={cn(
              "text-ink-muted mt-0.5 wrap-break-word",
              showsMediaSlot ? "line-clamp-1" : "line-clamp-3",
            )}
          >
            {summary}
          </p>
        ) : null}
      </div>
    </article>
  );
}
