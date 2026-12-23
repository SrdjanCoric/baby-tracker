import { createClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requestEmailSignInLink } from "./email-sign-in-link";

const VERIFIER_KEY = "sb-test-auth-token-code-verifier";
const params = { email: "parent@example.com", options: { shouldCreateUser: true } };

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const refused = () =>
  jsonResponse(429, {
    code: 429,
    error_code: "over_email_send_rate_limit",
    msg: "For security purposes, you can only request this after 38 seconds.",
  });

describe("requestEmailSignInLink", () => {
  let values: Map<string, string>;
  let fetchMock: ReturnType<typeof vi.fn>;

  const storage = {
    getItem: async (key: string) => values.get(key) ?? null,
    setItem: async (key: string, value: string) => void values.set(key, value),
    removeItem: async (key: string) => void values.delete(key),
  };

  function createAuth() {
    return createClient("https://test.supabase.co", "anon-key", {
      auth: {
        storage,
        flowType: "pkce",
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      global: { fetch: fetchMock as unknown as typeof fetch },
    }).auth;
  }

  const request = (auth: ReturnType<typeof createAuth>) =>
    requestEmailSignInLink(auth, storage, VERIFIER_KEY, params);

  beforeEach(() => {
    values = new Map();
    fetchMock = vi.fn();
  });

  it("keeps the first email's link working after a repeat request is refused", async () => {
    const auth = createAuth();
    fetchMock.mockResolvedValueOnce(jsonResponse(200, {}));
    expect((await request(auth)).error).toBeNull();
    const firstVerifier = values.get(VERIFIER_KEY);
    expect(firstVerifier).toBeTruthy();

    fetchMock.mockImplementation(async () => refused());
    expect((await request(auth)).error?.code).toBe("over_email_send_rate_limit");
    expect((await request(auth)).error?.code).toBe("over_email_send_rate_limit");

    fetchMock.mockReset();
    fetchMock.mockResolvedValueOnce(jsonResponse(400, { error_code: "test_stop", msg: "stop" }));
    await auth.exchangeCodeForSession("code-from-first-email");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain("/token?grant_type=pkce");
    expect(JSON.parse(init.body)).toEqual({
      auth_code: "code-from-first-email",
      code_verifier: JSON.parse(firstVerifier!),
    });
  });

  it("uses the new link's key when a repeat email is sent", async () => {
    const auth = createAuth();
    fetchMock.mockImplementation(async () => jsonResponse(200, {}));
    await request(auth);
    const firstVerifier = values.get(VERIFIER_KEY);
    await request(auth);

    expect(values.get(VERIFIER_KEY)).toBeTruthy();
    expect(values.get(VERIFIER_KEY)).not.toBe(firstVerifier);
  });

  it("leaves nothing behind when the first request is refused", async () => {
    fetchMock.mockImplementation(async () => refused());
    await request(createAuth());
    expect(values.has(VERIFIER_KEY)).toBe(false);
  });

  it("still requests a link when the saved key cannot be read or restored", async () => {
    const auth = { signInWithOtp: vi.fn().mockResolvedValue({ error: null }) };
    const brokenStorage = {
      getItem: vi.fn().mockRejectedValue(new Error("storage unavailable")),
      setItem: vi.fn().mockRejectedValue(new Error("storage unavailable")),
    };
    await expect(
      requestEmailSignInLink(auth, brokenStorage, VERIFIER_KEY, params)
    ).resolves.toEqual({ error: null });
    expect(auth.signInWithOtp).toHaveBeenCalledWith(params);
  });

  it("restores the saved key when the request throws", async () => {
    values.set(VERIFIER_KEY, '"first"');
    const auth = {
      signInWithOtp: vi.fn(async () => {
        values.delete(VERIFIER_KEY);
        throw new Error("offline");
      }),
    };
    await expect(
      requestEmailSignInLink(auth, storage, VERIFIER_KEY, params)
    ).rejects.toThrow("offline");
    expect(values.get(VERIFIER_KEY)).toBe('"first"');
  });
});
