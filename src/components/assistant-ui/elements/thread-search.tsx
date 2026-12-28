// SOURCING: assistant-ui thread-search element adapted to Theorem's T3-inspired
// sidebar interior grammar (SPEC-THEOREM-UI-SEMANTIC-DESIGN-1.1 N-02, N-03, N-06):
// - Semantic <search> landmark, scalable Theorem recipes (ui.label / metadata),
//   trimmed query matching, valid aria-activedescendant across result changes,
//   explicit Clear search action returning focus to the input, and adjacent
//   action slot for New thread so search + creation share one compact header row.
// - Flat search results show primary title plus quiet project/preview context line.
"use client";

import { useId, useRef } from "react";
import type { ComponentProps, ReactNode } from "react";
import { Icon } from "@/components/icons";
import { cn } from "@/lib/utils";
import { field, paper } from "./surfaces";

export interface SearchableThread {
  id: string;
  title: string;
  group: string;
  preview: string;
  pinned?: boolean;
}

type ThreadSearchInteractionProps =
  | {
      onActiveChange: (id: string) => void;
      onSelect: (id: string) => void;
    }
  | {
      onActiveChange?: (id: string) => void;
      onSelect?: undefined;
    };

type ThreadSearchProps = Omit<
  ComponentProps<"div">,
  | "children"
  | "threads"
  | "query"
  | "activeId"
  | "onQueryChange"
  | "onActiveChange"
  | "onSelect"
> & {
  threads: readonly SearchableThread[];
  query: string;
  activeId: string;
  onQueryChange?: (query: string) => void;
  placeholder?: string;
  /** Theorem: false hides the list until something is typed. */
  listWhenEmpty?: boolean;
  /** Theorem: drawn after the input, inside the field. */
  trailing?: ReactNode;
  /** Theorem (N-02): compact primary action rendered directly beside the search field. */
  adjacentAction?: ReactNode;
  fieldClassName?: string;
  listClassName?: string;
  /** Theorem: what the rows are, when they are not threads (Spaces lists canvases). */
  noun?: { one: string; many: string };
} & ThreadSearchInteractionProps;

export function matchSearchQuery(
  thread: Pick<SearchableThread, "title" | "group" | "preview">,
  query: string,
): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return `${thread.title} ${thread.group} ${thread.preview}`
    .toLowerCase()
    .includes(needle);
}

const THREADS = { one: "thread", many: "threads" };

export function ThreadSearch({
  threads,
  query,
  activeId,
  onQueryChange,
  onActiveChange,
  onSelect,
  placeholder = "Search threads",
  listWhenEmpty = true,
  trailing,
  adjacentAction,
  fieldClassName,
  listClassName,
  noun = THREADS,
  className,
  ...props
}: ThreadSearchProps) {
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const optionId = (id: string) => `${listId}-${id}`;
  const trimmed = query.trim();
  const listed = listWhenEmpty || trimmed !== "";
  const matches = threads.filter((thread) => matchSearchQuery(thread, query));
  const pinned = matches.filter((thread) => thread.pinned);
  const unpinned = matches.filter((thread) => !thread.pinned);
  const ordered = [...pinned, ...unpinned];

  const resolvedActiveId =
    listed && ordered.some((thread) => thread.id === activeId)
      ? activeId
      : undefined;

  const move = (delta: number) => {
    if (ordered.length === 0 || !onActiveChange) return false;
    const at = ordered.findIndex((thread) => thread.id === activeId);
    const from = at === -1 ? (delta > 0 ? -1 : 0) : at;
    const next = ordered[(from + delta + ordered.length) % ordered.length];
    if (!next) return false;
    onActiveChange(next.id);
    document
      .getElementById(optionId(next.id))
      ?.scrollIntoView({ block: "nearest" });
    return true;
  };

  const clearQuery = () => {
    onQueryChange?.("");
    inputRef.current?.focus();
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)
      return;
    if (event.key === "ArrowDown") {
      if (listed && move(1)) event.preventDefault();
    } else if (event.key === "ArrowUp") {
      if (listed && move(-1)) event.preventDefault();
    } else if (event.key === "Enter") {
      const active = ordered.find((thread) => thread.id === activeId);
      if (listed && active && onSelect) {
        event.preventDefault();
        onSelect(active.id);
      }
    } else if (event.key === "Escape" && query.length > 0) {
      event.preventDefault();
      clearQuery();
    }
  };

  const row = (thread: SearchableThread) => {
    const isSelected = thread.id === resolvedActiveId;
    const supporting = thread.preview.trim()
      ? `${thread.group} · ${thread.preview.trim()}`
      : thread.group;
    const rowClass = cn(
      "flex min-h-(--appearance-navigation-min,2.25rem) w-full flex-col justify-center gap-0.5 rounded-md px-2 py-1.5 text-start outline-none transition-colors",
      isSelected
        ? "bg-selected font-medium text-ink"
        : onSelect
          ? "hover:bg-hover text-ink"
          : "text-ink",
    );
    const content = (
      <>
        <span className="flex min-w-0 items-center gap-1.5">
          {thread.pinned && (
            <Icon.Pin
              aria-hidden
              className="text-ink-muted size-3 shrink-0"
            />
          )}
          <span
            data-appearance-recipe="ui.label"
            className="min-w-0 flex-1 truncate"
          >
            {thread.title}
          </span>
        </span>
        {supporting ? (
          <span
            data-appearance-recipe="metadata"
            className="text-ink-muted truncate"
          >
            {supporting}
          </span>
        ) : null}
      </>
    );

    return onSelect ? (
      <button
        key={thread.id}
        id={optionId(thread.id)}
        type="button"
        role="option"
        tabIndex={-1}
        aria-selected={isSelected}
        onMouseDown={(event) => event.preventDefault()}
        onMouseMove={() => {
          if (thread.id !== activeId) onActiveChange?.(thread.id);
        }}
        onClick={() => {
          onActiveChange?.(thread.id);
          onSelect(thread.id);
        }}
        className={rowClass}
      >
        {content}
      </button>
    ) : (
      <div
        key={thread.id}
        id={optionId(thread.id)}
        role="option"
        aria-selected={isSelected}
        className={rowClass}
      >
        {content}
      </div>
    );
  };

  return (
    <div
      data-slot="thread-search"
      className={cn(
        paper,
        "flex w-full max-w-sm flex-col gap-1.5 rounded-2xl p-3",
        className,
      )}
      {...props}
    >
      <div
        role="search"
        data-slot="thread-search-bar"
        className="flex min-w-0 items-center gap-1.5"
      >
        <div
          className={cn(
            field,
            "flex min-h-8.5 min-w-0 flex-1 items-center gap-1.5 rounded-lg px-2.5 py-1 pointer-coarse:min-h-11",
            fieldClassName,
          )}
        >
          <Icon.SearchMark
            aria-hidden
            className="text-ink-muted size-3.5 shrink-0"
          />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => onQueryChange?.(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder={placeholder}
            aria-label={placeholder}
            data-appearance-recipe="ui.label"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            enterKeyHint="search"
            role="combobox"
            aria-expanded={listed}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={
              resolvedActiveId ? optionId(resolvedActiveId) : undefined
            }
            className="text-ink placeholder:text-ink-muted min-w-0 flex-1 bg-transparent outline-none"
          />
          {query.length > 0 && (
            <button
              type="button"
              data-slot="thread-search-clear"
              aria-label="Clear search"
              onClick={clearQuery}
              className="text-ink-muted hover:bg-selected hover:text-ink focus-visible:outline-focus flex size-5 shrink-0 items-center justify-center rounded-sm outline-none focus-visible:outline-2 pointer-coarse:size-8"
            >
              <Icon.Close aria-hidden className="size-3" />
            </button>
          )}
          {trailing}
        </div>
        {adjacentAction}
      </div>

      <div
        id={listId}
        role="listbox"
        aria-label={noun.many.charAt(0).toUpperCase() + noun.many.slice(1)}
        hidden={!listed}
        className={cn("flex flex-col gap-0.5", listClassName)}
      >
        {ordered.map(row)}
      </div>

      {listed && ordered.length === 0 && (
        <span
          role="status"
          data-appearance-recipe="metadata"
          className="text-ink-muted px-2 py-4 text-center"
        >
          {threads.length === 0
            ? `No ${noun.many} yet`
            : `No ${noun.one} matches “${trimmed}”`}
        </span>
      )}
    </div>
  );
}
