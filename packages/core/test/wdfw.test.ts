import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  digDayFromRow,
  digDays,
  digPeriod,
  extractHarvestProfile,
  htmlToText,
  localMinutes,
  mergeDigDays,
  parseHarvestProfile,
  parseRazorDigs,
  razorBeachFor,
  scheduledDigDays,
  withScheduledDigs,
  type RazorDigDay,
} from "../src/index.ts";

describe("razor clam announcements", () => {
  it("parses the newspaper/news-release format", () => {
    const text = `Jan. 1, Saturday, 5:32 p.m.; -1.5 feet; Long Beach, Twin Harbors, Mocrocks`;
    const digs = parseRazorDigs(text, new Date("2021-12-09T00:00:00Z"));
    expect(digs).toHaveLength(1);
    expect(digs[0].date).toBe("2022-01-01");
    expect(digs[0].beaches).toEqual(["Long Beach", "Twin Harbors", "Mocrocks"]);
    expect(digs[0].lowTideFt).toBe(-1.5);
    expect(localMinutes(digs[0].lowTime!)).toBe(17 * 60 + 32);
  });

  it("parses the WDFW razor clam page format", () => {
    const text = [
      "Upcoming digs",
      "Monday, Oct. 26: Mocrocks only, low tide 7:18 p.m., -1.2 ft",
      "Tuesday, Oct. 27: Copalis only, low tide 8:01 p.m., -1.5 ft",
      "Long Beach and Twin Harbors remain closed until further notice.",
    ].join("\n");
    const digs = parseRazorDigs(text, new Date("2026-10-20T00:00:00Z"));
    expect(digs.map((d) => [d.date, d.beaches, d.lowTideFt])).toEqual([
      ["2026-10-26", ["Mocrocks"], -1.2],
      ["2026-10-27", ["Copalis"], -1.5],
    ]);
  });

  it("reads WDFW's Dec. 1, 2026 page: minus heights, approved status, no headline digs", () => {
    const text = readFileSync(new URL("./fixtures/wdfw-razor-2026-12-01.txt", import.meta.url), "utf8");
    const digs = parseRazorDigs(text, new Date("2026-12-02T15:00:00Z"), "tentative");
    expect(digs.map((d) => [d.date, d.beaches.join("+"), d.lowTideFt, d.status])).toEqual([
      ["2026-12-05", "Twin Harbors", 0.3, "approved"],
      ["2026-12-06", "Twin Harbors", -0.2, "approved"],
      ["2026-12-07", "Twin Harbors+Mocrocks", -0.4, "approved"],
      ["2026-12-08", "Twin Harbors+Mocrocks", -0.5, "approved"],
      ["2026-12-09", "Twin Harbors+Copalis", -0.5, "approved"],
      ["2026-12-10", "Twin Harbors+Copalis", -0.4, "approved"],
      ["2026-12-11", "Twin Harbors+Mocrocks", -0.2, "approved"],
    ]);
    expect(digs[0].lowTime!.toISOString()).toBe("2026-12-06T00:07:00.000Z");
    expect(digPeriod(digs[0].lowTime!)).toBe("PM");
  });

  it("marks digs under a tentative heading as tentative", () => {
    const text = [
      "Tentative dates during late afternoon/evening (noon to midnight only) low tides:",
      "Dec. 21, Monday, 4:13 p.m.; -0.6 feet; Long Beach, Twin Harbors",
      "Tentative morning digs:",
      "Mar. 30, Monday, 8:01 a.m.; \u22121.1 feet; Long Beach",
    ].join("\n");
    const digs = parseRazorDigs(text, new Date("2026-12-01T00:00:00Z"));
    expect(digs.map((d) => [d.date, d.status, d.lowTideFt])).toEqual([
      ["2026-12-21", "tentative", -0.6],
      ["2027-03-30", "tentative", -1.1],
    ]);
    expect(digPeriod(digs[1].lowTime!)).toBe("AM");
  });

  it("maps beach names to razor clam areas", () => {
    expect(razorBeachFor("Twin Harbors Beach SP")).toBe("Twin Harbors");
    expect(razorBeachFor("Potlatch SP")).toBeNull();
  });
});

describe("merging razor dig days", () => {
  const day = (date: string, beach: RazorDigDay["beach"], status: RazorDigDay["status"]): RazorDigDay => ({
    date,
    beach,
    status,
    lowAt: null,
    lowTideFt: null,
  });

  it("lets an approval replace tentative digs and cancel beaches it leaves out", () => {
    const merged = mergeDigDays(
      [day("2026-12-05", "Long Beach", "tentative"), day("2026-12-05", "Twin Harbors", "tentative"), day("2026-12-21", "Long Beach", "tentative")],
      [day("2026-12-05", "Twin Harbors", "approved")],
    );
    expect(merged.map((d) => `${d.date} ${d.beach} ${d.status}`)).toEqual([
      "2026-12-05 Long Beach cancelled",
      "2026-12-05 Twin Harbors approved",
      "2026-12-21 Long Beach tentative",
    ]);
  });

  it("never lets a tentative listing undo an approval", () => {
    const merged = mergeDigDays([day("2026-12-21", "Twin Harbors", "approved")], [day("2026-12-21", "Twin Harbors", "tentative")]);
    expect(merged[0].status).toBe("approved");
  });

  it("cleans up digs a bad parse stored on an approved date", () => {
    // The live table had Copalis and Mocrocks on Dec. 5 from the release headline.
    const stored = [
      { dig_date: "2026-12-05", razor_beach: "Copalis" as const },
      { dig_date: "2026-12-05", razor_beach: "Twin Harbors" as const, status: "approved" as const },
      { dig_date: "2026-12-21", razor_beach: "Twin Harbors" as const, status: "approved" as const },
    ].map(digDayFromRow);
    const merged = withScheduledDigs(stored);
    const on = (date: string) => merged.filter((d) => d.date === date).map((d) => `${d.beach} ${d.status}`);
    expect(on("2026-12-05")).toEqual(["Copalis cancelled", "Twin Harbors approved"]);
    // A stored approval outlives the tentative season schedule, and the
    // tentative beaches it left out that day are cancelled.
    expect(on("2026-12-21")).toEqual(["Long Beach cancelled", "Twin Harbors approved"]);
  });

  it("ships the current WDFW schedule", () => {
    const approved = scheduledDigDays("approved");
    expect(approved.filter((d) => d.date === "2026-12-07").map((d) => d.beach)).toEqual(["Mocrocks", "Twin Harbors"]);
    expect(approved.every((d) => d.lowAt && d.lowTideFt != null)).toBe(true);
    const tentative = scheduledDigDays("tentative");
    expect(new Set(tentative.map((d) => d.date)).size).toBe(7);
    expect(digDays([]).length).toBe(0);
  });
});

describe("harvest profile", () => {
  it("reads absence from WDFW wording", () => {
    const text = "Not much is known about shellfish resources on this beach. Oysters are not expected to be common at this location.";
    expect(parseHarvestProfile(text)).toEqual({ oyster: "absent" });
  });

  it("reads abundance and scarcity per sentence", () => {
    const text =
      "Manila clams and native littlenecks are abundant in the gravel. Butter clams are found lower on the beach. Few cockles.";
    expect(parseHarvestProfile(text)).toEqual({
      manila_clam: "abundant",
      native_littleneck: "abundant",
      butter_clam: "present",
      cockle: "scarce",
    });
  });

  it("extracts the section from page text", () => {
    const page = htmlToText(
      "<h2>Harvest profile</h2><p>Oysters are plentiful.</p><h2>Directions</h2><p>Park at the lot.</p>",
    );
    expect(extractHarvestProfile(page)).toBe("Oysters are plentiful.");
  });
});
