-- Save the app language on each push token, so the feeding and wake window reminders
-- the server sends are written in that language instead of always in English.
--
-- Nullable, no backfill: a token without a language gets English, which is what every
-- reminder said before. The app writes the column in a separate request that may fail,
-- and the reminder functions read it separately, so released apps and the current
-- functions keep working whether or not this migration has run.
--
-- Recovery: ALTER TABLE public.user_push_tokens DROP COLUMN IF EXISTS language;
-- Reminders then go back to English.

ALTER TABLE public.user_push_tokens
  ADD COLUMN IF NOT EXISTS language text
    CHECK (language IS NULL OR char_length(language) <= 16);
