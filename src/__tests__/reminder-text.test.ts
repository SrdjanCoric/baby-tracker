import { readdirSync, readFileSync } from "fs";
import path from "path";
import { describe, expect, it, vi } from "vitest";
import {
  REMINDER_LANGUAGES,
  REMINDER_TEXT,
  feedingReminderText,
  loadTokenLanguages,
  reminderLanguage,
  wakeWindowReminderText,
} from "../../supabase/functions/_shared/reminder-text";

const LOCALES_DIR = path.resolve(__dirname, "../i18n/locales");

function appMessages(language: string): Record<string, string> {
  const locale = JSON.parse(readFileSync(path.join(LOCALES_DIR, `${language}.json`), "utf8"));
  return locale.notificationMessages;
}

describe("server reminder text", () => {
  it("covers every language the app ships", () => {
    const appLanguages = readdirSync(LOCALES_DIR)
      .filter((file) => file.endsWith(".json"))
      .map((file) => file.replace(/\.json$/, ""))
      .sort();
    expect([...REMINDER_LANGUAGES].sort()).toEqual(appLanguages);
  });

  it.each([...REMINDER_LANGUAGES])("matches the app's %s reminder text", (language) => {
    const app = appMessages(language);
    expect(REMINDER_TEXT[language]).toEqual({
      feedingTitle: app.feedingReminderTitle,
      feedingBody: app.feedingReminderBody,
      feedingBodyWithName: app.feedingReminderBodyWithName,
      napTitle: app.wakeWindowNapTitle,
      napBody: app.wakeWindowNapBody,
      bedtimeTitle: app.wakeWindowBedtimeTitle,
      bedtimeBody: app.wakeWindowBedtimeBody,
    });
  });

  it("keeps the English reminders the server sent before", () => {
    expect(feedingReminderText("en", "Mia")).toEqual({ title: "Feeding Reminder", body: "Time to feed Mia" });
    expect(feedingReminderText("en")).toEqual({ title: "Feeding Reminder", body: "Time to feed" });
    expect(wakeWindowReminderText("en", false)).toEqual({ title: "Nap Time", body: "Wake window ended — time for a nap" });
    expect(wakeWindowReminderText("en", true)).toEqual({ title: "Bedtime", body: "Wake window ended — time for bed" });
  });

  it("writes reminders in the device's language", () => {
    expect(feedingReminderText("pt-BR", "Sofia")).toEqual({ title: "Lembrete de Alimentação", body: "Hora de alimentar Sofia" });
    expect(wakeWindowReminderText("de", true).title).toBe("Schlafenszeit");
  });

  it("puts a baby name with special characters in as written", () => {
    expect(feedingReminderText("en", "$& Ana").body).toBe("Time to feed $& Ana");
  });

  it.each([
    [null, "en"],
    [undefined, "en"],
    ["", "en"],
    ["xx", "en"],
    ["pt-BR", "pt-BR"],
    ["pt", "pt-PT"],
    ["es-ES", "es-ES"],
    ["es-MX", "es"],
    ["de-AT", "de"],
    ["no", "nb"],
  ])("reads the saved language %s as %s", (saved, expected) => {
    expect(reminderLanguage(saved)).toBe(expected);
  });
});

describe("loadTokenLanguages", () => {
  it("maps each device token to its saved language", async () => {
    const readLanguages = vi.fn().mockResolvedValue({
      data: [
        { device_token: "a", language: "pt-BR" },
        { device_token: "b", language: null },
      ],
      error: null,
    });

    const languages = await loadTokenLanguages(readLanguages, ["a", "b"]);

    expect(readLanguages).toHaveBeenCalledWith(["a", "b"]);
    expect(languages.get("a")).toBe("pt-BR");
    expect(languages.get("b")).toBe("en");
  });

  it("sends in English when the language column cannot be read", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const missingColumn = vi.fn().mockResolvedValue({ data: null, error: { code: "42703", message: "column does not exist" } });
    const failing = vi.fn().mockRejectedValue(new Error("network"));

    for (const readLanguages of [missingColumn, failing]) {
      const languages = await loadTokenLanguages(readLanguages, ["a"]);
      expect(languages.size).toBe(0);
      expect(reminderLanguage(languages.get("a"))).toBe("en");
    }
  });

  it("does not query without tokens", async () => {
    const readLanguages = vi.fn();
    expect((await loadTokenLanguages(readLanguages, [])).size).toBe(0);
    expect(readLanguages).not.toHaveBeenCalled();
  });
});
