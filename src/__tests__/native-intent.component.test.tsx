import { Platform } from "react-native";

import { redirectSystemPath } from "../../app/+native-intent";

const LINK = "sofibaby://login-callback/?code=abc";
const originalOS = Platform.OS;

describe("redirectSystemPath", () => {
  afterEach(() => {
    Platform.OS = originalOS;
  });

  it("stays on the current iOS screen when a sign-in link opens a running app", () => {
    Platform.OS = "ios";
    expect(redirectSystemPath({ path: LINK, initial: false })).toBe("");
  });

  it("opens the callback screen when a sign-in link starts the app", () => {
    Platform.OS = "ios";
    expect(redirectSystemPath({ path: LINK, initial: true })).toBe(LINK);
  });

  it("keeps the callback screen on Android", () => {
    Platform.OS = "android";
    expect(redirectSystemPath({ path: LINK, initial: false })).toBe(LINK);
  });

  it("leaves other links alone", () => {
    Platform.OS = "ios";
    expect(redirectSystemPath({ path: "sofibaby://feeding", initial: false })).toBe("sofibaby://feeding");
  });
});
