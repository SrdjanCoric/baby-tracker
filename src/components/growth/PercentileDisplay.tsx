import React from "react";
import { View, Text } from "react-native";
import {
  classifyPercentile,
  getPercentileClassificationLabel,
  type PercentileClassification,
} from "@/types/growth-chart";
import { formatPercentile } from "@/utils/growth-helpers";

interface PercentileDisplayProps {
  /** null when there is no percentile for this age */
  percentile: number | null;
  measurementType: "weight" | "height" | "head";
  value: number;
  unit: string;
  compact?: boolean;
  label?: string;
  /** Shown in place of the percentile when it is null */
  noPercentileText?: string;
}

const CLASSIFICATION_COLORS: Record<
  PercentileClassification,
  { bg: string; text: string; bgDark: string; textDark: string }
> = {
  very_low: {
    bg: "bg-red-100",
    text: "text-red-700",
    bgDark: "bg-red-900/30",
    textDark: "text-red-400",
  },
  low: {
    bg: "bg-orange-100",
    text: "text-orange-700",
    bgDark: "bg-orange-900/30",
    textDark: "text-orange-400",
  },
  normal: {
    bg: "bg-green-100",
    text: "text-green-700",
    bgDark: "bg-green-900/30",
    textDark: "text-green-400",
  },
  high: {
    bg: "bg-orange-100",
    text: "text-orange-700",
    bgDark: "bg-orange-900/30",
    textDark: "text-orange-400",
  },
  very_high: {
    bg: "bg-red-100",
    text: "text-red-700",
    bgDark: "bg-red-900/30",
    textDark: "text-red-400",
  },
};

export function PercentileDisplay({
  percentile,
  measurementType,
  value,
  unit,
  compact = false,
  label: customLabel,
  noPercentileText,
}: PercentileDisplayProps) {
  if (value == null || !Number.isFinite(value)) {
    return null;
  }

  const measurementLabel = customLabel ?? (
    measurementType === "weight"
      ? "Weight"
      : measurementType === "height"
        ? "Height"
        : "Head"
  );

  const valueRow = (
    <>
      <Text className="text-sm text-content-secondary dark:text-content-dark-secondary mb-1">
        {measurementLabel}
      </Text>

      <View className="flex-row items-baseline mb-2">
        <Text className="text-3xl font-bold text-content-primary dark:text-content-dark-primary">
          {value.toFixed(3)}
        </Text>
        <Text className="text-lg text-content-secondary dark:text-content-dark-secondary ml-1">
          {unit}
        </Text>
      </View>
    </>
  );

  if (percentile === null) {
    if (compact) return null;
    return (
      <View className="bg-surface-card dark:bg-surface-dark-card rounded-2xl p-4">
        {valueRow}
        {noPercentileText && (
          <Text className="text-sm text-content-secondary dark:text-content-dark-secondary">
            {noPercentileText}
          </Text>
        )}
      </View>
    );
  }

  const classification = classifyPercentile(percentile);
  const colors = CLASSIFICATION_COLORS[classification];
  const classificationLabel = getPercentileClassificationLabel(classification);

  if (compact) {
    return (
      <View
        className={`flex-row items-center px-3 py-1.5 rounded-full ${colors.bg} dark:${colors.bgDark}`}
      >
        <Text
          className={`text-sm font-semibold ${colors.text} dark:${colors.textDark}`}
        >
          {formatPercentile(percentile)}
        </Text>
      </View>
    );
  }

  return (
    <View className="bg-surface-card dark:bg-surface-dark-card rounded-2xl p-4">
      {valueRow}

      <View className="flex-row items-center justify-between">
        <View
          className={`px-3 py-1.5 rounded-full ${colors.bg} dark:${colors.bgDark}`}
        >
          <Text
            className={`text-sm font-semibold ${colors.text} dark:${colors.textDark}`}
          >
            {formatPercentile(percentile)}
          </Text>
        </View>

        <Text className="text-xs text-content-tertiary dark:text-content-dark-tertiary">
          {classificationLabel}
        </Text>
      </View>

      {/* Visual percentile bar */}
      <View className="mt-3">
        <View className="h-2 bg-border-subtle dark:bg-border-dark-subtle rounded-full overflow-hidden">
          {/* Background zones */}
          <View className="absolute inset-0 flex-row">
            <View className="flex-1 bg-red-200/50" style={{ flex: 3 }} />
            <View className="flex-1 bg-orange-200/50" style={{ flex: 12 }} />
            <View className="flex-1 bg-green-200/50" style={{ flex: 70 }} />
            <View className="flex-1 bg-orange-200/50" style={{ flex: 12 }} />
            <View className="flex-1 bg-red-200/50" style={{ flex: 3 }} />
          </View>

          {/* Marker */}
          <View
            className="absolute top-0 bottom-0 w-1 bg-activity-growth dark:bg-activity-growth-dark rounded-full"
            style={{
              left: `${Math.min(Math.max(percentile, 0), 100)}%`,
              marginLeft: -2,
            }}
          />
        </View>

        {/* Scale labels */}
        <View className="flex-row justify-between mt-1">
          <Text className="text-xs text-content-tertiary dark:text-content-dark-tertiary">
            3rd
          </Text>
          <Text className="text-xs text-content-tertiary dark:text-content-dark-tertiary">
            50th
          </Text>
          <Text className="text-xs text-content-tertiary dark:text-content-dark-tertiary">
            97th
          </Text>
        </View>
      </View>
    </View>
  );
}

export default PercentileDisplay;
