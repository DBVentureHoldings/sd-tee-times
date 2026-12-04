import Link from "next/link";
import { dayKey, formatDayHeader, formatStamp } from "@/lib/format";
import { capRowsForWindow } from "@/lib/row-cap";
import type { DealBaselines } from "@/lib/deals";
import type { TeeTimeRow } from "@/lib/supabase-server";
import {
  DayNote,
  TeeColHead,
  TeeTimeRowItem,
  dayCommonNotes,
  listSpansAreas,
} from "./TeeTimeRowItem";
import { StaleNotice, UpdatedAgo } from "./Freshness";
import { dayAnchorId } from "@/lib/share";

/**
 * Day-grouped tee-time list shared by the course pages and the programmatic
 * SEO pages (/deals, /twilight, /this-weekend, /tee-times/[region]).
 *
 * `maxDays` caps how many day-sections render server-side — these pages must
 * NOT repeat the homepage's 4.9MB-of-HTML mistake. Days beyond the cap are
 * summarized in one line so the content is still represented for crawlers.
 *
 * These pages are cached for hours, and each day's rows are a
 * `data-tee-group` that the page's <Freshness> empties as tee times pass. So:
 *
 *  - `liveForSec` (the page's revalidate window) stretches each day's row cap
 *    until enough rows outlive the window — see lib/row-cap.ts. Without it
 *    "today" showed nothing for most of every window.
 *  - everything left out, and a section that has run dry anyway, links to the
 *    same slice of the live tee sheet (`sheetQuery`), which is never cached.
 *  - the "Updated …" stamp is the last SCRAPE (`updatedAt`), not the render
 *    time: a page regenerated a minute ago over three-day-old data must not
 *    read "updated 1 minute ago".
 */
export function DayGroupedList({
  rows,
  baselines,
  maxDays = 3,
  maxRowsPerDay = 60,
  stretch = 5,
  hideCourseName = false,
  showArea,
  share = false,
  liveForSec,
  updatedAt,
  sheetQuery = "",
}: {
  rows: TeeTimeRow[];
  baselines?: DealBaselines;
  maxDays?: number;
  /** Rows per day before the window stretch described above. */
  maxRowsPerDay?: number;
  /** How far a busy day may stretch past maxRowsPerDay (multiplier). */
  stretch?: number;
  /** Single-course pages: don't repeat the course name on every row. */
  hideCourseName?: boolean;
  /**
   * Area tag on each row. Defaults to whether `rows` (the whole list, every
   * day) spans more than one area, so region pages show none and mixed
   * pages show it on every row of every day.
   */
  showArea?: boolean;
  /** Per-row share buttons (the page must render <ShareRows />). */
  share?: boolean;
  /** How long this render stays cached: the page's `revalidate`. */
  liveForSec: number;
  /** When the data was last scraped (fetchLastScrapeAt). */
  updatedAt: Date | null;
  /**
   * Homepage filter matching this list, without `day` — "view=nc",
   * "time=evening", "course=maderas", or "" for the whole sheet.
   */
  sheetQuery?: string;
}) {
  const byDay = new Map<string, TeeTimeRow[]>();
  for (const r of rows) {
    const k = dayKey(new Date(r.tee_time_at));
    const arr = byDay.get(k);
    if (arr) arr.push(r);
    else byDay.set(k, [r]);
  }
  // Callers may pass rows in any order (e.g. /deals sorts by discount), so
  // the Map's insertion order isn't chronological — sort the day keys or the
  // page renders Sep 9, 10, 15, 11 and the day cap keeps the wrong days.
  const days = Array.from(byDay.keys()).sort();
  const shown = days.slice(0, maxDays);
  const restDays = days.length - shown.length;
  const restCount = days
    .slice(maxDays)
    .reduce((n, d) => n + (byDay.get(d)?.length ?? 0), 0);
  const now = Date.now();
  const areaTags = !hideCourseName && (showArea ?? listSpansAreas(rows));
  const sheetHref = sheetQuery ? `/?${sheetQuery}` : "/";
  // Filter URLs render on demand: never prefetched, and nofollow so crawlers
  // don't walk from 44 cached pages into the one expensive route.
  const linkClass = "paper-link";

  return (
    <section className="sheet tee-sheet">
      <i className="pin" aria-hidden="true" />
      <i className="pin pin-r" aria-hidden="true" />
      <StaleNotice
        lastScrapeIso={updatedAt ? updatedAt.toISOString() : null}
        generatedAt={now}
        stamp={updatedAt ? `${formatStamp(updatedAt)} PT` : null}
      />
      {shown.map((d) => {
        const all = byDay.get(d) ?? [];
        const dayRows = capRowsForWindow(all, {
          min: maxRowsPerDay,
          max: maxRowsPerDay * stretch,
          liveForSec,
          keepLive: Math.ceil(maxRowsPerDay / 3),
          now,
        });
        const clipped = all.length - dayRows.length;
        // A note every row of the day shares is said once, under the date.
        const notes = dayCommonNotes(dayRows);
        const dayHref = `/?day=${d}${sheetQuery ? `&${sheetQuery}` : ""}`;
        return (
          // The id is the share-link anchor ("#d-2026-11-30", lib/share.ts).
          <div key={d} id={dayAnchorId(d)} className="tee-day">
            <div className="day-hd">
              <h2>{formatDayHeader(new Date(dayRows[0].tee_time_at))}</h2>
              <DayNote text={notes.text} />
            </div>
            <TeeColHead middle={hideCourseName ? "Open spots" : "Course"} />
            <ul
              data-tee-group
              className="peer tee-list data-[tee-empty]:hidden"
            >
              {dayRows.map((r) => (
                <TeeTimeRowItem
                  key={`${r.courses?.slug ?? "x"}-${r.tee_time_at}-${r.holes}`}
                  row={r}
                  baselines={baselines}
                  hideCourseName={hideCourseName}
                  showArea={areaTags}
                  share={share}
                  omit={notes.omit}
                />
              ))}
            </ul>
            <p className="paper-note hidden px-1 py-2 peer-data-[tee-empty]:block">
              The times listed here have passed.{" "}
              <Link
                href={dayHref}
                prefetch={false}
                rel="nofollow"
                className={linkClass}
              >
                See what&apos;s open now
              </Link>
            </p>
            {clipped > 0 && (
              <p className="paper-note px-1 pt-3">
                <Link
                  href={dayHref}
                  prefetch={false}
                  rel="nofollow"
                  className={linkClass}
                >
                  + {clipped} more this day on the full tee sheet
                </Link>
              </p>
            )}
          </div>
        );
      })}
      {restDays > 0 && (
        <p className="white-box mx-[3px] mt-4 px-3 py-3 text-[15px] font-medium leading-normal">
          Plus <strong>{restCount} more {restCount === 1 ? "time" : "times"}</strong>{" "}
          {restDays === 1 ? "on one more day" : `across ${restDays} more days`}.
          See{" "}
          <Link
            href={sheetHref}
            prefetch={false}
            rel={sheetQuery ? "nofollow" : undefined}
            className={linkClass}
          >
            the full tee sheet
          </Link>{" "}
          for everything.
        </p>
      )}
      <UpdatedStamp at={updatedAt} />
    </section>
  );
}

/**
 * "Updated …" line: when the data on a cached page was last scraped. This is
 * what the pages' "as of the last refresh" copy refers to, so the empty
 * states render it too. Nothing when the scrape time is unknown.
 */
export function UpdatedStamp({
  at,
  prefix = "Updated",
}: {
  at: Date | null;
  /**
   * "Tee sheet updated" where "Updated" would overclaim: the stamp is the
   * newest scrape of ANY course, so on a course with nothing to show it
   * must not read as if that course had just been read successfully.
   */
  prefix?: string;
}) {
  if (!at) return null;
  return (
    <p className="upd">
      <UpdatedAgo
        iso={at.toISOString()}
        initial={`${prefix} ${formatStamp(at)} PT`}
        prefix={prefix}
      />
    </p>
  );
}
