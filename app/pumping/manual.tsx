import { useQuickAmounts } from "@/hooks/useQuickAmounts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Pressable,
  Text,
  TextInput,
  View,
  ScrollView,
  Switch,
  Keyboard,
  Platform,
  KeyboardAvoidingView,
} from "react-native";
import { cachedBothAtOnce, loadBothAtOnce, saveBothAtOnce } from "@/services/pumping-manual-preference";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { useColorScheme } from "nativewind";
import { usePumping } from "@/contexts/pumping-context";
import { useBaby, useUnits, useTimeFormat } from "@/contexts";
import { te } from "@/utils/translate-errors";
import { NoBabyScreen } from "@/components/NoBabyScreen";
import { StartEndTimeSection } from "@/components/StartEndTimeSection";
import { BreastSideMinutesFields } from "@/components/BreastSideMinutesFields";
import {
  validateManualPumpingDuration,
  validateManualPumpingTimes,
} from "@/validators/pumping";
import {
  resolveNewSideDurationForm,
  toggleBothSidesAtOnce,
  type SideDurationForm,
} from "@/utils/side-duration-form";
import { parseDecimalInput } from "@/utils/decimal-input";
import { formatVolume, mlToOz, ozToMl } from "@/utils/volume";
import { ACTIVITY } from "@/constants/colors";
import { NewOwnerOnboardingStorageService } from "@/services/new-owner-onboarding-storage";
import { useDuplicateCheck } from "@/hooks/useDuplicateCheck";
import type { StoredPumpingEntry } from "@/services/pumping-storage";

const MINIMUM_PUMPING_MS = 60_000;
const MAXIMUM_PUMPING_MS = 60 * 60 * 1000;

type VolumeUnit = "ml" | "oz";

export default function ManualPumpingScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const { onboardingActivity } = useLocalSearchParams<{ onboardingActivity?: string }>();
  const { selectedBaby } = useBaby();
  const { volumeUnit } = useUnits();
  const { timeFormat } = useTimeFormat();
  const { addPumping, pumpings } = usePumping();
  const { checkAndConfirmPumping } = useDuplicateCheck();
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === "dark";
  const colors = {
    accent: isDark ? ACTIVITY.pumping.accentDark : ACTIVITY.pumping.accent,
    mutedBg: isDark ? ACTIVITY.pumping.mutedDark : ACTIVITY.pumping.muted,
    textOnMuted: isDark ? ACTIVITY.pumping.textAccentDark : ACTIVITY.pumping.textAccent,
  };

  const [startTime, setStartTime] = useState(
    () => new Date(Date.now() - MINIMUM_PUMPING_MS)
  );
  const [sidesForm, setSidesForm] = useState<SideDurationForm>({
    bothAtOnce: cachedBothAtOnce(),
    durationText: "",
    leftText: "",
    rightText: "",
  });
  const [volumeMl, setVolumeMl] = useState<number | null>(null);
  const initialForm = useRef(sidesForm);
  useEffect(() => {
    let mounted = true;
    void loadBothAtOnce().then((bothAtOnce) => {
      if (mounted) {
        setSidesForm((form) =>
          form === initialForm.current && form.bothAtOnce !== bothAtOnce
            ? { ...form, bothAtOnce }
            : form
        );
      }
    });
    return () => { mounted = false; };
  }, []);
  const [unit, setUnit] = useState<VolumeUnit>(volumeUnit);
  const { amounts: quickAmounts } = useQuickAmounts("pumping", unit);
  const [volumeInput, setVolumeInput] = useState("");
  const volumeUnclear = parseDecimalInput(volumeInput) === null;

  const [notes, setNotes] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const isSavingRef = useRef(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const handleVolumeChange = useCallback((text: string) => {
    setVolumeInput(text);
    const value = parseDecimalInput(text);
    if (value) {
      if (unit === "oz") {
        setVolumeMl(ozToMl(value));
      } else {
        setVolumeMl(value);
      }
    } else {
      setVolumeMl(null);
    }
  }, [unit]);

  const handleQuickAmountSelect = useCallback((amount: number) => {
    if (unit === "oz") {
      const ml = ozToMl(amount);
      setVolumeMl(ml);
      setVolumeInput(amount.toString());
    } else {
      setVolumeMl(amount);
      setVolumeInput(amount.toString());
    }
    Keyboard.dismiss();
  }, [unit]);

  const handleUnitToggle = useCallback(() => {
    if (volumeMl !== null) {
      if (unit === "oz") {
        setVolumeInput(volumeMl.toString());
      } else {
        setVolumeInput(mlToOz(volumeMl).toString());
      }
    }
    setUnit(prev => prev === "oz" ? "ml" : "oz");
  }, [unit, volumeMl]);

  // Separate sides add up to Duration; both sides at once share one typed Duration.
  const sides = resolveNewSideDurationForm(sidesForm);
  const emptyDuration = sidesForm.bothAtOnce
    ? sidesForm.durationText === ""
    : sidesForm.leftText === "" && sidesForm.rightText === "";
  const side = emptyDuration ? "both" : sides.side;
  const enteredDurationSeconds = sides.durationSeconds;
  const durationSeconds = enteredDurationSeconds ?? 0;
  const endTime = useMemo(
    () => new Date(startTime.getTime() + durationSeconds * 1000),
    [startTime, durationSeconds]
  );
  const leftSeconds = sides.leftSeconds;
  const rightSeconds = sides.rightSeconds;

  const handleSave = useCallback(async () => {
    if (isSavingRef.current) return;
    if (!selectedBaby) return;

    setErrors({});

    const validation = validateManualPumpingTimes({
      babyId: selectedBaby.id,
      side,
      startedAt: startTime,
      endedAt: emptyDuration ? undefined : endTime,
      volumeMl: volumeMl ?? undefined,
    });

    if (!validation.isValid) {
      setErrors(volumeUnclear
        ? { ...validation.errors, volumeMl: "validation.invalidAmount" }
        : validation.errors);
      return;
    }

    isSavingRef.current = true;
    setIsSaving(true);
    try {
      const proposedPumping: StoredPumpingEntry = {
        id: "manual-pumping-candidate",
        babyId: selectedBaby.id,
        side,
        startedAt: startTime.toISOString(),
        endedAt: emptyDuration ? undefined : endTime.toISOString(),
        durationSeconds: emptyDuration ? undefined : durationSeconds,
        volumeMl: volumeMl ?? undefined,
        notes: notes || undefined,
        createdAt: startTime.toISOString(),
        updatedAt: startTime.toISOString(),
      };
      if (!(await checkAndConfirmPumping(proposedPumping, pumpings))) return;

      await addPumping({
        babyId: selectedBaby.id,
        side,
        startedAt: startTime,
        endedAt: emptyDuration ? undefined : endTime,
        durationSeconds: emptyDuration ? undefined : durationSeconds,
        leftDurationSeconds: leftSeconds || undefined,
        rightDurationSeconds: rightSeconds || undefined,
        volumeMl: volumeMl ?? undefined,
        notes: notes || undefined,
      });
      await saveBothAtOnce(sidesForm.bothAtOnce);
      if (onboardingActivity === "first") {
        await NewOwnerOnboardingStorageService.markActivitySaved("pumping");
        router.replace("/onboarding/owner/saved");
      } else {
        router.replace("/(tabs)");
      }
    } finally {
      isSavingRef.current = false;
      setIsSaving(false);
    }
  }, [
    selectedBaby,
    side,
    startTime,
    endTime,
    durationSeconds,
    emptyDuration,
    leftSeconds,
    rightSeconds,
    volumeMl,
    volumeUnclear,
    notes,
    addPumping,
    pumpings,
    checkAndConfirmPumping,
    sidesForm.bothAtOnce,
    onboardingActivity,
    router,
  ]);

  const startBounds = useCallback(
    () => ({
      maximumDate: new Date(
        Date.now() - (emptyDuration ? 0 : Math.max(durationSeconds * 1000, MINIMUM_PUMPING_MS))
      ),
    }),
    [durationSeconds, emptyDuration]
  );

  const durationMs = durationSeconds * 1000;
  const now = new Date();
  const canSave =
    (emptyDuration || durationMs >= MINIMUM_PUMPING_MS) &&
    durationMs <= MAXIMUM_PUMPING_MS &&
    startTime <= now &&
    endTime <= now &&
    (volumeUnclear || (volumeMl !== null && volumeMl > 0));
  // Nothing typed yet is not an error.
  const durationErrorKey = sides.changed && !emptyDuration
    ? validateManualPumpingDuration(enteredDurationSeconds) ??
      (endTime > now ? "validation.endTimeNotInFuture" : null)
    : null;

  if (!selectedBaby) {
    return <NoBabyScreen />;
  }

  return (
    <SafeAreaView className="flex-1 bg-surface dark:bg-surface-dark">
      {/* Header with drag handle */}
      <Pressable
        onPress={() => Keyboard.dismiss()}
        className="items-center pt-2 pb-3"
        testID="dismiss-keyboard"
      >
        <View className="w-9 h-1 rounded-full bg-gray-300 dark:bg-gray-600 mb-3" />
        <Text className="text-lg font-semibold text-content-primary dark:text-content-dark-primary">
          {t("pumping.pastPumpingTitle")}
        </Text>
        <Text className="text-sm text-content-secondary dark:text-content-dark-secondary">
          {selectedBaby.name}
        </Text>
      </Pressable>

      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        className="flex-1"
      >
      <ScrollView
        className="flex-1"
        contentContainerClassName="px-6 pb-6"
        keyboardShouldPersistTaps="handled"
      >
        <StartEndTimeSection
          startTime={startTime}
          onStartTimeChange={setStartTime}
          startBounds={startBounds}
          durationInput={{
            minutes: sidesForm.bothAtOnce
              ? sidesForm.durationText
              : emptyDuration ? "" : String(Math.floor(durationSeconds / 60)),
            onMinutesChange: (durationText) =>
              setSidesForm((form) => ({ ...form, durationText })),
            unitLabel: t("common.min"),
            editable: sidesForm.bothAtOnce,
            emptyLabel: t("common.notSet"),
          }}
          timeFormat={timeFormat}
          startLabel={t("pumping.startTime")}
          durationLabel={`${t("pumping.duration")} (${t("common.optional")})`}
          doneLabel={t("common.done")}
          selectDateLabel={t("feeding.selectDate")}
          selectTimeLabel={t("feeding.selectTime")}
          accentColor={colors.accent}
          mutedBackgroundColor={colors.mutedBg}
          textColor={colors.textOnMuted}
          startError={errors.startedAt ? te(t, errors.startedAt) : undefined}
          durationError={
            durationErrorKey || errors.durationSeconds || errors.endedAt
              ? te(t, durationErrorKey ?? errors.durationSeconds ?? errors.endedAt)
              : undefined
          }
        />
        {sidesForm.bothAtOnce ? null : (
          <BreastSideMinutesFields
            placeholder=""
            label={t("feeding.minutesPerSide")}
            leftLabel={t("feeding.left")}
            rightLabel={t("feeding.right")}
            unitLabel={t("common.min")}
            left={sidesForm.leftText}
            right={sidesForm.rightText}
            onLeftChange={(leftText) => setSidesForm((form) => ({ ...form, leftText }))}
            onRightChange={(rightText) => setSidesForm((form) => ({ ...form, rightText }))}
            mutedBackgroundColor={colors.mutedBg}
            textColor={colors.textOnMuted}
          />
        )}

        <View className="mb-6 flex-row items-center justify-between gap-3">
          <Text className="text-base font-semibold text-content-primary dark:text-content-dark-primary">
            {t("feeding.bothSidesAtOnce")}
          </Text>
          <Switch
            value={sidesForm.bothAtOnce}
            onValueChange={() => setSidesForm(toggleBothSidesAtOnce)}
            trackColor={{ true: colors.accent }}
            accessibilityLabel={t("feeding.bothSidesAtOnce")}
            testID="both-sides-at-once-switch"
          />
        </View>

        {/* Volume Input */}
        <View className="mb-6">
          <View className="flex-row items-center justify-between mb-3">
            <Text className="text-base font-semibold text-content-primary dark:text-content-dark-primary">
              {t("pumping.amount")}
            </Text>
            <UnitToggle unit={unit} onToggle={handleUnitToggle} accentColor={colors.accent} mutedColor={colors.mutedBg} textColor={colors.textOnMuted} />
          </View>

          <View
            className="flex-row items-center rounded-card-lg px-4 py-3 mb-4"
            style={{ backgroundColor: colors.mutedBg }}
          >
            <TextInput
              className="flex-1 text-2xl font-semibold text-center"
              style={{ color: colors.textOnMuted }}
              value={volumeInput}
              onChangeText={handleVolumeChange}
              placeholder="0"
              placeholderTextColor="#9CA3AF"
              keyboardType="decimal-pad"
              returnKeyType="done"
              accessibilityLabel={t("pumping.enterVolume")}
              testID="volume-input"
            />
            <Text className="text-lg font-medium ml-2" style={{ color: colors.accent }}>
              {unit}
            </Text>
          </View>

          {/* Quick amount buttons */}
          <Text className="text-sm text-content-secondary dark:text-content-dark-secondary mb-2">
            {t("feeding.quickAmounts")}
          </Text>
          <View className="flex-row flex-wrap gap-2">
            {quickAmounts.map((amount) => (
              <QuickButton
                key={amount}
                label={`${amount}`}
                isSelected={
                  unit === "oz"
                    ? volumeMl !== null && Math.abs(ozToMl(amount) - volumeMl) < 1
                    : volumeMl === amount
                }
                onPress={() => handleQuickAmountSelect(amount)}
                accentColor={colors.accent}
                mutedColor={colors.mutedBg}
                textColor={colors.textOnMuted}
              />
            ))}
          </View>
          {errors.volumeMl && (
            <Text className="text-red-500 text-sm mt-2">{te(t, errors.volumeMl)}</Text>
          )}
        </View>

        {/* Amount preview */}
        {volumeMl !== null && volumeMl > 0 && (
          <View className="items-center mb-4">
            <Text className="text-sm text-content-secondary dark:text-content-dark-secondary">
              {formatVolume(volumeMl, "ml")} = {formatVolume(volumeMl, "oz")}
            </Text>
          </View>
        )}

        {/* Notes */}
        <View className="mb-6">
          <Text className="text-base font-semibold text-content-primary dark:text-content-dark-primary mb-3">
            {t("sleep.notes")}
          </Text>
          <TextInput
            className="rounded-card-lg px-4 py-3 text-base bg-surface-secondary dark:bg-surface-dark-secondary text-content-primary dark:text-content-dark-primary"
            value={notes}
            onChangeText={setNotes}
            placeholder={t("sleep.notesPlaceholder")}
            placeholderTextColor="#9CA3AF"
            multiline
            numberOfLines={3}
            textAlignVertical="top"
            style={{ minHeight: 80 }}
          />
        </View>
      </ScrollView>

      {/* Save Button - Fixed at bottom */}
      <View className="px-6 pb-6 pt-2 bg-surface dark:bg-surface-dark border-t border-gray-100 dark:border-gray-800">
        <Pressable
          onPress={handleSave}
          disabled={!canSave || isSaving}
          className={`py-4 rounded-button-lg items-center active:scale-[0.98] ${
            !canSave || isSaving ? "opacity-50" : ""
          }`}
          style={{ backgroundColor: colors.accent }}
          accessibilityRole="button"
          accessibilityLabel={t("pumping.logManualPumping")}
          accessibilityState={{ disabled: !canSave || isSaving }}
          testID="save-button"
        >
          <Text className="text-lg font-semibold text-white">
            {isSaving ? t("common.loading") : t("pumping.logManualPumping")}
          </Text>
        </Pressable>
      </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

interface QuickButtonProps {
  label: string;
  isSelected: boolean;
  onPress: () => void;
  accentColor: string;
  mutedColor: string;
  textColor: string;
}

function QuickButton({ label, isSelected, onPress, accentColor, mutedColor, textColor }: QuickButtonProps) {
  return (
    <Pressable
      onPress={onPress}
      className="min-w-[56px] py-2 px-3 rounded-button-lg items-center active:scale-95"
      style={{
        backgroundColor: isSelected ? accentColor : mutedColor,
      }}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: isSelected }}
    >
      <Text
        className="text-base font-semibold"
        style={{ color: isSelected ? "#FFFFFF" : textColor }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

interface UnitToggleProps {
  unit: VolumeUnit;
  onToggle: () => void;
  accentColor: string;
  mutedColor: string;
  textColor: string;
}

function UnitToggle({ unit, onToggle, accentColor, mutedColor, textColor }: UnitToggleProps) {
  const { t } = useTranslation();

  return (
    <Pressable
      onPress={onToggle}
      className="flex-row rounded-pill p-1"
      style={{ backgroundColor: mutedColor }}
      accessibilityRole="button"
      accessibilityLabel={`Switch to ${unit === "oz" ? "milliliters" : "ounces"}`}
    >
      <View
        className="px-3 py-1 rounded-pill"
        style={unit === "oz" ? { backgroundColor: accentColor } : undefined}
      >
        <Text
          className="text-sm font-semibold"
          style={{ color: unit === "oz" ? "#FFFFFF" : textColor }}
        >
          {t("feeding.oz")}
        </Text>
      </View>
      <View
        className="px-3 py-1 rounded-pill"
        style={unit === "ml" ? { backgroundColor: accentColor } : undefined}
      >
        <Text
          className="text-sm font-semibold"
          style={{ color: unit === "ml" ? "#FFFFFF" : textColor }}
        >
          {t("feeding.ml")}
        </Text>
      </View>
    </Pressable>
  );
}
