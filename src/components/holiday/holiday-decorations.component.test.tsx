import { act, render, screen } from "@testing-library/react-native";
import { Dimensions } from "react-native";
import { SantaHat } from "./SantaHat";
import { SnowCap } from "./SnowCap";

const HIDDEN = { includeHiddenElements: true };

function renderDecorations() {
  render(
    <>
      <SantaHat />
      <SnowCap borderTopWidth={2} borderSideWidth={1} />
    </>
  );
}

function setTextSize(fontScale: number) {
  jest
    .spyOn(Dimensions, "get")
    .mockReturnValue({ width: 390, height: 844, scale: 3, fontScale });
}

describe("holiday decorations", () => {
  let zone: jest.SpyInstance;

  beforeEach(() => {
    jest.useFakeTimers();
    setTextSize(1);
    zone = jest
      .spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions")
      .mockReturnValue({ timeZone: "Europe/Belgrade" } as Intl.ResolvedDateTimeFormatOptions);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it("shows during the season without catching touches or screen readers", () => {
    jest.setSystemTime(new Date(2026, 11, 24, 0, 0));
    renderDecorations();
    for (const id of ["santa-hat", "snow-cap"]) {
      expect(screen.queryByTestId(id)).toBeNull();
      expect(screen.getByTestId(id, HIDDEN).props.pointerEvents).toBe("none");
    }
  });

  it("disappears by itself when 1 January ends", () => {
    jest.setSystemTime(new Date(2027, 0, 1, 23, 59, 30));
    renderDecorations();
    expect(screen.getByTestId("santa-hat", HIDDEN)).toBeTruthy();
    act(() => jest.advanceTimersByTime(60000));
    expect(screen.queryByTestId("santa-hat", HIDDEN)).toBeNull();
    expect(screen.queryByTestId("snow-cap", HIDDEN)).toBeNull();
  });

  it("shows the hat but no snow where it is summer", () => {
    jest.setSystemTime(new Date(2026, 11, 25, 12));
    zone.mockReturnValue({ timeZone: "Australia/Sydney" });
    renderDecorations();
    expect(screen.getByTestId("santa-hat", HIDDEN)).toBeTruthy();
    expect(screen.queryByTestId("snow-cap", HIDDEN)).toBeNull();
  });

  it("hides the hat when large text would push the baby out of its circle", () => {
    jest.setSystemTime(new Date(2026, 11, 25, 12));
    setTextSize(1.5);
    renderDecorations();
    expect(screen.queryByTestId("santa-hat", HIDDEN)).toBeNull();
  });
});
