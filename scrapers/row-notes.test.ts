import { test } from "node:test";
import assert from "node:assert/strict";
import { dayCommonNotes, listSpansAreas } from "../lib/row-notes.js";
import { cleanCourseName, shortCourseName } from "../lib/format.js";
import { bookingUrlIsGeneric, teeShareText, teeTimeParts } from "../lib/share.js";
import type { TeeTimeRow } from "../lib/supabase-server.js";

function row(over: Partial<TeeTimeRow> = {}): TeeTimeRow {
  return {
    tee_time_at: "2026-12-05T15:00:00Z",
    players_avail: 4,
    players_min: 1,
    price_cents: 4500,
    booking_url: "https://example.test/book",
    holes: 18,
    resident_only: false,
    courses: { slug: "reidy-creek", name: "Reidy Creek" },
    ...over,
  };
}

test("a note every row shares is said once; a row that differs keeps its own", () => {
  const resident = [
    row({ resident_only: true, price_cents: null, courses: { slug: "torrey-pines-south", name: "Torrey Pines — South" } }),
    row({ resident_only: true, price_cents: null, tee_time_at: "2026-12-05T16:00:00Z", courses: { slug: "torrey-pines-south", name: "Torrey Pines — South" } }),
  ];
  const all = dayCommonNotes(resident);
  assert.equal(all.text, "All times: Resident ID Card required");
  assert.equal(all.omit.resident, true);
  assert.equal("pab" in all.omit, false, "the price cell is never emptied");
  assert.ok(!/\$\d/.test(all.text ?? ""), "no dollar figure for resident-only rows");

  const mixed = dayCommonNotes([...resident, row()]);
  assert.equal(mixed.text, null);
  assert.ok(!mixed.omit.resident);

  const nine = dayCommonNotes([row({ holes: 9 }), row({ holes: 9, tee_time_at: "2026-12-05T17:00:00Z" })]);
  assert.equal(nine.text, "All times: 9 holes");

  // One row: nothing to hoist.
  assert.equal(dayCommonNotes([row({ holes: 9 })]).text, null);
});

test("the area tag is decided for the whole list, not per day", () => {
  // Same area everywhere (a region page): no tag.
  assert.equal(listSpansAreas([row(), row({ courses: { slug: "dos-osos", name: "Dos Osos" } })]), false);
  // A single row says nothing about the rest of the page.
  assert.equal(listSpansAreas([row()]), false);
  assert.equal(listSpansAreas([]), false);
  // Two areas anywhere in the list: every row keeps its tag.
  assert.equal(listSpansAreas([row(), row({ courses: { slug: "balboa-park", name: "Balboa Park GC" } })]), true);
  // dayCommonNotes no longer decides the area.
  const sameArea = dayCommonNotes([row(), row({ courses: { slug: "dos-osos", name: "Dos Osos" } })]);
  assert.equal(sameArea.text, null);
  assert.equal("area" in sameArea.omit, false);
});

test("course names display without an em-dash", () => {
  assert.equal(cleanCourseName("Singing Hills — Willow Glen (Sycuan)"), "Singing Hills Willow Glen (Sycuan)");
  assert.equal(cleanCourseName("Admiral Baker — North"), "Admiral Baker North");
  assert.equal(shortCourseName("Torrey Pines — South"), "Torrey Pines South");
  assert.equal(shortCourseName("Rams Hill Golf Club"), "Rams Hill");
});

test("Book links that land on a search page are told apart from deep links", () => {
  assert.equal(bookingUrlIsGeneric("https://foreupsoftware.com/index.php/booking/19347/1468#/teetimes"), true);
  assert.equal(bookingUrlIsGeneric("https://jcgpub29.cps.golf/onlineresweb/search-teetime"), true);
  assert.equal(bookingUrlIsGeneric("https://reidycreek.totaleintegrated.net/web/tee-times"), true);
  assert.equal(bookingUrlIsGeneric("https://www.golfnow.com/tee-times/facility/171/tee-time/-1001277776"), false);
  assert.equal(bookingUrlIsGeneric("https://rams-hill-golf-club.book.teeitup.com/?date=2026-12-09"), false);
  assert.equal(bookingUrlIsGeneric("https://arrowood.golfdistrict.com/F0B2?dateType=custom&date=2026-12-09"), false);
});

test("share text is unchanged by the parts refactor", () => {
  const t = teeShareText({
    teeTimeAt: "2026-12-04T21:20:00Z",
    courseName: "Reidy Creek",
    priceCents: 3600,
    playersAvail: 4,
  });
  assert.equal(t, "Fri, Dec 4, 1:20 PM at Reidy Creek, $36, 4 spots. In?");
  const r = teeShareText({
    teeTimeAt: "2026-12-04T21:20:00Z",
    courseName: "Torrey Pines — South",
    priceCents: 9000,
    playersAvail: 1,
    residentOnly: true,
  });
  assert.equal(r, "Fri, Dec 4, 1:20 PM at Torrey Pines South, price at booking (Resident ID Card required), 1 spot. In?");
  assert.equal(
    teeTimeParts({ teeTimeAt: "2026-12-04T21:20:00Z", priceCents: 9000, playersAvail: 2, residentOnly: true }).price,
    "price at booking",
  );
});
