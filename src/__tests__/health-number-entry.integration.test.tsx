import React from "react";
import { Alert } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import i18n from "@/i18n";
import { HealthProvider } from "@/contexts/health-context";
import { HealthStatsView } from "@/components/stats/health/HealthStatsView";
import { HealthStorageService, type StoredHealthEntry } from "@/services/health-storage";
import HealthScreen from "../../app/health/index";
import ManualHealthScreen from "../../app/health/manual";
import EditHealthScreen from "../../app/edit/health";
import { clearKeys, typeKeys } from "./fixtures/type-keys";

const BABY_ID = "baby-1";
const mockBaby = { id: BABY_ID, name: "Sofi" };
let mockTemperatureUnit: "°C" | "°F" = "°C";
let mockEditId = "";

jest.mock("react-i18next", () => jest.requireActual("react-i18next"));
jest.mock("@/services/supabase", () => ({ supabase: {} }));
jest.mock("@/services/sync", () => ({
  upsertById: jest.requireActual("@/services/sync/tombstone").upsertById,
}));
jest.mock("@/contexts/baby-context", () => ({ useBaby: () => ({ selectedBaby: mockBaby }) }));
jest.mock("@/contexts", () => ({
  useBaby: () => ({ selectedBaby: mockBaby }),
  useUnits: () => ({ temperatureUnit: mockTemperatureUnit }),
  useTimeFormat: () => ({ timeFormat: "24h" }),
}));
jest.mock("@/contexts/sync-context", () => ({
  useSync: () => ({
    subscribeToRemoteChanges: () => () => undefined,
    registerForegroundRefreshLoader: () => () => undefined,
  }),
}));
jest.mock("@react-native-community/datetimepicker", () => ({ __esModule: true, default: () => null }));
jest.mock("expo-router", () => ({
  useRouter: () => ({ canGoBack: () => true, back: jest.fn(), replace: jest.fn(), push: jest.fn() }),
  useLocalSearchParams: () => ({ id: mockEditId }),
}));
jest.mock("expo-router/react-navigation", () => ({
  useNavigation: () => ({ dispatch: jest.fn() }),
  usePreventRemove: jest.fn(),
}));

const stored = () => HealthStorageService.getAllHealth(BABY_ID);

async function open(node: React.ReactElement) {
  const view = render(<HealthProvider>{node}</HealthProvider>);
  await act(async () => undefined);
  return view;
}

/** Saves an entry straight to the device, then opens it on the edit screen. */
async function openEdit(details: Partial<StoredHealthEntry>) {
  const saved = await HealthStorageService.addHealth({
    babyId: BABY_ID,
    type: "medication",
    loggedAt: new Date(),
    ...details,
  } as Parameters<typeof HealthStorageService.addHealth>[0]);
  mockEditId = saved.id;
  await open(<EditHealthScreen />);
}

async function pressSave() {
  await act(async () => {
    fireEvent.press(screen.getByRole("button", { name: /^(Save|Log Health)$/ }));
  });
}

/** Reads the entry back the way a parent does after closing and reopening the app. */
async function expectViewed(text: string | RegExp) {
  screen.unmount();
  await open(<HealthStatsView />);
  await waitFor(() => expect(screen.getAllByText(text).length).toBeGreaterThan(0));
}

const UNCLEAR = ["2,", "2.", "2.5.1", "2,5,1", "1,000", "1.000", "2a", "abc", "-1", "0", "0,0"];

let alertSpy: jest.SpyInstance;

beforeEach(async () => {
  await AsyncStorage.clear();
  await i18n.changeLanguage("en");
  mockTemperatureUnit = "°C";
  alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
});

afterEach(() => {
  alertSpy.mockRestore();
});

describe.each([
  ["quick", HealthScreen],
  ["past entry", ManualHealthScreen],
])("medicine amount on the %s screen", (_name, Screen) => {
  const amount = () => screen.getByPlaceholderText("Custom amount");

  async function start() {
    await open(<Screen />);
    fireEvent.press(screen.getByText("Medication"));
    fireEvent.press(screen.getByText("Tylenol"));
  }

  it.each([
    ["2,5", 2.5],
    ["2.5", 2.5],
    ["0,5", 0.5],
    ["0.5", 0.5],
    [",5", 0.5],
    ["0,125", 0.125],
    ["1,875", 1.875],
  ])("saves %s as %s and shows it afterwards", async (text, expected) => {
    await start();
    typeKeys(amount, text);
    expect(amount().props.value).toBe(text);
    await pressSave();

    expect((await stored())[0]).toMatchObject({ dosageAmount: expected, dosageUnit: "ml" });
    await expectViewed(new RegExp(`${String(expected).replace(".", "\\.")} ml`));
  });

  it.each(UNCLEAR)("refuses %s with an error and saves nothing", async (text) => {
    await start();
    typeKeys(amount, text);
    await pressSave();

    expect(alertSpy).toHaveBeenCalledWith("Dosage", "Invalid amount");
    expect(await stored()).toEqual([]);
    expect(amount().props.value).toBe(text);
  });

  it("still saves a medicine with no amount", async () => {
    await start();
    await pressSave();

    const [entry] = await stored();
    expect(entry.medicationName).toBe("tylenol");
    expect(entry.dosageAmount).toBeUndefined();
    expect(alertSpy).not.toHaveBeenCalled();
  });
});

describe("temperature on the add screens", () => {
  it.each([
    ["quick", HealthScreen],
    ["past entry", ManualHealthScreen],
  ])("saves the chosen temperature from the %s screen", async (_name, Screen) => {
    await open(<Screen />);
    fireEvent.press(screen.getByText("Temperature"));
    fireEvent.press(screen.getByText("38.5°"));
    await pressSave();

    expect((await stored())[0].temperatureCelsius).toBe(38.5);
    await expectViewed("38.5°C");
  });
});

describe("medicine amount on the edit screen", () => {
  const amount = () => screen.getByPlaceholderText("Enter dosage");
  const medicine = { medicationName: "tylenol", dosageAmount: 7, dosageUnit: "ml" as const };

  it.each([
    ["2.5", 2.5],
    ["2,5", 2.5],
    ["0.5", 0.5],
    ["0,5", 0.5],
    [",5", 0.5],
  ])("saves %s as %s and shows it afterwards", async (text, expected) => {
    await openEdit(medicine);
    clearKeys(amount);
    typeKeys(amount, text);
    expect(amount().props.value).toBe(text);
    await pressSave();

    expect((await stored())[0].dosageAmount).toBe(expected);
    await expectViewed(new RegExp(`${expected} ml`));
  });

  it.each(UNCLEAR)("refuses %s with an error and keeps the saved amount", async (text) => {
    await openEdit(medicine);
    clearKeys(amount);
    typeKeys(amount, text);
    await pressSave();

    expect(alertSpy).toHaveBeenCalledWith("Dosage", "Invalid amount");
    expect((await stored())[0].dosageAmount).toBe(7);
    expect(amount().props.value).toBe(text);
  });

  it("removes the amount when the field is emptied", async () => {
    await openEdit(medicine);
    clearKeys(amount);
    await pressSave();

    expect((await stored())[0].dosageAmount).toBeUndefined();
    expect((await stored())[0].medicationName).toBe("tylenol");
  });

  it("keeps a stored amount exactly when only the notes change", async () => {
    await openEdit({ ...medicine, dosageAmount: 1.125 });
    typeKeys(() => screen.getByPlaceholderText("Add notes (optional)"), "ok");
    await pressSave();

    expect((await stored())[0]).toMatchObject({ dosageAmount: 1.125, notes: "ok" });
  });
});

describe("thousands in milligrams", () => {
  it("refuses 1,875 mg on the add and edit screens, where it could mean 1875", async () => {
    await open(<HealthScreen />);
    fireEvent.press(screen.getByText("Medication"));
    fireEvent.press(screen.getByText("Tylenol"));
    fireEvent.press(screen.getByText("mg"));
    typeKeys(() => screen.getByPlaceholderText("Custom amount"), "1,875");
    await pressSave();
    expect(await stored()).toEqual([]);
    screen.unmount();

    await openEdit({ medicationName: "tylenol", dosageAmount: 7, dosageUnit: "ml" });
    const amount = () => screen.getByPlaceholderText("Enter dosage");
    clearKeys(amount);
    typeKeys(amount, "1,875");
    fireEvent.press(screen.getByText("mg"));
    await pressSave();
    expect((await stored())[0]).toMatchObject({ dosageAmount: 7, dosageUnit: "ml" });
    expect(alertSpy).toHaveBeenCalledTimes(2);
  });
});

describe("temperature on the edit screen", () => {
  const field = () => screen.getByTestId("temperature-input");
  const notes = () => screen.getByPlaceholderText("Add notes (optional)");

  it.each([
    ["°C", "38.5", 38.5, "38.5°C"],
    ["°C", "38,5", 38.5, "38.5°C"],
    ["°C", "39", 39, "39.0°C"],
    ["°F", "101.3", 38.5, "101.3°F"],
    ["°F", "101,3", 38.5, "101.3°F"],
    ["°F", "101.2", 38.44, "101.2°F"],
    ["°F", "100,4", 38, "100.4°F"],
  ] as const)("in %s saves %s and shows it afterwards", async (unit, text, expected, viewed) => {
    mockTemperatureUnit = unit;
    await openEdit({ type: "temperature", temperatureCelsius: 36.6 });
    clearKeys(field);
    expect(field().props.value).toBe("");
    typeKeys(field, text);
    expect(field().props.value).toBe(text);
    await pressSave();

    expect((await stored())[0].temperatureCelsius).toBe(expected);
    await expectViewed(viewed);
  });

  it.each([
    ["°C", 38.44],
    ["°C", 34.5],
    ["°F", 38.4],
    ["°F", 38.44],
    ["°F", 37.77],
  ] as const)("in %s keeps a stored %s exactly when the number is not touched", async (unit, value) => {
    mockTemperatureUnit = unit;
    await openEdit({ type: "temperature", temperatureCelsius: value });
    typeKeys(notes, "ok");
    await pressSave();

    expect((await stored())[0]).toMatchObject({ temperatureCelsius: value, notes: "ok" });
  });

  it("keeps the stored value when the same number is typed again with a comma", async () => {
    mockTemperatureUnit = "°F";
    await openEdit({ type: "temperature", temperatureCelsius: 38.4 });
    clearKeys(field);
    typeKeys(field, "101,1");
    typeKeys(notes, "ok");
    await pressSave();

    expect((await stored())[0]).toMatchObject({ temperatureCelsius: 38.4, notes: "ok" });
  });

  it.each([
    ["°C", ["", "38,", "38.5.1", "38,500", "abc", "0", "-38", "3", "34,9", "42,1", "101"], "(35–42 °C)"],
    ["°F", ["", "101,", "0", "38,5", "94.9", "107.7"], "(95–107.6 °F)"],
  ] as const)("in %s refuses unclear or out-of-range text", async (unit, texts, range) => {
    mockTemperatureUnit = unit;
    await openEdit({ type: "temperature", temperatureCelsius: 37 });
    for (const text of texts) {
      alertSpy.mockClear();
      clearKeys(field);
      typeKeys(field, text);
      await pressSave();

      expect(alertSpy).toHaveBeenCalledWith("Temperature", `Invalid amount ${range}`);
      expect(field().props.value).toBe(text);
      expect((await stored())[0].temperatureCelsius).toBe(37);
    }
  });

  it("never shows a different temperature above the field than the one typed", async () => {
    await openEdit({ type: "temperature", temperatureCelsius: 37 });
    expect(screen.getByText("37.0°")).toBeTruthy();
    clearKeys(field);
    expect(screen.queryByText("37.0°")).toBeNull();
    expect(screen.getByText("—")).toBeTruthy();
    typeKeys(field, "38,5");
    expect(screen.getByText("38.5°")).toBeTruthy();
  });
});

describe("same as last medicine", () => {
  it.each(["en", "nb", "sr", "es", "es-ES", "fr", "pt-PT", "pt-BR", "de", "it"])(
    "names the medicine and amount in %s",
    async (language) => {
      await i18n.changeLanguage(language);
      await HealthStorageService.addHealth({
        babyId: BABY_ID,
        type: "medication",
        loggedAt: new Date(),
        medicationName: "Panadol",
        dosageAmount: 2.5,
        dosageUnit: "ml",
      });
      await open(<HealthScreen />);
      fireEvent.press(screen.getByText(i18n.t("health.medication")));

      const label = screen.getByText(/Panadol/).props.children as string;
      expect(label).not.toMatch(/[{}]/);
      expect(label).toMatch(/: Panadol 2\.5 ml$/);
    }
  );

  it("leaves no gap when the last medicine had no amount", async () => {
    await HealthStorageService.addHealth({
      babyId: BABY_ID,
      type: "medication",
      loggedAt: new Date(),
      medicationName: "tylenol",
    });
    await open(<HealthScreen />);
    fireEvent.press(screen.getByText("Medication"));
    expect(screen.getByText("Same as last: Tylenol")).toBeTruthy();
  });

  it("puts the last amount in the field so the screen matches what is saved", async () => {
    await HealthStorageService.addHealth({
      babyId: BABY_ID,
      type: "medication",
      loggedAt: new Date(Date.now() - 60_000),
      medicationName: "tylenol",
      dosageAmount: 2.5,
      dosageUnit: "ml",
    });
    await open(<HealthScreen />);
    fireEvent.press(screen.getByText("Medication"));
    const amount = () => screen.getByPlaceholderText("Custom amount");
    typeKeys(amount, "7");
    fireEvent.press(screen.getByText(/^Same as last/));
    expect(amount().props.value).toBe("2.5");
    await pressSave();

    expect((await stored()).map((entry) => entry.dosageAmount)).toEqual([2.5, 2.5]);
  });
});
