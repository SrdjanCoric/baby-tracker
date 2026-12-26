import { memo, useEffect } from "react";
import { StyleSheet, Text, View } from "react-native";
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated";
import Svg, {
  Circle,
  Defs,
  G,
  LinearGradient,
  Path,
  RadialGradient,
  Rect,
  Stop,
} from "react-native-svg";

export const NEW_YEAR_SKY_WIDTH = 320;
export const NEW_YEAR_SKY_HEIGHT = 224;

const VIEW_BOX = `0 0 ${NEW_YEAR_SKY_WIDTH} ${NEW_YEAR_SKY_HEIGHT}`;

const LIGHT = {
  sky: ["#2A2650", "#584680", "#C08088"],
  backHill: "#463A69",
  frontHill: "#2C2548",
  trees: "#3D6E62",
};
const DARK = {
  sky: ["#17152E", "#372D55", "#7A5468"],
  backHill: "#2E2749",
  frontHill: "#1C1831",
  trees: "#2F5A50",
};

const STARS = [
  [22, 20, 1.1],
  [132, 16, 1],
  [188, 72, 1.1],
  [14, 96, 1],
  [306, 84, 1],
  [112, 74, 0.9],
  [232, 14, 0.9],
  [38, 140, 0.9],
  [290, 140, 1.1],
  [262, 98, 0.8],
  [152, 86, 0.9],
];

const FIREWORKS = [
  { x: 70, y: 53, radius: 38, rays: 12, long: "#FFD166", short: "#F9B4C4", delayMs: 500 },
  { x: 226, y: 57, radius: 30, rays: 10, long: "#8FE0DA", short: "#FFF0CF", delayMs: 1050 },
  { x: 150, y: 36, radius: 21, rays: 8, long: "#F9B4C4", short: "#D9C0F5", delayMs: 1600 },
];

type FireworkSpec = (typeof FIREWORKS)[number];

function ray(inner: number, outer: number, halfWidth: number): string {
  return `M0 ${-inner}L${halfWidth} ${-outer}A${halfWidth} ${halfWidth} 0 0 0 ${-halfWidth} ${-outer}Z`;
}

function Firework({ spec }: { spec: FireworkSpec }) {
  const { x, y, radius, rays, long, short, delayMs } = spec;
  const reduceMotion = useReducedMotion();
  const progress = useSharedValue(reduceMotion ? 1 : 0);

  useEffect(() => {
    if (reduceMotion) return;
    progress.value = withDelay(
      delayMs,
      withTiming(1, { duration: 1000, easing: Easing.bezier(0.15, 0.75, 0.3, 1) })
    );
    return () => cancelAnimation(progress);
  }, [progress, reduceMotion, delayMs]);

  const style = useAnimatedStyle(() => ({
    opacity: Math.min(1, progress.value / 0.35),
    transform: [{ scale: 0.15 + 0.85 * progress.value }],
  }));

  const glow = radius * 1.35;
  const step = 360 / rays;
  const halfWidth = radius * 0.045 + 0.6;
  const glowId = `new-year-glow-${x}`;

  return (
    <Animated.View
      style={[
        { position: "absolute", left: x - glow, top: y - glow, width: glow * 2, height: glow * 2 },
        style,
      ]}
    >
      <Svg width={glow * 2} height={glow * 2} viewBox={`${-glow} ${-glow} ${glow * 2} ${glow * 2}`}>
        <Defs>
          <RadialGradient id={glowId}>
            <Stop offset="0" stopColor="#F7A8C8" stopOpacity={0.34} />
            <Stop offset="1" stopColor="#F7A8C8" stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Circle r={glow} fill={`url(#${glowId})`} />
        {Array.from({ length: rays }, (_, index) => (
          <G key={index}>
            <G rotation={index * step}>
              <Path fill={long} d={ray(radius * 0.3, radius - halfWidth, halfWidth)} />
            </G>
            <G rotation={(index + 0.5) * step}>
              <Path fill={short} d={ray(radius * 0.24, radius * 0.6, halfWidth * 0.85)} />
              <Circle cy={-radius * 0.84} r={halfWidth * 0.8} fill={short} />
            </G>
          </G>
        ))}
      </Svg>
    </Animated.View>
  );
}

/** Fireworks over a small house, with the year in large numbers. Plays once, then stays still. */
export const NewYearSky = memo(function NewYearSky({
  year,
  isDark,
}: {
  year: number;
  isDark: boolean;
}) {
  const colors = isDark ? DARK : LIGHT;
  const reduceMotion = useReducedMotion();
  const rise = useSharedValue(reduceMotion ? 1 : 0);

  useEffect(() => {
    if (reduceMotion) return;
    rise.value = withDelay(
      250,
      withTiming(1, { duration: 600, easing: Easing.bezier(0.2, 0.7, 0.3, 1) })
    );
    return () => cancelAnimation(rise);
  }, [rise, reduceMotion]);

  const yearStyle = useAnimatedStyle(() => ({
    opacity: rise.value,
    transform: [{ translateY: 14 * (1 - rise.value) }],
  }));

  return (
    <View style={styles.sky}>
      <Svg style={StyleSheet.absoluteFill} viewBox={VIEW_BOX}>
        <Defs>
          <LinearGradient id="new-year-sky" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={colors.sky[0]} />
            <Stop offset="0.6" stopColor={colors.sky[1]} />
            <Stop offset="1" stopColor={colors.sky[2]} />
          </LinearGradient>
        </Defs>
        <Rect width={NEW_YEAR_SKY_WIDTH} height={NEW_YEAR_SKY_HEIGHT} fill="url(#new-year-sky)" />
        {STARS.map(([cx, cy, r]) => (
          <Circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={r} fill="#FFF3DC" opacity={0.7} />
        ))}
        <Path
          d="M0 196C50 172 96 176 146 190S250 176 320 184V224H0Z"
          fill={colors.backHill}
        />
      </Svg>

      {FIREWORKS.map((spec) => (
        <Firework key={spec.x} spec={spec} />
      ))}

      <Animated.View style={[styles.year, yearStyle]}>
        <Text allowFontScaling={false} style={styles.yearText}>
          {year}
        </Text>
      </Animated.View>

      <Svg style={StyleSheet.absoluteFill} viewBox={VIEW_BOX}>
        <Defs>
          <RadialGradient id="new-year-window">
            <Stop offset="0" stopColor="#FFD166" stopOpacity={0.5} />
            <Stop offset="1" stopColor="#FFD166" stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Path d="M0 208C60 192 120 204 176 205S270 201 320 203V224H0Z" fill={colors.frontHill} />
        <Circle cx={270} cy={194} r={30} fill="url(#new-year-window)" />
        <G x={8} y={4}>
          <Rect x={271} y={170} width={5} height={12} rx={1} fill="#8E4F55" />
          <Path d="M247 184h31v16h-31z" fill="#F0DACB" />
          <Path
            d="M262.5 171L282 185.5a1.2 1.2 0 0 1 -0.7 2.1H243.7a1.2 1.2 0 0 1 -0.7 -2.1Z"
            fill="#C0686A"
          />
          <Rect x={251} y={190} width={6} height={6} rx={1} fill="#F2A93B" />
          <Rect x={268} y={190} width={6} height={6} rx={1} fill="#F2A93B" />
          <Path d="M259.5 200v-7a3 3 0 0 1 6 0v7Z" fill="#7B4A5C" />
        </G>
        <Path
          d="M304 180l7 13h-3l5 10h-18l5 -10h-3ZM34 180l7 13h-3l5.5 11h-19l5.5 -11h-3ZM52 188l5 9h-2l4 8h-14l4 -8h-2Z"
          fill={colors.trees}
        />
        <Path
          d="M0 206C20 201 44 200 70 201.5 40 210 20 224 0 224ZM210 207C240 202 290 201.5 320 204V224H200Z"
          fill={colors.frontHill}
        />
      </Svg>
    </View>
  );
});

const styles = StyleSheet.create({
  sky: { width: NEW_YEAR_SKY_WIDTH, height: NEW_YEAR_SKY_HEIGHT, overflow: "hidden" },
  year: { position: "absolute", left: 0, right: 0, top: 80, height: 104, justifyContent: "center" },
  yearText: {
    color: "#FFF6E3",
    fontSize: 86,
    lineHeight: 104,
    fontWeight: "900",
    letterSpacing: 1,
    textAlign: "center",
    includeFontPadding: false,
  },
});
