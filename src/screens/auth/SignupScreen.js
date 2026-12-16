import React, { useState } from 'react';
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
  Modal,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { createUserWithEmailAndPassword, updateProfile, sendEmailVerification, signOut, deleteUser } from 'firebase/auth';
import { doc, setDoc, serverTimestamp } from 'firebase/firestore';
import { auth, db } from '../../services/firebaseConfig';
import { useAuth } from '../../context/AuthContext';
import { Colors, Spacing, BorderRadius, Shadows } from '../../theme/colors';
import { showAlert } from '../../components/CustomAlert';
import { getLocalIsoDate } from '../../services/ads';

export default function SignupScreen({ navigation }) {
  const insets = useSafeAreaInsets();
  const topInset = Math.max(insets.top, Platform.OS === 'android' ? StatusBar.currentHeight || 0 : 0);
  const { reloadUser, setIsSigningUp } = useAuth();
  const [form, setForm] = useState({
    firstName: '',
    middleInitial: '',
    lastName: '',
    suffix: '',
    email: '',
    password: '',
    confirmPassword: '',
  });
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errors, setErrors] = useState({});
  const [passwordStrength, setPasswordStrength] = useState(0);
  const [legalDoc, setLegalDoc] = useState(null);

  const updateForm = (field, value) => {
    setForm((prev) => ({ ...prev, [field]: value }));
    if (errors[field]) {
      setErrors((prev) => ({ ...prev, [field]: undefined }));
    }
    if (field === 'password') {
      setPasswordStrength(getPasswordStrength(value));
    }
  };

  const getPasswordStrength = (pwd) => {
    let score = 0;
    if (pwd.length >= 8) score++;
    if (/[A-Z]/.test(pwd)) score++;
    if (/[0-9]/.test(pwd)) score++;
    if (/[^A-Za-z0-9]/.test(pwd)) score++;
    return score;
  };

  const strengthLabel = ['', 'Weak', 'Fair', 'Good', 'Strong'];
  const strengthColors = ['#e0e0e0', '#EF4444', '#F97316', '#EAB308', '#22C55E'];

  const validate = () => {
    const errs = {};
    if (!form.firstName.trim()) {
      errs.firstName = 'First name is required';
    } else if (!/^[A-Za-zÀ-ÖØ-öø-ÿ\s'-]+$/.test(form.firstName.trim())) {
      errs.firstName = 'First name must contain letters only';
    } else if (form.firstName.trim().length < 2) {
      errs.firstName = 'First name must be at least 2 characters';
    }
    if (form.middleInitial.trim() && !/^[A-Za-z]{1,2}\.?$/.test(form.middleInitial.trim())) {
      errs.middleInitial = 'Middle initial must be 1–2 letters';
    }
    if (!form.lastName.trim()) {
      errs.lastName = 'Last name is required';
    } else if (!/^[A-Za-zÀ-ÖØ-öø-ÿ\s'-]+$/.test(form.lastName.trim())) {
      errs.lastName = 'Last name must contain letters only';
    } else if (form.lastName.trim().length < 2) {
      errs.lastName = 'Last name must be at least 2 characters';
    }
    if (form.suffix.trim() && !/^[A-Za-z][A-Za-z.\s-]{0,9}$/.test(form.suffix.trim())) {
      errs.suffix = 'Invalid suffix';
    }
    if (!form.email.trim()) {
      errs.email = 'Email is required';
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
      errs.email = 'Enter a valid email address';
    }
    if (!form.password) {
      errs.password = 'Password is required';
    } else if (form.password.length < 8) {
      errs.password = 'Password must be at least 8 characters';
    } else if (!/[A-Z]/.test(form.password)) {
      errs.password = 'Must include at least one uppercase letter';
    } else if (!/[a-z]/.test(form.password)) {
      errs.password = 'Must include at least one lowercase letter';
    } else if (!/[0-9]/.test(form.password)) {
      errs.password = 'Must include at least one number';
    } else if (!/[^A-Za-z0-9]/.test(form.password)) {
      errs.password = 'Must include at least one special character (!@#$...)';
    }
    if (!form.confirmPassword) {
      errs.confirmPassword = 'Please confirm your password';
    } else if (form.password !== form.confirmPassword) {
      errs.confirmPassword = 'Passwords do not match';
    }
    return errs;
  };

  const handleSignup = async () => {
    const errs = validate();
    if (Object.keys(errs).length > 0) {
      setErrors(errs);
      return;
    }
    setErrors({});
    setIsLoading(true);
    setIsSigningUp(true);
    let createdUser = null;

    try {
      const userCredential = await createUserWithEmailAndPassword(auth, form.email.trim(), form.password);
      createdUser = userCredential.user;
      const firstName = form.firstName.trim();
      const rawMI = form.middleInitial.trim().replace(/\./g, '').toUpperCase();
      const middleInitial = rawMI ? `${rawMI}.` : '';
      const lastName = form.lastName.trim();
      const suffix = form.suffix.trim();
      const fullName = [firstName, middleInitial, lastName, suffix].filter(Boolean).join(' ');
      await updateProfile(userCredential.user, {
        displayName: fullName
      });

      const todayStr = getLocalIsoDate();
      await setDoc(doc(db, 'users', userCredential.user.uid), {
        userId: userCredential.user.uid,
        firstName,
        middleInitial,
        lastName,
        suffix,
        username: fullName,
        email: form.email.trim(),
        role: 'user',
        isPremium: false,
        scanUsageCount: 0,
        scanUsageDate: todayStr,
        createdAt: serverTimestamp()
      }, { merge: true });

      await sendEmailVerification(userCredential.user);
      await signOut(auth);
      createdUser = null;

      showAlert({
        title: 'Verify Your Email',
        message: 'Your account has been created! We sent a verification link to your email address. Please confirm your email before logging in.',
        type: 'success',
        buttons: [
          { text: 'OK', style: 'default', onPress: () => navigation.navigate('Login') },
        ],
      });
    } catch (error) {
      if (createdUser) {
        await deleteUser(createdUser).catch(() => {});
        await signOut(auth).catch(() => {});
      }
      let errorMsg = 'Failed to create account. Please try again.';
      if (error.code === 'auth/email-already-in-use') {
        errorMsg = 'An account with this email already exists.';
      } else if (error.code === 'auth/weak-password') {
        errorMsg = 'Password is too weak.';
      } else if (error.code === 'auth/invalid-email') {
        errorMsg = 'Invalid email address.';
      }
      setErrors({ form: errorMsg });
    } finally {
      setIsLoading(false);
      setIsSigningUp(false);
    }
  };

  const FIELDS = [
    {
      key: 'email',
      label: 'Email Address',
      icon: 'mail-outline',
      placeholder: 'you@example.com',
      keyboard: 'email-address',
      secure: false,
    },
    {
      key: 'password',
      label: 'Password',
      icon: 'lock-closed-outline',
      placeholder: '••••••••',
      keyboard: 'default',
      secure: true,
      toggleKey: 'showPassword',
    },
    {
      key: 'confirmPassword',
      label: 'Confirm Password',
      icon: 'shield-checkmark-outline',
      placeholder: '••••••••',
      keyboard: 'default',
      secure: true,
      toggleKey: 'showConfirm',
    },
  ];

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
          contentContainerStyle={[styles.scrollContent, { paddingTop: topInset + Spacing.md, paddingBottom: Math.max(insets.bottom + 16, 40) }]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >

          <View style={styles.brandContainer}>
            <Image
              source={require('../../../assets/logo-horizontal.png')}
              style={styles.brandLogo}
              resizeMode="contain"
            />
          </View>

          <View style={styles.heroSection}>
            <View style={styles.mascotGlow} />
            <Image
              source={require('../../../assets/Create.png')}
              style={styles.mascot}
              resizeMode="contain"
            />
          </View>

          <View style={styles.card}>
            <View style={styles.cardHeaderCenter}>
              <Text style={styles.cardTitle}>Create Account</Text>
              <Text style={styles.cardSubtitle}>Get started with your pet's health journey</Text>
            </View>

            {errors.form && (
              <View style={styles.formErrorBox}>
                <Ionicons name="alert-circle" size={16} color={Colors.danger} />
                <Text style={styles.formErrorText}>{errors.form}</Text>
              </View>
            )}

            <View style={styles.nameRow}>
              <View style={[styles.fieldGroup, styles.nameField]}>
                <Text style={styles.label}>First Name</Text>
                <View
                  style={[
                    styles.inputRow,
                    errors.firstName && styles.inputError,
                  ]}
                >
                  <Ionicons
                    name="person-outline"
                    size={20}
                    color={Colors.textMuted}
                    style={styles.inputIcon}
                  />
                  <TextInput
                    style={styles.input}
                    placeholder="Alex"
                    placeholderTextColor={Colors.textMuted}
                    maxLength={35}
                    value={form.firstName}
                    onChangeText={(v) => updateForm('firstName', v.replace(/[^A-Za-zÀ-ÖØ-öø-ÿ\s'-]/g, '').slice(0, 35))}
                    keyboardType="default"
                    autoCapitalize="words"
                    autoCorrect={false}
                  />
                </View>
                {errors.firstName && (
                  <View style={styles.errorRow}>
                    <Ionicons name="alert-circle" size={13} color={Colors.danger} />
                    <Text style={styles.errorText}>{errors.firstName}</Text>
                  </View>
                )}
              </View>

              <View style={[styles.fieldGroup, { width: 72 }]}>
                <Text style={styles.label}>M.I.</Text>
                <View
                  style={[
                    styles.inputRow,
                    { paddingHorizontal: 8 },
                    errors.middleInitial && styles.inputError,
                  ]}
                >
                  <TextInput
                    style={[styles.input, { textAlign: 'center' }]}
                    placeholder="M"
                    placeholderTextColor={Colors.textMuted}
                    maxLength={2}
                    value={form.middleInitial}
                    onChangeText={(v) => updateForm('middleInitial', v.replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 2))}
                    keyboardType="default"
                    autoCapitalize="characters"
                    autoCorrect={false}
                  />
                </View>
                {errors.middleInitial && (
                  <View style={styles.errorRow}>
                    <Ionicons name="alert-circle" size={13} color={Colors.danger} />
                    <Text style={styles.errorText}>{errors.middleInitial}</Text>
                  </View>
                )}
              </View>
            </View>

            <View style={styles.nameRow}>
              <View style={[styles.fieldGroup, styles.nameField]}>
                <Text style={styles.label}>Last Name</Text>
                <View
                  style={[
                    styles.inputRow,
                    errors.lastName && styles.inputError,
                  ]}
                >
                  <Ionicons
                    name="person-outline"
                    size={20}
                    color={Colors.textMuted}
                    style={styles.inputIcon}
                  />
                  <TextInput
                    style={styles.input}
                    placeholder="Johnson"
                    placeholderTextColor={Colors.textMuted}
                    maxLength={35}
                    value={form.lastName}
                    onChangeText={(v) => updateForm('lastName', v.replace(/[^A-Za-zÀ-ÖØ-öø-ÿ\s'-]/g, '').slice(0, 35))}
                    keyboardType="default"
                    autoCapitalize="words"
                    autoCorrect={false}
                  />
                </View>
                {errors.lastName && (
                  <View style={styles.errorRow}>
                    <Ionicons name="alert-circle" size={13} color={Colors.danger} />
                    <Text style={styles.errorText}>{errors.lastName}</Text>
                  </View>
                )}
              </View>

              <View style={[styles.fieldGroup, { width: 72 }]}>
                <Text style={styles.label}>Suffix</Text>
                <View
                  style={[
                    styles.inputRow,
                    { paddingHorizontal: 8 },
                    errors.suffix && styles.inputError,
                  ]}
                >
                  <TextInput
                    style={[styles.input, { textAlign: 'center' }]}
                    placeholder="Jr."
                    placeholderTextColor={Colors.textMuted}
                    maxLength={10}
                    value={form.suffix}
                    onChangeText={(v) => updateForm('suffix', v.replace(/[^A-Za-z.\s-]/g, '').slice(0, 10))}
                    keyboardType="default"
                    autoCapitalize="words"
                    autoCorrect={false}
                  />
                </View>
                {errors.suffix && (
                  <View style={styles.errorRow}>
                    <Ionicons name="alert-circle" size={13} color={Colors.danger} />
                    <Text style={styles.errorText}>{errors.suffix}</Text>
                  </View>
                )}
              </View>
            </View>

            {FIELDS.map((field) => {
              const isSecure = field.secure
                ? field.toggleKey === 'showPassword'
                  ? !showPassword
                  : !showConfirm
                : false;
              const toggle =
                field.toggleKey === 'showPassword'
                  ? () => setShowPassword((v) => !v)
                  : () => setShowConfirm((v) => !v);
              const showEye =
                field.toggleKey === 'showPassword' ? showPassword : showConfirm;

              return (
                <View style={styles.fieldGroup} key={field.key}>
                  <Text style={styles.label}>{field.label}</Text>
                  <View
                    style={[
                      styles.inputRow,
                      errors[field.key] && styles.inputError,
                    ]}
                  >
                    <Ionicons
                      name={field.icon}
                      size={20}
                      color={Colors.textMuted}
                      style={styles.inputIcon}
                    />
                    <TextInput
                      style={styles.input}
                      placeholder={field.placeholder}
                      placeholderTextColor={Colors.textMuted}
                      maxLength={field.key === 'email' ? 100 : 64}
                      value={form[field.key]}
                      onChangeText={(v) => updateForm(field.key, v)}
                      keyboardType={field.keyboard}
                      autoCapitalize="none"
                      autoCorrect={false}
                      secureTextEntry={isSecure}
                    />
                    {field.secure && (
                      <TouchableOpacity onPress={toggle} style={styles.eyeBtn}>
                        <Ionicons
                          name={showEye ? 'eye-outline' : 'eye-off-outline'}
                          size={20}
                          color={Colors.textMuted}
                        />
                      </TouchableOpacity>
                    )}
                  </View>
                  {errors[field.key] && (
                    <View style={styles.errorRow}>
                      <Ionicons name="alert-circle" size={13} color={Colors.danger} />
                      <Text style={styles.errorText}>{errors[field.key]}</Text>
                    </View>
                  )}
                  {field.key === 'password' && form.password.length > 0 && (
                    <View style={styles.strengthContainer}>
                      <View style={styles.strengthBars}>
                        {[1, 2, 3, 4].map((bar) => (
                          <View
                            key={bar}
                            style={[
                              styles.strengthBar,
                              {
                                backgroundColor:
                                  passwordStrength >= bar
                                    ? strengthColors[passwordStrength]
                                    : '#E5E7EB',
                              },
                            ]}
                          />
                        ))}
                      </View>
                      <Text
                        style={[
                          styles.strengthLabel,
                          { color: strengthColors[passwordStrength] },
                        ]}
                      >
                        {strengthLabel[passwordStrength]}
                      </Text>
                    </View>
                  )}
                  {field.key === 'password' && form.password.length > 0 && (
                    <View style={styles.hintBox}>
                      {[
                        { rule: form.password.length >= 8, text: 'At least 8 characters' },
                        { rule: /[A-Z]/.test(form.password), text: 'One uppercase letter' },
                        { rule: /[a-z]/.test(form.password), text: 'One lowercase letter' },
                        { rule: /[0-9]/.test(form.password), text: 'One number' },
                        { rule: /[^A-Za-z0-9]/.test(form.password), text: 'One special character' },
                      ].map((item, i) => (
                        <View key={i} style={styles.hintRow}>
                          <Ionicons
                            name={item.rule ? 'checkmark-circle' : 'ellipse-outline'}
                            size={13}
                            color={item.rule ? '#22C55E' : Colors.textMuted}
                          />
                          <Text
                            style={[
                              styles.hintText,
                              { color: item.rule ? '#22C55E' : Colors.textMuted },
                            ]}
                          >
                            {item.text}
                          </Text>
                        </View>
                      ))}
                    </View>
                  )}
                </View>
              );
            })}

            <View style={styles.termsRow}>
              <Ionicons name="information-circle-outline" size={14} color={Colors.textMuted} />
              <Text style={styles.termsText}>
                By creating an account you agree to our{' '}
                <Text
                  style={styles.termsLink}
                  onPress={() => setLegalDoc('terms')}
                >
                  Terms of Service
                </Text>{' '}
                &{' '}
                <Text
                  style={styles.termsLink}
                  onPress={() => setLegalDoc('privacy')}
                >
                  Privacy Policy
                </Text>
              </Text>
            </View>

            <TouchableOpacity
              style={styles.signupBtn}
              onPress={handleSignup}
              disabled={isLoading}
              activeOpacity={0.85}
            >
              <LinearGradient
                colors={[Colors.primaryLight, Colors.primary, Colors.primaryDark]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={styles.signupBtnGradient}
              >
                {isLoading ? (
                  <ActivityIndicator color={Colors.textInverse} size="small" />
                ) : (
                  <>
                    <Ionicons name="paw" size={18} color={Colors.textInverse} />
                    <Text style={styles.signupBtnText}>Create Account</Text>
                  </>
                )}
              </LinearGradient>
            </TouchableOpacity>
            <View style={{ height: Spacing.md }} />

            <View style={styles.loginRow}>
              <Text style={styles.loginText}>Already have an account? </Text>
              <TouchableOpacity onPress={() => navigation.navigate('Login')}>
                <Text style={styles.loginLink}>Login</Text>
              </TouchableOpacity>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      <Modal
        visible={Boolean(legalDoc)}
        animationType="slide"
        transparent
        onRequestClose={() => setLegalDoc(null)}
      >
        <View style={styles.legalOverlay}>
          <View style={[styles.legalModalCard, { paddingBottom: Math.max(insets.bottom + 12, 20) }]}>
            <View style={styles.legalModalHeader}>
              <Text style={styles.legalModalTitle}>
                {legalDoc === 'terms' ? 'PawsCura Terms of Service' : 'PawsCura Privacy Policy'}
              </Text>
              <TouchableOpacity onPress={() => setLegalDoc(null)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                <Ionicons name="close" size={24} color={Colors.textPrimary} />
              </TouchableOpacity>
            </View>
            <ScrollView style={styles.legalModalScroll} showsVerticalScrollIndicator={false}>
              {legalDoc === 'terms' ? (
                <>
                  <Text style={styles.legalHeading}>1. Informational Screening Only</Text>
                  <Text style={styles.legalBody}>
                    PawsCura offers AI-assisted visual skin/surface screening and virtual veterinary guidance for informational purposes only. Results are preliminary findings and are not a medical diagnosis, prescription, or substitute for licensed veterinary care.
                  </Text>
                  <Text style={styles.legalHeading}>2. User Responsibilities</Text>
                  <Text style={styles.legalBody}>
                    You agree to provide accurate account and pet details, seek timely professional care for emergencies, and avoid administering unverified or human medications to pets.
                  </Text>
                  <Text style={styles.legalHeading}>3. Subscriptions & Sandbox Billing</Text>
                  <Text style={styles.legalBody}>
                    Premium plans unlock unlimited pets, AI scans, clinic listings, and virtual vet consultations. You can cancel or manage your active plan anytime from Account Settings.
                  </Text>
                </>
              ) : (
                <>
                  <Text style={styles.legalHeading}>1. Information We Collect</Text>
                  <Text style={styles.legalBody}>
                    We store your account name, verified email address, registered pet profiles, reference photos, health assessment logs, and virtual assistant chat history so you can track your pets over time.
                  </Text>
                  <Text style={styles.legalHeading}>2. How Your Data Is Used</Text>
                  <Text style={styles.legalBody}>
                    Uploaded pet photos are processed solely for biometric pet identification, dermatological screening, and storage in your personal health timeline. Your data is never sold to third parties.
                  </Text>
                  <Text style={styles.legalHeading}>3. Location & Account Control</Text>
                  <Text style={styles.legalBody}>
                    Device location is requested only when searching nearby veterinary clinics and is never tracked in the background. You may delete pet profiles or update your account details at any time.
                  </Text>
                </>
              )}
            </ScrollView>
            <TouchableOpacity style={styles.legalCloseBtn} onPress={() => setLegalDoc(null)} activeOpacity={0.85}>
              <Text style={styles.legalCloseBtnText}>I Understand</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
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
    paddingBottom: 40,
  },

  brandContainer: {
    alignItems: 'flex-start',
    marginTop: 6,
    marginBottom: 2,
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
    marginBottom: -9,
    zIndex: 2,
  },
  mascotGlow: {
    position: 'absolute',
    width: 156,
    height: 156,
    borderRadius: 78,
    backgroundColor: 'rgba(255, 248, 241, 0.62)',
    borderWidth: 1.5,
    borderColor: 'rgba(216, 141, 89, 0.28)',
    bottom: 8,
  },
  mascot: {
    width: 144,
    height: 205,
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
    marginTop: 0,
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
  formErrorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.dangerBg,
    padding: Spacing.sm,
    borderRadius: BorderRadius.md,
    marginBottom: Spacing.md,
    gap: 6,
  },
  formErrorText: {
    fontSize: 13,
    color: Colors.danger,
    fontWeight: '600',
  },
  nameRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 0,
  },
  nameField: {
    flex: 1,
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
  errorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 4,
  },
  errorText: {
    fontSize: 12,
    color: Colors.danger,
    marginLeft: 2,
    flex: 1,
  },
  strengthContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 6,
  },
  strengthBars: {
    flexDirection: 'row',
    gap: 4,
    flex: 1,
  },
  strengthBar: {
    flex: 1,
    height: 4,
    borderRadius: 2,
  },
  strengthLabel: {
    fontSize: 11,
    fontWeight: '700',
    minWidth: 36,
    textAlign: 'right',
  },
  hintBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 8,
    padding: 8,
    marginTop: 6,
    gap: 4,
  },
  hintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  hintText: {
    fontSize: 11,
    fontWeight: '500',
  },
  termsRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    marginBottom: Spacing.md,
    backgroundColor: Colors.primaryBg,
    borderRadius: BorderRadius.sm,
    padding: Spacing.sm,
  },
  termsText: {
    fontSize: 12,
    color: Colors.textSecondary,
    flex: 1,
    lineHeight: 18,
  },
  termsLink: {
    color: Colors.primary,
    fontWeight: '600',
  },
  signupBtn: {
    borderRadius: BorderRadius.md,
    overflow: 'hidden',
  },
  signupBtnGradient: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 16,
  },
  signupBtnText: {
    color: Colors.textInverse,
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
  loginRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
  },
  loginText: {
    fontSize: 14,
    color: Colors.textSecondary,
  },
  loginLink: {
    fontSize: 14,
    color: Colors.primary,
    fontWeight: '700',
  },
  legalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(48, 43, 41, 0.55)',
    justifyContent: 'flex-end',
  },
  legalModalCard: {
    backgroundColor: Colors.card,
    borderTopLeftRadius: BorderRadius.xl,
    borderTopRightRadius: BorderRadius.xl,
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.lg,
    maxHeight: '78%',
  },
  legalModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: Spacing.md,
  },
  legalModalTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: Colors.textPrimary,
  },
  legalModalScroll: {
    marginBottom: Spacing.md,
  },
  legalHeading: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.textPrimary,
    marginTop: Spacing.sm,
    marginBottom: 4,
  },
  legalBody: {
    fontSize: 13,
    color: Colors.textSecondary,
    lineHeight: 20,
    marginBottom: Spacing.xs,
  },
  legalCloseBtn: {
    backgroundColor: Colors.primary,
    borderRadius: BorderRadius.md,
    paddingVertical: 14,
    alignItems: 'center',
  },
  legalCloseBtnText: {
    color: Colors.textInverse,
    fontSize: 15,
    fontWeight: '700',
  },
});
