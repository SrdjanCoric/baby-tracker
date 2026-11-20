# Task 0139: Early-user feedback fixes and Norwegian

**Branch**: `feature/feedback-fixes-and-norwegian`
**Depends on**: none
**Base**: `main`.
**Merges into**: `main`, through one PR, after the owner says push.
**Source**: conversation 2026-11-20 (feedback email from a parent of a premature newborn in Norway) · **User stories**: a parent reads notes in the timeline; corrects the time of a bottle or solid feed; logs past pumping sessions with a fixed-time machine without re-entering the same settings; sets quick amounts that fit a newborn; logs a past pumping session with an amount but no duration; uses the app in Norwegian.

## What to build

Six behaviours, delivered together on one branch by owner choice.

Screens with a visible change have decided mockups in light and dark. The implementer matches the "Proposed" frames exactly; "Today" frames are reference only. Each frame's dark twin sits to its right.

- `docs/design/feedback-fixes.html`: frames B, D, E, G and H, plus their insets and the "Text" box.
- `docs/design/quick-amounts.html`: frames e–h, plus the rules box.

### 1. Notes on timeline rows

Design: frame B of `docs/design/feedback-fixes.html`. Every timeline row whose entry has a non-empty note shows that note under the row's existing title and subtitle. This covers every entry type that stores a note: feeding (breast, bottle, solids), sleep, diaper, pumping, health, growth and tummy time. The row shows the first non-blank line of the note, trimmed, and cut to a single line with an ellipsis when it does not fit. Rows whose note is missing, empty or only whitespace look exactly as today.

### 2. Edit the time of bottle and solid feeds

The feeding edit screen lets the user change the start date and time of bottle and solid feeds, in place of today's read-only date and time. The design is frames D and E of `docs/design/feedback-fixes.html`. The control uses the edit screen's own colours.

- **Picker:** the same date-and-time picker the bottle "Log past" screen uses. The breast start section is not the model: it pairs the start with a duration or end, and bottle and solid feeds have neither.
- **Latest allowed start:** now. A future start is rejected with the same message bottle "Log past" shows. There is no one-minute floor.
- **Duplicate check:** when the start time changed, saving runs the same duplicate-entry check that breast-feed edits run when their time changes. If the time did not change, no check runs.
- Bottle and solid feeds record no duration, so nothing else about time becomes editable.
- Saving stores the new start time. Amount, content type, food fields and notes behave as today.

### 3. Remember "both sides at once" for pumping

On the pumping "Log past" screen, the "Both sides at once" switch starts in the position it had the last time a pumping entry was saved from that screen on this phone. First use (nothing saved yet) starts off, as today. The preference is per phone: not per baby, not synced, not shared with household members. The pumping edit screen keeps showing the entry's own value and does not change the preference.

### 4. Custom quick amounts

Feeding and pumping each get a settings screen reached the same way Sleep Settings is reached from the Sleep modal: a ⚙️ button on the right of the modal header.

- Routes: `/feeding/settings` (opened from the Feeding modal header, on every tab) and `/pumping/settings` (opened from the Pumping modal header).
- **Quick amounts section:** each settings screen shows the six amount buttons for that activity.
- **Unit:** the settings screen has its own ml/oz toggle, as in frame f. It starts from the app's Units setting.
- **Editing a button:** tapping one opens a number field with a Save button, as in frame f.
  - The new value is stored only when Save is tapped.
  - Validation errors show on Save.
  - Dismissing the field without Save discards the typed value, whatever it is.
  - **What closes the field:** Save, tapping the same button again, tapping a different button (which opens that one instead), or leaving the screen. Hiding the keyboard alone keeps the field open.
- **Reset to defaults:** restores the defaults for that activity in the unit currently shown.
  - It happens immediately, with no confirmation dialog.
  - Any open edit field closes and its typed value is discarded.
- The decided look is frames e, f, g and h of `docs/design/quick-amounts.html`, in both light and dark (each frame's dark twin sits to its right). Frames a–d show today's screens for reference.

Rules:

| Condition | Result |
| --- | --- |
| Nothing saved yet for this activity and unit | Today's defaults: ml 30, 60, 90, 120, 150, 180; oz 1, 2, 3, 4, 5, 6 |
| User enters a value in range that is not already in the list | Saved; the list is shown sorted smallest first |
| ml value not a whole number, or below 1, or above 500 | Rejected with an inline error; the old value stays |
| oz value not a multiple of 0.5, or below 0.5, or above 16 | Rejected with an inline error; the old value stays |
| Value typed with a decimal comma (e.g. "1,5") | Read as the same number with a decimal point (1.5), then checked by the rows above |
| Value equals another button in the same list | Rejected with an inline error; the old value stays |
| Field dismissed without tapping Save (empty or not) | No change |
| Save tapped with the field empty | Rejected with an inline error; the old value stays |
| Reset to defaults | That activity's list for the current unit returns to the defaults |

- There are always exactly six buttons.
- Four independent lists: feeding-ml, feeding-oz, pumping-ml, pumping-oz. Switching units shows the other list; neither list changes the other.
- Saved on this phone only: not per baby, not synced.
- **Feeding list is used by:** the bottle tab of the Feeding modal and feeding "Log past".
- **Pumping list is used by:** the pumping screen after Stop and pumping "Log past".
- **Unit on these screens:** each screen shows the list for its own ml/oz toggle, which already starts from the app's Units setting.
- **Tapping a button:** behaves as today (fills the amount).
- **After a settings change:** these screens stay open underneath the settings screen. When the user comes back, each one shows the newly saved list, including the pumping amount screen shown after Stop.
- The standalone bottle screen (`/feeding/bottle`) is out of scope. Nothing navigates to it on the base branch.

### 5. Optional pumping duration on past and edited entries

- Design: frames G (Log past) and H (edit) of `docs/design/feedback-fixes.html`.
  - The duration label reads "Duration (Optional)", built from the existing duration and "optional" strings the same way "Notes (Optional)" is.
  - An empty read-only Duration box is announced to screen readers as "Not set", a new key `common.notSet`, instead of "0 min".
- Pumping "Log past" can save an entry with an amount and no duration. The amount stays required, with today's rules.
- **Amount rule on the edit screen:**

  | Duration on save | Amount empty | Amount entered |
  | --- | --- | --- |
  | Empty (allowed only for entries stored without a duration) | Rejected with the amount-required message | Saved |
  | Entered | Saved as today (emptying the amount does not remove a stored amount) | Saved |

  An entered amount follows today's amount limits. Removing a stored amount on edit stays unsupported, as today.
- An entry saved without a duration has no end time and no duration, and no per-side durations.
- **Edit screen and existing durations:**
  - An entry that already has a stored duration keeps one. Emptying its duration on edit is rejected with today's "duration required" message. Clearing a stored duration is not supported.
  - Only entries stored without a duration may be saved with the duration still empty.
- In "separate sides" mode, all side-duration fields empty means no duration. Any side filled in follows today's rules.
- **Stored side when no duration is entered:**
  - **New "Log past" entry:** stored as "both", in either mode. The amount is the point of such an entry, and no side time was given.
  - **Edit:** keeps the entry's stored side unless the user changes the side controls. Saving a notes-only or amount-only change never rewrites the side.
- **Latest allowed start when no duration is entered:** now. The one-minute floor applies only when a duration is entered.
- A duration that is entered still follows today's rules (minimum 1 minute, maximum 1 hour).
- **Opening an entry with no duration on the edit screen:**
  - The Duration field and both side fields open empty in both modes. They never show "0", a duration worked out from the sides, or "now minus start time".
  - The stored side is kept, as below.
- **"Log past" with no side time entered:** Duration and side fields show empty, never "0".
- **Live pumping timer:** unchanged. Note that it can already save an entry with an amount and no duration or end (a short timed session where only the amount is kept). Those entries are in scope for every rule below, the same as imported and "Log past" entries without a duration.
- Everywhere a pumping entry is shown or counted (timeline, stats, reports, CSV export, duplicate detection, widget, Live Activity), an entry without a duration shows no duration text and never shows `NaN`, a negative number or a huge number.

### 6. Norwegian Bokmål

- Add Norwegian Bokmål as a supported language with locale code `nb`, using the reviewed translation files committed under `plans/translations/nb/`:
  - `app/nb.json`: the app's UI strings, same keys as the English locale.
  - `native/nb.json`: widget, Watch and Live Activity strings.
  - `tips/*.json`: the 12 tip files.
- Move them to where each locale's files live. The language becomes selectable in the language settings, in the owner onboarding language choice, and anywhere else the existing languages are listed. Its label key is `settings.norwegian`, added to every locale including `nb`. Like the other language labels, its value is "Norsk" in every locale.
- Phones whose preferred language is Norwegian (`nb`, `no` or `nn`) open the app in Bokmål when the user has not picked a language.
- **Widget and Watch strings:** generated for `nb` through the existing generator.
- **Device-language fallback in Swift:** the widget and Watch use it when the app language is "system". It must also map `nb`, `no` and `nn` to `nb`, matching the app's own device-language mapping. Otherwise they stay English on a Norwegian phone.
- Norwegian plural categories ("one" and "other") must work in the generated Swift.
- iOS lists `nb` as a supported localization.
- Strings added by behaviours 1–5 get Norwegian values too, and values in every existing locale.
- Remove the JSON files under `plans/translations/nb/` once they are in place. `plans/translations/nb/NOTES.md` stays; it is the proofreader's guide.

## Decided

- No database change in this task. — Pumping duration and end time are already nullable in the database; quick amounts and the "both sides" switch are per-phone preferences.
- Nara and Huckleberry imports must produce exactly the same records as before this task. That includes skipping rows they skip today and storing pumping sessions without a duration as today. — Owner requirement; imports share validators with the entry screens.
- Quick amounts and the "both sides at once" switch are stored per phone, never synced. — They describe the parent's own habits and equipment, not the baby; syncing would need schema work.
- Nynorsk and generic Norwegian phone settings get Bokmål. — No Nynorsk translation exists.
- Tips are translated faithfully to the English meaning, not adapted to Norwegian health guidance. — Owner decision; differences are listed for the proofreader.
- The medicine label shown for Tylenol in Norwegian is "Paracet"; Benadryl stays "Benadryl". — Owner decision.

## Clarifications

- Average pumping duration uses only entries with a recorded duration. Session and volume totals include amount-only entries.

## Non-goals

- Logging a 0 ml / 0 oz bottle feed. The current "more than 0" rule stays.
- Carrying typed values into the "Log past" screen.
- Prefilling pumping duration from earlier sessions.
- Removing a duration already stored on a pumping entry.
- A note-only health entry type.
- Growth chart time ranges or corrected age.
- Changing how many quick amount buttons there are, or offering quick amounts anywhere new.
- Fixing hard-coded English found during translation: the theme setting showing the raw "light"/"dark" value, `120ml` built without a space on Home, and one screen-reader error message passing an English word.
- Store listing, release notes or website text in Norwegian.

## Context

A parent of a premature newborn sent detailed feedback after backfilling several days of handwritten notes. This task covers the items the owner accepted. Notes already exist on every entry type listed in behaviour 1 but are not shown in the timeline. Bottle and solid feeds already store a start time; only the edit UI lacks a picker. The Nara and Huckleberry readers already store pumping sessions without a duration when the source has none, so such rows exist in real data today, and the edit-screen prefill problem in behaviour 5 can already be hit with imported rows. The parent offered to proofread the Norwegian text; `plans/translations/nb/NOTES.md` lists term choices and the tips whose English advice differs from Norwegian guidance.

## Implementation work

- [x] Timeline rows show the first line of a non-empty note, one line, ellipsised; rows without a note are unchanged — proven in `app/(tabs)/timeline.component.test.tsx` and `src/components/TimelineItem.component.test.tsx`
- [x] Bottle and solid feed edits change the start date and time under the bottle "Log past" start rules (latest start is now, future rejected) and run the duplicate check when the time changed — proven in `app/edit/feeding.component.test.tsx`
- [x] Pumping "Log past" restores the last saved "both sides at once" position on this phone and defaults to off — proven in `app/pumping/manual.component.test.tsx`
- [x] `/feeding/settings` and `/pumping/settings` open from a ⚙️ in their modal headers and edit four per-phone quick amount lists under the rules table, including the close actions and reset — proven in new `app/feeding/settings.component.test.tsx` and `app/pumping/settings.component.test.tsx`
- [x] The four in-scope screens with quick amount buttons use the saved list for their toggled unit — proven in `app/feeding/index.component.test.tsx`, `app/feeding/manual.component.test.tsx`, `app/pumping/index.component.test.tsx` and `app/pumping/manual.component.test.tsx`
- [x] Widget and Watch resolve a Norwegian device language to `nb` and show Norwegian plurals correctly — proven in `scripts/native-strings-generator.test.mjs`
- [x] Pumping "Log past" and edit save an entry with amount and no duration; the edit screen shows an empty duration for such entries; entered durations keep today's limits — proven in `src/validators/pumping.test.ts`, `app/pumping/manual.component.test.tsx` and `app/edit/pumping.component.test.tsx`
- [x] Nara and Huckleberry imports produce the same records as before, including pumping sessions without a duration — proven in `src/services/import/nara-reader.test.ts` and `src/services/import/huckleberry-reader.test.ts`
- [x] Norwegian Bokmål is selectable and complete in app strings, native strings and tips, with every locale carrying every new key — proven in a new `src/i18n/norwegian-locales.test.ts` plus the existing locale tests
- [x] A phone language of `nb`, `no` or `nn` picks Bokmål when no app language is chosen — proven in a new `src/contexts/language-context.test.ts`

## Implementation evidence

- Mixed code and localization change, canonical validation tier, implemented test-first.
- The feeding and pumping component tests save settings while a logging screen is mounted and assert that its buttons update. The settings tests exercise validation, persistence, reset, and draft dismissal.
- The short-timer provider test passes the actual amount-only record through statistics, PDF reporting, and CSV, and verifies Live Activity cleanup. Timeline, widget snapshot, and duplicate detection tests cover their distinct handling of missing times.
- Device-language, locale parity, native generator, onboarding, and tip selection tests cover Norwegian. All 14 relocated JSON files match the reviewed content except for new app labels.
- The installed Xcode Swift 6.4.2 compiler crashes compiling the existing shared-session concurrency test on the base commit. The Swift gate passes using the installed Command Line Tools Swift 6.3.3 and its macOS 26.5 SDK for host tests. Widget and Watch production typechecks still use Xcode's platform SDKs.

## Human checkpoints

- [ ] [verify] On the iOS simulator, in light and in dark appearance, compare the changed screens with their "Proposed" frames in `docs/design/feedback-fixes.html` and `docs/design/quick-amounts.html` · Expected: they match · Failure: a visible difference in layout, colour or text · Reason: pixel layout and theming are not covered by component tests.
- [ ] [verify] On the iOS simulator, set the app language to Norsk, then open Home, Timeline, the Feeding modal (each tab), Pumping (before and after Stop), Sleep, Settings, Feeding settings and Pumping settings · Expected: all visible text is Norwegian and nothing is cut off, overlapping or wrapped so it hides a control · Failure: English text on these screens, or clipped or overlapping labels · Reason: text fit on real screen sizes cannot be checked by unit or component tests.

## Acceptance criteria

- [x] Verify timeline, stats, reports, CSV export, duplicate detection, widget, and Live Activity with a pumping entry that has an amount but no duration or end time. Wherever the entry is displayed, exported, or counted, the missing duration produces no duration text, NaN, negative value, or spurious elapsed time.

- [x] `npm run test:unit` passes.
- [x] `npm run test:component` passes.
- [x] `npx vitest run src/services/import/` passes with no change to existing import test expectations.
- [x] `npm run native:strings:check` and `npm run audit:native-locales` pass with `nb` included.
- [x] `npm run test:widget:swift` passes.
- [x] No JSON files remain under `plans/translations/nb/` on the branch.
- [ ] The [verify] checkpoint is confirmed by the owner.
