import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  Alert,
  Keyboard,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import DateTimePicker from "@react-native-community/datetimepicker";
import { FullWindowOverlay } from "react-native-screens";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { useColorScheme } from "nativewind";
import { BoundedAndroidDateTimePicker } from "@/components/BoundedAndroidDateTimePicker";
import { ACTIVITY, SEMANTIC } from "@/constants/colors";
import { useTimeFormat } from "@/contexts/time-format-context";
import { useDuplicateCheck } from "@/hooks/useDuplicateCheck";
import type { TimerActivityType } from "@/services/active-timer-service";
import {
  answerLongTimerQuestion,
  getCurrentLongTimerQuestion,
  leaveLongTimerQuestion,
  subscribeLongTimerQuestions,
  type LongTimerAnswer,
  type OpenLongTimerQuestion,
} from "@/services/long-timer-questions";
import {
  canSaveLength,
  endAtPickedMinute,
  endTimerAt,
  getEndTimeBounds,
  getEndTimeError,
  getTimerSeconds,
} from "@/utils/long-timer";
import {
  formatDate,
  formatDuration,
  formatTime,
  type TranslateFn,
} from "@/utils/time";
import { te } from "@/utils/translate-errors";

const ACTIVITY_KEYS = {
  sleep: "sleep",
  feeding: "feeding",
  pumping: "pumping",
  tummy_time: "tummyTime",
} as const satisfies Record<TimerActivityType, string>;

const HOUR_MS = 60 * 60 * 1000;

function clamp(value: Date, minimum: Date, maximum: Date): Date {
  return new Date(
    Math.max(
      minimum.getTime(),
      Math.min(maximum.getTime(), value.getTime())
    )
  );
}

/** Asks about timers that ran suspiciously long, above whatever is on screen. */
export function LongTimerQuestion() {
  const question = useSyncExternalStore(
    subscribeLongTimerQuestions,
    getCurrentLongTimerQuestion
  );
  if (!question) return null;
  return (
    <LongTimerQuestionDialog
      key={question.timerInstanceId}
      question={question}
    />
  );
}

function LongTimerQuestionDialog({
  question,
}: {
  question: OpenLongTimerQuestion;
}) {
  const { t } = useTranslation();
  const { timeFormat } = useTimeFormat();
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === "dark";
  const insets = useSafeAreaInsets();
  const duplicateCheck = useDuplicateCheck();
  const { activityType, timer, stoppedAt, timerInstanceId } = question;
  const activityKey = ACTIVITY_KEYS[activityType];
  const colors = ACTIVITY[activityKey];
  const seconds = getTimerSeconds(activityType, timer, stoppedAt);
  const bounds = useMemo(
    () => getEndTimeBounds(activityType, timer, stoppedAt),
    [activityType, stoppedAt, timer]
  );
  const [isChoosingEnd, setIsChoosingEnd] = useState(false);
  // Nothing can be saved before the parent has picked a time.
  const [chosenEnd, setChosenEnd] = useState<Date | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const isBusyRef = useRef(false);
  const isBusy = isChecking || question.isAnswering;
  // A timer stopped outside the app has already ended, so it cannot run on.
  const canLeave = !question.stoppedElsewhere || question.hasFailed;

  const shownEnd =
    chosenEnd ??
    clamp(
      new Date(timer.startTime.getTime() + HOUR_MS),
      bounds.minimumDate,
      bounds.maximumDate
    );
  const endError = chosenEnd
    ? getEndTimeError(activityType, timer, chosenEnd, stoppedAt)
    : null;
  const shownSeconds = getTimerSeconds(
    activityType,
    endTimerAt(timer, shownEnd, stoppedAt),
    shownEnd
  );

  useEffect(() => {
    Keyboard.dismiss();
  }, []);

  const answer = useCallback(
    async (value: LongTimerAnswer) => {
      if (isBusyRef.current) return;
      isBusyRef.current = true;
      try {
        await answerLongTimerQuestion(timerInstanceId, value);
      } catch (error) {
        console.error("[LongTimerQuestion] Failed to settle a timer:", error);
        Alert.alert(t("common.error"), t("errors.generic"));
      } finally {
        isBusyRef.current = false;
      }
    },
    [t, timerInstanceId]
  );

  const confirmDiscard = useCallback(() => {
    if (isBusyRef.current) return;
    Alert.alert(
      t(`${activityKey}.discardTimerTitle`),
      t("common.discardTimerBody", { elapsed: formatDuration(seconds) }),
      [
        { text: t("common.cancel"), style: "cancel", isPreferred: true },
        {
          text: t("common.discard"),
          style: "destructive",
          onPress: () => void answer({ type: "discard" }),
        },
      ]
    );
  }, [activityKey, answer, seconds, t]);

  const confirmNoOverlap = useCallback(
    async (end: Date): Promise<boolean> => {
      const others = (
        question.getRecords() as readonly { id: string; endedAt?: string }[]
      ).filter(record => record.endedAt && record.id !== question.activityId);
      const entry = {
        id: question.activityId,
        babyId: question.babyId,
        type: activityType === "feeding" ? "breast" : "nap",
        startedAt: timer.startTime.toISOString(),
        endedAt: end.toISOString(),
        createdAt: timer.startTime.toISOString(),
        updatedAt: timer.startTime.toISOString(),
      };
      const check = {
        sleep: duplicateCheck.checkAndConfirmSleep,
        feeding: duplicateCheck.checkAndConfirmFeeding,
        pumping: duplicateCheck.checkAndConfirmPumping,
        tummy_time: duplicateCheck.checkAndConfirmTummyTime,
      }[activityType] as (
        entry: unknown,
        existing: readonly unknown[]
      ) => Promise<boolean>;
      return check(entry, others);
    },
    [activityType, duplicateCheck, question, timer]
  );

  const saveChosenEnd = useCallback(async () => {
    if (!chosenEnd || endError || isBusyRef.current) return;
    isBusyRef.current = true;
    setIsChecking(true);
    let canSave = false;
    try {
      canSave = await confirmNoOverlap(chosenEnd);
    } finally {
      isBusyRef.current = false;
      setIsChecking(false);
    }
    if (canSave) await answer({ type: "end", endTime: chosenEnd });
  }, [answer, chosenEnd, confirmNoOverlap, endError]);

  const goBack = useCallback(() => {
    if (isBusyRef.current) return;
    if (isChoosingEnd) setIsChoosingEnd(false);
    else if (canLeave) leaveLongTimerQuestion(timerInstanceId);
  }, [canLeave, isChoosingEnd, timerInstanceId]);

  const title = t(`longTimer.${activityKey}`, {
    duration: t("accessibility.hour", { count: Math.floor(seconds / 3600) }),
  });
  const startLabel = t(`${activityKey}.startTime`);
  const durationLabel = t(`${activityKey}.duration`);
  const buttonColor = isDark ? colors.buttonDark : colors.button;
  const textAccent = isDark ? colors.textAccentDark : colors.textAccent;
  const errorColor = isDark ? SEMANTIC.error.dark : SEMANTIC.error.light;
  const canSaveEnd = chosenEnd !== null && !endError && !isBusy;

  const renderButton = (
    label: string,
    onPress: () => void,
    kind: "filled" | "outlined" | "destructive",
    disabled = isBusy
  ) => (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      className="min-h-touch items-center justify-center rounded-button-lg px-4 py-3"
      style={{
        backgroundColor: kind === "filled" ? buttonColor : "transparent",
        borderWidth: kind === "outlined" ? 2 : 0,
        borderColor: textAccent,
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <Text
        className="text-base font-semibold text-center"
        style={{
          color:
            kind === "filled"
              ? "#FFFFFF"
              : kind === "outlined"
                ? textAccent
                : errorColor,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );

  const content = (
    <View
      testID="long-timer-question"
      accessibilityViewIsModal
      className={`flex-1 justify-center items-center px-5 ${
        question.stoppedElsewhere
          ? "bg-surface dark:bg-surface-dark"
          : "bg-black/60"
      }`}
      style={{
        paddingTop: insets.top + 16,
        paddingBottom: insets.bottom + 16,
      }}
    >
      <View className="w-full max-w-sm shrink bg-surface-card dark:bg-surface-dark-card rounded-card-lg">
        <ScrollView
          style={{ flexGrow: 0 }}
          contentContainerStyle={{ padding: 20 }}
          bounces={false}
        >
          {canLeave && !isChoosingEnd ? (
            <Pressable
              onPress={goBack}
              disabled={isBusy}
              className="self-end w-touch h-touch items-center justify-center -mt-3 -mr-3"
              accessibilityRole="button"
              accessibilityLabel={
                question.stoppedElsewhere
                  ? t("common.close")
                  : t("common.keepTiming")
              }
              testID="long-timer-leave"
            >
              <Text className="text-xl text-content-secondary dark:text-content-dark-secondary">
                ×
              </Text>
            </Pressable>
          ) : null}
          <Text
            accessibilityRole="header"
            className="text-xl font-bold text-center text-content-primary dark:text-content-dark-primary"
          >
            {title}
          </Text>
          <Text className="mt-3 text-sm text-center text-content-secondary dark:text-content-dark-secondary">
            {`${startLabel}: ${formatDate(timer.startTime)}, ${formatTime(timer.startTime, timeFormat)}`}
          </Text>

          {isChoosingEnd ? (
            <View className="mt-4 gap-3">
              <View className="items-center overflow-hidden">
                {Platform.OS === "ios" ? (
                  <DateTimePicker
                    testID="long-timer-end-picker"
                    value={shownEnd}
                    mode="datetime"
                    display="spinner"
                    minimumDate={bounds.minimumDate}
                    maximumDate={bounds.maximumDate}
                    themeVariant={isDark ? "dark" : "light"}
                    onChange={(_event, value) => {
                      if (value) setChosenEnd(endAtPickedMinute(timer, value, bounds));
                    }}
                  />
                ) : (
                  <BoundedAndroidDateTimePicker
                    value={shownEnd}
                    bounds={bounds}
                    timeFormat={timeFormat}
                    onChange={(value) =>
                      setChosenEnd(endAtPickedMinute(timer, value, bounds))
                    }
                  />
                )}
              </View>
              <View className="flex-row items-center justify-between gap-3 px-1">
                <Text className="shrink text-sm text-content-secondary dark:text-content-dark-secondary">
                  {durationLabel}
                </Text>
                <Text
                  testID="long-timer-duration"
                  className="text-lg font-semibold"
                  style={{ color: textAccent }}
                >
                  {formatDuration(shownSeconds, "short", t as TranslateFn)}
                </Text>
              </View>
              {endError ? (
                <Text className="text-sm" style={{ color: errorColor }}>
                  {te(t, endError)}
                </Text>
              ) : null}
              {renderButton(
                t("common.save"),
                () => void saveChosenEnd(),
                "filled",
                !canSaveEnd
              )}
              {renderButton(t("common.back"), goBack, "outlined")}
            </View>
          ) : (
            <View className="mt-5 gap-3">
              {renderButton(
                t("longTimer.chooseEnd"),
                () => setIsChoosingEnd(true),
                "filled"
              )}
              {canSaveLength(activityType, seconds)
                ? renderButton(
                    t("longTimer.correct"),
                    () => void answer({ type: "correct" }),
                    "outlined"
                  )
                : null}
              {renderButton(
                t("common.discard"),
                confirmDiscard,
                "destructive"
              )}
            </View>
          )}
        </ScrollView>
      </View>
    </View>
  );

  // A native modal cannot open above another one on iOS, and timer screens are
  // native modals there.
  if (Platform.OS === "ios") {
    return <FullWindowOverlay>{content}</FullWindowOverlay>;
  }
  return (
    <Modal
      visible
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      animationType="fade"
      onRequestClose={goBack}
    >
      {content}
    </Modal>
  );
}
