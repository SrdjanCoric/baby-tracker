import { describe, expect, it } from "vitest";
import {
  initialSideDurationForm,
  resolveNewSideDurationForm,
  resolveSideDurationForm,
  toggleBothSidesAtOnce,
  type StoredSideDuration,
} from "./side-duration-form";

const stored = (overrides: Partial<StoredSideDuration>): StoredSideDuration => ({
  side: "left",
  durationSeconds: 900,
  ...overrides,
});

describe("initialSideDurationForm", () => {
  it("opens Both at once when each side ran for the whole feed", () => {
    expect(
      initialSideDurationForm(
        stored({ side: "both", durationSeconds: 900, leftDurationSeconds: 900, rightDurationSeconds: 900 })
      )
    ).toEqual({ bothAtOnce: true, durationText: "15", leftText: "", rightText: "" });
  });

  it("opens Both at once for a both-sided entry without side minutes", () => {
    expect(initialSideDurationForm(stored({ side: "both" })).bothAtOnce).toBe(true);
  });

  it("opens separate sides for a both-sided entry whose sides ran one after the other", () => {
    expect(
      initialSideDurationForm(
        stored({ side: "both", durationSeconds: 1200, leftDurationSeconds: 600, rightDurationSeconds: 600 })
      )
    ).toEqual({ bothAtOnce: false, durationText: "20", leftText: "10", rightText: "10" });
  });

  it("puts the whole feed on the stored side when an entry has no side minutes", () => {
    expect(initialSideDurationForm(stored({ side: "right", durationSeconds: 1200 }))).toEqual({
      bothAtOnce: false,
      durationText: "20",
      leftText: "",
      rightText: "20",
    });
  });
});

describe("toggleBothSidesAtOnce", () => {
  it("keeps the total when switching on and off", () => {
    const on = toggleBothSidesAtOnce({ bothAtOnce: false, durationText: "20", leftText: "10", rightText: "5" });
    expect(on).toEqual({ bothAtOnce: true, durationText: "15", leftText: "10", rightText: "5" });
    expect(toggleBothSidesAtOnce({ ...on, durationText: "15" })).toEqual({
      bothAtOnce: false,
      durationText: "15",
      leftText: "15",
      rightText: "",
    });
  });
});

describe("toggleBothSidesAtOnce with nothing typed", () => {
  it("leaves Duration blank instead of a zero", () => {
    expect(
      toggleBothSidesAtOnce({ bothAtOnce: false, durationText: "", leftText: "", rightText: "" })
    ).toEqual({ bothAtOnce: true, durationText: "", leftText: "", rightText: "" });
  });
});

describe("resolveSideDurationForm", () => {
  it("makes Duration follow the sides once a side is edited", () => {
    const entry = stored({ side: "right", durationSeconds: 1800, rightDurationSeconds: 1800 });
    const initial = initialSideDurationForm(entry);
    const result = resolveSideDurationForm(entry, initial, { ...initial, rightText: "20" });
    expect(result).toMatchObject({
      changed: true,
      sidesChanged: true,
      durationSeconds: 1200,
      side: "right",
      leftSeconds: 0,
      rightSeconds: 1200,
    });
  });

  it("adds a newly entered side to a feed that had no side minutes", () => {
    const entry = stored({ side: "left", durationSeconds: 1200 });
    const initial = initialSideDurationForm(entry);
    expect(resolveSideDurationForm(entry, initial, { ...initial, rightText: "5" })).toMatchObject({
      durationSeconds: 1500,
      leftSeconds: 1200,
      rightSeconds: 300,
    });
  });

  it("keeps exact stored seconds and the stored side when nothing is edited", () => {
    const entry = stored({ side: "both", durationSeconds: 1234, leftDurationSeconds: 700, rightDurationSeconds: 400 });
    const initial = initialSideDurationForm(entry);
    expect(resolveSideDurationForm(entry, initial, initial)).toEqual({
      changed: false,
      sidesChanged: false,
      durationSeconds: 1234,
      side: "both",
      leftSeconds: 700,
      rightSeconds: 400,
    });
  });

  it("names the last finished side when both separate sides have minutes", () => {
    const entry = stored({
      side: "both",
      durationSeconds: 900,
      leftDurationSeconds: 600,
      rightDurationSeconds: 300,
      lastFinishedSide: "right",
    });
    const initial = initialSideDurationForm(entry);
    expect(resolveSideDurationForm(entry, initial, { ...initial, leftText: "5" }).side).toBe("right");
    expect(
      resolveSideDurationForm({ ...entry, lastFinishedSide: undefined }, initial, { ...initial, rightText: "7" }).side
    ).toBe("left");
  });

  it("saves Both at once as each side running for the whole Duration", () => {
    const entry = stored({ side: "both", durationSeconds: 900, leftDurationSeconds: 900, rightDurationSeconds: 900 });
    const initial = initialSideDurationForm(entry);
    expect(resolveSideDurationForm(entry, initial, { ...initial, durationText: "12" })).toEqual({
      changed: true,
      sidesChanged: true,
      durationSeconds: 720,
      side: "both",
      leftSeconds: 720,
      rightSeconds: 720,
    });
  });

  it("switching to Both at once keeps the total and marks both sides", () => {
    const entry = stored({ side: "both", durationSeconds: 900, leftDurationSeconds: 600, rightDurationSeconds: 300 });
    const initial = initialSideDurationForm(entry);
    expect(resolveSideDurationForm(entry, initial, toggleBothSidesAtOnce(initial))).toMatchObject({
      changed: true,
      durationSeconds: 900,
      side: "both",
      leftSeconds: 900,
      rightSeconds: 900,
    });
  });

  it("leaves Duration unset when Both at once is cleared", () => {
    const entry = stored({ side: "both" });
    const initial = initialSideDurationForm(entry);
    expect(resolveSideDurationForm(entry, initial, { ...initial, durationText: "" }).durationSeconds).toBeUndefined();
  });

  it("treats a re-typed value with a leading zero as unchanged", () => {
    const entry = stored({ side: "left", durationSeconds: 900, leftDurationSeconds: 900 });
    const initial = initialSideDurationForm(entry);
    expect(resolveSideDurationForm(entry, initial, { ...initial, leftText: "015" }).changed).toBe(false);
  });
});

describe("resolveNewSideDurationForm", () => {
  const blank = (bothAtOnce: boolean) => ({ bothAtOnce, durationText: "", leftText: "", rightText: "" });

  it("has no Duration until something is typed", () => {
    expect(resolveNewSideDurationForm(blank(false))).toMatchObject({ changed: false, durationSeconds: 0 });
  });

  it("adds up separate sides and names the side that has minutes", () => {
    expect(resolveNewSideDurationForm({ ...blank(false), rightText: "12" })).toEqual({
      changed: true,
      sidesChanged: true,
      durationSeconds: 720,
      side: "right",
      leftSeconds: 0,
      rightSeconds: 720,
    });
    expect(resolveNewSideDurationForm({ ...blank(false), leftText: "10", rightText: "5" })).toMatchObject({
      durationSeconds: 900,
      side: "left",
    });
  });

  it("saves Both at once as each side running for the whole Duration", () => {
    expect(resolveNewSideDurationForm({ ...blank(true), durationText: "15" })).toMatchObject({
      durationSeconds: 900,
      side: "both",
      leftSeconds: 900,
      rightSeconds: 900,
    });
  });
});
