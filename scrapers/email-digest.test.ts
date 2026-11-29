/**
 * Weekly digest: the per-week dedupe key, one email per address across both
 * signup tables, the send-budget queue order, and the rendered email (no
 * donate link, utm on every site link, forward line, unsubscribe present).
 *
 * Pure functions only: no network, no database. Run with `npm test`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildDigestData,
  buildSectionA,
  buildSectionB,
  targetWeekend,
  type DigestRow,
} from "./_shared/email-select.js";
import { countMessages, mergeRecipients, orderForBudget } from "./_shared/email-recipients.js";
import { FORWARD_LINE, renderDigest, renderIntro } from "./_shared/email-templates.js";

const TOKEN = "00000000-0000-4000-8000-000000000000";

// ------------------------------------------------------------ dedupe key

test("every run in the same week shares one digest period (the weekend's Friday)", () => {
  // Thu 26 Nov 2026 22:00 UTC is the scheduled run (2pm PST).
  const scheduled = targetWeekend(new Date("2026-11-26T22:00:00Z"));
  assert.equal(scheduled.fridayKey, "2026-11-27");
  assert.equal(scheduled.thursdayKey, "2026-11-26");
  // A late duplicate cron (still Thursday in San Diego), a manual re-run on
  // Friday, Saturday or Sunday, and an early manual run on Monday: same key.
  for (const iso of [
    "2026-11-27T03:30:00Z", // Thu 7:30 PM PST
    "2026-11-27T18:00:00Z", // Fri
    "2026-11-28T20:00:00Z", // Sat
    "2026-11-30T05:00:00Z", // Sun 9 PM PST
    "2026-11-23T18:00:00Z", // Mon
  ]) {
    assert.equal(targetWeekend(new Date(iso)).fridayKey, "2026-11-27", iso);
  }
  // The next Monday moves on to the next weekend.
  assert.equal(targetWeekend(new Date("2026-11-30T18:00:00Z")).fridayKey, "2026-12-04");
});

// ------------------------------------------------------------ recipients

test("an address in both tables, with several course rows, is one recipient", () => {
  const map = mergeRecipients(
    [
      { email: "Pat@Example.com ", unsub_token: "tok-1" },
      { email: "sam@example.com", unsub_token: "tok-2" },
    ],
    [
      { email: "pat@example.com", course_slug: "balboa" },
      { email: "PAT@example.com", course_slug: "torrey-pines-south" },
      { email: "pat@example.com", course_slug: "balboa" },
      { email: "lee@example.com", course_slug: "riverwalk", unsub_token: "ca-1" },
      { email: "lee@example.com", course_slug: "twin-oaks", unsub_token: "ca-2" },
      { email: "pat@example.com", course_slug: "aviara", unsub_token: "ca-3" },
      { email: "  ", course_slug: "riverwalk" },
    ],
  );
  assert.deepEqual([...map.keys()].sort(), ["lee@example.com", "pat@example.com", "sam@example.com"]);
  assert.deepEqual(map.get("pat@example.com"), {
    email: "pat@example.com",
    token: "tok-1",
    picks: ["balboa", "torrey-pines-south", "aviara"],
  });
  assert.deepEqual(map.get("sam@example.com")?.picks, []);
  // course_alerts only: still on the list, using its oldest course_alerts
  // token (no subscribers row is written).
  assert.deepEqual(map.get("lee@example.com"), {
    email: "lee@example.com",
    token: "ca-1",
    picks: ["riverwalk", "twin-oaks"],
  });
});

test("whoever missed last week's digest goes to the front of the queue", () => {
  const r = (email: string) => ({ email, token: "t", picks: [] });
  const order = orderForBudget(
    [r("a@x.com"), r("b@x.com"), r("c@x.com"), r("d@x.com")],
    new Set(["a@x.com", "c@x.com"]),
  );
  assert.deepEqual(order.map((x) => x.email), ["b@x.com", "d@x.com", "a@x.com", "c@x.com"]);
});

test("a digest and the intro row it claimed count as one message", () => {
  assert.equal(
    countMessages([{ resend_id: "m1" }, { resend_id: "m1" }, { resend_id: "m2" }, { resend_id: null }]),
    3,
  );
});

// ------------------------------------------------------------ render

function row(slug: string, iso: string, price: number | null, spots = 4): DigestRow {
  return {
    tee_time_at: iso,
    players_avail: spots,
    players_min: 1,
    price_cents: price,
    booking_url: "https://example.com/book",
    holes: 18,
    resident_only: false,
    scraped_at: "2026-11-26T21:30:00Z",
    courses: { slug, name: slug },
  } as unknown as DigestRow;
}

test("the digest has the forward line, utm on every site link, and no donate link", () => {
  const now = new Date("2026-11-26T22:00:00Z");
  const data = buildDigestData(
    [
      row("riverwalk", "2026-11-28T16:30:00Z", 9900), // Sat 8:30 AM
      row("balboa-park", "2026-11-29T16:40:00Z", 6500),
      row("twin-oaks", "2026-11-28T16:20:00Z", 8000),
    ],
    now,
  );
  const campaign = `digest-${data.weekend.thursdayKey}`;
  assert.equal(campaign, "digest-2026-11-26");
  for (const picks of [[], ["riverwalk"], ["riverwalk", "balboa-park", "twin-oaks"]]) {
    const sectionA = buildSectionA(data, picks, campaign);
    const sectionB = buildSectionB(data, new Set(picks), sectionA.rowCount, campaign);
    const e = renderDigest({
      token: TOKEN,
      rangeLabel: "Nov 27 to 29",
      campaign,
      sectionA,
      sectionB,
      asOf: "Thursday 2:00 PM",
      firstEmail: picks.length === 0,
    });
    assert.ok(e.html.includes(FORWARD_LINE) && e.text.includes(FORWARD_LINE));
    assert.doesNotMatch(`${e.html}${e.text}`, /donat|ko-fi/i);
    assert.ok(e.text.includes(`/unsubscribe?t=${TOKEN}`));
    const links = `${e.html.replace(/&amp;/g, "&")}\n${e.text}`.match(/https:\/\/sdteetimes\.golf[^\s"'<>)]*/g) ?? [];
    assert.ok(links.length > 3);
    for (const u of links) {
      if (/\/unsubscribe\?/.test(u)) continue;
      assert.match(u, /utm_source=email&utm_medium=email&utm_campaign=digest-2026-11-26/, u);
    }
  }
});

test("a picked course with nothing open says so and links its course page", () => {
  const now = new Date("2026-11-26T22:00:00Z");
  // Fresh data for twin-oaks, but only for a weekday: nothing this weekend.
  const data = buildDigestData(
    [row("twin-oaks", "2026-12-01T16:20:00Z", 8000), row("balboa-park", "2026-11-29T16:40:00Z", 6500)],
    now,
  );
  const sectionA = buildSectionA(data, ["twin-oaks"], "digest-2026-11-26");
  assert.equal(sectionA.empty.length, 1);
  const e = renderDigest({
    token: TOKEN,
    rangeLabel: "Nov 27 to 29",
    campaign: "digest-2026-11-26",
    sectionA,
    sectionB: buildSectionB(data, new Set(["twin-oaks"]), 0, "digest-2026-11-26"),
    asOf: "Thursday 2:00 PM",
    firstEmail: false,
  });
  assert.match(e.text, /Nothing open this weekend yet at /);
  assert.match(e.text, /\/course\/twin-oaks\?utm_source=email/);
});

test("the intro has no donate link either", () => {
  const e = renderIntro({ token: TOKEN, coursePicks: [], courseCount: 47 });
  assert.doesNotMatch(`${e.html}${e.text}`, /donat|ko-fi/i);
});
