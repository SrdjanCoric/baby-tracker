import React from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import BottleScreen from "../../app/feeding/bottle";
import FeedingScreen from "../../app/feeding/index";
import ManualFeedingScreen from "../../app/feeding/manual";
import PumpingScreen from "../../app/pumping/index";
import ManualPumpingScreen from "../../app/pumping/manual";
import EditFeedingScreen from "../../app/edit/feeding";
import EditPumpingScreen from "../../app/edit/pumping";
import { clearKeys, typeKeys } from "./fixtures/type-keys";

const mockAddFeeding = jest.fn();
const mockAddPumping = jest.fn();
const mockStopPumping = jest.fn();
const mockUpdateFeeding = jest.fn();
const mockUpdatePumping = jest.fn();
let mockVolumeUnit: "ml" | "oz" = "ml";
let mockStoredAmount = 120;

const mockStamp = "2026-08-07T08:00:00.000Z";
const mockFeeding = {
  activeTimer: null,
  suggestedSide: "left",
  addFeeding: (input: unknown) => mockAddFeeding(input),
  updateFeeding: (_id: string, input: unknown) => mockUpdateFeeding(input),
};
const mockUseFeeding = () => ({
  ...mockFeeding,
  feedings: [{
    id: "entry-1", babyId: "baby-1", type: "bottle", contentType: "formula", amountMl: mockStoredAmount,
    startedAt: mockStamp, createdAt: mockStamp, updatedAt: mockStamp,
  }],
});
const mockUsePumping = () => ({
  activeTimer: { isRunning: true, isPaused: false, side: "both", startTime: new Date(mockStamp), totalPausedMs: 0 },
  getLastSide: () => null,
  addPumping: (input: unknown) => mockAddPumping(input),
  stopPumping: (volume: number) => mockStopPumping(volume),
  updatePumping: (_id: string, input: unknown) => mockUpdatePumping(input),
  pumpings: [{
    id: "entry-1", babyId: "baby-1", side: "left", volumeMl: mockStoredAmount, durationSeconds: 600,
    startedAt: mockStamp, endedAt: "2026-08-07T08:10:00.000Z", createdAt: mockStamp, updatedAt: mockStamp,
  }],
});

jest.mock("@/contexts/feeding-context", () => ({ useFeeding: () => mockUseFeeding() }));
jest.mock("@/contexts/pumping-context", () => ({ usePumping: () => mockUsePumping() }));
jest.mock("@/contexts", () => ({
  useFeeding: () => mockUseFeeding(),
  useBaby: () => ({ selectedBaby: { id: "baby-1", name: "Sofi" } }),
  useUnits: () => ({ volumeUnit: mockVolumeUnit }),
  useAuth: () => ({ session: null, user: null }),
  useTimeFormat: () => ({ timeFormat: "24h" }),
  useActiveTimers: () => ({ getLockForActivity: () => null }),
}));
jest.mock("@/hooks", () => ({
  useNotificationIntegration: () => ({ scheduleReminderAfterFeeding: jest.fn() }),
  useTimerAlertIntegration: () => ({ checkAndSendAlert: jest.fn(), resetAlert: jest.fn() }),
}));
jest.mock("@react-native-community/datetimepicker", () => ({ __esModule: true, default: () => null }));
jest.mock("react-native-date-picker", () => ({ __esModule: true, default: () => null }));
jest.mock("expo-router", () => ({
  useRouter: () => ({
    canGoBack: () => true, back: jest.fn(), replace: jest.fn(), push: jest.fn(), setParams: jest.fn(),
  }),
  useLocalSearchParams: () => ({ id: "entry-1", type: "bottle", showVolumeInput: "true" }),
}));
jest.mock("expo-router/react-navigation", () => ({
  useNavigation: () => ({ dispatch: jest.fn() }),
  usePreventRemove: jest.fn(),
}));

type Case = {
  name: string;
  Screen: React.ComponentType;
  field: () => ReturnType<typeof screen.getByTestId>;
  before?: () => void;
  save: () => ReturnType<typeof screen.getByTestId>;
  saved: () => unknown[];
};

const byVolumeId = () => screen.getByTestId("volume-input");
const amounts = (mock: jest.Mock, key: string) => () =>
  mock.mock.calls.map(([input]) => (input as Record<string, unknown>)[key]);
const pickFormula = () => fireEvent.press(screen.getByText("feeding.formula"));

const addScreens: Case[] = [
  {
    name: "bottle", Screen: BottleScreen, field: byVolumeId, before: pickFormula,
    save: () => screen.getByTestId("save-bottle-button"), saved: amounts(mockAddFeeding, "amountMl"),
  },
  {
    name: "feeding", Screen: FeedingScreen, field: byVolumeId,
    before: () => {
      fireEvent.press(screen.getByText("feeding.bottleTab"));
      pickFormula();
    },
    save: () => screen.getByTestId("save-bottle-button"), saved: amounts(mockAddFeeding, "amountMl"),
  },
  {
    name: "past bottle", Screen: ManualFeedingScreen,
    field: () => screen.getByLabelText("feeding.enterAmount"), before: pickFormula,
    save: () => screen.getByRole("button", { name: "feeding.logManualBottleFeeding" }),
    saved: amounts(mockAddFeeding, "amountMl"),
  },
  {
    name: "pumping stop", Screen: PumpingScreen, field: byVolumeId,
    save: () => screen.getByTestId("save-button"),
    saved: () => mockStopPumping.mock.calls.map(([volume]) => volume),
  },
  {
    name: "past pumping", Screen: ManualPumpingScreen, field: byVolumeId,
    save: () => screen.getByRole("button", { name: "pumping.logManualPumping" }),
    saved: amounts(mockAddPumping, "volumeMl"),
  },
];

const editScreens: Case[] = [
  {
    name: "edit bottle", Screen: EditFeedingScreen, field: () => screen.getByPlaceholderText("0"),
    before: () => clearKeys(() => screen.getByPlaceholderText("0")),
    save: () => screen.getByRole("button", { name: "common.save" }), saved: amounts(mockUpdateFeeding, "amountMl"),
  },
  {
    name: "edit pumping", Screen: EditPumpingScreen, field: () => screen.getByPlaceholderText("0"),
    before: () => clearKeys(() => screen.getByPlaceholderText("0")),
    save: () => screen.getByRole("button", { name: "common.save" }), saved: amounts(mockUpdatePumping, "volumeMl"),
  },
];

async function open({ Screen, before }: Case) {
  render(<Screen />);
  await act(async () => undefined);
  before?.();
}

async function press(target: ReturnType<typeof screen.getByTestId>) {
  await act(async () => {
    fireEvent.press(target);
  });
}

beforeEach(async () => {
  await AsyncStorage.clear();
  jest.clearAllMocks();
  mockVolumeUnit = "ml";
  mockStoredAmount = 120;
});

describe.each([...addScreens, ...editScreens])("$name amount", (current) => {
  it.each([
    ["62,5", 62.5],
    ["62.5", 62.5],
    ["0,5", 0.5],
    [",5", 0.5],
    ["90", 90],
  ])("saves %s as %s", async (text, expected) => {
    await open(current);
    typeKeys(current.field, text);
    expect(current.field().props.value).toBe(text);
    await press(current.save());
    expect(current.saved()).toEqual([expected]);
  });

  it.each(["2,", "2.5.1", "1,000", "2a", "abc", "-5"])("refuses %s with an error", async (text) => {
    await open(current);
    typeKeys(current.field, text);
    await press(current.save());
    expect(current.saved()).toEqual([]);
    expect(screen.getByText("validation.invalidAmount")).toBeTruthy();
  });

  it("offers a keyboard with a decimal key", async () => {
    await open(current);
    expect(current.field().props.keyboardType).toBe("decimal-pad");
  });
});

describe.each(addScreens)("$name units", (current) => {
  it("converts a comma amount in ounces", async () => {
    mockVolumeUnit = "oz";
    await open(current);
    typeKeys(current.field, "2,5");
    await press(current.save());
    expect(current.saved()).toEqual([74]);
  });

  it("shows the exact amount after switching to ounces and back", async () => {
    await open(current);
    typeKeys(current.field, "62,5");
    fireEvent.press(screen.getByText("feeding.ml"));
    fireEvent.press(screen.getByText("feeding.ml"));
    expect(current.field().props.value).toBe("62.5");
    await press(current.save());
    expect(current.saved()).toEqual([62.5]);
  });
});

describe.each(editScreens)("$name", (current) => {
  it("does not send the stored amount when only the notes change", async () => {
    mockStoredAmount = 118.294;
    await open({ ...current, before: undefined });
    typeKeys(() => screen.getByPlaceholderText("feeding.notesPlaceholder"), "ok");
    await press(current.save());
    expect(current.saved()).toEqual([undefined]);
  });
});
