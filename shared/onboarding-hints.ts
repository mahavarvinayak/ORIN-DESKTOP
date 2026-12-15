/** A team session that ended because its person is no longer in the team (removed, or they left): the session read says so,
 * and the page says "You're no longer in <team>." instead of offering a sign-in that can't work. */
export const TEAM_LEFT_REFUSAL = "unauthorized: you are no longer in this team";

/** On a Team Cloud, what each person has seen of the Teams What's new, What's new, team news and the sponsor's card
 * (src/lib/notices.ts TEAMS_NOTICE, WHATS_NEW_NOTICE, TEAM_NEWS_NOTICE, MODELGO_CARD_NOTICE) is their own record: one
 * admin dismissing it dismisses it for nobody else. */
export const TEAM_PERSONAL_HINTS: ReadonlySet<string> = new Set(["teams-2026-11b", "whats-new-2026-11b", "whats-new-2026-11c",
  "whats-new-2026-12", "modelgo-offer-2026-12", "team-news-2026-12"]);

/** When the person last opened Announcements, in epoch milliseconds: `announcements-read-<ms>`. A record keeps one, the
 * newest; on a Team Cloud it is each person's. */
export const ANNOUNCEMENTS_READ_HINT = /^announcements-read-(\d{1,16})$/;

export function teamPersonalHint(hint: string): boolean {
  return TEAM_PERSONAL_HINTS.has(hint) || ANNOUNCEMENTS_READ_HINT.test(hint);
}

/** The newest `announcements-read-<ms>` among `hints`, or null. */
export function announcementsReadAt(hints: readonly string[]): number | null {
  let newest: number | null = null;
  for (const hint of hints) {
    const at = Number(ANNOUNCEMENTS_READ_HINT.exec(hint)?.[1] ?? NaN);
    if (Number.isSafeInteger(at) && (newest === null || at > newest)) newest = at;
  }
  return newest;
}

/** `hints` keeping only the newest read mark among them. */
export function newestReadMarkOnly(hints: readonly string[]): string[] {
  const newest = announcementsReadAt(hints);
  return hints.filter((hint) => !ANNOUNCEMENTS_READ_HINT.test(hint) || hint === `announcements-read-${newest}`);
}

/**
 * The onboarding record one person on a team reads: the team's, without the welcome's own hints, plus theirs. The Owner
 * also keeps what the team's record already said, which was theirs before the record was per person.
 */
export function personalHints(teamHints: readonly string[], own: readonly string[], owner: boolean): string[] {
  return newestReadMarkOnly([...new Set([...teamHints.filter((hint) => owner || !teamPersonalHint(hint)), ...own.filter(teamPersonalHint)])]);
}
