import { describe, expect, it } from "vitest";
import de from "./locales/de.json";
import en from "./locales/en.json";
import es from "./locales/es.json";
import esES from "./locales/es-ES.json";
import fr from "./locales/fr.json";
import itLocale from "./locales/it.json";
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
  it: itLocale,
  nb,
  "pt-BR": ptBR,
  "pt-PT": ptPT,
  sr,
};

describe("long timer question translations", () => {
  it.each(Object.entries(locales))(
    "asks about every timer type in %s",
    (locale, { longTimer }) => {
      for (const type of ["sleep", "feeding", "pumping", "tummyTime"] as const) {
        expect(longTimer[type].match(/{{duration}}/g)).toHaveLength(1);
        expect(longTimer[type].endsWith("?")).toBe(true);
      }
      expect(longTimer.chooseEnd).toBeTruthy();
      expect(longTimer.correct).toBeTruthy();
      if (locale !== "en") {
        expect(Object.values(longTimer)).not.toEqual(
          expect.arrayContaining([en.longTimer.sleep])
        );
      }
    }
  );

  it("keeps the agreed English question", () => {
    expect(en.longTimer).toEqual({
      sleep: "This sleep is {{duration}} long. When did it end?",
      feeding: "This feed is {{duration}} long. When did it end?",
      pumping: "This pumping session is {{duration}} long. When did it end?",
      tummyTime: "This tummy time is {{duration}} long. When did it end?",
      chooseEnd: "Choose the end time",
      correct: "It's correct, save it",
    });
  });
});
