import "../global.css";
import "../src/i18n";
import {
  captureObservabilityException,
  initObservability,
  wrapRootComponent,
} from "@/services/observability";
import { readWhenStorageReadable } from "@/utils/storage-readable";
import { useEffect, useState, useRef } from "react";
import { ActivityIndicator, Alert, Platform, View } from "react-native";
import { useTranslation } from "react-i18next";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { Stack, useRouter, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useFonts } from "expo-font";
import * as SplashScreen from "expo-splash-screen";
import * as Linking from "expo-linking";
import { AuthProvider, BabyProvider, FeedingProvider, SleepProvider, DiaperProvider, PumpingProvider, GrowthProvider, TummyTimeProvider, MilestonesProvider, ThemeProvider, UnitProvider, TimeFormatProvider, DashboardConfigProvider, HouseholdProvider, SyncProvider, NotificationProvider, LanguageProvider, ActiveTimersProvider, WidgetProvider, HealthProvider, useTheme, useAuth, useNotifications, useWidget } from "@/contexts";
import { AchievementProvider } from "@/contexts/achievement-context";
import { LongTimerQuestion } from "@/components/LongTimerQuestion";
import { SyncAuthGate } from "@/components/SyncAuthGate";
import { ObservabilityScope } from "@/components/ObservabilityScope";
import { ReturningUserProfileFallback } from "@/components/ReturningUserProfileFallback";
import { AuthScopeBoundary } from "@/components/AuthScopeBoundary";
import { NewOwnerOnboardingStorageService } from "@/services/new-owner-onboarding-storage";
import { seedLegacyOnboardingFixture } from "@/services/e2e-onboarding-fixture";
import { LanguageStorageService } from "@/services/language-storage";
import {
  getOnboardingRedirect,
  shouldStartReturningRestoration,
} from "@/services/onboarding-guard";
import { useWidgetStopHandler } from "@/hooks/useWidgetStopHandler";
import { useWidgetPauseHandler } from "@/hooks/useWidgetPauseHandler";
import { useGlobalTimerAlerts } from "@/hooks/useGlobalTimerAlerts";
import { useStoreReview } from "@/hooks/useStoreReview";
import { useWatchMessageHandler } from "@/hooks/useWatchMessageHandler";
import {
  refreshWatchCredentialsFromPhone,
  startWatchMessageListening,
} from "@/services/watch-service";
import { isSharedSupabaseSessionLockAbandoned } from "@/services/shared-supabase-session";
import {
  appendExternalTimerCommand,
  createRoutedExternalTimerCommand,
} from "@/services/external-timer-command-service";
import { supabase } from "@/services/supabase";
import { SURFACE } from "@/constants/colors";

export { unstable_settings } from "@/navigation/root-anchor";

SplashScreen.preventAutoHideAsync().catch(() => {});

export function AuthGuard({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading: authLoading, user } = useAuth();
  const router = useRouter();
  const segments = useSegments();
  const [isReady, setIsReady] = useState(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (authLoading) return;

    const handleNavigation = async () => {
      const routeSegments = segments as readonly string[];
      if (routeSegments[0] === "login-callback") {
        if (isMountedRef.current) setIsReady(true);
        return;
      }

      await seedLegacyOnboardingFixture(__DEV__);
      const language = await readWhenStorageReadable(() =>
        LanguageStorageService.getLanguagePreference()
      );
      let state = await readWhenStorageReadable(() =>
        NewOwnerOnboardingStorageService.getState(language)
      );
      if (!isMountedRef.current) return;

      if (shouldStartReturningRestoration(state, isAuthenticated)) {
        await NewOwnerOnboardingStorageService.beginReturningAuthentication(language);
        await NewOwnerOnboardingStorageService.beginReturningRestoration();
        state = await NewOwnerOnboardingStorageService.getState(language);
        if (!isMountedRef.current) return;
      }

      const redirect = getOnboardingRedirect(state, routeSegments);
      const waitingForDisplayName = routeSegments[0] === "auth" &&
        redirect === "/(tabs)" &&
        !user?.displayName;
      if (redirect && !waitingForDisplayName) {
        router.replace(redirect);
      }

      if (isMountedRef.current) setIsReady(true);
    };

    handleNavigation().catch((error: unknown) => {
      // Never leave the app on the loading spinner because storage failed.
      captureObservabilityException(error, { phase: "startup-navigation" });
      if (isMountedRef.current) setIsReady(true);
    });
  }, [authLoading, isAuthenticated, segments, router, user?.displayName]);

  if (authLoading || !isReady) {
    return (
      <View className="flex-1 items-center justify-center bg-surface dark:bg-surface-dark">
        <ActivityIndicator size="large" />
      </View>
    );
  }

  return <>{children}</>;
}

function SyncInitializingFallback() {
  return (
    <View className="flex-1 items-center justify-center bg-surface dark:bg-surface-dark">
      <ActivityIndicator size="large" />
    </View>
  );
}

function NotificationAuthSetup({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const { registerPushTokenForUser } = useNotifications();
  const lastUserIdRef = useRef<string | null>(null);

  useEffect(() => {
    const userId = user?.id ?? null;
    if (userId !== lastUserIdRef.current) {
      lastUserIdRef.current = userId;
      registerPushTokenForUser(userId);
    }
  }, [user?.id, registerPushTokenForUser]);

  return <>{children}</>;
}

function DisplayNamePromptWrapper({ children }: { children: React.ReactNode }) {
  // DisplayNamePrompt is now handled in sign-in.tsx after authentication
  // This wrapper is disabled to avoid modal rendering issues during navigation
  return <>{children}</>;
}

function WidgetStopHandler({ children }: { children: React.ReactNode }) {
  useWidgetStopHandler();
  return <>{children}</>;
}

function WidgetPauseHandler({ children }: { children: React.ReactNode }) {
  useWidgetPauseHandler();
  return <>{children}</>;
}

function GlobalTimerAlertWatcher({ children }: { children: React.ReactNode }) {
  useGlobalTimerAlerts();
  return <>{children}</>;
}

function StoreReviewHandler({ children }: { children: React.ReactNode }) {
  useStoreReview();
  return <>{children}</>;
}

export function WatchMessageHandler({ children }: { children: React.ReactNode }) {
  const { getWidgetDataJson } = useWidget();
  const { registerHandler } = useWatchMessageHandler({
    onRequestSync: async (replyHandler) => {
      const json = getWidgetDataJson();
      if (replyHandler && json) {
        replyHandler({ widgetData: json });
      }
      try {
        await refreshWatchCredentialsFromPhone(async () => {
          const result = await supabase.auth.refreshSession();
          if (!result || isSharedSupabaseSessionLockAbandoned(result)) return false;
          const { error } = result;
          if (error) throw error;
          return true;
        });
      } catch (error) {
        console.warn(
          "[WatchMessageHandler] Credential refresh failed during data sync:",
          error instanceof Error ? error.message : "Unknown error"
        );
      }
    },
  });

  useEffect(() => {
    const unregister = registerHandler();
    let unsubscribeListening: (() => void) | null = null;

    startWatchMessageListening().then((unsub) => {
      unsubscribeListening = unsub;
    });

    return () => {
      unregister();
      unsubscribeListening?.();
    };
  }, [registerHandler]);

  return <>{children}</>;
}

export function DeepLinkHandler({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation();
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  }, [t]);
  const hasHandledInitialUrl = useRef(false);

  useEffect(() => {
    const hasSession = async () => {
      const result = await supabase.auth.getSession();
      return Boolean(result?.data?.session);
    };

    /** Resolves to false only when a sign-in link did not sign the person in. */
    const handleDeepLink = async (url: string): Promise<boolean> => {
      const widgetActivities = ["feeding", "sleep", "diaper", "pumping", "growth", "tummyTime"];
      for (const activity of widgetActivities) {
        if (!url.includes(`sofibaby://${activity}`)) continue;
        console.log("[DeepLink] Widget link detected:", activity);
        const command = createRoutedExternalTimerCommand(
          url,
          new Date().toISOString()
        );
        if (command) await appendExternalTimerCommand(command);
        return true;
      }

      if (url.includes("login-callback") || url.includes("auth/callback")) {
        try {
          const hashIndex = url.indexOf('#');
          const queryIndex = url.indexOf('?');

          let params = new URLSearchParams();

          if (hashIndex !== -1) {
            const hashParams = url.substring(hashIndex + 1);
            params = new URLSearchParams(hashParams);
          }

          if (queryIndex !== -1) {
            const endIndex = hashIndex !== -1 ? hashIndex : url.length;
            const queryParams = new URLSearchParams(url.substring(queryIndex + 1, endIndex));
            queryParams.forEach((value, key) => {
              if (!params.has(key)) params.set(key, value);
            });
          }

          const accessToken = params.get('access_token');
          const refreshToken = params.get('refresh_token');
          const tokenHash = params.get('token_hash');
          const type = params.get('type');
          const code = params.get('code');

          // PKCE flow: exchange code for session
          if (code) {
            const { error } = await supabase.auth.exchangeCodeForSession(code);
            if (error) console.error("[DeepLink] Authentication failed");
            return !error || (await hasSession());
          }

          // Implicit flow: set session directly
          if (accessToken && refreshToken) {
            const { error } = await supabase.auth.setSession({
              access_token: accessToken,
              refresh_token: refreshToken,
            });
            if (error) console.error("[DeepLink] Authentication failed");
            return !error || (await hasSession());
          }

          // OTP verification
          if (tokenHash && type) {
            const { error } = await supabase.auth.verifyOtp({
              token_hash: tokenHash,
              type: type as 'email' | 'magiclink',
            });
            if (error) console.error("[DeepLink] Authentication failed");
            return !error || (await hasSession());
          }

          return await hasSession();
        } catch {
          console.error("[DeepLink] Authentication failed");
          return false;
        }
      }
      return true;
    };

    const subscription = Linking.addEventListener("url", async ({ url }) => {
      const handled = await handleDeepLink(url);
      // iOS opens no callback screen for a running app, so report failure here.
      if (!handled && Platform.OS === "ios") {
        Alert.alert(tRef.current("common.error"), tRef.current("auth.oauthError"));
      }
    });

    if (!hasHandledInitialUrl.current) {
      hasHandledInitialUrl.current = true;
      Linking.getInitialURL().then(async (url) => {
        if (url) {
          await handleDeepLink(url);
        }
      });
    }

    return () => subscription?.remove();
  }, []);

  return <>{children}</>;
}

function AppContent() {
  const { isDark } = useTheme();

  // Android uses simpler animations to avoid glitches
  const modalOptions = Platform.OS === "android"
    ? { animation: "slide_from_right" as const }
    : { presentation: "modal" as const, animation: "slide_from_bottom" as const };

  const bgColor = isDark ? SURFACE.dark.background : SURFACE.light.background;

  return (
    <View className="flex-1" style={{ backgroundColor: bgColor }}>
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: bgColor },
          animation: Platform.OS === "android" ? "slide_from_right" : "default",
        }}
      >
        <Stack.Screen name="(tabs)" />
        <Stack.Screen
          name="onboarding"
          options={{
            animation: "fade",
          }}
        />
        <Stack.Screen
          name="auth"
          options={{
            ...modalOptions,
            gestureEnabled: Platform.OS === "ios",
            gestureDirection: "vertical",
          }}
        />
        <Stack.Screen name="baby" options={modalOptions} />
        <Stack.Screen name="feeding" options={modalOptions} />
        <Stack.Screen name="sleep" options={modalOptions} />
        <Stack.Screen name="diaper" options={modalOptions} />
        <Stack.Screen name="pumping" options={modalOptions} />
        <Stack.Screen name="growth" options={modalOptions} />
        <Stack.Screen name="tummyTime" options={modalOptions} />
        <Stack.Screen name="health" options={modalOptions} />
        <Stack.Screen name="milestones" options={modalOptions} />
        <Stack.Screen name="settings" options={modalOptions} />
        <Stack.Screen name="edit" options={modalOptions} />
      </Stack>
      <StatusBar style={isDark ? "light" : "dark"} />
    </View>
  );
}

// Crash reporting starts before any provider mounts so early failures are captured.
initObservability();

function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    'Nunito-Regular': require('../assets/fonts/Nunito-Regular.ttf'),
    'Nunito-Medium': require('../assets/fonts/Nunito-Medium.ttf'),
    'Nunito-SemiBold': require('../assets/fonts/Nunito-SemiBold.ttf'),
    'Nunito-Bold': require('../assets/fonts/Nunito-Bold.ttf'),
  });

  useEffect(() => {
    if (fontsLoaded || fontError) {
      SplashScreen.hideAsync().catch(() => {});
    }
  }, [fontsLoaded, fontError]);

  if (!fontsLoaded && !fontError) {
    return null;
  }

  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <LanguageProvider>
        <AuthProvider>
          <DeepLinkHandler>
          <AuthGuard>
            <SyncProvider>
              <HouseholdProvider>
                <ObservabilityScope />
                <SyncAuthGate
                  blockedFallback={<ReturningUserProfileFallback />}
                  initializingFallback={<SyncInitializingFallback />}
                >
                <UnitProvider>
                <TimeFormatProvider>
                <DashboardConfigProvider>
                  <BabyProvider>
                    <AuthScopeBoundary>
                    <ActiveTimersProvider>
                    <FeedingProvider>
                      <SleepProvider>
                        <DiaperProvider>
                          <PumpingProvider>
                            <GrowthProvider>
                              <TummyTimeProvider>
                              <MilestonesProvider>
                              <HealthProvider>
                              <AchievementProvider>
                                <WidgetProvider>
                                <NotificationProvider>
                                  <NotificationAuthSetup>
                                      <DisplayNamePromptWrapper>
                                        <WidgetStopHandler>
                                        <WidgetPauseHandler>
                                        <WatchMessageHandler>
                                        <GlobalTimerAlertWatcher>
                                        <StoreReviewHandler>
                                          <AppContent />
                                          <LongTimerQuestion />
                                        </StoreReviewHandler>
                                        </GlobalTimerAlertWatcher>
                                        </WatchMessageHandler>
                                        </WidgetPauseHandler>
                                        </WidgetStopHandler>
                                      </DisplayNamePromptWrapper>
                                  </NotificationAuthSetup>
                                </NotificationProvider>
                                </WidgetProvider>
                              </AchievementProvider>
                              </HealthProvider>
                              </MilestonesProvider>
                              </TummyTimeProvider>
                            </GrowthProvider>
                          </PumpingProvider>
                        </DiaperProvider>
                      </SleepProvider>
                    </FeedingProvider>
                    </ActiveTimersProvider>
                    </AuthScopeBoundary>
                  </BabyProvider>
                </DashboardConfigProvider>
                </TimeFormatProvider>
                </UnitProvider>
                </SyncAuthGate>
              </HouseholdProvider>
            </SyncProvider>
          </AuthGuard>
          </DeepLinkHandler>
        </AuthProvider>
        </LanguageProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

export default wrapRootComponent(RootLayout);
