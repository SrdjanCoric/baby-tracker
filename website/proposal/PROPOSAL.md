# Sofi website proposal (English only, for review)

**Decision needed:** approve the page set and copy below, then fill the yellow "TO VERIFY" tags. Nothing here is live or translated.

**How to review:** open `index.html` in a browser and click through. Yellow dashed tags are things only you can check or provide.

## Positioning

- **One line:** Sofi is the free baby tracker app. No ads, no subscriptions.
- **Homepage title:** Free Baby Tracker App – No Ads or Subscriptions | Sofi
- **Homepage H1:** Free Baby Tracker App — No Ads, No Subscriptions
- The homepage now stands on the broad search ("free baby tracker app"). Huckleberry is one short section with a link. The full comparison has its own page.
- Every page opens with a short **direct answer** paragraph. This is the bit Google and AI assistants tend to quote, so it names "Sofi Baby Tracker" in full.

## Pages in this proposal (P0)

| File | Live URL | Search it answers | Purpose |
|---|---|---|---|
| `index.html` | `/` | free baby tracker app | Say what Sofi is, show proof, send people to the stores |
| `pricing.html` | `/pricing` | is Sofi free, baby tracker no subscription | Prove "$0" and list what is not there |
| `huckleberry-alternative.html` | `/compare/huckleberry-alternative` | free Huckleberry alternative | Table + the import story (keep your history) |
| `two-parents.html` | `/baby-tracker-for-two-parents` | baby tracker for two parents, iPhone and Android | Explain sharing, invites, timer handover, offline |
| `sleep-predictions.html` | `/baby-sleep-predictions` | free baby sleep tracker, nap predictor, wake windows | Explain predictions honestly (start at 2 months, not medical advice) |
| `reviews.html` | `/reviews` | Sofi baby tracker reviews | Real App Store reviews, grouped by topic |
| `privacy.html` | `/privacy` | Sofi privacy policy | Same policy text, on our domain, on-brand |
| `best-free-baby-tracker-apps.html` | `/compare/best-free-baby-tracker-apps` | best free baby tracker apps | Flagship article. 8 apps compared; decision table first, full matrix lower (accordion on phones) |

Site-wide: same nav and footer on every page, footer links to all pages, breadcrumbs on sub-pages, one H1 each, own title and description each, FAQ blocks, language switcher kept.

## Later pages (list only, not designed)

- **Features:** feeding tracker, diaper tracker, growth charts, Apple Watch, offline.
- **Comparisons:** Nara alternative, Baby Daybook alternative, baby tracker with no subscription.
- **Free tools:** wake window calculator, baby age calculator.
- **Other:** guides, about, **changelog** (public list of fixes, shows the app is actively maintained), support, press.

## What you must verify or provide

1. **Competitor facts.** Both comparison pages are filled from your December 2026 research, each fact linked to its source; "Check the app" where the source did not say. Re-check when prices change.
2. **Huckleberry export steps.** The page only says "In Huckleberry, export your data as a CSV file." Add the exact menu path once checked.
3. **Timer handover.** Confirm one parent can start a timer and the other can stop it.
4. **Reviews.** No empty slots left. "Easy night logging" has no category yet; add it when a real, specific review exists.
5. **Privacy policy gaps.** The app code includes Sentry (crash reports) and push notifications, and has in-app "Delete Account". The policy text mentions none of these. It also does not list milestones or health logs. I kept the text unchanged and flagged it at the bottom of the page.
6. **Story wording.** I changed "$60–$120 a year" to "a yearly subscription", because the number is a competitor fact. Put it back only with a source.
7. **Re-check schedule** for the comparison pages (suggest every 3 months).

Already confirmed by you: no limits on babies, caregivers or history; you cover all running costs yourself.

Reviews in use: 9 App Store reviews and 1 Google Play review ("M P"), all five-star confirmed, quoted word for word. Rule: only five-star reviews that say something specific about why Sofi is useful. Praise-only reviews are left out ("kaylabatman", "Borislavka Kecman"). Ratings shown: "4.7 on the App Store" and "4.8 on Google Play", each linked to its store page, as of Dec 6, 2026; no rating counts (they look small and go stale).

**Held for translated pages (not used in English):**
- Italian: "L'app dei sogni" (Italy, Nov 14, 2026).
- Norwegian: "Forelder" by Nybakt (Norway, Nov 25, 2026): "Fungerer veldig bra. Har mange funksjoner som i andre apper er låst bak abbonement."
- Spanish: "La mejor app para mamás primerizas" by Celeste2201 (Colombia, Sep 9, 2026).

Google Play, five-star. **Copy the original-language text from Play Console first** (the console showed Google's machine translation):
- Spanish: CAROLINA PRIETO (Sep 18, 2026). Says it predicts naps and bedtime better than Napper when tracking consistently.
- Spanish: María Neir Morán Domínguez (Aug 19, 2026). Easy, beautiful and free; more popular apps didn't work for her because of subscriptions or interface.
- Portuguese (Portugal): Thiago Campos (Oct 1, 2026). Free, ad-free, predicts sleep; does everything Napper does, but for free.

## Rollout order

1. Homepage, pricing, privacy. No outside facts needed. Point the app-store privacy links at `/privacy`.
2. Two parents, sleep predictions, reviews. Needs item 3 (timer handover).
3. Huckleberry alternative. Needs items 1 and 2 for Huckleberry only.
4. Best free baby tracker apps. Needs all competitor checks. Publish last.
5. Later pages, starting with the Nara comparison and the wake window calculator.

## Translation

- **Translate now:** homepage, pricing, two parents, sleep predictions, privacy.
- **Reviews:** translate the page frame. Show reviews in their original language, local-language ones first.
- **English first:** both comparison pages. Prices and plans differ by country, so each language needs its own fact check.
- Until a page exists in a language, leave it out of that language's nav and hreflang (the tags that tell Google which language version to show).

## Build notes

- Prototypes link `../src/styles.css` and add `proposal.css`. The real build would move these into `build.mjs` as page templates.
- Each prototype has `noindex` and a "Design proposal" pill. Remove both at launch.
- Structured data (hidden labels for search engines) is in each page: site name, breadcrumbs, FAQ. The GitHub repo `github.com/SrdjanCoric/baby-tracker` is now public and is added to `sameAs`, the list of official profiles.
- No review-star markup. Google ignores star markup a site puts on its own reviews.
- Contrast fixes: darker green on buttons, darker gold on small labels, darker grey on small text. These would carry over to the live homepage.


Ratings: shown as "★ 4.7 on the App Store · 4.8 on Google Play" with no counts or dates (owner decision). Source, checked Dec 6, 2026: App Store Connect 4.7 (84 ratings, all countries); Play Console 4.846 (26 ratings). No aggregateRating structured data.
