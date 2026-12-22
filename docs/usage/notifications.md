# Notifications

Rule for all of them: **my settings control my phone.**

## Household activity push

- [ ] [Today] When a member logs feeding, sleep, diaper, pumping, growth or tummy time, other members who turned it on get "{name} logged a {activity}". — weak: src/__tests__/activity-notification-push.test.ts
- [x] [Today] Health entries, deletions, and entries more than 1 hour old don't notify. — test: src/__tests__/activity-notification-push.test.ts

## Reminders

- [ ] [Today] Feeding reminders: per person, per baby, on an interval, sent by the server.
- [x] [Today] Every feed gets one feeding reminder when its interval has passed, and only one. This includes a feed logged during or after the previous reminder with an earlier start time. Editing or deleting a feed, adding an older one, switching reminders off and on, or changing the interval never repeats it. — test: scripts/sql/feeding-reminder-tests.sql, src/__tests__/feeding-reminder-server.test.ts
- [x] [Today] A running feeding timer does not hold a feeding reminder back. A feed logged after its interval has already passed is reminded once, within about 5 minutes. — test: scripts/sql/feeding-reminder-tests.sql
- [ ] [Bug] Today the server keeps counting from the newest start time it has seen. If that feed is deleted or moved earlier, the reminder still follows the old time, and a feed logged with an earlier start gets none.
- [x] [Today] While feeding reminders are on, the home feeding card shows "Next feed in 2h 15m", then "Feeding time!" once the interval has passed. Counted from the start of the last feed, like the reminder. Hidden while a feed runs, when the last feed is over a day old, and for everyone with reminders off (the default). — test: src/utils/feeding-countdown.test.ts, app/(tabs)/index.component.test.tsx
- [x] [Today] Nap and bedtime reminders use the time and type shown on the prediction card. The app saves that prediction to the server when it changes, and the server sends one reminder at that time, within about 5 minutes. A newer prediction replaces the older one. Bedtime reminders also come after "night starts". — test: scripts/sql/sleep-prediction-reminder-tests.sql, src/services/saved-sleep-prediction.test.ts, src/__tests__/sleep-reminder-server.test.ts
- [x] [Today] No nap or bedtime reminder comes when the card shows no prediction or "Nighttime", while a sleep is running, when a sleep was logged that the saved prediction does not know, under 2 months, or for a deleted baby. — test: scripts/sql/sleep-prediction-reminder-tests.sql, src/services/saved-sleep-prediction.test.ts
- [x] [Today] Each wake-up gets one reminder. Editing the sleep or changing the nap count does not repeat it. The one exception: after a nap reminder, a skipped nap can still be followed by the bedtime reminder. — test: scripts/sql/sleep-prediction-reminder-tests.sql
- [x] [Today] When phones in a household show different predictions, for example with a different nap count, the newest change is used. A phone that has not received the latest sleep cannot replace a newer prediction. — test: scripts/sql/sleep-prediction-reminder-tests.sql
- [x] [Today] App versions that save no prediction keep the older reminder: last wake-up plus the wake window, never after "night starts". It is also used when the latest sleep was logged by someone with such an app, or when no phone has saved a prediction for 24 hours. — test: scripts/sql/sleep-prediction-reminder-tests.sql
- [ ] [Today] A sleep stopped from the widget while the app is closed is saved when the app next runs. Until then there is no new prediction and no nap or bedtime reminder.
- [ ] [Decided] Wake-window and bedtime reminders go only to people who turned them on.
- [ ] [Bug] Today they go to every member with a push token once anyone turns them on.

## Personal settings

- [ ] [Decided] Quiet hours apply to every push the person gets, local or from the server. — weak: src/utils/notification-scheduler.test.ts
- [ ] [Decided] The privacy toggles (show baby name, show details) apply to every push. — weak: src/utils/notification-sanitizer.test.ts
- [ ] [Bug] Today quiet hours and privacy toggles only affect local alerts.
- [ ] [Decided] Pushes arrive in the recipient's app language.
- [x] [Today] Feeding, nap and bedtime reminders from the server use the language saved on the phone's push token. The app saves it with the token and when the language changes. No saved language means English. — test: src/__tests__/reminder-text.test.ts, src/contexts/notification-reminder-language.component.test.tsx
- [ ] [Bug] Today household activity pushes ("{name} logged a {activity}") are still English only.
- [ ] [Bug] Today timer alerts ignore the privacy toggles. (Found by reading code.)

## Local alerts

- [ ] [Today] Timer alerts after set thresholds, and in-app reminders, run on the device. — weak: src/utils/notification-scheduler.test.ts
- [ ] [Bug] Today nothing triggers in-app reminders. The check exists but is never called. (Found by reading code.)
