import { createClient, SupabaseClient } from "@supabase/supabase-js";

let cached: SupabaseClient | null = null;

export function supabaseServer(): SupabaseClient {
  if (cached) return cached;
  const url =
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) {
    throw new Error(
      "Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_ANON_KEY",
    );
  }
  cached = createClient(url, key, { auth: { persistSession: false } });
  return cached;
}

/**
 * Slimmed row shape. We dropped `id`, `course_id`, `players_max`, and
 * `scraped_at` from the query+type because:
 *   - Nothing in the UI reads them
 *   - With ~9.7k rows, those 4 fields were inflating the cache entry past
 *     Vercel's 2MB Hobby tier limit, causing unstable_cache to silently
 *     fail to set every time (visible in logs as "Failed to set Next.js
 *     data cache for unstable_cache")
 * scraped_at is still fetched separately via fetchLastScrapeAt for the
 * "Updated X minutes ago" footer line.
 */
export interface TeeTimeRow {
  tee_time_at: string;
  players_avail: number;
  players_min: number;
  price_cents: number | null;
  booking_url: string;
  holes: number;
  /**
   * The time can only be booked with a City of San Diego Resident ID Card
   * (migration 0009). Such a row has no price, is labelled in the list and
   * stays out of every price figure, deal, drop and emailed pick.
   */
  resident_only: boolean;
  courses: { slug: string; name: string } | null;
}

/**
 * Uncached pull of all upcoming tee times. Slow (~3-6s for ~7k rows across
 * multiple paginated requests to Supabase). Wrapped by the cached export
 * below so most page renders hit memory rather than the DB.
 *
 * Note: the filtered tee sheet (/browse) reads `searchParams`, which makes
 * it dynamic in Next 15 App Router — so its HTML can't be CDN-cached.
 * Caching at the data layer is the next-best option: cuts page render time
 * from ~7s to ~200ms after the first warm request.
 */
/** How many days forward we surface in the app. */
export const WINDOW_DAYS = 14;

const PT_PARTS = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Los_Angeles",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  hourCycle: "h23",
});

/**
 * The instant a Pacific calendar day starts, `offsetDays` after today
 * (0 = today's midnight, 14 = the midnight that ends the 14-day window).
 */
export function pacificDayStart(offsetDays: number, now: Date = new Date()): Date {
  const parts = PT_PARTS.formatToParts(now);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const y = get("year");
  const m = get("month");
  const d = get("day") + offsetDays;
  // Pacific midnight is 07:00 or 08:00 UTC depending on daylight saving.
  for (const utcHour of [7, 8]) {
    const at = new Date(Date.UTC(y, m - 1, d, utcHour));
    const h = PT_PARTS.formatToParts(at).find((p) => p.type === "hour")?.value;
    if (Number(h) === 0) return at;
  }
  return new Date(Date.UTC(y, m - 1, d, 8));
}

async function fetchUpcomingTeeTimesUncached(
  maxRows = 20_000,
): Promise<TeeTimeRow[]> {
  const sb = supabaseServer();
  const now = new Date();
  const nowIso = now.toISOString();
  // 14 calendar days, today included, the same days the scrapers cover by
  // default. It used to be "now + 14 x 24h", which reached into the morning
  // of a 15th day. Nothing was ever scraped there, so the two were the same
  // until a course asked for a longer look (Coronado, scraperConfig.daysAhead
  // 15). Ending at the calendar day keeps that extra day off the homepage
  // and every other shared list, so their row count does not grow; the day
  // shows on the course's own page (fetchCourseTeeTimes).
  const cutoffIso = pacificDayStart(WINDOW_DAYS, now).toISOString();

  // Supabase caps each response at 1000 rows. We have ~12,500 upcoming rows
  // in a 14-day window (Nov 2026, 46 courses), so we need ~13 round-trips.
  // Rows past maxRows (20,000) are silently dropped, so watch the count
  // before adding many more courses. The previous version
  // did them sequentially in a for-loop — each ~500ms → ~5s total render
  // time. This version first asks for an exact count, then fires all
  // page requests concurrently. Each page still takes ~500ms but they
  // overlap, so wall-clock time is bounded by one page (~600ms total).
  const pageSize = 1000;

  // Step 1: count. Lets us know exactly how many pages to request without
  // a probing loop, and the count itself is cheap (~80ms).
  const { count: total, error: cntErr } = await sb
    .from("tee_times")
    .select("id", { count: "exact", head: true })
    .gt("tee_time_at", nowIso)
    .lt("tee_time_at", cutoffIso);
  if (cntErr) throw cntErr;
  const rowCount = Math.min(total ?? 0, maxRows);
  if (rowCount === 0) return [];

  const pageStarts: number[] = [];
  for (let offset = 0; offset < rowCount; offset += pageSize) {
    pageStarts.push(offset);
  }

  // Step 2: fire all page fetches in parallel.
  const pages = await Promise.all(
    pageStarts.map(async (offset) => {
      const { data, error } = await sb
        .from("tee_times")
        .select(
          "tee_time_at, players_avail, players_min, price_cents, booking_url, holes, resident_only, courses(slug, name)",
        )
        .gt("tee_time_at", nowIso)
        .lt("tee_time_at", cutoffIso)
        // id tiebreaker: tee_time_at isn't unique, and each page is an
        // independent query — without a total order, rows tied on the page
        // boundary can duplicate into two pages or drop entirely.
        .order("tee_time_at", { ascending: true })
        .order("id", { ascending: true })
        .range(offset, offset + pageSize - 1);
      if (error) throw error;
      return (data ?? []) as unknown as TeeTimeRow[];
    }),
  );

  return pages.flat();
}

async function fetchLastScrapeAtUncached(): Promise<Date | null> {
  const sb = supabaseServer();
  const { data, error } = await sb
    .from("tee_times")
    .select("scraped_at")
    .order("scraped_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data?.scraped_at ? new Date(data.scraped_at) : null;
}

/**
 * In-memory memoization for the slow data fetches.
 *
 * We previously used Next's `unstable_cache`, but Vercel's Data Cache on
 * Hobby tier silently refuses entries over 2MB. The serialized form of
 * ~9700 tee-time rows (now ~12,500) kept blowing past that threshold (visible in logs
 * as "Failed to set Next.js data cache… items over 2MB cannot be
 * cached"), so EVERY visitor was re-paying the full DB roundtrip.
 *
 * Module-level vars live for the lifetime of the serverless instance
 * (typically minutes to hours, depending on traffic). They don't share
 * across instances — so the first request to a given instance is still
 * slow — but every subsequent request on that instance gets the cached
 * value until TTL expires. For a single-region low-traffic app this is
 * the right trade-off.
 *
 * TTL: the scrapers write every 15 minutes, so 5 minutes loses nothing and
 * lets one burst of renders (a crawler sweeping the hubs, a visitor tapping
 * through filters) share a single pull. Don't stretch it toward 15: this
 * staleness stacks on top of each page's own revalidate window.
 */
const TTL_MS = 300_000;

let teeCache: { at: number; rows: TeeTimeRow[] } | null = null;
let teePromise: Promise<TeeTimeRow[]> | null = null;

/**
 * The query only returns future tee times, but a cached copy ages. Rows are
 * sorted by tee time, so the ones that have since passed are a prefix.
 */
function dropPast(rows: TeeTimeRow[], now: number): TeeTimeRow[] {
  let i = 0;
  while (i < rows.length && new Date(rows[i].tee_time_at).getTime() <= now) i++;
  return i === 0 ? rows : rows.slice(i);
}

export async function fetchUpcomingTeeTimes(): Promise<TeeTimeRow[]> {
  const now = Date.now();
  if (teeCache && now - teeCache.at < TTL_MS) return dropPast(teeCache.rows, now);
  // De-dupe concurrent in-flight requests: if a fetch is already running,
  // every concurrent caller awaits the same promise instead of stampeding
  // the DB.
  if (!teePromise) {
    teePromise = fetchUpcomingTeeTimesUncached()
      .then((rows) => {
        teeCache = { at: Date.now(), rows };
        return rows;
      })
      .finally(() => {
        teePromise = null;
      });
  }
  return teePromise;
}

/**
 * Upcoming tee times for ONE course, queried directly (uses the
 * (course_id, tee_time_at) index) instead of pulling all ~14k rows and
 * filtering to ~2% like the homepage does. Used by the per-course SEO pages;
 * uncached — a single-course indexed query is fast, and 38 ISR pages
 * revalidating on their own clocks shouldn't stampede the shared row cache.
 * One course's inventory fits well inside a single 1000-row response for all
 * but mega-inventories, so we page just like the full fetch to be safe.
 */
export async function fetchCourseTeeTimes(
  slug: string,
  /** Calendar days to show, today included (courseWindowDays in lib/courses). */
  windowDays: number = WINDOW_DAYS,
): Promise<TeeTimeRow[]> {
  const sb = supabaseServer();
  const now = new Date();
  const nowIso = now.toISOString();
  const cutoffIso = pacificDayStart(
    Math.max(windowDays, WINDOW_DAYS),
    now,
  ).toISOString();
  const pageSize = 1000;

  const rows: TeeTimeRow[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await sb
      .from("tee_times")
      .select(
        "tee_time_at, players_avail, players_min, price_cents, booking_url, holes, resident_only, courses!inner(slug, name)",
      )
      .eq("courses.slug", slug)
      .gt("tee_time_at", nowIso)
      .lt("tee_time_at", cutoffIso)
      .order("tee_time_at", { ascending: true })
      .order("id", { ascending: true })
      .range(offset, offset + pageSize - 1);
    if (error) throw error;
    const page = (data ?? []) as unknown as TeeTimeRow[];
    rows.push(...page);
    if (page.length < pageSize) break;
  }
  return rows;
}

/**
 * The next few open times at a handful of courses, soonest first, in ONE
 * small request (no paging, `limit` rows at most). For the "Open now
 * nearby" block on a course page with nothing open. Resident-only times are
 * left out: most readers cannot book them. A failed read returns nothing
 * (the block is simply left out) rather than failing the page.
 */
export async function fetchNextTeeTimesAt(
  slugs: string[],
  limit = 150,
): Promise<TeeTimeRow[]> {
  if (slugs.length === 0) return [];
  try {
    const now = new Date();
    const { data, error } = await supabaseServer()
      .from("tee_times")
      .select(
        "tee_time_at, players_avail, players_min, price_cents, booking_url, holes, resident_only, courses!inner(slug, name)",
      )
      .in("courses.slug", slugs)
      .eq("resident_only", false)
      .gt("tee_time_at", now.toISOString())
      .lt("tee_time_at", pacificDayStart(WINDOW_DAYS, now).toISOString())
      .order("tee_time_at", { ascending: true })
      .order("id", { ascending: true })
      .limit(limit);
    if (error) throw error;
    return (data ?? []) as unknown as TeeTimeRow[];
  } catch (err) {
    console.error(
      "nearby tee times unavailable:",
      err instanceof Error ? err.message : err,
    );
    return [];
  }
}

let lastScrapeCache: { at: number; value: Date | null } | null = null;
let lastScrapePromise: Promise<Date | null> | null = null;

export async function fetchLastScrapeAt(): Promise<Date | null> {
  const now = Date.now();
  if (lastScrapeCache && now - lastScrapeCache.at < TTL_MS)
    return lastScrapeCache.value;
  if (!lastScrapePromise) {
    lastScrapePromise = fetchLastScrapeAtUncached()
      .then((value) => {
        lastScrapeCache = { at: Date.now(), value };
        return value;
      })
      .finally(() => {
        lastScrapePromise = null;
      });
  }
  return lastScrapePromise;
}

/** One far-ahead time, as stored by scrapers/far-ahead.ts (migration 0008). */
export interface FarTeeTimeRow {
  tee_time_at: string;
  players_avail: number;
  price_cents: number | null;
  /** Per-player booking fee the booking page reported; null when none. */
  booking_fee_cents: number | null;
  booking_url: string;
  checked_at: string;
}

/** Most far-ahead rows a course page will read (3 requests of 1,000). */
const FAR_MAX_ROWS = 3000;

/**
 * Far-ahead times for ONE course, from their own small table. They are kept
 * apart from `tee_times` on purpose: nothing here can reach the homepage or
 * fetchUpcomingTeeTimes. Only rows past the normal 14-day window are
 * returned, so this never overlaps the course's main list.
 *
 * A failed read returns nothing (the block is simply left out) rather than
 * failing the whole course page over an optional extra.
 */
export async function fetchFarTeeTimes(slug: string): Promise<FarTeeTimeRow[]> {
  const sb = supabaseServer();
  const fromIso = pacificDayStart(WINDOW_DAYS).toISOString();
  const pageSize = 1000;
  const rows: FarTeeTimeRow[] = [];
  try {
    for (let offset = 0; offset < FAR_MAX_ROWS; offset += pageSize) {
      const { data, error } = await sb
        .from("far_tee_times")
        .select(
          "tee_time_at, players_avail, price_cents, booking_fee_cents, booking_url, checked_at",
        )
        .eq("course_slug", slug)
        .gte("tee_time_at", fromIso)
        .order("tee_time_at", { ascending: true })
        .order("holes", { ascending: true })
        .range(offset, offset + pageSize - 1);
      if (error) throw error;
      const page = (data ?? []) as FarTeeTimeRow[];
      rows.push(...page);
      if (page.length < pageSize) break;
    }
  } catch (err) {
    console.error(
      `far-ahead times for ${slug} unavailable:`,
      err instanceof Error ? err.message : err,
    );
    return [];
  }
  return rows;
}
