import React from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import NetInfo from "@react-native-community/netinfo";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import {
  createImportedActivityBatch,
  fetchDiapersFromDatabase,
  fetchFeedingsFromDatabase,
  fetchGrowthFromDatabase,
  fetchHealthFromDatabase,
  fetchPumpingFromDatabase,
  fetchSleepFromDatabase,
  fetchTummyTimeFromDatabase,
  updateDiaperInDatabase,
  updateFeedingInDatabase,
  updateGrowthInDatabase,
  updateHealthInDatabase,
  updatePumpingInDatabase,
  updateSleepInDatabase,
  updateTummyTimeInDatabase,
  type TimelineActivityTable,
} from "@/services/activity-sync-service";
import { DiaperStorageService } from "@/services/diaper-storage";
import { FeedingStorageService } from "@/services/feeding-storage";
import { GrowthStorageService } from "@/services/growth-storage";
import { HealthStorageService } from "@/services/health-storage";
import { PumpingStorageService } from "@/services/pumping-storage";
import { SleepStorageService } from "@/services/sleep-storage";
import { TummyTimeStorageService } from "@/services/tummyTime-storage";
import { setStorageUserId } from "@/services/storage-prefix";
import { merge, type ClockedRecord } from "@/services/sync/crdt";
import { __resetCrdtSyncForTests } from "@/services/sync/crdt-sync-instance";
import { SyncEngine } from "@/services/sync/sync-engine";
import EditDiaperScreen from "../../app/edit/diaper";
import EditFeedingScreen from "../../app/edit/feeding";
import EditGrowthScreen from "../../app/edit/growth";
import EditHealthScreen from "../../app/edit/health";
import EditPumpingScreen from "../../app/edit/pumping";
import EditSleepScreen from "../../app/edit/sleep";
import EditTummyTimeScreen from "../../app/edit/tummyTime";

type Entry = Record<string, unknown> & { id: string };
type Mode = "guest" | "signed in" | "offline";

const BABY = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";
const HOUSEHOLD = "33333333-3333-4333-8333-333333333333";

// The columns of each table; the server drops any other name it is sent.
const mockColumns: Record<string, string> = {
  feedings:
    "id baby_id logged_by type side started_at ended_at duration_seconds left_duration_seconds right_duration_seconds amount_ml content_type food_type solid_amount reaction notes created_at updated_at last_finished_side paused_seconds",
  diapers: "id baby_id logged_by type stool_color changed_at notes created_at updated_at",
  sleep_sessions:
    "id baby_id logged_by type started_at ended_at duration_seconds notes created_at updated_at morning_classification morning_classification_version",
  pumping_sessions:
    "id baby_id logged_by started_at ended_at duration_seconds amount_ml side notes created_at updated_at paused_seconds left_duration_seconds right_duration_seconds",
  growth_measurements:
    "id baby_id logged_by measured_at weight_kg height_cm head_cm notes created_at updated_at",
  tummy_time_sessions:
    "id baby_id logged_by started_at ended_at duration_seconds notes created_at updated_at paused_seconds",
  health_entries:
    "id baby_id logged_by type logged_at notes medication_name dosage_amount dosage_unit dose_number temperature_celsius measurement_method vaccine_name symptoms created_at updated_at",
};
const mockServer = new Map<string, ClockedRecord>();
const mockUnknownNames = new Set<string>();
let mockEngine: SyncEngine | null = null;
const mockUnits = { weightUnit: "lbs", heightUnit: "in", volumeUnit: "ml", temperatureUnit: "°F" };
let mockId = "";
let mockEntries: Entry[] = [];
let mockUpdate: (id: string, input: never) => Promise<unknown> = async () => null;

function mockMergeRecord(params: {
  p_table: string;
  p_record: Record<string, unknown>;
  p_field_clocks: Record<string, string>;
}) {
  const sent = JSON.parse(JSON.stringify(params)) as typeof params;
  const columns = mockColumns[sent.p_table].split(" ");
  for (const name of Object.keys(sent.p_record)) {
    if (!columns.includes(name)) mockUnknownNames.add(`${sent.p_table}.${name}`);
  }
  const record = Object.fromEntries(
    Object.entries(sent.p_record).filter(([name]) => columns.includes(name))
  );
  const incoming = { ...record, fieldClocks: sent.p_field_clocks } as ClockedRecord;
  const key = `${sent.p_table}:${sent.p_record.id}`;
  const stored = mockServer.get(key);
  mockServer.set(key, stored ? merge(stored, incoming) : incoming);
}

jest.mock("@/services/supabase", () => ({
  supabase: {
    rpc: async (_name: string, params: Parameters<typeof mockMergeRecord>[0]) => {
      mockMergeRecord(params);
      return { data: {}, error: null };
    },
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      for (const step of ["select", "eq", "or", "order"]) chain[step] = () => chain;
      chain.limit = async () => ({
        data: [...mockServer]
          .filter(([key]) => key.startsWith(`${table}:`))
          .map(([, { fieldClocks, ...row }]) => ({
            ...Object.fromEntries(mockColumns[table].split(" ").map((name) => [name, null])),
            ...row,
            updated_at: row.updated_at ?? row.created_at,
            field_clocks: fieldClocks,
          })),
        error: null,
      });
      return chain;
    },
  },
}));
jest.mock("@/contexts/sync-context", () => ({ getSyncEngine: () => mockEngine }));

const mockHook = (list: string, update: string) => () => ({
  [list]: mockEntries,
  [update]: (id: string, input: never) => mockUpdate(id, input),
  wakeWindowConfig: null,
});
jest.mock("@/contexts/feeding-context", () => ({ useFeeding: () => mockHook("feedings", "updateFeeding")() }));
jest.mock("@/contexts/pumping-context", () => ({ usePumping: () => mockHook("pumpings", "updatePumping")() }));
jest.mock("@/contexts/diaper-context", () => ({ useDiaper: () => mockHook("diapers", "updateDiaper")() }));
jest.mock("@/contexts/sleep-context", () => ({ useSleep: () => mockHook("sleeps", "updateSleep")() }));
jest.mock("@/contexts/tummyTime-context", () => ({ useTummyTime: () => mockHook("tummyTimes", "updateTummyTime")() }));
jest.mock("@/contexts/growth-context", () => ({ useGrowth: () => mockHook("measurements", "updateMeasurement")() }));
jest.mock("@/contexts/health-context", () => ({ useHealth: () => mockHook("healthEntries", "updateHealth")() }));
jest.mock("@/contexts", () => ({
  useBaby: () => ({ selectedBaby: { id: "11111111-1111-4111-8111-111111111111", name: "Sofi" } }),
  useUnits: () => mockUnits,
  useTimeFormat: () => ({ timeFormat: "24h" }),
  useFeeding: () => mockHook("feedings", "updateFeeding")(),
  usePumping: () => mockHook("pumpings", "updatePumping")(),
  useDiaper: () => mockHook("diapers", "updateDiaper")(),
  useSleep: () => mockHook("sleeps", "updateSleep")(),
  useTummyTime: () => mockHook("tummyTimes", "updateTummyTime")(),
  useGrowth: () => mockHook("measurements", "updateMeasurement")(),
  useHealth: () => mockHook("healthEntries", "updateHealth")(),
}));
jest.mock("@/hooks/useDuplicateCheck", () => ({
  useDuplicateCheck: () =>
    new Proxy({}, { get: () => async () => true }),
}));
jest.mock("@react-native-community/datetimepicker", () => ({ __esModule: true, default: () => null }));
jest.mock("react-native-date-picker", () => ({ __esModule: true, default: () => null }));
jest.mock("expo-router", () => ({
  useRouter: () => ({ canGoBack: () => true, back: jest.fn(), replace: jest.fn(), push: jest.fn() }),
  useLocalSearchParams: () => ({ id: mockId }),
}));
jest.mock("expo-router/react-navigation", () => ({
  useNavigation: () => ({ dispatch: jest.fn() }),
  usePreventRemove: jest.fn(),
}));

interface Kind {
  Screen: React.ComponentType;
  table: TimelineActivityTable;
  read: () => Promise<unknown[]>;
  pull: (babyId: string) => Promise<unknown[]>;
  guestUpdate: (id: string, input: never) => Promise<unknown>;
  update: (id: string, input: never) => Promise<unknown>;
}

const kinds = {
  feeding: {
    Screen: EditFeedingScreen, table: "feedings",
    read: () => FeedingStorageService.getAllFeedings(BABY), pull: fetchFeedingsFromDatabase,
    guestUpdate: (id, input) => FeedingStorageService.updateFeeding(BABY, id, input),
    update: (id, input) => updateFeedingInDatabase(BABY, id, input),
  },
  diaper: {
    Screen: EditDiaperScreen, table: "diapers",
    read: () => DiaperStorageService.getAllDiapers(BABY), pull: fetchDiapersFromDatabase,
    guestUpdate: (id, input) => DiaperStorageService.updateDiaper(BABY, id, input),
    update: (id, input) => updateDiaperInDatabase(BABY, id, input),
  },
  sleep: {
    Screen: EditSleepScreen, table: "sleep_sessions",
    read: () => SleepStorageService.getAllSleeps(BABY), pull: fetchSleepFromDatabase,
    guestUpdate: (id, input) => SleepStorageService.updateSleep(BABY, id, input),
    update: (id, input) => updateSleepInDatabase(BABY, id, input),
  },
  pumping: {
    Screen: EditPumpingScreen, table: "pumping_sessions",
    read: () => PumpingStorageService.getAllPumpings(BABY), pull: fetchPumpingFromDatabase,
    guestUpdate: (id, input) => PumpingStorageService.updatePumping(BABY, id, input),
    update: (id, input) => updatePumpingInDatabase(BABY, id, input),
  },
  tummyTime: {
    Screen: EditTummyTimeScreen, table: "tummy_time_sessions",
    read: () => TummyTimeStorageService.getAllTummyTimes(BABY), pull: fetchTummyTimeFromDatabase,
    guestUpdate: (id, input) => TummyTimeStorageService.updateTummyTime(BABY, id, input),
    update: (id, input) => updateTummyTimeInDatabase(BABY, id, input),
  },
  growth: {
    Screen: EditGrowthScreen, table: "growth_measurements",
    read: () => GrowthStorageService.getAllMeasurements(BABY), pull: fetchGrowthFromDatabase,
    guestUpdate: (id, input) => GrowthStorageService.updateMeasurement(BABY, id, input),
    update: (id, input) => updateGrowthInDatabase(BABY, id, input),
  },
  health: {
    Screen: EditHealthScreen, table: "health_entries",
    read: () => HealthStorageService.getAllHealth(BABY), pull: fetchHealthFromDatabase,
    guestUpdate: (id, input) => HealthStorageService.updateHealth(BABY, id, input),
    update: (id, input) => updateHealthInDatabase(BABY, id, input),
  },
} satisfies Record<string, Kind>;

const START = "2026-08-07T08:00:12.345Z";
const END = "2026-08-07T08:22:52.345Z";
const shared = {
  id: "44444444-4444-4444-8444-444444444444", babyId: BABY, notes: "Stored note", loggedBy: USER,
  createdAt: START, updatedAt: START,
};
const timed = { ...shared, startedAt: START, endedAt: END, durationSeconds: 1300, pausedSeconds: 60 };

/** Every field a saved entry of each type can hold, with values that rounding would change. */
const entries: Record<string, { kind: keyof typeof kinds; entry: Entry }> = {
  "breast feed": {
    kind: "feeding",
    entry: {
      ...timed, type: "breast", side: "both", lastFinishedSide: "right",
      leftDurationSeconds: 511, rightDurationSeconds: 789,
    },
  },
  bottle: {
    kind: "feeding",
    entry: { ...shared, type: "bottle", startedAt: START, pausedSeconds: 0, amountMl: 118.29, contentType: "breastMilk" },
  },
  "solid food": {
    kind: "feeding",
    entry: {
      ...shared, type: "solid", startedAt: START, pausedSeconds: 0, foodType: "Pear and oats",
      amount: "some", reaction: "loved",
    },
  },
  "dirty diaper": {
    kind: "diaper",
    entry: { ...shared, type: "dirty", stoolColor: "green", changedAt: START },
  },
  sleep: {
    kind: "sleep",
    entry: {
      ...shared, type: "nap", startedAt: START, endedAt: END, durationSeconds: 1360,
      morningClassification: "confirmed_first_nap", morningClassificationVersion: 1,
    },
  },
  "pumping session": {
    kind: "pumping",
    entry: {
      ...timed, side: "both", leftDurationSeconds: 511, rightDurationSeconds: 789, volumeMl: 640.25,
    },
  },
  "tummy time": { kind: "tummyTime", entry: { ...timed } },
  growth: {
    kind: "growth",
    entry: { ...shared, measuredAt: START, weightKg: 7.123, heightCm: 66.7, headCircumferenceCm: 42.3 },
  },
  medicine: {
    kind: "health",
    entry: {
      ...shared, type: "medication", loggedAt: START, medicationName: "Syrup X",
      dosageAmount: 2.125, dosageUnit: "tsp",
    },
  },
  temperature: {
    kind: "health",
    entry: {
      ...shared, type: "temperature", loggedAt: START, temperatureCelsius: 38.37, measurementMethod: "ear",
    },
  },
  vaccine: {
    kind: "health",
    entry: { ...shared, type: "vaccination", loggedAt: START, vaccineName: "Vaccine X", doseNumber: 2 },
  },
  symptoms: {
    kind: "health",
    entry: { ...shared, type: "symptom", loggedAt: START, symptoms: ["cough", "rash"] },
  },
};

const noteField = () => screen.getByDisplayValue("Stored note");
const retype = (from: string, to: string) => () =>
  fireEvent.changeText(screen.getByDisplayValue(from), to);
const tap = (text: string) => () => fireEvent.press(screen.getByText(text));

const changes: { entry: string; name: string; make: () => void; expected: Record<string, unknown> }[] = [
  ...Object.keys(entries).flatMap((entry) => [
    { entry, name: "note rewritten", make: () => fireEvent.changeText(noteField(), "New"), expected: { notes: "New" } },
    { entry, name: "note deleted", make: () => fireEvent.changeText(noteField(), ""), expected: { notes: undefined } },
  ]),
  { entry: "bottle", name: "amount emptied", make: retype("118.29", ""), expected: { amountMl: undefined } },
  { entry: "bottle", name: "amount changed", make: retype("118.29", "90"), expected: { amountMl: 90 } },
  { entry: "bottle", name: "milk changed", make: tap("feeding.formula"), expected: { contentType: "formula" } },
  { entry: "solid food", name: "food emptied", make: retype("Pear and oats", ""), expected: { foodType: undefined } },
  { entry: "solid food", name: "amount changed", make: tap("feeding.aLot"), expected: { amount: "aLot" } },
  { entry: "solid food", name: "reaction changed", make: tap("feeding.meh"), expected: { reaction: "meh" } },
  { entry: "dirty diaper", name: "made wet", make: tap("diaper.wet"), expected: { type: "wet", stoolColor: undefined } },
  { entry: "dirty diaper", name: "made dry", make: tap("diaper.dry"), expected: { type: "dry", stoolColor: undefined } },
  { entry: "dirty diaper", name: "made mixed", make: tap("diaper.mixed"), expected: { type: "mixed" } },
  { entry: "dirty diaper", name: "colour removed", make: tap("stoolColors.green"), expected: { stoolColor: undefined } },
  { entry: "sleep", name: "made night sleep", make: tap("sleep.night"), expected: { type: "night" } },
  { entry: "pumping session", name: "amount emptied", make: retype("640.25", ""), expected: { volumeMl: undefined } },
  { entry: "pumping session", name: "amount changed", make: retype("640.25", "700"), expected: { volumeMl: 700 } },
  { entry: "growth", name: "height emptied", make: retype("26.3", ""), expected: { heightCm: undefined } },
  { entry: "growth", name: "weight emptied", make: retype("15.7", ""), expected: { weightKg: undefined } },
  { entry: "growth", name: "head emptied", make: retype("16.7", ""), expected: { headCircumferenceCm: undefined } },
  { entry: "medicine", name: "amount emptied", make: retype("2.125", ""), expected: { dosageAmount: undefined } },
  { entry: "medicine", name: "unit changed", make: tap("health.unitMg"), expected: { dosageUnit: "mg" } },
];

/** Without the save time, and with every kind of empty the same. */
function comparable(entry: unknown) {
  const { updatedAt: _updatedAt, ...fields } = entry as Entry;
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value != null));
}

async function startEngine(online: boolean) {
  jest.mocked(NetInfo.fetch).mockResolvedValue({ isConnected: online, isInternetReachable: online } as never);
  const engine = new SyncEngine({ debounceMs: 600_000 });
  engine.setAuthContext({ householdId: HOUSEHOLD, userId: USER });
  await engine.initialize();
  engine.setOnlineForTesting(online);
  mockEngine = engine;
  return engine;
}

async function openStored({ kind, entry }: { kind: keyof typeof kinds; entry: Entry }, mode: Mode) {
  const { table, read, guestUpdate, update } = kinds[kind];
  if (mode === "guest") {
    await createImportedActivityBatch(table, BABY, [entry as never]);
  } else {
    setStorageUserId(USER);
    const engine = await startEngine(true);
    await createImportedActivityBatch(table, BABY, [entry as never], USER);
    await engine.sync();
    if (mode === "offline") {
      engine.destroy();
      await startEngine(false);
    }
  }
  mockUpdate = mode === "guest" ? guestUpdate : update;
  mockEntries = (await read()) as Entry[];
  mockId = entry.id;
}

async function save(kind: keyof typeof kinds) {
  const { Screen } = kinds[kind];
  const view = render(<Screen />);
  await act(async () => undefined);
  return {
    async press() {
      await act(async () => {
        fireEvent.press(screen.getByRole("button", { name: "common.save" }));
      });
      view.unmount();
    },
  };
}

beforeEach(async () => {
  await AsyncStorage.clear();
  mockServer.clear();
  mockUnknownNames.clear();
  mockEngine = null;
  setStorageUserId(null);
  __resetCrdtSyncForTests();
});

afterEach(() => mockEngine?.destroy());

describe.each<Mode>(["guest", "signed in", "offline"])("editing one thing as %s", (mode) => {
  it.each(changes)("$entry, $name: keeps every other field", async ({ entry: name, make, expected }) => {
    const { kind, entry } = entries[name];
    await openStored(entries[name], mode);
    const form = await save(kind);
    make();
    await form.press();

    const wanted = comparable({ ...entry, ...expected });
    const local = await kinds[kind].read();
    expect(comparable(local[0])).toEqual(wanted);
    if (mode === "guest") return;

    if (mode === "offline") {
      // The app is closed before the connection returns, so the edit survives only in the queue.
      mockEngine!.destroy();
      __resetCrdtSyncForTests();
      await startEngine(true);
    }
    await mockEngine!.sync();
    expect([...mockUnknownNames]).toEqual([]);

    // Another phone in the household, with nothing stored yet.
    await AsyncStorage.clear();
    __resetCrdtSyncForTests();
    expect((await kinds[kind].pull(BABY)).map(comparable)).toEqual([wanted]);
  });
});

it("keeps a colour left on a wet diaper as stored when only the note changes", async () => {
  const { kind, entry } = entries["dirty diaper"];
  await openStored({ kind, entry: { ...entry, type: "wet" } }, "guest");
  const form = await save(kind);
  fireEvent.changeText(noteField(), "New");
  await form.press();
  expect((await DiaperStorageService.getAllDiapers(BABY))[0]).toMatchObject({
    type: "wet", stoolColor: "green", notes: "New",
  });
});

it("keeps what another caregiver changed while the edit screen was open", async () => {
  await openStored(entries.bottle, "guest");
  const view = render(<EditFeedingScreen />);
  await act(async () => undefined);
  await FeedingStorageService.updateFeeding(BABY, mockId, { notes: "From the other parent" });
  mockEntries = (await FeedingStorageService.getAllFeedings(BABY)) as unknown as Entry[];
  view.rerender(<EditFeedingScreen />);
  fireEvent.changeText(screen.getByDisplayValue("118.29"), "90");
  await act(async () => {
    fireEvent.press(screen.getByRole("button", { name: "common.save" }));
  });
  expect((await FeedingStorageService.getAllFeedings(BABY))[0]).toMatchObject({
    amountMl: 90, notes: "From the other parent",
  });
});
