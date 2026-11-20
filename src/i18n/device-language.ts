import * as Localization from "expo-localization";
import type { LanguageCode } from "@/services/language-storage";

type ResolvedLanguage = Exclude<LanguageCode, "system">;

export function getDeviceLanguage(): ResolvedLanguage {
  const locales = Localization.getLocales()[0];
  const deviceLocale = locales?.languageCode ?? "en";
  const regionCode = locales?.regionCode;
  if (deviceLocale === "nb" || deviceLocale === "no" || deviceLocale === "nn") return "nb";
  if (deviceLocale === "sr") return "sr";
  if (deviceLocale === "es" && regionCode === "ES") return "es-ES";
  if (deviceLocale === "es") return "es";
  if (deviceLocale === "fr") return "fr";
  if (deviceLocale === "pt" && regionCode === "BR") return "pt-BR";
  if (deviceLocale === "pt") return "pt-PT";
  if (deviceLocale === "de") return "de";
  if (deviceLocale === "it") return "it";
  return "en";
}
