import { useCallback, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import DateTimePicker from "@react-native-community/datetimepicker";
import { useTranslation } from "react-i18next";
import { formatTime as formatTimeUtil, type TimeFormat } from "@/utils/time";

interface Props {
  momentTime: Date;
  setMomentTime: (date: Date) => void;
  colors: { accent: string; mutedBg: string; textOnMuted: string };
  timeFormat: TimeFormat;
  error?: string;
}

export function FeedingStartPicker({ momentTime, setMomentTime, colors, timeFormat, error }: Props) {
  const { t } = useTranslation();
  const [showDateTimePicker, setShowDateTimePicker] = useState(false);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [showTimePicker, setShowTimePicker] = useState(false);
  const handleDateChange = useCallback(
    (_event: unknown, selectedDate?: Date) => {
      if (Platform.OS === "android") {
        setShowDatePicker(false);
      }
      if (selectedDate) {
        const newDateTime = new Date(momentTime);
        newDateTime.setFullYear(
          selectedDate.getFullYear(),
          selectedDate.getMonth(),
          selectedDate.getDate()
        );
        const boundaryNow = new Date();
        setMomentTime(newDateTime > boundaryNow ? boundaryNow : newDateTime);
      }
    },
    [momentTime, setMomentTime]
  );

  const handleTimeChange = useCallback(
    (_event: unknown, selectedTime?: Date) => {
      if (Platform.OS === "android") {
        setShowTimePicker(false);
      }
      if (selectedTime) {
        const newDateTime = new Date(momentTime);
        newDateTime.setHours(selectedTime.getHours(), selectedTime.getMinutes(), 0, 0);
        const boundaryNow = new Date();
        setMomentTime(newDateTime > boundaryNow ? boundaryNow : newDateTime);
      }
    },
    [momentTime, setMomentTime]
  );

  const handleDateTimeChange = useCallback(
    (_event: unknown, selectedDateTime?: Date) => {
      if (selectedDateTime) {
        setMomentTime(selectedDateTime);
      }
    },
    [setMomentTime]
  );

  const formatDate = (date: Date) => {
    return date.toLocaleDateString(undefined, {
      weekday: "short",
      month: "short",
      day: "numeric",
      year: "2-digit",
    });
  };

  const formatTime = (date: Date) => formatTimeUtil(date, timeFormat);

  return (
    <>
      <View className="mb-6">
        <Text className="text-base font-semibold text-content-primary dark:text-content-dark-primary mb-3">
          {t("feeding.startTime")}
        </Text>
        <View className="flex-row gap-3">
          <Pressable
            onPress={() =>
              Platform.OS === "ios" ? setShowDateTimePicker(true) : setShowDatePicker(true)
            }
            className="flex-1 flex-row items-center justify-between rounded-card-lg px-4 py-3"
            style={{ backgroundColor: colors.mutedBg }}
            accessibilityRole="button"
            accessibilityLabel={t("feeding.selectDate")}
          >
            <Text className="text-base" style={{ color: colors.textOnMuted }}>
              {formatDate(momentTime)}
            </Text>
            <Text style={{ color: colors.accent }}>📅</Text>
          </Pressable>
          <Pressable
            onPress={() =>
              Platform.OS === "ios" ? setShowDateTimePicker(true) : setShowTimePicker(true)
            }
            className="flex-1 flex-row items-center justify-between rounded-card-lg px-4 py-3"
            style={{ backgroundColor: colors.mutedBg }}
            accessibilityRole="button"
            accessibilityLabel={t("feeding.selectTime")}
          >
            <Text className="text-base" style={{ color: colors.textOnMuted }}>
              {formatTime(momentTime)}
            </Text>
            <Text style={{ color: colors.accent }}>🕐</Text>
          </Pressable>
        </View>
        {!!error && <Text className="text-red-500 text-sm mt-2">{error}</Text>}
      </View>

      {showDateTimePicker && Platform.OS === "ios" && (
        <View>
          <View className="flex-row justify-end px-2">
            <Pressable onPress={() => setShowDateTimePicker(false)} className="py-1 px-3">
              <Text className="text-sm font-semibold" style={{ color: colors.accent }}>
                {t("common.done")}
              </Text>
            </Pressable>
          </View>
          <DateTimePicker
            value={momentTime}
            mode="datetime"
            display="spinner"
            onChange={handleDateTimeChange}
            maximumDate={new Date()}
          />
        </View>
      )}

      {showDatePicker && Platform.OS === "android" && (
        <DateTimePicker
          value={momentTime}
          mode="date"
          display="default"
          onChange={handleDateChange}
          maximumDate={new Date()}
        />
      )}

      {showTimePicker && Platform.OS === "android" && (
        <DateTimePicker value={momentTime} mode="time" display="default" onChange={handleTimeChange} />
      )}
    </>
  );
}
