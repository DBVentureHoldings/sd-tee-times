import Link from "next/link";
import {
  dayKey,
  formatPrice,
  formatTime,
  isPrimeTeeTime,
  shortCourseName,
  teeTimeBucket,
  teeTimeWeekday,
} from "@/lib/format";
import { getDealInfo, type DealBaselines } from "@/lib/deals";
import { SHORT_SLUGS, courseAreaLabel, coursePlayerFee } from "@/lib/courses";
import { bookingUrlIsGeneric, teeShareText, teeTimeParts } from "@/lib/share";
import type { TeeTimeRow } from "@/lib/supabase-server";
import {
  dayCommonNotes,
  listSpansAreas,
  type HoistedNotes,
} from "@/lib/row-notes";

export { dayCommonNotes, listSpansAreas };

/** "weekend" / "weekday" and morning / midday / twilight, for analytics. */
function bookWhen(iso: string): { day: string; time: string } {
  const d = new Date(iso);
  const wd = teeTimeWeekday(d);
  const b = teeTimeBucket(d);
  return {
    day: wd === 0 || wd === 6 ? "weekend" : "weekday",
    time: b === "evening" ? "twilight" : b,
  };
}

/** The heading line for a day's shared notes (see dayCommonNotes). */
export function DayNote({ text }: { text: string | null }) {
  if (!text) return null;
  return <p className="day-note">{text}</p>;
}

/**
 * The TIME | COURSE | PRICE strip that sits directly above a <ul> of
 * TeeTimeRowItem rows. Decorative (the rows read fine without it), so it is
 * hidden from assistive tech. Pass `middle` on single-course lists, where the
 * middle column is not a course name.
 */
export function TeeColHead({ middle = "Course" }: { middle?: string }) {
  return (
    <div className="tee-colhead" aria-hidden="true">
      <span>Time</span>
      <span>{middle}</span>
      <span>Price</span>
    </div>
  );
}

/**
 * A single tee-time list row (an <li>), drawn as a scoreboard line:
 * TIME | COURSE | PRICE + Book. Shared by the homepage list and the
 * per-course SEO pages. Shows time, course, price (cloud round a deal price,
 * with the usual price struck through), spots, and a Book button that links
 * to the course's own booking page. Styles: the "tee sheet rows" block in
 * app/globals.css.
 *
 * Set `hideCourseName` on pages that already scope to one course (the course
 * landing pages) so the row doesn't repeat the course name on every line; the
 * middle column then carries only the spots and markers.
 */
export function TeeTimeRowItem({
  row,
  baselines,
  hideCourseName = false,
  share = false,
  showArea = !hideCourseName,
  omit = {},
}: {
  row: TeeTimeRow;
  baselines?: DealBaselines;
  hideCourseName?: boolean;
  /**
   * Area tag ("North County") as the first item of the meta line. On by
   * default for multi-course lists; never on single-course pages. Lists
   * decide it once for all their rows with listSpansAreas, so a region page
   * or a single-area filter shows none and a mixed list shows it on every row.
   */
  showArea?: boolean;
  /** Notes the day heading already states (dayCommonNotes). */
  omit?: HoistedNotes;
  /**
   * Add a small share button to the middle cell. No client JS per row: the
   * button only carries data-share-* attributes, and one delegated listener
   * (app/ShareRows.tsx, mounted once by the page) does the sharing. Pages
   * that set this must render <ShareRows />. Course pages only for now: the
   * homepage renders ~150 rows and the extra markup is not worth it there.
   */
  share?: boolean;
}) {
  const time = new Date(row.tee_time_at);
  const viable = row.players_avail >= 2;
  const courseName = row.courses?.name ?? "Unknown course";
  const shortName = shortCourseName(courseName);
  // Bookable only with a City of San Diego Resident ID Card. The row says so
  // and shows no dollar figure; it never says the reader is a resident.
  const residentOnly = row.resident_only === true;
  const deal =
    baselines && !residentOnly ? getDealInfo(row, baselines) : { isDeal: false };
  // A fee the booking page adds per player at checkout (Coronado's advance
  // fee, the city's booking fee on Balboa times 8 or more days out). Shown
  // beside the price; the price stays what the course lists. No tooltip: it
  // would repeat on every row, and the course page explains the fee once.
  // Left off a resident-only row: the fee is not the same for a cardholder.
  const playerFee = residentOnly
    ? undefined
    : coursePlayerFee(row.courses?.slug, row.tee_time_at);
  // Prime, exactly as the Prime tab and the FAQ define it (isPrimeRow in
  // HomeView.tsx): Fri/Sat/Sun 7 to 11 AM with room for two, at a course
  // that is not a short course, and not a resident-only time.
  const slug = row.courses?.slug;
  const prime =
    !residentOnly &&
    Boolean(slug) &&
    !SHORT_SLUGS.has(slug as string) &&
    isPrimeTeeTime(time, row.players_avail);
  // "6:52 AM" -> clock + meridiem, set on two lines in the time cell.
  const timeLabel = formatTime(time);
  const [clock, meridiem] = timeLabel.split(/\s+/);
  const price = formatPrice(row.price_cents);
  const when = bookWhen(row.tee_time_at);
  const area = courseAreaLabel(row.courses?.slug);
  // What the Book notice (app/BookToast.tsx) reads back after the click.
  const parts = teeTimeParts({
    teeTimeAt: row.tee_time_at,
    priceCents: row.price_cents,
    playersAvail: row.players_avail,
    residentOnly,
  });

  return (
    <li
      // Freshness hides the row once this instant has passed (cached pages).
      data-tee={time.getTime()}
      className={
        "tee-row data-[tee-past]:hidden" +
        (viable ? "" : " tee-thin") +
        (hideCourseName ? " tee-solo" : "")
      }
    >
      <div className="tee-t">
        <b>{clock}</b> <span>{meridiem}</span>
      </div>
      <div className={share && slug ? "tee-c tee-c-sh" : "tee-c"}>
        {!hideCourseName && (
          // The red first letter is CSS (::first-letter), so the link text
          // stays one plain string for screen readers and crawlers.
          <div className="tee-name">
            {/* Course name links to its landing page — the crawl path from the
                busiest page to all 38 course pages (and a handy detail view). */}
            {row.courses?.slug ? (
              <Link href={`/course/${row.courses.slug}`} prefetch={false}>
                {shortName}
              </Link>
            ) : (
              <span>{shortName}</span>
            )}
          </div>
        )}
        <div className="tee-meta">
          {showArea && area !== "Other" && (
            <span className="tee-area">{area}</span>
          )}
          {viable ? (
            <span className="tabular-nums">
              {row.players_avail}{" "}
              {row.players_avail === 1 ? "spot" : "spots"}
            </span>
          ) : (
            <span className="tag tag-dash tabular-nums">
              {row.players_avail}{" "}
              {row.players_avail === 1 ? "spot" : "spots"}
            </span>
          )}
          {row.holes === 9 && !omit.holes9 && (
            <span className="tag tag-green">9 holes</span>
          )}
          {row.players_min > 1 && !omit.minPlayers && (
            <span
              className="tag tag-red"
              title={`This course requires at least ${row.players_min} players to book this slot. Solo bookings are blocked.`}
            >
              min {row.players_min}
            </span>
          )}
          {deal.isDeal && (
            <span
              className="mark-hl"
              title={`Usually ${formatPrice(deal.usualCents)} at this time of day: ${deal.percentOff}% off`}
            >
              {deal.percentOff}% off
            </span>
          )}
          {deal.isDeal && deal.usualCents != null && (
            <span className="font-semibold tabular-nums">
              was <s>{formatPrice(deal.usualCents)}</s>
            </span>
          )}
          {prime && (
            <>
              <span className="tag tag-blue">Prime time</span>
              <svg className="tee-ros" aria-hidden="true">
                <use href="#cg-rosette" />
              </svg>
            </>
          )}
        </div>
        {playerFee && !omit.fee && (
          <p className="tee-fee">
            +${playerFee.amount}/player {playerFee.label}
          </p>
        )}
        {residentOnly && !omit.resident && (
          <p className="tee-resid">
            <svg aria-hidden="true">
              <use href="#cg-id" />
            </svg>
            Resident ID Card required
          </p>
        )}
        {share && slug && (
          <button
            type="button"
            className="tee-share"
            aria-label="Share this tee time"
            title="Share this tee time"
            data-share={teeShareText({
              teeTimeAt: row.tee_time_at,
              courseName: shortName,
              priceCents: row.price_cents,
              playersAvail: row.players_avail,
              residentOnly,
            })}
            data-share-course={slug}
            data-share-day={dayKey(time)}
          >
            <svg aria-hidden="true">
              <use href="#cg-share" />
            </svg>
          </button>
        )}
      </div>
      <div className="tee-p">
        {/* No figure from the course's booking site (resident-only rows, and
            sites that list times without prices, like Admiral Baker's Navy
            WebTrac): say where the price is instead of a bare dash. */}
        {residentOnly || row.price_cents == null ? (
          <span className="tee-pab">Price at booking</span>
        ) : deal.isDeal ? (
          <span
            className={
              "tee-price tee-cloud" + (price.length > 4 ? " tee-price-sm" : "")
            }
          >
            <svg aria-hidden="true">
              <use href="#cg-cloud" />
            </svg>
            <em>{price}</em>
          </span>
        ) : (
          <span
            className={"tee-price" + (price.length > 5 ? " tee-price-sm" : "")}
          >
            {price}
          </span>
        )}
        <a
          href={row.booking_url}
          data-book
          data-track="Book"
          data-track-course={row.courses?.slug ?? "unknown"}
          data-track-area={courseAreaLabel(row.courses?.slug)}
          data-track2="Book time"
          data-track2-day={when.day}
          data-track2-time={when.time}
          data-book-course={shortName}
          data-book-when={parts.when}
          data-book-price={parts.price}
          data-book-spots={parts.spots}
          data-book-resident={residentOnly || undefined}
          data-book-pick={bookingUrlIsGeneric(row.booking_url) || undefined}
          data-book-slug={slug}
          data-book-day={dayKey(time)}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={
            hideCourseName
              ? `Book ${timeLabel}, opens the course's booking site in a new tab`
              : `Book ${shortName} at ${timeLabel}, opens the course's booking site in a new tab`
          }
          className="tee-book"
        >
          Book
          <svg aria-hidden="true">
            <use href="#cg-out" />
          </svg>
        </a>
      </div>
    </li>
  );
}
