import { courseAreaLabel, coursePlayerFee } from "./courses";
import type { TeeTimeRow } from "./supabase-server";

/**
 * Notes a row can leave to its day's heading. When every row of a day
 * carries the same note, the heading says it once ("All times: Resident ID
 * Card required, 9 holes") and the rows drop it. A row that
 * differs from the rest keeps its own note, because then the note is not
 * hoisted at all.
 */
export interface HoistedNotes {
  /** "Resident ID Card required" line. */
  resident?: boolean;
  /** "9 holes" tag. */
  holes9?: boolean;
  /** "+$10/player booking fee" line. */
  fee?: boolean;
  /** "min 2" tag. */
  minPlayers?: boolean;
}

/**
 * Whether a list's rows come from more than one area, i.e. whether the
 * area tag ("North County") tells the reader anything. Decided once for
 * the whole list (every day of a page), never per day: a day whose few
 * rows happen to share an area must not silently lose the tag while the
 * next day shows it. Region pages and single-area filters get false.
 */
export function listSpansAreas(rows: TeeTimeRow[]): boolean {
  if (rows.length === 0) return false;
  const area0 = courseAreaLabel(rows[0].courses?.slug);
  return rows.some((r) => courseAreaLabel(r.courses?.slug) !== area0);
}

/**
 * Which notes every row in `rows` shares, and the heading line that states
 * them once. `text` is null when nothing is shared (or there is one row).
 */
export function dayCommonNotes(rows: TeeTimeRow[]): {
  omit: HoistedNotes;
  text: string | null;
} {
  if (rows.length < 2) return { omit: {}, text: null };
  const every = (pred: (r: TeeTimeRow) => boolean) => rows.every(pred);
  const resident = every((r) => r.resident_only === true);
  const holes9 = every((r) => r.holes === 9);
  const minFirst = rows[0].players_min;
  const minPlayers = minFirst > 1 && every((r) => r.players_min === minFirst);
  const feeOf = (r: TeeTimeRow) =>
    r.resident_only === true
      ? undefined
      : coursePlayerFee(r.courses?.slug, r.tee_time_at);
  const fee0 = feeOf(rows[0]);
  const fee =
    fee0 != null &&
    every((r) => {
      const f = feeOf(r);
      return f != null && f.amount === fee0.amount && f.label === fee0.label;
    });
  const parts: string[] = [];
  if (resident) parts.push("Resident ID Card required");
  // "Price at booking" is not hoisted: it stays in each row's PRICE cell,
  // so the scoreboard never shows an empty price column above Book.
  if (holes9) parts.push("9 holes");
  if (minPlayers) parts.push(`at least ${minFirst} players to book`);
  if (fee && fee0) parts.push(`+$${fee0.amount}/player ${fee0.label}`);
  if (parts.length === 0) return { omit: {}, text: null };
  const [first, ...rest] = parts;
  const lead = first.charAt(0).toUpperCase() + first.slice(1);
  return {
    omit: { resident, holes9, minPlayers, fee },
    text: `All times: ${[lead, ...rest].join(", ")}`,
  };
}

