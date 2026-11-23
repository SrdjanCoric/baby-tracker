import { describe, expect, it } from "vitest";
import de from "./locales/de.json";
import en from "./locales/en.json";
import esES from "./locales/es-ES.json";
import es from "./locales/es.json";
import fr from "./locales/fr.json";
import italian from "./locales/it.json";
import nb from "./locales/nb.json";
import ptBR from "./locales/pt-BR.json";
import ptPT from "./locales/pt-PT.json";
import sr from "./locales/sr.json";

const locales = {
  de,
  en,
  es,
  "es-ES": esES,
  fr,
  it: italian,
  nb,
  "pt-BR": ptBR,
  "pt-PT": ptPT,
  sr,
};
const translated = Object.entries(locales).filter(([locale]) => locale !== "en");

type Texts = Record<string, Record<string, string>>;
const NEW_KEYS: Array<[section: string, key: string]> = [
  ["sleepPatterns", "dailyOverview"],
  ["sleepPatterns", "napTime"],
  ["sleepPatterns", "napCountColumn"],
  ["common", "addNote"],
  ["common", "editNote"],
  ["pumping", "notesPlaceholder"],
  ["achievements", "tapToDismiss"],
];
const OLD_NAP_CONTINUATION_TEXT: Record<string, string> = {
  de: "Wenn das Baby innerhalb dieser Zeit wieder einschläft, zählt es als dasselbe Nickerchen oder als morgendliche Fortsetzung des Nachtschlafs",
  en: "If baby goes back to sleep within this time, it counts as the same nap or morning night continuation",
  es: "Si el bebé vuelve a dormirse dentro de este tiempo, cuenta como la misma siesta o como continuación del sueño nocturno por la mañana",
  "es-ES": "Si el bebé vuelve a dormirse dentro de este tiempo, cuenta como la misma siesta o como continuación del sueño nocturno por la mañana",
  fr: "Si bébé se rendort dans ce délai, cela compte comme la même sieste ou comme la reprise du sommeil de nuit le matin",
  it: "Se il bambino si riaddormenta entro questo tempo, conta come lo stesso pisolino o come continuazione mattutina del sonno notturno",
  nb: "Sovner babyen igjen innen denne tiden, regnes det som samme lur eller samme nattesøvn om morgenen",
  "pt-BR": "Se o bebê voltar a dormir nesse intervalo, conta como a mesma soneca ou como continuação do sono noturno pela manhã",
  "pt-PT": "Se o bebé voltar a dormir nesse intervalo, conta como a mesma sesta ou como continuação do sono noturno de manhã",
  sr: "Ako beba ponovo zaspi u okviru ovog vremena, računa se kao ista dremka ili jutarnji nastavak noćnog sna",
};

describe("parent feedback round two translations", () => {
  it("has the approved English text", () => {
    expect(en.sleep.napContinuationDesc).toBe(
      "If your baby wakes and falls back asleep within this time, both sleeps count as one nap. Example: asleep 13:00–13:40, awake 10 min, asleep again 13:50–14:30 = one nap. This affects nap counts and nap predictions. Both sleeps still show in your timeline."
    );
    expect(en.sleepPatterns).toMatchObject({
      dailyOverview: "Daily Overview",
      napTime: "Nap Time",
      napCountColumn: "Naps",
    });
    expect(en.common).toMatchObject({ addNote: "Add note", editNote: "Edit note" });
    expect((en.pumping as Texts["pumping"]).notesPlaceholder).toBe("Add notes (optional)");
  });

  it.each(Object.entries(locales))("has every new string in %s", (_locale, translations) => {
    for (const [section, key] of NEW_KEYS) {
      const value = (translations as unknown as Texts)[section]?.[key];
      expect(value?.trim().length ?? 0, `${section}.${key}`).toBeGreaterThan(0);
    }
  });

  it.each(translated)("translates the new strings in %s", (locale, translations) => {
    const texts = translations as unknown as Texts;
    const english = en as unknown as Texts;
    // Short labels can match English by coincidence only in French ("Notes"-style cognates do not occur here).
    for (const [section, key] of NEW_KEYS) {
      expect(texts[section][key], `${locale} ${section}.${key}`).not.toBe(english[section][key]);
    }
    expect(texts.pumping.notesPlaceholder).toBe(texts.diaper.notesPlaceholder);
    expect(texts.sleepPatterns.napCountColumn).not.toMatch(/{{|\d/);
  });

  it.each(Object.entries(locales))(
    "replaces the nap continuation help line in %s with the example in that file's clock style",
    (locale, translations) => {
      const texts = translations as unknown as Texts;
      const text = texts.sleep.napContinuationDesc;
      // Every locale file writes 24-hour times as "13:30" (settings.24hourDesc), as the app shows them.
      expect(texts.settings["24hourDesc"]).toBe("13:30");

      expect(text).not.toBe(OLD_NAP_CONTINUATION_TEXT[locale]);
      expect(text).toContain("13:00–13:40");
      expect(text).toContain("13:50–14:30");
      expect(text).toContain("10 min");
      expect(text.split(/[.!?] /).length).toBeGreaterThanOrEqual(4);
      expect(text.toLowerCase()).toContain(texts.timeline.title.toLowerCase().split(" ")[0].slice(0, 6));
    }
  );
});
