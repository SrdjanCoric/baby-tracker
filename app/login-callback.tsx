/**
 * OAuth callback handler route
 * Handles redirects from OAuth providers (Google, Apple, Magic Link)
 * Tokens are handled both here and by DeepLinkHandler in _layout.tsx
 */

import { useEffect, useRef, useState } from "react";
import { View, ActivityIndicator, Pressable, Text, Platform } from "react-native";
import { useTranslation } from "react-i18next";
import { useLocalSearchParams, useRouter } from "expo-router";
import * as Linking from "expo-linking";
import { useAuth } from "@/contexts";
import { supabase } from "@/services/supabase";
import { NewOwnerOnboardingStorageService } from "@/services/new-owner-onboarding-storage";
import { getOnboardingAuthCallbackRoute } from "@/services/new-owner-auth-resume";
import { SURFACE_COLORS, ACTION_COLORS } from "@/constants/design-tokens";
import { useColorScheme } from "nativewind";

function parseAuthParams(url: string) {
  const hashIndex = url.indexOf('#');
  const queryIndex = url.indexOf('?');

  let params = new URLSearchParams();

  if (hashIndex !== -1) {
    params = new URLSearchParams(url.substring(hashIndex + 1));
  }

  if (queryIndex !== -1) {
    const endIndex = hashIndex !== -1 ? hashIndex : url.length;
    const queryParams = new URLSearchParams(url.substring(queryIndex + 1, endIndex));
    queryParams.forEach((value, key) => {
      if (!params.has(key)) params.set(key, value);
    });
  }

  return {
    code: params.get('code'),
    accessToken: params.get('access_token'),
    refreshToken: params.get('refresh_token'),
    tokenHash: params.get('token_hash'),
    type: params.get('type'),
  };
}

async function processAuthParams(url: string): Promise<boolean> {
  const { code, accessToken, refreshToken, tokenHash, type } = parseAuthParams(url);

  // PKCE flow
  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return true;
    // DeepLinkHandler may have used this one-time code first and signed in.
    const { data } = await supabase.auth.getSession();
    return Boolean(data.session);
  }

  // Implicit flow
  if (accessToken && refreshToken) {
    const { error } = await supabase.auth.setSession({
      access_token: accessToken,
      refresh_token: refreshToken,
    });
    if (error) return false;
    return true;
  }

  // OTP verification
  if (tokenHash && type) {
    const { error } = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type: type as 'email' | 'magiclink',
    });
    if (error) return false;
    return true;
  }

  return false;
}

export default function LoginCallbackScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const { isAuthenticated, isLoading } = useAuth();
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === "dark";
  const processedUrlRef = useRef<string | null>(null);
  const [hasFailed, setHasFailed] = useState(false);

  // When the app is already open, the link event fires before this screen
  // mounts, so useURL misses it. The route parameters are always present.
  const { code, error: linkError } = useLocalSearchParams<{ code?: string; error?: string }>();
  const openedUrl = Linking.useURL();
  const url = code
    ? `login-callback?code=${encodeURIComponent(code)}`
    : linkError
      ? "login-callback?error=1"
      : openedUrl;

  useEffect(() => {
    const handleUrl = async (urlToProcess: string | null) => {
      if (!urlToProcess || processedUrlRef.current === urlToProcess) return;
      if (!urlToProcess.includes('login-callback')) return;

      processedUrlRef.current = urlToProcess;
      setHasFailed(false);

      try {
        const success = await processAuthParams(urlToProcess);
        if (!success) setHasFailed(true);
      } catch {
        console.error("[LoginCallback] Authentication failed");
        setHasFailed(true);
      }
    };

    handleUrl(url);
  }, [url]);

  useEffect(() => {
    if (Platform.OS !== 'android') return;

    const pollForUrl = async () => {
      if (processedUrlRef.current) return;

      for (let i = 0; i < 10; i++) {
        const initialUrl = await Linking.getInitialURL();
        if (initialUrl && initialUrl.includes('login-callback')) {
          if (initialUrl.includes('access_token') || initialUrl.includes('token_hash')) {
            if (!processedUrlRef.current) {
              processedUrlRef.current = initialUrl;
              await processAuthParams(initialUrl);
            }
            return;
          }
        }
        await new Promise(resolve => setTimeout(resolve, 300));
      }
    };

    pollForUrl();
  }, []);

  useEffect(() => {
    if (isLoading || !isAuthenticated) return;
    let active = true;
    const finishAuthentication = async () => {
      const state = await NewOwnerOnboardingStorageService.getState("system");
      if (!active) return;
      const destination = getOnboardingAuthCallbackRoute(state);
      if (destination === "/(tabs)") {
        router.dismissAll();
        return;
      }
      router.replace(destination);
    };
    void finishAuthentication();
    return () => {
      active = false;
    };
  }, [isAuthenticated, isLoading, router]);

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      // The onboarding guard sends unfinished set-ups to the right step.
      router.replace("/(tabs)");
    }
  };

  return (
    <View
      className="flex-1 items-center justify-center px-8"
      style={{
        backgroundColor: isDark ? SURFACE_COLORS.dark.background : SURFACE_COLORS.light.background,
      }}
    >
      {hasFailed && !isAuthenticated ? (
        <>
          <Text className="text-center text-base text-content-secondary dark:text-content-dark-secondary">
            {t("auth.oauthError")}
          </Text>
          <Pressable
            onPress={handleBack}
            accessibilityRole="button"
            className="mt-6 min-h-[48px] items-center justify-center rounded-2xl px-8 active:opacity-70"
            style={{ backgroundColor: isDark ? ACTION_COLORS.dark.primary : ACTION_COLORS.light.primary }}
            testID="login-callback-back"
          >
            <Text className="text-base font-semibold text-white">{t("common.back")}</Text>
          </Pressable>
        </>
      ) : (
        <ActivityIndicator
          size="large"
          color={isDark ? ACTION_COLORS.dark.primary : ACTION_COLORS.light.primary}
        />
      )}
    </View>
  );
}
