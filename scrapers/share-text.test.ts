import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { shareCourseName, teeShareText } from "../lib/share.js";

test("tee-row share text never carries an em-dash from a course name", () => {
  const courses = JSON.parse(
    readFileSync(new URL("./courses.json", import.meta.url), "utf8"),
  ) as Array<{ name: string }>;
  const list = Array.isArray(courses) ? courses : Object.values(courses as Record<string, { name: string }>);
  for (const c of list) {
    if (!c?.name) continue;
    const t = teeShareText({
      teeTimeAt: "2026-11-30T17:20:00Z",
      courseName: c.name,
      priceCents: 4000,
      playersAvail: 2,
    });
    assert.ok(!/[—–]/.test(t), `em-dash in share text for ${c.name}`);
  }
  assert.equal(shareCourseName("Torrey Pines — South"), "Torrey Pines South");
});
