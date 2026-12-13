import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Colors, BorderRadius, Spacing } from '../theme/colors';

const STATUS_CONFIG = {
  Safe: {
    bg: Colors.badgeSafeBg,
    border: Colors.badgeSafeBorder,
    text: Colors.badgeSafeText,
    icon: 'shield-checkmark-outline',
    label: 'Safe — No Action',
  },
  Mild: {
    bg: Colors.badgeMildBg,
    border: Colors.badgeMildBorder,
    text: Colors.badgeMildText,
    icon: 'information-circle-outline',
    label: 'Mild — Low Concern',
  },
  Moderate: {
    bg: Colors.badgeModerateBg,
    border: Colors.badgeModerateBorder,
    text: Colors.badgeModerateText,
    icon: 'warning-outline',
    label: 'Moderate — Monitor',
  },
  Urgent: {
    bg: Colors.badgeUrgentBg,
    border: Colors.badgeUrgentBorder,
    text: Colors.badgeUrgentText,
    icon: 'alert-circle-outline',
    label: 'Urgent — See Vet',
  },
  'No Concerns Detected': {
    bg: Colors.badgeSafeBg,
    border: Colors.badgeSafeBorder,
    text: Colors.badgeSafeText,
    icon: 'shield-checkmark-outline',
    label: 'Safe — No Action',
  },
  'Needs Evaluation': {
    bg: Colors.badgeModerateBg,
    border: Colors.badgeModerateBorder,
    text: Colors.badgeModerateText,
    icon: 'warning-outline',
    label: 'Moderate — Monitor',
  },
  'Immediate Care': {
    bg: Colors.badgeUrgentBg,
    border: Colors.badgeUrgentBorder,
    text: Colors.badgeUrgentText,
    icon: 'alert-circle-outline',
    label: 'Urgent — See Vet',
  },
  Open: {
    bg: Colors.badgeSafeBg,
    border: Colors.badgeSafeBorder,
    text: Colors.badgeSafeText,
    icon: 'folder-open-outline',
    label: 'Open',
  },
  Closed: {
    bg: Colors.badgeUrgentBg,
    border: Colors.badgeUrgentBorder,
    text: Colors.badgeUrgentText,
    icon: 'folder-outline',
    label: 'Closed',
  },
};

export default function StatusBadge({ status, size = 'md' }) {
  const normalizedKey = status
    ? Object.keys(STATUS_CONFIG).find(
        (k) => k.toLowerCase() === String(status).trim().toLowerCase()
      )
    : null;
  const fallbackConfig = {
    bg: Colors.badgeNeutralBg,
    border: Colors.badgeNeutralBorder,
    text: Colors.badgeNeutralText,
    icon: 'help-circle-outline',
    label: status ? String(status).replace(/_/g, ' ') : 'Needs Review',
  };
  const config = (normalizedKey && STATUS_CONFIG[normalizedKey]) || fallbackConfig;
  const isSmall = size === 'sm';

  return (
    <View style={[
      styles.badge, 
      { 
        backgroundColor: config.bg,
        borderColor: config.border,
        paddingVertical: isSmall ? 3 : 5,
        paddingHorizontal: isSmall ? 8 : 10,
      }
    ]}>
      <Ionicons name={config.icon} size={isSmall ? 12 : 14} color={config.text} />
      <Text style={[styles.label, { color: config.text, fontSize: isSmall ? 10 : 12 }]}>
        {config.label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: BorderRadius.full,
    alignSelf: 'flex-start',
    borderWidth: 1,
    gap: 4,
  },
  label: {
    fontWeight: '700',
    letterSpacing: 0.2,
  },
});
