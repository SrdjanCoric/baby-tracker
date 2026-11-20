import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import app from "../../app.json";
import en from "./locales/en.json";

function leaves(data: Record<string, unknown>, path = ""): string[] {
  return Object.entries(data).flatMap(([key, value]) => {
    const name = path ? path + "." + key : key;
    return value && typeof value === "object"
      ? leaves(value as Record<string, unknown>, name)
      : [name];
  }).sort();
}

describe("Norwegian Bokmål resources", () => {
  it("ships the English app keys and every reviewed tip group", () => {
    expect(app.expo.ios.infoPlist.CFBundleLocalizations).toContain("nb");
    const norwegian = JSON.parse(readFileSync("src/i18n/locales/nb.json", "utf8"));
    expect(leaves(norwegian)).toEqual(leaves(en));
    const tips = "src/data/tips";
    for (const file of readdirSync(join(tips, "en"))) {
      const readTips = (locale: string) => JSON.parse(readFileSync(join(tips, locale, file), "utf8")) as {id: string; text: string}[];
      const english = readTips("en");
      const translated = readTips("nb");
      expect(translated.map(tip => tip.id)).toEqual(english.map(tip => tip.id));
      expect(translated.every(tip => tip.text.trim())).toBe(true);
    }
  });

  it("ships new settings and amount labels in every supported locale", () => {
    for (const language of app.expo.ios.infoPlist.CFBundleLocalizations) {
      const locale = JSON.parse(readFileSync(`src/i18n/locales/${language}.json`, "utf8"));
      expect(locale.settings.norwegian).toBe("Norsk");
      expect(locale.common.notSet).toBeTruthy();
      for (const key of ["feedingSettings", "pumpingSettings", "title", "bottleAmount", "pumpedAmount",
        "tapToChange", "reset", "deviceHint", "invalidMl", "invalidOz", "duplicate"]) {
        expect(locale.quickAmounts[key], language + "." + key).toBeTruthy();
      }
    }
  });
});
