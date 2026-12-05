import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "next/link";
import {
  fetchCourseTeeTimes,
  fetchFarTeeTimes,
  fetchLastScrapeAt,
  fetchNextTeeTimesAt,
  pacificDayStart,
  WINDOW_DAYS,
} from "@/lib/supabase-server";
import {
  dayKey,
  formatDayHeader,
  formatPrice,
  formatPriceRange,
  formatStamp,
  formatTime,
} from "@/lib/format";
import { buildDealBaselines } from "@/lib/deals";
import {
  computeCourseInsights,
  BUCKET_LABEL,
  BUCKET_SHORT,
} from "@/lib/insights";
import { DayGroupedList, UpdatedStamp } from "@/app/DayGroupedList";
import { Freshness, UpdatedAgo } from "@/app/Freshness";
import { CourseAlertForm } from "@/app/CourseAlertForm";
import { CourseFacts } from "@/app/CourseFacts";
import { CoursePlaybook } from "@/app/CoursePlaybook";
import { FarAheadMornings } from "@/app/FarAheadMornings";
import {
  DayNote,
  TeeColHead,
  TeeTimeRowItem,
  dayCommonNotes,
} from "@/app/TeeTimeRowItem";
import { TrackView } from "@/app/TrackView";
import { ShareRows } from "@/app/ShareRows";
import { dayAnchorId } from "@/lib/share";
import {
  courseArea,
  courseAreaLabel,
  courseBookingLink,
  courseDisplayName,
  courseKindPhrase,
  courseWindowDays,
  getCourse,
  isShortFormat,
  publicCourses,
  regionArea,
  regionLabel,
  regionPageSlug,
  type CourseMeta,
} from "@/lib/courses";
import { SITE_URL } from "@/lib/site";
import type { TeeTimeRow } from "@/lib/supabase-server";

/** Rows in "Open now nearby", and how many of them one course may fill. */
const NEARBY_MAX = 5;
const NEARBY_PER_COURSE = 2;

/**
 * Pick the "Open now nearby" rows from the siblings' next times (soonest
 * first): the paired course (same facility) first, then the rest of the
 * area, at most NEARBY_PER_COURSE per course so the block shows a spread.
 * Returned soonest first, for day grouping.
 */
function pickNearby(rows: TeeTimeRow[], pairSlug: string | undefined): TeeTimeRow[] {
  const perCourse = new Map<string, number>();
  const picked: TeeTimeRow[] = [];
  const seen = new Set<string>();
  const take = (r: TeeTimeRow) => {
    const slug = r.courses?.slug ?? "";
    // The paired course's rows can arrive from both requests.
    const id = `${slug}|${r.tee_time_at}|${r.holes}`;
    if (seen.has(id)) return;
    const n = perCourse.get(slug) ?? 0;
    if (n >= NEARBY_PER_COURSE || picked.length >= NEARBY_MAX) return;
    seen.add(id);
    perCourse.set(slug, n + 1);
    picked.push(r);
  };
  if (pairSlug) rows.filter((r) => r.courses?.slug === pairSlug).forEach(take);
  rows.filter((r) => r.courses?.slug !== pairSlug).forEach(take);
  return picked.sort(
    (a, b) => new Date(a.tee_time_at).getTime() - new Date(b.tee_time_at).getTime(),
  );
}

/** Rendered day sections in the day-grouped list below (its maxDays). */
const LIST_DAYS = 4;

/**
 * "Sat 5" for a "2026-12-05" day key: the day-jump chip label. Built from
 * the key alone (no clock), so a page cached across midnight never says
 * "Today" about yesterday.
 */
const CHIP_PARTS_FMT = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  day: "numeric",
  timeZone: "UTC",
});
function chipDayLabel(key: string): string {
  const [y, m, d] = key.split("-").map(Number);
  const parts = CHIP_PARTS_FMT.formatToParts(new Date(Date.UTC(y, m - 1, d, 12)));
  const wd = parts.find((p) => p.type === "weekday")?.value ?? "";
  const dn = parts.find((p) => p.type === "day")?.value ?? "";
  return `${wd} ${dn}`;
}

/** First sentence of a sourced playbook tip ("... every day. That is ..."). */
function firstSentence(text: string): string {
  const m = /^.*?\.(?=\s|$)/.exec(text);
  return m ? m[0] : text;
}

/**
 * "in Poway, North County San Diego" / "in San Diego" — city-first location
 * phrase without stuttering when city and area coincide.
 */
function locationPhrase(course: CourseMeta): string {
  const area = regionArea(course.region);
  // `includes`, not `===`: a San Diego course in the North County region
  // (Rancho Bernardo Inn) used to read "San Diego, North County San Diego".
  if (!course.city || area.includes(course.city)) return area;
  if (area === "San Diego") return `${course.city}, San Diego County`;
  return `${course.city}, ${area}`;
}

/**
 * Course names shared with better-known courses elsewhere (Twin Oaks in
 * Missouri and Illinois, Redhawk in Idaho and Nevada). Their <title> carries
 * the city so the search result is plainly the right one.
 */
const TITLE_NEEDS_CITY = new Set([
  "twin-oaks",
  "redhawk",
  "cross-creek",
  "legends-temecula",
]);

/**
 * Street line and ZIP from a stored address ("17750 Old Coach Road, Poway,
 * CA 92064"), for the GolfCourse JSON-LD. Only split when the address has
 * the usual "street, city, state" shape; otherwise nothing is emitted.
 */
function addressParts(address: string | undefined): {
  streetAddress?: string;
  postalCode?: string;
} {
  if (!address) return {};
  const parts = address.split(",").map((x) => x.trim());
  if (parts.length < 3 || !/^\d/.test(parts[0])) return {};
  const zip = /\b(\d{5})$/.exec(address)?.[1];
  return { streetAddress: parts[0], ...(zip ? { postalCode: zip } : {}) };
}

// The root layout's title template appends this to a bare page title.
const BRAND_SUFFIX = " | SD Tee Times";
const TITLE_MAX = 62;

// ISR window. Every page here regenerates at most once per window, and there
// are ~37 of them being crawled around the clock, so this number times the
// course count is a fixed monthly CPU bill on Vercel Hobby (an overage pauses
// the whole account for 30 days). These 37 pages are most of the site's
// function invocations, each of which can also be a cold start, so six hours
// is deliberately conservative. It is the first window to shorten (7200 is a
// sensible next step), but only after Vercel's Usage > Active CPU shows the
// month tracking well under 0.05 CPU-h/day. In between, <Freshness> hides
// times that pass and re-pulls a page served older than the window, the list
// stretches to outlive the window, and all on-page copy says "as of the last
// refresh". Must stay a literal.
export const revalidate = 21600;

// Only the slugs below exist. Anything else 404s from the edge instead of
// invoking a function to discover the course isn't there.
export const dynamicParams = false;

// Pre-render a static page for every public course at build time.
export function generateStaticParams() {
  return publicCourses().map((c) => ({ slug: c.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const course = getCourse(slug);
  if (!course) return { title: "Course not found | SD Tee Times" };

  // Bare title: the layout's "%s | SD Tee Times" template appends the brand.
  // No "live" and no check interval: this page is cached for hours (see
  // `revalidate`) and prints when its data was last updated.
  const n = courseDisplayName(course);
  const titleName =
    TITLE_NEEDS_CITY.has(slug) && course.city ? `${n} (${course.city})` : n;
  const title = `${titleName} Tee Times & Green Fees`;
  // Search results cut a title off at roughly 60 characters. When the brand
  // suffix would push a long course name past that, drop the suffix; when
  // the name alone is still too long, drop "& Green Fees" as well.
  const pageTitle: Metadata["title"] =
    `${title}${BRAND_SUFFIX}`.length <= TITLE_MAX
      ? title
      : { absolute: title.length <= TITLE_MAX ? title : `${n} Tee Times` };
  const description = `Open tee times and prices we last saw at ${n} in ${course.city ?? "San Diego"}${course.facts ? ", with course details and a link to book" : ""}.`;
  const url = `${SITE_URL}/course/${slug}`;

  return {
    title: pageTitle,
    description,
    alternates: { canonical: url },
    openGraph: {
      title,
      description,
      url,
      siteName: "SD Tee Times",
      type: "website",
      // Page-level openGraph replaces the inherited root og:image — re-add it
      // explicitly or every course-page share renders a bare text card.
      images: [{ url: "/opengraph-image", width: 1200, height: 630 }],
    },
    twitter: { card: "summary_large_image", title, description },
  };
}

export default async function CoursePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const course = getCourse(slug);
  if (!course) notFound();

  // Deliberately not caught: a failed regeneration keeps the last good page,
  // whereas a swallowed error would be cached as "no open times" for a whole
  // revalidate window.
  // Most courses show 14 days. A course scraped one day further (Coronado
  // opens its newest day 14 days out) shows that day here, and only here.
  const windowDays = courseWindowDays(course);
  // Local-only check of the "nothing open" state (every public course has
  // times today): SDTT_SIMULATE_EMPTY_COURSE=<slug> on a dev server renders
  // that course as if its read came back empty. Never in production.
  const simulateEmpty =
    process.env.NODE_ENV !== "production" &&
    process.env.SDTT_SIMULATE_EMPTY_COURSE === slug;
  const [fetchedRows, lastScrape, farRows] = await Promise.all([
    fetchCourseTeeTimes(slug, windowDays),
    fetchLastScrapeAt(),
    // Far-ahead mornings, from their own small table, for the one or two
    // courses that have a far-ahead scrape. No request at all for the rest.
    course.farAhead ? fetchFarTeeTimes(slug) : Promise.resolve([]),
  ]);
  const rows = simulateEmpty ? [] : fetchedRows;

  // Rows past the shared 14-day window: the newest day(s) the course has
  // opened. They get their own block, and stay out of the day list below,
  // whose "more on the full tee sheet" links lead to a sheet that stops at
  // 14 days.
  const newestFrom = pacificDayStart(WINDOW_DAYS).getTime();
  const newestRows =
    windowDays > WINDOW_DAYS
      ? rows.filter((r) => new Date(r.tee_time_at).getTime() >= newestFrom)
      : [];
  const listRows =
    newestRows.length > 0
      ? rows.filter((r) => new Date(r.tee_time_at).getTime() < newestFrom)
      : rows;
  const NEWEST_MAX_ROWS = 40;
  const newestNotes = dayCommonNotes(newestRows.slice(0, NEWEST_MAX_ROWS));

  // Official full name where we have one ("Torrey Pines South Course");
  // `course.name` is the short tee-sheet label and stays out of page copy.
  const n = courseDisplayName(course);
  const area = locationPhrase(course);
  // "an 18-hole course" / "a 9-hole course" / null when the format is unknown.
  const kindPhrase = courseKindPhrase(course);
  const openCount = rows.length;
  // Times only a Resident ID Card holder can book (Torrey Pines). Counted so
  // the intro can say so; they carry no price and are in no price figure.
  const residentCount = rows.filter((r) => r.resident_only).length;

  // Deal baselines from this course's own rows (baselines are keyed per
  // course, so this is sufficient and keeps the page light).
  const baselines = buildDealBaselines(rows);

  // Per-course pricing/availability insights — the unique, data-driven
  // content that keeps 38 templated pages from reading as thin/duplicated.
  const insights = computeCourseInsights(rows);

  // Sibling courses for internal linking: every other course in the same
  // area (no cap), with the other course at the same facility first (Torrey
  // North/South, Admiral Baker North/South).
  const areaGroup = courseArea(course);
  const pair = course.pairSlug ? getCourse(course.pairSlug) : undefined;
  const siblings = [
    ...(pair ? [pair] : []),
    ...(areaGroup?.courses ?? []).filter(
      (c) => c.slug !== slug && c.slug !== pair?.slug,
    ),
  ];
  const areaHeading = areaGroup?.heading ?? "San Diego";

  // Nothing open here: the next few times at the paired course and the rest
  // of the area, made only for these pages. The area request is the 150
  // soonest rows, which a busy course can fill on its own, so the paired
  // course (same facility) gets its own 2-row request and is never crowded
  // out of the block.
  const nearbyRows =
    openCount === 0
      ? await Promise.all([
          pair ? fetchNextTeeTimesAt([pair.slug], NEARBY_PER_COURSE) : [],
          fetchNextTeeTimesAt(siblings.map((c) => c.slug)),
        ]).then(([pairRows, areaRows]) =>
          pickNearby([...pairRows, ...areaRows], pair?.slug),
        )
      : [];
  // Name the paired course in the intro only when it has a row there.
  const nearbyHasPair =
    pair != null && nearbyRows.some((r) => r.courses?.slug === pair.slug);

  const regionPage = regionPageSlug(course.region);
  const bookingLink = courseBookingLink(course);
  // Header prices are for the hole count most open times are listed at, so
  // a 9-hole rate never sets the low end of an 18-hole course's range. The
  // label names that count only when it is the course's real format (the
  // verified hole count, or 9 at a 9-hole course). Some booking pages tag
  // twilight times at an 18-hole course as "9 holes": Torrey Pines North was
  // printing the city's 18-hole twilight rates as "9-hole green fees". When
  // the two disagree the label is plain "green fees".
  const knownHoles =
    course.courseType === "9-hole" ? 9 : (course.facts?.holes ?? null);
  const feeHoles =
    insights.dominantHoles != null && insights.dominantHoles === knownHoles
      ? insights.dominantHoles
      : null;
  const priceRange = insights.priceRange
    ? formatPriceRange(insights.priceRange[0], insights.priceRange[1])
    : null;
  const priceProse = insights.priceRange
    ? insights.priceRange[0] === insights.priceRange[1]
      ? `at ${formatPrice(insights.priceRange[0])}`
      : `from ${formatPrice(insights.priceRange[0])} to ${formatPrice(insights.priceRange[1])}`
    : null;

  // Resident split. Every time here may need a City of San Diego Resident
  // ID Card (Torrey Pines today): then the top of the page says so and
  // points to the booking rules from the course's sourced playbook.
  const openToAll = openCount - residentCount;
  const allResident = openCount > 0 && residentCount === openCount;
  // The non-resident window first (whole tip), then the daily release time
  // (first sentence); both are sourced tips, and either may be missing.
  const nonResTips = allResident
    ? [/^Non-residents/, /^New tee times/]
        .map((re) => course.playbook?.tips.find((t) => re.test(t.text)))
        .filter((t): t is NonNullable<typeof t> => t != null)
        // Full non-resident tip: its second sentence says the $50 does not
        // count toward green fees, so it is not read as the price.
        .map((t) => (/^Non-residents/.test(t.text) ? t.text : firstSentence(t.text)))
    : [];

  // Day-jump chips: one per day with open times, in date order. The first
  // LIST_DAYS days are sections of the list below (their #d-YYYY-MM-DD
  // anchors); later days open that day on the full tee sheet; the newest
  // day past the 14-day window (Coronado) jumps to its own block.
  const dayCounts = new Map<string, number>();
  for (const r of listRows) {
    const k = dayKey(new Date(r.tee_time_at));
    dayCounts.set(k, (dayCounts.get(k) ?? 0) + 1);
  }
  const listDayKeys = Array.from(dayCounts.keys()).sort();
  const newestKey =
    newestRows.length > 0 ? dayKey(new Date(newestRows[0].tee_time_at)) : null;
  const dayChips = [
    ...listDayKeys.map((d, i) => ({
      key: d,
      count: dayCounts.get(d) ?? 0,
      href: i < LIST_DAYS ? `#${dayAnchorId(d)}` : `/?day=${d}&course=${slug}`,
      onPage: i < LIST_DAYS,
    })),
    ...(newestKey
      ? [
          {
            key: newestKey,
            count: newestRows.length,
            href: `#${dayAnchorId(newestKey)}`,
            onPage: true,
          },
        ]
      : []),
  ];

  // Structured data: identify the course + a breadcrumb trail.
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "GolfCourse",
        name: n,
        url: `${SITE_URL}/course/${slug}`,
        address: {
          "@type": "PostalAddress",
          // Real locality (e.g. "Poway") — was regionLabel(), which emitted
          // non-places like "SD Munis" into structured data.
          ...addressParts(course.facts?.address),
          addressLocality: course.city ?? "San Diego",
          addressRegion: "CA",
          addressCountry: "US",
        },
        // Only what the facts block holds (read from the official site).
        ...(course.facts?.phone ? { telephone: course.facts.phone } : {}),
        ...(course.facts?.officialUrl
          ? { sameAs: course.facts.officialUrl }
          : {}),
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Home", item: SITE_URL },
          {
            "@type": "ListItem",
            position: 2,
            name: "Courses",
            item: `${SITE_URL}/courses`,
          },
          {
            "@type": "ListItem",
            position: 3,
            name: `${n} Tee Times`,
            item: `${SITE_URL}/course/${slug}`,
          },
        ],
      },
    ],
  };

  // The three stat tiles. With times open they close the title sheet; with
  // nothing open they follow the empty state (same order as before).
  const statTiles = (
    <dl
      className={residentCount > 0 && !allResident ? "tiles tiles-4" : "tiles"}
    >
      {allResident ? (
        // Nothing here is open to all; a green "0" tile would read as "you
        // cannot play here" next to the non-resident booking line above.
        <div className="tile">
          <dt>Resident ID only</dt>
          <dd>{residentCount}</dd>
        </div>
      ) : residentCount > 0 ? (
        // Split so a reader without the card sees at once what is bookable.
        <>
          <div className="tile">
            <dt>Open to all</dt>
            <dd className="g">{openToAll}</dd>
          </div>
          <div className="tile">
            <dt>Resident ID only</dt>
            <dd>{residentCount}</dd>
          </div>
        </>
      ) : (
        <div className="tile">
          <dt>Open times</dt>
          <dd className="g">{openCount}</dd>
        </div>
      )}
      <div className="tile">
        <dt>{feeHoles && priceRange ? `${feeHoles}-hole fees` : "Green fees"}</dt>
        {/* Open times but no fee figure (the booking site lists none, as on
            Admiral Baker's Navy WebTrac): point to the booking page. */}
        <dd>{priceRange ?? (openCount > 0 ? "At booking" : "Not listed")}</dd>
      </div>
      <div className="tile">
        <dt>Location</dt>
        <dd>{course.city ?? regionLabel(course.region)}</dd>
      </div>
    </dl>
  );

  return (
    <div className="space-y-[18px] sm:space-y-[22px]">
      <Freshness generatedAt={Date.now()} staleAfterSec={revalidate} />
      {/* One listener for every row's share button (no per-row JS). */}
      <ShareRows />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />

      {/* Title sheet: breadcrumb, heading, intro and (with times open) the
          stat tiles. */}
      <div className="sheet sheet-pad sheet-pinned">
      <i className="pin" aria-hidden="true" />
      <i className="pin pin-r" aria-hidden="true" />
      {/* Breadcrumb */}
      <nav className="crumb">
        <Link href="/" prefetch={false}>
          Home
        </Link>
        <span>/</span>
        <Link href="/courses" prefetch={false}>
          Courses
        </Link>
        <span>/</span>
        <span>{n}</span>
      </nav>

      {/* Heading + intro */}
      <header className="mt-3 sm:mt-3.5">
        <h1 className="paper-h1">
          {n} Tee Times
        </h1>
        {openCount === 0 && (
          // Nothing to list: say so plainly and lead with the ways to book.
          <div className="mt-3 space-y-3">
            {/* Zero rows means either nothing is open or we could not read
                the course's booking page (a failing scraper loses its rows as
                the times pass); the page cannot tell which, so it says both. */}
            <p className="paper-p">
              <strong>No open tee times to show for {n}.</strong> Nothing was
              open at our last check, or we couldn&apos;t read their booking
              site.
            </p>
            <a
              href={bookingLink}
              target="_blank"
              rel="noopener noreferrer"
              // Its own event: "Book" is a tap on a specific tee time (rows
              // and drop cards, which also fire "Book time").
              data-track="Course site"
              data-track-course={slug}
              data-track-area={courseAreaLabel(slug)}
              aria-label={`Book on ${n}'s site, opens in a new tab`}
              className="brand-btn w-full gap-2"
            >
              Book on {n}&apos;s site
              <svg aria-hidden="true" className="h-[13px] w-[13px] flex-none">
                <use href="#cg-out" />
              </svg>
            </a>
            {(course.facts?.phone || course.facts?.officialUrl) && (
              <p className="flex flex-wrap gap-x-5 text-[15px]">
                {course.facts?.phone && (
                  <a
                    href={`tel:${course.facts.phone.replace(/\D/g, "")}`}
                    className="paper-link inline-flex min-h-[44px] items-center"
                  >
                    Call {course.facts.phone}
                  </a>
                )}
                {course.facts?.officialUrl && (
                  <a
                    href={course.facts.officialUrl}
                    target="_blank"
                    rel="noopener"
                    className="paper-link inline-flex min-h-[44px] items-center"
                  >
                    Official course page
                  </a>
                )}
              </p>
            )}
          </div>
        )}
        {openCount > 0 && (
          // Short visible intro: count, fees, freshness. The full intro is
          // in "About {n} tee times" below the list.
          <p className="paper-p mt-2.5">
            <strong>
              {openCount} open {openCount === 1 ? "time" : "times"}
            </strong>{" "}
            in the next{" "}
            {windowDays > WINDOW_DAYS ? `${windowDays} days` : "two weeks"}
            {/* All-resident: the bold line below says it, once. */}
            {!allResident && residentCount > 0
              ? ` (${residentCount} need a Resident ID Card)`
              : ""}
            {priceRange
              ? `, ${feeHoles ? `${feeHoles}-hole ` : ""}green fees ${priceRange}`
              : ""}
            .
            {lastScrape && (
              <>
                {" "}
                <UpdatedAgo
                  iso={lastScrape.toISOString()}
                  initial={`Updated ${formatStamp(lastScrape)} PT`}
                />
                .
              </>
            )}
          </p>
        )}
        {allResident && (
          // Every listed time needs the card: tell everyone else, at the
          // top, what they can do instead (sourced booking rules only).
          <p className="paper-p mt-2.5">
            <strong>
              Every time listed here needs a City of San Diego Resident ID
              Card.
            </strong>
            {nonResTips.length > 0 ? ` ${nonResTips.join(" ")}` : ""}{" "}
            {course.playbook && (
              <a href="#get-a-time" className="paper-link whitespace-nowrap">
                Booking rules
              </a>
            )}
          </p>
        )}
      </header>
      {openCount > 0 && <div className="mt-4">{statTiles}</div>}
      {dayChips.length > 0 && (
        <nav aria-label="Jump to a day" className="mt-4">
          <div
            className="strip strip-in"
            data-scroll={dayChips.length > 4 ? "" : undefined}
          >
            {dayChips.map((c) => {
              const full = formatDayHeader(
                new Date(`${c.key}T20:00:00Z`),
              );
              const label = `${full}, ${c.count} open ${c.count === 1 ? "time" : "times"}${c.onPage ? "" : ", on the full tee sheet"}`;
              return c.onPage ? (
                <a
                  key={c.key}
                  href={c.href}
                  data-day-chip
                  aria-label={label}
                  className="chip chip-day"
                >
                  {chipDayLabel(c.key)}
                  <span className="chip-n" aria-hidden="true">
                    · {c.count}
                  </span>
                </a>
              ) : (
                <Link
                  key={c.key}
                  href={c.href}
                  prefetch={false}
                  rel="nofollow"
                  data-day-chip
                  aria-label={label}
                  className="chip chip-day"
                >
                  {chipDayLabel(c.key)}
                  <span className="chip-n" aria-hidden="true">
                    · {c.count}
                  </span>
                  {/* Cue: this chip leaves the page for the tee sheet. */}
                  <span className="chip-out" aria-hidden="true">
                    →
                  </span>
                </Link>
              );
            })}
          </div>
        </nav>
      )}
      </div>

      {/* The newest day the course has opened, past the shared 14-day
          window. This is the day with the most choice, so it leads. */}
      {newestRows.length > 0 && (
        <section
          id={dayAnchorId(dayKey(new Date(newestRows[0].tee_time_at)))}
          className="sheet sheet-pad space-y-3"
        >
          <h2 className="paper-h2">
            Newest day open: {formatDayHeader(new Date(newestRows[0].tee_time_at))}
          </h2>
          <p className="paper-p">
            The latest date we saw on the booking page, with{" "}
            <strong>
              {newestRows.length} open{" "}
              {newestRows.length === 1 ? "time" : "times"}
            </strong>
            , the earliest at{" "}
            {formatTime(new Date(newestRows[0].tee_time_at))}. As of the
            Updated line under the list below.
          </p>
          <DayNote text={newestNotes.text} />
          <div className="-mx-1 sm:mx-0">
          <TeeColHead middle="Open spots" />
          <ul
            data-tee-group
            className="tee-list data-[tee-empty]:hidden"
          >
            {newestRows.slice(0, NEWEST_MAX_ROWS).map((r) => (
              <TeeTimeRowItem
                key={`${r.tee_time_at}-${r.holes}`}
                row={r}
                baselines={baselines}
                hideCourseName
                share
                omit={newestNotes.omit}
              />
            ))}
          </ul>
          </div>
          {newestRows.length > NEWEST_MAX_ROWS && (
            <p className="paper-note">
              + {newestRows.length - NEWEST_MAX_ROWS} more that day on the{" "}
              <a
                href={bookingLink}
                target="_blank"
                rel="noopener"
                className="paper-link"
              >
                course booking page
              </a>
            </p>
          )}
        </section>
      )}

      {/* Live tee times, grouped by day, straight under the title sheet:
          the tee times come first. Capped to the next few days: the
          later ones are summarized in a "+N more" line and live one tap away
          behind the CTA below, which keeps these ~37 pages cheap to rebuild. */}
      {listRows.length > 0 && (
        <DayGroupedList
          rows={listRows}
          baselines={baselines}
          maxDays={LIST_DAYS}
          maxRowsPerDay={40}
          hideCourseName
          share
          liveForSec={revalidate}
          updatedAt={lastScrape}
          sheetQuery={`course=${slug}`}
        />
      )}
      {/* Nothing open here: the next times at the paired course and the
          rest of the area, then the booking rules. With times open the facts
          sit below the list instead, so the tee times still come first. */}
      {openCount === 0 && nearbyRows.length > 0 && (
        <section className="sheet tee-sheet">
          <i className="pin" aria-hidden="true" />
          <i className="pin pin-r" aria-hidden="true" />
          <div className="day-hd">
            <h2>Open now nearby</h2>
            <p className="day-note">
              The next times at{" "}
              {nearbyHasPair && pair
                ? `${courseDisplayName(pair)} and other `
                : ""}
              {areaHeading} courses.
            </p>
          </div>
          {Array.from(
            nearbyRows.reduce((m, r) => {
              const k = dayKey(new Date(r.tee_time_at));
              m.set(k, [...(m.get(k) ?? []), r]);
              return m;
            }, new Map<string, TeeTimeRow[]>()),
          ).map(([d, dayRows]) => (
            <div key={d} className="tee-day">
              <div className="day-hd">
                <h3>{formatDayHeader(new Date(dayRows[0].tee_time_at))}</h3>
              </div>
              <TeeColHead />
              <ul data-tee-group className="tee-list data-[tee-empty]:hidden">
                {dayRows.map((r) => (
                  <TeeTimeRowItem
                    key={`${r.courses?.slug ?? "x"}-${r.tee_time_at}-${r.holes}`}
                    row={r}
                    // The intro names the area; a tag on some rows and not
                    // others ("Other" courses get none) read as two kinds.
                    showArea={false}
                  />
                ))}
              </ul>
            </div>
          ))}
          <UpdatedStamp at={lastScrape} prefix="Tee sheet updated" />
        </section>
      )}
      {openCount === 0 && <CourseFacts course={course} />}

      {listRows.length === 0 && (
        <>
          <TrackView event="No times" data={{ course: slug }} />
          {lastScrape && nearbyRows.length === 0 && (
            <div className="sheet sheet-flat">
              <UpdatedStamp at={lastScrape} prefix="Tee sheet updated" />
            </div>
          )}
        </>
      )}

      {/* The city's advance booking fee, said once per page; the rows it
          applies to carry a short label. */}
      {course.advanceFee && listRows.length > 0 && (
        <p className="sheet sheet-flat paper-note max-w-none px-3 py-3 sm:px-[22px]">
          The city adds a ${course.advanceFee.amount} per player{" "}
          {course.advanceFee.label} at checkout on tee times booked{" "}
          {course.advanceFee.fromDay} or more days ahead. It is not in the
          price shown. In our lists those times are marked{" "}
          <span className="font-semibold text-magred">
            +${course.advanceFee.amount}/player {course.advanceFee.label}
          </span>
          . Right at the one-week line, go by what the booking page shows.{" "}
          <a
            href="https://www.sandiego.gov/park-and-recreation/golf"
            target="_blank"
            rel="noopener"
            className="paper-link hit"
          >
            Source
          </a>
        </p>
      )}

      {/* Before-noon times past the 14-day window, one line per date, from
          the separate far-ahead check. Leaves itself out when empty or when
          that check is over a day old. */}
      <FarAheadMornings
        rows={farRows}
        courseSlug={slug}
        courseName={n}
        rateLabel={course.rateLabel}
      />

      {/* CTA into the full app filtered to this course. Only with rows: on
          an empty page the booking-page button above is the useful one. */}
      {openCount > 0 && (
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 pb-1">
        <Link
          href={`/?course=${slug}`}
          // A filter URL renders on demand; prefetching it would invoke the
          // function on every course-page view, and nofollow keeps crawlers
          // from walking into it from all 37 course pages.
          prefetch={false}
          rel="nofollow"
          className="brand-btn"
        >
          Open this course on the full tee sheet
        </Link>
        <a
          href={bookingLink}
          target="_blank"
          rel="noopener"
          className="paper-btn"
        >
          Course booking page
        </a>
      </div>
      )}

      {/* Tactics for the hard-to-book courses first (the most useful thing
          after the times): official rules with their sources, then our own
          dated observations. Static. */}
      <CoursePlaybook course={course} />

      {/* Course-specific alert signup — highest-intent ask for a visitor who
          arrived searching for this exact course. */}
      {openCount > 0 && <CourseAlertForm courseName={n} courseSlug={slug} />}

      {/* About: the full intro, moved below the list so the tee times
          come first. Same text as before; the top keeps a two-line
          summary. */}
      {openCount > 0 && (
        <section className="sheet sheet-pad space-y-3">
          <h2 className="paper-h2">About {n} tee times</h2>
            <p className="paper-p">
              Open tee times for {n}
              {kindPhrase ? `, ${kindPhrase}` : ""} in {area}. At the last
              refresh there {openCount === 1 ? "was" : "were"}{" "}
              <strong>
                {openCount} open {openCount === 1 ? "time" : "times"}
              </strong>
              {residentCount > 0
                ? ` (${residentCount} marked "Resident ID Card required")`
                : ""}{" "}
              over the next {windowDays > WINDOW_DAYS ? `${windowDays} days` : "two weeks"}
              {priceProse ? (
                <>
                  , with {feeHoles ? `${feeHoles}-hole ` : ""}green fees{" "}
                  <strong>{priceProse}</strong>
                </>
              ) : null}
              . Times and prices are as of the Updated line under the list. Tap
              Book to go to the booking page the course uses. No login here,
              and we add no fees; a booking page can add its own at checkout.
              {course.rateLabel ? ` Price note: ${course.rateLabel}.` : ""}
              {residentCount > 0
                ? ` Times marked "Resident ID Card required" can only be booked with a City of San Diego Resident ID Card. We do not show a price for those; the booking page shows it when you book.`
                : ""}
            </p>
        </section>
      )}

      {/* Price guide — unique per-course data (bucket medians, weekday vs
          weekend) computed from live rows. Only renders stats with enough
          samples to be honest. */}
      {Object.keys(insights.bucketMedians).length > 0 && (
        <section className="sheet sheet-pad">
          <h2 className="paper-h2">
            {n} Green Fees &amp; Price Guide
          </h2>
          <div className="tiles mt-3">
            {(Object.entries(insights.bucketMedians) as Array<
              [keyof typeof BUCKET_LABEL, number]
            >).map(([bucket, med]) => (
              <div key={bucket} className="tile">
                <div className="tile-k">
                  {/* "Morning (before 11am)": the window goes on its own
                      line in sentence case; the text is unchanged. */}
                  {BUCKET_LABEL[bucket].split(" (")[0]}
                  {BUCKET_LABEL[bucket].includes(" (") && (
                    <small>
                      {" ("}
                      {BUCKET_LABEL[bucket].split(" (").slice(1).join(" (")}
                    </small>
                  )}
                </div>
                <div className="tile-v">~{formatPrice(med)}</div>
              </div>
            ))}
          </div>
          <p className="paper-p mt-3">
            {insights.cheapestBucket && (
              <>
                The cheapest window at {n} is typically{" "}
                <strong>
                  {BUCKET_SHORT[insights.cheapestBucket.bucket]} at ~
                  {formatPrice(insights.cheapestBucket.median)}
                </strong>
                .{" "}
              </>
            )}
            {insights.weekdayRange && insights.weekendRange && (
              <>
                Weekday rounds run{" "}
                {formatPriceRange(
                  insights.weekdayRange[0],
                  insights.weekdayRange[1],
                )}{" "}
                vs{" "}
                {formatPriceRange(
                  insights.weekendRange[0],
                  insights.weekendRange[1],
                )}{" "}
                on weekends.{" "}
              </>
            )}
            Open times span {insights.daysWithTimes} of the next {windowDays} days
            {insights.foursomeCount > 0 && (
              <>
                , including {insights.foursomeCount}{" "}
                {insights.foursomeCount === 1 ? "slot" : "slots"} with room for
                a foursome
              </>
            )}
            . Figures reflect availability as of this page&apos;s last
            refresh.
          </p>
        </section>
      )}

      {/* Static course facts (booking rules, address, phone, official
          links). Above the empty state when nothing is open; here otherwise. */}
      {openCount > 0 && <CourseFacts course={course} />}

      {/* Internal links: siblings + browse all */}
      <div className="sheet sheet-pad space-y-5">
      {siblings.length > 0 && (
        <section className="space-y-3">
          <h2 className="paper-h2">
            More {areaHeading} courses
          </h2>
          <ul className="flex flex-wrap gap-2">
            {siblings.map((c) => (
              <li key={c.slug}>
                <Link
                  href={`/course/${c.slug}`}
                  prefetch={false}
                  className="inline-flex min-h-[44px] items-center rounded-sm border-2 border-black bg-white px-3 py-1.5 text-[15px] font-semibold leading-tight text-black transition-colors hover:bg-cream-dark"
                >
                  {courseDisplayName(c)}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="flex flex-wrap gap-x-5 gap-y-4 text-[15px]">
        <Link
          href="/courses"
          prefetch={false}
          className="paper-link"
        >
          All courses
        </Link>
        {regionPage && (
          <Link
            href={`/tee-times/${regionPage}`}
            prefetch={false}
            className="paper-link"
          >
            {regionLabel(course.region)} tee times
          </Link>
        )}
        {course.slug.startsWith("torrey-pines-") && (
          <Link
            href="/torrey-pines-tee-times"
            prefetch={false}
            className="paper-link"
          >
            Torrey Pines booking guide
          </Link>
        )}
        {(course.region === "nc" || course.region === "tv") && (
          <Link
            href="/north-county-san-diego-golf-courses"
            prefetch={false}
            className="paper-link"
          >
            North County golf courses by city
          </Link>
        )}
        {isShortFormat(course) && course.region !== "tv" && (
          <Link
            href="/par-3-golf-san-diego"
            prefetch={false}
            className="paper-link"
          >
            Par-3 and short courses
          </Link>
        )}
        <Link
          href="/"
          prefetch={false}
          className="paper-link"
        >
          Full tee sheet
        </Link>
      </div>
      </div>
    </div>
  );
}
