jest.mock("../global.css", () => ({}));
jest.mock("@/contexts", () => ({ useWidget: () => ({ getWidgetDataJson: jest.fn() }) }));
jest.mock("@/contexts/achievement-context", () => ({}));
jest.mock("react-i18next", () => ({
  ...jest.requireActual("react-i18next"),
  useTranslation: () => ({ t: (key: string) => key }),
}));

const mockExchange = jest.fn();
const mockGetSession = jest.fn();
jest.mock("@/services/supabase", () => ({
  supabase: {
    auth: {
      exchangeCodeForSession: (code: string) => mockExchange(code),
      getSession: () => mockGetSession(),
    },
  },
}));

let mockOpenUrl: ((event: { url: string }) => Promise<void>) | undefined;
jest.mock("expo-linking", () => ({
  addEventListener: (_event: string, listener: typeof mockOpenUrl) => {
    mockOpenUrl = listener;
    return { remove: jest.fn() };
  },
  getInitialURL: jest.fn().mockResolvedValue(null),
  createURL: jest.fn((path: string) => path),
}));

import React from "react";
import { act, render } from "@testing-library/react-native";
import { Alert, Platform } from "react-native";
import { DeepLinkHandler } from "./_layout";

const originalOS = Platform.OS;

describe("DeepLinkHandler sign-in links in a running app", () => {
  let alert: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    Platform.OS = "ios";
    alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    mockGetSession.mockResolvedValue({ data: { session: null } });
    render(<DeepLinkHandler>{null}</DeepLinkHandler>);
  });

  afterEach(() => {
    Platform.OS = originalOS;
    jest.restoreAllMocks();
  });

  const open = (url: string) => act(async () => mockOpenUrl?.({ url }));

  it("signs in without a message when the link works", async () => {
    mockExchange.mockResolvedValue({ error: null });
    await open("sofibaby://login-callback/?code=good");
    expect(mockExchange).toHaveBeenCalledWith("good");
    expect(alert).not.toHaveBeenCalled();
  });

  it("tells the person when the link was already used", async () => {
    mockExchange.mockResolvedValue({ error: new Error("used") });
    await open("sofibaby://login-callback/?code=bad");
    expect(alert).toHaveBeenCalledWith("common.error", "auth.oauthError");
  });

  it("tells the person when the link has expired", async () => {
    await open("sofibaby://login-callback/?error=access_denied&error_code=otp_expired");
    expect(mockExchange).not.toHaveBeenCalled();
    expect(alert).toHaveBeenCalledTimes(1);
  });

  it("shows nothing when the person is already signed in", async () => {
    mockExchange.mockResolvedValue({ error: new Error("used") });
    mockGetSession.mockResolvedValue({ data: { session: { access_token: "a" } } });
    await open("sofibaby://login-callback/?code=again");
    expect(alert).not.toHaveBeenCalled();
  });

  it("leaves failure messages to the callback screen on Android", async () => {
    Platform.OS = "android";
    await open("sofibaby://login-callback/?error=access_denied");
    expect(alert).not.toHaveBeenCalled();
  });
});
