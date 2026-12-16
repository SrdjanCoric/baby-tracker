#!/usr/bin/env node

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { clearTimeout, setTimeout } from "node:timers";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import {
  HOUSEHOLD_TIMER_TIMEOUTS,
  SLEEP_ACTIVITY,
  assertHouseholdTimerStopResult,
  assertLocalEndpoint,
  assertMetroProjectRoot,
  assertRemoteSleepCompletion,
  authenticateLocalCaregiver,
  fetchWidgetActivitySnapshot,
  primeMetroBundle,
  getLocalApiRecoveryAction,
  getXcodebuildArgs,
  parseRunnerOptions,
  reconcileWatchTimerProbe,
  runConcurrentTimerStops,
  selectNamedSimulators,
  stopProcessGroup,
  watchTimerFingerprint,
} from "./lib/household-runner.mjs";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectDir = path.resolve(scriptDir, "../..");
const runId = new Date()
  .toISOString()
  .replaceAll(":", "-")
  .replaceAll(".", "-");
const artifactDir = path.join(
  projectDir,
  "e2e",
  "artifacts",
  "household-timers",
  runId
);
const flowDir = path.join(projectDir, "e2e", "flows", "household-timers");
const ownerEmail = "e2e-owner@test.local";
const memberEmail = "e2e-member@test.local";
const primaryBabyId = "00000000-0000-0000-0001-000000000001";
const appId = "com.sofibaby.app";
const localApiContainer = "supabase_kong_baby-tracker";
const { cleanEnvironment } = parseRunnerOptions(process.argv.slice(2));

let simulators = [];
let metro;
let metroLogFd;
let cleanupFailed = false;
let failed = false;

fs.mkdirSync(artifactDir, { recursive: true });
process.chdir(projectDir);

function quote(value) {
  return `'${String(value).replaceAll("'", `'\\''`)}'`;
}

function run(command, args, label, options = {}) {
  const logPath = path.join(artifactDir, `${label}.log`);
  const shellCommand = [command, ...args].map(quote).join(" ");
  const result = spawnSync(
    "bash",
    ["-o", "pipefail", "-c", `${shellCommand} 2>&1 | tee ${quote(logPath)}`],
    {
      cwd: projectDir,
      env: { ...process.env, ...options.env },
      stdio: "inherit",
      timeout: options.timeout,
    }
  );

  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0 && !options.allowFailure) {
    throw new Error(`${label} failed with exit code ${result.status}`);
  }
  return result;
}

function capture(command, args, label, options = {}) {
  const result = spawnSync(command, args, {
    cwd: projectDir,
    env: { ...process.env, ...options.env },
    encoding: "utf8",
    timeout: options.timeout,
    maxBuffer: options.maxBuffer ?? 50 * 1024 * 1024,
  });
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  fs.writeFileSync(path.join(artifactDir, `${label}.log`), output);
  if (result.error && !options.allowFailure) throw result.error;
  if (result.status !== 0 && !options.allowFailure) {
    throw new Error(
      `${label} failed with exit code ${result.status}: ${output.trim()}`
    );
  }
  return result.stdout ?? "";
}

function requireCommand(command) {
  const result = spawnSync("bash", ["-lc", `command -v ${quote(command)}`], {
    encoding: "utf8",
  });
  if (result.status !== 0) {
    throw new Error(`Missing required command: ${command}`);
  }
}

function readSupabaseStatus() {
  const status = JSON.parse(
    capture(
      "npx",
      ["supabase", "status", "--output", "json"],
      "supabase-status"
    )
  );
  assertLocalEndpoint(status.API_URL, "Supabase API");
  assertLocalEndpoint(status.DB_URL, "Supabase database");
  return status;
}

function findRuntime() {
  const output = JSON.parse(
    capture(
      "xcrun",
      ["simctl", "list", "runtimes", "--json"],
      "simulator-runtimes"
    )
  );
  const runtimes = output.runtimes
    .filter(
      (runtime) =>
        runtime.isAvailable !== false &&
        // General iOS runtimes only. A runtime made for one device model
        // (identifier ending in that model, such as "-iPhone19-4") cannot
        // create the iPhone simulators this suite uses.
        /SimRuntime\.iOS(-\d+)+$/.test(runtime.identifier)
    )
    .sort((a, b) =>
      a.version.localeCompare(b.version, undefined, { numeric: true })
    );
  const runtime = runtimes.at(-1);
  if (!runtime)
    throw new Error("No available iOS Simulator runtime is installed");
  return runtime;
}

function findDeviceType() {
  const output = JSON.parse(
    capture(
      "xcrun",
      ["simctl", "list", "devicetypes", "--json"],
      "simulator-device-types"
    )
  );
  const preferred = output.devicetypes.find(
    (type) => type.name === "iPhone 17 Pro"
  );
  const fallback = output.devicetypes.find(
    (type) => type.name.startsWith("iPhone") && !type.name.includes("SE")
  );
  const deviceType = preferred ?? fallback;
  if (!deviceType)
    throw new Error("No iPhone Simulator device type is installed");
  return deviceType.identifier;
}

function ensureSimulators(runtimeIdentifier) {
  const names = ["SofiBaby Owner", "SofiBaby Member"];
  const deviceType = findDeviceType();
  let devices = JSON.parse(
    capture(
      "xcrun",
      ["simctl", "list", "devices", "--json"],
      "simulator-devices-before"
    )
  );
  const runtimeDevices = devices.devices?.[runtimeIdentifier] ?? [];

  for (const name of names) {
    if (
      !runtimeDevices.some(
        (device) => device.name === name && device.isAvailable !== false
      )
    ) {
      run(
        "xcrun",
        ["simctl", "create", name, deviceType, runtimeIdentifier],
        `create-${name.toLowerCase().replaceAll(" ", "-")}`
      );
    }
  }

  devices = JSON.parse(
    capture(
      "xcrun",
      ["simctl", "list", "devices", "--json"],
      "simulator-devices-after"
    )
  );
  simulators = selectNamedSimulators(devices, runtimeIdentifier, names);

  for (const simulator of simulators) {
    const state = devices.devices[runtimeIdentifier].find(
      (device) => device.udid === simulator.udid
    )?.state;
    if (state !== "Booted") {
      run(
        "xcrun",
        ["simctl", "boot", simulator.udid],
        `boot-${simulator.name.toLowerCase().replaceAll(" ", "-")}`
      );
    }
    run(
      "xcrun",
      ["simctl", "bootstatus", simulator.udid, "-b"],
      `bootstatus-${simulator.name.toLowerCase().replaceAll(" ", "-")}`
    );
    run(
      "xcrun",
      [
        "simctl",
        "spawn",
        simulator.udid,
        "defaults",
        "write",
        "NSGlobalDomain",
        "AppleLanguages",
        "-array",
        "en",
      ],
      `language-${simulator.name.toLowerCase().replaceAll(" ", "-")}`
    );
    run(
      "xcrun",
      [
        "simctl",
        "spawn",
        simulator.udid,
        "defaults",
        "write",
        "NSGlobalDomain",
        "AppleLocale",
        "en_US",
      ],
      `locale-${simulator.name.toLowerCase().replaceAll(" ", "-")}`
    );
  }
}

function reinstallExistingAppForReuse() {
  const installedAppPath = capture(
    "xcrun",
    ["simctl", "get_app_container", simulators[0].udid, appId, "app"],
    "reuse-installed-app"
  ).trim();
  if (!installedAppPath.endsWith(".app")) {
    throw new Error(
      "Reuse mode requires the E2E app to be installed on SofiBaby Owner"
    );
  }

  const reusableAppPath = path.join(artifactDir, "ReusedSofiBaby.app");
  fs.cpSync(installedAppPath, reusableAppPath, { recursive: true });
  for (const simulator of simulators) {
    capture(
      "xcrun",
      ["simctl", "terminate", simulator.udid, appId],
      `reuse-terminate-${simulator.name.toLowerCase().replaceAll(" ", "-")}`,
      { allowFailure: true, timeout: 30_000 }
    );
    run(
      "xcrun",
      ["simctl", "uninstall", simulator.udid, appId],
      `reuse-uninstall-${simulator.name.toLowerCase().replaceAll(" ", "-")}`
    );
    run(
      "xcrun",
      ["simctl", "install", simulator.udid, reusableAppPath],
      `reuse-install-${simulator.name.toLowerCase().replaceAll(" ", "-")}`
    );
  }
  fs.rmSync(reusableAppPath, { recursive: true, force: true });
}

function findBuiltApp(derivedDataPath) {
  const productDir = path.join(
    derivedDataPath,
    "Build",
    "Products",
    "Debug-iphonesimulator"
  );
  const appName = fs
    .readdirSync(productDir)
    .find(
      (entry) =>
        entry.endsWith(".app") &&
        !entry.includes("Watch") &&
        !entry.includes("Widget")
    );
  if (!appName)
    throw new Error(`No simulator app was produced in ${productDir}`);
  return path.join(productDir, appName);
}

async function waitForMetro() {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    if (metro.exitCode !== null)
      throw new Error(`Metro exited with code ${metro.exitCode}`);
    try {
      const response = await fetch("http://127.0.0.1:8081/status");
      if ((await response.text()).includes("packager-status:running")) return;
    } catch {
      // Metro is still starting.
    }
    await delay(1000);
  }
  throw new Error("Metro did not become ready within 120 seconds");
}

async function isMetroRunning() {
  try {
    const response = await fetch("http://127.0.0.1:8081/status");
    return (await response.text()).includes("packager-status:running");
  } catch {
    return false;
  }
}

async function stopExistingMetro() {
  if (!(await isMetroRunning())) return;

  const manifest = await (await fetch("http://127.0.0.1:8081")).json();
  assertMetroProjectRoot(
    manifest.extra?.expoClient?._internal?.projectRoot,
    projectDir
  );
  const listenerPid = capture(
    "lsof",
    ["-tiTCP:8081", "-sTCP:LISTEN"],
    "existing-metro-listener"
  ).trim();
  const processGroupId = capture(
    "ps",
    ["-o", "pgid=", "-p", listenerPid],
    "existing-metro-process-group"
  ).trim();

  process.kill(-Number(processGroupId), "SIGTERM");
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (!(await isMetroRunning())) return;
    await delay(100);
  }
  process.kill(-Number(processGroupId), "SIGKILL");
}

async function startMetro(env) {
  metroLogFd = fs.openSync(path.join(artifactDir, "metro.log"), "a");
  metro = spawn(
    "npx",
    ["expo", "start", "--dev-client", "--port", "8081", "--clear"],
    {
      cwd: projectDir,
      env: { ...process.env, ...env, CI: "1" },
      detached: true,
      stdio: ["ignore", metroLogFd, metroLogFd],
    }
  );
  await waitForMetro();
  console.log("Priming the cold Metro bundle before launching the app...");
  await primeMetroBundle({
    appId,
    signal: globalThis.AbortSignal.timeout(
      HOUSEHOLD_TIMER_TIMEOUTS.metroBundleMs
    ),
  });
  console.log("Metro bundle is ready.");
}

function maestro(simulator, relativeFlow, variables = {}) {
  if (relativeFlow !== "login.yaml") {
    capture(
      "xcrun",
      ["simctl", "launch", simulator.udid, appId],
      `foreground-${simulator.name.toLowerCase().replaceAll(" ", "-")}-${Date.now()}`,
      { timeout: 30_000 }
    );
  }

  const outputDir = path.join(
    artifactDir,
    "maestro",
    `${simulator.name.replaceAll(" ", "-")}-${path.basename(relativeFlow, ".yaml")}-${Date.now()}`
  );
  const environmentArgs = Object.entries(variables).flatMap(([key, value]) => [
    "-e",
    `${key}=${value}`,
  ]);
  run(
    "maestro",
    [
      "--device",
      simulator.udid,
      "test",
      "--test-output-dir",
      outputDir,
      ...environmentArgs,
      path.join(flowDir, relativeFlow),
    ],
    `maestro-${simulator.name.toLowerCase().replaceAll(" ", "-")}-${path.basename(relativeFlow, ".yaml")}-${Date.now()}`,
    {
      env: {
        MAESTRO_DRIVER_STARTUP_TIMEOUT: String(
          HOUSEHOLD_TIMER_TIMEOUTS.maestroDriverStartupMs
        ),
      },
      timeout: HOUSEHOLD_TIMER_TIMEOUTS.maestroCommandMs,
    }
  );
}

function maestroAsync(simulator, relativeFlow, variables = {}) {
  const timestamp = Date.now();
  const flowName = path.basename(relativeFlow, ".yaml");
  const simulatorSlug = simulator.name.toLowerCase().replaceAll(" ", "-");
  const outputDir = path.join(
    artifactDir,
    "maestro",
    `${simulator.name.replaceAll(" ", "-")}-${flowName}-${timestamp}`
  );
  const environmentArgs = Object.entries(variables).flatMap(([key, value]) => [
    "-e",
    `${key}=${value}`,
  ]);
  const logFd = fs.openSync(
    path.join(artifactDir, `maestro-${simulatorSlug}-${flowName}-${timestamp}.log`),
    "w"
  );

  return new Promise((resolve, reject) => {
    const child = spawn(
      "maestro",
      [
        "--device",
        simulator.udid,
        "test",
        "--test-output-dir",
        outputDir,
        ...environmentArgs,
        path.join(flowDir, relativeFlow),
      ],
      {
        cwd: projectDir,
        env: {
          ...process.env,
          MAESTRO_DRIVER_STARTUP_TIMEOUT: String(
            HOUSEHOLD_TIMER_TIMEOUTS.maestroDriverStartupMs
          ),
        },
        stdio: ["ignore", logFd, logFd],
      }
    );
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(new Error(`${flowName} timed out on ${simulator.name}`));
    }, HOUSEHOLD_TIMER_TIMEOUTS.maestroCommandMs);
    child.once("error", error => {
      clearTimeout(timer);
      fs.closeSync(logFd);
      reject(error);
    });
    child.once("exit", code => {
      clearTimeout(timer);
      fs.closeSync(logFd);
      if (code === 0) resolve();
      else reject(new Error(`${flowName} failed on ${simulator.name} with exit code ${code}`));
    });
  });
}

function psql(status, sql, label, options = {}) {
  return capture(
    "psql",
    [status.DB_URL, "-v", "ON_ERROR_STOP=1", "-Atqc", sql],
    label,
    options
  ).trim();
}

function getMiddaySnapshotTimezone(status) {
  return psql(
    status,
    `
      SELECT name
      FROM pg_catalog.pg_timezone_names
      WHERE EXTRACT(HOUR FROM pg_catalog.now() AT TIME ZONE name) = 12
        AND name NOT LIKE 'posix/%'
        AND name NOT LIKE 'right/%'
      ORDER BY name
      LIMIT 1;
    `,
    "select-widget-snapshot-timezone"
  );
}

function resetScenarioData(status) {
  psql(
    status,
    `
      DELETE FROM active_timers
      WHERE baby_id = '${primaryBabyId}'::uuid
        AND activity_type = '${SLEEP_ACTIVITY.lockType}';
      DELETE FROM sleep_sessions
      WHERE baby_id = '${primaryBabyId}'::uuid;
      INSERT INTO wake_window_preferences (
        baby_id, enabled, nap_count, wake_window_slots, source,
        day_start_hour, day_end_hour, nap_continuation_minutes, timezone
      ) VALUES (
        '${primaryBabyId}'::uuid,
        true,
        2,
        '[{"slotIndex":0,"label":"First","durationMinutes":90},{"slotIndex":1,"label":"Second","durationMinutes":120},{"slotIndex":2,"label":"Third","durationMinutes":150}]'::jsonb,
        'custom',
        0,
        23,
        0,
        'UTC'
      )
      ON CONFLICT (baby_id) DO UPDATE SET
        enabled = EXCLUDED.enabled,
        nap_count = EXCLUDED.nap_count,
        wake_window_slots = EXCLUDED.wake_window_slots,
        source = EXCLUDED.source,
        day_start_hour = EXCLUDED.day_start_hour,
        day_end_hour = EXCLUDED.day_end_hour,
        nap_continuation_minutes = EXCLUDED.nap_continuation_minutes,
        timezone = EXCLUDED.timezone;
    `,
    "reset-household-scenarios"
  );
}

async function waitForDatabase(
  status,
  activity,
  expectedActivities,
  expectedLocks
) {
  const deadline = Date.now() + 60_000;
  let lastResult = "";
  while (Date.now() < deadline) {
    lastResult = psql(
      status,
      `
        SELECT
          (SELECT count(*) FROM ${activity.table} WHERE baby_id = '${primaryBabyId}'::uuid AND deleted = false),
          (SELECT count(*) FROM active_timers WHERE baby_id = '${primaryBabyId}'::uuid AND activity_type = '${activity.lockType}');
      `,
      `database-poll-${activity.key}-${Date.now()}`,
      { allowFailure: true }
    );
    if (lastResult === `${expectedActivities}|${expectedLocks}`) return;
    await delay(1000);
  }
  throw new Error(
    `Database did not converge for ${activity.key}; expected ${expectedActivities}|${expectedLocks}, received ${lastResult}`
  );
}

async function waitForTimerPause(status, expectedPaused) {
  const deadline = Date.now() + 60_000;
  let lastResult = "";
  while (Date.now() < deadline) {
    lastResult = psql(
      status,
      `
        SELECT COALESCE((timer_data->>'isPaused')::boolean, false)
        FROM active_timers
        WHERE baby_id = '${primaryBabyId}'::uuid
          AND activity_type = '${SLEEP_ACTIVITY.lockType}';
      `,
      `database-poll-sleep-pause-${Date.now()}`,
      { allowFailure: true }
    );
    // psql's unaligned boolean output is `t`/`f`, not JavaScript's `true`/`false`.
    if (lastResult === (expectedPaused ? "t" : "f")) return;
    await delay(1000);
  }
  throw new Error(
    `Database did not reflect sleep paused=${expectedPaused}; received ${lastResult || "none"}`
  );
}

function verifyHouseholdTimerStop(status, expectedCount, expectedLoggedBy) {
  const result = psql(
    status,
    `
      SELECT
        count(*) || '|' || count(DISTINCT sleep.id) || '|' ||
        COALESCE(string_agg(caregiver.email, ',' ORDER BY caregiver.email), '')
      FROM sleep_sessions AS sleep
      JOIN users AS caregiver ON caregiver.id = sleep.logged_by
      WHERE sleep.baby_id = '${primaryBabyId}'::uuid
        AND sleep.deleted = false;
    `,
    `verify-household-stop-${expectedCount}-${Date.now()}`
  );
  assertHouseholdTimerStopResult(result, { expectedCount, expectedLoggedBy });
}

function verifyCaregiverCompletions(status) {
  const result = psql(
    status,
    `
      SELECT string_agg(email || ':' || completion_count, ',' ORDER BY email)
      FROM (
        SELECT u.email, count(*) AS completion_count
        FROM ${SLEEP_ACTIVITY.table} a
        JOIN users u ON u.id = a.logged_by
        WHERE a.baby_id = '${primaryBabyId}'::uuid
          AND a.deleted = false
          AND u.email IN ('${ownerEmail}', '${memberEmail}')
        GROUP BY u.email
      ) completions;
    `,
    "verify-sleep-caregivers"
  );
  const expected = `${memberEmail}:2`;
  if (result !== expected) {
    throw new Error(
      `Expected exactly two sleep completions from the member; received ${result || "none"}`
    );
  }
}

function ensureLocalApiIsRunning() {
  const state = JSON.parse(capture(
    "docker",
    ["inspect", "--format", "{{json .State}}", localApiContainer],
    `inspect-local-supabase-api-${Date.now()}`,
    { timeout: 30_000 }
  ));
  const action = getLocalApiRecoveryAction(state.Status, state.Paused === true);
  if (!action) return;

  run(
    "docker",
    [action, localApiContainer],
    `${action}-local-supabase-api-${Date.now()}`,
    { timeout: 30_000 }
  );
}

function disconnectLocalApi() {
  run(
    "docker",
    ["stop", "--timeout", "10", localApiContainer],
    `stop-local-supabase-api-${Date.now()}`,
    { timeout: 30_000 }
  );
}

async function reconnectLocalApi(status) {
  ensureLocalApiIsRunning();
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${status.API_URL}/auth/v1/health`);
      if (response.ok) return;
    } catch {
      // The local API container is still starting.
    }
    await delay(250);
  }
  throw new Error("Local Supabase API did not recover within 30 seconds");
}

function restartApp(simulator, label) {
  capture(
    "xcrun",
    ["simctl", "terminate", simulator.udid, appId],
    `${label}-terminate-${Date.now()}`,
    { allowFailure: true, timeout: 30_000 }
  );
  capture(
    "xcrun",
    ["simctl", "launch", simulator.udid, appId, "-e2eMode", "true"],
    `${label}-launch-${Date.now()}`,
    { timeout: 30_000 }
  );
}

function removeTimerFailureInjection(status) {
  psql(status, `
    DROP TRIGGER IF EXISTS e2e_block_direct_release ON public.active_timers;
    DROP TRIGGER IF EXISTS e2e_delay_sleep_completion ON public.sleep_sessions;
    DROP FUNCTION IF EXISTS public.e2e_block_direct_release();
    DROP FUNCTION IF EXISTS public.e2e_delay_sleep_completion();
    DROP SEQUENCE IF EXISTS public.e2e_blocked_release_count;
  `, "remove-direct-release-failure");
}

function injectTimerFailure(status) {
  psql(status, `
    CREATE SEQUENCE public.e2e_blocked_release_count;
    CREATE FUNCTION public.e2e_block_direct_release() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF current_user = 'authenticated' THEN
        PERFORM nextval('public.e2e_blocked_release_count');
        RAISE EXCEPTION 'E2E direct timer release blocked';
      END IF;
      RETURN OLD;
    END $$;
    GRANT USAGE ON SEQUENCE public.e2e_blocked_release_count TO authenticated;
    CREATE TRIGGER e2e_block_direct_release BEFORE DELETE ON public.active_timers
      FOR EACH ROW EXECUTE FUNCTION public.e2e_block_direct_release();
    CREATE FUNCTION public.e2e_delay_sleep_completion() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      PERFORM pg_sleep(3);
      RETURN NEW;
    END $$;
    CREATE TRIGGER e2e_delay_sleep_completion BEFORE INSERT ON public.sleep_sessions
      FOR EACH ROW EXECUTE FUNCTION public.e2e_delay_sleep_completion();
  `, "inject-direct-release-failure");
}

function verifyDirectReleaseWasBlocked(status) {
  const directReleaseWasBlocked = psql(
    status,
    "SELECT is_called FROM public.e2e_blocked_release_count",
    "verify-direct-release-was-blocked"
  );
  if (directReleaseWasBlocked !== "t") {
    throw new Error("The direct-release failure scenario did not exercise the blocked delete");
  }
}

async function runSleepHandoff(status, owner, member) {
  console.log("\n=== sleep: offline reconnect and two-caregiver household handoff ===");
  const snapshotTimezone = getMiddaySnapshotTimezone(status);
  const sqlSnapshotTimezone = snapshotTimezone.replaceAll("'", "''");

  disconnectLocalApi();
  try {
    maestro(owner, "start/sleep.yaml");
    await waitForDatabase(status, SLEEP_ACTIVITY, 0, 0);
  } finally {
    await reconnectLocalApi(status);
  }

  restartApp(owner, "restart-offline-owner");
  maestro(owner, "assert-owned.yaml");
  await waitForDatabase(status, SLEEP_ACTIVITY, 0, 1);
  restartApp(member, "restart-offline-member");
  maestro(member, "assert-locked.yaml", {
    ACTIVITY_CARD: SLEEP_ACTIVITY.card,
    LOCK_STATE: "locked-active",
  });
  await waitForDatabase(status, SLEEP_ACTIVITY, 0, 1);

  maestro(member, "remote/toggle-sleep-pause.yaml", {
    FROM_LOCK_STATE: "locked-active",
    TO_LOCK_STATE: "locked-paused",
  });
  await waitForTimerPause(status, true);
  restartApp(owner, "refresh-owner-after-member-pause");
  maestro(owner, "assert-owned.yaml");
  maestro(member, "remote/toggle-sleep-pause.yaml", {
    FROM_LOCK_STATE: "locked-paused",
    TO_LOCK_STATE: "locked-active",
  });
  await waitForTimerPause(status, false);

  maestro(member, "stop/dashboard-sleep.yaml", {
    CARD_STATE: "locked-active",
  });
  await waitForDatabase(status, SLEEP_ACTIVITY, 1, 0);
  verifyHouseholdTimerStop(status, 1, memberEmail);
  psql(
    status,
    `
      WITH bounds AS (
        SELECT pg_catalog.date_trunc(
          'day',
          pg_catalog.now() AT TIME ZONE '${sqlSnapshotTimezone}'
        ) AT TIME ZONE '${sqlSnapshotTimezone}' AS day_start
      )
      UPDATE sleep_sessions AS sleep
      SET
        type = 'night',
        started_at = bounds.day_start - INTERVAL '4 hours',
        ended_at = bounds.day_start,
        duration_seconds = 14400,
        morning_classification = 'automatic',
        morning_classification_version = 1
      FROM bounds, users AS caregiver
      WHERE sleep.baby_id = '${primaryBabyId}'::uuid
        AND sleep.logged_by = caregiver.id
        AND caregiver.email = '${memberEmail}';
    `,
    "prepare-widget-morning-anchor"
  );
  restartApp(owner, "refresh-owner-after-member-stop");
  maestro(owner, "assert-unlocked.yaml", {
    ACTIVITY_CARD: SLEEP_ACTIVITY.card,
  });

  maestro(owner, "start/sleep.yaml");
  await waitForDatabase(status, SLEEP_ACTIVITY, 1, 1);
  const ownerAccessToken = await authenticateLocalCaregiver({
    apiUrl: status.API_URL,
    anonKey: status.ANON_KEY,
    email: ownerEmail,
    password: "testpassword123",
  });
  const runningWidget = await fetchWidgetActivitySnapshot({
    apiUrl: status.API_URL,
    anonKey: status.ANON_KEY,
    accessToken: ownerAccessToken,
    babyId: primaryBabyId,
    timezone: snapshotTimezone,
  });
  restartApp(member, "refresh-member-after-owner-start");
  maestro(member, "assert-locked.yaml", {
    ACTIVITY_CARD: SLEEP_ACTIVITY.card,
    LOCK_STATE: "locked-active",
  });

  maestro(member, "assert-sleep-prediction-running.yaml");
  capture(
    "xcrun",
    ["simctl", "launch", owner.udid, "com.apple.Preferences"],
    "background-owner-before-member-stop"
  );
  injectTimerFailure(status);
  let blockedStopSleepId;
  try {
    maestro(member, "stop/dashboard-sleep.yaml", { CARD_STATE: "locked-active" });
    await waitForDatabase(status, SLEEP_ACTIVITY, 2, 0);
    blockedStopSleepId = psql(status, `
      SELECT id FROM sleep_sessions
      WHERE baby_id = '${primaryBabyId}'::uuid AND deleted = false
      ORDER BY ended_at DESC LIMIT 1;
    `, "member-blocked-stop-sleep-id");
    verifyHouseholdTimerStop(status, 2, `${memberEmail},${memberEmail}`);
    verifyDirectReleaseWasBlocked(status);
    capture(
      "xcrun",
      ["simctl", "launch", owner.udid, appId],
      "foreground-owner-after-member-stop"
    );
    maestro(owner, "assert-sleep-prediction-stopped.yaml");
    maestro(owner, "assert-unlocked.yaml", { ACTIVITY_CARD: SLEEP_ACTIVITY.card });
  } finally {
    removeTimerFailureInjection(status);
  }
  psql(
    status,
    `
      UPDATE sleep_sessions AS sleep
      SET
        type = 'nap',
        started_at = sleep.ended_at - INTERVAL '20 minutes',
        duration_seconds = 1200,
        morning_classification = 'automatic',
        morning_classification_version = 1
      WHERE sleep.id = '${blockedStopSleepId}'::uuid;
    `,
    "prepare-widget-completed-nap"
  );
  const completedSleep = JSON.parse(psql(
    status,
    `
      SELECT pg_catalog.json_build_object(
        'startedAt', pg_catalog.to_char(s.started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'endedAt', pg_catalog.to_char(s.ended_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'durationMinutes', pg_catalog.floor(s.duration_seconds / 60.0)::integer,
        'sleepType', s.type
      )::text
      FROM sleep_sessions s
      WHERE s.id = '${blockedStopSleepId}'::uuid;
    `,
    "member-completed-sleep"
  ));
  const completedWidget = await fetchWidgetActivitySnapshot({
    apiUrl: status.API_URL,
    anonKey: status.ANON_KEY,
    accessToken: ownerAccessToken,
    babyId: primaryBabyId,
    timezone: snapshotTimezone,
  });
  assertRemoteSleepCompletion({
    runningSnapshot: runningWidget.snapshot,
    completedSnapshot: completedWidget.snapshot,
    completedSleep,
  });
  const completedWatchFingerprint = watchTimerFingerprint(completedWidget.snapshot.activeTimers);
  const baseAfterFailedWatchFetch = reconcileWatchTimerProbe({
    base: runningWidget.snapshot,
    fingerprint: completedWatchFingerprint,
    fullSummary: null,
  });
  if (baseAfterFailedWatchFetch !== runningWidget.snapshot) {
    throw new Error("Watch installed timer-only probe state after a forced full-summary failure");
  }
  const acceptedWatchBase = reconcileWatchTimerProbe({
    base: runningWidget.snapshot,
    fingerprint: completedWatchFingerprint,
    fullSummary: completedWidget.snapshot,
  });
  assertRemoteSleepCompletion({
    runningSnapshot: runningWidget.snapshot,
    completedSnapshot: acceptedWatchBase,
    completedSleep,
  });
  verifyCaregiverCompletions(status);
  restartApp(member, "refresh-member-after-member-stop");
  maestro(member, "assert-unlocked.yaml", {
    ACTIVITY_CARD: SLEEP_ACTIVITY.card,
  });

  maestro(owner, "start/sleep.yaml");
  await waitForDatabase(status, SLEEP_ACTIVITY, 2, 1);
  restartApp(owner, "prepare-owner-simultaneous-stop");
  maestro(owner, "assert-owned.yaml");
  restartApp(member, "prepare-member-simultaneous-stop");
  maestro(member, "assert-locked.yaml", {
    ACTIVITY_CARD: SLEEP_ACTIVITY.card,
    LOCK_STATE: "locked-active",
  });
  injectTimerFailure(status);
  try {
    await runConcurrentTimerStops([
      () => maestroAsync(owner, "stop/dashboard-sleep.yaml", {
        CARD_STATE: "own-active",
      }),
      () => maestroAsync(member, "stop/dashboard-sleep.yaml", {
        CARD_STATE: "locked-active",
      }),
    ]);
    await waitForDatabase(status, SLEEP_ACTIVITY, 3, 0);
    verifyHouseholdTimerStop(status, 3);
    verifyDirectReleaseWasBlocked(status);
  } finally {
    removeTimerFailureInjection(status);
  }
  restartApp(owner, "verify-owner-after-simultaneous-stop");
  maestro(owner, "assert-unlocked.yaml", {
    ACTIVITY_CARD: SLEEP_ACTIVITY.card,
  });
  restartApp(member, "verify-member-after-simultaneous-stop");
  maestro(member, "assert-unlocked.yaml", {
    ACTIVITY_CARD: SLEEP_ACTIVITY.card,
  });
}

function collectDiagnostics(status) {
  for (const simulator of simulators) {
    const slug = simulator.name.toLowerCase().replaceAll(" ", "-");
    capture(
      "xcrun",
      [
        "simctl",
        "io",
        simulator.udid,
        "screenshot",
        path.join(artifactDir, `${slug}.png`),
      ],
      `screenshot-${slug}`,
      { allowFailure: true }
    );
    capture(
      "xcrun",
      [
        "simctl",
        "spawn",
        simulator.udid,
        "log",
        "show",
        "--last",
        "20m",
        "--style",
        "compact",
        "--predicate",
        'process == "SofiBabyTracker"',
      ],
      `device-log-${slug}`,
      { allowFailure: true, timeout: 60_000 }
    );
  }
  if (status?.DB_URL) {
    capture(
      "psql",
      [
        status.DB_URL,
        "-c",
        "TABLE active_timers; SELECT id, baby_id, logged_by, deleted, created_at FROM sleep_sessions ORDER BY created_at;",
      ],
      "database-diagnostics",
      { allowFailure: true }
    );
  }
  capture(
    "docker",
    ["logs", "--tail", "500", localApiContainer],
    "supabase-api-diagnostics",
    { allowFailure: true }
  );
}

async function cleanup() {
  try {
    ensureLocalApiIsRunning();
  } catch {
    cleanupFailed = true;
  }
  await stopProcessGroup(metro);
  if (metroLogFd !== undefined) {
    fs.closeSync(metroLogFd);
    metroLogFd = undefined;
  }
  if (!cleanEnvironment) {
    fs.writeFileSync(
      path.join(artifactDir, "cleanup.log"),
      "Metro stopped. Installed E2E apps, simulators, and local fixtures were retained for the next fast run.\n"
    );
    return;
  }

  for (const simulator of simulators) {
    capture(
      "xcrun",
      ["simctl", "terminate", simulator.udid, appId],
      `cleanup-terminate-${simulator.name}`,
      { allowFailure: true, timeout: 30_000 }
    );
    try {
      run(
        "xcrun",
        ["simctl", "shutdown", simulator.udid],
        `cleanup-shutdown-${simulator.name}`,
        { timeout: 30_000 }
      );
    } catch {
      cleanupFailed = true;
    }
  }
  const result = spawnSync("npm", ["run", "e2e:cleanup"], {
    cwd: projectDir,
    encoding: "utf8",
    timeout: 60_000,
  });
  fs.writeFileSync(
    path.join(artifactDir, "cleanup.log"),
    `${result.stdout ?? ""}${result.stderr ?? ""}`
  );
  if (result.error || result.status !== 0) cleanupFailed = true;
}

async function main() {
  let status;
  try {
    const requiredCommands = cleanEnvironment
      ? [
          "docker",
          "jq",
          "lsof",
          "maestro",
          "npx",
          "ps",
          "npm",
          "pod",
          "psql",
          "ruby",
          "xcodebuild",
          "xcrun",
        ]
      : ["docker", "lsof", "maestro", "npx", "ps", "psql", "xcrun"];
    for (const command of requiredCommands) requireCommand(command);

    if (cleanEnvironment) {
      run("npm", ["ci"], "npm-ci", { timeout: 1_200_000 });
      run("npx", ["supabase", "start"], "supabase-start", {
        timeout: 1_200_000,
      });
      ensureLocalApiIsRunning();
      status = readSupabaseStatus();
      run(
        "npx",
        ["supabase", "db", "reset", "--no-seed"],
        "supabase-reset",
        { timeout: 1_200_000 }
      );
      run("node", ["scripts/apply-migrations.mjs"], "apply-migrations", {
        timeout: 1_200_000,
      });
      run("npm", ["run", "e2e:seed"], "seed-fixtures", {
        timeout: 180_000,
      });
    }

    ensureLocalApiIsRunning();
    status = readSupabaseStatus();
    removeTimerFailureInjection(status);
    const runtime = findRuntime();
    ensureSimulators(runtime.identifier);
    if (!cleanEnvironment) reinstallExistingAppForReuse();
    resetScenarioData(status);

    const localEnv = {
      SOFIBABY_E2E_LOCAL_ENV: "1",
      EXPO_PUBLIC_SUPABASE_URL: status.API_URL,
      EXPO_PUBLIC_SUPABASE_ANON_KEY: status.ANON_KEY,
      EXPO_PUBLIC_E2E_TIMER_MINIMUM_SECONDS: "0",
    };
    if (cleanEnvironment) {
      run(
        "npx",
        ["expo", "prebuild", "--platform", "ios", "--clean"],
        "expo-prebuild",
        { env: localEnv, timeout: 1_200_000 }
      );
      run(
        "ruby",
        ["e2e/scripts/prepare-ios-project.rb"],
        "prepare-ios-project"
      );
      const derivedDataPath = path.join(artifactDir, "DerivedData");
      run(
        "xcodebuild",
        getXcodebuildArgs(derivedDataPath, simulators[0].udid),
        "xcodebuild",
        { env: localEnv, timeout: HOUSEHOLD_TIMER_TIMEOUTS.xcodeBuildMs }
      );
      const appPath = findBuiltApp(derivedDataPath);
      for (const simulator of simulators) {
        run(
          "xcrun",
          ["simctl", "install", simulator.udid, appPath],
          `install-${simulator.name.toLowerCase().replaceAll(" ", "-")}`
        );
      }
    }
    await stopExistingMetro();
    await startMetro(localEnv);

    const [owner, member] = simulators;
    maestro(owner, "login.yaml", { E2E_EMAIL: ownerEmail });
    maestro(member, "login.yaml", { E2E_EMAIL: memberEmail });

    await runSleepHandoff(status, owner, member);
    maestro(owner, "date-picker.yaml");

    console.log(
      `\nHousehold timer suite passed. Artifacts: ${path.relative(projectDir, artifactDir)}`
    );
  } catch (error) {
    failed = true;
    console.error(
      `\nHousehold timer suite failed: ${error instanceof Error ? error.message : String(error)}`
    );
    if (error instanceof Error && error.cause) {
      console.error(`Cause: ${String(error.cause)}`);
      console.error(error.stack);
    }
    collectDiagnostics(status);
  } finally {
    await cleanup();
  }

  if (failed || cleanupFailed) {
    console.error(`Diagnostics: ${path.relative(projectDir, artifactDir)}`);
    process.exitCode = 1;
  }
}

await main();
