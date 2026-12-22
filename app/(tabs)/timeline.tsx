import { useTranslation } from "react-i18next";
import { ActivityIndicator, AppState, InteractionManager, Pressable, RefreshControl, ScrollView, SectionList, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useMemo, useCallback, useState, useRef, useEffect } from "react";
import { useColorScheme } from "nativewind";
import { getActionColor, ACTION_COLORS } from "@/constants/design-tokens";
import { SURFACE, TEXT } from "@/constants/colors";
import { useRouter } from "expo-router";
import {
  TimelineItem,
  TimelineDayHeader,
  EmptyState,
  LoadingState,
} from "@/components";
import { ActivityFilterTabs, DailySummaryCard, type FilterType } from "@/components/timeline";
import { useFeeding, useSleep, useDiaper, usePumping, useGrowth, useTummyTime, useHealth, useHousehold, useTimeFormat, useBaby, useUnits } from "@/contexts";
import { formatTime, formatDuration, formatDayHeader } from "@/utils/time";
import { visibleStoolColor } from "@/utils/stool-color";
import { formatVolume } from "@/utils/volume";
import { formatWeight, formatHeight } from "@/utils/growth";
import { formatDualSideDuration } from "@/utils/feeding";
import {
  type TimelineDataByDate,
} from "@/utils/timeline";
import { buildOngoingSleepEntry, type OngoingSleepEntry } from "@/utils/ongoing-sleep";
import { useTimeRefresh } from "@/hooks/useTimeRefresh";
import { useBabyDataReady } from "@/hooks/useBabyDataReady";
import { getEarliestTimelineHistoryDate, MAX_EMPTY_HISTORY_STEPS } from "@/utils/timeline-history";
import type { StoredFeedingEntry } from "@/services/feeding-storage";
import type { StoredSleepEntry } from "@/services/sleep-storage";
import type { StoredDiaperEntry } from "@/services/diaper-storage";
import type { StoredPumpingEntry } from "@/services/pumping-storage";
import type { StoredGrowthEntry } from "@/services/growth-storage";
import type { StoredTummyTimeEntry } from "@/services/tummyTime-storage";
import type { StoredHealthEntry } from "@/services/health-storage";
import type { ActivityType } from "@/constants/activities";
import { formatTemperature, getFeverStatus } from "@/utils/temperature";
import { getHealthDisplayName } from "@/utils/health-display";
import type { ActivityRangeStatus, UtcActivityRange } from "@/services/activity-range-loader";
import { SEMIBOLD_FONT_WEIGHT } from "@/constants/typography";

interface TimelineEntry {
  id: string;
  activity: ActivityType;
  time: string;
  title: string;
  subtitle: string;
  date: Date;
  notes?: string;
  loggedBy?: string;
}

interface TimelineSection {
  header: string;
  dateLabel: string;
  dateObj: Date;
  data: TimelineEntry[];
}

function groupEntriesByDay(
  entries: TimelineEntry[],
  t: (key: string, options?: Record<string, unknown>) => string
): TimelineSection[] {
  const grouped: Map<string, { entries: TimelineEntry[]; date: Date }> = new Map();

  for (const entry of entries) {
    const dateKey = entry.date.toDateString();
    if (!grouped.has(dateKey)) {
      grouped.set(dateKey, { entries: [], date: entry.date });
    }
    grouped.get(dateKey)!.entries.push(entry);
  }

  const result: TimelineSection[] = [];
  const now = new Date();

  for (const [_dateKey, { entries: dayEntries, date }] of grouped) {
    const header = formatDayHeader(date, now, t);
    const dateLabel = date.toLocaleDateString(undefined, { month: "short", day: "numeric" });

    dayEntries.sort((a, b) => b.date.getTime() - a.date.getTime());

    result.push({
      header,
      dateLabel,
      dateObj: date,
      data: dayEntries,
    });
  }

  result.sort((a, b) => {
    const dateA = new Date(a.data[0]?.date || 0);
    const dateB = new Date(b.data[0]?.date || 0);
    return dateB.getTime() - dateA.getTime();
  });

  return result;
}

export default function TimelineScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const {
    feedings,
    isLoading: feedingsLoading,
    refreshFeedings,
    loadFeedingRange,
    getFeedingRangeStatus,
  } = useFeeding();
  const {
    sleeps,
    isLoading: sleepsLoading,
    refreshSleeps,
    wakeWindowConfig,
    activeTimer: activeSleepTimer,
    babyBinding: sleepBabyBinding,
    loadSleepRange,
    getSleepRangeStatus,
  } = useSleep();
  const dayStartHour = wakeWindowConfig?.dayStartHour ?? 6;
  const dayEndHour = wakeWindowConfig?.dayEndHour ?? 19;
  // Only tick while a sleep is actually running; otherwise nothing on this screen ages.
  const summaryRefreshTick = useTimeRefresh(activeSleepTimer?.isRunning ? 60000 : null);
  const {
    diapers,
    isLoading: diapersLoading,
    refreshDiapers,
    loadDiaperRange,
    getDiaperRangeStatus,
  } = useDiaper();
  const {
    pumpings,
    isLoading: pumpingsLoading,
    refreshPumpings,
    loadPumpingRange,
    getPumpingRangeStatus,
  } = usePumping();
  const {
    measurements,
    isLoading: growthLoading,
    refreshMeasurements,
    loadGrowthRange,
    getGrowthRangeStatus,
  } = useGrowth();
  const {
    tummyTimes,
    isLoading: tummyTimesLoading,
    refreshTummyTimes,
    loadTummyTimeRange,
    getTummyTimeRangeStatus,
  } = useTummyTime();
  const {
    healthEntries,
    isLoading: healthLoading,
    refreshHealth,
    loadHealthRange,
    getHealthRangeStatus,
  } = useHealth();
  const { temperatureUnit, weightUnit, heightUnit, volumeUnit } = useUnits();
  const { members } = useHousehold();
  const { timeFormat } = useTimeFormat();
  const { selectedBaby } = useBaby();
  // Right after a baby switch the providers still hold the previous baby's entries;
  // the history window waits until the new baby's own data has loaded.
  const isBabyDataReady = useBabyDataReady();
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === "dark";

  const [refreshing, setRefreshing] = useState(false);
  const [rangeLoadError, setRangeLoadError] = useState(false);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextState) => {
      if (nextState !== "active") {
        setRefreshing(false);
      }
    });
    return () => subscription.remove();
  }, []);

  const [activeFilter, setActiveFilter] = useState<FilterType>("all");
  const [daysToShow, setDaysToShow] = useState(14);
  const [isReady, setIsReady] = useState(false);
  const [isJumping, setIsJumping] = useState(false);
  const [anchorDate, setAnchorDate] = useState<Date>(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  });
  const sectionListRef = useRef<SectionList<TimelineEntry, TimelineSection>>(null);
  const [summaryDate, setSummaryDate] = useState(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return today;
  });
  // Each baby starts from today with the default window.
  const [windowBabyId, setWindowBabyId] = useState(selectedBaby?.id);
  if (windowBabyId !== selectedBaby?.id) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    setWindowBabyId(selectedBaby?.id);
    setDaysToShow(14);
    setAnchorDate(today);
    setSummaryDate(today);
  }

  useEffect(() => {
    const task = InteractionManager.runAfterInteractions(() => {
      setIsReady(true);
    });
    return () => task.cancel();
  }, []);

  const getMemberName = useCallback((userId: string | undefined): string | undefined => {
    // Don't show "logged by" if there's only 1 person in the household
    if (members.length <= 1) return undefined;
    if (!userId) return undefined;

    // Find the member who logged this entry
    const member = members.find(m => m.id === userId);
    if (!member) return undefined;

    // Use display name if available
    if (member.displayName) return member.displayName;

    // Fall back to email username (capitalize first letter)
    if (member.email) {
      const emailName = member.email.split('@')[0];
      return emailName.charAt(0).toUpperCase() + emailName.slice(1);
    }

    return undefined;
  }, [members]);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await Promise.race([
        Promise.all([
          refreshFeedings(),
          refreshSleeps(),
          refreshDiapers(),
          refreshPumpings(),
          refreshMeasurements(),
          refreshTummyTimes(),
          refreshHealth(),
        ]),
        new Promise((resolve) => setTimeout(resolve, 15000)),
      ]);
    } finally {
      setRefreshing(false);
    }
  }, [refreshFeedings, refreshSleeps, refreshDiapers, refreshPumpings, refreshMeasurements, refreshTummyTimes, refreshHealth]);

  const isLoading = feedingsLoading || sleepsLoading || diapersLoading || pumpingsLoading || growthLoading || tummyTimesLoading || healthLoading;

  const handleEditEntry = useCallback((activity: TimelineEntry["activity"], id: string) => {
    router.push(`/edit/${activity}?id=${id}`);
  }, [router]);

  const handleFilterChange = useCallback((filter: FilterType) => {
    setActiveFilter(filter);
  }, []);

  // A running sleep is reported as a sleep ending now, so the summary keeps pace with the
  // Statistics screens instead of lagging until the timer is stopped.
  const ongoingSleep = useMemo(() => {
    void summaryRefreshTick;
    return buildOngoingSleepEntry({
      timer: activeSleepTimer,
      babyId: selectedBaby?.id,
      isCurrentBaby:
        sleepBabyBinding?.babyId === selectedBaby?.id && sleepBabyBinding?.status !== "loading",
      now: new Date(),
      dayStartHour,
      dayEndHour,
    });
  }, [
    activeSleepTimer,
    dayEndHour,
    dayStartHour,
    selectedBaby?.id,
    sleepBabyBinding,
    summaryRefreshTick,
  ]);
  const summarySleeps = useMemo(
    () => ongoingSleep ? [ongoingSleep, ...sleeps] : sleeps,
    [ongoingSleep, sleeps]
  );

  // Collect all data for summary calculations
  const allData: TimelineDataByDate = useMemo(() => ({
    feedings,
    sleeps: summarySleeps,
    diapers,
    pumpings,
    growths: measurements,
    tummyTimes,
  }), [feedings, summarySleeps, diapers, pumpings, measurements, tummyTimes]);

  const feedingToTimelineEntry = useCallback((feeding: StoredFeedingEntry): TimelineEntry => {
    const date = new Date(feeding.startedAt);
    const time = formatTime(date, timeFormat);

    let title = "";
    let subtitle = "";

    if (feeding.type === "breast") {
      title = t("feeding.breastfeeding");

      const hasDualSideDurations = feeding.leftDurationSeconds || feeding.rightDurationSeconds;
      if (hasDualSideDurations) {
        subtitle = formatDualSideDuration(
          feeding.leftDurationSeconds,
          feeding.rightDurationSeconds
        );
      } else {
        const sideLabel = feeding.side === "left"
          ? t("feeding.left")
          : feeding.side === "right"
            ? t("feeding.right")
            : t("feeding.both");
        const durationLabel = feeding.durationSeconds
          ? formatDuration(feeding.durationSeconds, "short")
          : "";
        subtitle = durationLabel ? `${sideLabel} · ${durationLabel}` : sideLabel;
      }
    } else if (feeding.type === "bottle") {
      const contentLabel = feeding.contentType === "breastMilk"
        ? t("feeding.breastMilk")
        : t("feeding.formula");
      title = `${t("feeding.bottle")} (${contentLabel})`;
      subtitle = feeding.amountMl ? formatVolume(feeding.amountMl, volumeUnit) : "";
    } else {
      title = t("feeding.solid");
      const foodLabel = feeding.foodType || "";
      let reactionDisplay = "";
      if (feeding.reaction) {
        const reactionEmojis: Record<string, string> = {
          loved: "😍",
          meh: "😐",
          refused: "😣",
        };
        const emoji = reactionEmojis[feeding.reaction] || "";
        const label = t(`feeding.${feeding.reaction}`);
        reactionDisplay = `${emoji} ${label}`;
      }
      subtitle = reactionDisplay ? `${foodLabel} · ${reactionDisplay}` : foodLabel;
    }

    return {
      id: feeding.id,
      activity: "feeding",
      time,
      title,
      subtitle,
      date,
      notes: feeding.notes,
      loggedBy: feeding.loggedBy,
    };
  }, [t, timeFormat, volumeUnit]);

  const sleepToTimelineEntry = useCallback((
    sleep: StoredSleepEntry | OngoingSleepEntry
  ): TimelineEntry => {
    const date = new Date(sleep.startedAt);
    const isOngoing = !sleep.endedAt || "isOngoing" in sleep;
    const endDate = sleep.endedAt
      ? new Date(sleep.endedAt)
      : sleep.durationSeconds
        ? new Date(date.getTime() + sleep.durationSeconds * 1000)
        : null;
    const crossesMidnight = endDate !== null
      && endDate.toDateString() !== date.toDateString();
    const time = endDate && !isOngoing
      ? `${formatTime(date, timeFormat)} – ${formatTime(endDate, timeFormat)}${crossesMidnight ? " +1" : ""}`
      : formatTime(date, timeFormat);

    const title = sleep.type === "nap" ? t("sleep.nap") : t("sleep.night");
    const durationLabel = sleep.durationSeconds
      ? formatDuration(sleep.durationSeconds, "short")
      : "";
    const subtitle = isOngoing
      ? durationLabel
        ? `${durationLabel} · ${t("sleep.ongoing")}`
        : t("sleep.ongoing")
      : durationLabel;

    return {
      id: sleep.id,
      activity: "sleep",
      time,
      title,
      subtitle,
      date,
      notes: "notes" in sleep ? sleep.notes : undefined,
      loggedBy: sleep.loggedBy,
    };
  }, [t, timeFormat]);

  const diaperToTimelineEntry = useCallback((diaper: StoredDiaperEntry): TimelineEntry => {
    const date = new Date(diaper.changedAt);
    const time = formatTime(date, timeFormat);

    const typeLabels: Record<string, string> = {
      wet: t("diaper.wet"),
      dirty: t("diaper.dirty"),
      mixed: t("diaper.mixed"),
      dry: t("diaper.dry"),
    };

    const title = t("diaper.title");
    const typeLabel = typeLabels[diaper.type] || diaper.type;
    const stoolColor = visibleStoolColor(diaper);
    const colorLabel = stoolColor ? t(`stoolColors.${stoolColor}`) : "";
    const subtitle = colorLabel ? `${typeLabel} · ${colorLabel}` : typeLabel;

    return {
      id: diaper.id,
      activity: "diaper",
      time,
      title,
      subtitle,
      date,
      notes: diaper.notes,
      loggedBy: diaper.loggedBy,
    };
  }, [t, timeFormat]);

  const pumpingToTimelineEntry = useCallback((pumping: StoredPumpingEntry): TimelineEntry => {
    const date = new Date(pumping.startedAt);
    const time = formatTime(date, timeFormat);

    const title = t("pumping.title");
    const sideLabel = pumping.side === "left"
      ? t("feeding.left")
      : pumping.side === "right"
        ? t("feeding.right")
        : t("feeding.both");
    const volumeLabel = pumping.volumeMl ? formatVolume(pumping.volumeMl, volumeUnit) : "";
    const durationLabel = pumping.durationSeconds
      ? formatDuration(pumping.durationSeconds, "short")
      : "";

    const hasBothSides =
      (pumping.leftDurationSeconds ?? 0) > 0 &&
      (pumping.rightDurationSeconds ?? 0) > 0;
    const parts = [
      hasBothSides
        ? formatDualSideDuration(
            pumping.leftDurationSeconds,
            pumping.rightDurationSeconds
          )
        : sideLabel,
    ];
    if (volumeLabel) parts.push(volumeLabel);
    if (durationLabel) parts.push(durationLabel);
    const subtitle = parts.join(" · ");

    return {
      id: pumping.id,
      activity: "pumping",
      time,
      title,
      subtitle,
      date,
      notes: pumping.notes,
      loggedBy: pumping.loggedBy,
    };
  }, [t, timeFormat, volumeUnit]);

  const growthToTimelineEntry = useCallback((growth: StoredGrowthEntry): TimelineEntry => {
    const date = new Date(growth.measuredAt);
    const time = formatTime(date, timeFormat);

    const title = t("growth.title");
    const parts: string[] = [];
    if (growth.weightKg) parts.push(formatWeight(growth.weightKg, weightUnit));
    if (growth.heightCm) parts.push(formatHeight(growth.heightCm, heightUnit));
    if (growth.headCircumferenceCm) parts.push(`${t("growth.headCircumference")}: ${formatHeight(growth.headCircumferenceCm, heightUnit)}`);
    const subtitle = parts.join(" · ");

    return {
      id: growth.id,
      activity: "growth",
      time,
      title,
      subtitle,
      date,
      notes: growth.notes,
      loggedBy: growth.loggedBy,
    };
  }, [t, timeFormat, weightUnit, heightUnit]);

  const tummyTimeToTimelineEntry = useCallback((tummyTime: StoredTummyTimeEntry): TimelineEntry => {
    const date = new Date(tummyTime.startedAt);
    const time = formatTime(date, timeFormat);

    const title = t("tummyTime.title");
    const durationLabel = tummyTime.durationSeconds
      ? formatDuration(tummyTime.durationSeconds, "short")
      : "";
    const subtitle = durationLabel;

    return {
      id: tummyTime.id,
      activity: "tummyTime",
      time,
      title,
      subtitle,
      date,
      notes: tummyTime.notes,
      loggedBy: tummyTime.loggedBy,
    };
  }, [t, timeFormat]);

  const healthToTimelineEntry = useCallback((entry: StoredHealthEntry): TimelineEntry => {
    const date = new Date(entry.loggedAt);
    const time = formatTime(date, timeFormat);

    let title = "";
    let subtitle = "";

    switch (entry.type) {
      case "medication": {
        title = t("health.medication");
        const doseAmt = entry.dosageAmount || 0;
        const unitLabels = { ml: t("health.unitMl"), mg: t("health.unitMg"), drops: t("health.unitDrops", { count: doseAmt }), tsp: t("health.unitTsp") } as const;
        const dosageStr = entry.dosageAmount ? `${entry.dosageAmount} ${unitLabels[entry.dosageUnit || "ml"] || t("health.unitMl")}` : "";
        subtitle = [entry.medicationName ? getHealthDisplayName(entry.medicationName, "medication", t) : "", dosageStr].filter(Boolean).join(" \u00B7 ");
        break;
      }
      case "temperature":
        title = t("health.temperature");
        if (entry.temperatureCelsius) {
          const tempStr = formatTemperature(entry.temperatureCelsius, temperatureUnit);
          const status = getFeverStatus(entry.temperatureCelsius, entry.measurementMethod);
          subtitle = `${tempStr} \u00B7 ${t(`health.feverStatus.${status}`)}`;
        }
        break;
      case "vaccination":
        title = t("health.vaccination");
        subtitle = entry.vaccineName ? getHealthDisplayName(entry.vaccineName, "vaccine", t) : "";
        break;
      case "symptom":
        title = t("health.symptomsLabel");
        if (entry.symptoms && entry.symptoms.length > 0) {
          subtitle = entry.symptoms.map(s => t(`health.symptom.${s}`)).join(", ");
        }
        break;
    }

    return {
      id: entry.id,
      activity: "health",
      time,
      title,
      subtitle,
      date,
      notes: entry.notes,
      loggedBy: entry.loggedBy,
    };
  }, [t, timeFormat, temperatureUnit]);

  const timelineEntries = useMemo(() => {
    const filterActivity = (activity: ActivityType) => {
      if (activeFilter === "all") return true;
      return activity === activeFilter;
    };

    const feedingEntries = filterActivity("feeding")
      ? feedings.map(feedingToTimelineEntry)
      : [];
    const sleepEntries = filterActivity("sleep")
      ? [
          ...(ongoingSleep ? [sleepToTimelineEntry(ongoingSleep)] : []),
          ...sleeps.map((sleep) => sleepToTimelineEntry(sleep)),
        ]
      : [];
    const diaperEntries = filterActivity("diaper")
      ? diapers.map(diaperToTimelineEntry)
      : [];
    const pumpingEntries = filterActivity("pumping")
      ? pumpings.map(pumpingToTimelineEntry)
      : [];
    const growthEntries = filterActivity("growth")
      ? measurements.map(growthToTimelineEntry)
      : [];
    const tummyTimeEntries = filterActivity("tummyTime")
      ? tummyTimes.map(tummyTimeToTimelineEntry)
      : [];
    const healthTimelineEntries = filterActivity("health")
      ? healthEntries.map(healthToTimelineEntry)
      : [];

    const allEntries = [
      ...feedingEntries,
      ...sleepEntries,
      ...diaperEntries,
      ...pumpingEntries,
      ...growthEntries,
      ...tummyTimeEntries,
      ...healthTimelineEntries,
    ];
    return allEntries
      .map(entry => ({
        ...entry,
        loggedBy: getMemberName(entry.loggedBy),
      }))
      .sort((a, b) => b.date.getTime() - a.date.getTime());
  }, [
    feedings,
    sleeps,
    ongoingSleep,
    diapers,
    pumpings,
    measurements,
    tummyTimes,
    activeFilter,
    feedingToTimelineEntry,
    sleepToTimelineEntry,
    diaperToTimelineEntry,
    pumpingToTimelineEntry,
    growthToTimelineEntry,
    tummyTimeToTimelineEntry,
    healthEntries,
    healthToTimelineEntry,
    getMemberName,
  ]);

  const cutoffDate = useMemo(() => {
    const d = new Date(anchorDate);
    d.setDate(d.getDate() - daysToShow);
    return d;
  }, [anchorDate, daysToShow]);

  const windowEndDate = useMemo(() => {
    const d = new Date(anchorDate);
    d.setHours(23, 59, 59, 999);
    return d;
  }, [anchorDate]);

  const visibleRange = useMemo<UtcActivityRange>(() => {
    const end = new Date(anchorDate);
    end.setDate(end.getDate() + 1);
    end.setHours(0, 0, 0, 0);
    return {
      start: cutoffDate.toISOString(),
      end: end.toISOString(),
    };
  }, [anchorDate, cutoffDate]);

  const rangeLoaders = useMemo(() => [
    loadFeedingRange,
    loadSleepRange,
    loadDiaperRange,
    loadPumpingRange,
    loadGrowthRange,
    loadTummyTimeRange,
    loadHealthRange,
  ], [loadFeedingRange, loadSleepRange, loadDiaperRange, loadPumpingRange, loadGrowthRange, loadTummyTimeRange, loadHealthRange]);

  const requestVisibleRange = useCallback(async () => {
    setRangeLoadError(false);
    try {
      await Promise.all(rangeLoaders.map((loadRange) => loadRange(visibleRange)));
    } catch {
      setRangeLoadError(true);
    }
  }, [rangeLoaders, visibleRange]);

  useEffect(() => {
    let active = true;
    setRangeLoadError(false);
    Promise.all(rangeLoaders.map((loadRange) => loadRange(visibleRange))).catch(() => {
      if (active) setRangeLoadError(true);
    });
    return () => {
      active = false;
    };
  }, [rangeLoaders, selectedBaby?.id, visibleRange]);

  const rangeStatus = useMemo<ActivityRangeStatus>(() => {
    const statuses = [
      getFeedingRangeStatus(visibleRange),
      getSleepRangeStatus(visibleRange),
      getDiaperRangeStatus(visibleRange),
      getPumpingRangeStatus(visibleRange),
      getGrowthRangeStatus(visibleRange),
      getTummyTimeRangeStatus(visibleRange),
      getHealthRangeStatus(visibleRange),
    ];
    if (rangeLoadError || statuses.includes("error")) return "error";
    if (statuses.every((status) => status === "loaded")) return "loaded";
    if (statuses.some((status) => status === "loading")) return "loading";
    return "unverified";
  }, [getDiaperRangeStatus, getFeedingRangeStatus, getGrowthRangeStatus, getHealthRangeStatus, getPumpingRangeStatus, getSleepRangeStatus, getTummyTimeRangeStatus, rangeLoadError, visibleRange]);

  const paginatedEntries = useMemo(() => {
    return timelineEntries.filter(entry => entry.date >= cutoffDate && entry.date <= windowEndDate);
  }, [timelineEntries, cutoffDate, windowEndDate]);

  const hasMoreData = useMemo(() => {
    return timelineEntries.some(entry => entry.date < cutoffDate);
  }, [timelineEntries, cutoffDate]);

  const isViewingPast = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return anchorDate.getTime() < today.getTime();
  }, [anchorDate]);

  const earliestHistoryDate = useMemo(
    () => getEarliestTimelineHistoryDate(selectedBaby?.birthDate, new Date()),
    [selectedBaby?.birthDate]
  );
  const canLoadOlderHistory = cutoffDate > earliestHistoryDate;

  // When content is too short to scroll, onEndReached never fires.
  // Auto-expand until enough entries are visible or all data is loaded.
  useEffect(() => {
    if (isBabyDataReady && hasMoreData && paginatedEntries.length < 10) {
      setDaysToShow(prev => prev + 14);
    }
  }, [isBabyDataReady, hasMoreData, paginatedEntries.length, daysToShow]);

  // A short list keeps its end in view, so onEndReached fires after every load.
  // Older history is requested only back to the baby's earliest possible entries, and
  // stops after several older windows in a row found nothing, until the user scrolls.
  const emptyHistoryStepsRef = useRef(0);
  const entriesAtLastLoadMoreRef = useRef<number | null>(null);
  const handleLoadMore = useCallback(() => {
    if (!isBabyDataReady) return;
    if (hasMoreData) {
      setDaysToShow(prev => prev + 14);
      return;
    }
    if (rangeStatus !== "loaded" || !canLoadOlderHistory) return;
    const entryCount = paginatedEntries.length;
    emptyHistoryStepsRef.current =
      entriesAtLastLoadMoreRef.current === entryCount ? emptyHistoryStepsRef.current + 1 : 0;
    entriesAtLastLoadMoreRef.current = entryCount;
    if (emptyHistoryStepsRef.current >= MAX_EMPTY_HISTORY_STEPS) return;
    setDaysToShow(prev => prev + 14);
  }, [canLoadOlderHistory, hasMoreData, isBabyDataReady, paginatedEntries.length, rangeStatus]);

  const handleScrollBeginDrag = useCallback(() => {
    emptyHistoryStepsRef.current = 0;
    entriesAtLastLoadMoreRef.current = null;
  }, []);

  // A new baby or a jump to another date starts counting empty windows again.
  useEffect(() => {
    handleScrollBeginDrag();
  }, [anchorDate, handleScrollBeginDrag, selectedBaby?.id]);

  // Type cast for t function to match component interfaces
  const translate = t as (key: string, options?: Record<string, unknown>) => string;

  const sections = useMemo(() => {
    return groupEntriesByDay(paginatedEntries, translate);
  }, [paginatedEntries, translate]);

  const handleSummaryDateChange = useCallback((date: Date) => {
    setSummaryDate(date);
    setIsJumping(true);
    setDaysToShow(14);
    setAnchorDate(date);
    requestAnimationFrame(() => {
      setIsJumping(false);
    });
  }, []);

  const handleReturnToToday = useCallback(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    setIsJumping(true);
    setSummaryDate(today);
    setAnchorDate(today);
    setDaysToShow(14);
    requestAnimationFrame(() => {
      setIsJumping(false);
    });
  }, []);

  const hasEntries = paginatedEntries.length > 0;

  if (!isReady || (isLoading && !hasEntries)) {
    return (
      <SafeAreaView className="flex-1 bg-surface dark:bg-surface-dark" edges={["bottom"]} testID="timeline-screen">
        <LoadingState fullScreen />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-surface dark:bg-surface-dark" edges={["bottom"]} testID="timeline-screen">
      {/* Filter tabs */}
      <ActivityFilterTabs
        activeFilter={activeFilter}
        onFilterChange={handleFilterChange}
        t={translate}
      />

      {/* Daily summary card for filtered views */}
      <DailySummaryCard
        filter={activeFilter}
        allData={allData}
        birthDate={selectedBaby?.birthDate}
        dayStartHour={dayStartHour}
        dayEndHour={dayEndHour}
        napContinuationMinutes={wakeWindowConfig?.napContinuationMinutes ?? 25}
        timeFormat={timeFormat}
        t={translate}
        selectedDate={summaryDate}
        onDateChange={handleSummaryDateChange}
      />

      {isViewingPast && !isJumping && (
        <Pressable
          onPress={handleReturnToToday}
          className="flex-row items-center justify-between mx-4 mt-2 mb-1 px-3.5 py-2.5 rounded-xl active:opacity-80"
          style={{
            backgroundColor: isDark ? ACTION_COLORS.dark.primary : ACTION_COLORS.light.primary,
          }}
        >
          <View className="flex-row items-center" style={{ gap: 8 }}>
            <Text style={{ color: "#FFFFFF", fontSize: 14 }}>↑</Text>
            <View>
              <Text style={{ color: "#FFFFFF", fontSize: 14, fontWeight: "700" }}>
                {t("timeline.returnToToday")}
              </Text>
              <Text style={{ color: "rgba(255,255,255,0.75)", fontSize: 12, marginTop: 1 }}>
                {t("timeline.viewingDaysAgo", {
                  count: Math.round((new Date().setHours(0,0,0,0) - anchorDate.getTime()) / (1000 * 60 * 60 * 24)),
                })}
              </Text>
            </View>
          </View>
          <Text style={{ color: "rgba(255,255,255,0.8)", fontSize: 20, fontWeight: SEMIBOLD_FONT_WEIGHT }}>›</Text>
        </Pressable>
      )}

      {isJumping && (
        <View className="py-3 items-center">
          <ActivityIndicator size="small" color={getActionColor("primary", isDark)} />
        </View>
      )}

      {hasEntries ? (
        <SectionList
          ref={sectionListRef}
          sections={sections}
          keyExtractor={(item) => item.id}
          renderSectionHeader={({ section }) => (
            <TimelineDayHeader
              title={activeFilter !== "all" ? section.header : undefined}
              date={section.dateLabel}
              dateObj={section.dateObj}
              summaryLines={undefined}
              filter={activeFilter}
            />
          )}
          renderItem={({ item, index, section }) => (
            <TimelineItem
              activity={item.activity}
              time={item.time}
              title={item.title}
              subtitle={item.subtitle}
              details={item.notes}
              loggedBy={item.loggedBy}
              isLast={index === section.data.length - 1}
              onPress={() => handleEditEntry(item.activity, item.id)}
              testID="timeline-item"
            />
          )}
          className="flex-1"
          onEndReached={handleLoadMore}
          onEndReachedThreshold={0.5}
          onScrollBeginDrag={handleScrollBeginDrag}
          ListHeaderComponent={rangeStatus === "error" ? (
            <View
              className="mx-4 my-2 p-3 rounded-xl"
              style={{ backgroundColor: isDark ? SURFACE.dark.card : SURFACE.light.card }}
              testID="timeline-range-error"
            >
              <Text
                className="text-center mb-2"
                style={{ color: isDark ? TEXT.dark.primary : TEXT.light.primary }}
              >
                {t("timeline.historyLoadError")}
              </Text>
              <Pressable
                onPress={requestVisibleRange}
                accessibilityRole="button"
                accessibilityLabel={t("common.retry")}
                className="self-center px-4 py-2 rounded-lg"
                style={{ backgroundColor: getActionColor("primary", isDark) }}
              >
                <Text className="font-semibold" style={{ color: TEXT.light.inverse }}>
                  {t("common.retry")}
                </Text>
              </Pressable>
            </View>
          ) : null}
          ListFooterComponent={rangeStatus === "loading" || rangeStatus === "unverified" || hasMoreData ? (
            <View className="py-4 items-center" testID="timeline-range-loading">
              <ActivityIndicator size="small" color={getActionColor("primary", isDark)} />
            </View>
          ) : null}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={handleRefresh}
              tintColor={getActionColor("primary", isDark)}
              colors={[getActionColor("primary", isDark)]}
            />
          }
        />
      ) : rangeStatus === "loading" || rangeStatus === "unverified" ? (
        <View className="flex-1 items-center justify-center" testID="timeline-range-loading">
          <ActivityIndicator size="large" color={getActionColor("primary", isDark)} />
          <Text
            className="mt-3"
            style={{ color: isDark ? TEXT.dark.secondary : TEXT.light.secondary }}
          >
            {t("timeline.loadingHistory")}
          </Text>
        </View>
      ) : rangeStatus === "error" ? (
        <View className="flex-1 items-center justify-center px-8" testID="timeline-range-error">
          <Text
            className="text-center mb-4"
            style={{ color: isDark ? TEXT.dark.primary : TEXT.light.primary }}
          >
            {t("timeline.historyLoadError")}
          </Text>
          <Pressable
            onPress={requestVisibleRange}
            accessibilityRole="button"
            accessibilityLabel={t("common.retry")}
            className="px-5 py-3 rounded-xl"
            style={{ backgroundColor: getActionColor("primary", isDark) }}
          >
            <Text className="font-semibold" style={{ color: TEXT.light.inverse }}>
              {t("common.retry")}
            </Text>
          </Pressable>
        </View>
      ) : (
        <ScrollView
          className="flex-1"
          contentContainerStyle={{ flex: 1 }}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={handleRefresh}
              tintColor={getActionColor("primary", isDark)}
              colors={[getActionColor("primary", isDark)]}
            />
          }
        >
          <EmptyState
            icon="📋"
            title={t("timeline.noEntries")}
            description={t("timeline.startTracking")}
            testID="empty-timeline"
          />
        </ScrollView>
      )}
    </SafeAreaView>
  );
}
