import {
  CormorantGaramond_500Medium,
  CormorantGaramond_500Medium_Italic,
} from '@expo-google-fonts/cormorant-garamond';
import { Jost_300Light, Jost_400Regular, Jost_500Medium, Jost_600SemiBold, useFonts } from '@expo-google-fonts/jost';
import { router, Stack, usePathname } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';

import { Colors, Fonts } from '@/constants/theme';
import { useT } from '@/i18n';
import { previewAllows } from '@/lib/preview';
import { AppProvider, useApp } from '@/store/app-state';

SplashScreen.preventAutoHideAsync();

function RootStack() {
  const { loaded, previewMode } = useApp();
  const t = useT();
  const pathname = usePathname();
  const [fontsLoaded] = useFonts({
    CormorantGaramond_500Medium,
    CormorantGaramond_500Medium_Italic,
    Jost_300Light,
    Jost_400Regular,
    Jost_500Medium,
    Jost_600SemiBold,
  });
  const ready = loaded && fontsLoaded;

  useEffect(() => {
    if (ready) SplashScreen.hideAsync();
  }, [ready]);

  // Preview mode: any screen outside Today, the check-in and an exercise goes back to Today.
  useEffect(() => {
    if (ready && previewMode && !previewAllows(pathname)) router.replace('/');
  }, [ready, previewMode, pathname]);

  if (!ready) return null;

  return (
    <>
      <StatusBar style="dark" />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: Colors.cream },
          headerShadowVisible: false,
          headerTintColor: Colors.ink,
          headerTitleStyle: { fontFamily: Fonts.serif, fontSize: 22 },
          contentStyle: { backgroundColor: Colors.cream },
          headerBackButtonDisplayMode: 'minimal',
        }}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="language" options={{ headerShown: false }} />
        <Stack.Screen name="onboarding" options={{ headerShown: false, gestureEnabled: false }} />
        <Stack.Screen name="checkin" options={{ title: '', presentation: 'modal' }} />
        <Stack.Screen name="exercise/[id]" options={{ title: '' }} />
        <Stack.Screen name="roleplay/[id]" options={{ title: t('Practice') }} />
        <Stack.Screen name="program/[id]" options={{ title: '' }} />
        <Stack.Screen name="learn/index" options={{ title: '' }} />
        <Stack.Screen name="learn/[id]" options={{ title: '' }} />
        <Stack.Screen name="paywall" options={{ title: '', presentation: 'modal' }} />
        <Stack.Screen name="safety" options={{ title: t('Help & safety') }} />
      </Stack>
      {previewMode && <PreviewWatermark />}
    </>
  );
}

/** "Preview" in the corner. Holding it for 3 seconds ends preview mode (invisible in the video). */
function PreviewWatermark() {
  const { setPreviewMode } = useApp();
  const t = useT();
  return (
    <Pressable
      style={styles.watermark}
      delayLongPress={3000}
      onLongPress={() => setPreviewMode(false)}
      hitSlop={12}
      accessibilityLabel={t('Preview')}>
      <Text style={styles.watermarkText}>{t('Preview')}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  watermark: { position: 'absolute', right: 14, bottom: 28 },
  watermarkText: {
    fontFamily: Fonts.sansMedium,
    fontSize: 12,
    letterSpacing: 1.5,
    color: Colors.ink,
    opacity: 0.35,
    textTransform: 'uppercase',
  },
});

export default function RootLayout() {
  return (
    <AppProvider>
      <RootStack />
    </AppProvider>
  );
}
