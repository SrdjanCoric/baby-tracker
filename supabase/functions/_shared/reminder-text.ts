// Text of the reminders this server sends, in each language the app ships.
// Copied from the app's notificationMessages strings; a test keeps them equal, so
// change the app's locale files first and then this table.
// No Deno or network APIs here, so the app's tests can import this file.

export const REMINDER_LANGUAGES = ["en", "sr", "es", "es-ES", "fr", "pt-PT", "pt-BR", "de", "it", "nb"] as const;

export type ReminderLanguage = typeof REMINDER_LANGUAGES[number];

interface ReminderText {
  feedingTitle: string;
  feedingBody: string;
  /** Contains {{babyName}}. */
  feedingBodyWithName: string;
  napTitle: string;
  napBody: string;
  bedtimeTitle: string;
  bedtimeBody: string;
}

export const REMINDER_TEXT: Record<ReminderLanguage, ReminderText> = {
  "en": {
    feedingTitle: "Feeding Reminder",
    feedingBody: "Time to feed",
    feedingBodyWithName: "Time to feed {{babyName}}",
    napTitle: "Nap Time",
    napBody: "Wake window ended — time for a nap",
    bedtimeTitle: "Bedtime",
    bedtimeBody: "Wake window ended — time for bed",
  },
  "sr": {
    feedingTitle: "Podsetnik za hranjenje",
    feedingBody: "Vreme je za hranjenje",
    feedingBodyWithName: "Vreme je za hranjenje - {{babyName}}",
    napTitle: "Vreme za dremku",
    napBody: "Budni period se završio — vreme za dremku",
    bedtimeTitle: "Vreme za spavanje",
    bedtimeBody: "Budni period se završio — vreme za spavanje",
  },
  "es": {
    feedingTitle: "Recordatorio de alimentación",
    feedingBody: "Es hora de alimentar",
    feedingBodyWithName: "Es hora de alimentar a {{babyName}}",
    napTitle: "Hora de siesta",
    napBody: "La ventana de vigilia terminó — hora de la siesta",
    bedtimeTitle: "Hora de dormir",
    bedtimeBody: "La ventana de vigilia terminó — hora de dormir",
  },
  "es-ES": {
    feedingTitle: "Recordatorio de alimentación",
    feedingBody: "Es hora de la toma",
    feedingBodyWithName: "Es hora de alimentar a {{babyName}}",
    napTitle: "Hora de siesta",
    napBody: "La ventana de vigilia terminó — hora de la siesta",
    bedtimeTitle: "Hora de dormir",
    bedtimeBody: "La ventana de vigilia terminó — hora de dormir",
  },
  "fr": {
    feedingTitle: "Rappel d'alimentation",
    feedingBody: "C'est l'heure du repas",
    feedingBodyWithName: "C'est l'heure de nourrir {{babyName}}",
    napTitle: "Heure de la sieste",
    napBody: "Fenêtre d'éveil terminée — c'est l'heure de la sieste",
    bedtimeTitle: "Heure du coucher",
    bedtimeBody: "Fenêtre d'éveil terminée — c'est l'heure de dormir",
  },
  "pt-PT": {
    feedingTitle: "Lembrete de Alimentação",
    feedingBody: "Hora de alimentar",
    feedingBodyWithName: "Hora de alimentar {{babyName}}",
    napTitle: "Hora da Sesta",
    napBody: "Janela de vigília terminou — hora para uma sesta",
    bedtimeTitle: "Hora de Dormir",
    bedtimeBody: "Janela de vigília terminou — hora de dormir",
  },
  "pt-BR": {
    feedingTitle: "Lembrete de Alimentação",
    feedingBody: "Hora de alimentar",
    feedingBodyWithName: "Hora de alimentar {{babyName}}",
    napTitle: "Hora da Soneca",
    napBody: "Janela de vigília terminou — hora para uma soneca",
    bedtimeTitle: "Hora de Dormir",
    bedtimeBody: "Janela de vigília terminou — hora de dormir",
  },
  "de": {
    feedingTitle: "Fütterungserinnerung",
    feedingBody: "Zeit zum Füttern",
    feedingBodyWithName: "Zeit, {{babyName}} zu füttern",
    napTitle: "Nickerchen-Zeit",
    napBody: "Wachfenster beendet – Zeit für ein Nickerchen",
    bedtimeTitle: "Schlafenszeit",
    bedtimeBody: "Wachfenster beendet – Zeit fürs Bett",
  },
  "it": {
    feedingTitle: "Promemoria poppata",
    feedingBody: "È ora di mangiare",
    feedingBodyWithName: "È ora di dare da mangiare a {{babyName}}",
    napTitle: "Ora del pisolino",
    napBody: "Finestra di veglia terminata — ora del pisolino",
    bedtimeTitle: "Ora della nanna",
    bedtimeBody: "Finestra di veglia terminata — ora della nanna",
  },
  "nb": {
    feedingTitle: "Måltidspåminnelse",
    feedingBody: "På tide med mat",
    feedingBodyWithName: "På tide å gi {{babyName}} mat",
    napTitle: "Lurtid",
    napBody: "Våkevinduet er over – på tide med en lur",
    bedtimeTitle: "Leggetid",
    bedtimeBody: "Våkevinduet er over – på tide med leggetid",
  },
};

/**
 * The language to write a reminder in. A token saved before the app sent its
 * language has none, and gets English, as every reminder was before.
 */
export function reminderLanguage(value: unknown): ReminderLanguage {
  if (typeof value !== "string") return "en";
  const exact = REMINDER_LANGUAGES.find((language) => language === value);
  if (exact) return exact;
  const base = value.split(/[-_]/)[0].toLowerCase();
  if (base === "pt") return "pt-PT";
  if (base === "no" || base === "nn") return "nb";
  return REMINDER_LANGUAGES.find((language) => language === base) ?? "en";
}

export function feedingReminderText(
  language: ReminderLanguage,
  babyName?: string | null
): { title: string; body: string } {
  const text = REMINDER_TEXT[language];
  return {
    title: text.feedingTitle,
    body: babyName ? text.feedingBodyWithName.split("{{babyName}}").join(babyName) : text.feedingBody,
  };
}

export function wakeWindowReminderText(
  language: ReminderLanguage,
  isBedtime: boolean
): { title: string; body: string } {
  const text = REMINDER_TEXT[language];
  return isBedtime
    ? { title: text.bedtimeTitle, body: text.bedtimeBody }
    : { title: text.napTitle, body: text.napBody };
}

type TokenLanguageRows = PromiseLike<{
  data: { device_token: string; language: string | null }[] | null;
  error: unknown;
}>;

/**
 * The saved language of each device token. Read on its own, so a database
 * without the language column still sends every reminder, in English.
 * `readLanguages` selects device_token and language for the given tokens from
 * user_push_tokens.
 */
export async function loadTokenLanguages(
  readLanguages: (deviceTokens: string[]) => TokenLanguageRows,
  deviceTokens: string[]
): Promise<Map<string, ReminderLanguage>> {
  const languages = new Map<string, ReminderLanguage>();
  if (deviceTokens.length === 0) return languages;
  try {
    const { data, error } = await readLanguages(deviceTokens);
    if (error) {
      console.warn("Could not read push token languages; sending in English:", error);
      return languages;
    }
    for (const row of data ?? []) {
      languages.set(row.device_token, reminderLanguage(row.language));
    }
  } catch (error) {
    console.warn("Could not read push token languages; sending in English:", error);
  }
  return languages;
}
