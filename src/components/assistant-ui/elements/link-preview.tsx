"use client";

// SOURCING: Adapted from Assistant UI elements/link-preview at pinned upstream
// commit d3378677fdbb88b735a4f837a16ad204d07b6155 (MIT). Reconciled for
// SPEC-THEOREM-UI-SEMANTIC-DESIGN-1.1 (S-01, S-02, S-05, M-01, T-01, T-02):
// - Default full Card anatomy with 16:9 lead image above text.
// - Trusted `imageOrigins` allowlist via `approvedPreviewMediaSrc` (refuses
//   wildcard `*`, arbitrary publisher URLs, and arbitrary same-origin paths).
// - Reserved 16:9 image slot during pending media with deferred collapse while
//   focused/inspected, and deliberate text-only/initial fallback.
// - Scalable Theorem text recipes (`source.title`, `source.description`, `metadata`).
// - Sibling `footer` slot rendered outside the primary link's `after:inset-0`
//   hit area so Evidence controls are never nested in or swallowed by `<a>`.
import { useState } from "react";
import type { ComponentProps, ReactNode } from "react";
import { approvedPreviewMediaSrc } from "@/lib/theorem/source-collection";
import { cn } from "@/lib/utils";
import { hostOf, safeHref } from "../utils/href";
import { field, paper } from "./surfaces";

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
  /** Sibling action bar rendered outside the primary link hit area (S-05). */
  footer?: ReactNode;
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
  footer,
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
  const siteInitial = site ? (Array.from(site)[0]?.toUpperCase() ?? "?") : "?";

  const trustedImage = approvedPreviewMediaSrc(image, { imageOrigins });
  const trustedFavicon = approvedPreviewMediaSrc(favicon, { imageOrigins });

  const imageFailed = trustedImage !== undefined && failedImage === trustedImage;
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

  const imageFrame = hasImage ? (
    <div
      data-slot="link-preview-image"
      data-media-state={resolvedMediaState}
      className={cn(
        field,
        "relative shrink-0 overflow-hidden",
        layout === "card" ? "aspect-video w-full" : "size-16",
      )}
    >
      <img
        src={trustedImage}
        alt={imageAlt ?? ""}
        loading="lazy"
        decoding="async"
        className="size-full object-cover"
        onLoad={() => setLoadedImage(trustedImage)}
        onError={() => setFailedImage(trustedImage)}
      />
    </div>
  ) : isPendingCardMedia ? (
    <div
      aria-hidden
      data-slot="link-preview-image-placeholder"
      data-media-state={mediaState === "pending" ? "pending" : "deferred"}
      className={cn(field, "aspect-video w-full shrink-0")}
    />
  ) : null;

  return (
    <article
      data-slot="link-preview"
      data-layout={layout}
      data-media-state={resolvedMediaState}
      className={cn(
        paper,
        // Restrained card surface on Theorem response-frame tokens. Full-card
        // width is controlled by the pane-aware collection grid (S-03).
        "group/preview focus-within:ring-focus/40 flex w-full min-w-0 overflow-hidden rounded-(--appearance-radius-response) border-separator transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] outline-none focus-within:ring-1 hover:-translate-y-px motion-reduce:transition-none",
        layout === "card" ? "flex-col" : "items-stretch",
        className,
      )}
      {...props}
    >
      <div
        data-slot="link-preview-body"
        className={cn(
          "relative flex min-w-0 flex-1",
          layout === "card" ? "flex-col" : "items-stretch",
        )}
      >
        {imageFrame}
        <div className="flex min-w-0 flex-1 flex-col gap-1.5 p-3">
          <div className="flex min-w-0 items-center gap-1.5">
            {hasFavicon ? (
              <img
                data-slot="link-preview-favicon"
                src={trustedFavicon}
                alt=""
                loading="lazy"
                decoding="async"
                className="size-4 shrink-0 rounded-sm object-cover"
                onError={() => setFailedFavicon(trustedFavicon)}
              />
            ) : (
              <span
                aria-hidden
                data-slot="link-preview-site-initial"
                className={cn(
                  field,
                  "text-muted-foreground flex size-4 shrink-0 items-center justify-center rounded-sm text-[9px] font-medium",
                )}
              >
                {siteInitial}
              </span>
            )}
            {site ? (
              <span
                data-slot="link-preview-site"
                data-appearance-recipe="metadata"
                className="text-muted-foreground truncate"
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
              className="text-foreground/95 line-clamp-2 wrap-break-word outline-none after:absolute after:inset-0 after:z-10 focus-visible:line-clamp-none focus-visible:underline"
            >
              {label}
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          ) : (
            <span
              data-slot="link-preview-title"
              data-appearance-recipe="source.title"
              className="text-foreground/95 line-clamp-2 wrap-break-word"
            >
              {label}
            </span>
          )}
          {summary ? (
            <p
              data-slot="link-preview-description"
              data-appearance-recipe="source.description"
              className="text-muted-foreground line-clamp-2 wrap-break-word"
            >
              {summary}
            </p>
          ) : null}
        </div>
      </div>
      {footer ? (
        <div
          data-slot="link-preview-footer"
          className="relative z-20 flex flex-wrap items-center justify-between gap-2 border-t border-separator/70 px-3 py-1.5"
        >
          {footer}
        </div>
      ) : null}
    </article>
  );
}
