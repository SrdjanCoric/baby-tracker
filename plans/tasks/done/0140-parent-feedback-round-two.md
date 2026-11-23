# Task 0140: Parent feedback round two: morning sleep question, daily sleep overview, notes while logging, and three fixes

**Branch**: `feature/parent-feedback-round-two`
**Depends on**: 0139
**Source**: conversation 2026-11-23 (feedback email from a parent using a 7:00–20:00 day) · **User stories**: a parent logs a past early-morning sleep and it is saved with the right type; reads each day's nap time, night sleep, nap count and total in one place; reads an achievement message before it disappears; understands what nap continuation does; stops feeding reminders by switching them off; writes a note while a timer runs or while logging a diaper.

## What to build

Seven behaviours, delivered together on one branch by owner choice.

Screens with a visible change have decided mockups in light and dark. The implementer matches the "Proposed" frames exactly; "Today" frames are reference only. Each frame's dark twin sits to its right. Dashed orange outlines mark what changes and are not part of the design.

- `docs/design/parent-feedback-round-two.html`: the index of every screen change, and the frames for the timeline nap count (1C), the whole Summary screen (2B), a bedtime saved as night (3B), the toast (4) and the nap continuation text (5B). Its numbers are worked out from a sample week and are illustrations.
- `docs/design/log-past-morning-question.html`: frame B and table C.
- `docs/design/daily-sleep-summary.html`: frames D1 and D2 and the "Rules" box.
- `docs/design/notes-at-logging.html`: frames 1b, 1c, 1d, 2b, 3b, 4b, 4c, 5b, 6b and the "New strings" table.

Where a mockup and this file disagree, this file wins. Two known differences: table C of the first mockup has no row for "a first nap is set" (row 2 below), and the Rules box of the second says each column's mean equals the average above it, which this file does not promise.

### 1. "Log past" sleep asks the morning question

On the sleep "Log past" screen, tapping "Log Sleep" for some early-morning sleeps shows the existing morning question card ("Was this the first nap or back to sleep?" with "First nap" and "Back to sleep") in place of the pinned "Log Sleep" button. Tapping an answer saves the sleep and leaves the screen the way "Log Sleep" does today. Design: frame B of `docs/design/log-past-morning-question.html`. The card is the existing one, unchanged, and shows the logged sleep's start date and time.

**Terms.** *Day start* is the baby's configured day start hour, with today's fallback when none is set. *Morning window* is the time from 3 hours 3 minutes before day start up to, but not including, day start (3:57–6:59 for a 7:00 day start), on the calendar date of the sleep's start, in the phone's local time, the same clock the screen uses for its type guess today. *A first nap is set* means another saved, non-deleted sleep of this baby starts in the same morning window, starts earlier than the logged sleep, and is recorded as a confirmed first nap.

**Decision table.** Evaluated in order; the first matching row applies.

| # | Logged sleep | On "Log Sleep" | Saved type | Saved morning state |
|---|---|---|---|---|
| 1 | Starts outside the morning window | Saves at once, as today | Today's rule (minutes on each side of day start and day end) | As today |
| 2 | Starts in the window, and a first nap is set | Saves at once | Nap, whatever its end time | Confirmed first nap |
| 3 | Starts in the window, ends later than day start, no first nap set | Question card replaces the button | "First nap" → nap · "Back to sleep" → night | Confirmed first nap · confirmed night continuation |
| 4 | Starts in the window, ends at or before day start, no first nap set | Saves at once | Night | Confirmed night continuation |

Edges, for a 7:00 day start: a start at exactly 3:57 is in the window; 3:56 and 7:00 are not. An end at exactly 7:00 is row 4; an end at 7:01 is row 3. A confirmed first nap that starts later than the logged sleep does not count as "set" for it.

**Flow rules.**

- Validation and the existing duplicate or overlap warning run first, exactly as today. If the parent cancels the warning, nothing is saved and no card shows. If they continue through it, the decision table applies.
- While the card is showing, changing the start or end time hides the card and brings "Log Sleep" back. The next tap on "Log Sleep" evaluates the table again with the new times.
- While the save is in flight both card buttons are disabled, so a second tap cannot save twice.
- Leaving the screen without answering saves nothing.
- The answer overrides today's minute-count type guess and the timer's awake-gap rule. Whether a night sleep is logged before it, and how long the baby was awake, play no part on this screen.
- The screen passes the morning state from the table to the save itself, so the save does not work out its own. Rows 2, 3 and 4 store a confirmed state, never the "automatic" or "unresolved" states, because those two are re-evaluated on every read and could start asking later (for example when a night sleep is logged afterwards, or the earlier first nap is deleted).
- A sleep saved through "Log past" is therefore never left needing a morning answer: after any row above, the home sleep card and the sleep screen do not ask the morning question about that sleep, on this phone or on another household phone after sync, whatever is logged, edited or deleted around it later. The one exception is today's edit screen: when the parent changes that sleep's own times there, the edit screen works out the morning state again, as it does for any sleep; that stays. Row 1 sleeps start outside the window and are never asked about, as today.
- The same screen is used during new-owner onboarding; the rules apply there too.
- "A first nap is set" must be answered correctly for any date the parent can pick on this screen, not only recent days.

### 2. Daily Overview on the sleep Summary

Stats → Sleep → Summary gets a "Daily Overview" card as its last card, directly below the nap schedule card, in all three ranges (7, 14 and 30 days). Design: frames D1 and D2 of `docs/design/daily-sleep-summary.html`.

- **Rows.** One row per day of the selected range, newest first. The days are exactly the days the Summary averages on the same screen already cover: finished days only, today left out.
- **Columns.** Day, Nap Time, Night Sleep, number of naps, Total.
- **Nap or night comes from the saved type.** Each sleep counts as a nap or as night sleep according to the type stored on the entry. That type is set when the sleep is saved (a morning answer, or else the app's clock rule over the whole sleep at stop, at "Log past" or at import) and changes only when the parent edits the entry. Summary does not work it out again from the clock. So a 5:55–8:21 sleep saved as night counts as night sleep.
- **A sleep timer is saved with the same type whoever stops it.** Today, when the phone that runs the timer stops it, the type is decided at stop: a morning answer if there is one, otherwise the clock rule over the whole sleep. When another household member stops it, or when a phone saves the entry after the timer was stopped elsewhere, the type guessed from the start hour is saved unchanged, so a bedtime started at 19:40 with a 20:00 day end is saved as a nap. This task makes every stop decide the type the first way.

  | Sleep timer stopped by | Morning answer on the timer | Saved type |
  |---|---|---|
  | Anyone, any phone | "First nap" | Nap |
  | Anyone, any phone | "Back to sleep" | Night |
  | Anyone, any phone | None | Clock rule over the whole sleep, start to stop, with the baby's day start and day end |

- **Which Summary figures follow the saved type.** Every figure on Summary that sorts sleeps into nap and night, and the Daily Overview rows:

  | Figure | After this task |
  |---|---|
  | Average night sleep, the night/nap split bar | Saved type |
  | Naps per day, average nap time, average nap length, the count of days with naps | Saved type |
  | Nap schedule card | Saved type |
  | Average bedtime, average wake time, the bedtime and wake time trend, bedtime consistency, night wakings | Saved type (they are built from the night sleeps) |
  | Daily Overview rows | Saved type |
  | Average total sleep, longest stretch | Unchanged; they never looked at nap or night |
  | Daily bars | Unchanged; they keep cutting by the clock |

- **What follows from that, and is intended.**
  - A morning sleep saved as night ("Back to sleep", or table row 4 of behaviour 1) belongs to the night before: its time is in that night's sleep, its end is that night's wake time, and the awake gap before it counts as a night waking.
  - A morning sleep saved as a nap is a nap on its own date and does not move the wake time.
  - A night sleep that started before the first day of the range belongs to a night outside the range: it sets no bedtime or wake time and adds no night waking for the range's first day. (Without this, a "Back to sleep" sleep on the first morning would read as a 5:55 AM bedtime.)
  - If the parent changes day start or day end later, sleeps already saved keep their saved type in Summary. Today Summary re-sorts old sleeps by the new hours; that stops.
- **What each number counts.** The rows are built from the same per-day figures the Summary averages are computed from (each day's nap time, night sleep time and nap count):
  - A night sleep counts wholly on the day it started. A night that starts Monday evening and ends Tuesday morning is Monday's night sleep, including the part after midnight and after Tuesday's day start.
  - A night sleep that starts after midnight but before day start counts on the day before. With a 7:00 day start, a night sleep starting Tuesday 1:00 or Tuesday 5:55 is Monday's night sleep.
  - A nap counts wholly on the calendar date it started, for both its time and the nap count.
  - Only time inside the finished days of the range counts. The part of a sleep after today's day start, or before the first day of the range, is left out, as the averages do today.
  - Sleeps logged on top of each other are joined into one block first, as today. The block counts once, with the saved type of the sleep in it that starts earliest.
  - Total is Nap Time plus Night Sleep of that row.
  - How naps are counted otherwise follows whatever the averages do today.
  - A running sleep timer is not counted until it is stopped, as in the rest of Summary.
- **When there is no nap schedule card** (too few naps to show one), the Daily Overview is still the last card.
- **Rows versus averages.** In ordinary weeks each column averages out to the figure shown above it. This is not a guarantee: the averages keep their own divisors (they skip days without sleep, and the nap-time average skips days without naps) and their own handling of the range edges, and none of that changes here apart from the saved type.
- **Box height and scrolling.** The rows sit in a box exactly seven rows tall in every range. At 7 days all rows fit and the box does not scroll. At 14 and 30 days the newest seven show and the rest scroll inside the box. Dragging inside the box scrolls the rows; dragging anywhere else scrolls the page as today. 14 and 30 days behave identically apart from the number of rows.
- **Empty days.** Whenever Summary shows its existing "No Sleep Data" state, there is no card; when that state shows is unchanged. Whenever Summary shows its averages, the card shows with one row per finished day of the range, and a day with nothing logged shows zero values in the same format the Summary tiles use for zero. That includes the case where every finished day is empty and only today has sleep: all rows read zero, next to the zero averages.
- **Babies under three months.** The card is the same for every age, with all five columns. Summary hides its other night figures for a baby under three months; that stays, and the Daily Overview still shows Night Sleep for them.
- **Durations** use the same format as the Summary tiles.

The Day view, the Week view and the Summary daily bars are unchanged. They split sleeps by the clock under their own rules, so one day can read slightly differently there; that is known and stays.

### 3. Achievement toast: tap to dismiss, 10 seconds

The small achievement toast on the home screen (for example "First Solid Food!") can be dismissed by tapping it and otherwise closes by itself after 10 seconds, in place of today's 4 seconds with no tap. Its text, look, position and the rule for when it appears are unchanged. The toast's progress bar runs over the 10 seconds. A tap closes the toast with the same exit animation the timeout uses. A tap and the timeout both clear the pending achievement exactly as today's timeout does, once. The full-screen celebration for major achievements is unchanged.

### 4. Nap continuation help text

The help line under the "Nap Continuation" setting on the sleep settings screen is replaced. English source:

> If your baby wakes and falls back asleep within this time, both sleeps count as one nap. Example: asleep 13:00–13:40, awake 10 min, asleep again 13:50–14:30 = one nap. This affects nap counts and nap predictions. Both sleeps still show in your timeline.

The setting itself, its options and its behaviour are unchanged.

### 5. Feeding reminders really switch off

Switching "Feeding Reminders" off or on in notification settings stores the value the parent just chose on the server, for every baby the signed-in user can access, not only the selected baby. The same holds for changing the reminder interval. After the parent switches reminders off and the write succeeds, the server sends this user no feeding reminder for any of their babies.

| Action | Server preference afterwards, for each of the user's babies |
|---|---|
| Switch off | disabled, with the interval this phone's settings hold |
| Switch on | enabled, with the interval this phone's settings hold |
| Change interval | the new interval, with the enabled state this phone's settings hold |
| Any of the above while signed out | no server write, as today |
| A server write fails for one baby | the other babies are still written; the failure is logged as today; the phone's own setting keeps the parent's choice |

Both values always come from this phone's settings after the change, never from what the server held before; a baby with no server preference yet gets one. Babies the user can access are every baby in the app's baby list for the signed-in user at that moment (own and household babies), the same list the baby switcher shows. No baby in that list keeps an older value after the action. The bottle, solids and feeding "Log past" screens also sync the selected baby's preference when they open; that stays, and it too must send the phone's current value.

### 6. Notes while logging

Design: `docs/design/notes-at-logging.html`.

**Running timers** (sleep, breast feeding, tummy time, pumping): the running timer screen shows a collapsed "Add note" row directly under the start time row (frames 1b, 2b, 3b, 4b). Who has this screen stays as it is today: a phone used without an account shows it for its own timers; a phone signed in as the parent who started the timer shows the running timer screen (the phone that started it, and any other phone signed in to the same account). A phone signed in as another household member sees the timer on its home card with Stop and Pause, cannot open the running timer screen, and so cannot add a note.

- Tapping the row opens a notes field with the label "Notes" and a "Done" control (frame 1c). "Done" closes the keyboard and folds the field back into the row.
- When a note exists, the row shows the note's first non-blank line, trimmed and cut to one line with an ellipsis (frame 1d). Tapping it reopens the field with the full text for editing. Clearing the text brings "Add note" back. A note that is only whitespace counts as no note.
- The note can be added and changed any number of times while the timer runs, including while it is paused.
- Stopping the timer on this phone saves the note onto the entry's existing notes field, whichever control on this phone stops it: the timer screen, the home card, the widget, the watch or the Lock Screen. Stopping stays one tap; no extra step is added. The note is read by the stop itself, not held by the timer screen, so a stop from the home card, the widget, the watch or the Lock Screen saves it with no change to their native code.
- **Pumping:** the amount step that follows Stop shows the same row with the note carried over (frame 4c). It can be added or changed there, and the save on that step stores it. Cancel on that step returns to the running timer as today and clears the typed amount as today, but keeps the note, including edits made on the amount step.
- **Where the note lives while the timer runs:** on this phone only, together with the phone's running timer for that baby and activity. The note belongs to that one running timer: when the timer ends in any way, the note is cleared, and it never appears on a later timer.

| Event while a note exists | Result |
|---|---|
| Leave the timer screen and reopen it | Note still there |
| App closed or killed and reopened while the timer runs | Note still there |
| Stop on this phone | Saved on the entry |
| Timer stopped from another phone | This phone's note is lost |
| Two phones signed in to the same account each typed a note | Each phone keeps its own; the phone that stops the timer saves its own note, the other phone's note is lost |
| A new timer for the same baby and activity starts later | Starts with no note |
| Timer discarded | Note is dropped with the timer |
| Sleep, breast feed or pumping session under a minute, which is not kept today | Dropped with the session, as today |
| Tummy time under a minute, which is kept today | Saved on the entry |
| Switch baby while both babies have running timers | Each baby's timer keeps its own note |
| Another household phone looks at the same running timer | Does not see the note |

- The Stop control stays reachable on a 390×844 screen with the note field closed, and again after "Done". This holds on the sleep screen when the morning question card is showing too.

**Diaper:** the diaper quick-log screen and the diaper "Log past" screen each get a notes field below the type list (frames 5b, 6b). The label is the existing diaper "Notes" string and the placeholder is the existing diaper notes placeholder, as the mockup shows (the edit screen's "Notes (optional)" label is not used here). A non-empty note is saved on the entry, trimmed; an empty or whitespace-only one is saved as no note.

**After saving,** notes are changed on the existing edit screens, which already have a notes field for all five types. Notes already show in the timeline (task 0139).

### 7. A continued nap counts as one nap in the timeline and in Summary

Today the "Nap Continuation" setting joins naps only for the next-nap prediction and the widget's "naps done today". The timeline's day card and Summary count every logged sleep as its own nap. This task makes them join naps by the prediction's gap rule and leave out naps under its 15-minute limit, so the help text in behaviour 4 is true everywhere.

**Rule.** Take the day's naps (saved type nap, after overlapping logs are joined as today) in start order. A nap that starts no more than the nap continuation time after the previous nap ended belongs to the same nap as that previous one. Chains join: three sleeps with two short gaps are one nap. The time is the baby's "Nap Continuation" setting as it is now, with today's fallback of 25 minutes when none is set.

**Too short to be a nap.** After joining, a nap shorter than 15 minutes is not counted as a nap, the same limit the prediction uses. Its length is measured the way the prediction measures it: from the start of its first sleep to the end of its last. Its asleep time still counts in Nap Time and Total, and it still shows in the timeline list.

| Naps logged (setting 25 min) | Counted as |
|---|---|
| 13:00–13:40, 13:50–14:30 (awake 10 min) | 1 nap |
| 13:00–13:40, 14:05–14:30 (awake exactly 25 min) | 1 nap |
| 13:00–13:40, 14:06–14:30 (awake 26 min) | 2 naps |
| 9:00–9:30, 9:40–10:00, 10:10–10:40 | 1 nap |
| A nap, then a night sleep 10 minutes later | Not joined; only naps join with naps |
| A single nap 15:00–15:10 | 0 naps; its 10 minutes still count in Nap Time and Total |
| A single nap 15:00–15:15 (exactly 15 min) | 1 nap |
| 15:00–15:08, 15:13–15:21 (16 min of sleep, 21 min start to end) | 1 nap |
| Two 1-hour naps and a 10-minute nap at 15:00, far apart | 2 naps, Nap Time 2 h 10 min |

**Where it applies.**

| Figure | After this task |
|---|---|
| Timeline day summary: the nap count shown on the Sleep filter | Joined, counted naps. Night sleeps are counted as today. (The default filter shows no sleep count today and gets none) |
| Timeline day summary: the sleep line and its sleep time | Shown whenever the day has any sleep time, even when no nap is counted (for example a lone 10-minute nap). The time includes every sleep |
| Summary: naps per day, Daily Overview "Naps" column | Joined naps |
| Summary: average nap length | Counted naps only: the asleep time of each whole joined nap, without the awake gap inside it. A too-short nap is left out of both the time and the count here |
| Summary: nap schedule card | Counted naps only, numbered within the calendar date the nap started (today a nap before day start is numbered as the previous day's last nap; a 5:55 "First nap" must be that date's Nap 1). Its "of M days" counts days with a counted nap. A joined nap is one nap: it starts when its first sleep starts and its length is the asleep time of all its sleeps |
| Summary: the count of days with naps ("N of M" under average nap time, and that average's divisor) | Unchanged: a day with any nap time counts, a too-short nap included |
| Nap Time (Summary average and Daily Overview column), Total, night figures | Unchanged; they add up all asleep time, too-short naps included, and no awake gap is added |
| Timeline list of entries | Unchanged; every logged sleep still shows as its own row |
| Next-nap prediction, widget, home card | Unchanged |

- A joined nap counts on the calendar date its first sleep started.
- Changing the setting later re-counts earlier days with the new time. Nothing is stored.
- The timeline day card keeps deciding nap or night the way it does today; only the joining is added.

### Text and translations

Every new or changed string exists in all ten app languages: de, en, es, es-ES, fr, it, nb, pt-BR, pt-PT, sr. Norwegian Bokmål (`nb`) arrives with task 0139 and is in scope the same as the others.

| String | English |
|---|---|
| Nap continuation help line (existing key, new text) | See behaviour 4 |
| Daily Overview card title | Daily Overview |
| Nap time column | Nap Time |
| Nap count column | Naps |
| Collapsed note row | Add note |
| Screen-reader label for the row when it shows a note | Edit note |
| Pumping notes placeholder | Add notes (optional) |

- Reuse existing strings wherever the mockups say so (night sleep, total, day, notes, done, the existing placeholders, the morning question and its two answers).
- The nap count header is a new fixed string; do not borrow the plural form used for "N naps".
- Each translation uses the words that language's file already uses for nap, night sleep, notes and timeline, so the new text matches the screens around it. Norwegian follows the term choices in `plans/translations/nb/NOTES.md`.
- The example times in the nap continuation text are written the way that language writes clock times.
- If the toast needs a screen-reader hint for "tap to dismiss", it is a string like any other and is translated in all ten languages.

## Decided

- This task takes over the Summary part of postponed task 0089 (Summary reads the saved type; the nap schedule numbers naps by calendar date). The rest of 0089 (Day view, Week view, daily bars) stays postponed and is not built here — owner chose in this task to leave those three views on the clock.
- All seven behaviours ship as one task on one branch — owner choice, same as task 0139.
- No database change, no new server function, no change to the reminder edge function — owner choice; behaviour 5 is fixed by sending the right value from the app.
- The reminder interval is written for every baby too, not only the on/off switch — it goes through the same broken path; owner informed.
- "Log past" asks by start-in-window and end-after-day-start only, never by awake gap or logged night sleep — owner choice; the parent is already filling in a form and the minute count gets this case wrong.
- After a set first nap, later sleeps that start in the window are naps without asking — owner choice.
- The duplicate or overlap warning stays a warning the parent can continue through — owner choice.
- Daily Overview lives on Summary, not on the Day view — owner choice; the Day view must not get shorter.
- A night sleep counts on the day it started — owner choice; it matches the Summary averages and "Monday night".
- Summary figures and Daily Overview rows use the saved nap/night type — owner choice; otherwise a parent's "Back to sleep" answer would still count as a nap there.
- Sleeps already saved keep their saved type in Summary after the parent changes day start or day end — owner choice; the history stays as it was logged.
- A sleep timer is saved with the same type whoever stops it — owner choice; the start-hour guess saved by another member's stop is a bug, and Summary would show it once it trusts the saved type.
- Assumption the implementation may lean on: when the phone that runs a sleep timer stops it, the saved type is decided from the whole sleep (the clock rule, or the morning answer), and "Log past", imports and a time change on the edit screen use the same clock rule. Evidence: the stop, "Log past", import and edit code, read during planning.
- The Daily Overview is the same card for every age, Night Sleep column included — owner choice; one layout, and each row still adds up.
- Rows are not guaranteed to average out exactly to the figures above them — owner choice; the averages' divisors and range edges stay as they are.
- Only a phone that shows the running timer screen can add a note, and the phone that stops the timer saves its own note — follows from today's screens and from keeping the note on the phone; the owner confirmed other household members cannot add one.
- Cancel on the pumping amount step keeps the note — owner choice.
- 14 and 30 days scroll inside a seven-row box rather than expanding the page — owner choice.
- Toast: tap to dismiss, 10 second fallback, no message history — owner choice.
- No "continued nap" label in the timeline and no merging of saved sleeps — owner choice.
- The timeline day card and Summary count a continued nap as one nap, with the same gap rule the prediction uses — owner choice; the help text says "both sleeps count as one nap" and the screens must agree with it.
- A nap under 15 minutes is not counted as a nap, but its time stays in Nap Time and Total — owner choice; ten minutes is too short to be a nap, and the baby still slept.
- The awake gap inside a joined nap is never counted as sleep — follows from Nap Time and Total staying unchanged.
- A note typed while a timer runs stays on this phone until Stop; losing it when another phone stops the timer is accepted — owner choice; carrying it on the server needs a database function and can come later.
- A second device on the same account with its own reminder switch still on is left alone, and can switch reminders back on for that account when it opens a feeding screen — owner choice; accepted as a non-issue, the sync on open stays.
- Assumption the implementation may lean on: every sleep, feeding, tummy time, pumping and diaper entry already stores a note locally and in its server table, and every edit screen already edits it. Evidence: storage types and migration 001, confirmed during planning.
- Assumption: the server sends feeding reminders only for preference rows marked enabled. Evidence: the current reminder query, read during planning.

## Clarifications

- "Log past", when the lookup for an earlier first nap fails (for example offline) and no first nap is found on the phone: a sleep that would save at once as night (table row 4) shows the question card instead. A first nap found on the phone still saves a nap without asking.
- Feeding reminders: the sync done when a feeding screen opens writes every baby in the user's list, not only the selected baby, so a server value left over from before the fix is repaired without the parent touching the switch.
- skipped (minor): PF-5 — stray seconds can flip the 7:00 and 3:57 edges on "Log past" — worst case is one extra question, and the answer is still right.
- skipped (minor): PF-8 — the note row can replace just-typed text when its storage read lands late — the window is a few milliseconds and the next keystroke heals it.

## Non-goals

- The sleep timer's morning question, its awake-gap rule and the home sleep card behaviour for timer sleeps.
- The sleep edit screen (it already has a nap/night switch).
- Re-typing sleeps saved before this change.
- Blocking overlapping sleeps.
- Changing the Day view, the Week view or the Summary daily bars, or making their day splits agree. The Summary figures change only in using the saved type.
- Showing today in the Daily Overview.
- An achievement or message history.
- Sharing a running timer's note with other household phones, or keeping it when another phone stops the timer.
- Notes on bottle, solids, health, growth or other "Log past" screens (they already have them), and fixing the bottle and solids notes labels.
- Syncing reminder settings between a user's phones.
- Changes to the native Watch app, widget or Live Activity code. Their stops save the note through the app's own stop.

## Context

A parent with a 7:00–20:00 day wrote in. Their 5:55–8:21 sleep, logged through "Log past", was saved as a nap because 81 minutes fall after 7:00 and 65 before; the screen never asked, and the morning question only surfaced later on the home card under the timer's rules. The timer flow already asks the morning question when a sleep starts in the window after a logged night and more than the nap continuation time awake; that flow stays as it is.

Feeding reminders: the notification settings switch saves the new value on the phone and then syncs to the server with the value from before the tap, so switching off writes "enabled" for the selected baby; other babies are never updated at that moment. The server sends reminders every five minutes from the server preference alone. Unverified at runtime; found by reading the code.

Summary today shows 7/14/30-day averages, daily bars and a nap schedule, and excludes today. The app splits a day three ways (averages, daily bars, Day view); the overview follows the averages so the screen agrees with itself.

The achievement toast is the only message on the home screen that closes by itself.

Notes: no timer stop path writes a note today. Sleep, breast feed and pumping sessions under a minute are discarded on stop; tummy time under a minute is kept. A running timer belongs to the signed-in user, so a second phone on the same account restores it and shows the running screen. The "Log past" screen reads the sleeps already in memory and does not load older ranges itself; older sleeps are loaded on demand elsewhere, and how far back the default list goes was not checked. The pumping amount step may need to scroll and avoid the keyboard once it holds a note field. On the sleep screen, the morning question card plus an open note field can exceed the screen height.

Nap counting: the prediction joins sleeps whose gap is at most the nap continuation time, and then ignores a joined stretch under 15 minutes, measured start to end with the gap included. The joining rule and the 15-minute limit are copied here; counting the gap as sleep is not.

Mockup sample numbers are illustrations; the rules in this file decide.

## Implementation work

- [ ] "Log past" sleep follows the four-row decision table, including the 3:57, 7:00 and 7:01 edges, a first nap that starts later than the logged sleep, and a day start other than 7:00 — proven in `src/utils/__tests__/sleepPredictions.test.ts`
- [ ] "Log past" sleep shows the question card in place of the button, saves the chosen type on an answer, hides the card when a time changes, saves nothing when left unanswered, keeps the duplicate warning first, shows the logged sleep's start date and time on the card, finds an earlier confirmed first nap on a date outside the sleeps already loaded, disables both answers while the save is in flight, and behaves the same when opened from onboarding — proven in `app/sleep/manual.component.test.tsx`
- [ ] A sleep saved through "Log past" under any table row is not reported as needing a morning answer afterwards — proven in `src/utils/__tests__/sleepPredictions.test.ts`
- [ ] A sleep timer stopped by another household member, or saved on a phone after a stop elsewhere, gets the same type as a stop on the phone that runs it: the morning answer, otherwise the clock rule over the whole sleep — proven in `src/services/timer-lifecycle.test.ts`, `src/services/timer-adapters/sleep-timer-adapter.test.ts`
- [ ] Every Summary figure listed as "Saved type" counts each sleep by its saved type: a morning sleep saved as night that the clock would call a nap counts on the night before and sets that night's wake time; a night sleep that started before the range's first day sets no bedtime, wake time or night waking in the range; saved types survive a change of day start or day end; joined overlapping sleeps take the earliest sleep's type — proven in `src/utils/sleep-patterns.test.ts`
- [ ] Daily Overview rows: one per finished day, newest first, with nap time, night sleep, nap count and total taken from the per-day figures the averages use, by saved type, including a night that starts after midnight and a sleep that runs past today's day start — proven in `src/utils/sleep-patterns.test.ts`
- [ ] Summary shows the Daily Overview card below the nap schedule in all three ranges, in a seven-row box that scrolls only at 14 and 30 days, with zero rows and the empty state as specified, as the last card when there is no nap schedule card, and with all five columns for a baby under three months — proven in `src/components/sleep-patterns/SummaryView.component.test.tsx`
- [ ] Summary counts a continued nap as one nap in naps per day, the Daily Overview "Naps" column, average nap length and the nap schedule, at the 25 and 26 minute edges, for a chain of three, with a setting other than 25, leaving out a nap under 15 minutes at the 14 and 15 minute edges, and without changing Nap Time or Total — proven in `src/utils/sleep-patterns.test.ts`
- [ ] The timeline day summary counts a continued nap as one nap in its nap count, does not count a nap under 15 minutes, still shows the sleep line and time for a day whose only sleep is a too-short nap, and still lists every sleep — proven in `src/utils/timeline.test.ts`, `src/components/timeline/DailySummaryCard.component.test.tsx`
- [ ] The achievement toast closes on tap and after 10 seconds with the same exit animation, the progress bar runs over the 10 seconds, and both clear the pending achievement once — proven in `src/components/MilestoneToast.component.test.tsx`
- [ ] Switching feeding reminders off or on, or changing the interval, writes the chosen value for every baby in the user's list, continues past a failed write, and writes nothing when signed out; the sync done when a feeding screen opens sends the phone's current value too — proven in `src/contexts/notification-context.component.test.tsx`, `app/settings/notifications.component.test.tsx`
- [ ] Each running timer (sleep, breast feeding, tummy time, pumping) keeps a per-baby note on the phone through leaving the screen and restarting the app, lets it be edited while paused, saves it on a stop from this phone (timer screen and home card), drops it on discard and when another phone stops the timer, and never shows it on a later timer; the pumping amount step shows and saves it and keeps it on Cancel — proven in `app/sleep/index.component.test.tsx`, `app/feeding/index.component.test.tsx`, `app/tummyTime/index.component.test.tsx`, `app/pumping/index.component.test.tsx`
- [ ] The note row shows "Add note", the first line of a note with the "Edit note" screen-reader label, and returns to "Add note" when cleared; a tummy time under a minute keeps its note — proven in `app/sleep/index.component.test.tsx`, `app/tummyTime/index.component.test.tsx`
- [ ] Diaper quick log and diaper "Log past" save a typed note on the entry, trimmed, and save none when it is empty or only whitespace — proven in `app/diaper/index.component.test.tsx`, `app/diaper/manual.component.test.tsx`
- [ ] Every new or changed string exists in all ten languages with the nap continuation text replaced in each and its example times written in that language's clock style — proven in `src/i18n/parent-feedback-round-two-locales.test.ts`

## Human checkpoints

- [ ] [verify] On an iOS and an Android device, open Stats → Sleep → Summary at 14 days with at least 10 days of sleep logged. Drag inside the Daily Overview box, then drag outside it. · Expected: inside, the rows scroll and the page stays; outside, the page scrolls; seven rows are visible. · Failure: the page scrolls while dragging rows, the rows cannot be reached, or the box is not seven rows tall. · Reason: nested scroll gestures are not exercised by component tests.
- [ ] [verify] On an iOS and an Android device, start each of the four timers, tap "Add note", type two lines, tap "Done", then Stop. On the sleep timer repeat while the morning question card is showing. Then, on iOS, type a note on a sleep timer and a pumping timer and stop each from the widget or the Lock Screen, and stop one from the watch. · Expected: the keyboard never hides the field being typed in, Stop is reachable after "Done", and the saved entry shows the note in the timeline, including after the widget, Lock Screen and watch stops. · Failure: the field or Stop is covered or off screen, or the note is missing from the entry. · Reason: keyboard and layout behaviour on real devices, and stops from the widget, Lock Screen and watch, are not covered by component tests.
- [ ] [verify] Signed in with at least two babies, switch Feeding Reminders off, log a feed for each baby, and wait past the reminder interval. Use one device on that account, or have the switch off on every device. · Expected: no feeding reminder arrives. · Failure: a reminder arrives for either baby. · Reason: delivery depends on the deployed reminder job and real push tokens.

## Acceptance criteria

- [ ] With a 7:00 day start, logging 5:55–8:21 through "Log past" shows the question; "Back to sleep" saves a night sleep and "First nap" saves a nap; the home sleep card does not ask about it afterwards.
- [ ] With a 7:00 day start and no first nap set, logging 5:00–6:30 saves a night sleep without a question, and the home sleep card does not ask about it afterwards.
- [ ] With a confirmed first nap at 4:00–5:00, logging 5:40–8:00 and logging 5:30–6:30 each save a nap without a question.
- [ ] Logging 13:00–14:00 and 2:30–7:30 behave exactly as before this task.
- [ ] Summary at 7, 14 and 30 days shows the Daily Overview below the nap schedule; today has no row.
- [ ] With a 7:00 day start, a Tuesday 5:55–8:21 sleep saved as night counts as night sleep in Monday's Daily Overview row and in the Summary averages; saved as a nap, it counts as a nap in Tuesday's row and in the averages.
- [ ] With a 20:00 day end, a sleep timer started at 19:40 and stopped the next morning is saved as night sleep, both when the starting phone stops it and when another household member stops it.
- [ ] With nap continuation at 25 minutes, naps logged 13:00–13:40 and 13:50–14:30 show as 1 nap in that day's timeline summary ("1×" on the Sleep filter) and in that day's Daily Overview row, with Nap Time 1 h 20 min; both sleeps still show in the timeline list. A lone 15:00–15:10 nap on another day adds 10 minutes to that day's Nap Time and nothing to its nap count.
- [ ] The achievement toast closes on tap, and closes by itself after 10 seconds when not tapped.
- [ ] The nap continuation help line shows the new text in each of the ten languages.
- [ ] After switching feeding reminders off, the server preference is disabled for every baby in the user's list.
- [ ] A note typed on each running timer is on the saved entry after Stop on the same phone, survives an app restart mid-timer, and is gone after a discard.
- [ ] A note typed on the diaper quick-log and diaper "Log past" screens is on the saved entry.
- [ ] `npm run test:unit`, `npm run test:component` and `npm run test:sleep-summary` pass, and the existing locale parity checks pass with the new keys.
- [ ] All three `[verify]` checkpoints are confirmed by the owner.
