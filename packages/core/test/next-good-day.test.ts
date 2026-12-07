import { describe, expect, it } from "vitest";
import {
  bestSeasonText,
  DEFAULT_PREFS,
  getSpecies,
  inBestSeason,
  nextGoodBeachDays,
  zonedTime,
  type BeachContext,
  type TideEvent,
} from "../src/index.ts";

const beach: BeachContext = {
  bidn: "000001",
  name: "Test Beach",
  location: { lat: 47.6, lng: -122.4 },
  region: "puget_sound",
  doh: {
    status: "open",
    closedFor: [],
    clamSeason: { start: "2026-01-01", end: "2027-12-31" },
    oysterSeason: { start: "2026-01-01", end: "2027-12-31" },
    vibrio: false,
    emergency: null,
  },
  razorBeach: null,
  razorDigDates: [],
};

/** One noon low a day from `from` for `n` days, all at `ft` unless overridden. */
function lows(from: string, n: number, ft: number, override: Record<string, number> = {}): TideEvent[] {
  const out: TideEvent[] = [];
  const start = Date.parse(`${from}T00:00:00Z`);
  for (let i = 0; i < n; i++) {
    const key = new Date(start + i * 86400000).toISOString().slice(0, 10);
    out.push({ time: zonedTime(key, 12 * 60), heightFt: override[key] ?? ft, type: "L" });
  }
  return out;
}

describe("best season", () => {
  it("knows oysters are best in the R months", () => {
    const oyster = getSpecies("oyster");
    expect(inBestSeason(oyster, "2026-07-15")).toBe(false);
    expect(inBestSeason(oyster, "2026-09-01")).toBe(true);
    expect(bestSeasonText(oyster)).toBe("Sep to Apr");
    expect(bestSeasonText(getSpecies("manila_clam"))).toBe("All year");
    expect(bestSeasonText(getSpecies("goose_barnacle"))).toBe("Nov to Mar");
  });
});

describe("nextGoodBeachDays", () => {
  it("picks the first day with a low enough tide, listing every good species", () => {
    const t = lows("2026-11-02", 10, 3, { "2026-11-05": -1 });
    const [day] = nextGoodBeachDays(["oyster", "manila_clam", "geoduck"], beach, t, DEFAULT_PREFS, {
      fromKey: "2026-11-02",
    });
    expect(day.date).toBe("2026-11-05");
    expect(day.picks.map((p) => p.speciesId).sort()).toEqual(["manila_clam", "oyster"]);
    expect(day.outsideBestSeason).toBe(false);
  });

  it("skips days DOH has closed and days outside the WDFW season", () => {
    const t = lows("2026-11-02", 10, -1);
    const closed = { ...beach, doh: { ...beach.doh!, status: "closed" as const } };
    expect(nextGoodBeachDays(["oyster"], closed, t, DEFAULT_PREFS, { fromKey: "2026-11-02" })).toEqual([]);
    const lateSeason = { ...beach, doh: { ...beach.doh!, oysterSeason: { start: "2026-11-08", end: "2026-12-31" } } };
    const [day] = nextGoodBeachDays(["oyster"], lateSeason, t, DEFAULT_PREFS, { fromKey: "2026-11-02" });
    expect(day.date).toBe("2026-11-08");
  });

  it("honors the user's days of the week and hours", () => {
    const t = lows("2026-11-02", 10, -1);
    // 2026-11-07 is a Saturday.
    const [sat] = nextGoodBeachDays(["oyster"], beach, t, { ...DEFAULT_PREFS, daysOfWeek: [6] }, { fromKey: "2026-11-02" });
    expect(sat.date).toBe("2026-11-07");
    const night = { ...DEFAULT_PREFS, window: { kind: "custom" as const, startMinutes: 0, endMinutes: 4 * 60 } };
    expect(nextGoodBeachDays(["oyster"], beach, t, night, { fromKey: "2026-11-02" })).toEqual([]);
  });

  it("waits for the best season, and falls back with a flag when there is none", () => {
    // Good tides every day from July through September.
    const t = lows("2026-07-01", 92, -1);
    const [day] = nextGoodBeachDays(["oyster"], beach, t, DEFAULT_PREFS, { fromKey: "2026-07-01", days: 92 });
    expect(day.date).toBe("2026-09-01");
    expect(day.outsideBestSeason).toBe(false);

    const [early] = nextGoodBeachDays(["oyster"], beach, t, DEFAULT_PREFS, { fromKey: "2026-07-01", days: 30 });
    expect(early.date).toBe("2026-07-01");
    expect(early.outsideBestSeason).toBe(true);

    const [any] = nextGoodBeachDays(["oyster"], beach, t, { ...DEFAULT_PREFS, ignoreBestSeason: true }, {
      fromKey: "2026-07-01",
      days: 92,
    });
    expect(any.date).toBe("2026-07-01");
  });

  it("prefers a best-season species on the same day", () => {
    const t = lows("2026-07-01", 3, -1);
    const [day] = nextGoodBeachDays(["oyster", "manila_clam"], beach, t, DEFAULT_PREFS, { fromKey: "2026-07-01" });
    expect(day.picks.map((p) => p.speciesId)).toEqual(["manila_clam"]);
  });

  it("drops today's low once its window has passed", () => {
    const t = lows("2026-11-02", 3, -1);
    const [day] = nextGoodBeachDays(["oyster"], beach, t, DEFAULT_PREFS, {
      fromKey: "2026-11-02",
      now: zonedTime("2026-11-02", 15 * 60),
    });
    expect(day.date).toBe("2026-11-03");
  });
});
