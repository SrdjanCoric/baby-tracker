import { describe, expect, it, vi } from "vitest";

const { getLocales } = vi.hoisted(() => ({ getLocales: vi.fn() }));
vi.mock("expo-localization", () => ({ getLocales }));
vi.unmock("@/i18n");

describe("initial device language", () => {
  it.each(["nb", "no", "nn"])("starts in Bokmål for %s", async (languageCode) => {
    vi.resetModules();
    getLocales.mockReturnValue([{ languageCode, regionCode: "NO" }]);
    const { default: i18n } = await import("@/i18n");
    expect(i18n.language).toBe("nb");
    expect(i18n.t("settings.norwegian")).toBe("Norsk");
  });
});
