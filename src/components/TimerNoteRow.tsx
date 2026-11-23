import { useCallback, useEffect, useState } from "react";
import { Keyboard, Pressable, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";
import {
  TimerNoteStorage,
  type TimerNoteActivity,
} from "@/services/timer-note-storage";

interface TimerNoteRowProps {
  activity: TimerNoteActivity;
  babyId: string;
  /** Changes when a different timer runs, so its note is read afresh. */
  timerKey: string;
  placeholder: string;
  accentColor: string;
  mutedBackgroundColor: string;
  className?: string;
}

function firstNonBlankLine(note: string): string {
  return (
    note
      .split("\n")
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? ""
  );
}

export function TimerNoteRow({
  activity,
  babyId,
  timerKey,
  placeholder,
  accentColor,
  mutedBackgroundColor,
  className = "mb-5",
}: TimerNoteRowProps) {
  const { t } = useTranslation();
  const [note, setNote] = useState("");
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    let isCurrent = true;
    void TimerNoteStorage.get(activity, babyId).then((stored) => {
      if (isCurrent) setNote(stored);
    });
    return () => {
      isCurrent = false;
    };
  }, [activity, babyId, timerKey]);

  const handleChange = useCallback(
    (text: string) => {
      setNote(text);
      void TimerNoteStorage.set(activity, babyId, text);
    },
    [activity, babyId]
  );
  const handleDone = useCallback(() => {
    Keyboard.dismiss();
    setIsOpen(false);
  }, []);

  if (isOpen) {
    return (
      <View className={`w-full ${className}`}>
        <View className="flex-row items-center justify-between mb-2">
          <Text className="text-base font-semibold text-content-primary dark:text-content-dark-primary">
            {t("common.notes")}
          </Text>
          <Pressable
            testID="timer-note-done"
            onPress={handleDone}
            accessibilityRole="button"
            accessibilityLabel={t("common.done")}
            hitSlop={8}
          >
            <Text className="text-base font-semibold" style={{ color: accentColor }}>
              {t("common.done")}
            </Text>
          </Pressable>
        </View>
        <TextInput
          testID="timer-note-input"
          className="rounded-card-lg px-4 py-3 text-base bg-surface-secondary dark:bg-surface-dark-secondary text-content-primary dark:text-content-dark-primary"
          value={note}
          onChangeText={handleChange}
          placeholder={placeholder}
          placeholderTextColor="#9CA3AF"
          accessibilityLabel={t("common.notes")}
          multiline
          autoFocus
          textAlignVertical="top"
          style={{ minHeight: 80 }}
        />
      </View>
    );
  }

  const preview = firstNonBlankLine(note);
  return (
    <Pressable
      testID="timer-note-row"
      onPress={() => setIsOpen(true)}
      className={`${className} py-3 px-5 rounded-full flex-row items-center max-w-full`}
      style={{ backgroundColor: mutedBackgroundColor }}
      accessibilityRole="button"
      accessibilityLabel={preview ? t("common.editNote") : t("common.addNote")}
    >
      <Text className="text-sm mr-2">📝</Text>
      <Text
        className="text-sm font-medium shrink"
        style={{ color: accentColor }}
        numberOfLines={1}
        ellipsizeMode="tail"
      >
        {preview || t("common.addNote")}
      </Text>
    </Pressable>
  );
}
