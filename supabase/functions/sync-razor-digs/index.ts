// Daily: keep razor_digs in step with WDFW's razor clam dig schedule.
// WDFW publishes no feed, so this merges, oldest first:
//   1. tentative digs from the schedule kept in packages/core/src/razor-schedule.ts,
//   2. the rows already stored,
//   3. approved digs from that schedule file,
//   4. the latest announcement parsed from WDFW's razor clam page.
// A later source wins for the same date and beach, and an approval cancels any
// beach it leaves out that day. Rows are only added or updated, never deleted.
import {
  digDayFromRow,
  digDays,
  htmlToText,
  localDateKey,
  addDays,
  mergeDigDays,
  parseRazorDigs,
  rowFromDigDay,
  withScheduledDigs,
  RAZOR_SCHEDULE_SOURCE,
  WDFW_RAZOR_PAGE,
  type DigRow,
} from "../../../packages/core/src/index.ts";
import { getText, must, runJob } from "../_shared/db.ts";

Deno.serve((req) =>
  runJob(req, "sync-razor-digs", async (db) => {
    const since = addDays(localDateKey(new Date()), -7);
    const page = digDays(parseRazorDigs(htmlToText(await getText(WDFW_RAZOR_PAGE)), new Date()));
    const stored = must(
      await db.from("razor_digs").select("dig_date, razor_beach, status, cancelled, low_at, low_tide_ft, source_url").gte("dig_date", since),
    ) as (DigRow & { source_url: string | null })[];
    const merged = mergeDigDays(withScheduledDigs(stored.map(digDayFromRow)), page).filter((d) => d.date >= since);
    const key = (d: { date: string; beach: string }) => `${d.date}|${d.beach}`;
    const fromPage = new Set(page.map(key));
    const storedSource = new Map(stored.map((r) => [`${r.dig_date}|${r.razor_beach}`, r.source_url]));
    const rows = merged.map((d) =>
      rowFromDigDay(d, fromPage.has(key(d)) ? WDFW_RAZOR_PAGE : (storedSource.get(key(d)) ?? RAZOR_SCHEDULE_SOURCE)),
    );
    if (rows.length) must(await db.from("razor_digs").upsert(rows));
    const count = (s: string) => merged.filter((d) => d.status === s).length;
    return { page: page.length, approved: count("approved"), tentative: count("tentative"), cancelled: count("cancelled") };
  })
);
