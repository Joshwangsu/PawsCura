import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  TextInput,
  KeyboardAvoidingView,
  Platform,
  StatusBar,
  ActivityIndicator,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { signOut, updateProfile, sendPasswordResetEmail } from 'firebase/auth';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { auth, db } from '../services/firebaseConfig';
import { useAuth } from '../context/AuthContext';
import { useSubscription, PREMIUM_PLAN_CONFIG } from '../context/SubscriptionContext';
import { Colors, Spacing, BorderRadius, Shadows } from '../theme/colors';
import { showAlert } from '../components/CustomAlert';

function parseDisplayNameParts(fullName = '') {
  const tokens = String(fullName || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) {
    return { firstName: '', middleInitial: '', lastName: '' };
  }
  if (tokens.length === 1) {
    return { firstName: tokens[0], middleInitial: '', lastName: '' };
  }
  if (tokens.length >= 3 && /^[A-Za-z]{1,2}\.?$/.test(tokens[1])) {
    return {
      firstName: tokens[0],
      middleInitial: tokens[1].replace(/\./g, '').toUpperCase(),
      lastName: tokens.slice(2).join(' '),
    };
  }
  return {
    firstName: tokens[0],
    middleInitial: '',
    lastName: tokens.slice(1).join(' '),
  };
}

function getDaysRemaining(endDate) {
  if (!endDate) return null;
  const diffMs = endDate.getTime() - Date.now();
  if (diffMs <= 0) return 0;
  return Math.ceil(diffMs / (1000 * 60 * 60 * 24));
}

export default function SettingsScreen({ navigation }) {
  const insets = useSafeAreaInsets();
  const topInset = Math.max(insets.top, Platform.OS === 'android' ? StatusBar.currentHeight || 0 : 0);
  const { user, reloadUser } = useAuth();
  const {
    isPremium,
    subscriptionStatus,
    subscriptionEndDate,
    subscriptionStartDate,
    scanUsage,
    cancelSubscription,
    resumeSubscription,
  } = useSubscription();

  const fallbackParts = parseDisplayNameParts(user?.displayName || '');
  const [firstName, setFirstName] = useState(fallbackParts.firstName);
  const [middleInitial, setMiddleInitial] = useState(fallbackParts.middleInitial);
  const [lastName, setLastName] = useState(fallbackParts.lastName);
  const [savedProfile, setSavedProfile] = useState(fallbackParts);
  const [settingsEmail] = useState(user?.email || '');
  const [isSavingSettings, setIsSavingSettings] = useState(false);
  const [isCancellingSub, setIsCancellingSub] = useState(false);
  const [isResumingSub, setIsResumingSub] = useState(false);
  const [isSendingReset, setIsSendingReset] = useState(false);

  useEffect(() => {
    let mounted = true;
    async function loadUserProfile() {
      if (!user?.uid) return;
      try {
        const snap = await getDoc(doc(db, 'users', user.uid));
        if (snap.exists() && mounted) {
          const data = snap.data();
          const parsed = parseDisplayNameParts(data.username || user.displayName || '');
          const f = (data.firstName ?? parsed.firstName ?? '').trim();
          const mi = String(data.middleInitial ?? parsed.middleInitial ?? '')
            .replace(/\./g, '')
            .trim()
            .toUpperCase();
          const l = (data.lastName ?? parsed.lastName ?? '').trim();
          setFirstName(f);
          setMiddleInitial(mi);
          setLastName(l);
          setSavedProfile({ firstName: f, middleInitial: mi, lastName: l });
        }
      } catch (err) {
        console.warn('Could not load profile details:', err?.message);
      }
    }
    loadUserProfile();
    return () => {
      mounted = false;
    };
  }, [user?.uid]);

  const displayName =
    [firstName.trim(), middleInitial.trim() ? `${middleInitial.trim().replace(/\./g, '').toUpperCase()}.` : '', lastName.trim()]
      .filter(Boolean)
      .join(' ') ||
    user?.displayName ||
    'User';
  const initial = displayName.charAt(0).toUpperCase();

  const hasProfileChanges =
    firstName.trim() !== savedProfile.firstName ||
    middleInitial.trim().replace(/\./g, '').toUpperCase() !== savedProfile.middleInitial ||
    lastName.trim() !== savedProfile.lastName;

  const isCancelledWithAccess = Boolean(
    isPremium && subscriptionStatus === 'cancelled' && subscriptionEndDate
  );
  const isExpiredSub = Boolean(!isPremium && subscriptionStatus === 'expired');
  const daysRemaining = getDaysRemaining(subscriptionEndDate);

  const formatSubDate = (d) => {
    if (!d) return '';
    try {
      return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    } catch {
      return '';
    }
  };

  const handleCancelSubscription = () => {
    if (isCancelledWithAccess) {
      showAlert({
        title: 'Already Cancelled',
        message: `Auto-renewal is disabled. Your Premium features remain active until ${formatSubDate(subscriptionEndDate)}.`,
        type: 'info',
      });
      return;
    }
    const periodNote =
      subscriptionEndDate && subscriptionEndDate.getTime() > Date.now()
        ? `Auto-renewal will be disabled and your Premium features will stay active until ${formatSubDate(subscriptionEndDate)}.`
        : 'You will be reverted to the Free plan immediately.';
    showAlert({
      title: 'Cancel Subscription?',
      message: `Are you sure you want to cancel your PawsCura Premium membership? ${periodNote}`,
      type: 'confirm',
      buttons: [
        { text: 'Keep Premium', style: 'cancel' },
        {
          text: 'Yes, Cancel',
          style: 'destructive',
          onPress: async () => {
            setIsCancellingSub(true);
            try {
              const res = await cancelSubscription();
              const msg = res?.retainsAccessUntil
                ? `Auto-renewal has been cancelled. Your Premium access remains active until ${formatSubDate(res.retainsAccessUntil)}.`
                : 'Your Premium subscription has been cancelled and your account is now on the Free plan.';
              showAlert({
                title: 'Subscription Cancelled',
                message: msg,
                type: 'success',
              });
            } catch (err) {
              console.error('Cancel subscription error:', err);
              showAlert({
                title: 'Cancellation Failed',
                message: err?.message || 'Unable to cancel subscription right now. Please try again.',
                type: 'error',
              });
            } finally {
              setIsCancellingSub(false);
            }
          },
        },
      ],
    });
  };

  const handleResumeSubscription = () => {
    showAlert({
      title: 'Resume Premium Plan?',
      message: `Reactivate your PawsCura Premium subscription? Your current period ends on ${formatSubDate(subscriptionEndDate)}.`,
      type: 'confirm',
      buttons: [
        { text: 'Not Now', style: 'cancel' },
        {
          text: 'Resume Plan',
          style: 'default',
          onPress: async () => {
            setIsResumingSub(true);
            try {
              const res = await resumeSubscription();
              showAlert({
                title: 'Subscription Resumed',
                message: `Your Premium subscription is active again and expires on ${formatSubDate(res?.endDate)}.`,
                type: 'success',
              });
            } catch (err) {
              console.error('Resume subscription error:', err);
              showAlert({
                title: 'Unable to Resume',
                message: err?.message || 'Could not restore auto-renewal. Please try again.',
                type: 'error',
              });
            } finally {
              setIsResumingSub(false);
            }
          },
        },
      ],
    });
  };

  const handleSaveSettings = async () => {
    const trimmedFirst = firstName.trim();
    const rawMI = middleInitial.trim().replace(/\./g, '').toUpperCase();
    const trimmedLast = lastName.trim();

    if (!trimmedFirst || trimmedFirst.length < 2 || trimmedFirst.length > 35 || !/^[A-Za-zÀ-ÖØ-öø-ÿ\s'-]+$/.test(trimmedFirst)) {
      showAlert({
        title: 'Invalid First Name',
        message: 'First name must be 2–35 characters and contain letters only.',
        type: 'error',
      });
      return;
    }
    if (rawMI && !/^[A-Za-z]{1,2}$/.test(rawMI)) {
      showAlert({
        title: 'Invalid Middle Initial',
        message: 'Middle initial must be 1–2 letters.',
        type: 'error',
      });
      return;
    }
    if (!trimmedLast || trimmedLast.length < 2 || trimmedLast.length > 35 || !/^[A-Za-zÀ-ÖØ-öø-ÿ\s'-]+$/.test(trimmedLast)) {
      showAlert({
        title: 'Invalid Last Name',
        message: 'Last name must be 2–35 characters and contain letters only.',
        type: 'error',
      });
      return;
    }

    const formattedMI = rawMI ? `${rawMI}.` : '';
    const fullName = [trimmedFirst, formattedMI, trimmedLast].filter(Boolean).join(' ');

    setIsSavingSettings(true);
    try {
      await updateProfile(auth.currentUser, {
        displayName: fullName,
      });
      if (reloadUser) {
        await reloadUser();
      }

      const userDocRef = doc(db, 'users', user.uid);
      await setDoc(
        userDocRef,
        {
          firstName: trimmedFirst,
          middleInitial: formattedMI,
          lastName: trimmedLast,
          username: fullName,
          email: settingsEmail.trim(),
        },
        { merge: true }
      );

      setSavedProfile({
        firstName: trimmedFirst,
        middleInitial: rawMI,
        lastName: trimmedLast,
      });

      showAlert({
        title: 'Profile Updated',
        message: 'Your personal information has been saved successfully!',
        type: 'success',
      });
    } catch (error) {
      console.error('Error saving profile:', error);
      showAlert({
        title: 'Error',
        message: 'Failed to update profile settings.',
        type: 'error',
      });
    } finally {
      setIsSavingSettings(false);
    }
  };

  const handlePasswordReset = () => {
    if (!user?.email) return;
    showAlert({
      title: 'Reset Password?',
      message: `We will send a password reset link to ${user.email}.`,
      type: 'confirm',
      buttons: [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Send Link',
          style: 'default',
          onPress: async () => {
            setIsSendingReset(true);
            try {
              await sendPasswordResetEmail(auth, user.email);
              showAlert({
                title: 'Reset Email Sent',
                message: `Check your inbox (${user.email}) for instructions to reset your password.`,
                type: 'success',
              });
            } catch (err) {
              console.error('Password reset error:', err);
              showAlert({
                title: 'Error',
                message: 'Could not send password reset email. Please try again later.',
                type: 'error',
              });
            } finally {
              setIsSendingReset(false);
            }
          },
        },
      ],
    });
  };

  const handleLogout = async () => {
    showAlert({
      title: 'Log Out',
      message: 'Are you sure you want to log out of PawsCura?',
      type: 'confirm',
      buttons: [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Log Out',
          style: 'destructive',
          onPress: async () => {
            try {
              await signOut(auth);
            } catch (error) {
              console.error('Logout Error:', error);
            }
          },
        },
      ],
    });
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      style={styles.safe}
    >
      <LinearGradient
        colors={[Colors.primary, Colors.primaryLight]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[styles.header, { paddingTop: topInset + Spacing.md }]}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <TouchableOpacity
            onPress={() => navigation.goBack()}
            style={styles.backBtn}
            activeOpacity={0.7}
          >
            <Ionicons name="arrow-back" size={22} color="#fff" />
          </TouchableOpacity>
          <View style={styles.headerIconWrap}>
            <Ionicons name="settings-sharp" size={20} color={Colors.primary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.headerTitle}>User Settings</Text>
            <Text style={styles.headerSub} numberOfLines={1}>
              Manage your account, profile, and plans
            </Text>
          </View>
        </View>
      </LinearGradient>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scrollBody}
        keyboardShouldPersistTaps="handled"
      >
        {/* Profile Header Card */}
        <View style={styles.profileCard}>
          <View style={styles.profileAvatarContainer}>
            <LinearGradient
              colors={[Colors.primary, '#F59E0B']}
              style={styles.avatarGradientBorder}
            >
              <View style={styles.avatarLarge}>
                <Text style={styles.avatarText}>{initial}</Text>
              </View>
            </LinearGradient>
            <View style={styles.badgeContainer}>
              <Text style={[styles.badgeText, isPremium ? styles.badgePremium : styles.badgeFree]}>
                {isPremium ? 'PREMIUM PRO' : 'FREE ACCOUNT'}
              </Text>
            </View>
          </View>
          <Text style={styles.profileName}>{displayName}</Text>
          <Text style={styles.profileEmail}>{user?.email}</Text>
        </View>

        {/* Personal Information Card */}
        <View style={styles.sectionCard}>
          <View style={styles.sectionHeader}>
            <Ionicons name="person-circle-outline" size={22} color={Colors.primary} />
            <Text style={styles.sectionTitle}>Personal Information</Text>
          </View>

          <View style={styles.nameRow}>
            <View style={[styles.inputGroup, { flex: 1 }]}>
              <Text style={styles.inputLabel}>First Name *</Text>
              <View style={styles.inputWrapper}>
                <Ionicons name="person-outline" size={17} color={Colors.textSecondary} style={styles.inputIcon} />
                <TextInput
                  style={styles.textInput}
                  placeholder="First name"
                  placeholderTextColor={Colors.textMuted}
                  maxLength={35}
                  value={firstName}
                  onChangeText={(v) =>
                    setFirstName(v.replace(/[^A-Za-zÀ-ÖØ-öø-ÿ\s'-]/g, '').slice(0, 35))
                  }
                  autoCapitalize="words"
                />
              </View>
            </View>

            <View style={[styles.inputGroup, { width: 72 }]}>
              <Text style={styles.inputLabel}>M.I.</Text>
              <View style={[styles.inputWrapper, { paddingHorizontal: 8 }]}>
                <TextInput
                  style={[styles.textInput, { textAlign: 'center' }]}
                  placeholder="M"
                  placeholderTextColor={Colors.textMuted}
                  maxLength={2}
                  value={middleInitial}
                  onChangeText={(v) =>
                    setMiddleInitial(v.replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 2))
                  }
                  autoCapitalize="characters"
                />
              </View>
            </View>
          </View>

          <View style={styles.inputGroup}>
            <Text style={styles.inputLabel}>Last Name *</Text>
            <View style={styles.inputWrapper}>
              <Ionicons name="person-outline" size={17} color={Colors.textSecondary} style={styles.inputIcon} />
              <TextInput
                style={styles.textInput}
                placeholder="Last name"
                placeholderTextColor={Colors.textMuted}
                maxLength={35}
                value={lastName}
                onChangeText={(v) =>
                  setLastName(v.replace(/[^A-Za-zÀ-ÖØ-öø-ÿ\s'-]/g, '').slice(0, 35))
                }
                autoCapitalize="words"
              />
            </View>
          </View>

          <View style={styles.inputGroup}>
            <View style={styles.emailLabelRow}>
              <Text style={styles.inputLabel}>Registered Email</Text>
              {user?.emailVerified && (
                <View style={styles.verifiedPill}>
                  <Ionicons name="checkmark-circle" size={12} color={Colors.success} />
                  <Text style={styles.verifiedPillText}>Verified</Text>
                </View>
              )}
            </View>
            <View style={[styles.inputWrapper, styles.inputWrapperDisabled]}>
              <Ionicons name="mail-outline" size={18} color={Colors.textMuted} style={styles.inputIcon} />
              <TextInput
                style={[styles.textInput, { color: Colors.textSecondary }]}
                placeholder="Email Address"
                placeholderTextColor={Colors.textMuted}
                value={settingsEmail}
                editable={false}
              />
            </View>
          </View>

          <TouchableOpacity
            style={[
              styles.saveBtn,
              (!hasProfileChanges || isSavingSettings) && styles.saveBtnDisabled,
            ]}
            onPress={handleSaveSettings}
            activeOpacity={0.8}
            disabled={!hasProfileChanges || isSavingSettings}
          >
            {isSavingSettings ? (
              <ActivityIndicator size="small" color="#fff" />
            ) : (
              <>
                <Ionicons name="checkmark-circle-outline" size={18} color="#fff" />
                <Text style={styles.saveBtnText}>
                  {hasProfileChanges ? 'Save Profile Changes' : 'Profile Up to Date'}
                </Text>
              </>
            )}
          </TouchableOpacity>
        </View>

        {/* Subscription Plan Management Card */}
        <View style={styles.sectionCard}>
          <View style={styles.sectionHeader}>
            <Ionicons name="card-outline" size={22} color={Colors.primary} />
            <Text style={styles.sectionTitle}>Subscription Plan</Text>
          </View>

          {isPremium ? (
            <LinearGradient
              colors={['#794B35', Colors.primaryLight]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.membershipCardActive}
            >
              <View style={styles.membershipHeaderRow}>
                <View style={styles.membershipInner}>
                  <View style={styles.membershipIconCircle}>
                    <Ionicons name="sparkles" size={20} color="#F59E0B" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.membershipTitleActive}>PawsCura Premium</Text>
                    <Text style={styles.membershipPriceText}>{PREMIUM_PLAN_CONFIG.priceDisplay} / month</Text>
                  </View>
                </View>

                <View
                  style={[
                    styles.statusPill,
                    isCancelledWithAccess ? styles.statusPillWarning : styles.statusPillActive,
                  ]}
                >
                  <Text
                    style={[
                      styles.statusPillText,
                      isCancelledWithAccess ? styles.statusPillTextWarning : styles.statusPillTextActive,
                    ]}
                  >
                    {isCancelledWithAccess ? 'CANCELLING' : 'ACTIVE'}
                  </Text>
                </View>
              </View>

              {/* Billing & Expiration Info */}
              <View style={styles.subDetailsBox}>
                <View style={styles.subDetailRow}>
                  <View style={styles.subDetailLabelWrap}>
                    <Ionicons name="calendar-outline" size={14} color="rgba(255,255,255,0.8)" />
                    <Text style={styles.subDetailLabel}>Expires On</Text>
                  </View>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Text style={styles.subDetailValue}>
                      {subscriptionEndDate ? formatSubDate(subscriptionEndDate) : 'Active Membership'}
                    </Text>
                    {daysRemaining !== null && (
                      <View style={styles.daysLeftPill}>
                        <Text style={styles.daysLeftText}>
                          {daysRemaining === 0 ? 'Today' : `${daysRemaining}d left`}
                        </Text>
                      </View>
                    )}
                  </View>
                </View>

                {subscriptionStartDate && (
                  <View style={styles.subDetailRow}>
                    <View style={styles.subDetailLabelWrap}>
                      <Ionicons name="time-outline" size={14} color="rgba(255,255,255,0.8)" />
                      <Text style={styles.subDetailLabel}>Started On</Text>
                    </View>
                    <Text style={styles.subDetailValue}>{formatSubDate(subscriptionStartDate)}</Text>
                  </View>
                )}
              </View>

              {/* Management Action Buttons */}
              <View style={styles.subActionsRow}>
                <TouchableOpacity
                  style={styles.subSecondaryBtn}
                  onPress={() => navigation.navigate('Paywall')}
                  activeOpacity={0.8}
                >
                  <Ionicons name="layers-outline" size={15} color="#fff" />
                  <Text style={styles.subSecondaryBtnText}>View Plans</Text>
                </TouchableOpacity>

                {isCancelledWithAccess ? (
                  <TouchableOpacity
                    style={styles.subResumeBtn}
                    onPress={handleResumeSubscription}
                    disabled={isResumingSub}
                    activeOpacity={0.85}
                  >
                    {isResumingSub ? (
                      <ActivityIndicator size="small" color={Colors.primary} />
                    ) : (
                      <>
                        <Ionicons name="refresh" size={15} color={Colors.primary} />
                        <Text style={styles.subResumeBtnText}>Resume Plan</Text>
                      </>
                    )}
                  </TouchableOpacity>
                ) : (
                  <TouchableOpacity
                    style={styles.membershipBtnCancel}
                    onPress={handleCancelSubscription}
                    disabled={isCancellingSub}
                    activeOpacity={0.8}
                  >
                    {isCancellingSub ? (
                      <ActivityIndicator size="small" color="#FCA5A5" />
                    ) : (
                      <Text style={styles.membershipBtnCancelText}>Cancel Plan</Text>
                    )}
                  </TouchableOpacity>
                )}
              </View>
            </LinearGradient>
          ) : (
            <LinearGradient
              colors={['#F59E0B', '#D97706']}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.membershipCardFree}
            >
              <View style={styles.membershipHeaderRow}>
                <View style={styles.membershipInner}>
                  <View style={styles.membershipIconCircleFree}>
                    <Ionicons name="star" size={20} color="#fff" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.membershipTitleFree}>Free Plan</Text>
                    <Text style={styles.membershipPriceText}>{PREMIUM_PLAN_CONFIG.freePriceMonthlyDisplay} / month</Text>
                  </View>
                </View>

                <View style={[styles.statusPill, isExpiredSub ? styles.statusPillExpired : styles.statusPillFree]}>
                  <Text style={[styles.statusPillText, { color: isExpiredSub ? '#991B1B' : '#92400E' }]}>
                    {isExpiredSub ? 'EXPIRED' : 'CURRENT'}
                  </Text>
                </View>
              </View>

              <View style={styles.subDetailsBox}>
                {isExpiredSub && subscriptionEndDate && (
                  <View style={styles.subDetailRow}>
                    <View style={styles.subDetailLabelWrap}>
                      <Ionicons name="alert-circle-outline" size={14} color="#fff" />
                      <Text style={styles.subDetailLabel}>Last Plan Ended</Text>
                    </View>
                    <Text style={styles.subDetailValue}>{formatSubDate(subscriptionEndDate)}</Text>
                  </View>
                )}

                <View style={styles.subDetailRow}>
                  <View style={styles.subDetailLabelWrap}>
                    <Ionicons name="scan-outline" size={14} color="rgba(255,255,255,0.9)" />
                    <Text style={styles.subDetailLabel}>Daily AI Scans</Text>
                  </View>
                  <Text style={styles.subDetailValue}>
                    {Math.min(scanUsage?.count || 0, 1)} / 1 used today
                  </Text>
                </View>
              </View>

              <TouchableOpacity
                style={styles.membershipBtnUpgrade}
                onPress={() => navigation.navigate('Paywall')}
                activeOpacity={0.85}
              >
                <Ionicons name="diamond-outline" size={16} color="#D97706" />
                <Text style={styles.membershipBtnUpgradeText}>
                  {isExpiredSub
                    ? `Renew Premium (${PREMIUM_PLAN_CONFIG.priceDisplay}${PREMIUM_PLAN_CONFIG.intervalLabel})`
                    : `Upgrade to Premium (${PREMIUM_PLAN_CONFIG.priceDisplay}${PREMIUM_PLAN_CONFIG.intervalLabel})`}
                </Text>
              </TouchableOpacity>
            </LinearGradient>
          )}

          <TouchableOpacity
            style={styles.historyRowBtn}
            onPress={() => navigation.navigate('PurchaseHistory')}
            activeOpacity={0.8}
          >
            <View style={styles.historyRowLeft}>
              <View style={styles.historyRowIconWrap}>
                <Ionicons name="receipt-outline" size={18} color={Colors.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.historyRowTitle}>Purchase History</Text>
                <Text style={styles.historyRowSub}>View receipts and billing activity</Text>
              </View>
            </View>
            <Ionicons name="chevron-forward" size={18} color={Colors.textMuted} />
          </TouchableOpacity>
        </View>

        {/* Account Options Card */}
        <View style={styles.sectionCard}>
          <View style={styles.sectionHeader}>
            <Ionicons name="shield-checkmark-outline" size={22} color={Colors.primary} />
            <Text style={styles.sectionTitle}>Account Security & Session</Text>
          </View>

          <View style={styles.actionButtonsContainer}>
            <TouchableOpacity
              style={styles.resetBtn}
              onPress={handlePasswordReset}
              activeOpacity={0.8}
              disabled={isSendingReset}
            >
              {isSendingReset ? (
                <ActivityIndicator size="small" color={Colors.primary} />
              ) : (
                <>
                  <Ionicons name="key-outline" size={18} color={Colors.primary} />
                  <Text style={styles.resetBtnText}>Send Password Reset Email</Text>
                </>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.logoutBtn}
              onPress={handleLogout}
              activeOpacity={0.8}
            >
              <Ionicons name="log-out-outline" size={18} color={Colors.danger} />
              <Text style={styles.logoutBtnText}>Log Out Account</Text>
            </TouchableOpacity>
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  header: {
    paddingHorizontal: Spacing.lg,
    paddingTop: 60,
    paddingBottom: Spacing.xl,
    borderBottomLeftRadius: 28,
    borderBottomRightRadius: 28,
    ...Shadows.md,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.15)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerIconWrap: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
    ...Shadows.sm,
  },
  headerTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: '#fff',
    letterSpacing: -0.5,
  },
  headerSub: {
    fontSize: 12,
    color: 'rgba(255, 255, 255, 0.85)',
    marginTop: 2,
  },
  scrollBody: {
    padding: Spacing.md,
    paddingBottom: 40,
  },
  profileCard: {
    backgroundColor: Colors.card,
    borderRadius: BorderRadius.xl,
    padding: Spacing.xl,
    alignItems: 'center',
    marginBottom: Spacing.md,
    borderWidth: 1,
    borderColor: Colors.border,
    ...Shadows.sm,
  },
  profileAvatarContainer: {
    alignItems: 'center',
    marginBottom: Spacing.xs,
  },
  avatarGradientBorder: {
    width: 86,
    height: 86,
    borderRadius: 43,
    padding: 3,
    alignItems: 'center',
    justifyContent: 'center',
    ...Shadows.md,
  },
  avatarLarge: {
    width: '100%',
    height: '100%',
    borderRadius: 40,
    backgroundColor: Colors.card,
    justifyContent: 'center',
    alignItems: 'center',
  },
  avatarText: {
    fontSize: 34,
    fontWeight: '900',
    color: Colors.primary,
  },
  badgeContainer: {
    marginTop: 10,
    alignSelf: 'center',
    ...Shadows.sm,
  },
  badgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#fff',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: BorderRadius.full,
    overflow: 'hidden',
  },
  badgePremium: {
    backgroundColor: '#F59E0B',
  },
  badgeFree: {
    backgroundColor: Colors.textSecondary,
  },
  profileName: {
    fontSize: 18,
    fontWeight: '800',
    color: Colors.textPrimary,
    marginTop: 4,
  },
  profileEmail: {
    fontSize: 13,
    color: Colors.textSecondary,
    marginTop: 2,
  },
  sectionCard: {
    backgroundColor: Colors.card,
    borderRadius: BorderRadius.xl,
    padding: Spacing.lg,
    marginBottom: Spacing.md,
    borderWidth: 1,
    borderColor: Colors.border,
    ...Shadows.sm,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: Spacing.md,
    borderBottomWidth: 1,
    borderColor: Colors.border,
    paddingBottom: Spacing.xs,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: Colors.textPrimary,
    letterSpacing: 0.2,
  },
  nameRow: {
    flexDirection: 'row',
    gap: 10,
  },
  inputGroup: {
    marginBottom: Spacing.md,
  },
  emailLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  inputLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.textSecondary,
    marginBottom: 6,
    textTransform: 'uppercase',
  },
  verifiedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: Colors.successBg,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: BorderRadius.full,
    marginBottom: 4,
  },
  verifiedPillText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#15803D',
  },
  inputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 48,
    borderRadius: BorderRadius.md,
    borderWidth: 1.5,
    borderColor: Colors.border,
    paddingHorizontal: 12,
    backgroundColor: Colors.background,
  },
  inputWrapperDisabled: {
    backgroundColor: Colors.inputBg,
    opacity: 0.85,
  },
  inputIcon: {
    marginRight: 8,
  },
  textInput: {
    flex: 1,
    fontSize: 14,
    color: Colors.textPrimary,
    height: '100%',
  },
  saveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: Colors.primary,
    paddingVertical: 13,
    borderRadius: BorderRadius.md,
    marginTop: 4,
    ...Shadows.sm,
  },
  saveBtnDisabled: {
    backgroundColor: Colors.textMuted,
    opacity: 0.7,
  },
  saveBtnText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '700',
  },
  membershipCardActive: {
    borderRadius: BorderRadius.lg,
    padding: Spacing.md,
    ...Shadows.sm,
  },
  membershipCardFree: {
    borderRadius: BorderRadius.lg,
    padding: Spacing.md,
    ...Shadows.sm,
  },
  membershipHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  membershipInner: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
    flex: 1,
  },
  membershipIconCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  membershipIconCircleFree: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255,255,255,0.22)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  membershipTitleActive: {
    fontSize: 16,
    fontWeight: '800',
    color: '#fff',
  },
  membershipTitleFree: {
    fontSize: 16,
    fontWeight: '800',
    color: '#fff',
  },
  membershipPriceText: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.85)',
    fontWeight: '600',
    marginTop: 1,
  },
  statusPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: BorderRadius.full,
  },
  statusPillActive: {
    backgroundColor: '#DCFCE7',
  },
  statusPillWarning: {
    backgroundColor: '#FEF3C7',
  },
  statusPillFree: {
    backgroundColor: '#FEF3C7',
  },
  statusPillExpired: {
    backgroundColor: '#FEE2E2',
  },
  statusPillText: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  statusPillTextActive: {
    color: '#15803D',
  },
  statusPillTextWarning: {
    color: '#B45309',
  },
  subDetailsBox: {
    backgroundColor: 'rgba(0, 0, 0, 0.14)',
    borderRadius: BorderRadius.md,
    padding: 12,
    marginTop: 14,
    gap: 8,
  },
  subDetailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  subDetailLabelWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  subDetailLabel: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.82)',
    fontWeight: '600',
  },
  subDetailValue: {
    fontSize: 12,
    color: '#fff',
    fontWeight: '700',
  },
  daysLeftPill: {
    backgroundColor: 'rgba(255,255,255,0.22)',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: BorderRadius.full,
  },
  daysLeftText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#fff',
  },
  subActionsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: Spacing.md,
  },
  subSecondaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: 'rgba(255, 255, 255, 0.18)',
    paddingVertical: 11,
    borderRadius: BorderRadius.md,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.3)',
  },
  subSecondaryBtnText: {
    color: '#fff',
    fontWeight: '700',
    fontSize: 13,
  },
  subResumeBtn: {
    flex: 1.3,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#fff',
    paddingVertical: 11,
    borderRadius: BorderRadius.md,
  },
  subResumeBtnText: {
    color: Colors.primary,
    fontWeight: '800',
    fontSize: 13,
  },
  membershipBtnCancel: {
    flex: 1,
    backgroundColor: 'rgba(239, 68, 68, 0.22)',
    paddingVertical: 11,
    borderRadius: BorderRadius.md,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(254, 202, 202, 0.45)',
  },
  membershipBtnCancelText: {
    color: '#fff',
    fontWeight: '700',
    fontSize: 13,
  },
  membershipBtnUpgrade: {
    backgroundColor: '#fff',
    paddingVertical: 11,
    borderRadius: BorderRadius.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: Spacing.md,
  },
  membershipBtnUpgradeText: {
    color: '#D97706',
    fontWeight: '800',
    fontSize: 13,
  },
  historyRowBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: Spacing.md,
    backgroundColor: Colors.background,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: BorderRadius.md,
    paddingHorizontal: Spacing.md,
    paddingVertical: 12,
  },
  historyRowLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
  },
  historyRowIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: Colors.primaryBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  historyRowTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  historyRowSub: {
    fontSize: 12,
    color: Colors.textMuted,
    marginTop: 1,
  },
  actionButtonsContainer: {
    gap: Spacing.sm,
  },
  resetBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: Colors.primaryBg,
    borderWidth: 1,
    borderColor: Colors.border,
    paddingVertical: 13,
    borderRadius: BorderRadius.md,
  },
  resetBtnText: {
    color: Colors.primary,
    fontSize: 14,
    fontWeight: '700',
  },
  logoutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderWidth: 1.5,
    borderColor: Colors.danger,
    paddingVertical: 13,
    borderRadius: BorderRadius.md,
  },
  logoutBtnText: {
    color: Colors.danger,
    fontSize: 14,
    fontWeight: '700',
  },
});
