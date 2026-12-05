import { Fragment, type ReactNode } from "react";
import Link from "next/link";
import {
  fetchLastScrapeAt,
  fetchUpcomingTeeTimes,
  WINDOW_DAYS,
  type TeeTimeRow,
} from "@/lib/supabase-server";
import {
  cleanCourseName,
  dayKey,
  dayKeyChargesBookingFee,
  formatDayChip,
  formatStamp,
  teeTimeBucket,
  isPrimeTeeTime,
  type TimeBucket,
} from "@/lib/format";
import { CoursePicker, type CourseGroup } from "./CoursePicker";
import { DayPickerScroll, StripScroll } from "./DayPickerScroll";
import { TodaysDrops, DropCard, type Drop } from "./TodaysDrops";
import { AlertCaptureForm } from "./AlertCaptureForm";
import { SecondaryFilters } from "./SecondaryFilters";
import {
  DayNote,
  TeeColHead,
  TeeTimeRowItem,
  dayCommonNotes,
  listSpansAreas,
} from "./TeeTimeRowItem";
import { DayLabel, Freshness, UpdatedAgo, StaleNotice } from "./Freshness";
import { fetchSDForecast, type DayWeather } from "@/lib/weather";
import { buildDealBaselines, getDealInfo } from "@/lib/deals";
import { capRowsForWindow } from "@/lib/row-cap";
import { HomeCourseDirectory, HomeFaq, HomeIntro, HomeStrip } from "./HomeExtras";
import { FeedbackLink } from "./SiteFooter";
// Region / short / hidden membership is derived from scrapers/courses.json
// (the single source of truth — see lib/courses.ts). Adding a course is a
// one-file edit there; these Sets update automatically.
import {
  MUNI_SLUGS,
  NC_SLUGS,
  EC_SLUGS,
  SC_SLUGS,
  TV_SLUGS,
  SHORT_SLUGS,
  SUPPRESSED_SLUGS,
  getCourse,
} from "@/lib/courses";

// Prime deliberately EXCLUDES short / par-3 / executive courses (the Short
// Courses set). People hunting rare weekend tee times want a real round, not a
// par-3 — including them just clutters the hero. A "prime row" is a prime tee
// time at a non-short course.
function isPrimeRow(r: TeeTimeRow): boolean {
  const slug = r.courses?.slug;
  if (!slug || SHORT_SLUGS.has(slug)) return false;
  // Resident-only times are not prime: the Prime view shows share cards with
  // a price and no room for the card label, and its badge counts times
  // anyone can book. They stay in the main list, labelled.
  if (r.resident_only) return false;
  return isPrimeTeeTime(new Date(r.tee_time_at), r.players_avail);
}

type View = "all" | "muni" | "nc" | "ec" | "sc" | "tv" | "short" | "prime";

// The marquee names golfers actually search for, rendered as a linked strip
// under the list on filtered views. Always all of them: a course with no open
// times right now is exactly the page that needs the link (the bare homepage
// shows the full course directory instead).
const POPULAR_SLUGS: Array<{ slug: string; label: string }> = [
  { slug: "torrey-pines-south", label: "Torrey Pines South" },
  { slug: "torrey-pines-north", label: "Torrey Pines North" },
  { slug: "balboa-park", label: "Balboa Park" },
  { slug: "coronado-muni", label: "Coronado" },
  { slug: "maderas", label: "Maderas" },
  { slug: "aviara", label: "Aviara" },
  { slug: "mission-bay", label: "Mission Bay" },
  { slug: "encinitas-ranch", label: "Encinitas Ranch" },
];

// Time-of-day filter — "all" means no filter; the others map to TimeBucket.
type TimeFilter = "all" | TimeBucket;

/** Raw query values as Next hands them over; a repeated key is an array. */
export type HomeSearchParams = Partial<
  Record<"day" | "view" | "course" | "time", string | string[]>
>;

export interface HomeFilters {
  day?: string;
  view: View;
  course?: string;
  time: TimeFilter;
}

const DEFAULT_FILTERS: HomeFilters = { view: "all", time: "all" };

/**
 * Pages older than this re-pull themselves (see Freshness). Keep it a little
 * above the static homepage's `revalidate` (app/page.tsx, 30 min): at or
 * below it, every view of a normally-cached page would fire two pointless
 * refreshes.
 */
const STALE_AFTER_SEC = 40 * 60;

/**
 * Filter URLs render on demand, so their links are nofollow: together with
 * robots.txt it keeps crawlers from walking the day x view x course grid.
 * The bare "/" (the static homepage) stays a normal followed link.
 */
const relFor = (href: string) => (href.includes("?") ? "nofollow" : undefined);

export function parseHomeFilters(raw: HomeSearchParams): HomeFilters {
  const first = (v?: string | string[]) => (Array.isArray(v) ? v[0] : v);
  const sp = {
    day: first(raw.day),
    view: first(raw.view),
    course: first(raw.course)?.trim(),
    time: first(raw.time),
  };
  const view: View =
    sp.view === "muni"
      ? "muni"
      : sp.view === "nc"
        ? "nc"
        : sp.view === "ec"
          ? "ec"
          : sp.view === "sc"
            ? "sc"
            : sp.view === "tv"
              ? "tv"
              : sp.view === "short" || sp.view === "par3"
              ? "short" // accept legacy ?view=par3 URLs from before the rename
              : sp.view === "prime"
                ? "prime"
                : "all";
  const time: TimeFilter =
    sp.time === "morning"
      ? "morning"
      : sp.time === "midday"
        ? "midday"
        : sp.time === "evening"
          ? "evening"
          : "all";
  // A day outside the sheet can never match a row: one that has gone by, or
  // one past the WINDOW_DAYS horizon the query stops at. Dropping it here
  // (rather than letting it fall through to the first day) keeps dead days
  // out of the tab hrefs and lets /browse bounce the link to "/" before it
  // touches the database. Without the upper bound every future date
  // ("?day=2099-01-01") was its own full-size, uncacheable render.
  const now = new Date();
  const lastDay = dayKey(
    new Date(now.getTime() + WINDOW_DAYS * 24 * 60 * 60 * 1000),
  );
  const day =
    sp.day &&
    /^\d{4}-\d{2}-\d{2}$/.test(sp.day) &&
    sp.day >= dayKey(now) &&
    sp.day <= lastDay
      ? sp.day
      : undefined;
  // Same idea for the course: only slugs with a public course behind them
  // (scrapers/courses.json, the file the scrapers and the picker both come
  // from). Anything else used to pull the whole sheet to say "No bogus open".
  const course = sp.course && getCourse(sp.course) ? sp.course : undefined;
  return { day, view, course, time };
}

/** True when nothing is filtered, i.e. the view is exactly the bare homepage. */
export function isDefaultFilters(f: HomeFilters): boolean {
  return !f.day && f.view === "all" && !f.course && f.time === "all";
}

// The homepage's single <h1> (visually hidden; the tee sheet leads).
const HOME_H1 = "San Diego Tee Times: Every Open Golf Tee Time in One Place";

/**
 * The tee sheet itself, shared by two routes:
 *
 *   app/page.tsx         "/"        static + ISR, default view, row-capped
 *   app/browse/page.tsx  "/browse"  dynamic, any filter combination
 *
 * Reading `searchParams` forces a route dynamic, so the bare homepage must
 * never see them. next.config.ts rewrites "/?day|view|course|time=…" onto
 * /browse, which keeps every filter URL exactly as visitors, bookmarks and
 * share links already have it.
 */
export async function HomeView({
  filters = DEFAULT_FILTERS,
  rowCap,
  onLoadError = "render",
  home = false,
}: {
  filters?: HomeFilters;
  /**
   * True only for the bare "/" (app/page.tsx). Adds the static homepage text:
   * a one-paragraph intro above the sheet, the course directory and the FAQ
   * below it. /browse never passes it, so filtered views stay as light as
   * they were. (Not the same as `isDefaultView`, which is also true for a
   * day- or time-filtered /browse.)
   */
  home?: boolean;
  /**
   * Max tee-time rows rendered for the selected day; the rest sit behind a
   * "show all" link to the same day on the dynamic route. Bounds the HTML
   * (and regeneration CPU) of the static homepage.
   */
  rowCap?: number;
  /**
   * "throw" on the static route: a failed ISR regeneration then keeps the
   * last good page instead of caching the error box for a whole window.
   */
  onLoadError?: "render" | "throw";
}) {
  const requestedDay = filters.day;
  const view = filters.view;
  const course = filters.course;
  const timeFilter = filters.time;
  const generatedAt = Date.now();

  let rows: TeeTimeRow[] = [];
  let lastScrape: Date | null = null;
  let weather = new Map<string, DayWeather>();
  let loadError: string | null = null;

  try {
    // Fetch tee times, last-scrape timestamp, and weather forecast in parallel.
    // Weather is cached 30 min and Supabase is the long pole, so this adds
    // ~no measurable latency on warm requests and ~200ms on cold.
    [rows, lastScrape, weather] = await Promise.all([
      fetchUpcomingTeeTimes(),
      fetchLastScrapeAt(),
      fetchSDForecast(),
    ]);
  } catch (err) {
    if (onLoadError === "throw") throw err;
    loadError = err instanceof Error ? err.message : "Failed to load tee times";
  }

  // Drop suppressed courses (scraper currently blocked — see SUPPRESSED_SLUGS)
  // so their stale rows never surface anywhere in the UI.
  rows = rows.filter(
    (r) => !(r.courses?.slug && SUPPRESSED_SLUGS.has(r.courses.slug)),
  );

  if (loadError) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
        <p className="font-medium">Couldn&apos;t load tee times.</p>
        <p className="mt-1 text-red-700">{loadError}</p>
      </div>
    );
  }

  if (rows.length === 0) {
    const emptyBox = (
      <div className="sheet p-8 text-center text-sm text-soft">
        <div className="mb-2 text-2xl">🏌️</div>
        <p className="font-display text-2xl uppercase tracking-wider text-black">
          The Tee Sheet Is Empty
        </p>
        <p className="mt-1 text-sm text-soft">
          Nothing open at our last check. Check back shortly.
        </p>
      </div>
    );
    if (!home) return emptyBox;
    // A data outage must not leave the homepage with no heading, no text and
    // no links to the course pages.
    return (
      <div className="space-y-6">
        <h1 className="sr-only">{HOME_H1}</h1>
        <HomeIntro />
        {emptyBox}
        <HomeCourseDirectory />
        <HomeFaq />
      </div>
    );
  }

  // Apply the view (tab) filter, then the course (dropdown) filter, before
  // computing day chips so counts + chips reflect what the user is browsing.
  // Most tabs filter by a course-slug set; "prime" filters by a predicate
  // (weekend mornings) but otherwise flows through the SAME pipeline so the
  // day picker / course picker / time pills all keep working uniformly.
  const filterSlugs =
    view === "muni"
      ? MUNI_SLUGS
      : view === "nc"
        ? NC_SLUGS
        : view === "ec"
          ? EC_SLUGS
          : view === "sc"
            ? SC_SLUGS
            : view === "tv"
              ? TV_SLUGS
              : view === "short"
                ? SHORT_SLUGS
                : null;
  const viewFilteredRows =
    view === "prime"
      ? rows.filter(isPrimeRow)
      : filterSlugs
        ? rows.filter((r) => r.courses?.slug && filterSlugs.has(r.courses.slug))
        : rows;
  const visibleRows = course
    ? viewFilteredRows.filter((r) => r.courses?.slug === course)
    : viewFilteredRows;

  // Build the course catalog for the picker, grouped by the same regions
  // used by the tabs. Only include courses that have at least one upcoming
  // tee time so we don't offer dead-end filters.
  const courseStats = new Map<string, { name: string; count: number }>();
  for (const r of rows) {
    const slug = r.courses?.slug;
    const rawName = r.courses?.name;
    if (!slug || !rawName) continue;
    // DB names still carry an em-dash ("Admiral Baker — North").
    const name = cleanCourseName(rawName);
    const cur = courseStats.get(slug);
    if (cur) cur.count++;
    else courseStats.set(slug, { name, count: 1 });
  }
  const entriesFor = (slugs: Set<string>): CourseGroup["courses"] =>
    Array.from(slugs)
      .filter((s) => courseStats.has(s))
      .map((s) => ({ slug: s, name: courseStats.get(s)!.name, count: courseStats.get(s)!.count }))
      .sort((a, b) => a.name.localeCompare(b.name));
  const otherEntries: CourseGroup["courses"] = Array.from(courseStats.entries())
    .filter(
      ([s]) =>
        !MUNI_SLUGS.has(s) &&
        !NC_SLUGS.has(s) &&
        !EC_SLUGS.has(s) &&
        !SC_SLUGS.has(s) &&
        !TV_SLUGS.has(s) &&
        !SHORT_SLUGS.has(s),
    )
    .map(([slug, { name, count }]) => ({ slug, name, count }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const courseGroups: CourseGroup[] = [
    { label: "SD Munis", courses: entriesFor(MUNI_SLUGS) },
    { label: "North County", courses: entriesFor(NC_SLUGS) },
    { label: "East County", courses: entriesFor(EC_SLUGS) },
    { label: "South County", courses: entriesFor(SC_SLUGS) },
    { label: "Temecula Valley", courses: entriesFor(TV_SLUGS) },
    { label: "Short Courses", courses: entriesFor(SHORT_SLUGS) },
    { label: "Other", courses: otherEntries },
  ].filter((g) => g.courses.length > 0);

  const byDay = new Map<string, TeeTimeRow[]>();
  for (const r of visibleRows) {
    const k = dayKey(new Date(r.tee_time_at));
    const arr = byDay.get(k);
    if (arr) arr.push(r);
    else byDay.set(k, [r]);
  }
  const days = Array.from(byDay.keys());
  const muniTotal = rows.filter(
    (r) => r.courses?.slug && MUNI_SLUGS.has(r.courses.slug),
  ).length;
  const ncTotal = rows.filter(
    (r) => r.courses?.slug && NC_SLUGS.has(r.courses.slug),
  ).length;
  const ecTotal = rows.filter(
    (r) => r.courses?.slug && EC_SLUGS.has(r.courses.slug),
  ).length;
  const scTotal = rows.filter(
    (r) => r.courses?.slug && SC_SLUGS.has(r.courses.slug),
  ).length;
  const tvTotal = rows.filter(
    (r) => r.courses?.slug && TV_SLUGS.has(r.courses.slug),
  ).length;
  const shortTotal = rows.filter(
    (r) => r.courses?.slug && SHORT_SLUGS.has(r.courses.slug),
  ).length;

  // Prime: the rare weekend-morning slots, across ALL courses. Computed from
  // the full row set (independent of the region/course/day filters) since
  // Prime is its own county-wide mode.
  // Count of prime (weekend-morning) slots across all courses — drives the
  // 🔥 Prime tab badge. Prime itself is applied as a view filter above.
  const primeTotal = rows.filter(isPrimeRow).length;

  // Deal baselines: per (course, time-of-day) median price, built from the
  // full row set. TeeTimeRow uses this to flag slots priced well below the
  // course's usual rate for that time of day.
  const dealBaselines = buildDealBaselines(rows);

  // 🔥 Today's Drops — the hero. The rarest, most-shareable finds: prime
  // weekend-morning foursomes OR strong deals (>=30% off). Short / par-3
  // courses are excluded entirely (same rationale as Prime). Deduped to ONE
  // per course (the soonest) so the strip shows a spread of courses, not six
  // of the same. Soonest first, top 6.
  const allDrops: Drop[] = rows
    .map((r): Drop | null => {
      // No short / par-3 courses in the drops hero.
      if (r.courses?.slug && SHORT_SLUGS.has(r.courses.slug)) return null;
      // No resident-only times either: the hero cards are the ones people
      // share, and most readers could not book them. They stay in the list,
      // labelled.
      if (r.resident_only) return null;
      if (isPrimeRow(r) && r.players_avail >= 4) {
        return { row: r, kind: "prime" };
      }
      const deal = getDealInfo(r, dealBaselines);
      if (deal.isDeal && (deal.percentOff ?? 0) >= 30) {
        return {
          row: r,
          kind: "deal",
          percentOff: deal.percentOff,
          usualCents: deal.usualCents,
        };
      }
      return null;
    })
    .filter((d): d is Drop => d !== null)
    // Lead with the rare prime gems (weekend-morning foursomes); deals only
    // fill in after, so the hero stays focused on the hard-to-get times
    // rather than early-bird discounts. Within each kind, soonest first.
    .sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === "prime" ? -1 : 1;
      return (
        new Date(a.row.tee_time_at).getTime() -
        new Date(b.row.tee_time_at).getTime()
      );
    });
  const seenDropCourses = new Set<string>();
  const drops: Drop[] = [];
  for (const d of allDrops) {
    const slug = d.row.courses?.slug ?? "";
    if (seenDropCourses.has(slug)) continue;
    seenDropCourses.add(slug);
    drops.push(d);
    if (drops.length >= 6) break;
  }

  const selectedDay =
    requestedDay && byDay.has(requestedDay) ? requestedDay : days[0];
  // Day carried in filter hrefs. An explicit ?day= always sticks. An implicit
  // day is only spelled out when it is NOT the sheet's first day (rows arrive
  // sorted, so that is rows[0]): every view falls back to its own first day,
  // which IS the sheet's first day whenever the view has rows on it, so
  // "day=<first day>" never changes what the target shows. Leaving it off
  // makes "All courses" / "All day" on the default view the bare "/", which
  // is served statically instead of invoking the dynamic route.
  const firstDay = dayKey(new Date(rows[0].tee_time_at));
  const hrefDay =
    requestedDay || selectedDay !== firstDay ? selectedDay : undefined;
  // All rows for the selected day (before the time-of-day filter). The day
  // header + the time pills' counts are computed from this, so they stay
  // stable as the user toggles the pills.
  const allDayRows = selectedDay ? (byDay.get(selectedDay) ?? []) : [];
  const selectedDate =
    allDayRows.length > 0 ? new Date(allDayRows[0].tee_time_at) : null;

  // Per-bucket counts for the time pills (computed from the un-time-filtered
  // day so each pill shows how much that slice holds).
  const timeCounts = { all: allDayRows.length, morning: 0, midday: 0, evening: 0 };
  for (const r of allDayRows) {
    timeCounts[teeTimeBucket(new Date(r.tee_time_at))]++;
  }

  // The actual displayed list — narrowed by the time-of-day pill.
  const dayRows =
    timeFilter === "all"
      ? allDayRows
      : allDayRows.filter(
          (r) => teeTimeBucket(new Date(r.tee_time_at)) === timeFilter,
        );
  const viableToday = dayRows.filter((r) => r.players_avail >= 2).length;
  // Row cap (static homepage only). Counts above stay whole-day; the clipped
  // remainder is announced under the list with a link to the full day. The
  // cap stretches on a busy morning so the cached page still has half a
  // list left when it is about to be replaced (see lib/row-cap.ts).
  const shownRows = rowCap
    ? capRowsForWindow(dayRows, {
        min: rowCap,
        max: rowCap * 2,
        liveForSec: STALE_AFTER_SEC,
        keepLive: Math.ceil(rowCap / 2),
        now: generatedAt,
      })
    : dayRows;
  const clippedCount = dayRows.length - shownRows.length;
  // A note every listed row shares is said once above the list.
  const listNotes = dayCommonNotes(shownRows);
  // Area tag: decided over everything this view + course filter holds (all
  // days), so a single-area tab or a course filter shows none and the "all"
  // view shows it on every row even on a day that happens to be one area.
  const showAreaTags = listSpansAreas(visibleRows);

  // Query string we want to keep alive across navigations (day + view + time).
  // When a course chip is tapped it gets appended as `&course=…`; when a tab
  // is tapped, the page navigates away from the course filter entirely.
  const preserveParts: string[] = [];
  if (hrefDay) preserveParts.push(`day=${hrefDay}`);
  if (view !== "all") preserveParts.push(`view=${view}`);
  if (timeFilter !== "all") preserveParts.push(`time=${timeFilter}`);
  const preserveQuery =
    preserveParts.length > 0 ? `&${preserveParts.join("&")}` : "";

  // The course picker's hrefs deliberately DROP `view`: it offers every course
  // (with all-courses counts), so keeping a region tab active could land on
  // `/?view=muni&course=aviara` — a false "no tee times" dead end because the
  // region filter runs before the course filter. Picking a course switches to
  // the all-courses view scoped to that course; day + time still carry over.
  const coursePickerParts = preserveParts.filter((p) => !p.startsWith("view="));
  const coursePickerQuery =
    coursePickerParts.length > 0 ? `&${coursePickerParts.join("&")}` : "";

  const selectedCourseName = course
    ? (courseStats.get(course)?.name ?? course)
    : null;

  if (days.length === 0 || !selectedDate) {
    const label = selectedCourseName
      ? selectedCourseName
      : view === "muni"
        ? "munis"
        : view === "nc"
          ? "North County"
          : view === "ec"
            ? "East County"
            : view === "sc"
              ? "South County"
              : view === "tv"
                ? "the Temecula Valley"
                : view === "short"
                  ? "short courses"
                : view === "prime"
                  ? "prime weekend-morning times"
                  : "tee times";
    return (
      <div className="space-y-5" data-wide>
        <ViewTabs
          view={view}
          selectedDay={requestedDay}
          timeFilter={timeFilter}
          totalAll={rows.length}
          totalMuni={muniTotal}
          totalNc={ncTotal}
          totalEast={ecTotal}
          totalSc={scTotal}
          totalTv={tvTotal}
          totalShort={shortTotal}
          totalPrime={primeTotal}
          dimmed={Boolean(course)}
        />
        <CoursePicker
          groups={courseGroups}
          selected={course}
          preserveQuery={coursePickerQuery}
        />
        <div className="sheet p-8 text-center text-sm text-soft">
          <p className="font-display text-2xl uppercase tracking-wider text-black">
            No {label} open
          </p>
          <p className="mt-1 text-sm text-soft">
            {course
              ? "No upcoming tee times for this course."
              : "Nothing matches in this filter right now."}{" "}
            {course ? (
              <Link
                href={`/?${preserveQuery.replace(/^&/, "")}`.replace(/^\/\?$/, "/")}
                prefetch={false}
                rel={preserveQuery ? "nofollow" : undefined}
                className="font-bold underline"
              >
                Clear filter
              </Link>
            ) : (
              <>Try the All tab.</>
            )}
          </p>
        </div>
      </div>
    );
  }

  // Compact day summary shown in the (collapsed) secondary-filter row, e.g.
  // "SAT MAY 23 · 78 open". Replaces the big day header to reclaim space.
  const daySummary = (
    <div className="min-w-0">
      <span className="block truncate font-display text-[32px] uppercase leading-none tracking-[0.01em] text-black md:text-[38px]">
        <DayLabel day={selectedDay} initial={formatDayChip(selectedDay)} />
      </span>
      <span className="mt-1 block text-sm font-medium uppercase leading-none tracking-[0.18em] text-[#3d4149]">
        <span className="font-extrabold text-brand">{viableToday}</span> open
        {dayKeyChargesBookingFee(selectedDay) && (
          <>
            <span className="mx-1 text-[#6c717a]">·</span>
            <span className="font-bold text-magred">+fee</span>
          </>
        )}
      </span>
    </div>
  );

  const isDefaultView = view === "all" && !course;

  // "Show all" target: this exact view, uncapped, on the dynamic route. The
  // explicit day is what moves it off the static homepage.
  const showAllParts = [`day=${selectedDay}`];
  if (view !== "all") showAllParts.push(`view=${view}`);
  if (course) showAllParts.push(`course=${course}`);
  if (timeFilter !== "all") showAllParts.push(`time=${timeFilter}`);
  // all=1 lifts /browse's row cap (app/browse/page.tsx).
  showAllParts.push("all=1");
  const showAllHref = `/?${showAllParts.join("&")}`;

  // Revealed by Freshness once every row in the list has teed off.
  const passedNote = (
    <p className="hidden border-b-2 border-ink p-6 text-center text-sm text-soft peer-data-[tee-empty]:block">
      Those times have passed. Pick a later day above.
    </p>
  );

  // Today's Drops and the email card ride inside the tee sheet on the
  // default view, as cork bands between runs of rows, so the first tee row
  // sits right under the day tiles. Drops come after the first 6 rows that
  // will still be open for the life of this cached page (rows teeing off
  // sooner are hidden as they pass, and would otherwise leave the drops at
  // the top of the sheet), at most 12 rows down; the email card follows
  // 8 rows later. A short day puts them after its last row.
  const dropsBand =
    isDefaultView && drops.length > 0 ? (
      <div data-tee-group className="sheet-band cork data-[tee-empty]:hidden">
        <TodaysDrops drops={drops} />
      </div>
    ) : null;
  const formBand = isDefaultView ? (
    <div className="sheet-band cork">
      <AlertCaptureForm
        compact
        source="homepage-inline"
        title="The best SD tee times, in your inbox"
        blurb="Once a week, before the weekend: the best weekend tee times and real deals across San Diego."
        note="Free. One email Thursday. Unsubscribe anytime."
        cta="Email me"
      />
    </div>
  ) : null;
  const liveFrom = generatedAt + STALE_AFTER_SEC * 1000;
  const firstLive = shownRows.findIndex(
    (r) => new Date(r.tee_time_at).getTime() >= liveFrom,
  );
  const cut1 = Math.min(
    shownRows.length,
    Math.max(6, Math.min(12, (firstLive < 0 ? shownRows.length : firstLive) + 6)),
  );
  const cut2 = Math.min(shownRows.length, cut1 + 20);
  const rowRuns: Array<{ rows: TeeTimeRow[]; after: ReactNode }> = [
    { rows: shownRows.slice(0, cut1), after: dropsBand },
    { rows: shownRows.slice(cut1, cut2), after: formBand },
    { rows: shownRows.slice(cut2), after: null },
  ];
  let lastRunIdx = 0;
  rowRuns.forEach((run, i) => {
    if (run.rows.length > 0) lastRunIdx = i;
  });

  return (
    <>
    {/* data-wide: widens the page column for the tee sheet (globals.css). */}
    <div className="space-y-6" data-wide>
      <Freshness generatedAt={generatedAt} staleAfterSec={STALE_AFTER_SEC} />
      <StaleNotice
        lastScrapeIso={lastScrape ? lastScrape.toISOString() : null}
        generatedAt={generatedAt}
        stamp={lastScrape ? `${formatStamp(lastScrape)} PT` : null}
      />
      {/* Primary heading for SEO. Visually hidden so the tee sheet still leads,
          but gives the homepage a single, keyword-focused <h1>. */}
      <h1 className="sr-only">{HOME_H1}</h1>
      {/* What the site is and how fresh the sheet is, in one slim line
          (bare homepage only). The full notice sits below the sheet. */}
      {home && (
        <HomeStrip
          lastScrapeIso={lastScrape ? lastScrape.toISOString() : null}
          initial={lastScrape ? `checked ${formatStamp(lastScrape)} PT` : ""}
        />
      )}

      {/*
        Sticky filter bar: region tabs + day tiles stay in reach on the cork
        (each tile is its own paper or solid fill). The course picker + time
        pills sit behind the Filters toggle at the head of the tee sheet,
        next to the day summary.
      */}
      <div className="cork sticky top-0 z-20 -mx-4 space-y-1 px-4 pt-3">
        <ViewTabs
          view={view}
          selectedDay={requestedDay ?? hrefDay}
          timeFilter={timeFilter}
          totalAll={rows.length}
          totalMuni={muniTotal}
          totalNc={ncTotal}
          totalEast={ecTotal}
          totalSc={scTotal}
          totalTv={tvTotal}
          totalShort={shortTotal}
          totalPrime={primeTotal}
          dimmed={Boolean(course)}
        />
        <DayPicker
          days={days}
          byDay={byDay}
          selected={selectedDay}
          view={view}
          course={course}
          timeFilter={timeFilter}
          weather={weather}
        />
      </div>

      {/* The tee sheet: one pinned graph-paper sheet. Not overflow-hidden,
          or the course picker's menu would be clipped. */}
      <section className="sheet pt-7">
        <i className="pin" aria-hidden="true" />
        <i className="pin pin-r" aria-hidden="true" />
        <SecondaryFilters summary={daySummary}>
          <CoursePicker
            groups={courseGroups}
            selected={course}
            preserveQuery={coursePickerQuery}
          />
          <TimeOfDayPicker
            timeFilter={timeFilter}
            selectedDay={hrefDay}
            view={view}
            course={course}
            counts={timeCounts}
          />
        </SecondaryFilters>
        {/* The row cap, said up front too (the full note and button stay
            under the list). Same target as the bottom "Show all". */}
        {clippedCount > 0 && (
          <p className="list-note flex flex-wrap items-center gap-x-2 text-sm text-soft">
            <span>
              Showing the first {shownRows.length} of{" "}
              {dayRows.length.toLocaleString("en-US")} times.
            </span>
            <Link
              href={showAllHref}
              prefetch={false}
              rel="nofollow"
              scroll={false}
              className="paper-link inline-flex min-h-[44px] items-center"
            >
              Show all
            </Link>
          </p>
        )}
        {dayRows.length > 0 && view === "prime" ? (
          // Prime is the showcase — render the rare slots as the big
          // shareable tiles instead of a compact list. 1 col on phones,
          // 2 on wider screens.
          <>
            <div
              data-tee-group
              className="peer grid grid-cols-1 gap-4 border-t-2 border-ink px-3 pb-2 pr-4 pt-4 data-[tee-empty]:hidden sm:grid-cols-2"
            >
              {shownRows.map((r) => (
                <DropCard
                  key={`${r.courses?.slug ?? "x"}-${r.tee_time_at}-${r.holes}`}
                  drop={{ row: r, kind: "prime" }}
                />
              ))}
            </div>
            {passedNote}
          </>
        ) : dayRows.length > 0 ? (
          <>
            {listNotes.text && (
              <div className="list-note">
                <DayNote text={listNotes.text} />
              </div>
            )}
            <TeeColHead />
            {/* The list, in up to three runs with the drops and the email
                card between them on the default view (see rowRuns). Only
                the last run is the `peer` the "times have passed" note
                watches: rows are in time order, so it empties last. */}
            <div className="tee-split">
              {rowRuns.map((run, i) => (
                <Fragment key={i}>
                  {run.rows.length > 0 && (
                    <ul
                      data-tee-group
                      className={
                        "tee-list data-[tee-empty]:hidden" +
                        (i === lastRunIdx ? " peer" : "")
                      }
                    >
                      {run.rows.map((r) => (
                        <TeeTimeRowItem
                          key={`${r.courses?.slug ?? "x"}-${r.tee_time_at}-${r.holes}`}
                          row={r}
                          baselines={dealBaselines}
                          showArea={showAreaTags}
                          omit={listNotes.omit}
                        />
                      ))}
                    </ul>
                  )}
                  {run.after}
                </Fragment>
              ))}
              {passedNote}
            </div>
          </>
        ) : (
          // The day has tee times, just none in the selected time-of-day
          // window. (allDayRows is non-empty here — a fully empty day routes
          // to the empty-state branch above instead.)
          <>
            <div className="border-t-2 border-ink p-8 text-center text-sm text-soft">
              <p className="font-display text-2xl uppercase tracking-wider text-black">
                No {timeFilter} tee times
              </p>
              <p className="mt-1 text-sm text-soft">
                This day has {allDayRows.length} other{" "}
                {allDayRows.length === 1 ? "time" : "times"}. Try a different
                time of day above.
              </p>
            </div>
            {dropsBand}
            {formBand}
          </>
        )}
        {clippedCount > 0 && (
          <div className="space-y-2 px-3 pt-4 text-center">
            <p className="text-sm text-soft">
              + {clippedCount} more {clippedCount === 1 ? "time" : "times"}{" "}
              this day.
            </p>
            <Link
              href={showAllHref}
              prefetch={false}
              rel="nofollow"
              scroll={false}
              className="paper-btn transition-transform hover:-translate-y-0.5"
            >
              Show all {dayRows.length.toLocaleString("en-US")} times
            </Link>
          </div>
        )}

        {/* When the data was last scraped, directly under the list it dates. */}
        <div className="space-y-1 px-3 pb-3 text-center text-[13px] font-semibold tracking-[0.04em] text-soft">
          <div className="upd !pb-1">
            {lastScrape ? (
              <UpdatedAgo
                iso={lastScrape.toISOString()}
                initial={`Updated ${formatStamp(lastScrape)} PT`}
              />
            ) : (
              "No data yet"
            )}
          </div>
          {/* The other ways into the sheet. Region pages and every course are
              in the site-wide footer (app/SiteFooter.tsx). */}
          <div className="flex flex-wrap justify-center gap-x-4 [&_a:hover]:text-brand [&_a]:inline-flex [&_a]:min-h-[44px] [&_a]:items-center [&_a]:underline [&_a]:underline-offset-2">
            <Link href="/deals" prefetch={false}>
              Deals
            </Link>
            <Link href="/twilight" prefetch={false}>
              Twilight
            </Link>
            <Link href="/this-weekend" prefetch={false}>
              This Weekend
            </Link>
            <Link href="/courses" prefetch={false}>
              All courses
            </Link>
          </div>
          {/* The feedback link, where it has always been on the tee sheet. */}
          <div>
            <FeedbackLink className="inline-flex min-h-[44px] items-center underline underline-offset-2 transition-colors hover:text-brand" />
          </div>
        </div>
      </section>

      {!home && (
        // Filtered views: a short strip of the most-searched courses (the
        // site footer links the rest).
        <section className="sheet space-y-3 p-4">
          <h2 className="font-display text-2xl uppercase leading-none tracking-[0.01em] text-black">
            Popular courses
          </h2>
          <ul className="flex flex-wrap gap-2">
            {POPULAR_SLUGS.map((p) => (
              <li key={p.slug}>
                <Link
                  href={`/course/${p.slug}`}
                  prefetch={false}
                  className="inline-flex min-h-[44px] items-center border-2 border-black bg-white px-3 text-sm font-semibold text-black transition-colors hover:bg-cream-dark"
                >
                  {p.label}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
    {home && (
      // Bare homepage: every public course linked, grouped by area, then the
      // FAQ. Below the tee sheet so the times still lead, and outside the
      // sheet's wrapper so the sticky filter bar (which sticks for as long as
      // its parent is on screen) scrolls away instead of covering this text.
      <div className="mt-6 space-y-6">
        <HomeIntro />
        <HomeCourseDirectory />
        <HomeFaq />
      </div>
    )}
    </>
  );
}

function ViewTabs({
  view,
  selectedDay,
  timeFilter,
  totalAll,
  totalMuni,
  totalNc,
  totalEast,
  totalSc,
  totalTv,
  totalShort,
  totalPrime,
  dimmed = false,
}: {
  view: View;
  /**
   * Day to preserve in tab hrefs. Keeps the user's selected day "sticky" when
   * they switch region tabs — without this, tapping a tab drops `?day=` and
   * the page silently resets to the first available day (which is today).
   * Page-level fallback handles the case where the new region has no times on
   * this day.
   */
  selectedDay: string | undefined;
  /** Time-of-day filter to preserve in tab hrefs. */
  timeFilter: TimeFilter;
  totalAll: number;
  totalMuni: number;
  totalNc: number;
  totalEast: number;
  totalSc: number;
  totalTv: number;
  totalShort: number;
  totalPrime: number;
  /** When a specific course is filtered, the tabs become inert "go back to region" buttons. */
  dimmed?: boolean;
}) {
  // "All courses" leads (far left) so it reads as the default home; "🔥 Prime"
  // sits right beside it as a deliberate toggle, not the landing view.
  const tabs: Array<{ key: View; label: string; count: number }> = [
    { key: "all", label: "All courses", count: totalAll },
    { key: "prime", label: "Prime", count: totalPrime },
    { key: "muni", label: "SD munis", count: totalMuni },
    { key: "nc", label: "North County", count: totalNc },
    { key: "ec", label: "East County", count: totalEast },
    { key: "sc", label: "South County", count: totalSc },
    { key: "tv", label: "Temecula", count: totalTv },
    { key: "short", label: "Short Courses", count: totalShort },
  ];
  return (
    // Horizontally scrollable so all 6 region tabs fit on narrow phones
    // without overflowing the page (same pattern as the day chip row).
    <StripScroll
      selectedKey={`${view}:${dimmed}`}
      className={"strip " + (dimmed ? "opacity-60" : "")}
    >
      {tabs.map((t) => {
        const active = view === t.key && !dimmed;
        const parts: string[] = [];
        if (t.key !== "all") parts.push(`view=${t.key}`);
        if (selectedDay) parts.push(`day=${selectedDay}`);
        if (timeFilter !== "all") parts.push(`time=${timeFilter}`);
        const href = parts.length > 0 ? `/?${parts.join("&")}` : "/";
        return (
          <Link
            key={t.key}
            href={href}
            prefetch={false}
            rel={relFor(href)}
            scroll={false}
            data-selected={active || undefined}
            className={
              "chip transition-transform " +
              (active ? "chip-on" : "hover:-translate-y-0.5")
            }
          >
            <span>{t.label}</span>
            <span className="chip-n">{t.count.toLocaleString("en-US")}</span>
          </Link>
        );
      })}
    </StripScroll>
  );
}

function DayPicker({
  days,
  byDay,
  selected,
  view,
  course,
  timeFilter,
  weather,
}: {
  days: string[];
  byDay: Map<string, TeeTimeRow[]>;
  selected: string;
  view: View;
  course: string | undefined;
  timeFilter: TimeFilter;
  weather: Map<string, DayWeather>;
}) {
  const extraParts: string[] = [];
  if (view !== "all") extraParts.push(`view=${view}`);
  if (course) extraParts.push(`course=${course}`);
  if (timeFilter !== "all") extraParts.push(`time=${timeFilter}`);
  const extraParams = extraParts.length ? `&${extraParts.join("&")}` : "";
  return (
    <DayPickerScroll
      selectedKey={`${selected}:${view}:${course ?? ""}:${days.length}`}
    >
      {days.map((d) => {
          const rowsForDay = byDay.get(d) ?? [];
          const viable = rowsForDay.filter((r) => r.players_avail >= 2).length;
          const total = rowsForDay.length;
          const isSelected = d === selected;
          const fee = dayKeyChargesBookingFee(d);
          const wx = weather.get(d);
          return (
            <Link
              key={d}
              href={`/?day=${d}${extraParams}`}
              prefetch={false}
              rel="nofollow"
              scroll={false}
              data-selected={isSelected || undefined}
              className={
                "relative grid min-h-[66px] min-w-[118px] shrink-0 content-center justify-items-center gap-[5px] border-2 border-black px-3 pb-[7px] pt-[9px] text-center transition-transform " +
                (isSelected
                  ? "bg-brand text-cream shadow-[4px_4px_0_0_#000]"
                  : "paper text-black hover:-translate-y-0.5")
              }
            >
              <div className="flex items-center justify-center gap-1.5 whitespace-nowrap font-display text-[19px] uppercase leading-none tracking-[0.07em]">
                <span>
                  <DayLabel day={d} initial={formatDayChip(d)} />
                </span>
                {wx && <WeatherGlyph wx={wx} />}
              </div>
              <div className="flex items-baseline justify-center gap-[5px] whitespace-nowrap">
                <span
                  className={
                    "font-display text-[27px] leading-none tracking-[0.01em] tabular-nums " +
                    (isSelected ? "text-cream" : "text-brand")
                  }
                >
                  {viable}
                </span>
                <span
                  className={
                    "text-[13px] font-medium leading-none tracking-[0.04em] tabular-nums " +
                    (isSelected ? "text-cream" : "text-[#3d4149]")
                  }
                >
                  /{total}
                </span>
              </div>
              {fee && (
                <span
                  className="absolute right-0.5 top-0.5 grid h-[18px] w-[18px] place-items-center rounded-full border border-black bg-magred text-[13px] font-bold leading-none text-cream"
                  title="Booking fee applies"
                >
                  $
                </span>
              )}
            </Link>
          );
        })}
    </DayPickerScroll>
  );
}

/**
 * Time-of-day filter pills, shown right below the day picker. Narrows the
 * selected day's tee times to morning / midday / evening. "All day" clears
 * the filter. Counts are for the selected day, so each pill previews how
 * much sits in that window.
 */
function TimeOfDayPicker({
  timeFilter,
  selectedDay,
  view,
  course,
  counts,
}: {
  timeFilter: TimeFilter;
  /** Day to keep in the pill hrefs; undefined when the default day is showing. */
  selectedDay: string | undefined;
  view: View;
  course: string | undefined;
  counts: { all: number; morning: number; midday: number; evening: number };
}) {
  const opts: Array<{ key: TimeFilter; label: string; count: number }> = [
    { key: "all", label: "All day", count: counts.all },
    { key: "morning", label: "Morning", count: counts.morning },
    { key: "midday", label: "Midday", count: counts.midday },
    { key: "evening", label: "Evening", count: counts.evening },
  ];
  return (
    <div className="flex gap-2 pr-1">
      {opts.map((o) => {
        const active = timeFilter === o.key;
        const parts: string[] = [];
        if (selectedDay) parts.push(`day=${selectedDay}`);
        if (view !== "all") parts.push(`view=${view}`);
        if (course) parts.push(`course=${course}`);
        if (o.key !== "all") parts.push(`time=${o.key}`);
        const href = parts.length > 0 ? `/?${parts.join("&")}` : "/";
        const empty = o.count === 0 && !active;
        return (
          <Link
            key={o.key}
            href={href}
            prefetch={false}
            rel={relFor(href)}
            scroll={false}
            className={
              "chip min-w-0 flex-1 flex-col justify-center gap-1 px-1 py-1.5 text-[16px] transition-transform " +
              (active ? "chip-on" : "hover:-translate-y-0.5") +
              (empty ? " opacity-45" : "")
            }
          >
            <span>{o.label}</span>
            <span className="chip-n">{o.count}</span>
          </Link>
        );
      })}
    </div>
  );
}

/**
 * Tiny weather glyph for a day chip. Renders an emoji with a tooltip that
 * shows the forecast high + precip. Rain/storm get a soft pulse so the user's
 * eye catches them at a glance.
 */
function WeatherGlyph({ wx }: { wx: DayWeather }) {
  const icon =
    wx.kind === "clear"
      ? "☀️"
      : wx.kind === "partly"
        ? "🌤️"
        : wx.kind === "fog"
          ? "🌫️"
          : wx.kind === "rain"
            ? "🌧️"
            : wx.kind === "storm"
              ? "⛈️"
              : "☁️";
  const wet = wx.kind === "rain" || wx.kind === "storm";
  const titleParts: string[] = [];
  if (typeof wx.highF === "number") titleParts.push(`High ${wx.highF}°F`);
  if (typeof wx.precipIn === "number" && wx.precipIn > 0)
    titleParts.push(`${wx.precipIn.toFixed(2)}″ precip`);
  const title = titleParts.join(" · ") || wx.kind;
  return (
    <span
      title={title}
      aria-label={title}
      className={
        "inline-block text-[15px] leading-none " +
        (wet ? "motion-safe:animate-pulse" : "")
      }
    >
      {icon}
    </span>
  );
}

