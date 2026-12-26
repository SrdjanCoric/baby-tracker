import { useColorScheme, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { useTimeRefresh } from "@/hooks/useTimeRefresh";
import { isSnowSeason } from "@/utils/holiday-season";

/** How far the snow rises above the card it rests on. */
export const SNOW_CAP_RISE = 7;
const SNOW_CAP_HEIGHT = 24;

/** Snow resting on the top edge of a card. Place it inside the card, after its content. */
export function SnowCap({
  borderTopWidth,
  borderSideWidth,
}: {
  borderTopWidth: number;
  borderSideWidth: number;
}) {
  const now = useTimeRefresh(60000);
  const isDark = useColorScheme() === "dark";
  if (!isSnowSeason(new Date(now))) return null;

  return (
    <View
      testID="snow-cap"
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        position: "absolute",
        // Absolute children start inside the border, so step back over it.
        top: -SNOW_CAP_RISE - borderTopWidth,
        left: -borderSideWidth - 2,
        right: -borderSideWidth - 2,
        height: SNOW_CAP_HEIGHT,
      }}
    >
      <Svg width="100%" height="100%" viewBox="-2 -7 374 24" preserveAspectRatio="none">
        <Path
          d="M-1 13C-1 3 6 -4 20 -4.5 60 -5.5 90 -2.5 140 -3 190 -3.5 230 -5.5 290 -4.5 330 -4 371 -6 371 13 370 17 365 16 364 11 362 6 352 4 344 5 338 6 337 11 331 11 325 11 325 5 317 4 300 3 285 3 270 3.5 262 4 261 8 255 8 249 8 248 3 240 3 200 2 170 2.5 130 3 120 3 119 9 112 9 105 9 105 4 96 4 88 4 86 12 79 12 72 12 72 5 62 4.5 50 4 46 8 40 8 34 8 32 5 24 5.5 14 6 9 8 7 13 6 17 0 17 -1 13Z"
          fill={isDark ? "#DCE6EE" : "#FFFFFF"}
          stroke={isDark ? "#A9BAC7" : "#B9CBD8"}
          strokeWidth={1}
        />
      </Svg>
    </View>
  );
}
