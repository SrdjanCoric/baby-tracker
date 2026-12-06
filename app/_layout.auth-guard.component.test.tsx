jest.mock("../global.css", () => ({}));

const mockSegments = ["(tabs)"];
const mockReplace = jest.fn();
const mockRouter = { replace: mockReplace };
const mockUseAuth = jest.fn();
const mockGetLanguagePreference = jest.fn();
const mockGetState = jest.fn();
const mockGetOnboardingRedirect = jest.fn();
const mockCaptureException = jest.fn();
const mockReadWhenStorageReadable = jest.fn((read: () => Promise<unknown>) => read());

jest.mock("@/contexts", () => ({
  useAuth: () => mockUseAuth(),
}));
jest.mock("@/contexts/achievement-context", () => ({}));
jest.mock("@/services/supabase", () => ({ supabase: { auth: {} } }));
jest.mock("expo-router", () => ({
  Stack: () => null,
  useRouter: () => mockRouter,
  useSegments: () => mockSegments,
}));
jest.mock("@/services/observability", () => ({
  initObservability: jest.fn(),
  wrapRootComponent: (component: unknown) => component,
  captureObservabilityException: (...args: unknown[]) => mockCaptureException(...args),
}));
jest.mock("@/services/e2e-onboarding-fixture", () => ({
  seedLegacyOnboardingFixture: jest.fn(async () => undefined),
}));
jest.mock("@/services/language-storage", () => ({
  LanguageStorageService: {
    getLanguagePreference: () => mockGetLanguagePreference(),
  },
}));
jest.mock("@/services/new-owner-onboarding-storage", () => ({
  NewOwnerOnboardingStorageService: {
    getState: (language: unknown) => mockGetState(language),
  },
}));
jest.mock("@/services/onboarding-guard", () => ({
  getOnboardingRedirect: (...args: unknown[]) => mockGetOnboardingRedirect(...args),
  shouldStartReturningRestoration: () => false,
}));
jest.mock("@/utils/storage-readable", () => ({
  readWhenStorageReadable: (read: () => Promise<unknown>) => mockReadWhenStorageReadable(read),
}));

import { Text } from "react-native";
import { render, waitFor } from "@testing-library/react-native";
import { AuthGuard } from "./_layout";

const lockedError = new Error("Failed to read storage file. Operation not permitted");

function renderGuard() {
  return render(
    <AuthGuard>
      <Text>app content</Text>
    </AuthGuard>
  );
}

describe("AuthGuard startup navigation", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseAuth.mockReturnValue({ isAuthenticated: true, isLoading: false, user: { displayName: "Ana" } });
    mockGetLanguagePreference.mockResolvedValue("de");
    mockGetState.mockResolvedValue({ stage: "complete" });
    mockGetOnboardingRedirect.mockReturnValue("/onboarding");
  });

  it("reads the onboarding state through the locked-storage retry and redirects", async () => {
    const { findByText } = renderGuard();

    await findByText("app content");
    expect(mockReadWhenStorageReadable).toHaveBeenCalledTimes(2);
    expect(mockGetState).toHaveBeenCalledWith("de");
    expect(mockReplace).toHaveBeenCalledWith("/onboarding");
    expect(mockCaptureException).not.toHaveBeenCalled();
  });

  it("shows the app instead of an endless spinner when the language preference cannot be read", async () => {
    mockGetLanguagePreference.mockRejectedValue(lockedError);

    const { findByText } = renderGuard();

    await findByText("app content");
    expect(mockReplace).not.toHaveBeenCalled();
    expect(mockCaptureException).toHaveBeenCalledWith(lockedError, {
      phase: "startup-navigation",
    });
  });

  it("shows the app instead of an endless spinner when the onboarding state cannot be read", async () => {
    mockGetState.mockRejectedValue(lockedError);

    const { findByText } = renderGuard();

    await findByText("app content");
    expect(mockReplace).not.toHaveBeenCalled();
    await waitFor(() => expect(mockCaptureException).toHaveBeenCalledTimes(1));
  });
});
