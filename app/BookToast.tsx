"use client";

import { useEffect, useRef, useState } from "react";
import { track } from "@vercel/analytics";
import {
  courseShareUrl,
  shareOrCopy,
  teeShareTextFromParts,
} from "@/lib/share";

/**
 * "Look for this time" notice after a Book tap. One document-level click
 * listener for every Book link ([data-book]: tee rows and Today's Drops
 * cards), mounted once in the root layout, so the rows stay server-rendered
 * markup with data attributes and no per-row client code.
 *
 * The link reads back what it carries (set in TeeTimeRowItem / DropCard):
 *   data-book-course    "Reidy Creek"
 *   data-book-when      "Fri, Dec 4, 1:20 PM" (absolute, Pacific)
 *   data-book-price     "$36" or "price at booking"
 *   data-book-spots     "4 spots"
 *   data-book-resident  present on resident-only times
 *   data-book-pick      present when the link lands on a search page
 *   data-book-slug / data-book-day   for the share link
 *
 * Never delays the navigation: no preventDefault, state is set after the
 * browser has the click. Book opens a new tab, so the notice waits: its 12
 * second timer only runs while this tab is visible, and restarts when the
 * visitor comes back.
 */
interface Notice {
  key: number;
  text: string;
  course: string;
  when: string;
  price: string;
  spots: string;
  slug?: string;
  day?: string;
}

const SHOW_MS = 12_000;

export function BookToast() {
  const [notice, setNotice] = useState<Notice | null>(null);
  const [note, setNote] = useState("");
  const [bottom, setBottom] = useState(16);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest<HTMLElement>(
        "a[data-book]",
      );
      if (!a) return;
      const d = a.dataset;
      const course = d.bookCourse;
      const when = d.bookWhen;
      if (!course || !when) return;
      const resident = d.bookResident != null;
      const price = resident ? "price at booking" : (d.bookPrice ?? "price at booking");
      const spots = d.bookSpots ?? "";
      const look = [when, price, spots].filter(Boolean).join(", ");
      let text = `Opened ${course}'s booking page. Look for ${look}.`;
      if (resident) text += " Resident ID Card required.";
      if (d.bookPick != null) text += " Pick the date, then the time.";
      if (price !== "price at booking") text += " Their total may add booking fees.";
      setNote("");
      setNotice({
        key: Date.now(),
        text,
        course,
        when,
        price: resident ? "price at booking (Resident ID Card required)" : price,
        spots,
        slug: d.bookSlug,
        day: d.bookDay,
      });
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);

  // Sit above the email bar when it is showing (PrimeAlertBar pads the
  // body). Followed while the notice is up, so opening or closing the bar
  // moves the notice with it.
  useEffect(() => {
    if (!notice) return;
    const place = () => {
      const pad = parseInt(document.body.style.paddingBottom || "0", 10) || 0;
      setBottom(pad + 16);
    };
    place();
    const mo = new MutationObserver(place);
    mo.observe(document.body, { attributes: true, attributeFilter: ["style"] });
    return () => mo.disconnect();
  }, [notice]);

  // Auto-hide after 12 visible seconds.
  useEffect(() => {
    if (!notice) return;
    const clear = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
    };
    const arm = () => {
      clear();
      if (document.visibilityState === "visible") {
        timer.current = setTimeout(() => setNotice(null), SHOW_MS);
      }
    };
    arm();
    document.addEventListener("visibilitychange", arm);
    return () => {
      clear();
      document.removeEventListener("visibilitychange", arm);
    };
  }, [notice]);

  async function onShare() {
    if (!notice?.slug) return;
    track("Share", { from: "book-toast", course: notice.slug });
    const result = await shareOrCopy({
      title: "SD Tee Times",
      text: teeShareTextFromParts({
        when: notice.when,
        courseName: notice.course,
        price: notice.price,
        spots: notice.spots,
      }),
      url: courseShareUrl(notice.slug, notice.day ?? null, "book-toast"),
    });
    if (result === "copied") setNote("Link copied");
    else if (result === "failed") setNote("Could not copy the link");
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="book-toast-wrap"
      style={{ bottom }}
    >
      {notice && (
        <div key={notice.key} className="book-toast">
          <p className="book-toast-t">{notice.text}</p>
          <div className="book-toast-a">
            {notice.slug && (
              <button type="button" className="book-toast-share" onClick={onShare}>
                <svg aria-hidden="true">
                  <use href="#cg-share" />
                </svg>
                Send to your group
              </button>
            )}
            {note && <span className="book-toast-n">{note}</span>}
            <button
              type="button"
              className="book-toast-x"
              aria-label="Dismiss"
              onClick={() => setNotice(null)}
            >
              <span aria-hidden="true">×</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
