import { generateKeyPairSync } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Handler = (req: Request) => Promise<Response>;
type Row = Record<string, unknown>;

const server = vi.hoisted(() => ({
  handler: undefined as unknown as (req: Request) => Promise<Response>,
  client: undefined as unknown,
}));
vi.mock("https://deno.land/std@0.168.0/http/server.ts", () => ({
  serve: (handler: Handler) => { server.handler = handler; },
}));
vi.mock("https://esm.sh/@supabase/supabase-js@2", () => ({ createClient: () => server.client }));

const PREDICTED_AT = "2026-12-22T11:55:00.123+00:00";
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

/** One baby with a saved prediction, or an older app that saves none, or a database without predictions. */
function fakeDatabase({ kind, oldMethod = false, missing = false }: {
  kind?: "nap" | "bedtime"; oldMethod?: boolean; missing?: boolean;
}) {
  const devices = ["phone", "tablet"];
  let claimed = false;
  let lastNotifiedAt: unknown = null;
  const rpc = async (name: string, args?: Row) => {
    if (name === "get_due_wake_window_reminders") {
      return { error: null, data: oldMethod && lastNotifiedAt === null ? devices.map((device_token) => ({
        baby_id: "baby", baby_name: "Test Baby", device_token, is_sandbox: false, timezone: null,
        wake_window_slots: [{ slotIndex: 0, label: "nap1", durationMinutes: 120 }], last_sleep_ended_at: minutesAgo(121),
        naps_since_night_sleep: 0, has_recent_night_sleep: true, day_start_hour: 6, day_end_hour: 19,
      })) : [] };
    }
    if (missing) return { data: null, error: { code: "PGRST202", message: "Could not find the function" } };
    if (name === "get_due_sleep_prediction_reminders") {
      return { error: null, data: kind && !claimed ? devices.map((device_token) => ({
        baby_id: "baby", baby_name: "Test Baby", kind, predicted_at: PREDICTED_AT, device_token, is_sandbox: false,
      })) : [] };
    }
    expect(args).toEqual({ p_baby_id: "baby", p_predicted_at: PREDICTED_AT });
    const wasClaimed = claimed;
    claimed = name === "claim_sleep_prediction_reminder";
    return { data: !wasClaimed, error: null };
  };
  const update = (table: string, values: Row) => {
    let onlyIfNew = false;
    const run = async () => {
      if (table !== "wake_window_preferences") return { data: [], error: null };
      if (onlyIfNew && lastNotifiedAt !== null) return { data: [], error: null };
      lastNotifiedAt = values.last_notified_at;
      return { data: [{ baby_id: "baby" }], error: null };
    };
    const query = {
      eq: () => query,
      or: (filter: string) => { onlyIfNew = filter.includes("last_notified_at.is.null"); return query; },
      select: () => query,
      then: (ok: (value: unknown) => unknown, fail: (reason: unknown) => unknown) => run().then(ok, fail),
    };
    return query;
  };
  return {
    rpc,
    from: (table: string) => ({
      select: () => ({ in: async () => ({
        data: devices.map((device_token) => ({ device_token, device_type: "ios", language: null })), error: null,
      }) }),
      update: (values: Row) => update(table, values),
    }),
  };
}

describe("check-wake-window-reminders", () => {
  const push = vi.fn<(url: string, init: { body: string }) => Promise<Response>>();
  const runServer = async () => {
    const response = await server.handler(new Request("http://localhost", { headers: { Authorization: "x" } }));
    expect(response.status).toBe(200);
  };
  const sentTo = () => push.mock.calls.map(([url]) => url.split("/").pop()).sort();

  beforeEach(async () => {
    const env: Record<string, string> = {
      SUPABASE_URL: "http://localhost", SUPABASE_SERVICE_ROLE_KEY: "key", APNS_KEY_ID: "key", APNS_TEAM_ID: "team",
      APNS_AUTH_KEY: generateKeyPairSync("ec", { namedCurve: "P-256" })
        .privateKey.export({ type: "pkcs8", format: "pem" }) as string,
    };
    vi.stubGlobal("Deno", { env: { get: (name: string) => env[name] } });
    vi.stubGlobal("fetch", push);
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    push.mockReset().mockImplementation(async () => new Response(null, { status: 200 }));
    await import("../../supabase/functions/check-wake-window-reminders/index");
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it.each([["nap", "Nap Time"], ["bedtime", "Bedtime"]] as const)(
    "sends the saved %s prediction once to every phone of the household when two runs overlap",
    async (kind, title) => {
      server.client = fakeDatabase({ kind });
      await Promise.all([runServer(), runServer()]);
      await runServer();
      expect(sentTo()).toEqual(["phone", "tablet"]);
      const payload = JSON.parse(push.mock.calls[0][1].body);
      expect(payload.aps.alert.title).toBe(title);
      expect(payload).toMatchObject({ type: "wake_window_reminder", babyId: "baby" });
    }
  );

  it.each([
    ["is refused", async () => new Response("{}", { status: 500 })],
    ["cannot connect", async () => { throw new Error("offline"); }],
  ])("tries a prediction again on the next run when every push %s", async (_, failure) => {
    server.client = fakeDatabase({ kind: "nap" });
    push.mockImplementationOnce(failure).mockImplementationOnce(failure);
    await runServer();
    await runServer();
    await runServer();
    expect(sentTo()).toEqual(["phone", "phone", "tablet", "tablet"]);
  });

  it("does not repeat a prediction for the phone that got it when the other phone failed", async () => {
    server.client = fakeDatabase({ kind: "nap" });
    push.mockImplementationOnce(async () => { throw new Error("offline"); });
    await runServer();
    await runServer();
    expect(sentTo()).toEqual(["phone", "tablet"]);
  });

  it.each([["", false], [" and the database has no predictions yet", true]])(
    "keeps the old method for an app that saves no prediction%s",
    async (_, missing) => {
      server.client = fakeDatabase({ oldMethod: true, missing });
      await Promise.all([runServer(), runServer()]);
      await runServer();
      expect(sentTo()).toEqual(["phone", "tablet"]);
    }
  );
});
