import { Platform, type TextStyle } from "react-native";

/**
 * Font weight for semibold text set through a style object.
 * Android measures weight 600 narrower than it draws it, which drops the last word
 * of a label, so semibold text is bold there. Tailwind's font-semibold class follows
 * the same rule in tailwind.config.js.
 */
export const SEMIBOLD_FONT_WEIGHT: TextStyle["fontWeight"] =
  Platform.OS === "android" ? "700" : "600";
