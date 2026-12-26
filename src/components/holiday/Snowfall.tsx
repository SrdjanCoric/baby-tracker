import { memo, useEffect } from "react";
import { StyleSheet, useColorScheme, useWindowDimensions, View } from "react-native";
import Animated, {
  Easing,
  cancelAnimation,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import Svg, { G, Path } from "react-native-svg";

const DURATION_SECONDS = 14.2;

interface Flake {
  /** Centre: points from the left edge, from the right edge, or a share of the width. */
  x: { left: number } | { right: number } | { share: number };
  size: number;
  startSeconds: number;
  fallSeconds: number;
  sway: number;
  spin: number;
}

// The first nine fall in the open lanes: the side margins and the gap between the
// two card columns. The rest pass behind the cards and show only between them.
const FLAKES: Flake[] = [
  { x: { left: 8 }, size: 12, startSeconds: 0, fallSeconds: 9, sway: 1, spin: 60 },
  { x: { share: 0.5 }, size: 11, startSeconds: 1.3, fallSeconds: 9.4, sway: 0.5, spin: -50 },
  { x: { right: 8 }, size: 12, startSeconds: 0.7, fallSeconds: 9.2, sway: 1, spin: 70 },
  { x: { left: 8 }, size: 8, startSeconds: 2.6, fallSeconds: 8.4, sway: 3, spin: 0 },
  { x: { right: 8 }, size: 8, startSeconds: 2.9, fallSeconds: 8.8, sway: 3, spin: 0 },
  { x: { share: 0.5 }, size: 8, startSeconds: 3.9, fallSeconds: 8.8, sway: 1, spin: 0 },
  { x: { right: 8 }, size: 12, startSeconds: 5.1, fallSeconds: 9, sway: 1, spin: -60 },
  { x: { left: 8 }, size: 11, startSeconds: 4.6, fallSeconds: 9.2, sway: 2, spin: 50 },
  { x: { share: 0.5 }, size: 11, startSeconds: 5.2, fallSeconds: 9, sway: 0.5, spin: 60 },
  { x: { share: 0.154 }, size: 14, startSeconds: 0.3, fallSeconds: 9.2, sway: 7, spin: 70 },
  { x: { share: 0.8 }, size: 13, startSeconds: 1.7, fallSeconds: 9.4, sway: 7, spin: -60 },
  { x: { share: 0.318 }, size: 12, startSeconds: 2.4, fallSeconds: 9, sway: 7, spin: 60 },
  { x: { share: 0.652 }, size: 14, startSeconds: 3.7, fallSeconds: 9.2, sway: 7, spin: -70 },
  { x: { share: 0.229 }, size: 13, startSeconds: 4.8, fallSeconds: 9.2, sway: 7, spin: 60 },
];

const ARM_ROTATIONS = [0, 60, 120, 180, 240, 300];

function FlakeArt({ size, color }: { size: number; color: string }) {
  if (size < 9) {
    return (
      <Svg width={size} height={size} viewBox="0 0 24 24">
        <Path
          d="M12 2v20M3.4 7l17.2 10M20.6 7 3.4 17"
          fill="none"
          stroke={color}
          strokeWidth={2.7}
          strokeLinecap="round"
        />
      </Svg>
    );
  }
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      {ARM_ROTATIONS.map((rotation) => (
        <G key={rotation} rotation={rotation} origin="12, 12">
          <Path
            d="M12 12V1.2M9.3 2.6 12 5.3l2.7-2.7"
            fill="none"
            stroke={color}
            strokeWidth={1.75}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </G>
      ))}
    </Svg>
  );
}

function FallingFlake({
  flake,
  index,
  elapsed,
  width,
  height,
  color,
  maxOpacity,
}: {
  flake: Flake;
  index: number;
  elapsed: SharedValue<number>;
  width: number;
  height: number;
  color: string;
  maxOpacity: number;
}) {
  const { size, startSeconds, fallSeconds, sway, spin } = flake;
  const centre =
    "left" in flake.x
      ? flake.x.left
      : "right" in flake.x
        ? width - flake.x.right
        : width * flake.x.share;

  const style = useAnimatedStyle(() => {
    const progress = (elapsed.value - startSeconds) / fallSeconds;
    if (progress <= 0 || progress >= 1) return { opacity: 0 };
    return {
      opacity: maxOpacity * Math.min(1, progress / 0.08, (1 - progress) / 0.15),
      transform: [
        { translateX: centre - size / 2 + sway * Math.sin(progress * 9 + index) },
        { translateY: -size + progress * height },
        { rotate: `${spin * progress}deg` },
      ],
    };
  });

  return (
    <Animated.View style={[styles.flake, style]}>
      <FlakeArt size={size} color={color} />
    </Animated.View>
  );
}

/** One snowfall of about 14 seconds. Render it behind the content; it reports when it ends. */
export const Snowfall = memo(function Snowfall({ onEnd }: { onEnd: () => void }) {
  const { width, height } = useWindowDimensions();
  const isDark = useColorScheme() === "dark";
  const elapsed = useSharedValue(0);

  useEffect(() => {
    elapsed.value = withTiming(
      DURATION_SECONDS,
      { duration: DURATION_SECONDS * 1000, easing: Easing.linear },
      (finished) => {
        if (finished) runOnJS(onEnd)();
      }
    );
    return () => cancelAnimation(elapsed);
  }, [elapsed, onEnd]);

  return (
    <View
      testID="snowfall"
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.layer}
    >
      {FLAKES.map((flake, index) => (
        <FallingFlake
          key={index}
          flake={flake}
          index={index}
          elapsed={elapsed}
          width={width}
          height={height}
          color={isDark ? "#DCE8F2" : "#7595AF"}
          maxOpacity={isDark ? 0.75 : 0.85}
        />
      ))}
    </View>
  );
});

const styles = StyleSheet.create({
  layer: { ...StyleSheet.absoluteFill, overflow: "hidden" },
  flake: { position: "absolute", left: 0, top: 0, opacity: 0 },
});
