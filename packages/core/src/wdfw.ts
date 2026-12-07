/**
 * Parsers for WDFW pages that have no API.
 *
 * - Beach pages, https://wdfw.wa.gov/places-to-go/shellfish-beaches/{BIDN},
 *   carry a free-text "Harvest profile" describing which species are common.
 * - Razor clam digs are announced about a week ahead on
 *   https://wdfw.wa.gov/fishing/shellfishing-regulations/razor-clams and in
 *   news releases, one line per day.
 *
 * Both parsers work on plain text so they survive markup changes; callers
 * strip HTML first with `htmlToText`.
 */
import { RAZOR_CLAM_BEACHES, type RazorClamBeach, type SpeciesId } from "./species.ts";
import { localMinutes, pad, zonedTime } from "./time.ts";

export const WDFW_BEACH_PAGE = (bidn: string) => `https://wdfw.wa.gov/places-to-go/shellfish-beaches/${bidn}`;
export const WDFW_RAZOR_PAGE = "https://wdfw.wa.gov/fishing/shellfishing-regulations/razor-clams";

export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h\d|tr|section)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#39;|&rsquo;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*/g, "\n")
    .trim();
}

// ---------------------------------------------------------------------------
// Harvest profile

export type Abundance = "abundant" | "present" | "scarce" | "absent";

const SPECIES_WORDS: [RegExp, SpeciesId][] = [
  [/\bgeoducks?\b/i, "geoduck"],
  [/\bhorse clams?\b/i, "horse_clam"],
  [/\bbutter clams?\b/i, "butter_clam"],
  [/\b(native )?littlenecks?\b/i, "native_littleneck"],
  [/\bmanilas?( clams?)?\b/i, "manila_clam"],
  [/\bcockles?\b/i, "cockle"],
  [/\bvarnish clams?\b/i, "varnish_clam"],
  [/\b(eastern )?soft-?shell( clams?)?\b/i, "softshell_clam"],
  [/\boysters?\b/i, "oyster"],
  [/\bmussels?\b/i, "mussel"],
];

const NEGATIVE = /\b(not expected|not (?:very )?common|no |none|absent|not present|lacks?)\b/i;
const SCARCE = /\b(few|scarce|sparse|limited|low (?:numbers|densit)|uncommon|not abundant|small numbers)\b/i;
const ABUNDANT = /\b(abundant|plentiful|excellent|very good|high densit|numerous|dense)\b/i;

/**
 * Pull species abundance out of a WDFW "Harvest profile" paragraph.
 * Each sentence is judged on its own, and only species it names are scored.
 * When a species is mentioned more than once, the most positive reading wins.
 */
export function parseHarvestProfile(text: string): Partial<Record<SpeciesId, Abundance>> {
  const rank: Record<Abundance, number> = { absent: 0, scarce: 1, present: 2, abundant: 3 };
  const out: Partial<Record<SpeciesId, Abundance>> = {};
  const sentences = text.split(/(?<=[.!?])\s+|\n+/);
  for (const sentence of sentences) {
    let level: Abundance = "present";
    if (NEGATIVE.test(sentence)) level = "absent";
    else if (SCARCE.test(sentence)) level = "scarce";
    else if (ABUNDANT.test(sentence)) level = "abundant";
    for (const [re, id] of SPECIES_WORDS) {
      if (!re.test(sentence)) continue;
      const prev = out[id];
      if (!prev || rank[level] > rank[prev]) out[id] = level;
    }
  }
  return out;
}

/** The "Harvest profile" section of a beach page's text, if present. */
export function extractHarvestProfile(pageText: string): string | null {
  const m = /Harvest profile\s*\n?([\s\S]*?)(?:\n(?:Directions|Beach map|Seasons?|Regulations|Health)\b|$)/i.exec(pageText);
  const body = m?.[1]?.trim();
  return body ? body : null;
}

// ---------------------------------------------------------------------------
// Razor clam digs

/**
 * "approved": WDFW confirmed the dig after toxin tests (usually a week or less ahead).
 * "tentative": on WDFW's season schedule, not yet confirmed. Not legal to dig.
 * "cancelled": was tentative or announced, then dropped (e.g. toxins).
 */
export type DigStatus = "approved" | "tentative" | "cancelled";

export interface RazorDig {
  /** Local date "YYYY-MM-DD". */
  date: string;
  beaches: RazorClamBeach[];
  lowTime: Date | null;
  lowTideFt: number | null;
  status: Exclude<DigStatus, "cancelled">;
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

const DATE_RE =
  /\b(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})\b/i;
const TIME_RE = /\b(\d{1,2}):(\d{2})\s*([ap])\.?\s*m\.?/i;
// WDFW writes negative tides as "-1.2 feet", "minus-0.2 feet" or "minus 0.2 feet".
const HEIGHT_RE = /(?:^|[\s;,(])((?:minus[\s-]*|[-+\u2212\u2013])?\d+(?:\.\d+)?)\s*(?:ft|feet|foot)\b/i;
const TENTATIVE_RE = /\btentative/i;
const APPROVED_RE = /\b(approved|approves|confirmed|will proceed|proceed as scheduled)\b/i;

function beachesIn(line: string): RazorClamBeach[] {
  return RAZOR_CLAM_BEACHES.filter((b) => new RegExp(`\\b${b}\\b`, "i").test(line));
}

function parseHeight(raw: string): number {
  const negative = /^(minus|[-\u2212\u2013])/i.test(raw);
  const n = Number(raw.replace(/^(minus[\s-]*|[-+\u2212\u2013])/i, ""));
  return negative ? -n : n;
}

/**
 * Parse dig days from announcement text. Accepts the formats WDFW uses, e.g.
 *   "Monday, Oct. 26: Mocrocks only, low tide 7:18 p.m., -1.2 ft"
 *   "Dec. 6, Sunday, 4:49 p.m.; minus-0.2 feet; Twin Harbors"
 * A dig line needs a date, a low tide time and at least one razor clam beach,
 * so headlines like "digs at Copalis ... beginning Dec. 5" are skipped.
 * The year is taken from `reference` (the announcement date): a month more
 * than 2 months before the reference month rolls into the next year.
 *
 * Status comes from the nearest heading line above the digs: "Tentative
 * dates ..." makes them tentative, "... will proceed as scheduled" or
 * "approved" makes them approved. Without a heading, `defaultStatus` applies.
 */
export function parseRazorDigs(
  text: string,
  reference: Date,
  defaultStatus: RazorDig["status"] = "approved",
): RazorDig[] {
  const refYear = reference.getUTCFullYear();
  const refMonth = reference.getUTCMonth() + 1;
  const digs: RazorDig[] = [];
  let status = defaultStatus;
  for (const raw of text.split(/\n+/)) {
    const line = raw.trim();
    const d = DATE_RE.exec(line);
    const t = TIME_RE.exec(line);
    const beaches = beachesIn(line);
    if (!d || !t || beaches.length === 0) {
      // A heading that introduces a list of digs sets the status of what follows.
      if (TENTATIVE_RE.test(line)) status = "tentative";
      else if (APPROVED_RE.test(line)) status = "approved";
      continue;
    }
    const month = MONTHS[d[1].toLowerCase()];
    const day = Number(d[2]);
    const year = month < refMonth - 2 ? refYear + 1 : refYear;
    const date = `${year}-${pad(month)}-${pad(day)}`;

    let h = Number(t[1]) % 12;
    if (t[3].toLowerCase() === "p") h += 12;
    const lowTime = zonedTime(date, h * 60 + Number(t[2]));
    const ht = HEIGHT_RE.exec(line);
    digs.push({ date, beaches, lowTime, lowTideFt: ht ? parseHeight(ht[1]) : null, status });
  }
  return digs;
}

/** One razor clam beach on one dig date: the unit stored in `razor_digs`. */
export interface RazorDigDay {
  date: string;
  beach: RazorClamBeach;
  status: DigStatus;
  /** ISO time of the low tide, or null when not announced. */
  lowAt: string | null;
  lowTideFt: number | null;
}

/** Split multi-beach digs into one entry per beach. */
export function digDays(digs: readonly RazorDig[]): RazorDigDay[] {
  return digs.flatMap((d) =>
    d.beaches.map((beach) => ({
      date: d.date,
      beach,
      status: d.status,
      lowAt: d.lowTime?.toISOString() ?? null,
      lowTideFt: d.lowTideFt,
    })),
  );
}

/**
 * Combine dig lists, oldest source first: a later list overrides an earlier
 * one for the same date and beach. When a later list approves digs on a date,
 * any earlier entry for a beach it leaves out is cancelled, since WDFW's
 * approval names every beach that opens that day (e.g. a tentative Long Beach
 * dig dropped for toxins).
 */
export function mergeDigDays(...lists: readonly (readonly RazorDigDay[])[]): RazorDigDay[] {
  const byKey = new Map<string, RazorDigDay>();
  for (const list of lists) {
    const approvedDates = new Set(list.filter((d) => d.status === "approved").map((d) => d.date));
    const listed = new Set(list.map((d) => `${d.date}|${d.beach}`));
    for (const [key, prev] of byKey) {
      if (approvedDates.has(prev.date) && !listed.has(key) && prev.status !== "cancelled") {
        byKey.set(key, { ...prev, status: "cancelled" });
      }
    }
    for (const d of list) {
      const key = `${d.date}|${d.beach}`;
      const prev = byKey.get(key);
      // A tentative listing never undoes an approval.
      if (d.status === "tentative" && prev?.status === "approved") continue;
      // Keep known tide details when an override leaves them out.
      byKey.set(key, { ...d, lowAt: d.lowAt ?? prev?.lowAt ?? null, lowTideFt: d.lowTideFt ?? prev?.lowTideFt ?? null });
    }
  }
  return [...byKey.values()].sort((a, b) => a.date.localeCompare(b.date) || a.beach.localeCompare(b.beach));
}

/** "AM" or "PM": WDFW opens PM digs noon to midnight and AM digs midnight to noon. */
export function digPeriod(lowAt: string | Date): "AM" | "PM" {
  return localMinutes(typeof lowAt === "string" ? new Date(lowAt) : lowAt) < 12 * 60 ? "AM" : "PM";
}

/** Map a DOH/WDFW beach name to its razor clam management beach, if any. */
export function razorBeachFor(name: string): RazorClamBeach | null {
  return beachesIn(name)[0] ?? null;
}
