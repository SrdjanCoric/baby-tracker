# Sources for the blog drafts

Checked December 6, 2026. Prices are US App Store unless noted. All items checked. Notes below say where a fact comes from a second-party source.

## Sofi Baby Tracker (checked in the app's code and database)

- No paid tier, no in-app purchases, no ads code anywhere in the app.
- Nap and bedtime predictions use the baby's own sleep history (`src/utils/sleepPredictions.ts`). The app tells parents predictions start at 2 months.
- Nap reminders: Sleep settings, "Nap reminders" (`app/sleep/settings.tsx`). Needs an account.
- iPhone widgets: home screen (small, medium, large) and lock screen. They show the latest activities and the next predicted nap, with one-tap logging (`targets/widget/index.swift`). No Android widgets.
- Live Activity and Dynamic Island for running timers (`targets/widget/LiveActivity.swift`).
- Apple Watch: start and stop timers, log diapers (`targets/watch/index.swift`).
- PDF report "to share with your pediatrician": feeding, sleep, diapers, pumping, growth, tummy time, any date range, optional WHO growth charts (`app/settings/reports.tsx`).
- CSV export (`app/settings/export.tsx`).
- Caregivers: no limit in code or database. 6 households already have 4 caregivers.
- Import: Settings, "Import from another app", Huckleberry or Nara Baby, "Choose CSV file", then a preview (`app/settings/import.tsx`). Needs an account.
  - Huckleberry: sleep, feeds, solids, diapers, growth, pumping, medicine, tummy time.
  - Nara: breastfeeds, bottle feeds, combo feeds, sleep, diapers, growth, pumping. No solids or medicine.
- 8 languages (10 language versions: Spanish and Portuguese each have two regional versions): en, de, es, es-ES, fr, it, nb, pt-BR, pt-PT, sr (`src/i18n/index.ts`). The site says "8 languages".

## Huckleberry

- Plus $11.99/mo or $68.99/yr, Premium $14.99/mo or $119.99/yr: https://apps.apple.com/us/app/huckleberry-baby-child/id1169136078 (in-app purchases) and https://huckleberrycare.com/pricing. The website shows $5.74/mo and $9.99/mo billed yearly, which match the yearly prices.
- Plus also lists "live lock screen updates".
- Plus features (SweetSpot, insights, schedule creator, AI logging, enhanced reports, widgets, Apple Watch) and Premium features (sleep plans, Berry AI): https://huckleberrycare.com/pricing
- Free plan, sync by signing in to the same account, two-week trial: https://huckleberrycare.com/pricing
- Rating 4.9 from about 80,000 ratings: App Store listing above.
- Export steps: https://huckleberry.zendesk.com/hc/en-us/articles/4409286804627-Can-I-export-my-data-from-the-app (read in browser Dec 6: profile icon in menu bar, "Export tracking data as CSV", "Got it! Email it", link valid 24 hours, one CSV per child).
- Huckleberry imports Nara data: https://huckleberrycare.com/import/nara

## Nara Baby

- Official FAQ: 7-day trial starting with the first log, then $9.99/month or $99.99 lifetime; without a plan you can view and export but not add new tracking; billed through App Store or Google Play (so Nara is on Android): https://nara.com/pages/nara-baby-app-faqs
- Monthly $9.99, Lifetime $99.99 (also lower regional or promo prices listed): https://apps.apple.com/US/app/id1444639029
- What stays free without paying: no primary source found.
- App Store listing mentions "Create a nap routine based on wake windows"; cost not stated.
- Export steps: Nara has no public help page. Steps come from Huckleberry's import FAQ (https://huckleberrycare.com/import/nara, "Where do I find the CSV file from Nara Baby?"). Robin's site also tells users to export from Nara: https://www.robinbaby.com

## Robin Baby

- Pro $9.99/mo or $59.99/yr (a $39.99 option is listed with no period): https://apps.apple.com/app/id6762530883
- Pro-only features, 3-person free sharing, accounts after Aug 20, 2026: https://www.robinbaby.com
- No ads on the free plan: App Store listing above.
- Imports CSV: the FAQ names Huckleberry and Baby Tracker; the Import section names Nara Baby ("Export from Nara Baby, Huckleberry, Baby Tracker..."): https://www.robinbaby.com
- Plan name: "Premium" on the website, "Robin Baby Pro" in App Store in-app purchases. 7-day free trial, free CSV export.
- Paid for accounts after Aug 20, 2026: sleep predictions, widgets, last-feed Live Activity, custom insight ranges. Paid for everyone: Apple Watch, doctor summary, unlimited caregivers, AI, voice logging.

## Napper

- Napper Sleep $14.99/mo or $89.99/yr, Napper Complete $19.99/mo or $129.99/yr: https://apps.apple.com/app/id1491340863
- Features (nap predictions, nap alert, sleep sounds): https://napper.app
- Free vs paid (https://napper.app/en/pricing/): Free = daily sleep tracking, sleep schedule based on age. Napper Unlimited ($69.99/yr on website) = personalized sleep analysis, courses, sleep sounds, trends, track everything. The App Store also lists Sleep/Complete plans; posts use the website price. Read in a browser on Dec 6 (the table uses icons, so text-only readers miss the free/paid split). App Store: "Share it all with your partner and anyone else who helps out"; cost not stated.

## Baby Tracker by Nighp

- Plus $5.99/mo or $49.99/yr, Remove Ads $4.99, shows ads, "What's Next" cues in Plus, 4.8 from 231K ratings: https://apps.apple.com/app/id779656557
- Sync: listed under "Made for the whole family" in the App Store description. Plus only adds ad-free tracking and What's Next cues, so sync is not a Plus feature.

## Babylog

- Predictions, patterns and lock screen logging are in Babylog Plus, $6.99/month or $47.99/year (a $23.99 yearly option is also listed). iPhone only: https://apps.apple.com/app/id6785555713

## Sofi sleep predictions (for the "How it works" section)

- Uses the last 7 qualifying days (2+ naps a day under 13 months, 1+ from 13 months): `src/utils/sleepPredictions.ts` computeSleepModel.
- Shows predictions after 5 qualifying days: `src/utils/sleep-prediction-presentation.ts` (qualifyingDayCount < 5 shows "need more data").
- Median wake windows per nap position, before the last nap, and before bedtime; usual nap count; bedtime anchored to the median bedtime, max 45 minutes off.
- Naps under 20 minutes: bedtime also considers the wake time of the last proper nap.
- All usual naps done and bedtime too far: suggests an extra nap (predictAfterAllNaps).
- Imported sleeps go to the same sleep_sessions table, so they count.

## Baby Connect

- 7-day trial, subscription needed to keep saving entries, Family $49.99/yr: https://apps.apple.com/us/app/id326574411

## Baby Buddy

- Open source, self-hosted: https://docs.baby-buddy.net/ and https://github.com/babybuddy/babybuddy
