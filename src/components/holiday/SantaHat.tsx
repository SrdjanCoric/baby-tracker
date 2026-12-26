import { Platform, useWindowDimensions, View } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";
import { useTimeRefresh } from "@/hooks/useTimeRefresh";
import { isHolidaySeason } from "@/utils/holiday-season";

// Above this text size the baby emoji outgrows its circle and the hat no longer fits it.
const MAX_FONT_SCALE = 1.3;
// The emoji face sits a little lower on Android.
const HAT_TOP = Platform.OS === "android" ? -3.9 : -5.2;

/** A small hat for the baby picture in the Home header. Place it inside the circle. */
export function SantaHat() {
  const now = useTimeRefresh(60000);
  const { fontScale } = useWindowDimensions();
  if (!isHolidaySeason(new Date(now)) || fontScale > MAX_FONT_SCALE) return null;

  return (
    <View
      testID="santa-hat"
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        position: "absolute",
        left: 1,
        top: HAT_TOP,
        transform: [{ rotate: "-6deg" }],
      }}
    >
      <Svg width={29} height={24.2} viewBox="0 0 48 40">
        <Path
          d="M41 28C40.5 14 34 4.2 24 3.6 15.5 3 9.5 8 6 15.5L9.5 18.5C12 15 15 13.6 17.5 14.8 14.5 18.5 12.5 23 12 28.5Z"
          fill="#C8372F"
        />
        <Path d="M41 28C40.5 14 34 4.2 24 3.6 31 8 34.5 16 34.8 27Z" fill="#A92A26" />
        <Path
          d="M17.5 14.8C20 12.3 23 11.6 26 12.6"
          fill="none"
          stroke="#97231F"
          strokeWidth={1.5}
          strokeLinecap="round"
        />
        <Path
          d="M11.5 30.5Q26 22.5 41.5 30.5"
          fill="none"
          stroke="#CFC4BE"
          strokeWidth={9.4}
          strokeLinecap="round"
        />
        <Path
          d="M11.5 30.5Q26 22.5 41.5 30.5"
          fill="none"
          stroke="#FFFDFB"
          strokeWidth={7.8}
          strokeLinecap="round"
        />
        <Path
          d="M13 32.6Q26 25.8 40 32.6"
          fill="none"
          stroke="#E9E1DC"
          strokeWidth={1.6}
          strokeLinecap="round"
        />
        <Circle cx={6.5} cy={18} r={5.3} fill="#CFC4BE" />
        <Circle cx={6.5} cy={18} r={4.5} fill="#FFFDFB" />
      </Svg>
    </View>
  );
}
