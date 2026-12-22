import { useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useColorScheme } from "nativewind";
import { useTranslation } from "react-i18next";
import { useUnits } from "@/contexts";
import { parseDecimalInput } from "@/utils/decimal-input";
import { ACTIVITY } from "@/constants/colors";
import {
  defaultAmounts,
  isQuickAmount,
  maxQuickAmounts,
  useQuickAmounts,
  type AmountActivity,
  type AmountUnit,
} from "@/hooks/useQuickAmounts";

const titles = {
  feeding: "quickAmounts.feedingSettings",
  pumping: "quickAmounts.pumpingSettings",
} as const;

export function QuickAmountSettings({ activity }: { activity: AmountActivity }) {
  const { t } = useTranslation();
  const { volumeUnit } = useUnits();
  const [unit, setUnit] = useState<AmountUnit>(volumeUnit);
  const { amounts, ready, save } = useQuickAmounts(activity, unit);
  const [editing, setEditing] = useState<number | null>(null);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const dark = useColorScheme().colorScheme === "dark";
  const feeding = activity === "feeding";
  const accent = feeding ? (dark ? ACTIVITY.feeding.accentDark : ACTIVITY.feeding.accent) : ACTIVITY.pumping.screenBlue;
  const button = feeding && dark ? ACTIVITY.feeding.buttonDark : accent;
  const muted = feeding ? (dark ? ACTIVITY.feeding.chipDark : ACTIVITY.feeding.chip) : ACTIVITY.pumping.screenBlueMuted;

  function edit(amount: number | null) {
    setEditing(amount);
    setDraft(amount === null ? "" : String(amount));
    setError("");
  }
  async function persist(values: number[]) {
    setSaving(true);
    try {
      await save(values);
      edit(null);
    } catch {
      setError(t("common.error"));
    } finally {
      setSaving(false);
    }
  }
  function submit() {
    const value = parseDecimalInput(draft);
    if (value === undefined || value === null || !isQuickAmount(value, unit, activity)) {
      setError(
        t(unit === "ml" ? "quickAmounts.invalidMl" : "quickAmounts.invalidOz", {
          max: maxQuickAmounts[activity][unit],
        })
      );
    } else if (value !== editing && amounts.includes(value)) {
      setError(t("quickAmounts.duplicate"));
    } else {
      void persist(amounts.map((amount) => (amount === editing ? value : amount)).sort((a, b) => a - b));
    }
  }

  return (
    <SafeAreaView className="flex-1 bg-surface dark:bg-surface-dark">
      <View className="items-center px-4 py-3 border-b border-border-subtle dark:border-border-dark-subtle">
        <View className="w-10 h-1 rounded-full mb-2 bg-gray-300 dark:bg-gray-600" />
        <Text className="text-lg font-semibold text-content-primary dark:text-content-dark-primary">
          {t(titles[activity])}
        </Text>
      </View>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} className="flex-1">
        <ScrollView contentContainerClassName="px-4 py-4" keyboardShouldPersistTaps="handled">
          <Text className="text-sm font-medium text-content-secondary dark:text-content-dark-secondary mb-3">
            {t("quickAmounts.title")}
          </Text>
          <View className="bg-surface-card dark:bg-surface-dark-card rounded-card overflow-hidden mb-3">
            <View className="flex-row items-center px-4 py-4">
              <View className="flex-1">
                <Text className="text-base text-content-primary dark:text-content-dark-primary">
                  {t(feeding ? "quickAmounts.bottleAmount" : "quickAmounts.pumpedAmount")}
                </Text>
                <Text className="text-sm mt-0.5 text-content-tertiary dark:text-content-dark-tertiary">
                  {t("quickAmounts.tapToChange")}
                </Text>
              </View>
              <View className="flex-row rounded-full p-1" style={{ backgroundColor: muted }}>
                {(["oz", "ml"] as const).map((option) => (
                  <Pressable
                    key={option}
                    accessibilityRole="button"
                    accessibilityState={{ selected: option === unit }}
                    className="px-3 py-1 rounded-full"
                    style={{ backgroundColor: option === unit ? button : muted }}
                    disabled={saving}
                    onPress={() => {
                      if (option !== unit) {
                        edit(null);
                        setUnit(option);
                      }
                    }}
                  >
                    <Text
                      className="text-sm font-semibold"
                      style={{ color: option === unit ? "#fff" : accent }}
                    >
                      {option}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
            <View className="h-px mx-4 bg-border-subtle dark:bg-border-dark-subtle" />
            <View className="flex-row flex-wrap gap-2 px-4 pt-4 pb-3">
              {amounts.map((amount) => (
                <Pressable
                  key={amount}
                  accessibilityRole="button"
                  accessibilityLabel={`${amount} ${unit}`}
                  accessibilityState={{ selected: editing === amount, disabled: !ready || saving }}
                  disabled={!ready || saving}
                  className="min-w-[56px] py-2 px-3 rounded-button-lg items-center"
                  style={{ backgroundColor: amount === editing ? button : muted }}
                  onPress={() => edit(amount === editing ? null : amount)}
                >
                  <Text
                    className="text-base font-semibold"
                    style={{ color: amount === editing ? "#fff" : accent }}
                  >
                    {amount}
                  </Text>
                </Pressable>
              ))}
            </View>
            {editing !== null && (
              <View className="px-4 py-3 bg-surface-secondary dark:bg-surface-dark-secondary">
                <View className="flex-row items-center gap-2">
                  <View className="flex-1 flex-row items-center rounded-input px-3 py-2 bg-surface-card dark:bg-surface-dark-card">
                    <TextInput
                      value={draft}
                      onChangeText={(value) => {
                        setDraft(value);
                        setError("");
                      }}
                      testID="amount-input"
                      accessibilityLabel={t(
                        feeding ? "quickAmounts.bottleAmount" : "quickAmounts.pumpedAmount"
                      )}
                      keyboardType="decimal-pad"
                      selectTextOnFocus
                      autoFocus
                      editable={!saving}
                      className="flex-1 text-sm text-content-primary dark:text-content-dark-primary"
                    />
                    <Text className="text-sm text-content-tertiary dark:text-content-dark-tertiary">
                      {unit}
                    </Text>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    disabled={saving}
                    onPress={submit}
                    style={{ backgroundColor: button }}
                    className="px-4 py-2 rounded-button-lg"
                  >
                    <Text className="text-sm font-medium text-white">{t("common.save")}</Text>
                  </Pressable>
                </View>
              </View>
            )}
            {!!error && (
              <Text accessibilityLiveRegion="polite" className="text-red-500 text-sm mx-4">
                {error}
              </Text>
            )}
            <Pressable
              accessibilityRole="button"
              disabled={!ready || saving}
              className="px-4 py-3 items-center"
              onPress={() => void persist(defaultAmounts[unit])}
            >
              <Text className="text-sm font-medium" style={{ color: accent }}>
                {t("quickAmounts.reset")}
              </Text>
            </Pressable>
          </View>
          <Text className="text-xs text-content-tertiary dark:text-content-dark-tertiary mb-6">
            {t("quickAmounts.deviceHint")}
          </Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
