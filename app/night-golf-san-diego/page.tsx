import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  fetchCourseTeeTimes,
  fetchLastScrapeAt,
} from "@/lib/supabase-server";
import { buildDealBaselines } from "@/lib/deals";
import { formatPrice, teeTimeBucket } from "@/lib/format";
import {
  courseDisplayName,
  currentNightFees,
  getCourse,
} from "@/lib/courses";
import { breadcrumbLd, pageMeta } from "@/lib/seo";
import { DayGroupedList, UpdatedStamp } from "@/app/DayGroupedList";
import { Freshness } from "@/app/Freshness";
import { NightGolfFacts } from "@/app/CourseFacts";

/**
 * /night-golf-san-diego: Mission Bay's night golf, for "night golf San
 * Diego". Static + ISR, no searchParams.
 *
 * Every fact on the page comes from `facts.nightGolf` on the mission-bay
 * entry in scrapers/courses.json, which was read from the city's Mission Bay
 * page and carries its own sourceUrl + checkedOn. Nothing else about night
 * golf is stated here.
 *
 * The times list is our own data: Mission Bay rows from 3 PM on (the same
 * evening bucket /twilight uses), capped like /twilight. One course's rows,
 * so a regeneration is a small query, not a full-sheet scan.
 */

// Same ISR window as /twilight. Must stay a literal.
export const revalidate = 7200;

const SLUG = "mission-bay";
const PATH = "/night-golf-san-diego";
const TITLE = "Night Golf in San Diego: Mission Bay Under the Lights";
const CRUMB = "Night Golf";
const DESCRIPTION =
  "Night golf in San Diego at Mission Bay Golf Course: the lit front nine, tee times until 7:30 PM, lights until 9:15 PM, nine-hole rates, and open evening tee times.";

export const metadata: Metadata = {
  ...pageMeta({ title: TITLE, description: DESCRIPTION, path: PATH }),
  // 53 characters: skip the " | SD Tee Times" suffix.
  title: { absolute: TITLE },
};

const h2 = "paper-h2";
const p = "paper-p";
const link = "paper-link";

export default async function NightGolfPage() {
  const course = getCourse(SLUG);
  const night = course?.facts?.nightGolf;
  if (!course || !night) notFound();
  const name = courseDisplayName(course);

  // Deliberately not caught: a failed regeneration keeps the last good page.
  const [allRows, lastScrape] = await Promise.all([
    fetchCourseTeeTimes(SLUG),
    fetchLastScrapeAt(),
  ]);
  const rows = allRows.filter(
    (r) => teeTimeBucket(new Date(r.tee_time_at)) === "evening",
  );
  const baselines = buildDealBaselines(allRows);
  const prices = rows
    .filter((r) => !r.resident_only)
    .map((r) => r.price_cents)
    .filter((c): c is number => typeof c === "number" && c > 0)
    .sort((a, b) => a - b);
  const cheapest = prices[0];
  const fees = currentNightFees(course);

  const jsonLd = breadcrumbLd([
    { name: "Home", path: "/" },
    { name: CRUMB, path: PATH },
  ]);

  return (
    <div className="space-y-6">
      <Freshness generatedAt={Date.now()} staleAfterSec={revalidate} />
      <div className="sheet sheet-pad sheet-pinned space-y-6">
        <i className="pin" aria-hidden="true" />
        <i className="pin pin-r" aria-hidden="true" />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
        />
        <nav className="crumb">
          <Link href="/" prefetch={false} className="hover:text-brand">
            Home
          </Link>
          <span>/</span>
          <span className="text-neutral-700">{CRUMB}</span>
        </nav>

        <header className="space-y-2">
          <h1 className="paper-h1">Night Golf in San Diego</h1>
          <p className={p}>
            <Link href={`/course/${SLUG}`} prefetch={false} className={link}>
              {name}
            </Link>{" "}
            in Pacific Beach runs night golf under lights. The City of San
            Diego, which runs the course, says evening rounds continue on the
            fully lit front nine.
          </p>
          <p className={p}>
            Below are the details from the city&apos;s Mission Bay page, then
            the evening tee times we last saw. For late-afternoon rounds at
            other courses, see{" "}
            <Link href="/twilight" prefetch={false} className={link}>
              twilight golf in San Diego
            </Link>
            .
          </p>
        </header>

        <section className="space-y-3">
          <h2 className={h2}>Mission Bay night golf: the details</h2>
          <NightGolfFacts night={night} fees={fees} heading={false} />
        </section>
      </div>

      {rows.length > 0 ? (
        <>
          <div className="sheet sheet-flat sheet-pad">
            <h2 className={h2}>Evening tee times at Mission Bay</h2>
            <p className={`${p} mt-2`}>
              Open times from 3 PM on, as of the Updated line under the list
              {cheapest ? (
                <>
                  , from <strong>{formatPrice(cheapest)}</strong> (the
                  non-resident rate)
                </>
              ) : null}
              . Each Book button goes to the course&apos;s booking page.
            </p>
          </div>
          <DayGroupedList
            rows={rows}
            baselines={baselines}
            maxDays={3}
            hideCourseName
            liveForSec={revalidate}
            updatedAt={lastScrape}
            sheetQuery={`course=${SLUG}&time=evening`}
          />
        </>
      ) : (
        <div className="sheet sheet-pad space-y-2 text-center">
          <h2 className={h2}>Evening tee times</h2>
          <p className={`${p} mx-auto`}>
            Our tee sheet does not list Mission Bay&apos;s evening times yet.
            The{" "}
            <a
              href={course.bookingUrl}
              target="_blank"
              rel="noopener"
              className={link}
              data-track="Official link"
              data-track-course={SLUG}
              data-track-link="night-golf booking"
            >
              Mission Bay booking page
            </a>{" "}
            has them, and the{" "}
            <Link href={`/course/${SLUG}`} prefetch={false} className={link}>
              Mission Bay page
            </Link>{" "}
            shows the daytime times we track.
          </p>
          <UpdatedStamp at={lastScrape} />
        </div>
      )}

      <div className="sheet sheet-flat sheet-pad flex flex-wrap gap-x-5 gap-y-4 text-[15px]">
        <Link href={`/course/${SLUG}`} prefetch={false} className={link}>
          Mission Bay tee times
        </Link>
        <Link href="/twilight" prefetch={false} className={link}>
          Twilight golf
        </Link>
        <Link href="/par-3-golf-san-diego" prefetch={false} className={link}>
          Par-3 and short courses
        </Link>
        <Link href="/cheap-golf-san-diego" prefetch={false} className={link}>
          Cheap golf
        </Link>
        <Link href="/" prefetch={false} className={link}>
          Full San Diego tee sheet
        </Link>
      </div>
    </div>
  );
}
