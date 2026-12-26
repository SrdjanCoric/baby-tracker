/**
 * Holiday decorations run from 24 December to the end of 2 January, every year,
 * by the phone's own date.
 */
export function isHolidaySeason(date: Date): boolean {
  const month = date.getMonth();
  const day = date.getDate();
  return (month === 11 && day >= 24) || (month === 0 && day <= 2);
}

const SNOWFALL_START_HOUR = 7;
const SNOWFALL_END_HOUR = 21;

/** Falling snow plays in the daytime only, never during a night feed. */
export function isSnowfallHour(date: Date): boolean {
  const hour = date.getHours();
  return hour >= SNOWFALL_START_HOUR && hour < SNOWFALL_END_HOUR;
}

const SOUTHERN_ZONE_PREFIXES = [
  "Australia/",
  "Antarctica/",
  "America/Argentina/",
  "Brazil/",
  "Chile/",
];

const SOUTHERN_ZONES = new Set([
  "NZ",
  "NZ-CHAT",
  "America/Araguaina",
  "America/Asuncion",
  "America/Bahia",
  "America/Belem",
  "America/Buenos_Aires",
  "America/Campo_Grande",
  "America/Catamarca",
  "America/Cordoba",
  "America/Coyhaique",
  "America/Cuiaba",
  "America/Eirunepe",
  "America/Fortaleza",
  "America/Guayaquil",
  "America/Jujuy",
  "America/La_Paz",
  "America/Lima",
  "America/Maceio",
  "America/Manaus",
  "America/Mendoza",
  "America/Montevideo",
  "America/Noronha",
  "America/Porto_Acre",
  "America/Porto_Velho",
  "America/Punta_Arenas",
  "America/Recife",
  "America/Rio_Branco",
  "America/Rosario",
  "America/Santarem",
  "America/Santiago",
  "America/Sao_Paulo",
  "Africa/Blantyre",
  "Africa/Brazzaville",
  "Africa/Bujumbura",
  "Africa/Dar_es_Salaam",
  "Africa/Gaborone",
  "Africa/Harare",
  "Africa/Johannesburg",
  "Africa/Kigali",
  "Africa/Kinshasa",
  "Africa/Luanda",
  "Africa/Lubumbashi",
  "Africa/Lusaka",
  "Africa/Maputo",
  "Africa/Maseru",
  "Africa/Mbabane",
  "Africa/Nairobi",
  "Africa/Windhoek",
  "Asia/Dili",
  "Asia/Jakarta",
  "Asia/Jayapura",
  "Asia/Makassar",
  "Asia/Ujung_Pandang",
  "Atlantic/South_Georgia",
  "Atlantic/St_Helena",
  "Atlantic/Stanley",
  "Indian/Antananarivo",
  "Indian/Chagos",
  "Indian/Christmas",
  "Indian/Cocos",
  "Indian/Comoro",
  "Indian/Mahe",
  "Indian/Mauritius",
  "Indian/Mayotte",
  "Indian/Reunion",
  "Pacific/Apia",
  "Pacific/Auckland",
  "Pacific/Bougainville",
  "Pacific/Chatham",
  "Pacific/Easter",
  "Pacific/Efate",
  "Pacific/Fakaofo",
  "Pacific/Fiji",
  "Pacific/Funafuti",
  "Pacific/Gambier",
  "Pacific/Guadalcanal",
  "Pacific/Marquesas",
  "Pacific/Nauru",
  "Pacific/Niue",
  "Pacific/Norfolk",
  "Pacific/Noumea",
  "Pacific/Pago_Pago",
  "Pacific/Pitcairn",
  "Pacific/Port_Moresby",
  "Pacific/Rarotonga",
  "Pacific/Tahiti",
  "Pacific/Tongatapu",
  "Pacific/Wallis",
]);

/** True where late December is summer, so snow would look out of place. */
export function isSouthernTimeZone(timeZone: string | undefined): boolean {
  if (!timeZone) return false;
  return (
    SOUTHERN_ZONES.has(timeZone) ||
    SOUTHERN_ZONE_PREFIXES.some((prefix) => timeZone.startsWith(prefix))
  );
}

export function isSnowSeason(
  date: Date,
  timeZone: string | undefined = Intl.DateTimeFormat().resolvedOptions().timeZone
): boolean {
  return isHolidaySeason(date) && !isSouthernTimeZone(timeZone);
}

const NEW_YEAR_GREETING_START_HOUR = 8;
const NEW_YEAR_GREETING_END_HOUR = 20;

/** The New Year message shows on 1 and 2 January from 08:00 up to 20:00, phone time. */
export function isNewYearGreetingTime(date: Date): boolean {
  const hour = date.getHours();
  return (
    date.getMonth() === 0 &&
    date.getDate() <= 2 &&
    hour >= NEW_YEAR_GREETING_START_HOUR &&
    hour < NEW_YEAR_GREETING_END_HOUR
  );
}
