import { Platform } from "react-native";

/**
 * Decide which screen a link opens.
 *
 * On iOS the sign-in screen is a native sheet. Opening the callback screen on
 * top of it stacks a second sheet, and the navigation rebuild that follows a
 * successful sign-in leaves the first one frozen on screen. While the app is
 * running, DeepLinkHandler finishes the sign-in, so no screen is needed. An
 * empty path means "stay where you are".
 */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string {
  if (Platform.OS === "ios" && !initial && path.includes("login-callback")) return "";
  return path;
}
