import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Image,
  ScrollView,
  Platform,
  ActivityIndicator,
  KeyboardAvoidingView,
  StatusBar,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { signInWithEmailAndPassword, sendPasswordResetEmail, sendEmailVerification, signOut } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { auth, db } from '../../services/firebaseConfig';
import { Colors, Spacing, BorderRadius, Shadows } from '../../theme/colors';
import { showAlert } from '../../components/CustomAlert';

export default function LoginScreen({ navigation }) {
  const insets = useSafeAreaInsets();
  const topInset = Math.max(insets.top, Platform.OS === 'android' ? StatusBar.currentHeight || 0 : 0);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [unverifiedEmail, setUnverifiedEmail] = useState(null);
  const [isResending, setIsResending] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [errors, setErrors] = useState({});

  useEffect(() => {
    if (resendCooldown <= 0) return undefined;
    const timer = setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [resendCooldown]);

  const validate = () => {
    const errs = {};
    const trimmedEmail = email.trim();
    if (!trimmedEmail) errs.email = 'Email is required';
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) errs.email = 'Enter a valid email';
    if (!password) errs.password = 'Password is required';
    return errs;
  };

  const handleLogin = async () => {
    const errs = validate();
    if (Object.keys(errs).length > 0) {
      setErrors(errs);
      return;
    }
    setErrors({});
    setUnverifiedEmail(null);
    setIsLoading(true);
    
    try {
      const userCredential = await signInWithEmailAndPassword(auth, email.trim(), password);

      if (!userCredential.user.emailVerified) {
        await signOut(auth);
        setUnverifiedEmail(email.trim());
        setErrors({ form: 'Please verify your email address before logging in.' });
        return;
      }
      
      try {
        const userDocRef = doc(db, 'users', userCredential.user.uid);
        const userDocSnap = await getDoc(userDocRef);
        if (userDocSnap.exists()) {
          const role = userDocSnap.data()?.role;
          if (role && role !== 'user') {
            await signOut(auth);
            setErrors({ form: 'Invalid email or password.' });
            return;
          }
        }
      } catch (roleErr) {
        console.warn('Role verification check failed (failing closed):', roleErr);
        await signOut(auth).catch(() => {});
        setErrors({ form: 'Unable to verify your account right now. Please check your connection and try again.' });
        return;
      }
    } catch (error) {
      let errorMsg = 'Failed to log in. Please try again.';
      if (error.code === 'auth/user-not-found' || error.code === 'auth/wrong-password' || error.code === 'auth/invalid-credential') {
        errorMsg = 'Invalid email or password.';
      } else if (error.code === 'auth/invalid-email') {
        errorMsg = 'Please enter a valid email address.';
      } else if (error.code === 'auth/too-many-requests') {
        errorMsg = 'Too many failed attempts. Try again later.';
      }
      setErrors({ form: errorMsg });
    } finally {
      setIsLoading(false);
    }
  };

  const handleResendVerification = async () => {
    if (isResending || resendCooldown > 0) return;
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setErrors({ form: 'Enter your email and password, then tap resend.' });
      return;
    }
    setIsResending(true);
    try {
      const cred = await signInWithEmailAndPassword(auth, trimmedEmail, password);
      if (!cred.user.emailVerified) {
        await sendEmailVerification(cred.user);
      }
      await signOut(auth);
      setResendCooldown(60);
      showAlert({
        title: 'Verification Email Sent',
        message: 'A new verification link has been sent to your inbox.',
        type: 'success',
      });
    } catch (err) {
      await signOut(auth).catch(() => {});
      const msg =
        err?.code === 'auth/too-many-requests'
          ? 'Too many requests. Please wait a few minutes before trying again.'
          : 'Could not resend verification email. Check your credentials and try again.';
      showAlert({ title: 'Resend Failed', message: msg, type: 'error' });
    } finally {
      setIsResending(false);
    }
  };

  const handleForgotPassword = async () => {
    if (isResetting) return;
    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setErrors({ ...errors, email: 'Enter your email to reset password' });
      return;
    }

    setIsResetting(true);
    try {
      await sendPasswordResetEmail(auth, trimmedEmail);
      showAlert({
        title: 'Reset Email Sent',
        message: 'If an account exists for this email, a password reset link has been sent.',
        type: 'success',
      });
    } catch (error) {
      if (error.code === 'auth/user-not-found') {
        showAlert({
          title: 'Reset Email Sent',
          message: 'If an account exists for this email, a password reset link has been sent.',
          type: 'success',
        });
      } else {
        let errorMsg = 'Failed to send reset email.';
        if (error.code === 'auth/invalid-email') {
          errorMsg = 'Invalid email address.';
        } else if (error.code === 'auth/too-many-requests') {
          errorMsg = 'Too many requests. Please try again later.';
        }
        showAlert({ title: 'Error', message: errorMsg, type: 'error' });
      }
    } finally {
      setIsResetting(false);
    }
  };

  return (
    <LinearGradient
      colors={['#FFF8F1', '#F3D9BF', '#794B35']}
      locations={[0, 0.45, 1]}
      style={styles.gradient}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.flex}
      >
        <ScrollView
          contentContainerStyle={[styles.scrollContent, { paddingTop: topInset + Spacing.md, paddingBottom: Math.max(insets.bottom + 16, 36) }]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.brandHeader}>
            <Image
              source={require('../../../assets/logo-horizontal.png')}
              style={styles.brandLogo}
              resizeMode="contain"
            />
          </View>

          <View style={styles.heroSection}>
            <View style={styles.mascotGlow} />
            <Image
              source={require('../../../assets/Login.png')}
              style={styles.mascot}
              resizeMode="contain"
            />
          </View>

          <View style={styles.card}>
            <View style={styles.cardHeaderCenter}>
              <Text style={styles.cardTitle}>Welcome Back!</Text>
              <Text style={styles.cardSubtitle}>Login to manage your pet's health</Text>
            </View>
            
            {errors.form && (
              <View style={styles.formErrorWrap}>
                <View style={styles.formErrorBox}>
                  <Ionicons name="alert-circle" size={16} color={Colors.danger} />
                  <Text style={styles.formErrorText}>{errors.form}</Text>
                </View>
                {Boolean(unverifiedEmail) && (
                  <TouchableOpacity
                    style={[
                      styles.resendBtn,
                      (isResending || resendCooldown > 0) && styles.resendBtnDisabled,
                    ]}
                    onPress={handleResendVerification}
                    disabled={isResending || resendCooldown > 0}
                    activeOpacity={0.8}
                  >
                    <Ionicons name="mail-outline" size={14} color={Colors.primary} />
                    <Text style={styles.resendBtnText}>
                      {isResending
                        ? 'Sending verification email...'
                        : resendCooldown > 0
                        ? `Resend verification email (${resendCooldown}s)`
                        : 'Resend Verification Email'}
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            )}

            <View style={styles.fieldGroup}>
              <Text style={styles.label}>Email Address</Text>
              <View style={[styles.inputRow, errors.email && styles.inputError]}>
                <Ionicons name="mail-outline" size={20} color={Colors.textMuted} style={styles.inputIcon} />
                <TextInput
                  style={styles.input}
                  placeholder="you@example.com"
                  placeholderTextColor={Colors.textMuted}
                  maxLength={100}
                  value={email}
                  onChangeText={setEmail}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </View>
              {errors.email && <Text style={styles.errorText}>{errors.email}</Text>}
            </View>

            <View style={styles.fieldGroup}>
              <Text style={styles.label}>Password</Text>
              <View style={[styles.inputRow, errors.password && styles.inputError]}>
                <Ionicons name="lock-closed-outline" size={20} color={Colors.textMuted} style={styles.inputIcon} />
                <TextInput
                  style={styles.input}
                  placeholder="••••••••"
                  placeholderTextColor={Colors.textMuted}
                  maxLength={64}
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry={!showPassword}
                />
                <TouchableOpacity onPress={() => setShowPassword(!showPassword)} style={styles.eyeBtn}>
                  <Ionicons
                    name={showPassword ? 'eye-outline' : 'eye-off-outline'}
                    size={20}
                    color={Colors.textMuted}
                  />
                </TouchableOpacity>
              </View>
              {errors.password && <Text style={styles.errorText}>{errors.password}</Text>}
            </View>

            <TouchableOpacity
              style={styles.forgotRow}
              onPress={handleForgotPassword}
              disabled={isResetting}
            >
              <Text style={[styles.forgotText, isResetting && { opacity: 0.5 }]}>
                {isResetting ? 'Sending Reset Link...' : 'Forgot Password?'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.loginBtn}
              onPress={handleLogin}
              disabled={isLoading}
              activeOpacity={0.85}
            >
              <LinearGradient
                colors={[Colors.primaryLight, Colors.primary, Colors.primaryDark]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={styles.loginBtnGradient}
              >
                {isLoading ? (
                  <ActivityIndicator color={Colors.textInverse} size="small" />
                ) : (
                  <>
                    <Ionicons name="paw" size={18} color={Colors.textInverse} />
                    <Text style={styles.loginBtnText}>Login to PawsCura</Text>
                  </>
                )}
              </LinearGradient>
            </TouchableOpacity>

            <View style={{ height: Spacing.md }} />

            <View style={styles.signupRow}>
              <Text style={styles.signupText}>Don't have an account? </Text>
              <TouchableOpacity onPress={() => navigation.navigate('Signup')}>
                <Text style={styles.signupLink}>Sign Up</Text>
              </TouchableOpacity>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  gradient: { flex: 1 },
  scrollContent: {
    flexGrow: 1,
    paddingHorizontal: Spacing.lg,
    paddingTop: 50,
    paddingBottom: 36,
    justifyContent: 'center',
  },
  brandHeader: {
    alignItems: 'flex-start',
    marginBottom: 4,
    zIndex: 2,
  },
  brandLogo: {
    width: 195,
    height: 56,
    marginLeft: -4,
  },
  heroSection: {
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: -10,
    zIndex: 2,
  },
  mascotGlow: {
    position: 'absolute',
    width: 164,
    height: 164,
    borderRadius: 82,
    backgroundColor: 'rgba(255, 248, 241, 0.62)',
    borderWidth: 1.5,
    borderColor: 'rgba(216, 141, 89, 0.28)',
    top: 18,
  },
  mascot: {
    width: 172,
    height: 195,
    zIndex: 2,
  },
  card: {
    backgroundColor: Colors.card,
    borderRadius: BorderRadius.xl,
    paddingHorizontal: Spacing.lg,
    paddingTop: 24,
    paddingBottom: Spacing.lg,
    borderWidth: 1,
    borderColor: 'rgba(216, 141, 89, 0.22)',
    ...Shadows.lg,
    marginBottom: Spacing.lg,
    zIndex: 1,
  },
  cardHeaderCenter: {
    alignItems: 'center',
    marginBottom: Spacing.lg,
  },
  cardTitle: {
    fontSize: 23,
    fontWeight: '800',
    color: Colors.textPrimary,
    marginBottom: 4,
    textAlign: 'center',
  },
  cardSubtitle: {
    fontSize: 14,
    color: Colors.textSecondary,
    textAlign: 'center',
  },
  formErrorWrap: {
    marginBottom: Spacing.md,
  },
  formErrorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.dangerBg,
    padding: Spacing.sm,
    borderRadius: BorderRadius.md,
    gap: 6,
  },
  formErrorText: {
    flex: 1,
    fontSize: 13,
    color: Colors.danger,
    fontWeight: '600',
  },
  resendBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: 8,
    paddingVertical: 8,
    paddingHorizontal: Spacing.sm,
    borderRadius: BorderRadius.sm,
    backgroundColor: Colors.primaryBg,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  resendBtnDisabled: {
    opacity: 0.6,
  },
  resendBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.primary,
  },
  fieldGroup: {
    marginBottom: Spacing.md,
  },
  label: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.textPrimary,
    marginBottom: 6,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.inputBg,
    borderRadius: BorderRadius.md,
    borderWidth: 1.5,
    borderColor: Colors.border,
    paddingHorizontal: Spacing.md,
  },
  inputError: {
    borderColor: Colors.danger,
  },
  inputIcon: {
    marginRight: 8,
  },
  input: {
    flex: 1,
    height: 50,
    fontSize: 15,
    color: Colors.textPrimary,
  },
  eyeBtn: {
    padding: 4,
  },
  errorText: {
    fontSize: 12,
    color: Colors.danger,
    marginTop: 4,
    marginLeft: 2,
  },
  forgotRow: {
    alignSelf: 'flex-end',
    marginBottom: Spacing.md,
  },
  forgotText: {
    fontSize: 13,
    color: Colors.primary,
    fontWeight: '600',
  },
  loginBtn: {
    borderRadius: BorderRadius.md,
    overflow: 'hidden',
    marginBottom: Spacing.md,
  },
  loginBtnGradient: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 16,
  },
  loginBtnText: {
    color: Colors.textInverse,
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
  signupRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
  },
  signupText: {
    fontSize: 14,
    color: Colors.textSecondary,
  },
  signupLink: {
    fontSize: 14,
    color: Colors.primary,
    fontWeight: '700',
  },
});
