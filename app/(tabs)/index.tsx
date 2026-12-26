import { useTranslation } from "react-i18next";
import { AppState, RefreshControl, ScrollView, View, Platform, useWindowDimensions } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { useIsFocused } from "expo-router/react-navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useColorScheme } from "nativewind";
import { getActionColor } from "@/constants/design-tokens";
import { useTimeRefresh, useBirthdayCelebration } from "@/hooks";
import { useIsSwitchingBaby } from "@/hooks/useBabyDataReady";
import { useDailySnowfall } from "@/hooks/useDailySnowfall";
import { useNewYearGreeting } from "@/hooks/useNewYearGreeting";

const isAndroid = Platform.OS === "android";

// Upper bound on how long a dashboard navigation may stay in flight before the
// tap lock is released regardless of focus.
const NAVIGATION_LOCK_TIMEOUT_MS = 1000;
import {
  BabyHeader,
  DashboardCard,
  CompactActivityRow,
  SleepPredictionCard,
  BirthdayCelebrationModal,
  LoadingState,
} from "@/components";
import { MilestoneCelebrationModal } from "@/components/MilestoneCelebrationModal";
import { MilestoneToast } from "@/components/MilestoneToast";
import { useAchievements } from "@/contexts/achievement-context";
import { TipCarousel } from "@/components/TipCarousel";
import { NewYearModal } from "@/components/holiday/NewYearModal";
import { Snowfall } from "@/components/holiday/Snowfall";
import { SNOW_CAP_RISE } from "@/components/holiday/SnowCap";
import { useFeeding, useSleep, useDiaper, usePumping, useGrowth, useTummyTime, useMilestones, useHealth, useActiveTimers, useBaby, useAuth, useUnits, useDashboardConfig, useNotifications } from "@/contexts";
import { getDashboardLayout } from "@/utils/dashboard-layout";
import { Alert } from "react-native";
import { timeSince, hoursSince, formatDuration, formatDurationShort, type TranslateFn } from "@/utils/time";
import { getFeedingCountdown } from "@/utils/feeding-countdown";
import { getGrowthTrendArrow } from "@/utils/growth-helpers";
import { formatTemperature, getFeverStatus } from "@/utils/temperature";
import { getHealthDisplayName } from "@/utils/health-display";
import { formatVolume } from "@/utils/volume";
import { ActivityType } from "@/constants/activities";
import { isUnderTwoMonths } from "@/utils/sleepGoals";
import { AGE_GROUPS } from "@/constants/milestones";
import { toggleTimerPause, type TimerActivityType } from "@/services/active-timer-service";

interface CardProps {
  label: string;
  timeSince: string;
  subtitle?: string;
  secondaryInfo?: string;
  isActive: boolean;
  activeLabel?: string;
  isStopping?: boolean;
  onPress: () => void;
  onActionPress: () => void;
  onPausePress?: () => void;
  isPaused?: boolean;
  actionLabel?: string;
  progress?: number;
  isLockedByOther?: boolean;
  lockedByName?: string;
  lockedElapsedTime?: string;
  babyName?: string;
  isPausedByOther?: boolean;
  todayBadge?: string;
  timerStartTime?: number;
  timerPausedAt?: number;
  timerTotalPausedMs?: number;
}

export default function HomeScreen() {
  const { t } = useTranslation();
  const tFn = t as TranslateFn;
  const router = useRouter();
  const isFocused = useIsFocused();
  const { height: windowHeight } = useWindowDimensions();
  const timeTick = useTimeRefresh(60000);

  // A dashboard tap starts a navigation that takes a few frames to commit. A second
  // tap landing in that gap sees isFocused already false and would take the branch
  // below, dispatching POP_TO_TOP against a screen that is still attaching — which
  // crashes with "No view found for id ... for fragment ScreenStackFragment". Hold a
  // lock until this screen is focused again, so only the first tap navigates.
  const navigationInFlightRef = useRef(false);
  const navigationLockTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const releaseNavigationLock = useCallback(() => {
    navigationInFlightRef.current = false;
    if (navigationLockTimerRef.current) {
      clearTimeout(navigationLockTimerRef.current);
      navigationLockTimerRef.current = null;
    }
  }, []);

  // Focus returns when the pushed screen is dismissed, which is the normal release.
  useEffect(() => {
    if (isFocused) {
      releaseNavigationLock();
    }
  }, [isFocused, releaseNavigationLock]);

  useEffect(() => releaseNavigationLock, [releaseNavigationLock]);

  const safeNavigate = useCallback((path: string) => {
    if (navigationInFlightRef.current) return;
    navigationInFlightRef.current = true;
    // Safety net: if the navigation never happens, the lock must not wedge the
    // dashboard permanently, because focus would never change to release it.
    navigationLockTimerRef.current = setTimeout(releaseNavigationLock, NAVIGATION_LOCK_TIMEOUT_MS);

    if (isFocused) {
      router.push(path as Parameters<typeof router.push>[0]);
    } else {
      router.dismissAll();
      setTimeout(() => {
        router.push(path as Parameters<typeof router.push>[0]);
      }, 50);
    }
  }, [isFocused, releaseNavigationLock, router]);

  const { config: dashboardConfig } = useDashboardConfig();
  const { activeTimer: feedingActiveTimer, isStopping: isStoppingFeeding, getLastFeeding, suggestedSide, refreshFeedings, stopBreastfeeding, stopRemoteBreastfeeding, pauseBreastfeeding, resumeBreastfeeding, isLoading: isFeedingLoading } = useFeeding();
  const { activeTimer: sleepActiveTimer, isStopping: isStoppingSleep, getLastSleep, getTodaysTotalSleepMinutes, dailyGoalMinutes, getDailyProgress: getSleepDailyProgress, refreshSleeps, stopSleep, stopRemoteSleep, pauseSleep, resumeSleep, wakeWindowConfig, getCurrentNapSlot, isLoading: isSleepLoading } = useSleep();
  const { diapers, getTodaysCounts, refreshDiapers } = useDiaper();
  const { activeTimer: pumpingActiveTimer, isStopping: isStoppingPumping, getLastPumping, getTodaysTotalVolume, getLastSide, refreshPumpings, stopRemotePumping, pausePumping, resumePumping, isLoading: isPumpingLoading } = usePumping();
  const { getMeasurementHistory, getWeightChange, refreshMeasurements } = useGrowth();
  const { activeTimer: tummyTimeActiveTimer, isStopping: isStoppingTummyTime, getDailyProgress: getTummyTimeDailyProgress, getTodaysTotalSeconds, getTodaysSessionCount, dailyGoalSeconds, refreshTummyTimes, stopTummyTime, stopRemoteTummyTime, pauseTummyTime, resumeTummyTime, isLoading: isTummyTimeLoading } = useTummyTime();
  const { getYesCountForAge, getNotSureCountForAge, getTotalCountForAge, isAgeCompleted, getStarsEarned, getCurrentAgeGroup, refreshResponses: refreshMilestones } = useMilestones();
  const { getLastHealth, refreshHealth } = useHealth();
  const { temperatureUnit, volumeUnit } = useUnits();
  const { settings: notificationSettings } = useNotifications();
  const feedingReminder = notificationSettings.feedingReminders;
  const { colorScheme } = useColorScheme();
  const { selectedBaby, isLoading: isBabyLoading } = useBaby();
  // After a switch to another baby, show a spinner until that baby's data has loaded,
  // so the cards and sleep prediction never show the previous baby's data.
  const isSwitchingBaby = useIsSwitchingBaby();
  const { session, user } = useAuth();
  const { isLockedByOther, getLockedByName, getLockForActivity, refreshLocks, isLoading: areLocksLoading } = useActiveTimers();
  const isAuthenticated = !!session?.access_token;

  const { showCelebration, milestoneAge, dismiss: dismissCelebration } = useBirthdayCelebration(selectedBaby);
  const { pendingCelebration, dismissCelebration: dismissAchievement } = useAchievements();

  const [refreshing, setRefreshing] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [tipsExpanded, setTipsExpanded] = useState(false);
  const [tipsViewed, setTipsViewed] = useState(false);

  useEffect(() => {
    if (isFocused) {
      refreshLocks();
    }
  }, [isFocused, refreshLocks]);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        setRefreshKey(k => k + 1);
      }
      if (nextState !== "active") {
        setRefreshing(false);
      }
    });
    return () => subscription.remove();
  }, []);

  const handleToggleTips = useCallback(() => {
    setTipsExpanded(prev => {
      if (!prev) setTipsViewed(true);
      return !prev;
    });
  }, []);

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
          refreshMilestones(),
          refreshHealth(),
          refreshLocks(),
        ]),
        new Promise((resolve) => setTimeout(resolve, 15000)),
      ]);
    } finally {
      setRefreshing(false);
    }
  }, [refreshFeedings, refreshSleeps, refreshDiapers, refreshPumpings, refreshMeasurements, refreshTummyTimes, refreshMilestones, refreshHealth, refreshLocks]);

  const feedingActiveLabel = useMemo(() => {
    if (!feedingActiveTimer?.isRunning) return undefined;
    const side = feedingActiveTimer.side;
    if (side === "left") return t("feeding.leftSide");
    if (side === "right") return t("feeding.rightSide");
    return t("feeding.bothSides");
  }, [feedingActiveTimer, t]);

  const feedingTimeSince = useMemo(() => {
    if (feedingActiveTimer?.isRunning) {
      return t("common.now");
    }
    const lastFeeding = getLastFeeding();
    if (!lastFeeding) {
      return "--";
    }

    const timeAgo = t("dashboard.last", { time: timeSince(new Date(lastFeeding.startedAt), new Date(timeTick), t) });
    const typeIcon = lastFeeding.type === "breast" ? "🤱" : lastFeeding.type === "bottle" ? "🍼" : "🥣";

    return `${typeIcon} ${timeAgo}`;
  }, [feedingActiveTimer, getLastFeeding, t, timeTick]);

  const feedingSubtitle = useMemo(() => {
    if (feedingActiveTimer?.isRunning) return undefined;

    const lastFeeding = getLastFeeding();
    if (!lastFeeding) return undefined;

    const parts: string[] = [];

    const L = t("feeding.leftShort");
    const R = t("feeding.rightShort");

    if (lastFeeding.type === "breast") {
      if (lastFeeding.leftDurationSeconds && lastFeeding.rightDurationSeconds) {
        const leftTime = formatDuration(lastFeeding.leftDurationSeconds, "short");
        const rightTime = formatDuration(lastFeeding.rightDurationSeconds, "short");
        parts.push(`${L} ${leftTime} ${R} ${rightTime}`);
      } else if (lastFeeding.leftDurationSeconds) {
        parts.push(`${L} ${formatDuration(lastFeeding.leftDurationSeconds, "short")}`);
      } else if (lastFeeding.rightDurationSeconds) {
        parts.push(`${R} ${formatDuration(lastFeeding.rightDurationSeconds, "short")}`);
      } else if (lastFeeding.durationSeconds) {
        parts.push(formatDuration(lastFeeding.durationSeconds, "short"));
      }
    } else if (lastFeeding.type === "bottle" && lastFeeding.amountMl) {
      parts.push(`${lastFeeding.amountMl}ml`);
    }

    if (lastFeeding.type === "breast") {
      if (hoursSince(new Date(lastFeeding.startedAt), new Date(timeTick)) <= 24) {
        const nextSide = suggestedSide === "left" ? L : R;
        parts.push(`${t("feeding.nextBreast")}: ${nextSide}`);
      }
    } else if (lastFeeding.type === "bottle" && lastFeeding.contentType) {
      parts.push(t(`feeding.${lastFeeding.contentType}`));
    } else if (lastFeeding.type === "solid") {
      if (lastFeeding.foodType) {
        parts.push(lastFeeding.foodType);
      }
      if (lastFeeding.reaction) {
        const reactionEmoji = lastFeeding.reaction === "loved" ? "😋" : lastFeeding.reaction === "meh" ? "😐" : "😣";
        parts.push(reactionEmoji);
      }
    }

    return parts.length > 0 ? parts.join(" · ") : undefined;
  }, [feedingActiveTimer?.isRunning, getLastFeeding, suggestedSide, t, timeTick]);


  // Only parents who turned on feeding reminders see when the next feed is due.
  const feedingSecondaryInfo = useMemo(() => {
    if (feedingActiveTimer?.isRunning) return undefined;
    const countdown = getFeedingCountdown(getLastFeeding()?.startedAt, feedingReminder, timeTick);
    if (!countdown) return undefined;
    if (countdown.status === "due") return t("dashboard.feedingTimeNow");
    const hours = Math.floor(countdown.remainingMinutes / 60);
    const minutes = countdown.remainingMinutes % 60;
    return t("dashboard.nextFeedIn", { time: formatDurationShort(hours, minutes, tFn) });
  }, [feedingActiveTimer?.isRunning, getLastFeeding, feedingReminder, timeTick, t, tFn]);

  const isFeedingActive = feedingActiveTimer?.isRunning ?? false;

  const sleepTimeSince = useMemo(() => {
    if (sleepActiveTimer?.isRunning) {
      return t("common.now");
    }

    void timeTick; // The total also moves with the clock.
    const totalMinutes = getTodaysTotalSleepMinutes();
    const goalHours = Math.round(dailyGoalMinutes / 60);
    const totalHours = Math.floor(totalMinutes / 60);
    const remainingMins = totalMinutes % 60;

    let progress: string;
    if (totalMinutes === 0) {
      progress = t("dashboard.goalProgress", { current: 0, goal: goalHours });
    } else if (remainingMins > 0) {
      progress = t("dashboard.goalProgressWithMinutes", { hours: totalHours, minutes: remainingMins, goal: goalHours });
    } else {
      progress = t("dashboard.goalProgress", { current: totalHours, goal: goalHours });
    }

    return progress;
  }, [sleepActiveTimer, getTodaysTotalSleepMinutes, dailyGoalMinutes, t, timeTick]);

  const sleepSecondaryInfo = useMemo(() => {
    if (sleepActiveTimer?.isRunning) return undefined;
    const lastSleep = getLastSleep();

    if (!lastSleep?.endedAt) return undefined;

    const awakeText = t("dashboard.awake", { time: timeSince(new Date(lastSleep.endedAt), new Date(timeTick), t), context: selectedBaby?.gender });

    if (!wakeWindowConfig || !wakeWindowConfig.enabled || wakeWindowConfig.source !== "custom" || wakeWindowConfig.slots.length === 0) {
      return awakeText;
    }

    const currentSlot = getCurrentNapSlot();
    if (!currentSlot) return awakeText;

    const endedAt = new Date(lastSleep.endedAt);
    const awakeMs = timeTick - endedAt.getTime();
    const windowMs = currentSlot.durationMinutes * 60000;
    const remainingMs = windowMs - awakeMs;
    const remainingMinutes = Math.floor(remainingMs / 60000);
    const isBedtime = currentSlot.label === "bedtime" && !isUnderTwoMonths(selectedBaby?.birthDate);

    if (remainingMinutes <= 0) {
      return `${awakeText}\n${isBedtime ? t("dashboard.bedtimeNow") : t("dashboard.napTimeNow")}`;
    }

    if (remainingMinutes >= 60) {
      const h = Math.floor(remainingMinutes / 60);
      const m = remainingMinutes % 60;
      const timeStr = formatDurationShort(h, m, tFn);
      return `${awakeText}\n${isBedtime ? t("dashboard.bedtimeIn", { time: timeStr }) : t("dashboard.napIn", { time: timeStr })}`;
    }

    return `${awakeText}\n${isBedtime ? t("dashboard.bedtimeIn", { time: formatDurationShort(0, remainingMinutes, tFn) }) : t("dashboard.napIn", { time: formatDurationShort(0, remainingMinutes, tFn) })}`;
  }, [sleepActiveTimer, getLastSleep, t, tFn, timeTick, selectedBaby?.gender, selectedBaby?.birthDate, wakeWindowConfig, getCurrentNapSlot]);

  const isSleepActive = sleepActiveTimer?.isRunning ?? false;

  const diaperTimeSince = useMemo(() => {
    if (diapers.length === 0) return "--";

    const sortedDiapers = [...diapers].sort((a, b) =>
      new Date(b.changedAt).getTime() - new Date(a.changedAt).getTime()
    );

    const lastDiaper = sortedDiapers[0];
    if (!lastDiaper) return "--";

    return t(`diaper.${lastDiaper.type}`);
  }, [diapers, t]);

  const diaperSubtitle = useMemo(() => {
    if (diapers.length === 0) return undefined;

    const sortedDiapers = [...diapers].sort((a, b) =>
      new Date(b.changedAt).getTime() - new Date(a.changedAt).getTime()
    );
    const lastDiaper = sortedDiapers[0];
    if (!lastDiaper) return undefined;

    return t("dashboard.last", { time: timeSince(new Date(lastDiaper.changedAt), new Date(timeTick), t) });
  }, [diapers, t, timeTick]);

  const todayDiaperCounts = useMemo(() => {
    return getTodaysCounts();
  }, [getTodaysCounts]);

  const pumpingTimeSince = useMemo(() => {
    if (pumpingActiveTimer?.isRunning) {
      return t("common.now");
    }

    const todayVolume = getTodaysTotalVolume();
    if (todayVolume > 0) {
      return `${formatVolume(todayVolume, volumeUnit)} ${t("common.today").toLowerCase()}`;
    }
    return "--";
  }, [pumpingActiveTimer, getTodaysTotalVolume, t, volumeUnit]);

  const pumpingSubtitle = useMemo(() => {
    if (pumpingActiveTimer?.isRunning) return undefined;

    const lastPumping = getLastPumping();
    const lastSide = getLastSide();

    if (!lastPumping) return undefined;

    const timeAgo = t("dashboard.last", { time: timeSince(new Date(lastPumping.startedAt), new Date(timeTick), t) });
    const parts: string[] = [timeAgo];

    if (lastSide) {
      parts.push(lastSide === "left" ? t("feeding.left") : lastSide === "right" ? t("feeding.right") : t("feeding.both"));
    }

    return parts.join(" · ");
  }, [pumpingActiveTimer, getLastPumping, getLastSide, t, timeTick]);

  const isPumpingActive = pumpingActiveTimer?.isRunning ?? false;

  const growthTimeSince = useMemo(() => {
    const history = getMeasurementHistory();
    const withWeight = history.filter((m) => m.weightKg != null);

    if (withWeight.length === 0) return "--";

    const latest = withWeight[0];
    const weight = Number(latest.weightKg);
    return `${weight.toFixed(2)}kg`;
  }, [getMeasurementHistory]);

  const growthSubtitle = useMemo(() => {
    const history = getMeasurementHistory();
    const withWeight = history.filter((m) => m.weightKg != null);
    const weightChange = getWeightChange();

    if (withWeight.length === 0) return undefined;

    const latestWeight = withWeight[0];
    const measuredDate = new Date(latestWeight.measuredAt);
    const diffMs = timeTick - measuredDate.getTime();
    const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

    let timeAgo: string;
    if (diffDays === 0) {
      timeAgo = t("common.today").toLowerCase();
    } else if (diffDays === 1) {
      timeAgo = t("common.yesterday").toLowerCase();
    } else {
      timeAgo = t("dashboard.daysAgo", { days: diffDays });
    }

    if (weightChange?.hasPrevious) {
      const arrow = getGrowthTrendArrow(weightChange.change);
      if (weightChange.change === 0) {
        return `${arrow} ${t("growth.stable")} · ${timeAgo}`;
      }
      const sign = weightChange.change > 0 ? "+" : "";
      return `${arrow} ${sign}${weightChange.change}g · ${timeAgo}`;
    }

    return timeAgo;
  }, [getMeasurementHistory, getWeightChange, t, timeTick]);

  const tummyTimeTimeSince = useMemo(() => {
    if (tummyTimeActiveTimer?.isRunning) {
      return t("common.now");
    }

    const totalSeconds = getTodaysTotalSeconds();
    const goalMinutes = Math.round(dailyGoalSeconds / 60);
    const totalMinutes = Math.round(totalSeconds / 60);

    return t("dashboard.minuteProgress", { current: totalMinutes, goal: goalMinutes });
  }, [tummyTimeActiveTimer, getTodaysTotalSeconds, dailyGoalSeconds, t]);

  const tummyTimeSecondaryInfo = useMemo(() => {
    if (tummyTimeActiveTimer?.isRunning) return undefined;

    const sessionCount = getTodaysSessionCount();

    if (sessionCount > 0) {
      return t("dashboard.session", { count: sessionCount });
    }

    return undefined;
  }, [tummyTimeActiveTimer, getTodaysSessionCount, t]);

  const isTummyTimeActive = tummyTimeActiveTimer?.isRunning ?? false;

  const tummyTimeProgress = useMemo(() => {
    return getTummyTimeDailyProgress();
  }, [getTummyTimeDailyProgress]);

  const sleepProgress = useMemo(() => {
    void timeTick;
    return getSleepDailyProgress();
  }, [getSleepDailyProgress, timeTick]);

  const handleAddFeeding = useCallback(() => {
    safeNavigate("/feeding");
  }, [safeNavigate]);

  const handleFeedingCardPress = useCallback(() => {
    safeNavigate("/feeding");
  }, [safeNavigate]);

  const handleAddSleep = useCallback(() => {
    safeNavigate("/sleep");
  }, [safeNavigate]);

  const handleSleepCardPress = useCallback(() => {
    safeNavigate("/sleep");
  }, [safeNavigate]);

  const handleAddDiaper = useCallback(() => {
    safeNavigate("/diaper");
  }, [safeNavigate]);

  const handleDiaperCardPress = useCallback(() => {
    safeNavigate("/diaper");
  }, [safeNavigate]);

  const handleAddGrowth = useCallback(() => {
    safeNavigate("/growth");
  }, [safeNavigate]);

  const handleGrowthCardPress = useCallback(() => {
    safeNavigate("/growth");
  }, [safeNavigate]);

  const handleAddPumping = useCallback(() => {
    safeNavigate("/pumping");
  }, [safeNavigate]);

  const handlePumpingCardPress = useCallback(() => {
    safeNavigate("/pumping");
  }, [safeNavigate]);

  const handleStopPumping = useCallback(() => {
    safeNavigate("/pumping?showVolumeInput=true");
  }, [safeNavigate]);

  const handleAddTummyTime = useCallback(() => {
    safeNavigate("/tummyTime");
  }, [safeNavigate]);

  const handleTummyTimeCardPress = useCallback(() => {
    safeNavigate("/tummyTime");
  }, [safeNavigate]);

  const handleMilestonesPress = useCallback(() => {
    safeNavigate("/milestones");
  }, [safeNavigate]);

  const handleHealthCardPress = useCallback(() => {
    safeNavigate("/health");
  }, [safeNavigate]);

  const handleAddHealth = useCallback(() => {
    safeNavigate("/health");
  }, [safeNavigate]);

  const healthTimeSince = useMemo(() => {
    const lastHealth = getLastHealth();
    if (!lastHealth) return "--";

    return t("dashboard.last", { time: timeSince(new Date(lastHealth.loggedAt), new Date(timeTick), t) });
  }, [getLastHealth, t, timeTick]);

  const healthSubtitle = useMemo(() => {
    const lastHealth = getLastHealth();
    if (!lastHealth) return undefined;

    switch (lastHealth.type) {
      case "medication": {
        const parts: string[] = [];
        if (lastHealth.medicationName) parts.push(getHealthDisplayName(lastHealth.medicationName, "medication", t));
        if (lastHealth.dosageAmount) {
          const amt = lastHealth.dosageAmount;
          const unitLabels = { ml: t("health.unitMl"), mg: t("health.unitMg"), drops: t("health.unitDrops", { count: amt }), tsp: t("health.unitTsp") } as const;
          const unitLabel = unitLabels[lastHealth.dosageUnit || "ml"] || t("health.unitMl");
          parts.push(`${lastHealth.dosageAmount} ${unitLabel}`);
        }
        return parts.length > 0 ? parts.join(" \u00B7 ") : t("health.medication");
      }
      case "temperature": {
        if (lastHealth.temperatureCelsius) {
          const tempStr = formatTemperature(lastHealth.temperatureCelsius, temperatureUnit);
          const status = getFeverStatus(lastHealth.temperatureCelsius, lastHealth.measurementMethod);
          return `\uD83C\uDF21\uFE0F ${tempStr} \u00B7 ${t(`health.feverStatus.${status}`)}`;
        }
        return t("health.temperature");
      }
      case "vaccination":
        return lastHealth.vaccineName ? `\uD83D\uDC89 ${getHealthDisplayName(lastHealth.vaccineName, "vaccine", t)}` : t("health.vaccination");
      case "symptom": {
        if (lastHealth.symptoms && lastHealth.symptoms.length > 0) {
          const symptomLabels = lastHealth.symptoms.slice(0, 2).map(s =>
            t(`health.symptom.${s}`)
          );
          return `\uD83E\uDD12 ${symptomLabels.join(", ")}`;
        }
        return t("health.symptomsLabel");
      }
      default:
        return undefined;
    }
  }, [getLastHealth, t, temperatureUnit]);



  const isStoppingFeedingRef = useRef(false);
  const handleStopFeeding = useCallback(async () => {
    if (isStoppingFeedingRef.current) return;
    isStoppingFeedingRef.current = true;
    try {
      await stopBreastfeeding();
    } catch (error) {
      console.error("[HomeScreen] Failed to stop feeding:", error);
      Alert.alert(t("common.error"), t("feeding.stopError"));
    } finally {
      isStoppingFeedingRef.current = false;
    }
  }, [stopBreastfeeding, t]);

  const isStoppingSleepRef = useRef(false);
  const handleStopSleep = useCallback(async () => {
    if (isStoppingSleepRef.current) return;
    isStoppingSleepRef.current = true;
    try {
      await stopSleep();
    } catch (error) {
      console.error("[HomeScreen] Failed to stop sleep:", error);
      Alert.alert(t("common.error"), t("sleep.stopError"));
    } finally {
      isStoppingSleepRef.current = false;
    }
  }, [stopSleep, t]);

  const isStoppingTummyTimeRef = useRef(false);
  const handleStopTummyTime = useCallback(async () => {
    if (isStoppingTummyTimeRef.current) return;
    isStoppingTummyTimeRef.current = true;
    try {
      await stopTummyTime();
    } catch (error) {
      console.error("[HomeScreen] Failed to stop tummy time:", error);
      Alert.alert(t("common.error"), t("tummyTime.stopError"));
    } finally {
      isStoppingTummyTimeRef.current = false;
    }
  }, [stopTummyTime, t]);

  const handleStopRemoteTimer = useCallback(async (
    stopRemoteTimer: () => Promise<unknown>,
    activityLabel: string,
    stopErrorMessage: string
  ) => {
    try {
      await stopRemoteTimer();
    } catch (error) {
      console.error(`[HomeScreen] Failed to stop remote ${activityLabel}:`, error);
      Alert.alert(t("common.error"), stopErrorMessage);
    }
  }, [t]);

  const handleStopRemoteFeeding = useCallback(
    () => handleStopRemoteTimer(stopRemoteBreastfeeding, "feeding", t("feeding.stopError")),
    [handleStopRemoteTimer, stopRemoteBreastfeeding, t]
  );
  const handleStopRemoteSleep = useCallback(
    () => handleStopRemoteTimer(stopRemoteSleep, "sleep", t("sleep.stopError")),
    [handleStopRemoteTimer, stopRemoteSleep, t]
  );
  const handleStopRemotePumping = useCallback(
    () => handleStopRemoteTimer(stopRemotePumping, "pumping", t("pumping.stopError")),
    [handleStopRemoteTimer, stopRemotePumping, t]
  );
  const handleStopRemoteTummyTime = useCallback(
    () => handleStopRemoteTimer(stopRemoteTummyTime, "tummy time", t("tummyTime.stopError")),
    [handleStopRemoteTimer, stopRemoteTummyTime, t]
  );

  const handleTogglePauseFeeding = useCallback(async () => {
    if (feedingActiveTimer?.isPaused) {
      await resumeBreastfeeding();
    } else {
      await pauseBreastfeeding();
    }
  }, [feedingActiveTimer?.isPaused, pauseBreastfeeding, resumeBreastfeeding]);

  const handleTogglePauseSleep = useCallback(async () => {
    if (sleepActiveTimer?.isPaused) {
      await resumeSleep();
    } else {
      await pauseSleep();
    }
  }, [sleepActiveTimer?.isPaused, pauseSleep, resumeSleep]);

  const handleTogglePausePumping = useCallback(async () => {
    if (pumpingActiveTimer?.isPaused) {
      await resumePumping();
    } else {
      await pausePumping();
    }
  }, [pumpingActiveTimer?.isPaused, pausePumping, resumePumping]);

  const handleTogglePauseTummyTime = useCallback(async () => {
    if (tummyTimeActiveTimer?.isPaused) {
      await resumeTummyTime();
    } else {
      await pauseTummyTime();
    }
  }, [tummyTimeActiveTimer?.isPaused, pauseTummyTime, resumeTummyTime]);

  const handleToggleRemotePause = useCallback(async (activityType: TimerActivityType) => {
    if (!selectedBaby?.id || !user?.id) return;
    const lock = getLockForActivity(selectedBaby.id, activityType);
    if (!lock || lock.startedBy === user.id) return;
    const timerData = lock.timerData ?? {};
    const timerPayload = { ...timerData };
    delete timerPayload.pausedAt;
    delete timerPayload.effectiveStartTime;
    const now = new Date();
    const isPaused = timerData.isPaused === true;
    const previousPausedAt = typeof timerData.pausedAt === "string"
      ? new Date(timerData.pausedAt)
      : null;
    const totalPausedMs = typeof timerData.totalPausedMs === "number"
      ? timerData.totalPausedMs
      : 0;
    const elapsedSeconds = Math.max(
      0,
      Math.floor((now.getTime() - new Date(lock.startedAt).getTime()) / 1000)
    );
    await toggleTimerPause(selectedBaby.id, activityType, user.id, isPaused
      ? {
          ...timerPayload,
          isPaused: false,
          totalPausedMs:
            totalPausedMs +
            (previousPausedAt && Number.isFinite(previousPausedAt.getTime())
              ? Math.max(0, now.getTime() - previousPausedAt.getTime())
              : 0),
          effectiveStartTime: lock.startedAt,
          accumulatedSeconds: elapsedSeconds,
        }
      : {
          ...timerPayload,
          isPaused: true,
          pausedAt: now.toISOString(),
          totalPausedMs,
          accumulatedSeconds: elapsedSeconds,
        });
    await refreshLocks();
  }, [getLockForActivity, refreshLocks, selectedBaby?.id, user?.id]);

  const handleToggleRemoteFeeding = useCallback(
    () => handleToggleRemotePause("feeding"),
    [handleToggleRemotePause]
  );
  const handleToggleRemoteSleep = useCallback(
    () => handleToggleRemotePause("sleep"),
    [handleToggleRemotePause]
  );
  const handleToggleRemotePumping = useCallback(
    () => handleToggleRemotePause("pumping"),
    [handleToggleRemotePause]
  );
  const handleToggleRemoteTummyTime = useCallback(
    () => handleToggleRemotePause("tummy_time"),
    [handleToggleRemotePause]
  );

  const handleSettingsPress = useCallback(() => {
    safeNavigate("/settings");
  }, [safeNavigate]);

  const getTimerLockInfo = useCallback((activityType: "feeding" | "sleep" | "pumping" | "tummy_time") => {
    if (!selectedBaby?.id) return { isLocked: false };

    const locked = isLockedByOther(selectedBaby.id, activityType);
    if (!locked) return { isLocked: false };

    const lockedByName = getLockedByName(selectedBaby.id, activityType);
    const lock = getLockForActivity(selectedBaby.id, activityType);

    let elapsedTime: string | undefined;
    if (lock?.startedAt) {
      elapsedTime = timeSince(new Date(lock.startedAt));
    }

    const isPausedByOther = lock?.timerData?.isPaused === true;
    const pausedAtValue = lock?.timerData?.pausedAt;
    const pausedAt = typeof pausedAtValue === "string"
      ? new Date(pausedAtValue).getTime()
      : undefined;
    const totalPausedMs = Number(lock?.timerData?.totalPausedMs ?? 0);

    return {
      isLocked: true,
      lockedByName: lockedByName || undefined,
      elapsedTime,
      isPausedByOther,
      timerStartTime: lock?.startedAt
        ? new Date(lock.startedAt).getTime()
        : undefined,
      timerPausedAt: pausedAt !== undefined && Number.isFinite(pausedAt)
        ? pausedAt
        : undefined,
      timerTotalPausedMs: Number.isFinite(totalPausedMs) ? totalPausedMs : 0,
    };
  }, [selectedBaby?.id, isLockedByOther, getLockedByName, getLockForActivity]);

  const feedingCardProps = useMemo((): CardProps => {
    const feedingLock = getTimerLockInfo("feeding");
    return {
      label: t("feeding.title"),
      timeSince: feedingTimeSince,
      subtitle: feedingSubtitle,
      secondaryInfo: feedingSecondaryInfo,
      isActive: isFeedingActive,
      activeLabel: feedingActiveLabel,
      isStopping: isStoppingFeeding,
      onPress: handleFeedingCardPress,
      onActionPress: feedingLock.isLocked
        ? handleStopRemoteFeeding
        : isFeedingActive ? handleStopFeeding : handleAddFeeding,
      onPausePress: feedingLock.isLocked
        ? handleToggleRemoteFeeding
        : isFeedingActive && isAuthenticated ? handleTogglePauseFeeding : undefined,
      isPaused: feedingLock.isLocked
        ? feedingLock.isPausedByOther
        : feedingActiveTimer?.isPaused,
      actionLabel: isFeedingActive ? undefined : "+",
      isLockedByOther: feedingLock.isLocked,
      lockedByName: feedingLock.lockedByName,
      lockedElapsedTime: feedingLock.elapsedTime,
      babyName: selectedBaby?.name,
      isPausedByOther: feedingLock.isPausedByOther,
      timerStartTime: feedingLock.isLocked
        ? feedingLock.timerStartTime
        : feedingActiveTimer?.startTime?.getTime(),
      timerPausedAt: feedingLock.isLocked
        ? feedingLock.timerPausedAt
        : feedingActiveTimer?.pausedAt?.getTime(),
      timerTotalPausedMs: feedingLock.isLocked
        ? feedingLock.timerTotalPausedMs
        : feedingActiveTimer?.totalPausedMs,
    };
  }, [t, feedingTimeSince, feedingSubtitle, feedingSecondaryInfo, isFeedingActive, feedingActiveLabel, isStoppingFeeding, feedingActiveTimer, handleFeedingCardPress, handleAddFeeding, handleStopFeeding, handleStopRemoteFeeding, handleTogglePauseFeeding, handleToggleRemoteFeeding, isAuthenticated, getTimerLockInfo, selectedBaby?.name]);

  const sleepCardProps = useMemo((): CardProps => {
    const sleepLock = getTimerLockInfo("sleep");
    return {
      label: t("sleep.title"),
      timeSince: sleepTimeSince,
      secondaryInfo: sleepSecondaryInfo,
      isActive: isSleepActive,
      activeLabel: t("sleep.sleeping"),
      isStopping: isStoppingSleep,
      onPress: handleSleepCardPress,
      onActionPress: sleepLock.isLocked
        ? handleStopRemoteSleep
        : isSleepActive ? handleStopSleep : handleAddSleep,
      onPausePress: sleepLock.isLocked
        ? handleToggleRemoteSleep
        : isSleepActive && isAuthenticated ? handleTogglePauseSleep : undefined,
      isPaused: sleepLock.isLocked
        ? sleepLock.isPausedByOther
        : sleepActiveTimer?.isPaused,
      actionLabel: isSleepActive ? undefined : "+",
      progress: sleepProgress,
      isLockedByOther: sleepLock.isLocked,
      lockedByName: sleepLock.lockedByName,
      lockedElapsedTime: sleepLock.elapsedTime,
      babyName: selectedBaby?.name,
      isPausedByOther: sleepLock.isPausedByOther,
      timerStartTime: sleepLock.isLocked
        ? sleepLock.timerStartTime
        : sleepActiveTimer?.startTime?.getTime(),
      timerPausedAt: sleepLock.isLocked
        ? sleepLock.timerPausedAt
        : sleepActiveTimer?.pausedAt?.getTime(),
      timerTotalPausedMs: sleepLock.isLocked
        ? sleepLock.timerTotalPausedMs
        : sleepActiveTimer?.totalPausedMs,
    };
  }, [t, sleepTimeSince, sleepSecondaryInfo, isSleepActive, isStoppingSleep, sleepActiveTimer, sleepProgress, handleSleepCardPress, handleAddSleep, handleStopSleep, handleStopRemoteSleep, handleTogglePauseSleep, handleToggleRemoteSleep, isAuthenticated, getTimerLockInfo, selectedBaby?.name]);

  const diaperCardProps = useMemo((): CardProps => {
    const wetCount = todayDiaperCounts.wet + todayDiaperCounts.mixed;
    return {
      label: t("diaper.title"),
      timeSince: diaperTimeSince,
      subtitle: diaperSubtitle,
      isActive: false,
      onPress: handleDiaperCardPress,
      onActionPress: handleAddDiaper,
      actionLabel: "+",
      todayBadge: `${wetCount}\u{1F4A7} ${t("common.today").toLowerCase()}`,
    };
  }, [t, diaperTimeSince, diaperSubtitle, handleDiaperCardPress, handleAddDiaper, todayDiaperCounts]);

  const pumpingCardProps = useMemo((): CardProps => {
    const pumpingLock = getTimerLockInfo("pumping");
    return {
      label: t("pumping.title"),
      timeSince: pumpingTimeSince,
      subtitle: pumpingSubtitle,
      isActive: isPumpingActive,
      activeLabel: t("pumping.pumping"),
      isStopping: isStoppingPumping,
      onPress: handlePumpingCardPress,
      onActionPress: pumpingLock.isLocked
        ? handleStopRemotePumping
        : isPumpingActive ? handleStopPumping : handleAddPumping,
      onPausePress: pumpingLock.isLocked
        ? handleToggleRemotePumping
        : isPumpingActive && isAuthenticated ? handleTogglePausePumping : undefined,
      isPaused: pumpingLock.isLocked
        ? pumpingLock.isPausedByOther
        : pumpingActiveTimer?.isPaused,
      actionLabel: isPumpingActive ? undefined : "+",
      isLockedByOther: pumpingLock.isLocked,
      lockedByName: pumpingLock.lockedByName,
      lockedElapsedTime: pumpingLock.elapsedTime,
      babyName: selectedBaby?.name,
      isPausedByOther: pumpingLock.isPausedByOther,
      timerStartTime: pumpingLock.isLocked
        ? pumpingLock.timerStartTime
        : pumpingActiveTimer?.startTime?.getTime(),
      timerPausedAt: pumpingLock.isLocked
        ? pumpingLock.timerPausedAt
        : pumpingActiveTimer?.pausedAt?.getTime(),
      timerTotalPausedMs: pumpingLock.isLocked
        ? pumpingLock.timerTotalPausedMs
        : pumpingActiveTimer?.totalPausedMs,
    };
  }, [t, pumpingTimeSince, pumpingSubtitle, isPumpingActive, isStoppingPumping, pumpingActiveTimer, handlePumpingCardPress, handleAddPumping, handleStopPumping, handleStopRemotePumping, handleTogglePausePumping, handleToggleRemotePumping, isAuthenticated, getTimerLockInfo, selectedBaby?.name]);

  const tummyTimeCardProps = useMemo((): CardProps => {
    const tummyTimeLock = getTimerLockInfo("tummy_time");
    return {
      label: t("tummyTime.title"),
      timeSince: tummyTimeTimeSince,
      secondaryInfo: tummyTimeSecondaryInfo,
      isActive: isTummyTimeActive,
      activeLabel: t("tummyTime.inProgress"),
      isStopping: isStoppingTummyTime,
      onPress: handleTummyTimeCardPress,
      onActionPress: tummyTimeLock.isLocked
        ? handleStopRemoteTummyTime
        : isTummyTimeActive ? handleStopTummyTime : handleAddTummyTime,
      onPausePress: tummyTimeLock.isLocked
        ? handleToggleRemoteTummyTime
        : isTummyTimeActive && isAuthenticated ? handleTogglePauseTummyTime : undefined,
      isPaused: tummyTimeLock.isLocked
        ? tummyTimeLock.isPausedByOther
        : tummyTimeActiveTimer?.isPaused,
      actionLabel: isTummyTimeActive ? undefined : "+",
      progress: tummyTimeProgress,
      isLockedByOther: tummyTimeLock.isLocked,
      babyName: selectedBaby?.name,
      lockedByName: tummyTimeLock.lockedByName,
      lockedElapsedTime: tummyTimeLock.elapsedTime,
      isPausedByOther: tummyTimeLock.isPausedByOther,
      timerStartTime: tummyTimeLock.isLocked
        ? tummyTimeLock.timerStartTime
        : tummyTimeActiveTimer?.startTime?.getTime(),
      timerPausedAt: tummyTimeLock.isLocked
        ? tummyTimeLock.timerPausedAt
        : tummyTimeActiveTimer?.pausedAt?.getTime(),
      timerTotalPausedMs: tummyTimeLock.isLocked
        ? tummyTimeLock.timerTotalPausedMs
        : tummyTimeActiveTimer?.totalPausedMs,
    };
  }, [t, tummyTimeTimeSince, tummyTimeSecondaryInfo, isTummyTimeActive, isStoppingTummyTime, tummyTimeActiveTimer, tummyTimeProgress, handleTummyTimeCardPress, handleAddTummyTime, handleStopTummyTime, handleStopRemoteTummyTime, handleTogglePauseTummyTime, handleToggleRemoteTummyTime, isAuthenticated, getTimerLockInfo, selectedBaby?.name]);

  const growthCardProps = useMemo((): CardProps => {
    return {
      label: t("growth.title"),
      timeSince: growthTimeSince,
      subtitle: growthSubtitle,
      isActive: false,
      onPress: handleGrowthCardPress,
      onActionPress: handleAddGrowth,
      actionLabel: "+",
    };
  }, [t, growthTimeSince, growthSubtitle, handleGrowthCardPress, handleAddGrowth]);

  const milestonesCardProps = useMemo((): CardProps => {
    const currentAgeGroup = getCurrentAgeGroup();
    const ageGroup = currentAgeGroup ?? AGE_GROUPS[0];
    const ageKey = ageGroup.key;
    const yesCount = getYesCountForAge(ageKey);
    const notSureCount = getNotSureCountForAge(ageKey);
    const total = getTotalCountForAge(ageKey);
    const stars = getStarsEarned();
    const allDone = isAgeCompleted(ageKey);
    const starPrefix = stars > 0 ? "\u2605".repeat(stars) + " " : "";
    const progress = total > 0 ? Math.round((yesCount / total) * 100) : 0;

    let subtitle: string;
    if (allDone) {
      subtitle = t("milestones.allDone");
    } else {
      subtitle = t("milestones.progress", { yes: yesCount, total });
      if (notSureCount > 0) {
        subtitle += " \u00B7 " + t("milestones.notSureCount", { count: notSureCount });
      }
    }

    return {
      label: t("milestones.title"),
      timeSince: `${starPrefix}${t(`milestones.age.${ageGroup.key}` as never)}`,
      subtitle,
      isActive: false,
      onPress: handleMilestonesPress,
      onActionPress: handleMilestonesPress,
      actionLabel: "+",
      progress,
    };
  }, [t, getCurrentAgeGroup, getYesCountForAge, getNotSureCountForAge, getTotalCountForAge, getStarsEarned, isAgeCompleted, handleMilestonesPress]);

  const healthCardProps = useMemo((): CardProps => {
    return {
      label: t("health.title"),
      timeSince: healthTimeSince,
      subtitle: healthSubtitle,
      isActive: false,
      onPress: handleHealthCardPress,
      onActionPress: handleAddHealth,
      actionLabel: "+",
    };
  }, [t, healthTimeSince, healthSubtitle, handleHealthCardPress, handleAddHealth]);

  const cardPropsMap = useMemo((): Record<ActivityType, CardProps> => ({
    feeding: feedingCardProps,
    sleep: sleepCardProps,
    diaper: diaperCardProps,
    pumping: pumpingCardProps,
    tummyTime: tummyTimeCardProps,
    growth: growthCardProps,
    milestones: milestonesCardProps,
    health: healthCardProps,
  }), [feedingCardProps, sleepCardProps, diaperCardProps, pumpingCardProps, tummyTimeCardProps, growthCardProps, milestonesCardProps, healthCardProps]);

  const { gridRows, compactCards } = useMemo(
    () => getDashboardLayout(dashboardConfig.cards),
    [dashboardConfig.cards]
  );

  // Cards locked by another caregiver's timer are see-through, so snow would show behind the time.
  const hasRunningTimer = Object.values(cardPropsMap).some(
    (card) => card.isActive || card.isLockedByOther
  );
  const isHomeFree = isFocused && !!selectedBaby && !isSwitchingBaby && !hasRunningTimer;
  const hasCelebration = showCelebration || !!pendingCelebration;
  const areTimersLoading =
    isFeedingLoading || isSleepLoading || isPumpingLoading || isTummyTimeLoading || areLocksLoading;
  const newYearGreeting = useNewYearGreeting({
    canShow: isHomeFree && !areTimersLoading,
    isPreempted: hasCelebration,
  });
  const { isSnowing, endSnowfall } = useDailySnowfall(
    isHomeFree && !hasCelebration && !newYearGreeting.isPending
  );

  return (
    <SafeAreaView className="flex-1 bg-surface dark:bg-surface-dark" edges={["top"]} testID="home-screen">
      <BabyHeader
        onSettingsPress={handleSettingsPress}
        tipsExpanded={tipsExpanded}
        hasTips={!!selectedBaby}
        tipsViewed={tipsViewed}
        onTipToggle={selectedBaby ? handleToggleTips : undefined}
      />

      {isSnowing && (
        <View style={{ height: 0, zIndex: -1 }}>
          <View style={{ position: "absolute", top: 0, left: 0, right: 0, height: windowHeight }}>
            <Snowfall onEnd={endSnowfall} />
          </View>
        </View>
      )}

      <ScrollView
        className="flex-1"
        // iOS has no space above the first card, so borrow it from the header's own
        // padding. Without it the scroll view would cut off snow resting on the card.
        style={isAndroid ? undefined : { marginTop: -SNOW_CAP_RISE }}
        contentContainerStyle={{
          paddingHorizontal: isAndroid ? 12 : 16,
          paddingTop: isAndroid ? 8 : SNOW_CAP_RISE,
          paddingBottom: isAndroid ? 16 : 24,
        }}
        showsVerticalScrollIndicator={false}
        refreshControl={
          isAndroid ? undefined : (
            <RefreshControl
              key={refreshKey}
              refreshing={refreshing}
              onRefresh={handleRefresh}
              tintColor={getActionColor("primary", colorScheme === "dark")}
              colors={[getActionColor("primary", colorScheme === "dark")]}
            />
          )
        }
      >
        {isSwitchingBaby ? (
          <View style={{ paddingTop: 96 }}>
            <LoadingState testID="baby-switch-loading" />
          </View>
        ) : (
          <>
            {tipsExpanded && selectedBaby && (
              <TipCarousel
                babyId={selectedBaby.id}
                birthDate={selectedBaby.birthDate ? new Date(selectedBaby.birthDate) : undefined}
                onDismiss={handleToggleTips}
              />
            )}

            {(selectedBaby || isBabyLoading) && (
              <SleepPredictionCard
                babyName={selectedBaby?.name}
              />
            )}

            <View style={{ height: 24 }} />

            <View style={{ gap: 12 }}>
              {gridRows.map((row, rowIndex) => (
                <View key={rowIndex} style={{ flexDirection: "row", gap: 12 }}>
                  {row.length === 1 && <View style={{ flex: 0.5 }} />}
                  {row.map((activity) => {
                    const props = cardPropsMap[activity];
                    return (
                      <DashboardCard
                        key={activity}
                        activity={activity}
                        testID={`${activity}-card`}
                        {...props}
                      />
                    );
                  })}
                  {row.length === 1 && <View style={{ flex: 0.5 }} />}
                </View>
              ))}
            </View>

            <View style={{ height: 24 }} />

            <View style={{ gap: 6 }}>
              {compactCards.map((activity) => {
                const props = cardPropsMap[activity];
                return (
                  <CompactActivityRow
                    key={activity}
                    activity={activity}
                    testID={`${activity}-card`}
                    {...props}
                  />
                );
              })}
            </View>
          </>
        )}
      </ScrollView>

      <NewYearModal
        visible={newYearGreeting.isVisible}
        year={newYearGreeting.year}
        onClose={newYearGreeting.dismiss}
      />

      {selectedBaby && (
        <BirthdayCelebrationModal
          visible={showCelebration}
          baby={selectedBaby}
          milestoneAge={milestoneAge}
          onClose={dismissCelebration}
        />
      )}

      {pendingCelebration?.tier === "major" && (
        <MilestoneCelebrationModal
          visible
          achievementId={pendingCelebration.id}
          emoji={pendingCelebration.emoji}
          babyAgeMonths={pendingCelebration.babyAgeMonths}
          onClose={dismissAchievement}
        />
      )}

      {pendingCelebration?.tier === "minor" && (
        <MilestoneToast
          visible
          achievementId={pendingCelebration.id}
          emoji={pendingCelebration.emoji}
          onDismiss={dismissAchievement}
        />
      )}
    </SafeAreaView>
  );
}
