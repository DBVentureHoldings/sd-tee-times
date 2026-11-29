/**
 * Who gets the subscriber emails. Pure functions over rows the sender has
 * already fetched, so they can be tested without a database.
 *
 * Two signup tables feed one list:
 *   subscribers    one row per address (homepage / deals / weekend forms),
 *                  holds the unsubscribe token the emails use
 *   course_alerts  one row per (address, course) from the course-page forms
 *
 * Everyone in either table gets the weekly digest (the course-page form
 * promises "one email a week, before the weekend, with the open tee times at
 * <course>"). Addresses are merged case-insensitively, so an address with
 * several course rows, or in both tables, is ONE recipient and gets ONE email;
 * its course rows become its "Your courses" picks.
 */

export interface Recipient {
  /** lowercase, trimmed */
  email: string;
  /**
   * Unsubscribe token for the email's link: subscribers.unsub_token when the
   * address has one, otherwise its oldest course_alerts.unsub_token
   * (unsubscribe_by_token resolves both and removes the address everywhere).
   * Null only if neither row carries a token; the sender skips those.
   */
  token: string | null;
  /** course_alerts slugs, oldest signup first, no repeats. */
  picks: string[];
}

export function normalizeEmail(e: string | null | undefined): string {
  return (e ?? "").trim().toLowerCase();
}

/**
 * @param subs subscribers rows, oldest first
 * @param alerts course_alerts rows, oldest first
 */
export function mergeRecipients(
  subs: Array<{ email: string; unsub_token: string | null }>,
  alerts: Array<{ email: string; course_slug: string; unsub_token?: string | null }>,
): Map<string, Recipient> {
  const map = new Map<string, Recipient>();
  for (const s of subs) {
    const e = normalizeEmail(s.email);
    if (!e) continue;
    const r = map.get(e);
    if (!r) map.set(e, { email: e, token: s.unsub_token ?? null, picks: [] });
    else if (!r.token && s.unsub_token) r.token = s.unsub_token;
  }
  for (const a of alerts) {
    const e = normalizeEmail(a.email);
    if (!e) continue;
    let r = map.get(e);
    if (!r) {
      r = { email: e, token: null, picks: [] };
      map.set(e, r);
    }
    if (!r.token && a.unsub_token) r.token = a.unsub_token;
    if (a.course_slug && !r.picks.includes(a.course_slug)) r.picks.push(a.course_slug);
  }
  return map;
}

/**
 * Order this run's eligible recipients so the send budget (daily cap,
 * monthly cap, --limit) never starves the same people week after week:
 * anyone who did NOT get last weekend's digest goes first (that includes new
 * signups and anyone the cap cut off last week), then everyone else. Stable
 * within each group, so the list order (oldest signup first) is kept.
 */
export function orderForBudget(eligible: Recipient[], gotPreviousDigest: Set<string>): Recipient[] {
  const missed = eligible.filter((r) => !gotPreviousDigest.has(r.email));
  const got = eligible.filter((r) => gotPreviousDigest.has(r.email));
  return [...missed, ...got];
}

/**
 * Messages actually sent, from email_log rows. A digest that also carried the
 * hello claims an intro row with the SAME resend_id, so rows sharing a
 * resend_id count once. Rows without one (claimed, in flight, or a crash)
 * each count, erring towards sending less.
 */
export function countMessages(rows: Array<{ resend_id: string | null }>): number {
  const ids = new Set<string>();
  let bare = 0;
  for (const r of rows) {
    if (r.resend_id) ids.add(r.resend_id);
    else bare++;
  }
  return ids.size + bare;
}
