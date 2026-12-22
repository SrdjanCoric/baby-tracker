import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getFcmAccessToken, sendFcmNotification, isFcmTokenInvalid } from "../_shared/fcm.ts";
import { loadTokenLanguages, reminderLanguage, wakeWindowReminderText } from "../_shared/reminder-text.ts";

interface NapSlot {
  slotIndex: number;
  label: string;
  durationMinutes: number;
}

interface ReminderRow {
  baby_id: string;
  baby_name: string;
  nap_count: number;
  wake_window_slots: NapSlot[];
  last_sleep_ended_at: string;
  device_token: string;
  naps_since_night_sleep: number;
  has_recent_night_sleep: boolean;
  is_sandbox: boolean;
  day_start_hour: number;
  day_end_hour: number;
  nap_continuation_minutes: number;
  timezone: string | null;
}

/** A nap or bedtime from the app's prediction card, one row per device. */
interface PredictionRow {
  baby_id: string;
  kind: "nap" | "bedtime";
  predicted_at: string;
  device_token: string;
  is_sandbox: boolean;
}

interface BabyReminder {
  babyId: string;
  isBedtime: boolean;
  devices: { device_token: string; is_sandbox: boolean }[];
  /** Records the reminder as sent before sending it. False when another run was first. */
  claim: () => Promise<boolean>;
  /** Nothing was delivered, so let the next run try again. */
  release?: () => Promise<void>;
}

function isNightTimeForTimezone(
  timezone: string | null,
  dayStartHour: number,
  dayEndHour: number
): boolean {
  if (!timezone) return false;
  try {
    const nowStr = new Date().toLocaleString("en-US", { timeZone: timezone, hour12: false });
    const hour = parseInt(nowStr.split(", ")[1].split(":")[0], 10);
    return hour >= dayEndHour || hour < dayStartHour;
  } catch {
    return false;
  }
}

function base64UrlEncode(data: Uint8Array): string {
  const base64 = btoa(String.fromCharCode(...data));
  return base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlEncodeString(str: string): string {
  return base64UrlEncode(new TextEncoder().encode(str));
}

async function createApnsJwt(
  teamId: string,
  keyId: string,
  privateKeyPem: string
): Promise<string> {
  const header = base64UrlEncodeString(
    JSON.stringify({ alg: "ES256", kid: keyId })
  );
  const now = Math.floor(Date.now() / 1000);
  const payload = base64UrlEncodeString(
    JSON.stringify({ iss: teamId, iat: now })
  );

  const signingInput = `${header}.${payload}`;

  const pemContents = privateKeyPem
    .replace("-----BEGIN PRIVATE KEY-----", "")
    .replace("-----END PRIVATE KEY-----", "")
    .replace(/\s/g, "");
  const keyData = Uint8Array.from(atob(pemContents), (c) => c.charCodeAt(0));

  const cryptoKey = await crypto.subtle.importKey(
    "pkcs8",
    keyData,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"]
  );

  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    cryptoKey,
    new TextEncoder().encode(signingInput)
  );

  const encodedSig = base64UrlEncode(new Uint8Array(signature));

  return `${signingInput}.${encodedSig}`;
}

async function sendApnsAlert(
  deviceToken: string,
  jwt: string,
  topic: string,
  title: string,
  body: string,
  isSandbox: boolean,
  data?: Record<string, unknown>
): Promise<{ success: boolean; status: number }> {
  const apnsHost = isSandbox
    ? "api.sandbox.push.apple.com"
    : "api.push.apple.com";
  const url = `https://${apnsHost}/3/device/${deviceToken}`;

  const payload: Record<string, unknown> = {
    aps: {
      alert: { title, body },
      sound: "default",
    },
  };

  if (data) {
    Object.assign(payload, data);
  }

  const response = await fetch(url, {
    method: "POST",
    headers: {
      authorization: `bearer ${jwt}`,
      "apns-push-type": "alert",
      "apns-priority": "10",
      "apns-topic": topic,
      "content-type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  if (response.status !== 200) {
    const responseBody = await response.text();
    console.error(
      `APNs response: status=${response.status} body=${responseBody} token=${deviceToken.slice(0, 12)}...`
    );
  }

  return { success: response.status === 200, status: response.status };
}

function groupByBaby<T extends { baby_id: string }>(rows: T[]): T[][] {
  const groups = new Map<string, T[]>();
  for (const row of rows) groups.set(row.baby_id, [...(groups.get(row.baby_id) ?? []), row]);
  return [...groups.values()];
}

// Reminders at the time the app shows. An error, such as a database without predictions, must not
// stop the reminders of older apps.
async function loadPredictionReminders(supabase: SupabaseClient): Promise<BabyReminder[]> {
  const { data, error } = await supabase.rpc("get_due_sleep_prediction_reminders");
  if (error) {
    console.error("Failed to query due sleep predictions:", error);
    return [];
  }

  return groupByBaby((data ?? []) as PredictionRow[]).map((devices) => {
    const { baby_id: babyId, kind, predicted_at } = devices[0];
    const prediction = { p_baby_id: babyId, p_predicted_at: predicted_at };
    return {
      babyId,
      isBedtime: kind === "bedtime",
      devices,
      claim: async () => {
        const result = await supabase.rpc("claim_sleep_prediction_reminder", prediction);
        if (result.error) console.error(`Failed to claim prediction for baby ${babyId}:`, result.error);
        return result.data === true;
      },
      release: async () => {
        const result = await supabase.rpc("release_sleep_prediction_reminder", prediction);
        if (result.error) console.error(`Failed to release prediction for baby ${babyId}:`, result.error);
      },
    };
  });
}

// Only one of several overlapping runs can match, because the first one moves last_notified_at
// past the wake-up.
async function claimWakeWindow(supabase: SupabaseClient, reminder: ReminderRow): Promise<boolean> {
  const { data, error } = await supabase
    .from("wake_window_preferences")
    .update({ last_notified_at: new Date().toISOString() })
    .eq("baby_id", reminder.baby_id)
    .or(`last_notified_at.is.null,last_notified_at.lt."${reminder.last_sleep_ended_at}"`)
    .select("baby_id");

  if (error) console.error(`Failed to update last_notified_at for baby ${reminder.baby_id}:`, error);
  return (data ?? []).length > 0;
}

serve(async (req) => {
  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const apnsAuthKey = Deno.env.get("APNS_AUTH_KEY");
    const apnsKeyId = Deno.env.get("APNS_KEY_ID");
    const apnsTeamId = Deno.env.get("APNS_TEAM_ID");

    if (!supabaseUrl || !serviceRoleKey || !apnsAuthKey || !apnsKeyId || !apnsTeamId) {
      console.error("Missing environment variables");
      return new Response(
        JSON.stringify({ error: "Server configuration error" }),
        { status: 500, headers: { "Content-Type": "application/json" } }
      );
    }

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      console.error("Unauthorized: no Authorization header");
      return new Response(
        JSON.stringify({ error: "Unauthorized" }),
        { status: 401, headers: { "Content-Type": "application/json" } }
      );
    }

    const supabase = createClient(supabaseUrl, serviceRoleKey);

    const { data: dueReminders, error: queryError } = await supabase
      .rpc("get_due_wake_window_reminders");

    if (queryError) {
      console.error("Failed to query due wake window reminders:", queryError);
      return new Response(
        JSON.stringify({ error: "Failed to query reminders" }),
        { status: 500, headers: { "Content-Type": "application/json" } }
      );
    }

    const predictionReminders = await loadPredictionReminders(supabase);

    if ((!dueReminders || dueReminders.length === 0) && predictionReminders.length === 0) {
      console.log("No wake window reminders due");
      return new Response(
        JSON.stringify({ message: "No reminders due", sent: 0 }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    console.log(
      `Found ${dueReminders?.length ?? 0} potential wake window reminder(s), ${predictionReminders.length} due prediction(s)`
    );

    const apnsTopic = "com.sofibaby.app";
    const jwt = await createApnsJwt(apnsTeamId, apnsKeyId, apnsAuthKey);
    const now = new Date();

    const tokensToRemove: string[] = [];
    let sentCount = 0;

    const MAX_AGE_MS = 15 * 60 * 1000;

    const wakeWindowRows: ReminderRow[] = [];
    for (const reminder of (dueReminders ?? []) as ReminderRow[]) {
      if (isNightTimeForTimezone(reminder.timezone, reminder.day_start_hour, reminder.day_end_hour)) {
        console.log(`Skipping baby ${reminder.baby_id}: nighttime in ${reminder.timezone}`);
        continue;
      }

      const slots = reminder.wake_window_slots as NapSlot[];
      if (!slots || slots.length === 0) {
        console.log(`Skipping reminder for baby ${reminder.baby_id}: no slots configured`);
        continue;
      }

      const napsDone = Number(reminder.naps_since_night_sleep);
      if (!reminder.has_recent_night_sleep && napsDone === 0) {
        console.log(`Skipping baby ${reminder.baby_id}: no night sleep and no naps — no reference time`);
        continue;
      }
      const slotIndex = Math.min(napsDone, slots.length - 1);
      const slot = slots[slotIndex];

      const wakeTime = new Date(reminder.last_sleep_ended_at);
      const reminderTimeMs = wakeTime.getTime() + slot.durationMinutes * 60000;
      const reminderTime = new Date(reminderTimeMs);

      if (reminderTime > now) {
        continue;
      }

      const timeSinceExpiry = now.getTime() - reminderTimeMs;
      if (timeSinceExpiry > MAX_AGE_MS) {
        console.log(`Skipping baby ${reminder.baby_id}: wake window expired ${Math.round(timeSinceExpiry / 60000)}m ago`);
        continue;
      }

      wakeWindowRows.push(reminder);
    }

    const babyReminders: BabyReminder[] = groupByBaby(wakeWindowRows).map((devices) => {
      const [first] = devices;
      const slots = first.wake_window_slots;
      const slot = slots[Math.min(Number(first.naps_since_night_sleep), slots.length - 1)];
      return {
        babyId: first.baby_id,
        isBedtime: slot.label === "bedtime",
        devices,
        claim: () => claimWakeWindow(supabase, first),
      };
    });
    babyReminders.push(...predictionReminders);

    const allDeviceTokens = babyReminders.flatMap(({ devices }) =>
      devices.map((device) => device.device_token).filter(Boolean)
    );
    const deviceTypeMap = new Map<string, string>();
    if (allDeviceTokens.length > 0) {
      const { data: tokenMeta } = await supabase
        .from("user_push_tokens")
        .select("device_token, device_type")
        .in("device_token", allDeviceTokens);
      for (const row of tokenMeta || []) {
        deviceTypeMap.set(row.device_token, row.device_type);
      }
    }
    const languageByToken = await loadTokenLanguages(
      (tokens) =>
      supabase.from("user_push_tokens").select("device_token, language").in("device_token", tokens),
      allDeviceTokens
    );

    const fcmServiceAccountJson = Deno.env.get("FCM_SERVICE_ACCOUNT_JSON");
    let fcmCreds: { accessToken: string; projectId: string } | null = null;

    const hasAndroidTokens = allDeviceTokens.some(
      (t) => deviceTypeMap.get(t) === "android"
    );
    if (hasAndroidTokens && fcmServiceAccountJson) {
      try {
        fcmCreds = await getFcmAccessToken(fcmServiceAccountJson);
      } catch (fcmError) {
        console.error("FCM auth failed:", fcmError);
      }
    } else if (hasAndroidTokens) {
      console.warn("Skipping Android token(s): FCM_SERVICE_ACCOUNT_JSON not set");
    }

    const send = async (
      { device_token, is_sandbox }: BabyReminder["devices"][number],
      { babyId, isBedtime }: BabyReminder
    ): Promise<boolean> => {
      const { title, body } = wakeWindowReminderText(
        reminderLanguage(languageByToken.get(device_token)),
        isBedtime
      );
      const data = { type: "wake_window_reminder", babyId };

      if (deviceTypeMap.get(device_token) === "android") {
        if (!fcmCreds) return false;
        const result = await sendFcmNotification({
          accessToken: fcmCreds.accessToken,
          projectId: fcmCreds.projectId,
          deviceToken: device_token,
          title,
          body,
          data,
        });
        if (!result.success && isFcmTokenInvalid(result.status, result.errorCode)) {
          tokensToRemove.push(device_token);
        }
        return result.success;
      }

      const result = await sendApnsAlert(device_token, jwt, apnsTopic, title, body, is_sandbox, data);
      if (result.status === 410 || result.status === 400) tokensToRemove.push(device_token);
      return result.success;
    };

    for (const reminder of babyReminders) {
      if (!(await reminder.claim())) continue;

      let delivered = 0;
      for (const device of reminder.devices) {
        try {
          if (await send(device, reminder)) delivered++;
        } catch (sendError) {
          console.error(`Failed to send reminder for baby ${reminder.babyId}:`, sendError);
        }
      }
      sentCount += delivered;
      if (delivered === 0) await reminder.release?.();
    }

    if (tokensToRemove.length > 0) {
      for (const badToken of tokensToRemove) {
        await supabase
          .from("user_push_tokens")
          .update({ device_token: null })
          .eq("device_token", badToken);
      }
      console.log(`Cleared ${tokensToRemove.length} invalid device tokens`);
    }

    console.log(`Sent ${sentCount} wake window reminder(s)`);

    return new Response(
      JSON.stringify({ success: true, sent: sentCount }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  } catch (error) {
    console.error("Unexpected error:", error);
    return new Response(
      JSON.stringify({ error: "Internal server error" }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
});
