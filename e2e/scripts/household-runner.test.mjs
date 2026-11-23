import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { URL } from "node:url";

import babel from "@babel/core";

const require = createRequire(import.meta.url);
const inlineE2EEnv = require("./babel-inline-e2e-env.cjs");

import {
  HOUSEHOLD_TIMER_TIMEOUTS,
  SLEEP_ACTIVITY,
  assertHouseholdTimerStopResult,
  assertLocalEndpoint,
  assertMetroProjectRoot,
  getLocalApiRecoveryAction,
  getXcodebuildArgs,
  assertRemoteSleepCompletion,
  reconcileWatchTimerProbe,
  watchTimerFingerprint,
  authenticateLocalCaregiver,
  fetchWidgetActivitySnapshot,
  fetchWithStaleSocketRetry,
  getMetroBundleUrl,
  parseRunnerOptions,
  primeMetroBundle,
  selectNamedSimulators,
  stopProcessGroup,
  runConcurrentTimerStops,
} from "./lib/household-runner.mjs";

test("household timer release gate allows slow native tool startup", () => {
  assert.deepEqual(HOUSEHOLD_TIMER_TIMEOUTS, {
    xcodeBuildMs: 3_600_000,
    metroBundleMs: 600_000,
    maestroDriverStartupMs: 1_200_000,
    maestroCommandMs: 1_500_000,
  });
});

test("household timer release gate primes the iOS Metro bundle before launch", async () => {
  const requests = [];
  let consumed = false;
  await primeMetroBundle({
    appId: "com.sofibaby.app",
    signal: "bundle-timeout",
    fetchImpl: async (url, options) => {
      requests.push([url, options]);
      return {
        ok: true,
        status: 200,
        arrayBuffer: async () => {
          consumed = true;
          return new ArrayBuffer(0);
        },
      };
    },
  });

  const url = new URL(getMetroBundleUrl("com.sofibaby.app"));
  assert.equal(url.pathname, "/.expo/.virtual-metro-entry.bundle");
  assert.equal(url.searchParams.get("platform"), "ios");
  assert.equal(url.searchParams.get("app"), "com.sofibaby.app");
  assert.deepEqual(requests, [[url.toString(), { signal: "bundle-timeout" }]]);
  assert.equal(consumed, true);
});

test("household timer login and recovery allow slow provisioning to finish", () => {
  const loginFlow = fs.readFileSync(
    new URL("../flows/household-timers/login.yaml", import.meta.url),
    "utf8"
  );
  const recoveryFlow = fs.readFileSync(
    new URL("../flows/household-timers/stop/sleep.yaml", import.meta.url),
    "utf8"
  );

  assert.match(loginFlow, /id: "home-screen"[\s\S]*timeout: 600000/);
  assert.match(recoveryFlow, /id: "home-screen"[\s\S]*timeout: 600000/);
});

test("household timer runner authenticates a caregiver and requests only the selected-baby snapshot", async () => {
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push([url, options]);
    if (url.includes("/auth/v1/token")) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ access_token: "owner-token" }),
      };
    }
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        schemaVersion: 1,
        babyId: "baby-1",
        activeTimer: null,
        activeTimers: [],
        activities: { sleep: { isActive: false } },
      }),
    };
  };

  const token = await authenticateLocalCaregiver({
    apiUrl: "http://127.0.0.1:54321",
    anonKey: "local-anon",
    email: "owner@test.local",
    password: "password",
    fetchImpl,
  });
  const result = await fetchWidgetActivitySnapshot({
    apiUrl: "http://127.0.0.1:54321",
    anonKey: "local-anon",
    accessToken: token,
    babyId: "baby-1",
    timezone: "UTC",
    fetchImpl,
  });

  assert.equal(requests.length, 2);
  assert.equal(
    requests[1][0],
    "http://127.0.0.1:54321/rest/v1/rpc/get_baby_activity_snapshot"
  );
  assert.deepEqual(JSON.parse(requests[1][1].body), {
    p_baby_id: "baby-1",
    p_timezone: "UTC",
  });
  assert.equal(result.snapshot.babyId, "baby-1");
  assert.deepEqual(JSON.parse(result.bytes.toString("utf8")), result.snapshot);
});

test("household timer runner retries once when a pooled connection was closed", async () => {
  const staleSocket = Object.assign(new TypeError("fetch failed"), {
    cause: { code: "UND_ERR_SOCKET" },
  });
  let calls = 0;
  const response = await fetchWithStaleSocketRetry(
    async () => {
      calls += 1;
      if (calls === 1) throw staleSocket;
      return "ok";
    },
    "http://127.0.0.1:54321/rest/v1/rpc/example",
    {}
  );
  assert.equal(response, "ok");
  assert.equal(calls, 2);

  const refused = Object.assign(new TypeError("fetch failed"), {
    cause: { code: "ECONNREFUSED" },
  });
  let refusedCalls = 0;
  await assert.rejects(
    fetchWithStaleSocketRetry(async () => {
      refusedCalls += 1;
      throw refused;
    }, "http://127.0.0.1:54321", {}),
    refused
  );
  assert.equal(refusedCalls, 1);
});

test("household timer runner proves one remote sleep completion summary", () => {
  const running = {
    activeTimers: [{ type: "sleep", timerInstanceId: "timer-1" }],
    activities: {
      sleep: {
        isActive: true,
        napCountToday: 0,
        wakeWindowMinutes: 90,
        wakeWindowSlotLabel: "First",
      },
    },
  };
  const completed = {
    activeTimer: null,
    activeTimers: [],
    activities: {
      sleep: {
        isActive: false,
        lastTime: "2026-08-08T10:30:00.000Z",
        lastSleepEndedAt: "2026-08-08T10:30:00.000Z",
        lastDurationMinutes: 30,
        sleepType: "nap",
        todayMinutes: 30,
        napCountToday: 1,
        wakeWindowMinutes: 120,
        wakeWindowSlotLabel: "Second",
      },
    },
  };

  assert.doesNotThrow(() => assertRemoteSleepCompletion({
    runningSnapshot: running,
    completedSnapshot: completed,
    completedSleep: {
      startedAt: "2026-08-08T10:00:00.000Z",
      endedAt: "2026-08-08T10:30:00.000Z",
      durationMinutes: 30,
      sleepType: "nap",
    },
  }));

  assert.throws(() => assertRemoteSleepCompletion({
    runningSnapshot: running,
    completedSnapshot: {
      ...completed,
      activities: {
        sleep: {
          ...completed.activities.sleep,
          napCountToday: 0,
          wakeWindowMinutes: 90,
          wakeWindowSlotLabel: "First",
        },
      },
    },
    completedSleep: {
      startedAt: "2026-08-08T10:00:00.000Z",
      endedAt: "2026-08-08T10:30:00.000Z",
      durationMinutes: 30,
      sleepType: "nap",
    },
  }), /nap count or wake-window state did not advance coherently/);

});

test("household timer runner proves remote ownership and simultaneous convergence", async () => {
  assert.doesNotThrow(() => assertHouseholdTimerStopResult("1|1|member@test.local", {
    expectedCount: 1,
    expectedLoggedBy: "member@test.local",
  }));
  assert.doesNotThrow(() => assertHouseholdTimerStopResult("3|3|", {
    expectedCount: 3,
  }));
  assert.throws(
    () => assertHouseholdTimerStopResult("2|2|member@test.local", {
      expectedCount: 1,
      expectedLoggedBy: "member@test.local",
    }),
    /expected 1 unique record/
  );

  const started = [];
  const releases = [];
  await runConcurrentTimerStops([
    async () => {
      started.push("owner");
      await new Promise(resolve => releases.push(resolve));
    },
    async () => {
      started.push("member");
      await new Promise(resolve => releases.push(resolve));
    },
  ], async () => {
    assert.deepEqual(started, ["owner", "member"]);
    releases.forEach(resolve => resolve());
  });
});

test("household timer flows expose remote pause, resume, and dashboard stop controls", () => {
  const lockedFlow = fs.readFileSync(
    new URL("../flows/household-timers/assert-locked.yaml", import.meta.url),
    "utf8"
  );
  const toggleFlow = fs.readFileSync(
    new URL("../flows/household-timers/remote/toggle-sleep-pause.yaml", import.meta.url),
    "utf8"
  );
  const dashboardStopFlow = fs.readFileSync(
    new URL("../flows/household-timers/stop/dashboard-sleep.yaml", import.meta.url),
    "utf8"
  );
  const runner = fs.readFileSync(
    new URL("./run-household-timers.mjs", import.meta.url),
    "utf8"
  );

  assert.match(lockedFlow, /id: "\$\{ACTIVITY_CARD\}-action"/);
  assert.match(lockedFlow, /id: "\$\{ACTIVITY_CARD\}-pause"/);
  assert.match(toggleFlow, /id: "sleep-card-pause"/);
  assert.match(toggleFlow, /id: "sleep-card-\$\{TO_LOCK_STATE\}"/);
  assert.match(dashboardStopFlow, /id: "sleep-card-action"/);
  assert.match(runner, /await runConcurrentTimerStops\(/);
  assert.match(runner, /verifyHouseholdTimerStop\(status, 1, memberEmail\)/);
});

test("Watch keeps its coherent base when a changed timer probe cannot fetch the full summary", () => {
  const running = {
    schemaVersion: 1,
    serverAsOf: "2026-08-08T10:00:00.000Z",
    babyId: "baby-1",
    activeTimer: {
      type: "sleep",
      startTime: "2026-08-08T09:00:00.000Z",
      timerInstanceId: "timer-1",
      context: "nap",
      isPaused: false,
    },
    activeTimers: [{
      type: "sleep",
      startTime: "2026-08-08T09:00:00.000Z",
      timerInstanceId: "timer-1",
      context: "nap",
      isPaused: false,
    }],
    activities: { sleep: { isActive: true, lastSleepEndedAt: "2026-08-08T08:30:00.000Z" } },
  };
  const completed = {
    ...running,
    serverAsOf: "2026-08-08T10:30:00.000Z",
    activeTimer: null,
    activeTimers: [],
    activities: {
      sleep: {
        isActive: false,
        lastSleepEndedAt: "2026-08-08T10:30:00.000Z",
        todayMinutes: 30,
        napCountToday: 1,
        wakeWindowMinutes: 120,
      },
    },
  };

  const completedFingerprint = watchTimerFingerprint(completed.activeTimers);
  const failed = reconcileWatchTimerProbe({
    base: running,
    fingerprint: completedFingerprint,
    fullSummary: null,
  });
  assert.deepEqual(failed, running);
  assert.notEqual(failed.activeTimers, completed.activeTimers);

  const accepted = reconcileWatchTimerProbe({
    base: running,
    fingerprint: completedFingerprint,
    fullSummary: completed,
  });
  assert.deepEqual(accepted, completed);
});

test("household timer runner accepts loopback endpoints and rejects remote services", () => {
  assert.doesNotThrow(() =>
    assertLocalEndpoint("http://127.0.0.1:54321", "Supabase API")
  );
  assert.doesNotThrow(() =>
    assertLocalEndpoint(
      "postgresql://postgres:postgres@localhost:54322/postgres",
      "database"
    )
  );
  assert.doesNotThrow(() =>
    assertLocalEndpoint("http://[::1]:54321", "Supabase API")
  );
  assert.throws(
    () => assertLocalEndpoint("https://project.supabase.co", "Supabase API"),
    /Refusing to use non-local Supabase API/
  );
});

test("household timer runner uses sleep as its only representative activity", () => {
  assert.deepEqual(SLEEP_ACTIVITY, {
    key: "sleep",
    table: "sleep_sessions",
    card: "sleep-card",
    lockType: "sleep",
  });
});

test("household timer cleanup restores a stopped or paused local API", () => {
  assert.equal(getLocalApiRecoveryAction("running", false), null);
  assert.equal(getLocalApiRecoveryAction("running", true), "unpause");
  assert.equal(getLocalApiRecoveryAction("exited", false), "start");
});

test("household timer runner removes stale failure injection before resetting scenario data", () => {
  const runner = fs.readFileSync(
    new URL("./run-household-timers.mjs", import.meta.url),
    "utf8"
  );
  const cleanup = runner.match(
    /function removeTimerFailureInjection\(status\) \{([\s\S]*?)\n\}/
  );
  assert.ok(cleanup, "failure injection must have reusable cleanup");
  for (const statement of [
    "DROP TRIGGER IF EXISTS e2e_block_direct_release ON public.active_timers",
    "DROP TRIGGER IF EXISTS e2e_delay_sleep_completion ON public.sleep_sessions",
    "DROP FUNCTION IF EXISTS public.e2e_block_direct_release()",
    "DROP FUNCTION IF EXISTS public.e2e_delay_sleep_completion()",
    "DROP SEQUENCE IF EXISTS public.e2e_blocked_release_count",
  ]) {
    assert.ok(
      cleanup[1].includes(statement),
      `missing idempotent cleanup: ${statement}`
    );
  }
  const main = runner.slice(runner.indexOf("async function main()"));
  assert.match(
    main,
    /status = readSupabaseStatus\(\);\s*removeTimerFailureInjection\(status\);/
  );
  assert.ok(
    main.indexOf("removeTimerFailureInjection(status)") <
      main.indexOf("resetScenarioData(status)")
  );
  assert.match(runner, /finally \{\s*removeTimerFailureInjection\(status\);/);
});

test("E2E Babel transform pins Supabase configuration without changing other environment variables", () => {
  const result = babel.transformSync(
    `
      const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
      const key = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
      const timerMinimum = process.env.EXPO_PUBLIC_E2E_TIMER_MINIMUM_SECONDS;
      const other = process.env.EXPO_PUBLIC_OTHER;
    `,
    {
      configFile: false,
      plugins: [
        [
          inlineE2EEnv,
          {
            values: {
              EXPO_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
              EXPO_PUBLIC_SUPABASE_ANON_KEY: "local-anon-key",
              EXPO_PUBLIC_E2E_TIMER_MINIMUM_SECONDS: "0",
            },
          },
        ],
      ],
    }
  );

  assert.match(result.code, /"http:\/\/127\.0\.0\.1:54321"/);
  assert.match(result.code, /"local-anon-key"/);
  assert.match(result.code, /timerMinimum = "0"/);
  assert.match(result.code, /process\.env\.EXPO_PUBLIC_OTHER/);
  assert.doesNotMatch(result.code, /process\.env\.EXPO_PUBLIC_SUPABASE/);
});

test("household timer runner refuses to stop Metro for another project", () => {
  assert.doesNotThrow(() =>
    assertMetroProjectRoot("/tmp/baby-tracker", "/tmp/baby-tracker")
  );
  assert.throws(
    () => assertMetroProjectRoot("/tmp/another-app", "/tmp/baby-tracker"),
    /another project/
  );
});

test("household timer runner defaults to fast reuse and makes clean provisioning explicit", () => {
  assert.deepEqual(parseRunnerOptions([]), { cleanEnvironment: false });
  assert.deepEqual(parseRunnerOptions(["--clean"]), { cleanEnvironment: true });
  assert.throws(() => parseRunnerOptions(["--unknown"]), /Unknown runner option/);
});

test("household timer runner builds only the active arm64 simulator architecture", () => {
  const args = getXcodebuildArgs("/tmp/DerivedData", "OWNER-UDID");

  assert.ok(args.includes("ARCHS=arm64"));
  assert.ok(args.includes("ONLY_ACTIVE_ARCH=YES"));
  assert.deepEqual(
    args.slice(args.indexOf("-destination"), args.indexOf("-destination") + 2),
    ["-destination", "platform=iOS Simulator,id=OWNER-UDID"]
  );
});

test("household timer runner escalates Metro shutdown without hanging", async () => {
  const child = new EventEmitter();
  child.pid = 42;
  child.exitCode = null;
  child.unref = () => {
    child.unrefCalled = true;
  };
  const signals = [];

  await stopProcessGroup(
    child,
    (pid, signal) => {
      signals.push([pid, signal]);
    },
    1
  );

  assert.deepEqual(signals, [
    [-42, "SIGTERM"],
    [-42, "SIGKILL"],
  ]);
  assert.equal(child.unrefCalled, true);
});

test("household timer runner addresses two named simulators independently", () => {
  const simulators = selectNamedSimulators(
    {
      devices: {
        "com.apple.CoreSimulator.SimRuntime.iOS-26-5": [
          { name: "SofiBaby Owner", udid: "OWNER-UDID", isAvailable: true },
          { name: "SofiBaby Member", udid: "MEMBER-UDID", isAvailable: true },
        ],
      },
    },
    "com.apple.CoreSimulator.SimRuntime.iOS-26-5",
    ["SofiBaby Owner", "SofiBaby Member"]
  );

  assert.deepEqual(simulators, [
    { name: "SofiBaby Owner", udid: "OWNER-UDID" },
    { name: "SofiBaby Member", udid: "MEMBER-UDID" },
  ]);
});
test("blocked member stop keeps the morning anchor and selects the completed nap by id", () => {
  const runner = fs.readFileSync(new URL("./run-household-timers.mjs", import.meta.url), "utf8");
  assert.match(runner, /blockedStopSleepId = psql[\s\S]*?ORDER BY ended_at DESC/);
  const nap = runner.slice(runner.indexOf("UPDATE sleep_sessions AS sleep", runner.indexOf("let blockedStopSleepId")), runner.indexOf("const completedWidget"));
  assert.match(nap, /WHERE sleep.id = '\$\{blockedStopSleepId\}'::uuid/);
  assert.match(nap, /WHERE s.id = '\$\{blockedStopSleepId\}'::uuid/);
  assert.doesNotMatch(nap, /caregiver.email|u.email/);
  assert.match(nap, /member-completed-sleep/);
  assert.match(runner, /const expected = `\$\{memberEmail\}:2`/);
  assert.match(runner, /refresh-member-after-member-stop/);
});

test("simultaneous stops exercise blocked direct release for the owner and clean up", () => {
  const runner = fs.readFileSync(new URL("./run-household-timers.mjs", import.meta.url), "utf8");
  const scenario = runner.slice(runner.indexOf('restartApp(owner, "prepare-owner-simultaneous-stop")'), runner.indexOf("function collectDiagnostics"));
  assert.ok(/injectTimerFailure\(status\);\s*try/.test(scenario), "inject before simultaneous stop");
  assert.ok(/verifyDirectReleaseWasBlocked\(status\)/.test(scenario), "prove a direct release was blocked");
  assert.ok(/finally \{\s*removeTimerFailureInjection\(status\)/.test(scenario), "clean injection even on failure");
  assert.ok(/waitForDatabase\(status, SLEEP_ACTIVITY, 3, 0\)/.test(scenario), "prove the lock is removed");
});
