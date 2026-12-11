# Translating the website

Every page on sofibabytracker.com exists in ten languages. English is the source. A translation is a copy of the English file with the text translated and everything else left alone. The build (`node website/build.mjs`) turns the copies into localized URLs such as `/de/pricing` and `/de/blog/is-nara-baby-still-free`.

## Where translations go

| English source | Translation |
|---|---|
| `proposal/<page>.html` | `proposal/<locale>/<page>.html` |
| `blog/posts/<post>.md` | `blog/posts/<locale>/<post>.md` (same file name) |
| `blog/i18n/en.json` | `blog/i18n/<locale>.json` |

Locales and their folder names: `de`, `es` (Latin American Spanish), `es-ES` (Spanish for Spain), `fr`, `it`, `nb` (Norwegian Bokmål), `pt-BR`, `pt-PT`, `sr` (Serbian, Latin script).

## What to translate

- All visible text, including navigation, buttons, footer, the "Buy me a coffee" labels and table contents.
- `<title>`, `meta name="description"`, `og:title`, `og:description`, `twitter:*` text.
- The text attributes `alt`, `aria-label`, `title`, `placeholder`, `data-label` (table column names that phones show) and `data-less` (the "Show less" label on the reviews page).
- The subject and body of `mailto:` links (URL-encoded, after the `?`). Keep the email address.
- Human-readable strings inside the JSON-LD blocks (`name`, `text`, `headline`, `description` and similar). Keep the JSON valid and its keys, URLs, numbers and `@type` values unchanged.
- In blog posts: front matter `title` and `description`, headings, paragraphs, list items, table cells, link labels.

## What not to touch

- Every tag, class, id, `href`, `src`, SVG, inline style and script. Tags and attributes must stay in the same order as the English file; `node website/check-translations.mjs <locale>` compares them.
- `<html lang="en">`, the canonical link, `og:url` and the language menus (`<a href="#" hreflang="…">` with the language names). The build sets all of them for each language.
- Link targets, in HTML and in Markdown (`[label](/blog/…)`). Translate only the label. The build sends internal links to the same language.
- Blog front matter `slug`. It stays the English slug.
- Brand and product names: Sofi Baby Tracker, Sofi, App Store, Google Play, Apple Watch, iPhone, Android, Huckleberry, SweetSpot, Nara Baby, Robin, Napper, Baby Tracker by Amila, Ko-fi.
- Apple features that iOS shows translated (Live Activities, widgets, Dynamic Island) use the name iOS and the app use in that language, for example "Actividades en Directo" in Spain.
- Labels inside other apps (Huckleberry, Nara) stay in English in bold, because those apps show them in English.
- Facts: prices stay as in English (US dollars), dates stay the same, "checked in December 2026" stays. Do not add or drop claims, features, numbers or caveats.

## Blog specifics

- Headings keep the English anchor ids automatically, so in-page links such as `[below](#how-sofis-free-sleep-predictions-work)` stay as they are.

- The FAQ section heading must be exactly the `quickAnswers` value from `blog/i18n/<locale>.json`, as `## <value>`. Each FAQ entry stays on one line: `**Question?** Answer`. The build turns these into FAQ structured data.
- The store line (`**Get Sofi Baby Tracker free:** [App Store](…) · [Google Play](…)`) is removed by the build. Translate its label anyway and keep both links.
- Keep the Markdown block structure: the same headings, list items, table rows and columns, and quote lines, in the same order.
- In `blog/i18n/<locale>.json`, `indexTableNote` must keep the `{link}` placeholder, and `indexTableLink` is the label of that link.

## Voice

- Write the way a native-speaking parent would say it, not word for word. Short sentences, plain everyday words, warm but not cute.
- Address the reader the way the app does: du (German, Norwegian), tu (Italian), tú (both Spanish variants), vous (French), você (Brazil), você with "o seu bebé" (Portugal), vi (Serbian). Latin American Spanish is neutral: no vosotros, no voseo. Spanish for Spain uses vosotros where a plural is needed.
- Use the app's own names for features. The app's translations are in `src/i18n/locales/<locale>.json` at the repository root; match its terms (for example the name for nap predictions, wake windows, caregivers, tummy time, pumping).
- The previous localized homepage and support page wording, already approved by the owner, is in `website/src/locales/<locale>.json`. Reuse its phrasing where the same idea appears, but do not copy its em dashes.
- No em dashes (—). Use commas, colons, periods or parentheses.
- Titles and descriptions are for search results. Use the words parents in that country actually search for (for example "app para bebê" in Brazil, "Baby-Tracker App" in German), keep titles near 60 characters and descriptions near 155 where the language allows.
- Units and formats follow the language: decimal commas where usual, but keep prices exactly as in English ($9.99).

## Checking

1. `node website/check-translations.mjs <locale>` must print "Translations match the English structure."
2. `node website/build.mjs --locales=<locale> --out=<some temp folder>` must finish without errors. It fails on links that would leave the language, on a missing FAQ heading, and on draft markers.
