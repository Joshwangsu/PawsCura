import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Modal,
  TextInput,
  KeyboardAvoidingView,
  Platform,
  StatusBar,
  Image,
  Animated,
  Easing,
  ActivityIndicator,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useNavigation } from '@react-navigation/native';
import { Colors, Spacing, BorderRadius, Shadows } from '../theme/colors';
import { showAlert } from '../components/CustomAlert';
import { useAds } from '../services/ads';
import AdBanner from '../components/AdBanner';
import { AdRichRotator, AdPopup } from '../components/AdRich';
import { useHealth } from '../context/HealthContext';
import { useSubscription } from '../context/SubscriptionContext';
import HealthLogCard from '../components/HealthLogCard';
import { getPetPhotoUri } from '../components/PetCard';

const SPECIES_OPTIONS = [
  { label: 'Dog', icon: 'paw-outline', value: 'dog' },
  { label: 'Cat', icon: 'paw-outline', value: 'cat' },
];

const PHOTO_ANGLES = [
  { id: 'front', title: 'Front Face', desc: 'Front-facing head & facial area photo', icon: 'person-circle-outline', scoreBonus: 30 },
  { id: 'left_face', title: 'Left Side Face', desc: 'Left-side profile of face, muzzle & ear shape', icon: 'happy-outline', scoreBonus: 15 },
  { id: 'right_face', title: 'Right Side Face', desc: 'Right-side profile of face, muzzle & ear shape', icon: 'happy-outline', scoreBonus: 15 },
  { id: 'left_side', title: 'Left Side Body', desc: 'Left side body & coat profile photo', icon: 'arrow-back-circle-outline', scoreBonus: 12 },
  { id: 'right_side', title: 'Right Side Body', desc: 'Right side body & coat profile photo', icon: 'arrow-forward-circle-outline', scoreBonus: 12 },
  { id: 'back', title: 'Back / Top View', desc: 'Dorsal / back coat area photo', icon: 'eye-outline', scoreBonus: 7 },
  { id: 'chest', title: 'Chest & Markings', desc: 'Chest & underbody markings photo', icon: 'shield-outline', scoreBonus: 7 },
];

function getMissingPhotoAngles(photos = []) {
  return PHOTO_ANGLES.filter(
    (angle) => !photos.some((p) => p.angle === angle.id && (p.uri || p.imageUrl || p.cloudUrl))
  );
}

const PET_ACCENT_COLORS = [
  { bg: '#FDE68A', accent: '#F59E0B' },
  { bg: '#DDD6FE', accent: '#8B5CF6' },
  { bg: '#BBF7D0', accent: '#22C55E' },
  { bg: '#FECDD3', accent: '#EF4444' },
  { bg: '#BAE6FD', accent: '#0EA5E9' },
  { bg: '#FED7AA', accent: '#F97316' },
];

const EMPTY_FORM = {
  name: '',
  species: '',
  breed: '',
  age: '',
  weight: '',
  gender: '',
  birthday: '',
  notes: '',
};

const BIRTHDAY_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const CURRENT_YEAR = new Date().getFullYear();
const BIRTHDAY_YEARS = Array.from({ length: 36 }, (_, i) => CURRENT_YEAR - i);

function getDaysInMonth(year, monthIndex) {
  return new Date(year, monthIndex + 1, 0).getDate();
}

function calculateAgeFromBirthdate(year, monthIndex, day) {
  const today = new Date();
  const todayDate = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const birthDate = new Date(year, monthIndex, day);
  if (birthDate > todayDate) return '';

  let totalMonths =
    (todayDate.getFullYear() - birthDate.getFullYear()) * 12 +
    (todayDate.getMonth() - birthDate.getMonth());
  if (todayDate.getDate() < birthDate.getDate()) {
    totalMonths -= 1;
  }
  totalMonths = Math.max(0, totalMonths);

  const rounded = Math.round((totalMonths / 12) * 10) / 10;
  const clamped = Math.min(35, Math.max(0, rounded));
  return Number.isInteger(clamped) ? String(clamped) : clamped.toFixed(1);
}

function formatAgePreview(year, monthIndex, day) {
  const today = new Date();
  const todayDate = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const birthDate = new Date(year, monthIndex, day);
  if (birthDate > todayDate) return 'Future date selected';

  let years = todayDate.getFullYear() - birthDate.getFullYear();
  let months = todayDate.getMonth() - birthDate.getMonth();
  if (todayDate.getDate() < birthDate.getDate()) {
    months -= 1;
  }
  if (months < 0) {
    years -= 1;
    months += 12;
  }
  years = Math.max(0, years);
  months = Math.max(0, months);

  if (years === 0 && months === 0) return 'Newborn (< 1 mo)';
  if (years === 0) return `${months} mo${months === 1 ? '' : 's'} old`;
  if (months === 0) return `${years} yr${years === 1 ? '' : 's'} old`;
  return `${years} yr${years === 1 ? '' : 's'} ${months} mo${months === 1 ? '' : 's'} old`;
}

function parseBirthdayString(birthdayStr) {
  if (!birthdayStr || typeof birthdayStr !== 'string') return null;
  const match = birthdayStr.trim().match(/^([A-Za-z]{3})\s+(\d{1,2}),\s*(\d{4})$/);
  if (!match) return null;
  const monthIdx = BIRTHDAY_MONTHS.findIndex(
    (m) => m.toLowerCase() === match[1].toLowerCase()
  );
  const day = parseInt(match[2], 10);
  const year = parseInt(match[3], 10);
  if (monthIdx < 0 || Number.isNaN(day) || Number.isNaN(year)) return null;
  const maxDay = getDaysInMonth(year, monthIdx);
  return {
    month: monthIdx,
    day: Math.min(Math.max(1, day), maxDay),
    year: Math.min(Math.max(CURRENT_YEAR - 35, year), CURRENT_YEAR),
  };
}

// Sanitizes numeric input (Age & Weight) so users cannot enter arbitrary long numbers or invalid characters
function sanitizeDecimalInput(text, maxWholeDigits = 3, maxDecimalDigits = 2) {
  const cleaned = String(text || '').replace(/[^0-9.]/g, '');
  const parts = cleaned.split('.');
  const whole = (parts[0] || '').slice(0, maxWholeDigits);
  if (parts.length === 1) return whole;
  const dec = parts.slice(1).join('').slice(0, maxDecimalDigits);
  return maxDecimalDigits > 0 ? `${whole}.${dec}` : whole;
}

function calculateAccuracyScore(photos = []) {
  if (!photos || photos.length === 0) return 0;
  let score = 0;
  PHOTO_ANGLES.forEach((angle) => {
    if (photos.some((p) => p.angle === angle.id)) {
      score += angle.scoreBonus;
    }
  });
  return Math.min(score, 98);
}

function BirthdayPickerModal({ visible, initialBirthday, onClose, onConfirm }) {
  const now = new Date();
  const [month, setMonth] = useState(now.getMonth());
  const [day, setDay] = useState(now.getDate());
  const [year, setYear] = useState(now.getFullYear());

  React.useEffect(() => {
    if (!visible) return;
    const parsed = parseBirthdayString(initialBirthday);
    if (parsed) {
      setMonth(parsed.month);
      setDay(parsed.day);
      setYear(parsed.year);
    } else {
      const today = new Date();
      setMonth(today.getMonth());
      setDay(today.getDate());
      setYear(today.getFullYear());
    }
  }, [visible, initialBirthday]);

  const maxDay = getDaysInMonth(year, month);
  const effectiveDay = Math.min(day, maxDay);
  const dayOptions = Array.from({ length: maxDay }, (_, i) => i + 1);

  const todayDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const chosenDate = new Date(year, month, effectiveDay);
  const isFuture = chosenDate > todayDate;
  const agePreviewText = formatAgePreview(year, month, effectiveDay);
  const formattedDate = `${BIRTHDAY_MONTHS[month]} ${effectiveDay}, ${year}`;

  const handleConfirm = () => {
    if (isFuture) {
      showAlert('Invalid Birthday', 'Birthday cannot be in the future.');
      return;
    }
    const calculatedAge = calculateAgeFromBirthdate(year, month, effectiveDay);
    onConfirm(formattedDate, calculatedAge);
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={styles.birthdayModalOverlay}>
        <TouchableOpacity
          style={styles.birthdayModalBackdrop}
          activeOpacity={1}
          onPress={onClose}
        />
        <View style={styles.birthdayModalDialog}>
          <View style={styles.birthdayModalHeader}>
            <View style={styles.birthdayHeaderLeft}>
              <View style={styles.birthdayHeaderIcon}>
                <Ionicons name="calendar" size={18} color={Colors.primary} />
              </View>
              <View>
                <Text style={styles.birthdayModalTitle}>Select Birthday</Text>
                <Text style={styles.birthdayModalSub}>
                  Age will be calculated automatically
                </Text>
              </View>
            </View>
            <TouchableOpacity style={styles.birthdayCloseBtn} onPress={onClose}>
              <Ionicons name="close" size={18} color={Colors.textSecondary} />
            </TouchableOpacity>
          </View>

          <View
            style={[
              styles.birthdayPreviewCard,
              isFuture && styles.birthdayPreviewCardInvalid,
            ]}
          >
            <View>
              <Text style={styles.birthdayPreviewLabel}>Selected Date</Text>
              <Text
                style={[
                  styles.birthdayPreviewDate,
                  isFuture && styles.birthdayPreviewDateInvalid,
                ]}
              >
                {formattedDate}
              </Text>
            </View>
            <View
              style={[
                styles.birthdayAgeBadge,
                isFuture && styles.birthdayAgeBadgeInvalid,
              ]}
            >
              <Ionicons
                name={isFuture ? 'alert-circle' : 'sparkles'}
                size={13}
                color={isFuture ? Colors.error : Colors.primary}
              />
              <Text
                style={[
                  styles.birthdayAgeBadgeText,
                  isFuture && styles.birthdayAgeBadgeTextInvalid,
                ]}
              >
                {agePreviewText}
              </Text>
            </View>
          </View>

          <View style={styles.birthdayColumnsRow}>
            <View style={styles.birthdayColumnWrap}>
              <Text style={styles.birthdayColumnHeader}>Month</Text>
              <ScrollView
                nestedScrollEnabled
                showsVerticalScrollIndicator={false}
                style={styles.birthdayColumnScroll}
              >
                {BIRTHDAY_MONTHS.map((mLabel, mIdx) => {
                  const active = month === mIdx;
                  const isFutureMonth =
                    year === now.getFullYear() && mIdx > now.getMonth();
                  return (
                    <TouchableOpacity
                      key={mLabel}
                      disabled={isFutureMonth}
                      style={[
                        styles.birthdayOptionItem,
                        active && styles.birthdayOptionItemActive,
                      ]}
                      onPress={() => {
                        setMonth(mIdx);
                        const nextMax = getDaysInMonth(year, mIdx);
                        if (day > nextMax) setDay(nextMax);
                      }}
                    >
                      <Text
                        style={[
                          styles.birthdayOptionText,
                          isFutureMonth && styles.birthdayOptionTextDisabled,
                          active && styles.birthdayOptionTextActive,
                        ]}
                      >
                        {mLabel}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            </View>

            <View style={styles.birthdayColumnWrap}>
              <Text style={styles.birthdayColumnHeader}>Day</Text>
              <ScrollView
                nestedScrollEnabled
                showsVerticalScrollIndicator={false}
                style={styles.birthdayColumnScroll}
              >
                {dayOptions.map((dVal) => {
                  const active = effectiveDay === dVal;
                  const isFutureDay =
                    year === now.getFullYear() &&
                    month === now.getMonth() &&
                    dVal > now.getDate();
                  return (
                    <TouchableOpacity
                      key={dVal}
                      disabled={isFutureDay}
                      style={[
                        styles.birthdayOptionItem,
                        active && styles.birthdayOptionItemActive,
                      ]}
                      onPress={() => setDay(dVal)}
                    >
                      <Text
                        style={[
                          styles.birthdayOptionText,
                          isFutureDay && styles.birthdayOptionTextDisabled,
                          active && styles.birthdayOptionTextActive,
                        ]}
                      >
                        {dVal}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            </View>

            <View style={styles.birthdayColumnWrap}>
              <Text style={styles.birthdayColumnHeader}>Year</Text>
              <ScrollView
                nestedScrollEnabled
                showsVerticalScrollIndicator={false}
                style={styles.birthdayColumnScroll}
              >
                {BIRTHDAY_YEARS.map((yVal) => {
                  const active = year === yVal;
                  return (
                    <TouchableOpacity
                      key={yVal}
                      style={[
                        styles.birthdayOptionItem,
                        active && styles.birthdayOptionItemActive,
                      ]}
                      onPress={() => {
                        setYear(yVal);
                        let nextMonth = month;
                        if (yVal === now.getFullYear() && nextMonth > now.getMonth()) {
                          nextMonth = now.getMonth();
                          setMonth(nextMonth);
                        }
                        const nextMax = getDaysInMonth(yVal, nextMonth);
                        let nextDay = Math.min(day, nextMax);
                        if (
                          yVal === now.getFullYear() &&
                          nextMonth === now.getMonth() &&
                          nextDay > now.getDate()
                        ) {
                          nextDay = now.getDate();
                        }
                        if (nextDay !== day) setDay(nextDay);
                      }}
                    >
                      <Text
                        style={[
                          styles.birthdayOptionText,
                          active && styles.birthdayOptionTextActive,
                        ]}
                      >
                        {yVal}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            </View>
          </View>

          <View style={styles.birthdayFooterRow}>
            <TouchableOpacity style={styles.birthdayFooterCancelBtn} onPress={onClose}>
              <Text style={styles.birthdayFooterCancelText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.birthdayFooterConfirmBtn,
                isFuture && styles.birthdayFooterConfirmBtnDisabled,
              ]}
              activeOpacity={0.85}
              disabled={isFuture}
              onPress={handleConfirm}
            >
              <Text style={styles.birthdayFooterConfirmText}>Confirm Birthday</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

function AddPetModal({ onClose, onAdd }) {
  const insets = useSafeAreaInsets();
  const topInset = Math.max(insets.top, Platform.OS === 'android' ? StatusBar.currentHeight || 0 : 0);
  const [form, setForm] = useState(EMPTY_FORM);
  const [selectedSpecies, setSelectedSpecies] = useState(null);
  const [selectedColor, setSelectedColor] = useState(0);
  const [photos, setPhotos] = useState([]);
  const [step, setStep] = useState(1);
  const [showBirthdayPicker, setShowBirthdayPicker] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const formScrollRef = useRef(null);
  const isClosingRef = useRef(false);
  const modalOpacity = useRef(new Animated.Value(0)).current;
  const modalTranslateY = useRef(new Animated.Value(42)).current;
  const stepOpacity = useRef(new Animated.Value(1)).current;
  const stepTranslateX = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.timing(modalOpacity, {
        toValue: 1,
        duration: 260,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(modalTranslateY, {
        toValue: 0,
        duration: 280,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();
  }, [modalOpacity, modalTranslateY]);

  const animateClose = (afterReset) => {
    if (isClosingRef.current) return;
    isClosingRef.current = true;
    Animated.parallel([
      Animated.timing(modalOpacity, {
        toValue: 0,
        duration: 200,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(modalTranslateY, {
        toValue: 36,
        duration: 200,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start(() => {
      if (afterReset) afterReset();
      onClose();
    });
  };

  const goToStep = (nextStep) => {
    const direction = nextStep > step ? 1 : -1;
    formScrollRef.current?.scrollTo({ y: 0, animated: false });
    stepTranslateX.setValue(direction * 32);
    stepOpacity.setValue(0);
    setStep(nextStep);
    Animated.parallel([
      Animated.timing(stepOpacity, {
        toValue: 1,
        duration: 230,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(stepTranslateX, {
        toValue: 0,
        duration: 230,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();
  };

  const updateField = (key, value) => setForm((f) => ({ ...f, [key]: value }));

  const handleSpeciesSelect = (sp) => {
    setSelectedSpecies(sp);
    updateField('species', sp.value);
  };

  const handleCaptureAngle = async (angleId) => {
    showAlert(
      'Upload Body-Part Photo',
      'Select camera or gallery to capture a photo for this body-part category:',
      [
        {
          text: 'Camera',
          onPress: async () => {
            const perm = await ImagePicker.requestCameraPermissionsAsync();
            if (perm.status !== 'granted') {
              showAlert('Permission Required', 'Please enable camera access in your device settings to capture pet photos.');
              return;
            }
            const res = await ImagePicker.launchCameraAsync({
              allowsEditing: true,
              quality: 0.9,
              base64: true,
            });
            if (!res.canceled && res.assets && res.assets.length > 0) {
              const asset = res.assets[0];
              const mime = asset.uri.endsWith('.png') ? 'image/png' : 'image/jpeg';
              setPhotos((prev) => [
                ...prev.filter((p) => p.angle !== angleId),
                {
                  id: `pp_${Date.now()}_${angleId}`,
                  angle: angleId,
                  uri: asset.uri,
                  imageUrl: asset.uri,
                  base64: asset.base64 || null,
                  mimeType: mime,
                  createdAt: new Date().toISOString(),
                },
              ]);
            }
          },
        },
        {
          text: 'Gallery',
          onPress: async () => {
            const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
            if (perm.status !== 'granted') {
              showAlert('Permission Required', 'Please enable photo library access in your device settings to select pet photos.');
              return;
            }
            const res = await ImagePicker.launchImageLibraryAsync({
              allowsEditing: true,
              quality: 0.9,
              base64: true,
            });
            if (!res.canceled && res.assets && res.assets.length > 0) {
              const asset = res.assets[0];
              const mime = asset.uri.endsWith('.png') ? 'image/png' : 'image/jpeg';
              setPhotos((prev) => [
                ...prev.filter((p) => p.angle !== angleId),
                {
                  id: `pp_${Date.now()}_${angleId}`,
                  angle: angleId,
                  uri: asset.uri,
                  imageUrl: asset.uri,
                  base64: asset.base64 || null,
                  mimeType: mime,
                  createdAt: new Date().toISOString(),
                },
              ]);
            }
          },
        },
        { text: 'Cancel', style: 'cancel' },
      ]
    );
  };

  const handleSubmit = async () => {
    if (submitting) return;
    const trimmedName = form.name.trim();
    const trimmedBreed = form.breed.trim();
    if (!trimmedName || !selectedSpecies) {
      showAlert('Missing Required Info', 'Please enter your pet\'s name and select a species.');
      return;
    }
    if (trimmedName.length < 2 || trimmedName.length > 30 || !/[A-Za-z]/.test(trimmedName)) {
      showAlert('Invalid Pet Name', 'Pet name must be 2–30 characters and contain letters.');
      return;
    }
    if (trimmedBreed && (trimmedBreed.length > 40 || !/^[A-Za-zÀ-ÖØ-öø-ÿ\s'-]+$/.test(trimmedBreed))) {
      showAlert('Invalid Breed', 'Breed must contain letters only (max 40 characters).');
      return;
    }
    const missingAngles = getMissingPhotoAngles(photos);
    if (missingAngles.length > 0) {
      showAlert(
        'All Photos Required',
        `Please upload all required pet photos before saving. Missing: ${missingAngles.map((a) => a.title).join(', ')}.`
      );
      return;
    }
    if (form.age && (isNaN(parseFloat(form.age)) || parseFloat(form.age) < 0 || parseFloat(form.age) > 35)) {
      showAlert('Invalid Age', 'Please enter a realistic pet age between 0 and 35 years.');
      return;
    }
    if (form.weight && (isNaN(parseFloat(form.weight)) || parseFloat(form.weight) <= 0 || parseFloat(form.weight) > 150)) {
      showAlert('Invalid Weight', 'Please enter a realistic pet weight between 0.1 and 150 kg.');
      return;
    }
    const colorPair = PET_ACCENT_COLORS[selectedColor];
    const frontPhoto = photos.find((p) => p.angle === 'front') || photos[0];

    setSubmitting(true);
    try {
      await onAdd({
        id: `p_${Date.now()}`,
        name: form.name.trim(),
        species: form.species,
        breed: form.breed.trim() || `${selectedSpecies.label}`,
        age: form.age.trim() || 'Unknown',
        weight: form.weight.trim() || 'Unknown',
        gender: form.gender || 'Unknown',
        birthday: form.birthday.trim() || '',
        notes: form.notes.trim() || '',
        icon: selectedSpecies.icon,
        color: colorPair.bg,
        accentColor: colorPair.accent,
        referencePhotos: photos,
        primaryPhotoUri: frontPhoto ? frontPhoto.uri : null,
        primaryPhotoUrl: frontPhoto ? frontPhoto.uri : null,
      });

      animateClose(() => {
        setForm(EMPTY_FORM);
        setSelectedSpecies(null);
        setSelectedColor(0);
        setPhotos([]);
        setStep(1);
        setShowBirthdayPicker(false);
      });
    } catch (_) {
      // Alert is displayed by HealthContext.addPet; keep modal open on failure.
    } finally {
      setSubmitting(false);
    }
  };

  const handleClose = () => {
    animateClose(() => {
      setForm(EMPTY_FORM);
      setSelectedSpecies(null);
      setSelectedColor(0);
      setPhotos([]);
      setStep(1);
      setShowBirthdayPicker(false);
    });
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={[styles.fullscreenOverlay, { backgroundColor: 'transparent' }]}
    >
      <Animated.View
        style={[
          styles.addModal,
          {
            paddingTop: topInset + Spacing.sm,
            paddingBottom: Math.max(insets.bottom, 16),
            opacity: modalOpacity,
            transform: [{ translateY: modalTranslateY }],
          },
        ]}
      >
        <View style={styles.addModalHeader}>
          <View style={{ flex: 1, paddingRight: 12 }}>
            <Text style={styles.addModalTitle}>
              {step === 1 ? 'Add New Pet' : step === 2 ? 'Pet Photos by Body Part' : 'Additional Details'}
            </Text>
            <Text style={styles.addModalSub}>
              {step === 1 ? 'Basic profile info' : step === 2 ? 'Upload photos per body-part category' : 'Birthday, age, weight & gender'}
            </Text>
          </View>
          <TouchableOpacity onPress={handleClose} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
            <Ionicons name="close" size={24} color={Colors.textSecondary} />
          </TouchableOpacity>
        </View>

        <View style={styles.stepRow}>
          <View style={[styles.stepDot, step >= 1 && styles.stepDotActive]} />
          <View style={[styles.stepLine, step >= 2 && styles.stepLineActive]} />
          <View style={[styles.stepDot, step >= 2 && styles.stepDotActive]} />
          <View style={[styles.stepLine, step >= 3 && styles.stepLineActive]} />
          <View style={[styles.stepDot, step >= 3 && styles.stepDotActive]} />
        </View>

        <ScrollView
          ref={formScrollRef}
          showsVerticalScrollIndicator={false}
          style={styles.addFormScroll}
          contentContainerStyle={{ paddingBottom: 24 }}
        >
          <Animated.View
            style={{
              opacity: stepOpacity,
              transform: [{ translateX: stepTranslateX }],
            }}
          >
          {step === 1 && (
            <>
              <Text style={styles.fieldLabel}>Pet Name *</Text>
              <TextInput
                style={styles.textInput}
                placeholder="e.g. Buddy"
                placeholderTextColor={Colors.textSecondary}
                maxLength={30}
                value={form.name}
                onChangeText={(v) => updateField('name', v.replace(/[^A-Za-zÀ-ÖØ-öø-ÿ0-9\s'-]/g, '').slice(0, 30))}
              />

              <Text style={styles.fieldLabel}>Species *</Text>
              <View style={styles.speciesGrid}>
                {SPECIES_OPTIONS.map((sp) => (
                  <TouchableOpacity
                    key={sp.value}
                    style={[
                      styles.speciesBtn,
                      selectedSpecies?.value === sp.value && styles.speciesBtnActive,
                    ]}
                    onPress={() => handleSpeciesSelect(sp)}
                  >
                    <Ionicons
                      name={sp.icon}
                      size={20}
                      color={selectedSpecies?.value === sp.value ? Colors.primary : Colors.textSecondary}
                    />
                    <Text
                      style={[
                        styles.speciesLabel,
                        selectedSpecies?.value === sp.value && styles.speciesLabelActive,
                      ]}
                    >
                      {sp.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.fieldLabel}>Breed</Text>
              <TextInput
                style={styles.textInput}
                placeholder="e.g. Golden Retriever"
                placeholderTextColor={Colors.textSecondary}
                maxLength={40}
                value={form.breed}
                onChangeText={(v) => updateField('breed', v.replace(/[^A-Za-zÀ-ÖØ-öø-ÿ\s'-]/g, '').slice(0, 40))}
              />

              <Text style={styles.fieldLabel}>Card Color</Text>
              <View style={styles.colorRow}>
                {PET_ACCENT_COLORS.map((c, idx) => (
                  <TouchableOpacity
                    key={idx}
                    style={[
                      styles.colorDot,
                      { backgroundColor: c.accent },
                      selectedColor === idx && styles.colorDotSelected,
                    ]}
                    onPress={() => setSelectedColor(idx)}
                    activeOpacity={0.8}
                  >
                    {selectedColor === idx && (
                      <Ionicons name="checkmark" size={16} color="#fff" />
                    )}
                  </TouchableOpacity>
                ))}
              </View>
            </>
          )}

          {step === 2 && (
            <>
              {PHOTO_ANGLES.map((angle) => {
                const existingPhoto = photos.find((p) => p.angle === angle.id);
                return (
                  <View key={angle.id} style={styles.photoSlotCard}>
                    <View style={styles.photoSlotHeader}>
                      <View style={styles.photoSlotIconWrap}>
                        <Ionicons name={angle.icon} size={20} color={Colors.primary} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                          <Text style={styles.photoSlotTitle}>{angle.title}</Text>
                          <Text style={styles.requiredTag}>Required</Text>
                        </View>
                        <Text style={styles.photoSlotDesc}>{angle.desc}</Text>
                      </View>
                    </View>

                    {existingPhoto ? (
                      <View style={styles.photoPreviewWrapper}>
                        <Image source={{ uri: existingPhoto.uri }} style={styles.photoSlotPreview} />
                        <TouchableOpacity
                          style={styles.retakeBtn}
                          onPress={() => handleCaptureAngle(angle.id)}
                        >
                          <Ionicons name="camera-reverse" size={16} color="#fff" />
                          <Text style={styles.retakeBtnText}>Retake</Text>
                        </TouchableOpacity>
                      </View>
                    ) : (
                      <TouchableOpacity
                        style={styles.addPhotoSlotBtn}
                        onPress={() => handleCaptureAngle(angle.id)}
                        activeOpacity={0.8}
                      >
                        <Ionicons name="add-circle-outline" size={24} color={Colors.primary} />
                        <Text style={styles.addPhotoSlotText}>Capture {angle.title}</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                );
              })}
            </>
          )}

          {step === 3 && (
            <>
              <Text style={styles.fieldLabel}>Birthday</Text>
              <TouchableOpacity
                style={styles.birthdaySelectBtn}
                activeOpacity={0.8}
                onPress={() => setShowBirthdayPicker(true)}
              >
                <View style={styles.birthdaySelectLeft}>
                  <Ionicons name="calendar-outline" size={18} color={Colors.primary} />
                  <Text
                    style={[
                      styles.birthdaySelectText,
                      !form.birthday && styles.birthdayPlaceholderText,
                    ]}
                  >
                    {form.birthday || 'Select Month, Day, Year'}
                  </Text>
                </View>
                <View style={styles.birthdaySelectRight}>
                  {Boolean(form.birthday) && (
                    <TouchableOpacity
                      onPress={() => setForm((f) => ({ ...f, birthday: '', age: '' }))}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    >
                      <Ionicons name="close-circle" size={18} color={Colors.textSecondary} />
                    </TouchableOpacity>
                  )}
                  <Ionicons name="chevron-down" size={18} color={Colors.textSecondary} />
                </View>
              </TouchableOpacity>

              <View style={styles.rowInputs}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.fieldLabel}>Age (0–35 yrs)</Text>
                  <TextInput
                    style={[
                      styles.textInput,
                      Boolean(form.birthday) && styles.textInputDisabled,
                    ]}
                    placeholder="e.g. 3"
                    placeholderTextColor={Colors.textSecondary}
                    keyboardType="numeric"
                    maxLength={4}
                    editable={!form.birthday}
                    value={form.age}
                    onChangeText={(v) => updateField('age', sanitizeDecimalInput(v, 2, 1))}
                  />
                </View>
                <View style={{ width: Spacing.md }} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.fieldLabel}>Weight (0.1–150 kg)</Text>
                  <TextInput
                    style={styles.textInput}
                    placeholder="e.g. 8.5"
                    placeholderTextColor={Colors.textSecondary}
                    keyboardType="numeric"
                    maxLength={6}
                    value={form.weight}
                    onChangeText={(v) => updateField('weight', sanitizeDecimalInput(v, 3, 2))}
                  />
                </View>
              </View>

              <Text style={styles.fieldLabel}>Gender</Text>
              <View style={styles.genderRow}>
                {['Male', 'Female'].map((g) => (
                  <TouchableOpacity
                    key={g}
                    style={[styles.genderBtn, form.gender === g && styles.genderBtnActive]}
                    onPress={() => updateField('gender', g)}
                  >
                    <Ionicons
                      name={g === 'Male' ? 'male' : 'female'}
                      size={16}
                      color={form.gender === g ? '#fff' : Colors.textSecondary}
                    />
                    <Text
                      style={[
                        styles.genderLabel,
                        form.gender === g && styles.genderLabelActive,
                      ]}
                    >
                      {g}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <BirthdayPickerModal
                visible={showBirthdayPicker}
                initialBirthday={form.birthday}
                onClose={() => setShowBirthdayPicker(false)}
                onConfirm={(birthdayStr, calculatedAge) => {
                  setForm((f) => ({ ...f, birthday: birthdayStr, age: calculatedAge }));
                  setShowBirthdayPicker(false);
                }}
              />
            </>
          )}
          </Animated.View>
        </ScrollView>

        <View style={styles.addModalFooter}>
          {step > 1 && (
            <TouchableOpacity style={styles.backBtn} onPress={() => goToStep(step - 1)}>
              <Text style={styles.backBtnText}>Back</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity
            style={styles.nextBtn}
            disabled={submitting}
            onPress={() => {
              if (step === 1) {
                if (!form.name.trim() || !selectedSpecies) {
                  showAlert('Missing Info', 'Please enter your pet\'s name and species.');
                  return;
                }
                goToStep(2);
              } else if (step === 2) {
                const missingAngles = getMissingPhotoAngles(photos);
                if (missingAngles.length > 0) {
                  showAlert(
                    'All Photos Required',
                    `Please upload all required pet photos before continuing. Missing: ${missingAngles.map((a) => a.title).join(', ')}.`
                  );
                  return;
                }
                goToStep(3);
              } else {
                handleSubmit();
              }
            }}
            activeOpacity={0.85}
          >
            <LinearGradient
              colors={[Colors.primary, '#794B35']}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={styles.nextBtnGradient}
            >
              <Text style={styles.nextBtnText}>
                {submitting ? 'Saving...' : step === 3 ? 'Save Profile' : 'Continue'}
              </Text>
            </LinearGradient>
          </TouchableOpacity>
        </View>
      </Animated.View>
    </KeyboardAvoidingView>
  );
}

function EditPetModal({ pet, onClose, onEdit }) {
  const insets = useSafeAreaInsets();
  const topInset = Math.max(insets.top, Platform.OS === 'android' ? StatusBar.currentHeight || 0 : 0);
  const [form, setForm] = useState(EMPTY_FORM);
  const [selectedSpecies, setSelectedSpecies] = useState(null);
  const [selectedColor, setSelectedColor] = useState(0);
  const [photos, setPhotos] = useState([]);
  const [step, setStep] = useState(1);
  const [showBirthdayPicker, setShowBirthdayPicker] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const formScrollRef = useRef(null);
  const isClosingRef = useRef(false);
  const modalOpacity = useRef(new Animated.Value(0)).current;
  const modalTranslateY = useRef(new Animated.Value(42)).current;
  const stepOpacity = useRef(new Animated.Value(1)).current;
  const stepTranslateX = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.timing(modalOpacity, {
        toValue: 1,
        duration: 260,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(modalTranslateY, {
        toValue: 0,
        duration: 280,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();
  }, [modalOpacity, modalTranslateY]);

  const handleClose = () => {
    if (isClosingRef.current) return;
    isClosingRef.current = true;
    Animated.parallel([
      Animated.timing(modalOpacity, {
        toValue: 0,
        duration: 200,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(modalTranslateY, {
        toValue: 36,
        duration: 200,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start(() => {
      onClose();
    });
  };

  const goToStep = (nextStep) => {
    const direction = nextStep > step ? 1 : -1;
    formScrollRef.current?.scrollTo({ y: 0, animated: false });
    stepTranslateX.setValue(direction * 32);
    stepOpacity.setValue(0);
    setStep(nextStep);
    Animated.parallel([
      Animated.timing(stepOpacity, {
        toValue: 1,
        duration: 230,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(stepTranslateX, {
        toValue: 0,
        duration: 230,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();
  };

  React.useEffect(() => {
    if (pet) {
      setForm({
        name: pet.name || '',
        species: pet.species || '',
        breed: pet.breed || '',
        age: pet.age !== undefined ? pet.age.toString() : '',
        weight: pet.weight !== undefined ? pet.weight.toString() : '',
        gender: pet.gender || '',
        birthday: pet.birthday || '',
        notes: pet.notes || '',
      });
      const sp = SPECIES_OPTIONS.find((o) => o.value === pet.species) || SPECIES_OPTIONS[0];
      setSelectedSpecies(sp);
      const colorIndex = PET_ACCENT_COLORS.findIndex((o) => o.bg === pet.color || o.accent === pet.accentColor);
      setSelectedColor(colorIndex >= 0 ? colorIndex : 0);
      setPhotos(Array.isArray(pet.referencePhotos) ? pet.referencePhotos : []);
      setStep(1);
      setShowBirthdayPicker(false);
    }
  }, [pet]);

  const updateField = (key, value) => setForm((f) => ({ ...f, [key]: value }));

  const handleSpeciesSelect = (sp) => {
    setSelectedSpecies(sp);
    updateField('species', sp.value);
  };

  const handleCaptureAngle = async (angleId) => {
    showAlert(
      'Upload Body-Part Photo',
      'Select camera or gallery to capture a photo for this body-part category:',
      [
        {
          text: 'Camera',
          onPress: async () => {
            const perm = await ImagePicker.requestCameraPermissionsAsync();
            if (perm.status !== 'granted') {
              showAlert('Permission Required', 'Please enable camera access in your device settings to capture pet photos.');
              return;
            }
            const res = await ImagePicker.launchCameraAsync({
              allowsEditing: true,
              quality: 0.9,
              base64: true,
            });
            if (!res.canceled && res.assets && res.assets.length > 0) {
              const asset = res.assets[0];
              const mime = asset.uri.endsWith('.png') ? 'image/png' : 'image/jpeg';
              setPhotos((prev) => [
                ...prev.filter((p) => p.angle !== angleId),
                {
                  id: `pp_${Date.now()}_${angleId}`,
                  angle: angleId,
                  uri: asset.uri,
                  imageUrl: asset.uri,
                  base64: asset.base64 || null,
                  mimeType: mime,
                  createdAt: new Date().toISOString(),
                },
              ]);
            }
          },
        },
        {
          text: 'Gallery',
          onPress: async () => {
            const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
            if (perm.status !== 'granted') {
              showAlert('Permission Required', 'Please enable photo library access in your device settings to select pet photos.');
              return;
            }
            const res = await ImagePicker.launchImageLibraryAsync({
              allowsEditing: true,
              quality: 0.9,
              base64: true,
            });
            if (!res.canceled && res.assets && res.assets.length > 0) {
              const asset = res.assets[0];
              const mime = asset.uri.endsWith('.png') ? 'image/png' : 'image/jpeg';
              setPhotos((prev) => [
                ...prev.filter((p) => p.angle !== angleId),
                {
                  id: `pp_${Date.now()}_${angleId}`,
                  angle: angleId,
                  uri: asset.uri,
                  imageUrl: asset.uri,
                  base64: asset.base64 || null,
                  mimeType: mime,
                  createdAt: new Date().toISOString(),
                },
              ]);
            }
          },
        },
        { text: 'Cancel', style: 'cancel' },
      ]
    );
  };

  const handleSubmit = async () => {
    if (submitting) return;
    const trimmedName = form.name.trim();
    const trimmedBreed = form.breed.trim();
    if (!trimmedName || !selectedSpecies) {
      showAlert('Missing Info', 'Please enter your pet\'s name and select a species.');
      return;
    }
    if (trimmedName.length < 2 || trimmedName.length > 30 || !/[A-Za-z]/.test(trimmedName)) {
      showAlert('Invalid Pet Name', 'Pet name must be 2–30 characters and contain letters.');
      return;
    }
    if (trimmedBreed && (trimmedBreed.length > 40 || !/^[A-Za-zÀ-ÖØ-öø-ÿ\s'-]+$/.test(trimmedBreed))) {
      showAlert('Invalid Breed', 'Breed must contain letters only (max 40 characters).');
      return;
    }
    const missingAngles = getMissingPhotoAngles(photos);
    if (missingAngles.length > 0) {
      showAlert(
        'All Photos Required',
        `Please upload all required pet photos before saving. Missing: ${missingAngles.map((a) => a.title).join(', ')}.`
      );
      return;
    }
    if (form.age && (isNaN(parseFloat(form.age)) || parseFloat(form.age) < 0 || parseFloat(form.age) > 35)) {
      showAlert('Invalid Age', 'Please enter a realistic pet age between 0 and 35 years.');
      return;
    }
    if (form.weight && (isNaN(parseFloat(form.weight)) || parseFloat(form.weight) <= 0 || parseFloat(form.weight) > 150)) {
      showAlert('Invalid Weight', 'Please enter a realistic pet weight between 0.1 and 150 kg.');
      return;
    }
    const colorPair = PET_ACCENT_COLORS[selectedColor];
    const frontPhoto = photos.find((p) => p.angle === 'front') || photos[0];

    setSubmitting(true);
    try {
      await onEdit(pet.id, {
        name: form.name.trim(),
        species: form.species,
        breed: form.breed.trim() || `${selectedSpecies.label}`,
        age: form.age.trim() || '',
        weight: form.weight.trim() || '',
        gender: form.gender || 'Unknown',
        birthday: form.birthday.trim() || '',
        notes: form.notes.trim() || '',
        icon: selectedSpecies.icon,
        color: colorPair.bg,
        accentColor: colorPair.accent,
        referencePhotos: photos,
        primaryPhotoUri: frontPhoto ? frontPhoto.uri : pet.primaryPhotoUri || null,
        primaryPhotoUrl: frontPhoto ? frontPhoto.uri : pet.primaryPhotoUrl || pet.primaryPhotoUri || null,
      });
      handleClose();
    } catch (_) {
      // Alert is shown by handleEditPet; keep modal open on failure.
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={[styles.fullscreenOverlay, { backgroundColor: 'transparent' }]}
    >
      <Animated.View
        style={[
          styles.addModal,
          {
            paddingTop: topInset + Spacing.sm,
            paddingBottom: Math.max(insets.bottom, 16),
            opacity: modalOpacity,
            transform: [{ translateY: modalTranslateY }],
          },
        ]}
      >
        <View style={styles.addModalHeader}>
          <Text style={styles.addModalTitle}>Edit Pet Profile</Text>
          <TouchableOpacity onPress={handleClose} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
            <Ionicons name="close" size={24} color={Colors.textSecondary} />
          </TouchableOpacity>
        </View>

        <View style={styles.stepRow}>
          <View style={[styles.stepDot, step >= 1 && styles.stepDotActive]} />
          <View style={[styles.stepLine, step >= 2 && styles.stepLineActive]} />
          <View style={[styles.stepDot, step >= 2 && styles.stepDotActive]} />
        </View>

        <ScrollView
          ref={formScrollRef}
          showsVerticalScrollIndicator={false}
          style={styles.addFormScroll}
          contentContainerStyle={{ paddingBottom: 24 }}
        >
          <Animated.View
            style={{
              opacity: stepOpacity,
              transform: [{ translateX: stepTranslateX }],
            }}
          >
          {step === 1 ? (
            <>
              <Text style={styles.fieldLabel}>Pet Name *</Text>
              <TextInput
                style={styles.textInput}
                maxLength={30}
                value={form.name}
                onChangeText={(v) => updateField('name', v.replace(/[^A-Za-zÀ-ÖØ-öø-ÿ0-9\s'-]/g, '').slice(0, 30))}
              />

              <Text style={styles.fieldLabel}>Species *</Text>
              <View style={styles.speciesGrid}>
                {SPECIES_OPTIONS.map((sp) => (
                  <TouchableOpacity
                    key={sp.value}
                    style={[
                      styles.speciesBtn,
                      selectedSpecies?.value === sp.value && styles.speciesBtnActive,
                    ]}
                    onPress={() => handleSpeciesSelect(sp)}
                  >
                    <Ionicons name={sp.icon} size={20} color={selectedSpecies?.value === sp.value ? Colors.primary : Colors.textSecondary} />
                    <Text style={[styles.speciesLabel, selectedSpecies?.value === sp.value && styles.speciesLabelActive]}>
                      {sp.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.fieldLabel}>Breed</Text>
              <TextInput
                style={styles.textInput}
                maxLength={40}
                value={form.breed}
                onChangeText={(v) => updateField('breed', v.replace(/[^A-Za-zÀ-ÖØ-öø-ÿ\s'-]/g, '').slice(0, 40))}
              />

              <Text style={styles.fieldLabel}>Card Color</Text>
              <View style={styles.colorRow}>
                {PET_ACCENT_COLORS.map((c, idx) => (
                  <TouchableOpacity
                    key={idx}
                    style={[
                      styles.colorDot,
                      { backgroundColor: c.accent },
                      selectedColor === idx && styles.colorDotSelected,
                    ]}
                    onPress={() => setSelectedColor(idx)}
                    activeOpacity={0.8}
                  >
                    {selectedColor === idx && (
                      <Ionicons name="checkmark" size={16} color="#fff" />
                    )}
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.fieldLabel}>Birthday</Text>
              <TouchableOpacity
                style={styles.birthdaySelectBtn}
                activeOpacity={0.8}
                onPress={() => setShowBirthdayPicker(true)}
              >
                <View style={styles.birthdaySelectLeft}>
                  <Ionicons name="calendar-outline" size={18} color={Colors.primary} />
                  <Text
                    style={[
                      styles.birthdaySelectText,
                      !form.birthday && styles.birthdayPlaceholderText,
                    ]}
                  >
                    {form.birthday || 'Select Month, Day, Year'}
                  </Text>
                </View>
                <View style={styles.birthdaySelectRight}>
                  {Boolean(form.birthday) && (
                    <TouchableOpacity
                      onPress={() => setForm((f) => ({ ...f, birthday: '', age: '' }))}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    >
                      <Ionicons name="close-circle" size={18} color={Colors.textSecondary} />
                    </TouchableOpacity>
                  )}
                  <Ionicons name="chevron-down" size={18} color={Colors.textSecondary} />
                </View>
              </TouchableOpacity>

              <View style={styles.rowInputs}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.fieldLabel}>Age (0–35 yrs)</Text>
                  <TextInput
                    style={[
                      styles.textInput,
                      Boolean(form.birthday) && styles.textInputDisabled,
                    ]}
                    placeholder="e.g. 3"
                    placeholderTextColor={Colors.textSecondary}
                    keyboardType="numeric"
                    maxLength={4}
                    editable={!form.birthday}
                    value={form.age}
                    onChangeText={(v) => updateField('age', sanitizeDecimalInput(v, 2, 1))}
                  />
                </View>
                <View style={{ width: Spacing.md }} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.fieldLabel}>Weight (0.1–150 kg)</Text>
                  <TextInput
                    style={styles.textInput}
                    keyboardType="numeric"
                    maxLength={6}
                    value={form.weight}
                    onChangeText={(v) => updateField('weight', sanitizeDecimalInput(v, 3, 2))}
                  />
                </View>
              </View>

              <Text style={styles.fieldLabel}>Gender</Text>
              <View style={styles.genderRow}>
                {['Male', 'Female'].map((g) => (
                  <TouchableOpacity
                    key={g}
                    style={[styles.genderBtn, form.gender === g && styles.genderBtnActive]}
                    onPress={() => updateField('gender', g)}
                  >
                    <Ionicons
                      name={g === 'Male' ? 'male' : 'female'}
                      size={16}
                      color={form.gender === g ? '#fff' : Colors.textSecondary}
                    />
                    <Text
                      style={[
                        styles.genderLabel,
                        form.gender === g && styles.genderLabelActive,
                      ]}
                    >
                      {g}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <BirthdayPickerModal
                visible={showBirthdayPicker}
                initialBirthday={form.birthday}
                onClose={() => setShowBirthdayPicker(false)}
                onConfirm={(birthdayStr, calculatedAge) => {
                  setForm((f) => ({ ...f, birthday: birthdayStr, age: calculatedAge }));
                  setShowBirthdayPicker(false);
                }}
              />
            </>
          ) : (
            <>
              {PHOTO_ANGLES.map((angle) => {
                const existingPhoto = photos.find((p) => p.angle === angle.id);
                return (
                  <View key={angle.id} style={styles.photoSlotCard}>
                    <View style={styles.photoSlotHeader}>
                      <View style={styles.photoSlotIconWrap}>
                        <Ionicons name={angle.icon} size={20} color={Colors.primary} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                          <Text style={styles.photoSlotTitle}>{angle.title}</Text>
                          <Text style={styles.requiredTag}>Required</Text>
                        </View>
                        <Text style={styles.photoSlotDesc}>{angle.desc}</Text>
                      </View>
                    </View>

                    {existingPhoto ? (
                      <View style={styles.photoPreviewWrapper}>
                        <Image source={{ uri: existingPhoto.uri }} style={styles.photoSlotPreview} />
                        <TouchableOpacity style={styles.retakeBtn} onPress={() => handleCaptureAngle(angle.id)}>
                          <Ionicons name="camera-reverse" size={16} color="#fff" />
                          <Text style={styles.retakeBtnText}>Change</Text>
                        </TouchableOpacity>
                      </View>
                    ) : (
                      <TouchableOpacity style={styles.addPhotoSlotBtn} onPress={() => handleCaptureAngle(angle.id)}>
                        <Ionicons name="add-circle-outline" size={24} color={Colors.primary} />
                        <Text style={styles.addPhotoSlotText}>Add Photo</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                );
              })}
            </>
          )}
          </Animated.View>
        </ScrollView>

        <View style={styles.addModalFooter}>
          {step === 2 && (
            <TouchableOpacity style={styles.backBtn} onPress={() => goToStep(1)}>
              <Text style={styles.backBtnText}>Back</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity
            style={styles.nextBtn}
            disabled={submitting}
            onPress={step === 1 ? () => goToStep(2) : handleSubmit}
            activeOpacity={0.85}
          >
            <LinearGradient
              colors={[Colors.primary, '#794B35']}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={styles.nextBtnGradient}
            >
              <Text style={styles.nextBtnText}>
                {submitting ? 'Saving...' : step === 1 ? 'Photos →' : 'Save Details'}
              </Text>
            </LinearGradient>
          </TouchableOpacity>
        </View>
      </Animated.View>
    </KeyboardAvoidingView>
  );
}

export default function PetsScreen({ route }) {
  const insets = useSafeAreaInsets();
  const topInset = Math.max(insets.top, Platform.OS === 'android' ? StatusBar.currentHeight || 0 : 0);
  const { pets, addPet, deletePet, updatePet, healthLogs, loading: healthLoading, error: healthError } = useHealth();
  const { isPremium } = useSubscription();
  const navigation = useNavigation();
  const { topBanners, richInline, popup } = useAds('pets');
  const [selectedPet, setSelectedPet] = useState(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [petToEdit, setPetToEdit] = useState(null);
  const [showDropdown, setShowDropdown] = useState(false);
  const floatAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const requestedPetId = route?.params?.petId;
    if (requestedPetId && pets.length > 0) {
      const found = pets.find((p) => p.id === requestedPetId);
      if (found) setSelectedPet(found);
    }
  }, [route?.params?.petId, pets]);

  useEffect(() => {
    const hideNavbar = showAddModal || showEditModal;
    navigation.setOptions({
      tabBarStyle: { display: hideNavbar ? 'none' : 'flex' },
    });
  }, [showAddModal, showEditModal, navigation]);

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(floatAnim, {
          toValue: -6,
          duration: 1800,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(floatAnim, {
          toValue: 0,
          duration: 1800,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [floatAnim]);

  const activePet = selectedPet || (pets.length > 0 ? pets[0] : null);

  const handleEditPet = async (id, updatedFields) => {
    try {
      await updatePet(id, updatedFields);
    } catch (err) {
      console.error(err);
      showAlert({
        title: 'Update Failed',
        message: 'Could not save changes to your pet profile. Please try again.',
        type: 'error',
      });
      throw err;
    }
  };

  const handleAddPet = async (newPet) => {
    await addPet(newPet);
  };

  const handleDeletePet = (id) => {
    showAlert(
      'Remove Pet',
      'Are you sure you want to remove this pet and its health records?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: async () => {
            try {
              await deletePet(id);
              setSelectedPet((prev) => (prev?.id === id ? null : prev));
            } catch (err) {
              showAlert({
                title: 'Delete Failed',
                message: 'Could not remove pet profile right now. Please try again.',
                type: 'error',
              });
            }
          },
        },
      ]
    );
  };

  return (
    <View style={styles.safe}>
      <LinearGradient
        colors={[Colors.primary, Colors.primaryLight]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[styles.header, { paddingTop: topInset + Spacing.md }]}
      >
        <View style={styles.headerRow}>
          <View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 2 }}>
              <Ionicons name="paw" size={24} color="#fff" />
              <Text style={styles.headerTitle}>My Pets</Text>
            </View>
            <Text style={styles.headerSub}>
              {pets.length} {pets.length === 1 ? 'pet' : 'pets'} registered
            </Text>
          </View>
          <TouchableOpacity
            style={styles.addBtn}
            onPress={() => {
              if (!isPremium && pets.length >= 1) {
                navigation.navigate('Paywall');
              } else {
                setShowAddModal(true);
              }
            }}
            activeOpacity={0.85}
          >
            <Ionicons name="add" size={24} color="#fff" />
          </TouchableOpacity>
        </View>
      </LinearGradient>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
      >
        <View style={{ marginHorizontal: -Spacing.md, marginBottom: Spacing.sm }}>
          <AdBanner ads={topBanners} dismissKey="pets:top" />
        </View>
        {healthLoading && pets.length === 0 ? (
          <View style={styles.emptyState}>
            <ActivityIndicator size="large" color={Colors.primary} />
            <Text style={[styles.emptySub, { marginTop: 12 }]}>Loading your pets...</Text>
          </View>
        ) : healthError && pets.length === 0 ? (
          <View style={styles.emptyState}>
            <Ionicons name="cloud-offline-outline" size={44} color={Colors.danger} />
            <Text style={styles.emptyTitle}>Could Not Load Pets</Text>
            <Text style={styles.emptySub}>{healthError}</Text>
          </View>
        ) : pets.length === 0 ? (
          <View style={styles.emptyState}>
            <Animated.View
              style={[
                styles.emptyMascotWrap,
                { transform: [{ translateY: floatAnim }] },
              ]}
            >
              <Image
                source={require('../../assets/NoPetsYet.png')}
                style={styles.emptyMascotImg}
                resizeMode="contain"
              />
            </Animated.View>
            <Text style={styles.emptyTitle}>No Pets Yet</Text>
            <Text style={styles.emptySub}>
              Tap the + button to add your first furry friend!
            </Text>
            <TouchableOpacity
              style={styles.emptyAddBtn}
              onPress={() => setShowAddModal(true)}
              activeOpacity={0.85}
            >
              <Text style={styles.emptyAddBtnText}>+ Add Your First Pet</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            <TouchableOpacity
              style={styles.dropdownBtn}
              onPress={() => setShowDropdown(true)}
              activeOpacity={0.8}
            >
              <View style={styles.dropdownLeft}>
                <View style={[styles.dropdownEmojiCircle, { backgroundColor: activePet?.accentColor || Colors.primary }]}>
                  {getPetPhotoUri(activePet) ? (
                    <Image source={{ uri: getPetPhotoUri(activePet) }} style={styles.avatarImg} />
                  ) : (
                    <Ionicons name={activePet?.icon || 'paw'} size={20} color="#fff" />
                  )}
                </View>
                <View>
                  <Text style={styles.dropdownLabel}>Active Pet Profile</Text>
                  <Text style={styles.dropdownValue}>{activePet?.name} ({activePet?.breed})</Text>
                </View>
              </View>
              <Ionicons name="chevron-down" size={20} color={Colors.primary} />
            </TouchableOpacity>

            <View style={styles.dashboardCard}>
              <LinearGradient
                colors={[activePet?.accentColor || Colors.primary, activePet?.color || Colors.primaryLight]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={styles.dashboardHeader}
              >
                <View style={styles.dashboardHeaderInner}>
                  <View style={styles.avatarCircle}>
                    {getPetPhotoUri(activePet) ? (
                      <Image source={{ uri: getPetPhotoUri(activePet) }} style={styles.avatarImgLarge} />
                    ) : (
                      <Ionicons name={activePet?.icon || 'paw'} size={28} color="#fff" />
                    )}
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.dashboardName}>{activePet?.name}</Text>
                  </View>
                  
                  <View style={styles.dashboardHeaderActions}>
                    <TouchableOpacity
                      style={styles.headerActionBtn}
                      onPress={() => {
                        setPetToEdit(activePet);
                        setShowEditModal(true);
                      }}
                      activeOpacity={0.7}
                    >
                      <Ionicons name="create-outline" size={20} color="#fff" />
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.headerActionBtn}
                      onPress={() => handleDeletePet(activePet?.id)}
                      activeOpacity={0.7}
                    >
                      <Ionicons name="trash-outline" size={20} color="#fff" />
                    </TouchableOpacity>
                  </View>
                </View>
              </LinearGradient>

              <View style={styles.dashboardBody}>
                <View style={styles.detailGrid}>
                  {[
                    { label: 'Species', value: activePet?.species, icon: 'paw' },
                    { label: 'Age', value: activePet?.age !== undefined && activePet?.age !== '' && activePet?.age !== 'Unknown' ? `${activePet.age} yrs` : 'Not specified', icon: 'calendar' },
                    { label: 'Weight', value: activePet?.weight !== undefined && activePet?.weight !== '' && activePet?.weight !== 'Unknown' ? `${activePet.weight} kg` : 'Not specified', icon: 'barbell' },
                    { label: 'Gender', value: activePet?.gender && activePet?.gender !== 'Unknown' ? activePet.gender : 'Not specified', icon: 'male-female' },
                  ].map((info) => (
                    <View key={info.label} style={styles.detailInfoCard}>
                      <Ionicons name={info.icon} size={16} color={activePet?.accentColor || Colors.primary} />
                      <Text style={styles.detailInfoLabel}>{info.label}</Text>
                      <Text style={styles.detailInfoValue}>{info.value}</Text>
                    </View>
                  ))}
                </View>

                {activePet?.notes ? (
                  <View style={styles.detailNotesCard}>
                    <Text style={styles.detailNotesLabel}>Notes & Conditions</Text>
                    <Text style={styles.detailNotesText}>{activePet.notes}</Text>
                  </View>
                ) : null}
              </View>
            </View>

            <View style={styles.historySection}>
              <View style={styles.historyHeader}>
                <Ionicons name="medical-outline" size={20} color={Colors.primary} />
                <Text style={styles.historySectionLabel}>Medical Scan History</Text>
                <View style={{ flex: 1 }} />
                <View style={styles.historyBadge}>
                  <Text style={styles.historyBadgeText}>
                    {healthLogs.filter(log => log.petId === activePet?.id || log.petName?.toLowerCase() === activePet?.name?.toLowerCase()).length} records
                  </Text>
                </View>
              </View>

              {(() => {
                const petLogs = healthLogs.filter(
                  log => log.petId === activePet?.id || log.petName?.toLowerCase() === activePet?.name?.toLowerCase()
                );
                if (petLogs.length === 0) {
                  return (
                    <View style={styles.emptyLogsCard}>
                      <Ionicons name="scan-outline" size={32} color={Colors.textMuted} />
                      <Text style={styles.emptyLogsText}>No AI scan records for {activePet?.name} yet.</Text>
                      <TouchableOpacity
                        style={styles.emptyLogsScanBtn}
                        onPress={() => navigation.navigate('Scan')}
                        activeOpacity={0.8}
                      >
                        <Text style={styles.emptyLogsScanBtnText}>Run AI Diagnostic Scan</Text>
                      </TouchableOpacity>
                    </View>
                  );
                }
                const displayLogs = petLogs.slice(0, 5);
                const hasMore = petLogs.length > 5;
                return (
                  <>
                    {displayLogs.map((log) => (
                      <View key={log.id} style={{ marginBottom: Spacing.sm }}>
                        <HealthLogCard log={log} />
                      </View>
                    ))}
                    {hasMore && (
                      <TouchableOpacity
                        style={styles.viewAllRecordsBtn}
                        onPress={() => navigation.navigate('Records')}
                        activeOpacity={0.8}
                      >
                        <Ionicons name="list-outline" size={16} color={Colors.primary} />
                        <Text style={styles.viewAllRecordsBtnText}>
                          View All {petLogs.length} Records in History
                        </Text>
                        <Ionicons name="chevron-forward" size={16} color={Colors.primary} />
                      </TouchableOpacity>
                    )}
                    {!hasMore && petLogs.length > 0 && (
                      <TouchableOpacity
                        style={styles.viewAllRecordsBtn}
                        onPress={() => navigation.navigate('Records')}
                        activeOpacity={0.8}
                      >
                        <Ionicons name="time-outline" size={16} color={Colors.textSecondary} />
                        <Text style={[styles.viewAllRecordsBtnText, { color: Colors.textSecondary }]}>
                          View Full History Timeline
                        </Text>
                        <Ionicons name="chevron-forward" size={16} color={Colors.textSecondary} />
                      </TouchableOpacity>
                    )}
                  </>
                );
              })()}
            </View>

          </>
        )}
        <AdRichRotator ads={richInline} />
      </ScrollView>

      <AdPopup ad={popup} />

      <Modal
        visible={showDropdown}
        animationType="fade"
        transparent
        onRequestClose={() => setShowDropdown(false)}
      >
        <View style={styles.dropdownOverlay}>
          <TouchableOpacity
            style={styles.dropdownBackdrop}
            activeOpacity={1}
            onPress={() => setShowDropdown(false)}
          />
          <View style={styles.dropdownDialog}>
            <View style={styles.dropdownHeader}>
              <View style={styles.dropdownHeaderLeft}>
                <View style={styles.dropdownHeaderIcon}>
                  <Ionicons name="paw" size={18} color={Colors.primary} />
                </View>
                <View>
                  <Text style={styles.dropdownTitle}>Select Pet Profile</Text>
                  <Text style={styles.dropdownSubtitle}>
                    {pets.length} {pets.length === 1 ? 'pet' : 'pets'} available
                  </Text>
                </View>
              </View>
              <TouchableOpacity
                style={styles.dropdownCloseBtn}
                onPress={() => setShowDropdown(false)}
              >
                <Ionicons name="close" size={18} color={Colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <ScrollView
              style={styles.dropdownScroll}
              contentContainerStyle={{ paddingBottom: Spacing.sm }}
              showsVerticalScrollIndicator={false}
            >
              {pets.map((pet) => {
                const isActive = pet.id === activePet?.id;
                return (
                  <TouchableOpacity
                    key={pet.id}
                    style={[styles.dropdownItem, isActive && styles.dropdownItemActive]}
                    onPress={() => {
                      setSelectedPet(pet);
                      setShowDropdown(false);
                    }}
                    activeOpacity={0.7}
                  >
                    <View style={styles.dropdownItemLeft}>
                      <View style={[styles.itemEmojiCircle, { backgroundColor: pet.color || Colors.primaryBg, overflow: 'hidden' }]}>
                        {getPetPhotoUri(pet) ? (
                          <Image source={{ uri: getPetPhotoUri(pet) }} style={styles.avatarImg} />
                        ) : (
                          <Ionicons name={pet.icon || 'paw'} size={20} color={pet.accentColor || Colors.primary} />
                        )}
                      </View>
                      <View>
                        <Text style={[styles.itemName, isActive && styles.itemNameActive]}>{pet.name}</Text>
                        <Text style={styles.itemBreed}>{pet.breed}</Text>
                      </View>
                    </View>
                    {isActive && <Ionicons name="checkmark-circle" size={20} color={Colors.primary} />}
                  </TouchableOpacity>
                );
              })}

              <TouchableOpacity
                style={styles.dropdownAddBtn}
                onPress={() => {
                  setShowDropdown(false);
                  if (!isPremium && pets.length >= 1) {
                    navigation.navigate('Paywall');
                  } else {
                    setShowAddModal(true);
                  }
                }}
                activeOpacity={0.8}
              >
                <Ionicons name="add-circle" size={20} color={Colors.primary} />
                <Text style={styles.dropdownAddBtnText}>Add Another Pet Profile</Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {showAddModal && (
        <AddPetModal
          onClose={() => setShowAddModal(false)}
          onAdd={handleAddPet}
        />
      )}

      {showEditModal && (
        <EditPetModal
          pet={petToEdit}
          onClose={() => {
            setShowEditModal(false);
            setPetToEdit(null);
          }}
          onEdit={async (id, fields) => {
            await handleEditPet(id, fields);
            setSelectedPet(prev => prev ? { ...prev, ...fields } : (pets.find(p => p.id === id) ? { ...pets.find(p => p.id === id), ...fields } : null));
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.background },
  scroll: { flex: 1, backgroundColor: Colors.background },
  listContent: { padding: Spacing.md, paddingBottom: 130 },

  header: {
    paddingHorizontal: Spacing.lg,
    paddingTop: 60,
    paddingBottom: Spacing.xl,
    borderBottomLeftRadius: 28,
    borderBottomRightRadius: 28,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  headerTitle: {
    fontSize: 26,
    fontWeight: '800',
    color: '#fff',
    letterSpacing: -0.5,
  },
  headerSub: {
    fontSize: 13,
    color: 'rgba(255,255,255,0.75)',
    marginTop: 2,
  },
  addBtn: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: 'rgba(255,255,255,0.25)',
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.4)',
  },

  dropdownBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: Colors.card,
    borderWidth: 1.5,
    borderColor: Colors.border,
    borderRadius: BorderRadius.lg,
    padding: 12,
    marginBottom: Spacing.md,
    ...Shadows.sm,
  },
  dropdownLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  dropdownEmojiCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
    ...Shadows.sm,
  },
  dropdownEmoji: {
    fontSize: 20,
  },
  dropdownLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: Colors.textSecondary,
    textTransform: 'uppercase',
  },
  dropdownValue: {
    fontSize: 15,
    fontWeight: '800',
    color: Colors.textPrimary,
    marginTop: 1,
  },
  dropdownOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.52)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: Spacing.lg,
  },
  dropdownBackdrop: {
    ...StyleSheet.absoluteFillObject,
  },
  dropdownDialog: {
    width: '100%',
    maxWidth: 400,
    maxHeight: '72%',
    backgroundColor: Colors.card,
    borderRadius: 24,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.22,
    shadowRadius: 24,
    elevation: 12,
  },
  dropdownHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: Spacing.lg,
    borderBottomWidth: 1,
    borderColor: Colors.borderLight,
  },
  dropdownHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  dropdownHeaderIcon: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: Colors.primary + '14',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dropdownTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: Colors.textPrimary,
  },
  dropdownSubtitle: {
    fontSize: 12,
    color: Colors.textSecondary,
    marginTop: 1,
  },
  dropdownCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: Colors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dropdownScroll: {
    padding: Spacing.md,
  },
  dropdownItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: Spacing.md,
    borderRadius: BorderRadius.md,
    marginBottom: Spacing.sm,
    backgroundColor: Colors.background,
    borderWidth: 1.5,
    borderColor: Colors.border,
  },
  dropdownItemActive: {
    borderColor: Colors.primary,
    backgroundColor: '#F3D9BF',
  },
  dropdownItemLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  itemEmojiCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  itemEmoji: {
    fontSize: 20,
  },
  itemName: {
    fontSize: 15,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  itemNameActive: {
    color: Colors.primary,
    fontWeight: '800',
  },
  itemBreed: {
    fontSize: 12,
    color: Colors.textSecondary,
    marginTop: 1,
  },
  dropdownAddBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    borderWidth: 1.5,
    borderColor: Colors.primary,
    borderRadius: BorderRadius.md,
    borderStyle: 'dashed',
    marginTop: Spacing.xs,
    marginBottom: 20,
  },
  dropdownAddBtnText: {
    color: Colors.primary,
    fontWeight: '700',
    fontSize: 14,
  },
  dashboardCard: {
    backgroundColor: Colors.card,
    borderRadius: BorderRadius.xl,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: Colors.border,
    ...Shadows.md,
    marginBottom: Spacing.lg,
  },
  dashboardHeader: {
    padding: Spacing.md,
  },
  dashboardHeaderInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  avatarImg: {
    width: '100%',
    height: '100%',
    borderRadius: 21,
  },
  avatarCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  avatarImgLarge: {
    width: '100%',
    height: '100%',
    borderRadius: 24,
  },
  accuracyTagBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(255, 255, 255, 0.25)',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: BorderRadius.full,
    alignSelf: 'flex-start',
    marginTop: 2,
  },
  accuracyTagText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#fff',
  },
  dashboardName: {
    fontSize: 20,
    fontWeight: '800',
    color: '#fff',
  },
  dashboardBreed: {
    fontSize: 13,
    color: 'rgba(255, 255, 255, 0.85)',
    marginTop: 1,
  },
  dashboardHeaderActions: {
    flexDirection: 'row',
    gap: Spacing.xs,
  },
  headerActionBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(0, 0, 0, 0.25)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.5)',
  },
  dashboardBody: {
    padding: Spacing.md,
  },
  detailGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
    justifyContent: 'space-between',
    marginBottom: Spacing.md,
  },
  detailInfoCard: {
    width: '48%',
    backgroundColor: Colors.background,
    borderRadius: BorderRadius.md,
    padding: Spacing.sm,
    alignItems: 'center',
    gap: 2,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  detailInfoLabel: {
    fontSize: 9,
    fontWeight: '600',
    color: Colors.textSecondary,
    textTransform: 'uppercase',
  },
  detailInfoValue: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.textPrimary,
    textTransform: 'capitalize',
  },
  detailNotesCard: {
    backgroundColor: Colors.background,
    borderRadius: BorderRadius.md,
    padding: Spacing.md,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  detailNotesLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.textPrimary,
    marginBottom: 4,
  },
  detailNotesText: {
    fontSize: 13,
    color: Colors.textSecondary,
    lineHeight: 18,
  },

  fullscreenOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: Colors.card,
    zIndex: 1000,
  },
  addModal: {
    backgroundColor: Colors.card,
    flex: 1,
    paddingTop: Platform.OS === 'ios' ? 44 : 28,
    paddingBottom: Platform.OS === 'ios' ? 34 : 24,
  },
  addModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: Spacing.lg,
    paddingBottom: Spacing.md,
  },
  addModalTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: Colors.textPrimary,
  },
  addModalSub: {
    fontSize: 12,
    color: Colors.textSecondary,
    marginTop: 2,
  },
  photoSlotCard: {
    backgroundColor: Colors.background,
    borderRadius: BorderRadius.lg,
    padding: Spacing.md,
    marginBottom: Spacing.sm,
    borderWidth: 1.5,
    borderColor: Colors.border,
  },
  photoSlotHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 10,
  },
  photoSlotIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#F3D9BF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  photoSlotTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  requiredTag: {
    fontSize: 10,
    fontWeight: '700',
    color: Colors.danger,
    backgroundColor: '#FEE2E2',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  photoSlotDesc: {
    fontSize: 11,
    color: Colors.textSecondary,
    marginTop: 1,
  },
  addPhotoSlotBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    borderRadius: BorderRadius.md,
    borderWidth: 1.5,
    borderColor: Colors.primary,
    borderStyle: 'dashed',
    backgroundColor: Colors.card,
  },
  addPhotoSlotText: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.primary,
  },
  photoPreviewWrapper: {
    position: 'relative',
    borderRadius: BorderRadius.md,
    overflow: 'hidden',
    height: 140,
  },
  photoSlotPreview: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover',
  },
  retakeBtn: {
    position: 'absolute',
    bottom: 8,
    right: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(0,0,0,0.65)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: BorderRadius.full,
  },
  retakeBtnText: {
    color: '#fff',
    fontSize: 11,
    fontWeight: '700',
  },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.lg,
    marginBottom: Spacing.md,
  },
  stepDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: Colors.borderLight,
  },
  stepDotActive: { backgroundColor: Colors.primary },
  stepLine: {
    flex: 1,
    height: 2,
    backgroundColor: Colors.borderLight,
    marginHorizontal: 6,
  },
  stepLineActive: { backgroundColor: Colors.primary },
  addFormScroll: {
    flex: 1,
    paddingHorizontal: Spacing.lg,
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.textPrimary,
    marginBottom: 6,
    marginTop: 10,
  },
  textInput: {
    backgroundColor: Colors.background,
    borderRadius: BorderRadius.md,
    padding: Spacing.md,
    fontSize: 15,
    color: Colors.textPrimary,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  textInputDisabled: {
    backgroundColor: Colors.borderLight + '65',
    color: Colors.textSecondary,
  },
  textArea: {
    height: 80,
    textAlignVertical: 'top',
  },
  birthdaySelectBtn: {
    backgroundColor: Colors.background,
    borderRadius: BorderRadius.md,
    padding: Spacing.md,
    borderWidth: 1,
    borderColor: Colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  birthdaySelectLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  birthdaySelectText: {
    fontSize: 15,
    color: Colors.textPrimary,
    fontWeight: '600',
  },
  birthdayPlaceholderText: {
    color: Colors.textSecondary,
    fontWeight: '400',
  },
  birthdaySelectRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  birthdayModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.52)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: Spacing.lg,
  },
  birthdayModalBackdrop: {
    ...StyleSheet.absoluteFillObject,
  },
  birthdayModalDialog: {
    width: '100%',
    maxWidth: 400,
    backgroundColor: Colors.card,
    borderRadius: 24,
    padding: Spacing.lg,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.22,
    shadowRadius: 24,
    elevation: 12,
  },
  birthdayModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: Spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: Colors.borderLight,
  },
  birthdayHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  birthdayHeaderIcon: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: Colors.primary + '14',
    alignItems: 'center',
    justifyContent: 'center',
  },
  birthdayModalTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: Colors.textPrimary,
  },
  birthdayModalSub: {
    fontSize: 12,
    color: Colors.textSecondary,
    marginTop: 1,
  },
  birthdayCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: Colors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  birthdayPreviewCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: Colors.primary + '0D',
    borderWidth: 1,
    borderColor: Colors.primary + '2A',
    borderRadius: BorderRadius.md,
    paddingHorizontal: Spacing.md,
    paddingVertical: 12,
    marginTop: Spacing.md,
  },
  birthdayPreviewCardInvalid: {
    backgroundColor: Colors.error + '10',
    borderColor: Colors.error + '35',
  },
  birthdayPreviewLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: Colors.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  birthdayPreviewDate: {
    fontSize: 16,
    fontWeight: '800',
    color: Colors.textPrimary,
    marginTop: 2,
  },
  birthdayPreviewDateInvalid: {
    color: Colors.error,
  },
  birthdayAgeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: Colors.card,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: BorderRadius.full,
    borderWidth: 1,
    borderColor: Colors.primary + '25',
  },
  birthdayAgeBadgeInvalid: {
    borderColor: Colors.error + '35',
  },
  birthdayAgeBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.primary,
  },
  birthdayAgeBadgeTextInvalid: {
    color: Colors.error,
  },
  birthdayColumnsRow: {
    flexDirection: 'row',
    gap: 10,
    paddingTop: Spacing.md,
    paddingBottom: Spacing.md,
  },
  birthdayColumnWrap: {
    flex: 1,
  },
  birthdayColumnHeader: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.textSecondary,
    textTransform: 'uppercase',
    textAlign: 'center',
    marginBottom: 6,
    letterSpacing: 0.5,
  },
  birthdayColumnScroll: {
    height: 205,
    backgroundColor: Colors.background,
    borderRadius: BorderRadius.md,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  birthdayOptionItem: {
    paddingVertical: 10,
    marginHorizontal: 4,
    marginVertical: 2,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  birthdayOptionItemActive: {
    backgroundColor: Colors.primary,
  },
  birthdayOptionText: {
    fontSize: 15,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
  birthdayOptionTextDisabled: {
    color: Colors.textSecondary,
    opacity: 0.38,
  },
  birthdayOptionTextActive: {
    color: '#fff',
    fontWeight: '800',
  },
  birthdayFooterRow: {
    flexDirection: 'row',
    gap: 10,
    paddingTop: Spacing.xs,
  },
  birthdayFooterCancelBtn: {
    flex: 1,
    paddingVertical: 13,
    borderRadius: BorderRadius.md,
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: Colors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  birthdayFooterCancelText: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.textSecondary,
  },
  birthdayFooterConfirmBtn: {
    flex: 1.6,
    paddingVertical: 13,
    borderRadius: BorderRadius.md,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  birthdayFooterConfirmBtnDisabled: {
    opacity: 0.5,
  },
  birthdayFooterConfirmText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#fff',
  },
  speciesGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
  speciesBtn: {
    width: '48%',
    padding: 12,
    borderRadius: BorderRadius.md,
    borderWidth: 1.5,
    borderColor: Colors.border,
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 8,
  },
  speciesBtnActive: {
    borderColor: Colors.primary,
    backgroundColor: '#F3D9BF',
  },
  speciesEmoji: { fontSize: 24 },
  speciesLabel: { fontSize: 12, fontWeight: '600', color: Colors.textSecondary },
  speciesLabelActive: { color: Colors.primary },
  colorRow: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 4,
    marginBottom: 4,
  },
  colorDot: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  colorDotSelected: {
    borderWidth: 3,
    borderColor: Colors.textPrimary,
  },
  rowInputs: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  genderRow: {
    flexDirection: 'row',
    gap: Spacing.md,
  },
  genderBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    padding: Spacing.md,
    borderRadius: BorderRadius.md,
    borderWidth: 1.5,
    borderColor: Colors.border,
  },
  genderBtnActive: {
    backgroundColor: Colors.primary,
    borderColor: Colors.primary,
  },
  genderLabel: { fontSize: 14, fontWeight: '600', color: Colors.textSecondary },
  genderLabelActive: { color: '#fff' },

  addModalFooter: {
    flexDirection: 'row',
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.md,
    gap: Spacing.md,
  },
  backBtn: {
    paddingVertical: 14,
    paddingHorizontal: 20,
    borderRadius: BorderRadius.full,
    borderWidth: 1.5,
    borderColor: Colors.border,
  },
  backBtnText: {
    fontSize: 15,
    fontWeight: '700',
    color: Colors.textSecondary,
  },
  nextBtn: {
    flex: 1,
    borderRadius: BorderRadius.full,
    overflow: 'hidden',
    ...Shadows.md,
  },
  nextBtnGradient: {
    paddingVertical: 14,
    alignItems: 'center',
  },
  nextBtnText: {
    fontSize: 15,
    fontWeight: '800',
    color: '#fff',
  },
  historySection: {
    marginTop: Spacing.sm,
    marginBottom: Spacing.lg,
  },
  historyHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: Spacing.sm,
  },
  historySectionLabel: {
    fontSize: 14,
    fontWeight: '800',
    color: Colors.textPrimary,
    textTransform: 'uppercase',
  },
  historyBadge: {
    backgroundColor: Colors.card,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: BorderRadius.full,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  historyBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: Colors.textSecondary,
  },
  emptyLogsCard: {
    backgroundColor: Colors.card,
    borderRadius: BorderRadius.lg,
    padding: Spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderWidth: 1.5,
    borderColor: Colors.border,
    borderStyle: 'dashed',
  },
  emptyLogsText: {
    fontSize: 13,
    color: Colors.textSecondary,
    textAlign: 'center',
    marginBottom: Spacing.xs,
  },
  emptyLogsScanBtn: {
    backgroundColor: Colors.primary,
    paddingVertical: 10,
    paddingHorizontal: 20,
    borderRadius: BorderRadius.md,
    ...Shadows.sm,
  },
  emptyLogsScanBtnText: {
    color: '#fff',
    fontWeight: '700',
    fontSize: 13,
  },
  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 56,
  },
  emptyMascotWrap: {
    width: 176,
    height: 160,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  emptyMascotImg: {
    width: 170,
    height: 154,
  },
  emptyEmoji: { fontSize: 64, marginBottom: 16 },
  emptyTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: Colors.textPrimary,
    marginBottom: 8,
  },
  emptySub: {
    fontSize: 14,
    color: Colors.textSecondary,
    textAlign: 'center',
    paddingHorizontal: 32,
    marginBottom: 24,
  },
  emptyAddBtn: {
    backgroundColor: Colors.primary,
    paddingHorizontal: 28,
    paddingVertical: 14,
    borderRadius: BorderRadius.full,
  },
  emptyAddBtnText: { fontSize: 15, fontWeight: '700', color: '#fff' },
  viewAllRecordsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    borderRadius: BorderRadius.md,
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: Colors.background,
    marginHorizontal: Spacing.md,
    marginTop: 4,
    marginBottom: Spacing.sm,
  },
  viewAllRecordsBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.primary,
  },
});
