import { useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { ScrollView, Text, View, Pressable } from "react-native";
import { SURFACE } from "@/constants/colors";
import { formatDuration, formatTime, formatDurationShort, type TranslateFn } from "@/utils/time";
import type { TimeFormat } from "@/utils/time";
import {
  calculateSleepSummary,
  buildDailySleepBars,
  type DailySleepOverviewRow,
} from "@/utils/sleep-patterns";
import type { StoredSleepEntry } from "@/services/sleep-storage";
import { formatSleepHoursRange, getDefaultSleepGoalForAge } from "@/utils/sleepGoals";
import { SleepDailyChart } from "./SleepDailyChart";
import { TrendChart } from "./TrendChart";
import { MetricCard, AverageRow, NapScheduleRow } from "./MetricCard";
import type { SleepPatternColors } from "./useSleepPatternColors";
import { SEMIBOLD_FONT_WEIGHT } from "@/constants/typography";

const PERIOD_OPTIONS = [7, 14, 30] as const;
export type SleepSummaryPeriod = (typeof PERIOD_OPTIONS)[number];

function PeriodSelector({
  selectedPeriod,
  onSelect,
  colors,
}: {
  selectedPeriod: SleepSummaryPeriod;
  onSelect: (period: SleepSummaryPeriod) => void;
  colors: SleepPatternColors;
}) {
  const { t } = useTranslation();
  const pillBg = colors.isDark ? SURFACE.dark.secondary : SURFACE.light.secondary;

  return (
    <View
      style={{
        flexDirection: "row",
        backgroundColor: pillBg,
        borderRadius: 8,
        padding: 2,
        alignSelf: "center",
        marginBottom: 12,
      }}
    >
      {PERIOD_OPTIONS.map((period) => {
        const isActive = selectedPeriod === period;
        return (
          <Pressable
            key={period}
            onPress={() => onSelect(period)}
            style={{
              paddingVertical: 6,
              paddingHorizontal: 14,
              borderRadius: 6,
              backgroundColor: isActive ? colors.cardBg : "transparent",
            }}
          >
            <Text
              style={{
                fontSize: 13,
                fontWeight: isActive ? "600" : "500",
                color: isActive ? colors.accentColor : colors.textSecondary,
              }}
            >
              {t("sleepPatterns.periodDays", { count: period })}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function SleepSplitBar({
  nightPct,
  napPct,
  colors,
}: {
  nightPct: number;
  napPct: number;
  colors: SleepPatternColors;
}) {
  const { t } = useTranslation();

  return (
    <View style={{ marginBottom: 14 }}>
      <Text
        style={{
          fontSize: 13,
          fontWeight: SEMIBOLD_FONT_WEIGHT,
          color: colors.textSecondary,
          marginBottom: 8,
        }}
      >
        {t("sleepPatterns.sleepSplit")}
      </Text>
      <View
        style={{
          flexDirection: "row",
          height: 24,
          borderRadius: 12,
          overflow: "hidden",
        }}
      >
        <View
          style={{
            width: `${nightPct}%`,
            backgroundColor: colors.nightColor,
          }}
        />
        <View
          style={{
            width: `${napPct}%`,
            backgroundColor: colors.napColor,
          }}
        />
      </View>
      <View
        style={{
          flexDirection: "row",
          justifyContent: "space-between",
          marginTop: 6,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <View
            style={{
              width: 8,
              height: 8,
              borderRadius: 4,
              backgroundColor: colors.nightColor,
            }}
          />
          <Text style={{ fontSize: 12, color: colors.textSecondary }}>
            {t("sleepPatterns.nightSleep")} {nightPct}%
          </Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <View
            style={{
              width: 8,
              height: 8,
              borderRadius: 4,
              backgroundColor: colors.napColor,
            }}
          />
          <Text style={{ fontSize: 12, color: colors.textSecondary }}>
            {t("sleepPatterns.napSleep")} {napPct}%
          </Text>
        </View>
      </View>
    </View>
  );
}

const DAILY_OVERVIEW_ROW_HEIGHT = 53;
const DAILY_OVERVIEW_VISIBLE_ROWS = 7;
const DAILY_OVERVIEW_COLUMNS = [
  { key: "napTime", flex: 1 },
  { key: "nightSleep", flex: 1.15 },
  { key: "napCountColumn", flex: 0.65 },
  { key: "totalSleep", flex: 1.1 },
] as const;

function DailyOverviewCard({
  rows,
  colors,
  locale,
}: {
  rows: DailySleepOverviewRow[];
  colors: SleepPatternColors;
  locale: string;
}) {
  const { t } = useTranslation();
  const scrollRef = useRef<ScrollView>(null);
  const scrolls = rows.length > DAILY_OVERVIEW_VISIBLE_ROWS;

  useEffect(() => {
    if (scrolls) scrollRef.current?.flashScrollIndicators?.();
  }, [scrolls, rows.length]);

  return (
    <View
      testID="daily-overview-card"
      style={{ backgroundColor: colors.cardBg, borderRadius: 12, padding: 16 }}
    >
      <Text
        style={{
          fontSize: 15,
          fontWeight: SEMIBOLD_FONT_WEIGHT,
          color: colors.textPrimary,
          marginBottom: 12,
        }}
      >
        {t("sleepPatterns.dailyOverview")}
      </Text>
      <View
        style={{
          flexDirection: "row",
          paddingBottom: 6,
          borderBottomWidth: 1,
          borderBottomColor: colors.borderSubtle,
        }}
      >
        <Text style={{ flex: 1, fontSize: 11, color: colors.textTertiary }}>
          {t("sleepPatterns.day")}
        </Text>
        {DAILY_OVERVIEW_COLUMNS.map((column) => (
          <Text
            key={column.key}
            style={{
              flex: column.flex,
              fontSize: 11,
              color: colors.textTertiary,
              textAlign: "right",
            }}
          >
            {t(`sleepPatterns.${column.key}`)}
          </Text>
        ))}
      </View>
      <ScrollView
        ref={scrollRef}
        testID="daily-overview-rows"
        style={{ height: DAILY_OVERVIEW_ROW_HEIGHT * DAILY_OVERVIEW_VISIBLE_ROWS }}
        scrollEnabled={scrolls}
        nestedScrollEnabled
        indicatorStyle={colors.isDark ? "white" : "default"}
      >
        {rows.map((row, index) => {
          const values = [
            formatDuration(row.napSeconds, "short", t as TranslateFn),
            formatDuration(row.nightSeconds, "short", t as TranslateFn),
            String(row.napCount),
            formatDuration(row.totalSeconds, "short", t as TranslateFn),
          ];
          return (
            <View
              key={row.dateKey}
              testID={`daily-overview-row-${row.dateKey}`}
              style={{
                height: DAILY_OVERVIEW_ROW_HEIGHT,
                flexDirection: "row",
                alignItems: "center",
                borderBottomWidth: index === rows.length - 1 ? 0 : 1,
                borderBottomColor: colors.borderSubtle,
              }}
            >
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={{ fontSize: 14, color: colors.textPrimary }}>
                  {row.date.toLocaleDateString(locale, { weekday: "short" })}
                </Text>
                <Text
                  style={{ fontSize: 11, color: colors.textTertiary, marginTop: 2 }}
                >
                  {row.date.toLocaleDateString(locale, {
                    month: "short",
                    day: "numeric",
                  })}
                </Text>
              </View>
              {values.map((value, valueIndex) => (
                <Text
                  key={DAILY_OVERVIEW_COLUMNS[valueIndex].key}
                  style={{
                    flex: DAILY_OVERVIEW_COLUMNS[valueIndex].flex,
                    minWidth: 0,
                    fontSize: 14,
                    fontWeight: SEMIBOLD_FONT_WEIGHT,
                    color: colors.textPrimary,
                    textAlign: "right",
                  }}
                >
                  {value}
                </Text>
              ))}
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}

export function SummaryView({
  sleeps,
  now,
  timeFormat,
  dayStartHour,
  dayEndHour,
  napContinuationMinutes = 25,
  colors,
  isNewborn,
  locale,
  birthDate,
  period,
  onPeriodChange,
}: {
  sleeps: StoredSleepEntry[];
  now: Date;
  timeFormat: TimeFormat;
  dayStartHour: number;
  dayEndHour: number;
  napContinuationMinutes?: number;
  colors: SleepPatternColors;
  isNewborn: boolean;
  locale: string;
  birthDate?: string;
  period: SleepSummaryPeriod;
  onPeriodChange: (period: SleepSummaryPeriod) => void;
}) {
  const { t } = useTranslation();
  const tFn = t as TranslateFn;

  const { data, dailyBars } = useMemo(() => {
    return {
      data: calculateSleepSummary(
        sleeps,
        period,
        now,
        dayStartHour,
        dayEndHour,
        napContinuationMinutes
      ),
      dailyBars: buildDailySleepBars(
        sleeps,
        period,
        now,
        dayStartHour,
        dayEndHour,
        locale
      ),
    };
  }, [sleeps, period, now, dayStartHour, dayEndHour, napContinuationMinutes, locale]);

  const goalRange = useMemo(
    () => (birthDate ? getDefaultSleepGoalForAge(new Date(birthDate)) : null),
    [birthDate]
  );

  const avgTotalStr = formatDuration(data.avgTotalSleepSeconds, "short", tFn);
  const longestStr = formatDuration(data.longestStretchSeconds, "short", tFn);
  const avgNightStr = formatDuration(data.avgNightSleepSeconds, "short", tFn);
  const avgNapTimeStr = formatDuration(data.avgNapTimeSeconds, "short", tFn);
  const avgNapDurStr = formatDuration(data.avgNapDurationSeconds, "short", tFn);

  const goalSubtitle = goalRange
    ? t("sleepPatterns.recommended", {
        range: formatSleepHoursRange(goalRange.minHours, goalRange.maxHours),
      })
    : undefined;

  const bedtimeSubtitle =
    data.bedtimeStdDevMinutes !== null
      ? t("sleepPatterns.consistency", { minutes: data.bedtimeStdDevMinutes })
      : undefined;

  const avgNapTimeSubtitle = t("sleepPatterns.avgNapTimeSubtitle", {
    nappingDays: data.nappingDays,
    days: period,
  });

  const nightPct =
    data.avgTotalSleepSeconds > 0
      ? Math.round((data.avgNightSleepSeconds / data.avgTotalSleepSeconds) * 100)
      : 0;
  const napPct = data.avgTotalSleepSeconds > 0 ? 100 - nightPct : 0;

  const labelInterval = period === 7 ? 1 : period === 14 ? 2 : 4;

  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16, gap: 16 }}>
      <PeriodSelector selectedPeriod={period} onSelect={onPeriodChange} colors={colors} />

      <View style={{ flexDirection: "row", gap: 10 }}>
        <MetricCard
          label={t("sleepPatterns.avgTotalSleep")}
          value={avgTotalStr}
          colors={colors}
          subtitle={goalSubtitle}
        />
        <MetricCard
          label={t("sleepPatterns.longestStretch")}
          value={longestStr}
          colors={colors}
        />
      </View>

      {!isNewborn && (
        <View style={{ flexDirection: "row", gap: 10 }}>
          {data.avgBedtime ? (
            <MetricCard
              label={t("sleepPatterns.avgBedtime")}
              value={formatTime(data.avgBedtime, timeFormat)}
              colors={colors}
              subtitle={bedtimeSubtitle}
            />
          ) : (
            <View style={{ flex: 1 }} />
          )}
          {data.avgWakeTime ? (
            <MetricCard
              label={t("sleepPatterns.avgWakeTime")}
              value={formatTime(data.avgWakeTime, timeFormat)}
              colors={colors}
            />
          ) : (
            <View style={{ flex: 1 }} />
          )}
        </View>
      )}

      <View style={{ flexDirection: "row", gap: 10 }}>
        <MetricCard
          label={t("sleepPatterns.avgNapTime")}
          value={avgNapTimeStr}
          colors={colors}
          subtitle={avgNapTimeSubtitle}
        />
        {!isNewborn ? (
          <MetricCard
            label={t("sleepPatterns.nightWakings")}
            value={String(data.nightWakingsPerNight)}
            colors={colors}
          />
        ) : (
          <View style={{ flex: 1 }} />
        )}
      </View>

      {dailyBars.length > 0 && (
        <View style={{ backgroundColor: colors.cardBg, borderRadius: 12, padding: 16 }}>
          <Text
            style={{
              fontSize: 15,
              fontWeight: SEMIBOLD_FONT_WEIGHT,
              color: colors.textPrimary,
              marginBottom: 12,
            }}
          >
            {t("sleepPatterns.dailySleep")}
          </Text>
          <SleepDailyChart
            data={dailyBars}
            nightColor={colors.nightColor}
            napColor={colors.napColor}
            nightLabel={t("sleepPatterns.nightSleep")}
            napLabel={t("sleepPatterns.napSleep")}
            colors={colors}
            locale={locale}
            labelInterval={labelInterval}
            formatHourLabel={(v) => formatDurationShort(v, 0, tFn)}
          />
        </View>
      )}

      {!isNewborn && (data.bedtimeTrend.length > 1 || data.wakeTimeTrend.length > 1) && (
        <View style={{ backgroundColor: colors.cardBg, borderRadius: 12, padding: 16 }}>
          <Text
            style={{
              fontSize: 15,
              fontWeight: SEMIBOLD_FONT_WEIGHT,
              color: colors.textPrimary,
              marginBottom: 12,
            }}
          >
            {t("sleepPatterns.bedtimeWakeTrends")}
          </Text>
          <TrendChart
            bedtimeTrend={data.bedtimeTrend}
            wakeTimeTrend={data.wakeTimeTrend}
            timeFormat={timeFormat}
            colors={colors}
            locale={locale}
          />
          <View
            style={{
              flexDirection: "row",
              justifyContent: "center",
              gap: 20,
              marginTop: 12,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <View
                style={{
                  width: 12,
                  height: 3,
                  borderRadius: 1.5,
                  backgroundColor: colors.nightColor,
                }}
              />
              <Text style={{ fontSize: 11, color: colors.textSecondary }}>
                {t("sleepPatterns.avgBedtime")}
              </Text>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <View
                style={{
                  width: 12,
                  height: 3,
                  borderRadius: 1.5,
                  backgroundColor: colors.accentColor,
                }}
              />
              <Text style={{ fontSize: 11, color: colors.textSecondary }}>
                {t("sleepPatterns.avgWakeTime")}
              </Text>
            </View>
          </View>
        </View>
      )}

      {isNewborn && (
        <View
          style={{
            backgroundColor: colors.cardBg,
            borderRadius: 12,
            padding: 16,
            flexDirection: "row",
            gap: 10,
            alignItems: "flex-start",
          }}
        >
          <Text style={{ fontSize: 18, lineHeight: 22 }}>{"\uD83D\uDCA1"}</Text>
          <Text
            style={{
              fontSize: 13,
              color: colors.textSecondary,
              lineHeight: 19,
              flex: 1,
            }}
          >
            {t("sleepPatterns.newbornNote")}
          </Text>
        </View>
      )}

      <View style={{ backgroundColor: colors.cardBg, borderRadius: 12, padding: 16 }}>
        <Text
          style={{
            fontSize: 15,
            fontWeight: SEMIBOLD_FONT_WEIGHT,
            color: colors.textPrimary,
            marginBottom: 12,
          }}
        >
          {t("sleepPatterns.averages")}
        </Text>
        <View style={{ gap: 10 }}>
          {!isNewborn && data.avgTotalSleepSeconds > 0 && (
            <SleepSplitBar nightPct={nightPct} napPct={napPct} colors={colors} />
          )}
          {!isNewborn && (
            <AverageRow
              label={t("sleepPatterns.avgNightSleep")}
              value={avgNightStr}
              colors={colors}
            />
          )}
          <AverageRow
            label={t("sleepPatterns.avgNapsPerDay")}
            value={String(data.avgNapsPerDay)}
            colors={colors}
          />
          <AverageRow
            label={t("sleepPatterns.avgNapDuration")}
            value={avgNapDurStr}
            colors={colors}
            isLast
          />
        </View>
      </View>

      {data.napSchedule.length > 0 && (
        <View style={{ backgroundColor: colors.cardBg, borderRadius: 12, padding: 16 }}>
          <Text
            style={{
              fontSize: 15,
              fontWeight: SEMIBOLD_FONT_WEIGHT,
              color: colors.textPrimary,
              marginBottom: 12,
            }}
          >
            {t("sleepPatterns.napSchedule")}
          </Text>
          <View
            style={{
              flexDirection: "row",
              paddingBottom: 6,
              borderBottomWidth: 1,
              borderBottomColor: colors.borderSubtle,
            }}
          >
            <Text style={{ flex: 1, fontSize: 11, color: colors.textTertiary }}>
              {t("sleepPatterns.napColumn")}
            </Text>
            <Text
              style={{
                flex: 1,
                fontSize: 11,
                color: colors.textTertiary,
                textAlign: "right",
              }}
            >
              {t("sleepPatterns.napLength")}
            </Text>
            <Text
              style={{
                flex: 1,
                fontSize: 11,
                color: colors.textTertiary,
                textAlign: "right",
              }}
            >
              {t("sleepPatterns.napStarts")}
            </Text>
          </View>
          {data.napSchedule.map((slot, index) => (
            <NapScheduleRow
              key={slot.ordinal}
              label={t("sleepPatterns.napSlot", { slotNumber: slot.ordinal })}
              occurrenceLabel={t("sleepPatterns.napOccurrenceCount", {
                count: slot.occurrenceCount,
                nappingDays: data.napScheduleNappingDays,
              })}
              duration={formatDuration(slot.avgDurationSeconds, "short", tFn)}
              startTime={formatTime(slot.avgStartTime, timeFormat)}
              colors={colors}
              isLast={index === data.napSchedule.length - 1}
            />
          ))}
        </View>
      )}

      <DailyOverviewCard rows={data.dailyOverview} colors={colors} locale={locale} />
    </ScrollView>
  );
}
