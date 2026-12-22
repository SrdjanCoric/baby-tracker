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

describe("growth percentile translations", () => {
  it.each(Object.entries(locales))(
    "explains the 24-month limit in %s",
    (locale, { growth }) => {
      expect(growth.percentilesUpTo24Months).toContain("24");
      if (locale !== "en") {
        expect(growth.percentilesUpTo24Months).not.toBe(
          en.growth.percentilesUpTo24Months
        );
      }
    }
  );
});
