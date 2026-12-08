/**
 * WDFW's razor clam dig schedule, kept by hand.
 *
 * WDFW has no feed for dig days. The `sync-razor-digs` job reads the latest
 * announcement on WDFW's razor clam page each day, but that page only shows
 * the current release, so the season's tentative schedule lives here. The app
 * and the sync job both merge this file under what WDFW's page says: an
 * approval on the page wins, and any beach it leaves out that day is treated
 * as cancelled.
 *
 * To update: copy the dig lines from a WDFW news release
 * (https://wdfw.wa.gov/newsroom/news-releases, search "razor clam") into
 * `RELEASES` below, newest last, with the release's date and status.
 */
import { digDays, mergeDigDays, parseRazorDigs, type RazorDig, type RazorDigDay } from "./wdfw.ts";

interface Release {
  /** Release date, "YYYY-MM-DD"; sets the year of the dig dates. */
  date: string;
  status: RazorDig["status"];
  url: string;
  /** The dig lines exactly as WDFW printed them. */
  digs: string;
}

const RELEASES: Release[] = [
  {
    date: "2026-09-10",
    status: "tentative",
    url: "https://wdfw.wa.gov/newsroom/news-release/wdfw-announces-40-tentative-days-coastal-razor-clam-digging-opportunities-beginning-oct-9",
    digs: `
Dec. 21, Monday, 4:13 p.m.; -0.6 feet; Long Beach, Twin Harbors
Dec. 22, Tuesday, 5:02 p.m.; -1.3 feet; Long Beach, Twin Harbors, Mocrocks
Dec. 23, Wednesday, 5:50 p.m.; -1.8 feet; Long Beach, Twin Harbors, Copalis
Dec. 24, Thursday, 6:36 p.m.; -1.9 feet; Long Beach, Twin Harbors
Dec. 25, Friday, 7:23 p.m.; -1.8 feet; Long Beach, Twin Harbors (Christmas Day)
Dec. 26, Saturday, 8:09 p.m.; -1.4 feet; Long Beach, Twin Harbors, Mocrocks
Dec. 27, Sunday, 8:55 p.m.; -0.7 feet; Long Beach, Twin Harbors, Copalis`,
  },
  {
    date: "2026-12-01",
    status: "approved",
    url: "https://wdfw.wa.gov/fishing/shellfishing-regulations/razor-clams",
    digs: `
Dec. 5, Saturday, 4:07 p.m.; 0.3 feet; Twin Harbors
Dec. 6, Sunday, 4:49 p.m.; minus-0.2 feet; Twin Harbors
Dec. 7, Monday, 5:27 p.m.; minus-0.4 feet; Twin Harbors, Mocrocks
Dec. 8, Tuesday, 6:03 p.m.; minus-0.5 feet; Twin Harbors, Mocrocks
Dec. 9, Wednesday, 6:37 p.m.; minus-0.5 feet; Twin Harbors, Copalis
Dec. 10, Thursday, 7:12 p.m.; minus-0.4 feet; Twin Harbors, Copalis
Dec. 11, Friday, 7:48 p.m.; minus-0.2 feet; Twin Harbors, Mocrocks`,
  },
];

/** Recorded as `source_url` for rows that come from this file. */
export const RAZOR_SCHEDULE_SOURCE = "https://github.com/mendus59/costal_forager/blob/main/packages/core/src/razor-schedule.ts";

/** Date of the newest release in this file. */
export const RAZOR_SCHEDULE_AS_OF = RELEASES[RELEASES.length - 1].date;

const releaseDigDays = (r: Release) => digDays(parseRazorDigs(r.digs, new Date(`${r.date}T12:00:00Z`), r.status));

/**
 * The digs in this file with one status, one entry per beach and date,
 * releases merged in order. Merge tentative digs under stored or fetched data
 * (so they never undo a later approval) and approved digs over it (they were
 * checked by hand against WDFW).
 */
export function scheduledDigDays(status: RazorDig["status"]): RazorDigDay[] {
  return mergeDigDays(...RELEASES.filter((r) => r.status === status).map(releaseDigDays));
}

/** Combine stored or fetched digs with this file, as described above. */
export function withScheduledDigs(...lists: readonly (readonly RazorDigDay[])[]): RazorDigDay[] {
  return mergeDigDays(scheduledDigDays("tentative"), ...lists, scheduledDigDays("approved"));
}
