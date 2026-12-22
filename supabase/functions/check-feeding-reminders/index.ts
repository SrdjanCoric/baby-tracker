import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getFcmAccessToken, sendFcmNotification, isFcmTokenInvalid } from "../_shared/fcm.ts";
import { feedingReminderText, loadTokenLanguages, reminderLanguage } from "../_shared/reminder-text.ts";

interface ReminderRow {
  user_id: string;
  baby_id: string;
  interval_hours: number;
  baby_name: string;
  last_fed_at: string;
  device_token: string;
  is_sandbox: boolean;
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

// Records the feed as notified before sending, so overlapping runs cannot both send it: only one
// update can match. last_fed_at goes back exactly as read, because Date would drop its microseconds.
async function claimReminder(supabase: SupabaseClient, reminder: ReminderRow): Promise<boolean> {
  const { data, error } = await supabase
    .from("feeding_reminder_preferences")
    .update({
      last_notified_fed_at: reminder.last_fed_at,
      last_notified_at: new Date().toISOString(),
    })
    .eq("user_id", reminder.user_id)
    .eq("baby_id", reminder.baby_id)
    .eq("enabled", true)
    .or(`last_notified_fed_at.is.null,last_notified_fed_at.lt."${reminder.last_fed_at}"`)
    .select("user_id");

  if (error) throw new Error(`Failed to claim reminder: ${error.message}`);
  return data.length > 0;
}

// Nothing was delivered, so let the next run try this feed again.
async function releaseReminder(supabase: SupabaseClient, reminder: ReminderRow): Promise<void> {
  const { error } = await supabase
    .from("feeding_reminder_preferences")
    .update({ last_notified_fed_at: null, last_notified_at: null })
    .eq("user_id", reminder.user_id)
    .eq("baby_id", reminder.baby_id)
    .eq("last_notified_fed_at", reminder.last_fed_at);

  if (error) console.error("Failed to release reminder:", error);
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
      .rpc("get_due_feeding_reminders");

    if (queryError) {
      console.error("Failed to query due reminders:", queryError);
      return new Response(
        JSON.stringify({ error: "Failed to query reminders" }),
        { status: 500, headers: { "Content-Type": "application/json" } }
      );
    }

    if (!dueReminders || dueReminders.length === 0) {
      console.log("No feeding reminders due");
      return new Response(
        JSON.stringify({ message: "No reminders due", sent: 0 }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    console.log(`Found ${dueReminders.length} due feeding reminder(s)`);

    const deviceTokens = (dueReminders as ReminderRow[])
      .map((r) => r.device_token)
      .filter(Boolean);
    const { data: tokenMeta } = await supabase
      .from("user_push_tokens")
      .select("device_token, device_type")
      .in("device_token", deviceTokens);
    const deviceTypeMap = new Map<string, string>();
    for (const row of tokenMeta || []) {
      deviceTypeMap.set(row.device_token, row.device_type);
    }
    const languageByToken = await loadTokenLanguages(
      (tokens) =>
      supabase.from("user_push_tokens").select("device_token, language").in("device_token", tokens),
      deviceTokens
    );

    const apnsTopic = "com.sofibaby.app";
    const jwt = await createApnsJwt(apnsTeamId, apnsKeyId, apnsAuthKey);

    const fcmServiceAccountJson = Deno.env.get("FCM_SERVICE_ACCOUNT_JSON");
    let fcmCreds: { accessToken: string; projectId: string } | null = null;

    const androidReminders = (dueReminders as ReminderRow[]).filter(
      (r) => deviceTypeMap.get(r.device_token) === "android"
    );
    if (androidReminders.length > 0 && fcmServiceAccountJson) {
      try {
        fcmCreds = await getFcmAccessToken(fcmServiceAccountJson);
      } catch (fcmError) {
        console.error("FCM auth failed:", fcmError);
      }
    } else if (androidReminders.length > 0) {
      console.warn(`Skipping ${androidReminders.length} Android token(s): FCM_SERVICE_ACCOUNT_JSON not set`);
    }

    const tokensToRemove: string[] = [];
    let sentCount = 0;

    // One person can have several devices: claim the feed once, then send to all of them.
    const remindersByPair = new Map<string, ReminderRow[]>();
    for (const reminder of dueReminders as ReminderRow[]) {
      if (deviceTypeMap.get(reminder.device_token) === "android" && !fcmCreds) continue;
      const pairKey = `${reminder.user_id}:${reminder.baby_id}`;
      remindersByPair.set(pairKey, [...(remindersByPair.get(pairKey) ?? []), reminder]);
    }

    for (const reminders of remindersByPair.values()) {
      if (!(await claimReminder(supabase, reminders[0]))) continue;

      let delivered = false;
      try {
        for (const reminder of reminders) {
          const { title, body } = feedingReminderText(
            reminderLanguage(languageByToken.get(reminder.device_token)),
            reminder.baby_name
          );
          const data = { type: "feeding_reminder", babyId: reminder.baby_id };

          let success: boolean;
          let tokenInvalid: boolean;
          if (fcmCreds && deviceTypeMap.get(reminder.device_token) === "android") {
            const result = await sendFcmNotification({
              accessToken: fcmCreds.accessToken,
              projectId: fcmCreds.projectId,
              deviceToken: reminder.device_token,
              title,
              body,
              data,
            });
            success = result.success;
            tokenInvalid = isFcmTokenInvalid(result.status, result.errorCode);
          } else {
            const result = await sendApnsAlert(
              reminder.device_token,
              jwt,
              apnsTopic,
              title,
              body,
              reminder.is_sandbox,
              data
            );
            success = result.success;
            tokenInvalid = result.status === 410 || result.status === 400;
          }

          if (success) {
            sentCount++;
            delivered = true;
          } else if (tokenInvalid) {
            tokensToRemove.push(reminder.device_token);
          }
        }
      } catch (sendError) {
        console.error("Failed to send reminder:", sendError);
      }
      if (!delivered) await releaseReminder(supabase, reminders[0]);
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

    console.log(`Sent ${sentCount} feeding reminder(s)`);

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
