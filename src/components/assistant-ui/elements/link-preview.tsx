"use client";

import { useState } from "react";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";
import { hostOf, safeHref } from "../utils/href";
import { field, mono, paper } from "./surfaces";

export interface LinkPreviewProps extends Omit<
  ComponentProps<"article">,
  "children" | "title"
> {
  href: string;
  title?: string | undefined;
  description?: string | undefined;
  image?: string | undefined;
  imageAlt?: string | undefined;
  siteName?: string | undefined;
  favicon?: string | undefined;
  layout?: "card" | "compact" | undefined;
}

export function LinkPreview({
  href,
  title,
  description,
  image,
  imageAlt,
  siteName,
  favicon,
  layout = "card",
  className,
  ...props
}: LinkPreviewProps) {
  const [failedImage, setFailedImage] = useState<string | undefined>();
  const [failedFavicon, setFailedFavicon] = useState<string | undefined>();
  const safeUrl = safeHref(href);
  const host = hostOf(href);
  const site = siteName?.trim() || host;
  const label = title?.trim() || host || safeUrl || "Untitled link";
  const summary = description?.trim() || undefined;
  const siteInitial = site ? (Array.from(site)[0]?.toUpperCase() ?? "?") : "?";
  const hasImage = image !== undefined && image !== "" && failedImage !== image;
  const hasFavicon =
    favicon !== undefined && favicon !== "" && failedFavicon !== favicon;

  const imageFrame = hasImage ? (
    <div
      data-slot="link-preview-image"
      className={cn(
        field,
        "relative shrink-0 overflow-hidden",
        layout === "card" ? "aspect-video w-full" : "size-16",
      )}
    >
      <img
        src={image}
        alt={imageAlt ?? ""}
        className="size-full object-cover"
        onError={() => setFailedImage(image)}
      />
    </div>
  ) : null;

  return (
    <article
      data-slot="link-preview"
      data-layout={layout}
      className={cn(
        paper,
        // The response-frame recipe (appearance.css): the compact frame's
        // radius and hairline on the raised surface, the reading layer flat.
        "focus-within:ring-focus/40 relative flex w-full max-w-sm overflow-hidden rounded-(--appearance-radius-response) border-separator transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] outline-none focus-within:ring-1 hover:-translate-y-px motion-reduce:transition-none",
        layout === "card" ? "flex-col" : "items-stretch",
        className,
      )}
      {...props}
    >
      {imageFrame}
      <div className="flex min-w-0 flex-1 flex-col gap-1 p-3">
        <div className="flex min-w-0 items-center gap-1.5">
          {hasFavicon ? (
            <img
              data-slot="link-preview-favicon"
              src={favicon}
              alt=""
              className="size-4 shrink-0 rounded-sm object-cover"
              onError={() => setFailedFavicon(favicon)}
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
            <span className={cn(mono, "text-muted-foreground truncate")}>
              {site}
            </span>
          ) : null}
        </div>
        {safeUrl ? (
          <a
            href={safeUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-foreground/90 line-clamp-2 text-[13.5px] leading-5 font-medium after:absolute after:inset-0 after:z-10"
          >
            {label}
            <span className="sr-only">(opens in a new tab)</span>
          </a>
        ) : (
          <span className="text-foreground/90 line-clamp-2 text-[13.5px] leading-5 font-medium">
            {label}
          </span>
        )}
        {summary ? (
          <span className="text-muted-foreground line-clamp-2 text-xs leading-relaxed">
            {summary}
          </span>
        ) : null}
      </div>
    </article>
  );
}
