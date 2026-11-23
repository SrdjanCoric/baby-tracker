/**
 * SINGLE SOURCE OF TRUTH FOR ALL COLORS
 *
 * DO NOT define colors anywhere else.
 * All components, activities, and configs import from here.
 */

export const SURFACE = {
  light: {
    background: "#F5EDE8",
    secondary: "#EFE7E2",
    card: "#FFFFFF",
    cardElevated: "#FFFFFF",
    muted: "#FEF7F4",
    input: "#FFFFFF",
  },
  dark: {
    background: "#121110",
    secondary: "#1A1918",
    card: "#2A2725",
    cardElevated: "#322E2B",
    muted: "#161514",
    input: "#2A2725",
  },
} as const;

export const TEXT = {
  light: {
    primary: "#2D2A26",
    secondary: "#5C5752",
    tertiary: "#7A756E",
    muted: "#9A958E",
    inverse: "#FFFFFF",
  },
  dark: {
    primary: "#F5F2F0",
    secondary: "#B8B3B0",
    tertiary: "#9E9A97",
    muted: "#9A9598",
    inverse: "#1C1A1D",
  },
} as const;

export const ACTION = {
  light: {
    primary: "#4A7F4D",
    primaryHover: "#3E6E41",
    primaryPressed: "#335D36",
  },
  dark: {
    primary: "#6DB070",
    primaryHover: "#5DA060",
    primaryPressed: "#4D9050",
  },
} as const;

export const BORDER = {
  light: {
    default: "#E5E2DE",
    subtle: "#EDEAE6",
    strong: "#D5D1CC",
  },
  dark: {
    default: "#3A363D",
    subtle: "#2F2C32",
    strong: "#4A464F",
  },
} as const;

export const ACTIVITY = {
  feeding: {
    accent: "#8CB369",
    accentDark: "#A5C88A",
    textAccent: "#4E7A2E",
    textAccentDark: "#A5C88A",
    button: "#6A9A4D",
    buttonDark: "#5A8A4D",
    muted: "#EEF4E9",
    mutedDark: "#253025",
    cardTintDark: "#36372F",
    rowTintDark: "#2F2D29",
    cardTintLight: "#EDF3E7",
    rowTintLight: "#EFF4EA",
    // Unselected chips and toggles on the Feeding modal and Feeding Settings.
    chip: "#F5F2F0",
    chipDark: "#363330",
  },
  sleep: {
    accent: "#9E8DA9",
    accentDark: "#B5A7BD",
    textAccent: "#6B5C78",
    textAccentDark: "#B5A7BD",
    button: "#7A6B85",
    buttonDark: "#6A5B75",
    muted: "#F2EFF4",
    mutedDark: "#2E2840",
    cardTintDark: "#383434",
    rowTintDark: "#302C2B",
    cardTintLight: "#EFEDF1",
    rowTintLight: "#F1EFF3",
  },
  diaper: {
    accent: "#E0A099",
    accentDark: "#EAB8B2",
    textAccent: "#A1524A",
    textAccentDark: "#EAB8B2",
    button: "#B8706A",
    buttonDark: "#7A4A44",
    muted: "#FBF0EE",
    mutedDark: "#302525",
    cardTintDark: "#3D3633",
    rowTintDark: "#322D2B",
    cardTintLight: "#FAF0EF",
    rowTintLight: "#FBF2F1",
  },
  pumping: {
    accent: "#6B99B0",
    accentDark: "#8AB4C8",
    textAccent: "#3D6880",
    textAccentDark: "#8AB4C8",
    button: "#5A8099",
    buttonDark: "#4A7089",
    muted: "#EBF1F6",
    mutedDark: "#252830",
    cardTintDark: "#343535",
    rowTintDark: "#2E2D2C",
    cardTintLight: "#E7EFF2",
    rowTintLight: "#EAF1F4",
    // The Pumping modal, edit screen and Pumping Settings share these blues in light and dark.
    screenBlue: "#7B9BC9",
    screenBlueMuted: "#E8EDF5",
    screenBlueDark: "#5A7AA8",
  },
  growth: {
    accent: "#6AAB9C",
    accentDark: "#88BEB0",
    textAccent: "#306B5C",
    textAccentDark: "#88BEB0",
    button: "#4A8A7A",
    buttonDark: "#3A7A6A",
    muted: "#EBF4F2",
    mutedDark: "#253028",
    cardTintDark: "#333633",
    rowTintDark: "#2E2D2B",
    cardTintLight: "#E7F2EF",
    rowTintLight: "#EAF3F1",
  },
  tummyTime: {
    accent: "#C9A55C",
    accentDark: "#DABB78",
    textAccent: "#8A7A30",
    textAccentDark: "#DABB78",
    button: "#A88A3E",
    buttonDark: "#8A7232",
    muted: "#F9F4E8",
    mutedDark: "#302C22",
    cardTintDark: "#3C362D",
    rowTintDark: "#312D28",
    cardTintLight: "#F6F1E5",
    rowTintLight: "#F7F2E8",
  },
  milestones: {
    accent: "#C9A55C",
    accentDark: "#DABB78",
    button: "#A88A3E",
    buttonDark: "#8A7232",
    muted: "#F9F4E8",
    mutedDark: "#302C22",
    cardTintDark: "#3C362D",
    rowTintDark: "#312D28",
    cardTintLight: "#F6F1E5",
    rowTintLight: "#F7F2E8",
  },
  health: {
    accent: "#D4836B",
    accentDark: "#E09B85",
    textAccent: "#9E5840",
    textAccentDark: "#E09B85",
    button: "#B96B55",
    buttonDark: "#A05E4A",
    muted: "#FBF0EC",
    mutedDark: "#302520",
    cardTintDark: "#3C332F",
    rowTintDark: "#312C29",
    cardTintLight: "#F8EBE7",
    rowTintLight: "#F9EEEA",
  },
} as const;

export const SEMANTIC = {
  success: { light: "#22c55e", dark: "#4ade80" },
  error: { light: "#ef4444", dark: "#f87171" },
  warning: { light: "#f59e0b", dark: "#fbbf24" },
  neutral: { light: "#6b7280", dark: "#9ca3af" },
} as const;

export type ActivityColorKey = keyof typeof ACTIVITY;
export type ThemeMode = "light" | "dark";

export function getButtonTextColor(backgroundColor: string): string {
  const hex = backgroundColor.replace("#", "");
  const r = parseInt(hex.substring(0, 2), 16);
  const g = parseInt(hex.substring(2, 4), 16);
  const b = parseInt(hex.substring(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.5 ? TEXT.dark.inverse : "#FFFFFF";
}

export function getActivityButtonColor(
  activity: ActivityColorKey,
  isDark: boolean
): string {
  const config = ACTIVITY[activity];
  return isDark ? config.buttonDark : config.accent;
}
