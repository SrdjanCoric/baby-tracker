import React from "react";
import { fireEvent, render, waitFor } from "@testing-library/react-native";

import LoginCallbackScreen from "./login-callback";
import { NewOwnerOnboardingStorageService } from "@/services/new-owner-onboarding-storage";

const mockDismissAll = jest.fn();
const mockReplace = jest.fn();
const mockBack = jest.fn();
const mockCanGoBack = jest.fn();
const mockExchangeCode = jest.fn();
const mockGetSession = jest.fn();
let mockUrl: string | null = null;
let mockParams: { code?: string; error?: string } = {};
let mockIsAuthenticated = true;

jest.mock("expo-router", () => ({
  useLocalSearchParams: () => mockParams,
  useRouter: () => ({
    dismissAll: mockDismissAll,
    replace: mockReplace,
    back: mockBack,
    canGoBack: mockCanGoBack,
  }),
}));

jest.mock("expo-linking", () => ({
  useURL: () => mockUrl,
  getInitialURL: jest.fn().mockResolvedValue(null),
}));

jest.mock("@/contexts", () => ({
  useAuth: () => ({
    isAuthenticated: mockIsAuthenticated,
    isLoading: false,
  }),
}));

jest.mock("@/services/new-owner-onboarding-storage", () => ({
  NewOwnerOnboardingStorageService: {
    getState: jest.fn(),
  },
}));

jest.mock("@/services/supabase", () => ({
  supabase: {
    auth: {
      exchangeCodeForSession: (code: string) => mockExchangeCode(code),
      getSession: () => mockGetSession(),
      setSession: jest.fn(),
      verifyOtp: jest.fn(),
    },
  },
}));

jest.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock("nativewind", () => ({
  useColorScheme: () => ({ colorScheme: "light" }),
}));

describe("LoginCallbackScreen", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUrl = null;
    mockParams = {};
    mockIsAuthenticated = true;
    mockGetSession.mockResolvedValue({ data: { session: null } });
    jest.mocked(NewOwnerOnboardingStorageService.getState).mockResolvedValue({
      version: 2,
      screen: "completed",
      language: "en",
      entryPath: "legacy",
      babyId: null,
      firstActivity: { status: "legacy-completed" },
    });
  });

  it("returns a completed caregiver to the existing anchored tabs", async () => {
    render(<LoginCallbackScreen />);

    await waitFor(() => expect(mockDismissAll).toHaveBeenCalledTimes(1));
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it.each([
    [true, () => expect(mockBack).toHaveBeenCalledTimes(1)],
    [false, () => expect(mockReplace).toHaveBeenCalledWith("/(tabs)")],
  ])("offers a way out when the link fails (can go back: %s)", async (canGoBack, expectLeft) => {
    mockIsAuthenticated = false;
    mockParams = { code: "used" };
    mockExchangeCode.mockResolvedValue({ error: new Error("failed") });
    mockCanGoBack.mockReturnValue(canGoBack);

    const view = render(<LoginCallbackScreen />);
    const back = await view.findByTestId("login-callback-back");
    expect(view.getByText("auth.oauthError")).toBeTruthy();
    expect(mockExchangeCode).toHaveBeenCalledWith("used");
    fireEvent.press(back);

    expectLeft();
  });

  it("offers a way out when the link has expired", async () => {
    mockIsAuthenticated = false;
    mockParams = { error: "access_denied" };

    const view = render(<LoginCallbackScreen />);

    expect(await view.findByTestId("login-callback-back")).toBeTruthy();
    expect(mockExchangeCode).not.toHaveBeenCalled();
  });

  it("shows no error when the other link handler already signed in", async () => {
    mockIsAuthenticated = false;
    mockUrl = "sofibaby://login-callback/?code=shared";
    mockExchangeCode.mockResolvedValue({ error: new Error("already used") });
    mockGetSession.mockResolvedValue({ data: { session: { access_token: "a" } } });

    const view = render(<LoginCallbackScreen />);

    await waitFor(() => expect(mockGetSession).toHaveBeenCalled());
    expect(view.queryByTestId("login-callback-back")).toBeNull();
  });
});
