"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";

/**
 * A horizontal `.strip` that keeps its selected item (the child with
 * `data-selected="true"`) centred: the day tiles and the area tabs.
 *
 * Why: the strips render from the left. If the user is on a day several
 * tiles in (e.g. Sat May 23) or on an area tab past the screen edge and taps
 * something, the page re-renders with the selection off-screen to the
 * right, and the user assumes it was reset.
 *
 * Only the strip's own scrollLeft is set. It used to call
 * scrollIntoView({ block: "nearest" }), which also scrolled the WINDOW to
 * bring the strip (below the fold) into view: the homepage jumped ~330px
 * down on load, and again on every render. This runs only when `selectedKey`
 * changes and never moves the page.
 */
export function StripScroll({
  selectedKey,
  className = "strip",
  children,
}: {
  /** Changes whenever the selection (or the set of items) changes. */
  selectedKey: string;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const strip = ref.current;
    if (!strip) return;
    const sel = strip.querySelector<HTMLElement>('[data-selected="true"]');
    if (!sel) return;
    const max = strip.scrollWidth - strip.clientWidth;
    if (max <= 0) return;
    const s = strip.getBoundingClientRect();
    const e = sel.getBoundingClientRect();
    const target =
      strip.scrollLeft + (e.left - s.left) - (strip.clientWidth - e.width) / 2;
    strip.scrollLeft = Math.max(0, Math.min(max, Math.round(target)));
  }, [selectedKey]);

  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}

/** The day-tile strip (kept under its old name for the homepage). */
export function DayPickerScroll({
  selectedKey,
  children,
}: {
  selectedKey: string;
  children: ReactNode;
}) {
  return <StripScroll selectedKey={selectedKey}>{children}</StripScroll>;
}
