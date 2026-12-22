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

const FED_AT = "2026-12-22T11:55:00.123456+00:00";

/** The one settings row, its devices, and the few database calls the function makes. */
function fakeDatabase(devices: string[]) {
  const row: Row = { last_notified_fed_at: null, last_notified_at: null };
  const due = () => row.last_notified_fed_at === FED_AT ? [] : devices.map((device_token) => ({
    user_id: "user", baby_id: "baby", interval_hours: 3, baby_name: "Test Baby",
    last_fed_at: FED_AT, device_token, is_sandbox: false,
  }));
  const update = (table: string, values: Row) => {
    const filters: string[] = [];
    const run = async () => {
      if (table !== "feeding_reminder_preferences") return { data: [], error: null };
      const claiming = filters.some((f) => f.includes("last_notified_fed_at.is.null"));
      if (claiming && row.last_notified_fed_at !== null) return { data: [], error: null };
      Object.assign(row, values);
      return { data: [{ user_id: "user" }], error: null };
    };
    const query = {
      eq: () => query,
      or: (filter: string) => { filters.push(filter); return query; },
      select: () => query,
      then: (ok: (value: unknown) => unknown, fail: (reason: unknown) => unknown) => run().then(ok, fail),
    };
    return query;
  };
  const client = {
    rpc: async () => ({ data: due(), error: null }),
    from: (table: string) => ({
      select: () => ({ in: async () => ({
        data: devices.map((device_token) => ({ device_token, device_type: "ios", language: null })), error: null,
      }) }),
      update: (values: Row) => update(table, values),
    }),
  };
  return { row, client };
}

describe("check-feeding-reminders", () => {
  const push = vi.fn<(url: string) => Promise<Response>>();
  const runServer = async () => {
    const response = await server.handler(new Request("http://localhost", { headers: { Authorization: "x" } }));
    expect(response.status).toBe(200);
  };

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
    await import("../../supabase/functions/check-feeding-reminders/index");
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("sends one reminder per device when two runs overlap", async () => {
    server.client = fakeDatabase(["phone", "tablet"]).client;
    await Promise.all([runServer(), runServer()]);
    expect(push.mock.calls.map(([url]) => url.split("/").pop()).sort()).toEqual(["phone", "tablet"]);
  });

  it("remembers the exact feed it notified", async () => {
    const { client, row } = fakeDatabase(["phone"]);
    server.client = client;
    await runServer();
    expect(row.last_notified_fed_at).toBe(FED_AT);
    expect(row.last_notified_at).not.toBeNull();
  });

  it.each([
    ["is refused", async () => new Response("{}", { status: 500 })],
    ["cannot connect", async () => { throw new Error("offline"); }],
  ])("tries again on the next run when the push %s", async (_, failure) => {
    server.client = fakeDatabase(["phone"]).client;
    push.mockImplementationOnce(failure);
    await runServer();
    await runServer();
    await runServer();
    expect(push).toHaveBeenCalledTimes(2);
  });
});
