import { useEffect } from "react";
import {
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";
import { useTranslation } from "react-i18next";
import { useTheme } from "@/contexts/theme-context";
import { NEW_YEAR_SKY_WIDTH, NewYearSky } from "./NewYearSky";

const PHOTO = require("../../../assets/images/srdjan-and-sofi-signature.jpg");
const MAX_SCREEN_SHARE = 0.85;

export function NewYearModal({
  visible,
  year,
  onClose,
}: {
  visible: boolean;
  year: number;
  onClose: () => void;
}) {
  const { isDark } = useTheme();
  const { t } = useTranslation();
  const { height } = useWindowDimensions();
  const reduceMotion = useReducedMotion();
  const scale = useSharedValue(1);
  const opacity = useSharedValue(1);

  useEffect(() => {
    if (!visible || reduceMotion) return;
    scale.value = 0.8;
    opacity.value = 0;
    scale.value = withSpring(1, { damping: 12, stiffness: 200 });
    opacity.value = withTiming(1, { duration: 300 });
  }, [visible, reduceMotion, scale, opacity]);

  const cardStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ scale: scale.value }],
  }));

  if (!visible) return null;

  const primary = isDark ? "#F5F2F0" : "#2D2A26";
  const secondary = isDark ? "#B8B3B0" : "#5C5752";

  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      <View style={styles.screen}>
        <Pressable
          testID="new-year-backdrop"
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessible={false}
        />
        <Animated.View
          testID="new-year-card"
          accessibilityViewIsModal
          onAccessibilityEscape={onClose}
          style={[
            styles.card,
            { maxHeight: height * MAX_SCREEN_SHARE, backgroundColor: isDark ? "#2D2A28" : "#FFFFFF" },
            cardStyle,
          ]}
        >
          <View accessible accessibilityRole="image" accessibilityLabel={String(year)}>
            <NewYearSky year={year} isDark={isDark} />
          </View>
          <ScrollView style={styles.scroll} contentContainerStyle={styles.body} bounces={false}>
            <Text
              accessibilityRole="header"
              numberOfLines={1}
              adjustsFontSizeToFit
              style={[styles.title, { color: primary }]}
            >
              {t("newYear.title")}
            </Text>
            <Text style={[styles.message, { color: secondary }]}>{t("newYear.message")}</Text>
            <View accessible style={styles.signature}>
              <Image source={PHOTO} style={styles.photo} />
              <View style={styles.names}>
                <Text style={[styles.name, { color: primary }]}>Srdjan</Text>
                <Text style={[styles.role, { color: secondary }]}>{t("newYear.role")}</Text>
              </View>
            </View>
          </ScrollView>
          <Pressable
            testID="new-year-close"
            onPress={onClose}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={t("common.close")}
            style={styles.close}
          >
            <Svg width={12} height={12} viewBox="0 0 12 12">
              <Path
                d="M1.5 1.5l9 9M10.5 1.5l-9 9"
                stroke="#FFFFFF"
                strokeWidth={2.2}
                strokeLinecap="round"
              />
            </Svg>
          </Pressable>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.45)",
  },
  card: { width: NEW_YEAR_SKY_WIDTH, borderRadius: 28, overflow: "hidden" },
  scroll: { flexGrow: 0, flexShrink: 1 },
  body: { paddingTop: 24, paddingHorizontal: 28, paddingBottom: 30 },
  title: { fontSize: 28, lineHeight: 34, fontWeight: "900" },
  message: { fontSize: 17, lineHeight: 24, marginTop: 8 },
  signature: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 16 },
  photo: { width: 68, height: 68, borderRadius: 34 },
  names: { flex: 1 },
  name: { fontSize: 15, lineHeight: 20, fontWeight: "600" },
  role: { fontSize: 14, lineHeight: 19 },
  close: {
    position: "absolute",
    top: 14,
    right: 14,
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(20,17,38,0.6)",
  },
});
