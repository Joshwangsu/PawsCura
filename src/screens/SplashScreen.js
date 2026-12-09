import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Animated,
  Easing,
  Image,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors } from '../theme/colors';

const MIN_HOLD_MS = 1750;
const MAX_HOLD_MS = 3800;
const EXIT_DURATION_MS = 380;
const PROGRESS_BAR_WIDTH = 148;

export default function SplashScreen({ onFinish, isReady = true, onReadyToShow }) {
  const insets = useSafeAreaInsets();

  const [minHoldDone, setMinHoldDone] = useState(false);
  const [maxWaitReached, setMaxWaitReached] = useState(false);
  const [isExiting, setIsExiting] = useState(false);

  const hasStartedExitRef = useRef(false);
  const onFinishRef = useRef(onFinish);
  onFinishRef.current = onFinish;

  // Exit & container animations
  const containerOpacity = useRef(new Animated.Value(1)).current;
  const exitScale = useRef(new Animated.Value(1)).current;

  // Staggered entrance animations
  const emblemOpacity = useRef(new Animated.Value(0)).current;
  const emblemScale = useRef(new Animated.Value(0.88)).current;
  const emblemTranslateY = useRef(new Animated.Value(16)).current;

  const badgeOpacity = useRef(new Animated.Value(0)).current;
  const badgeTranslateY = useRef(new Animated.Value(10)).current;

  const footerOpacity = useRef(new Animated.Value(0)).current;

  // Ambient breathing halo & progress sweep
  const haloBreath = useRef(new Animated.Value(0)).current;
  const progressAnim = useRef(new Animated.Value(0.001)).current;

  useEffect(() => {
    const entranceAnim = Animated.parallel([
      Animated.timing(emblemOpacity, {
        toValue: 1,
        duration: 460,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.spring(emblemScale, {
        toValue: 1,
        friction: 7,
        tension: 58,
        useNativeDriver: true,
      }),
      Animated.timing(emblemTranslateY, {
        toValue: 0,
        duration: 480,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.sequence([
        Animated.delay(200),
        Animated.parallel([
          Animated.timing(badgeOpacity, {
            toValue: 1,
            duration: 360,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
          Animated.timing(badgeTranslateY, {
            toValue: 0,
            duration: 360,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
        ]),
      ]),
      Animated.sequence([
        Animated.delay(320),
        Animated.timing(footerOpacity, {
          toValue: 1,
          duration: 380,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
      ]),
    ]);

    const haloLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(haloBreath, {
          toValue: 1,
          duration: 1400,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(haloBreath, {
          toValue: 0,
          duration: 1400,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ])
    );

    const progressSweep = Animated.sequence([
      Animated.delay(150),
      Animated.timing(progressAnim, {
        toValue: 1,
        duration: 1500,
        easing: Easing.inOut(Easing.cubic),
        useNativeDriver: true,
      }),
    ]);

    entranceAnim.start();
    haloLoop.start();
    progressSweep.start();

    const minTimer = setTimeout(() => setMinHoldDone(true), MIN_HOLD_MS);
    const maxTimer = setTimeout(() => setMaxWaitReached(true), MAX_HOLD_MS);

    return () => {
      clearTimeout(minTimer);
      clearTimeout(maxTimer);
      entranceAnim.stop();
      haloLoop.stop();
      progressSweep.stop();
    };
  }, []);

  useEffect(() => {
    const canDismiss = (minHoldDone && isReady) || maxWaitReached;
    if (!canDismiss || hasStartedExitRef.current) return;

    hasStartedExitRef.current = true;
    setIsExiting(true);

    Animated.parallel([
      Animated.timing(containerOpacity, {
        toValue: 0,
        duration: EXIT_DURATION_MS,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(exitScale, {
        toValue: 1.04,
        duration: EXIT_DURATION_MS,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start(() => {
      onFinishRef.current?.();
    });
  }, [minHoldDone, isReady, maxWaitReached, containerOpacity, exitScale]);

  const outerHaloScale = haloBreath.interpolate({
    inputRange: [0, 1],
    outputRange: [0.96, 1.06],
  });
  const outerHaloOpacity = haloBreath.interpolate({
    inputRange: [0, 1],
    outputRange: [0.35, 0.72],
  });
  const innerHaloScale = haloBreath.interpolate({
    inputRange: [0, 1],
    outputRange: [1.0, 1.04],
  });

  // Compensate for center-origin scaleX so the progress fill grows strictly left-to-right.
  const progressTranslateX = progressAnim.interpolate({
    inputRange: [0.001, 1],
    outputRange: [-PROGRESS_BAR_WIDTH / 2, 0],
  });

  return (
    <Animated.View
      onLayout={onReadyToShow}
      pointerEvents={isExiting ? 'none' : 'auto'}
      style={[
        styles.container,
        {
          opacity: containerOpacity,
          transform: [{ scale: exitScale }],
        },
      ]}
    >
      <LinearGradient
        colors={['#FFFBF6', '#FFF3E4', '#F5DDC1']}
        locations={[0, 0.56, 1]}
        start={{ x: 0.15, y: 0 }}
        end={{ x: 0.85, y: 1 }}
        style={styles.gradient}
      >
        <View style={styles.ambientOrbTop} />
        <View style={styles.ambientOrbBottom} />

        <View style={styles.centerContent}>
          <Animated.View
            style={[
              styles.emblemStage,
              {
                opacity: emblemOpacity,
                transform: [
                  { scale: emblemScale },
                  { translateY: emblemTranslateY },
                ],
              },
            ]}
          >
            <Animated.View
              style={[
                styles.haloOuter,
                {
                  opacity: outerHaloOpacity,
                  transform: [{ scale: outerHaloScale }],
                },
              ]}
            />
            <Animated.View
              style={[
                styles.haloInner,
                {
                  transform: [{ scale: innerHaloScale }],
                },
              ]}
            />
            <Image
              source={require('../../assets/splash-logo.png')}
              style={styles.splashLogo}
              resizeMode="contain"
            />
          </Animated.View>

          <Animated.View
            style={[
              styles.taglinePill,
              {
                opacity: badgeOpacity,
                transform: [{ translateY: badgeTranslateY }],
              },
            ]}
          >
            <Ionicons name="sparkles" size={13} color={Colors.primaryLight} />
            <Text style={styles.taglineText}>AI-Powered Pet Health Assistant</Text>
          </Animated.View>

          <Animated.View style={[styles.progressWrap, { opacity: badgeOpacity }]}>
            <View style={styles.progressTrack}>
              <Animated.View
                style={[
                  styles.progressFill,
                  {
                    transform: [
                      { translateX: progressTranslateX },
                      { scaleX: progressAnim },
                    ],
                  },
                ]}
              />
            </View>
          </Animated.View>
        </View>

        <Animated.View
          style={[
            styles.footer,
            {
              opacity: footerOpacity,
              bottom: Math.max(insets.bottom + 20, 32),
            },
          ]}
        >
          <View style={styles.footerRow}>
            <Ionicons name="paw" size={11} color="#9E745B" />
            <Text style={styles.footerText}>Smart Care for Dogs & Cats</Text>
            <Ionicons name="paw" size={11} color="#9E745B" />
          </View>
        </Animated.View>
      </LinearGradient>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 99999,
    elevation: 999,
  },
  gradient: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
  },
  ambientOrbTop: {
    position: 'absolute',
    top: -110,
    right: -90,
    width: 300,
    height: 300,
    borderRadius: 150,
    backgroundColor: 'rgba(216, 141, 89, 0.14)',
  },
  ambientOrbBottom: {
    position: 'absolute',
    bottom: -130,
    left: -100,
    width: 320,
    height: 320,
    borderRadius: 160,
    backgroundColor: 'rgba(121, 75, 53, 0.08)',
  },
  centerContent: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  emblemStage: {
    width: 268,
    height: 236,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  haloOuter: {
    position: 'absolute',
    width: 244,
    height: 244,
    borderRadius: 122,
    backgroundColor: 'rgba(255, 253, 249, 0.45)',
    borderWidth: 1,
    borderColor: 'rgba(216, 141, 89, 0.22)',
  },
  haloInner: {
    position: 'absolute',
    width: 212,
    height: 212,
    borderRadius: 106,
    backgroundColor: 'rgba(255, 253, 249, 0.72)',
    borderWidth: 1.5,
    borderColor: 'rgba(216, 141, 89, 0.18)',
  },
  splashLogo: {
    width: 224,
    height: 194,
  },
  taglinePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: 'rgba(255, 253, 249, 0.88)',
    paddingHorizontal: 18,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: Colors.border,
    shadowColor: Colors.shadow,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.08,
    shadowRadius: 10,
    elevation: 3,
  },
  taglineText: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.primary,
    letterSpacing: 0.35,
  },
  progressWrap: {
    marginTop: 22,
    alignItems: 'center',
  },
  progressTrack: {
    width: PROGRESS_BAR_WIDTH,
    height: 4,
    borderRadius: 999,
    backgroundColor: 'rgba(121, 75, 53, 0.16)',
    overflow: 'hidden',
  },
  progressFill: {
    width: PROGRESS_BAR_WIDTH,
    height: '100%',
    borderRadius: 999,
    backgroundColor: Colors.primaryLight,
  },
  footer: {
    position: 'absolute',
    alignItems: 'center',
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  footerText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#8C624C',
    letterSpacing: 1.1,
    textTransform: 'uppercase',
  },
});
