/**
 * Ideal-day scoring.
 *
 * A day is scored per beach and species in three steps:
 *  1. Gate: is it legal? (season on that date, DOH health closures, razor dig
 *     days). A day that fails is "closed", never a low score.
 *  2. Tide fit: 1 at or below the species' ideal low tide, 0 at or above its
 *     marginal height, linear in between.
 *  3. Window fit: the share of the harvest window around the low that falls
 *     inside the user's acceptable hours (default: daylight, sunrise - 1 h to
 *     sunset + 1 h, matching WDFW's tide chart).
 *
 * score = tideFit x windowFit, rated great >= 0.8, good >= 0.5, marginal >= 0.2.
 */
import type { DateRange, DohStatus } from "./doh.ts";
import type { LatLng } from "./geo.ts";
import type { TideEvent } from "./noaa.ts";
import { getSpecies, inBestSeason, type RazorClamBeach, type Species, type SpeciesId } from "./species.ts";
import { sunTimes } from "./sun.ts";
import { addDays, dayOfWeek, localDateKey, parseDateKey, WA_TZ, zonedTime } from "./time.ts";

export type Rating = "great" | "good" | "marginal" | "poor" | "closed";

export const RATING_ORDER: Record<Rating, number> = { closed: 0, poor: 1, marginal: 2, good: 3, great: 4 };

export type TimeWindow =
  | { kind: "daylight"; paddingMinutes: number }
  /** Local minutes after midnight. An end at or before the start wraps past midnight. */
  | { kind: "custom"; startMinutes: number; endMinutes: number };

export interface ScoringPrefs {
  window: TimeWindow;
  /** Per-species overrides of the ideal and marginal tide heights (ft MLLW). */
  tideOverrides?: Partial<Record<SpeciesId, { idealTideFt?: number; marginalTideFt?: number }>>;
  /** Allowed days of the week, 0 = Sunday. Omit for every day. */
  daysOfWeek?: number[];
  /** Minimum minutes of overlap with the window for a low to count. */
  minOverlapMinutes?: number;
  /**
   * When true, "next good day" searches also count days outside a species'
   * best months. Off (undefined) by default, so best-season days come first.
   */
  ignoreBestSeason?: boolean;
}

export const DEFAULT_PREFS: ScoringPrefs = {
  window: { kind: "daylight", paddingMinutes: 60 },
  minOverlapMinutes: 45,
};

/** What scoring needs to know about a beach. */
export interface BeachContext {
  bidn: string;
  name: string;
  location: LatLng;
  region: "puget_sound" | "pacific_coast";
  /** Null when the beach is not in the DOH layer (status unknown). */
  doh: {
    status: DohStatus;
    closedFor: SpeciesId[] | "all";
    clamSeason: DateRange | null;
    oysterSeason: DateRange | null;
    vibrio: boolean;
    emergency: string | null;
  } | null;
  /** For coastal beaches inside a razor clam management area. */
  razorBeach: RazorClamBeach | null;
  /** Local dates ("YYYY-MM-DD") of WDFW-approved digs for `razorBeach`. Razor clams are legal only on these. */
  razorDigDates: readonly string[];
  /** Dates WDFW has tentatively scheduled but not yet approved (still closed). */
  razorTentativeDates?: readonly string[];
  /** Species the WDFW harvest profile says are absent here. */
  absentSpecies?: readonly SpeciesId[];
}

export type Gate = { legal: true; cautions: string[] } | { legal: false; reason: string };

type SeasonFit = "in" | "projected" | "out";

/**
 * Is `key` inside a WDFW season? DOH publishes only this year's dates, but
 * Puget Sound seasons repeat each year, so a date past the published end is
 * checked against the same calendar dates ("projected"). Only seasons from
 * this year or last year are projected: older dates mark beaches that are
 * closed year-round.
 */
function seasonFit(key: string, r: DateRange | null, todayKey: string): SeasonFit {
  if (!r) return "out";
  if (r.start <= r.end && key >= r.start && key <= r.end) return "in";
  if (r.start > r.end && (key >= r.start || key <= r.end)) return "in";
  if (key <= r.end || Number(r.start.slice(0, 4)) < Number(todayKey.slice(0, 4)) - 1) return "out";
  const md = key.slice(5);
  const s = r.start.slice(5);
  const e = r.end.slice(5);
  // A season that runs over New Year (e.g. Nov 1 to May 1) wraps.
  const wraps = r.end.slice(0, 4) > r.start.slice(0, 4) || e < s;
  return (wraps ? md >= s || md <= e : md >= s && md <= e) ? "projected" : "out";
}


/** Nov 1 to Mar 31, the Pacific coast mussel and goose barnacle season. */
function inWinterSeason(key: string): boolean {
  const [, m] = parseDateKey(key);
  return m >= 11 || m <= 3;
}

function inSeason(sp: Species, beach: BeachContext, key: string, todayKey: string): SeasonFit {
  const doh = beach.doh;
  const yes = (v: boolean): SeasonFit => (v ? "in" : "out");
  switch (sp.seasonGroup) {
    case "razor":
      return yes(beach.razorBeach !== null && beach.razorDigDates.includes(key));
    case "clam":
      return seasonFit(key, doh?.clamSeason ?? null, todayKey);
    case "oyster":
      return seasonFit(key, doh?.oysterSeason ?? doh?.clamSeason ?? null, todayKey);
    case "mussel":
      return beach.region === "pacific_coast"
        ? yes(inWinterSeason(key))
        : seasonFit(key, doh?.clamSeason ?? null, todayKey);
    case "barnacle":
      return beach.region === "pacific_coast" ? yes(inWinterSeason(key)) : "in";
    case "year_round":
      return "in";
  }
}

/** Is harvesting `speciesId` at `beach` on local date `key` allowed? */
export function gate(speciesId: SpeciesId, beach: BeachContext, key: string, todayKey: string): Gate {
  const sp = getSpecies(speciesId);
  if (sp.region !== "both" && sp.region !== beach.region) {
    return { legal: false, reason: `${sp.plural} are not found in this area` };
  }
  if (beach.absentSpecies?.includes(speciesId)) {
    return { legal: false, reason: `WDFW does not expect ${sp.plural.toLowerCase()} on this beach` };
  }
  // Razor clam beaches are opened by WDFW announcement, not the DOH layer.
  if (sp.seasonGroup === "razor") {
    return inSeason(sp, beach, key, todayKey) === "in"
      ? { legal: true, cautions: key > todayKey ? ["Digs can be cancelled if toxin tests change"] : [] }
      : {
          legal: false,
          reason: beach.razorTentativeDates?.includes(key)
            ? "Tentative dig; WDFW confirms it about a week ahead after toxin tests"
            : "No razor clam dig scheduled for this day",
        };
  }
  const doh = beach.doh;
  if (!doh) return { legal: false, reason: "Not monitored by DOH; check the DOH safety map" };
  const season = inSeason(sp, beach, key, todayKey);
  if (season === "out") return { legal: false, reason: "WDFW season closed" };

  const closedNow = doh.status === "closed" || doh.closedFor === "all" || doh.closedFor.includes(speciesId);
  const cautions: string[] = [];
  if (closedNow) {
    // DOH's status is today's. If today is out of season, "closed" may only
    // reflect the season, so a later in-season day is not ruled out.
    if (key === todayKey || inSeason(sp, beach, todayKey, todayKey) !== "out") return { legal: false, reason: "Closed by DOH" };
    cautions.push("Closed today; DOH must reopen it before this date");
  }
  if (season === "projected") cautions.push("Season dates assumed to repeat; check WDFW");
  if (doh.status === "conditional") cautions.push("Conditionally open; check DOH");
  if (doh.status === "unclassified") cautions.push("Not evaluated by DOH for pollution");
  if (doh.vibrio) cautions.push("Vibrio advisory; cook shellfish thoroughly");
  if (doh.emergency) cautions.push(doh.emergency);
  if (key > todayKey) cautions.push("Forecast; DOH status can change before then");
  return { legal: true, cautions };
}

export interface Interval {
  start: Date;
  end: Date;
}

/** The user's acceptable hours on a local date. */
export function acceptableWindow(key: string, where: LatLng, window: TimeWindow, tz = WA_TZ): Interval {
  if (window.kind === "daylight") {
    const sun = sunTimes(key, where.lat, where.lng, tz);
    const pad = window.paddingMinutes * 60000;
    return { start: new Date(sun.sunrise.getTime() - pad), end: new Date(sun.sunset.getTime() + pad) };
  }
  const end = window.endMinutes <= window.startMinutes ? window.endMinutes + 1440 : window.endMinutes;
  return { start: zonedTime(key, window.startMinutes, tz), end: zonedTime(key, end, tz) };
}

const overlapMs = (a: Interval, b: Interval) =>
  Math.max(0, Math.min(a.end.getTime(), b.end.getTime()) - Math.max(a.start.getTime(), b.start.getTime()));

export function tideFit(heightFt: number, ideal: number, marginal: number): number {
  if (heightFt <= ideal) return 1;
  if (heightFt >= marginal) return 0;
  return (marginal - heightFt) / (marginal - ideal);
}

export function ratingFor(score: number): Rating {
  if (score >= 0.8) return "great";
  if (score >= 0.5) return "good";
  if (score >= 0.2) return "marginal";
  return "poor";
}

export interface LowScore {
  low: TideEvent;
  harvest: Interval;
  /** The part of the harvest window inside the user's hours. */
  usable: Interval | null;
  tideFit: number;
  windowFit: number;
  score: number;
}

export interface DayScore {
  date: string;
  bidn: string;
  speciesId: SpeciesId;
  rating: Rating;
  score: number;
  best: LowScore | null;
  gate: Gate;
  /** False when the user's day-of-week filter excludes this day. */
  allowedDay: boolean;
  /** True when the date is in the species' best months. */
  bestSeason: boolean;
}

function scoreLow(sp: Species, low: TideEvent, accept: Interval, prefs: ScoringPrefs): LowScore {
  const ideal = prefs.tideOverrides?.[sp.id]?.idealTideFt ?? sp.idealTideFt;
  const marginal = prefs.tideOverrides?.[sp.id]?.marginalTideFt ?? sp.marginalTideFt;
  const t = low.time.getTime();
  const harvest = { start: new Date(t - sp.hoursBeforeLow * 3600000), end: new Date(t + sp.hoursAfterLow * 3600000) };
  const lengthMs = harvest.end.getTime() - harvest.start.getTime();
  const ov = overlapMs(harvest, accept);
  const minOverlap = Math.min(prefs.minOverlapMinutes ?? 45, lengthMs / 60000) * 60000;
  const windowFit = ov >= minOverlap && lengthMs > 0 ? ov / lengthMs : 0;
  const fit = tideFit(low.heightFt, ideal, marginal);
  const usable =
    ov > 0
      ? {
          start: new Date(Math.max(harvest.start.getTime(), accept.start.getTime())),
          end: new Date(Math.min(harvest.end.getTime(), accept.end.getTime())),
        }
      : null;
  return { low, harvest, usable, tideFit: fit, windowFit, score: fit * windowFit };
}

/** Low tides whose time falls on the local date. */
export function lowsOn(key: string, tides: readonly TideEvent[], tz = WA_TZ): TideEvent[] {
  return lowsIndex(tides, tz).get(key) ?? [];
}

// Scoring looks up one day at a time across hundreds of days, so each tide
// list is grouped by local date once instead of filtered on every call.
// (Tide lists are treated as immutable once scored.)
const lowsIndexes = new WeakMap<readonly TideEvent[], Map<string, Map<string, TideEvent[]>>>();

function lowsIndex(tides: readonly TideEvent[], tz: string): Map<string, TideEvent[]> {
  let byTz = lowsIndexes.get(tides);
  if (!byTz) lowsIndexes.set(tides, (byTz = new Map()));
  let index = byTz.get(tz);
  if (!index) {
    index = new Map();
    for (const e of tides) {
      if (e.type !== "L") continue;
      const k = localDateKey(e.time, tz);
      const list = index.get(k);
      if (list) list.push(e);
      else index.set(k, [e]);
    }
    byTz.set(tz, index);
  }
  return index;
}

export function scoreDay(
  speciesId: SpeciesId,
  beach: BeachContext,
  key: string,
  tides: readonly TideEvent[],
  prefs: ScoringPrefs = DEFAULT_PREFS,
  todayKey: string = key,
): DayScore {
  const sp = getSpecies(speciesId);
  const g = gate(speciesId, beach, key, todayKey);
  const allowedDay = !prefs.daysOfWeek || prefs.daysOfWeek.includes(dayOfWeek(key));
  const accept = acceptableWindow(key, beach.location, prefs.window);
  let best: LowScore | null = null;
  for (const low of lowsOn(key, tides)) {
    const s = scoreLow(sp, low, accept, prefs);
    if (!best || s.score > best.score || (s.score === best.score && s.low.heightFt < best.low.heightFt)) best = s;
  }
  const score = g.legal ? (best?.score ?? 0) : 0;
  return {
    date: key,
    bidn: beach.bidn,
    speciesId,
    rating: g.legal ? ratingFor(score) : "closed",
    score,
    best,
    gate: g,
    allowedDay,
    bestSeason: inBestSeason(sp, key),
  };
}

export interface SearchOptions {
  fromKey: string;
  todayKey?: string;
  days?: number;
  minRating?: Rating;
  limit?: number;
}

/**
 * The next days (up to `limit`) rated at least `minRating` for one species at
 * one beach, honoring the user's day-of-week filter.
 */
export function nextIdealDays(
  speciesId: SpeciesId,
  beach: BeachContext,
  tides: readonly TideEvent[],
  prefs: ScoringPrefs = DEFAULT_PREFS,
  opts: SearchOptions,
): DayScore[] {
  const { fromKey, days = 365, minRating = "good", limit = 1 } = opts;
  const todayKey = opts.todayKey ?? fromKey;
  const out: DayScore[] = [];
  for (let i = 0; i < days && out.length < limit; i++) {
    const key = addDays(fromKey, i);
    const s = scoreDay(speciesId, beach, key, tides, prefs, todayKey);
    if (s.allowedDay && RATING_ORDER[s.rating] >= RATING_ORDER[minRating]) out.push(s);
  }
  return out;
}

export interface BeachDay {
  date: string;
  /** Every species rated at least the minimum that day, best first. */
  picks: DayScore[];
  /** True when no species is in its best months that day (only when no best-season day was found). */
  outsideBestSeason: boolean;
}

export interface BeachSearchOptions extends SearchOptions {
  /** Skip lows whose usable window has ended before this time (e.g. earlier today). */
  now?: Date;
}

/**
 * The next good foraging days at one beach for the user's species. A day
 * counts when any species is legal (WDFW season and the DOH status projected
 * forward), on an allowed weekday, rated at least `minRating` (tide height and
 * the user's hours), and in its best months. If no best-season day turns up in
 * the search window, it falls back to good days outside the best season and
 * flags them, so a beach is never blank just for being off-season.
 */
export function nextGoodBeachDays(
  speciesIds: readonly SpeciesId[],
  beach: BeachContext,
  tides: readonly TideEvent[],
  prefs: ScoringPrefs = DEFAULT_PREFS,
  opts: BeachSearchOptions,
): BeachDay[] {
  const { fromKey, days = 365, minRating = "good", limit = 1, now } = opts;
  const todayKey = opts.todayKey ?? fromKey;
  const strict = !prefs.ignoreBestSeason;
  const found: BeachDay[] = [];
  const fallback: BeachDay[] = [];
  for (let i = 0; i < days && found.length < limit; i++) {
    const key = addDays(fromKey, i);
    if (prefs.daysOfWeek && !prefs.daysOfWeek.includes(dayOfWeek(key))) continue;
    const good: DayScore[] = [];
    for (const id of speciesIds) {
      // Gate first: most days at a closed beach fail here without tide math.
      if (!gate(id, beach, key, todayKey).legal) continue;
      const s = scoreDay(id, beach, key, tides, prefs, todayKey);
      if (RATING_ORDER[s.rating] < RATING_ORDER[minRating]) continue;
      if (now && s.best?.usable && s.best.usable.end.getTime() <= now.getTime()) continue;
      good.push(s);
    }
    if (!good.length) continue;
    good.sort((a, b) => Number(b.bestSeason) - Number(a.bestSeason) || b.score - a.score);
    const inSeason = good.filter((s) => s.bestSeason);
    if (!strict || inSeason.length) {
      found.push({ date: key, picks: strict ? inSeason : good, outsideBestSeason: !inSeason.length });
    } else if (fallback.length < limit) {
      fallback.push({ date: key, picks: good, outsideBestSeason: true });
    }
  }
  return found.length ? found : fallback;
}

/** The best-rated species for a beach on one day: drives widgets and notifications. */
export function bestOfDay(
  speciesIds: readonly SpeciesId[],
  beach: BeachContext,
  key: string,
  tides: readonly TideEvent[],
  prefs: ScoringPrefs = DEFAULT_PREFS,
  todayKey: string = key,
): DayScore | null {
  let best: DayScore | null = null;
  for (const id of speciesIds) {
    const s = scoreDay(id, beach, key, tides, prefs, todayKey);
    if (!best || s.score > best.score) best = s;
  }
  return best;
}

const RATING_WORDS: Record<Rating, string> = {
  great: "a great day",
  good: "a good day",
  marginal: "an okay day",
  poor: "not a good day",
  closed: "closed",
};

/** Notification copy, e.g. "Today is a good day for Oysters at Twanoh SP!" */
export function notificationText(s: DayScore, beachName: string, when = "Today"): string {
  const sp = getSpecies(s.speciesId);
  if (s.rating === "closed") return `${sp.plural} are closed at ${beachName} ${when.toLowerCase()}.`;
  return `${when} is ${RATING_WORDS[s.rating]} for ${sp.plural} at ${beachName}!`;
}
