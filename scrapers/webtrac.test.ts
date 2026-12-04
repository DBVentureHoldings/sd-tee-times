/**
 * WebTrac tee sheet parsing (Admiral Baker North/South on Navy MWR WebTrac).
 *
 * The fixture rows are trimmed from the live search page as of Dec 2026, where
 * every cell starts with a hidden "mobile-column-header" label. Before the fix
 * the label leaked into the cell text ("Time 1:39 pm") and every row was
 * dropped, so the scraper reported success with 0 times for weeks.
 *
 * Pure functions only: no network, no database. Run with `npm test`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTeeSheet, teeSheetProblem } from "./webtrac.js";

const H = (label: string) =>
  `<span class="mobile-column-header" aria-hidden="true">${label}</span>`;

function row(opts: {
  time: string;
  date: string;
  course: string;
  open: number;
  bookable: boolean;
}): string {
  const action = opts.bookable
    ? `<a class="button success cart-button" href="#" role="button" aria-label="Add To Cart - ${opts.time} ${opts.course}"><span class="button-icon"></span><span class="button-label">Add To Cart</span></a>`
    : `<a class="button error cart-button" href="#" role="button" aria-label="${opts.time} ${opts.course} is unavailable"><span class="button-icon"></span><span class="button-label">Unavailable</span></a>`;
  const slots = Array.from({ length: 4 }, (_, i) =>
    i < opts.open
      ? `<span class="nowrap itemstatus itemstatus--available">Available</span>`
      : `<span class="nowrap itemstatus itemstatus--unavailable">Booked</span>`,
  ).join("");
  return `<tr >
<td class="label-cell button-cell--cart">${H("Item Action")}${action}</td>
<td class="label-cell">${H("Time")} ${opts.time}</td>
<td class="label-cell">${H("Date")}${opts.date}</td>
<td class="label-cell">${H("Holes")}18 (Front)</td>
<td class="label-cell">${H("Course")}${opts.course}</td>
<td class="label-cell">${H("Open Slots")}${opts.open}</td>
<td class="label-cell">${H("Available Slots")}${slots}</td>
</tr>`;
}

const html = `<table id="grwebsearch_output_table"><thead><tr><th>Item Action</th><th>Time</th><th>Date</th><th>Holes</th><th>Course</th><th>Open Slots</th><th>Available Slots</th></tr></thead><tbody>
${row({ time: "6:00 am", date: "12/07/2026", course: "Admiral Baker South", open: 0, bookable: false })}
${row({ time: "1:39 pm", date: "12/07/2026", course: "Admiral Baker South", open: 4, bookable: true })}
${row({ time: "1:48 pm", date: "12/07/2026", course: "Admiral Baker South", open: 2, bookable: true })}
${row({ time: "1:57 pm", date: "12/07/2026", course: "Admiral Baker North", open: 4, bookable: true })}
</tbody></table>`;

const BOOK = "https://example.test/book";

test("reads times through the hidden mobile column labels", () => {
  const out = parseTeeSheet(html, "Admiral Baker South", BOOK);
  assert.equal(out.length, 2);
  // 1:39 pm Pacific on Dec 7 (PST, UTC-8) is 21:39 UTC.
  assert.equal(out[0].teeTimeAt.toISOString(), "2026-12-07T21:39:00.000Z");
  assert.equal(out[0].holes, 18);
  assert.equal(out[0].bookingUrl, BOOK);
  assert.equal(out[0].priceCents, undefined);
});

test("uses the Open Slots number and skips closed or full rows", () => {
  const out = parseTeeSheet(html, "Admiral Baker South", BOOK);
  assert.deepEqual(
    out.map((t) => t.playersAvail),
    [4, 2],
  );
});

test("course filter keeps only the requested course", () => {
  const north = parseTeeSheet(html, "Admiral Baker North", BOOK);
  assert.equal(north.length, 1);
  assert.equal(north[0].teeTimeAt.toISOString(), "2026-12-07T21:57:00.000Z");
});

test("guard: a readable page, a closed day and an empty table are not problems", () => {
  assert.equal(teeSheetProblem(html, "Admiral Baker South"), null);
  const closedDay = `<table id="grwebsearch_output_table"><tbody>${row({ time: "6:00 am", date: "12/07/2026", course: "Admiral Baker South", open: 0, bookable: false })}</tbody></table>`;
  assert.equal(teeSheetProblem(closedDay, "Admiral Baker South"), null);
  const empty = `<table id="grwebsearch_output_table"><tbody></tbody></table>`;
  assert.equal(teeSheetProblem(empty, "Admiral Baker South"), null);
  assert.equal(teeSheetProblem("<html>no results</html>", "Admiral Baker South"), null);
});

test("guard: rows we can't read, or a course name that matches nothing, fail loudly", () => {
  // Simulate the next layout change: a label the parser doesn't strip.
  const unreadable = html.replace(/mobile-column-header/g, "new-header-class");
  assert.equal(parseTeeSheet(unreadable, "Admiral Baker South", BOOK).length, 0);
  assert.match(teeSheetProblem(unreadable, "Admiral Baker South") ?? "", /0 could be read/);
  assert.match(teeSheetProblem(html, "Admiral Baker East") ?? "", /none match course filter/);
});
