import type { AuthError, SignInWithPasswordlessCredentials } from "@supabase/supabase-js";

interface EmailLinkAuth {
  signInWithOtp(
    params: SignInWithPasswordlessCredentials
  ): Promise<{ error: AuthError | null }>;
}

interface VerifierStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}

/**
 * Ask for a sign-in email without breaking the link already sent.
 *
 * The auth library stores a one-time key that the emailed link needs, and
 * deletes it whenever a request fails. The server refuses a repeat request
 * within a minute, so tapping "send" twice would make the first email's link
 * unusable. Put the previous key back when no new email was sent.
 */
export async function requestEmailSignInLink(
  auth: EmailLinkAuth,
  storage: VerifierStorage,
  verifierKey: string,
  params: SignInWithPasswordlessCredentials
): Promise<{ error: AuthError | null }> {
  let pendingVerifier: string | null = null;
  try {
    pendingVerifier = await storage.getItem(verifierKey);
  } catch {
    // Without the previous key there is nothing to restore; still send the email.
  }

  const restorePendingVerifier = async () => {
    if (!pendingVerifier) return;
    try {
      await storage.setItem(verifierKey, pendingVerifier);
    } catch {
      // The caller already reports that the email was not sent.
    }
  };

  try {
    const { error } = await auth.signInWithOtp(params);
    if (error) await restorePendingVerifier();
    return { error };
  } catch (error) {
    await restorePendingVerifier();
    throw error;
  }
}
