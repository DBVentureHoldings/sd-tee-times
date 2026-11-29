import { SITE_URL } from "./site";
import { formatPrice, formatStamp } from "./format";

/**
 * Share links and share text. Every link points at a STATIC page:
 *
 *  - a tee time goes to its course page, /course/<slug>, which is
 *    prerendered (ISR) and never reads searchParams, so the utm query is
 *    served from the same cached copy. The "#d-YYYY-MM-DD" hash jumps to that
 *    day's group (ids set in DayGroupedList and the course page's "newest
 *    day" block). If the day has gone by, the page just opens at the top.
 *  - the site itself goes to the bare homepage with utm params only. The
 *    "/" -> /browse rewrite in next.config.ts matches only the four filter
 *    keys (day, view, course, time), so utm_* stays on the static page.
 *
 * Never build a share link to "/?day=..." or "/?course=...": those render on
 * demand and cost compute on every open.
 */

/** Anchor id for one day's group of tee rows on a course page. */
export function dayAnchorId(day: string): string {
  return `d-${day}`;
}

export function courseShareUrl(
  slug: string,
  day: string | null,
  campaign: "tee-row" | "drop",
): string {
  const q = `utm_source=share&utm_medium=groupchat&utm_campaign=${campaign}`;
  return `${SITE_URL}/course/${slug}?${q}${day ? `#${dayAnchorId(day)}` : ""}`;
}

export const SITE_SHARE_URL = `${SITE_URL}/?utm_source=share&utm_medium=referral&utm_campaign=signup-success`;

/**
 * "Sat, Nov 29, 7:10 AM at Balboa Park, $68, 4 spots. In?"
 *
 * The date is absolute, never "Today": the text is baked into a page cached
 * for hours and may be read days after it is sent. A resident-only row says
 * "price at booking" and that a Resident ID Card is required; it never says
 * or implies the recipient holds one.
 */
export function teeShareText(opts: {
  teeTimeAt: string;
  courseName: string;
  priceCents: number | null;
  playersAvail: number;
  residentOnly?: boolean;
}): string {
  const when = formatStamp(new Date(opts.teeTimeAt));
  const price = opts.residentOnly
    ? "price at booking (Resident ID Card required)"
    : opts.priceCents != null
      ? formatPrice(opts.priceCents)
      : "price at booking";
  const spots = `${opts.playersAvail} ${opts.playersAvail === 1 ? "spot" : "spots"}`;
  return `${when} at ${shareCourseName(opts.courseName)}, ${price}, ${spots}. In?`;
}

/**
 * Course names in courses.json use an em-dash for the variant
 * ("Torrey Pines — South"). Shared text is user-facing copy, which never
 * carries an em-dash, so "Torrey Pines — South" becomes "Torrey Pines South".
 */
export function shareCourseName(name: string): string {
  return name.replace(/\s*[\u2014\u2013]\s*/g, " ").trim();
}

export type ShareResult = "shared" | "copied" | "dismissed" | "failed";

/**
 * Native share sheet when the browser has one (most phones), otherwise copy
 * "text\nurl" to the clipboard, with a legacy textarea fallback. Browser
 * only.
 */
export async function shareOrCopy(data: {
  title: string;
  text: string;
  url: string;
}): Promise<ShareResult> {
  if (typeof navigator !== "undefined" && navigator.share) {
    try {
      await navigator.share(data);
      return "shared";
    } catch {
      // User dismissed the sheet.
      return "dismissed";
    }
  }
  const payload = `${data.text}\n${data.url}`;
  try {
    await navigator.clipboard.writeText(payload);
    return "copied";
  } catch {
    // Clipboard API blocked: select a temp textarea and copy.
    try {
      const ta = document.createElement("textarea");
      ta.value = payload;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok ? "copied" : "failed";
    } catch {
      return "failed";
    }
  }
}
