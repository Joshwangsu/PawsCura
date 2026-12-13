import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Image,
  Platform,
  StatusBar,
  ActivityIndicator,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import PetCard from '../components/PetCard';
import HealthLogCard from '../components/HealthLogCard';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../services/firebaseConfig';
import { useHealth } from '../context/HealthContext';
import { useAuth } from '../context/AuthContext';
import { useSubscription } from '../context/SubscriptionContext';
import { Colors, Spacing, BorderRadius, Shadows } from '../theme/colors';

const firstNameFromDisplayName = (displayName) => {
  const first = (displayName || '').trim().split(/\s+/)[0];
  return first || 'User';
};

export default function HomeScreen({ navigation }) {
  const insets = useSafeAreaInsets();
  const topInset = Math.max(insets.top, Platform.OS === 'android' ? StatusBar.currentHeight || 0 : 0);
  const { pets, healthLogs, loading: healthLoading, error: healthError } = useHealth();
  const { user } = useAuth();
  const { isPremium } = useSubscription();
  
  const [selectedPet, setSelectedPet] = useState(pets.length > 0 ? pets[0].id : null);
  const recentLogs = healthLogs.slice(0, 2);

  useEffect(() => {
    if (pets.length === 0) {
      setSelectedPet(null);
    } else if (!selectedPet || !pets.some((p) => p.id === selectedPet)) {
      setSelectedPet(pets[0].id);
    }
  }, [pets, selectedPet]);

  const [firstName, setFirstName] = useState(() => firstNameFromDisplayName(user?.displayName));
  const initial = firstName.charAt(0).toUpperCase();

  useEffect(() => {
    let cancelled = false;
    const fallback = firstNameFromDisplayName(user?.displayName);

    if (!user?.uid) {
      setFirstName(fallback);
      return undefined;
    }

    getDoc(doc(db, 'users', user.uid))
      .then((snap) => {
        if (cancelled) return;
        const stored = snap.exists() ? snap.data()?.firstName?.trim() : '';
        setFirstName(stored || fallback);
      })
      .catch(() => {
        if (!cancelled) setFirstName(fallback);
      });

    return () => {
      cancelled = true;
    };
  }, [user?.uid, user?.displayName]);

  const getGreeting = () => {
    const hour = new Date().getHours();
    if (hour < 12) return 'Good Morning!';
    if (hour < 18) return 'Good Afternoon!';
    return 'Good Evening!';
  };

  return (
    <View style={styles.safe}>
      <ScrollView
        style={styles.scroll}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.content}
      >
        <LinearGradient
          colors={[Colors.primary, Colors.primaryLight]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[styles.header, { paddingTop: topInset + Spacing.lg }]}
        >
          <View style={styles.headerInner}>
            <View style={styles.headerLeft}>
              <Text style={styles.greetingLabel}>{getGreeting()}</Text>
              <Text style={styles.greetingName} numberOfLines={1}>Hello, {firstName}</Text>
              <Text style={styles.greetingSubtext} numberOfLines={1}>How are your pets today?</Text>
            </View>

            <View style={styles.headerRight}>
              <TouchableOpacity 
                style={styles.settingsHeaderBtn} 
                onPress={() => navigation.navigate('Settings')} 
                activeOpacity={0.7}
              >
                <Ionicons name="settings-outline" size={22} color="#fff" />
              </TouchableOpacity>

              <View style={styles.avatar}>
                <Text style={styles.avatarText}>
                  {initial}
                </Text>
              </View>
            </View>
          </View>

        </LinearGradient>

        <View style={styles.premiumBannerContainer}>
          {isPremium ? (
            <LinearGradient
              colors={['#794B35', Colors.primary]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={styles.premiumBanner}
            >
              <View style={styles.premiumBannerLeft}>
                <Ionicons name="sparkles" size={20} color="#F59E0B" />
                <View style={{ marginLeft: 12 }}>
                  <Text style={styles.premiumTitle}>PawsCura Premium Active</Text>
                  <Text style={styles.premiumSubtitle}>You have unlimited scans, logs, and pets.</Text>
                </View>
              </View>
            </LinearGradient>
          ) : (
            <TouchableOpacity
              activeOpacity={0.9}
              onPress={() => navigation.navigate('Paywall')}
              style={[styles.premiumBanner, styles.premiumBannerFree]}
            >
              <LinearGradient
                colors={['#F59E0B', '#D97706']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={styles.premiumGradient}
              >
                <View style={styles.premiumBannerLeft}>
                  <Ionicons name="star" size={22} color="#fff" />
                  <View style={{ flex: 1, marginLeft: 12 }}>
                    <Text style={styles.premiumTitle}>Upgrade to Premium</Text>
                    <Text style={styles.premiumSubtitle}>Get unlimited scans, save multiple pets & logs!</Text>
                  </View>
                </View>
                <Ionicons name="chevron-forward" size={18} color="#fff" />
              </LinearGradient>
            </TouchableOpacity>
          )}
        </View>

        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>My Pets</Text>
            <TouchableOpacity
              style={styles.seeAllBtn}
              onPress={() => navigation.navigate('Pets')}
              activeOpacity={0.7}
            >
              <Text style={styles.seeAllText}>See All</Text>
              <Ionicons name="chevron-forward" size={14} color={Colors.primary} />
            </TouchableOpacity>
          </View>

          {healthLoading && pets.length === 0 ? (
            <View style={[styles.emptyCard, { marginHorizontal: Spacing.md }]}>
              <ActivityIndicator size="small" color={Colors.primary} />
              <Text style={[styles.emptySubtext, { marginTop: 8 }]}>Loading pets...</Text>
            </View>
          ) : healthError && pets.length === 0 ? (
            <View style={[styles.emptyCard, { marginHorizontal: Spacing.md }]}>
              <Ionicons name="cloud-offline-outline" size={28} color={Colors.danger} />
              <Text style={styles.emptyTitle}>Connection Issue</Text>
              <Text style={styles.emptySubtext}>{healthError}</Text>
            </View>
          ) : pets.length === 0 ? (
            <TouchableOpacity 
              style={[styles.emptyCard, { marginHorizontal: Spacing.md }]} 
              activeOpacity={0.7}
              onPress={() => navigation.navigate('Pets')}
            >
              <Image
                source={require('../../assets/NoPetsYet.png')}
                style={styles.emptyPetMascot}
                resizeMode="contain"
              />
              <Text style={styles.emptyTitle}>No Pets Added</Text>
              <Text style={styles.emptySubtext}>Tap here to register your first furry friend!</Text>
            </TouchableOpacity>
          ) : pets.length === 1 ? (
            <View style={{ paddingHorizontal: Spacing.md }}>
              <PetCard
                pet={pets[0]}
                fullWidth
                isSelected={selectedPet === pets[0].id}
                onPress={() => {
                  setSelectedPet(pets[0].id);
                  navigation.navigate('Pets', { petId: pets[0].id });
                }}
              />
            </View>
          ) : (
            <FlatList
              data={pets}
              keyExtractor={(item) => item.id}
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.petsList}
              renderItem={({ item }) => (
                <PetCard
                  pet={item}
                  isSelected={selectedPet === item.id}
                  onPress={() => {
                    setSelectedPet(item.id);
                    navigation.navigate('Pets', { petId: item.id });
                  }}
                />
              )}
            />
          )}
        </View>

        <View style={[styles.section, styles.lastSection]}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>Recent Activity</Text>
            <TouchableOpacity
              style={styles.seeAllBtn}
              onPress={() => navigation.navigate('Records')}
              activeOpacity={0.7}
            >
              <Text style={styles.seeAllText}>View All</Text>
              <Ionicons name="chevron-forward" size={14} color={Colors.primary} />
            </TouchableOpacity>
          </View>

          {healthLoading && recentLogs.length === 0 ? (
            <View style={[styles.emptyCard, { marginHorizontal: Spacing.md }]}>
              <ActivityIndicator size="small" color={Colors.primary} />
              <Text style={[styles.emptySubtext, { marginTop: 8 }]}>Loading health records...</Text>
            </View>
          ) : healthError && recentLogs.length === 0 ? (
            <View style={[styles.emptyCard, { marginHorizontal: Spacing.md }]}>
              <Ionicons name="cloud-offline-outline" size={28} color={Colors.danger} />
              <Text style={styles.emptyTitle}>Connection Issue</Text>
              <Text style={styles.emptySubtext}>{healthError}</Text>
            </View>
          ) : recentLogs.length === 0 ? (
            <TouchableOpacity 
              style={[styles.emptyCard, { marginHorizontal: Spacing.md }]} 
              activeOpacity={0.7}
              onPress={() => navigation.navigate('Scan')}
            >
              <Image
                source={require('../../assets/NoHealthRecords.png')}
                style={styles.emptyHealthMascot}
                resizeMode="contain"
              />
              <Text style={styles.emptyTitle}>No Health Records</Text>
              <Text style={styles.emptySubtext}>Use the AI Assessment tool to generate a health report.</Text>
            </TouchableOpacity>
          ) : (
            recentLogs.map((log) => (
              <HealthLogCard key={log.id} log={log} />
            ))
          )}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  scroll: { 
    flex: 1,
    backgroundColor: Colors.background,
  },
  content: { paddingBottom: 130 },

  header: {
    paddingTop: 60,
    paddingBottom: Spacing.xl,
    paddingHorizontal: Spacing.lg,
    borderBottomLeftRadius: 28,
    borderBottomRightRadius: 28,
  },
  headerInner: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  headerLeft: {
    flex: 1,
    paddingRight: Spacing.md,
  },
  greetingLabel: {
    fontSize: 13,
    color: 'rgba(255,255,255,0.75)',
    marginBottom: 2,
  },
  greetingName: {
    fontSize: 24,
    fontWeight: '800',
    color: Colors.textInverse,
    letterSpacing: -0.3,
  },
  greetingSubtext: {
    fontSize: 13,
    color: 'rgba(255,255,255,0.75)',
    marginTop: 2,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  settingsHeaderBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 6,
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(255,255,255,0.3)',
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.5)',
  },
  avatarText: {
    fontSize: 18,
    fontWeight: '800',
    color: Colors.textInverse,
  },

  emptyCard: {
    backgroundColor: Colors.card,
    borderRadius: BorderRadius.xl,
    padding: Spacing.xl,
    alignItems: 'center',
    justifyContent: 'center',
    ...Shadows.md,
    borderWidth: 2,
    borderColor: Colors.border,
    borderStyle: 'dashed',
  },
  emptyIconBox: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: Colors.primaryBg,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: Spacing.md,
  },
  emptyPetMascot: {
    width: 128,
    height: 115,
    marginBottom: Spacing.sm,
  },
  emptyHealthMascot: {
    width: 112,
    height: 135,
    marginBottom: Spacing.sm,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: Colors.textPrimary,
    marginBottom: 4,
  },
  emptySubtext: {
    fontSize: 13,
    color: Colors.textSecondary,
    textAlign: 'center',
  },

  ctaWrapper: {
    marginHorizontal: Spacing.md,
    marginTop: Spacing.lg,
    position: 'relative',
  },
  ctaBtn: {
    borderRadius: BorderRadius.lg,
    overflow: 'hidden',
    ...Shadows.md,
  },
  ctaGradient: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: Spacing.md,
  },
  ctaLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    flex: 1,
  },
  ctaIconBox: {
    width: 52,
    height: 52,
    backgroundColor: 'rgba(255,255,255,0.2)',
    borderRadius: BorderRadius.md,
    justifyContent: 'center',
    alignItems: 'center',
  },
  ctaTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: Colors.textInverse,
    marginBottom: 3,
  },
  ctaSubtitle: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.75)',
  },
  ctaArrow: {
    width: 32,
    height: 32,
    backgroundColor: 'rgba(255,255,255,0.15)',
    borderRadius: 16,
    justifyContent: 'center',
    alignItems: 'center',
  },
  ctaBadge: {
    position: 'absolute',
    top: -8,
    right: 12,
    backgroundColor: Colors.warning,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: BorderRadius.full,
  },
  ctaBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: Colors.textInverse,
  },

  section: {
    marginTop: Spacing.xl,
  },
  lastSection: {
    marginBottom: 110,
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: Spacing.md,
    marginBottom: Spacing.md,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: Colors.textPrimary,
  },
  seeAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  seeAllText: {
    fontSize: 13,
    color: Colors.primary,
    fontWeight: '600',
  },
  petsList: {
    paddingHorizontal: Spacing.md,
    paddingBottom: 4,
  },

  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: Spacing.lg,
  },
  logoutModal: {
    backgroundColor: Colors.card,
    borderRadius: BorderRadius.xl,
    padding: Spacing.xl,
    width: '100%',
    alignItems: 'center',
    ...Shadows.lg,
  },
  logoutIconBox: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: Colors.dangerBg,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: Spacing.md,
  },
  logoutTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: Colors.textPrimary,
    marginBottom: 8,
  },
  logoutSubtext: {
    fontSize: 15,
    color: Colors.textSecondary,
    textAlign: 'center',
    marginBottom: Spacing.xl,
  },
  logoutActions: {
    flexDirection: 'row',
    gap: Spacing.md,
    width: '100%',
  },
  logoutCancelBtn: {
    flex: 1,
    paddingVertical: 14,
    backgroundColor: Colors.inputBg,
    borderRadius: BorderRadius.md,
    alignItems: 'center',
  },
  logoutCancelText: {
    fontSize: 15,
    fontWeight: '700',
    color: Colors.textSecondary,
  },
  logoutConfirmBtn: {
    flex: 1,
    paddingVertical: 14,
    backgroundColor: Colors.danger,
    borderRadius: BorderRadius.md,
    alignItems: 'center',
  },
  logoutConfirmText: {
    fontSize: 15,
    fontWeight: '700',
    color: Colors.textInverse,
  },
  premiumBannerContainer: {
    marginHorizontal: Spacing.md,
    marginTop: Spacing.md,
    marginBottom: Spacing.sm,
    borderRadius: BorderRadius.lg,
    overflow: 'hidden',
    ...Shadows.sm,
  },
  premiumBanner: {
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  premiumBannerFree: {
    padding: 0,
  },
  premiumGradient: {
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
  },
  premiumBannerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },
  premiumTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#fff',
  },
  premiumSubtitle: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.85)',
    marginTop: 2,
    lineHeight: 16,
  },

});
