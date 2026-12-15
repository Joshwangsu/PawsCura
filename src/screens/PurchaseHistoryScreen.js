import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  FlatList,
  ActivityIndicator,
  Modal,
  ScrollView,
  Platform,
  StatusBar,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '../services/firebaseConfig';
import { useAuth } from '../context/AuthContext';
import { useSubscription, PREMIUM_PLAN_CONFIG } from '../context/SubscriptionContext';
import { Colors, Spacing, BorderRadius, Shadows } from '../theme/colors';

function parsePaymentDate(value) {
  if (!value) return null;
  if (typeof value?.toDate === 'function') {
    const d = value.toDate();
    return isNaN(d.getTime()) ? null : d;
  }
  if (typeof value?.toMillis === 'function') {
    const d = new Date(value.toMillis());
    return isNaN(d.getTime()) ? null : d;
  }
  if (typeof value?.seconds === 'number') {
    const d = new Date(value.seconds * 1000);
    return isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(value);
  return isNaN(d.getTime()) ? null : d;
}

function formatPaymentDate(value) {
  const d = parsePaymentDate(value);
  if (!d) return 'Unknown Date';
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }) + ' • ' + d.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });
}

function getStatusMeta(status) {
  const normalized = String(status || '').trim().toLowerCase();
  if (normalized === 'success' || normalized === 'paid') {
    return {
      key: 'paid',
      label: 'Paid',
      bg: Colors.badgeSafeBg,
      border: Colors.badgeSafeBorder,
      text: Colors.badgeSafeText,
      icon: 'receipt-outline',
    };
  }
  if (normalized === 'cancelled' || normalized === 'canceled') {
    return {
      key: 'cancelled',
      label: 'Cancelled',
      bg: Colors.badgeNeutralBg,
      border: Colors.badgeNeutralBorder,
      text: Colors.badgeNeutralText,
      icon: 'close-circle-outline',
    };
  }
  return {
    key: 'other',
    label: status ? String(status) : 'Recorded',
    bg: Colors.badgeNeutralBg,
    border: Colors.badgeNeutralBorder,
    text: Colors.badgeNeutralText,
    icon: 'document-text-outline',
  };
}

function formatPaymentMethod(item) {
  const method = item?.method || 'Card';
  const last4 = String(item?.cardLast4 || '').trim();
  return last4 ? `${method} •••• ${last4}` : method;
}

function formatPaymentAmount(item) {
  const meta = getStatusMeta(item?.status);
  if (meta.key === 'cancelled') {
    return 'No charge';
  }
  const num = Number(item?.amount || 0);
  return `${PREMIUM_PLAN_CONFIG.currencySymbol}${Number.isFinite(num) ? num.toFixed(2) : '0.00'}`;
}

export default function PurchaseHistoryScreen({ navigation }) {
  const insets = useSafeAreaInsets();
  const topInset = Math.max(insets.top, Platform.OS === 'android' ? StatusBar.currentHeight || 0 : 0);
  const { user } = useAuth();
  const { isPremium } = useSubscription();

  const [payments, setPayments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [activeFilter, setActiveFilter] = useState('All');
  const [selectedReceipt, setSelectedReceipt] = useState(null);

  useEffect(() => {
    if (!user?.uid) {
      setPayments([]);
      setLoading(false);
      setError(null);
      return undefined;
    }

    setLoading(true);
    setError(null);

    const qPayments = query(
      collection(db, 'payments'),
      where('userId', '==', user.uid)
    );

    const unsub = onSnapshot(
      qPayments,
      (snapshot) => {
        const rows = snapshot.docs.map((d) => ({
          ...d.data(),
          id: d.id,
        }));
        rows.sort((a, b) => {
          const dA = parsePaymentDate(a.date);
          const dB = parsePaymentDate(b.date);
          const tA = dA ? dA.getTime() : -Infinity;
          const tB = dB ? dB.getTime() : -Infinity;
          return tB - tA;
        });
        setPayments(rows);
        setLoading(false);
        setError(null);
      },
      (err) => {
        console.warn('Purchase history load error:', err?.message);
        setError('Unable to load your purchase history right now.');
        setLoading(false);
      }
    );

    return () => unsub();
  }, [user?.uid, reloadKey]);

  const summary = useMemo(() => {
    let paidCount = 0;
    let totalSpent = 0;
    payments.forEach((p) => {
      if (getStatusMeta(p.status).key === 'paid') {
        paidCount += 1;
        const amt = Number(p.amount || 0);
        if (Number.isFinite(amt)) totalSpent += amt;
      }
    });
    return { paidCount, totalSpent };
  }, [payments]);

  const filteredPayments = useMemo(() => {
    if (activeFilter === 'All') return payments;
    if (activeFilter === 'Paid') {
      return payments.filter((p) => getStatusMeta(p.status).key === 'paid');
    }
    if (activeFilter === 'Cancelled') {
      return payments.filter((p) => getStatusMeta(p.status).key === 'cancelled');
    }
    return payments;
  }, [payments, activeFilter]);

  const renderPaymentCard = ({ item }) => {
    const statusMeta = getStatusMeta(item.status);
    const isCancelled = statusMeta.key === 'cancelled';
    const planLabel = `PawsCura ${item.planName || 'Premium'}`;
    const amountLabel = formatPaymentAmount(item);

    return (
      <TouchableOpacity
        style={styles.card}
        onPress={() => setSelectedReceipt(item)}
        activeOpacity={0.82}
      >
        <View style={styles.cardTopRow}>
          <View style={styles.cardLeftRow}>
            <View
              style={[
                styles.cardIconWrap,
                { backgroundColor: isCancelled ? Colors.badgeNeutralBg : Colors.primaryBg },
              ]}
            >
              <Ionicons
                name={statusMeta.icon}
                size={20}
                color={isCancelled ? Colors.textMuted : Colors.primary}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.cardPlanTitle} numberOfLines={1}>
                {planLabel}
              </Text>
              <Text style={styles.cardDateText}>{formatPaymentDate(item.date)}</Text>
            </View>
          </View>

          <View style={styles.cardRightCol}>
            <Text style={[styles.cardAmountText, isCancelled && styles.cardAmountMuted]}>
              {amountLabel}
            </Text>
            <View
              style={[
                styles.statusPill,
                { backgroundColor: statusMeta.bg, borderColor: statusMeta.border },
              ]}
            >
              <Text style={[styles.statusPillText, { color: statusMeta.text }]}>
                {statusMeta.label}
              </Text>
            </View>
          </View>
        </View>

        <View style={styles.cardDivider} />

        <View style={styles.cardFooterRow}>
          <View style={styles.cardMetaItem}>
            <Ionicons name="card-outline" size={13} color={Colors.textMuted} />
            <Text style={styles.cardMetaText} numberOfLines={1}>
              {formatPaymentMethod(item)}
            </Text>
          </View>

          {!!item.cardholderName && (
            <Text style={styles.cardholderText} numberOfLines={1}>
              {item.cardholderName}
            </Text>
          )}
        </View>
      </TouchableOpacity>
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
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <TouchableOpacity
            style={styles.backBtn}
            onPress={() => navigation.goBack()}
            activeOpacity={0.7}
          >
            <Ionicons name="arrow-back" size={22} color="#fff" />
          </TouchableOpacity>
          <View style={styles.headerIconWrap}>
            <Ionicons name="receipt" size={20} color={Colors.primary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.headerTitle}>Purchase History</Text>
            <Text style={styles.headerSubtitle} numberOfLines={1}>
              Your subscription receipts & billing activity
            </Text>
          </View>
        </View>
      </LinearGradient>

      {payments.length > 0 && (
        <View style={styles.summaryStrip}>
          <View style={styles.summaryMetric}>
            <Text style={styles.summaryLabel}>Paid Receipts</Text>
            <Text style={styles.summaryValue}>{summary.paidCount}</Text>
          </View>
          <View style={styles.summaryDivider} />
          <View style={styles.summaryMetric}>
            <Text style={styles.summaryLabel}>Total Billed</Text>
            <Text style={styles.summaryValue}>
              {PREMIUM_PLAN_CONFIG.currencySymbol}{summary.totalSpent.toFixed(2)}
            </Text>
          </View>
        </View>
      )}

      <View style={styles.filterRow}>
        {['All', 'Paid', 'Cancelled'].map((tab) => {
          const isActive = activeFilter === tab;
          return (
            <TouchableOpacity
              key={tab}
              style={[styles.filterChip, isActive && styles.filterChipActive]}
              onPress={() => setActiveFilter(tab)}
              activeOpacity={0.8}
            >
              <Text style={[styles.filterChipText, isActive && styles.filterChipTextActive]}>
                {tab}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {loading ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color={Colors.primary} />
          <Text style={styles.centerSub}>Loading receipts...</Text>
        </View>
      ) : error ? (
        <View style={styles.centerBox}>
          <Ionicons name="cloud-offline-outline" size={44} color={Colors.danger} />
          <Text style={styles.centerTitle}>Unable to Load History</Text>
          <Text style={styles.centerSub}>{error}</Text>
          <TouchableOpacity
            style={styles.retryBtn}
            onPress={() => setReloadKey((k) => k + 1)}
            activeOpacity={0.85}
          >
            <Ionicons name="refresh" size={16} color="#fff" />
            <Text style={styles.retryBtnText}>Retry</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          data={filteredPayments}
          keyExtractor={(item) => item.id}
          renderItem={renderPaymentCard}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: Math.max(insets.bottom + 24, 36) },
          ]}
          ListEmptyComponent={
            <View style={styles.emptyCard}>
              <View style={styles.emptyIconCircle}>
                <Ionicons name="receipt-outline" size={32} color={Colors.primary} />
              </View>
              <Text style={styles.centerTitle}>
                {payments.length === 0 ? 'No Purchases Yet' : `No ${activeFilter} Records`}
              </Text>
              <Text style={styles.centerSub}>
                {payments.length === 0
                  ? 'Your subscription upgrades and billing activity will appear here.'
                  : `You have no ${activeFilter.toLowerCase()} transactions in your history.`}
              </Text>
              {payments.length === 0 && !isPremium && (
                <TouchableOpacity
                  style={styles.upgradeBtn}
                  onPress={() => navigation.navigate('Paywall')}
                  activeOpacity={0.85}
                >
                  <Ionicons name="diamond-outline" size={16} color="#fff" />
                  <Text style={styles.upgradeBtnText}>View Premium Plans</Text>
                </TouchableOpacity>
              )}
            </View>
          }
        />
      )}

      <Modal
        visible={Boolean(selectedReceipt)}
        transparent
        animationType="slide"
        onRequestClose={() => setSelectedReceipt(null)}
      >
        <View style={styles.modalOverlay}>
          <View
            style={[
              styles.modalCard,
              { paddingBottom: Math.max(insets.bottom + 14, 22) },
            ]}
          >
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Receipt Details</Text>
              <TouchableOpacity
                onPress={() => setSelectedReceipt(null)}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              >
                <Ionicons name="close" size={24} color={Colors.textPrimary} />
              </TouchableOpacity>
            </View>

            {selectedReceipt && (() => {
              const meta = getStatusMeta(selectedReceipt.status);
              return (
                <ScrollView showsVerticalScrollIndicator={false}>
                  <View style={styles.receiptBanner}>
                    <Text style={styles.receiptBannerAmount}>
                      {formatPaymentAmount(selectedReceipt)}
                    </Text>
                    <View
                      style={[
                        styles.statusPill,
                        { backgroundColor: meta.bg, borderColor: meta.border, marginTop: 6 },
                      ]}
                    >
                      <Text style={[styles.statusPillText, { color: meta.text }]}>
                        {meta.label}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.detailRow}>
                    <Text style={styles.detailLabel}>Plan</Text>
                    <Text style={styles.detailValue}>
                      PawsCura {selectedReceipt.planName || 'Premium'}
                    </Text>
                  </View>
                  <View style={styles.detailRow}>
                    <Text style={styles.detailLabel}>Date</Text>
                    <Text style={styles.detailValue}>
                      {formatPaymentDate(selectedReceipt.date)}
                    </Text>
                  </View>
                  <View style={styles.detailRow}>
                    <Text style={styles.detailLabel}>Payment Method</Text>
                    <Text style={styles.detailValue}>
                      {formatPaymentMethod(selectedReceipt)}
                    </Text>
                  </View>
                  {!!selectedReceipt.cardholderName && (
                    <View style={styles.detailRow}>
                      <Text style={styles.detailLabel}>Cardholder</Text>
                      <Text style={styles.detailValue}>{selectedReceipt.cardholderName}</Text>
                    </View>
                  )}
                  {!!selectedReceipt.userEmail && (
                    <View style={styles.detailRow}>
                      <Text style={styles.detailLabel}>Account Email</Text>
                      <Text style={styles.detailValue} numberOfLines={1}>
                        {selectedReceipt.userEmail}
                      </Text>
                    </View>
                  )}
                  {!!selectedReceipt.subscriptionId && (
                    <View style={styles.detailRow}>
                      <Text style={styles.detailLabel}>Subscription ID</Text>
                      <Text style={styles.detailMono} numberOfLines={1}>
                        {selectedReceipt.subscriptionId}
                      </Text>
                    </View>
                  )}
                  <View style={[styles.detailRow, { borderBottomWidth: 0 }]}>
                    <Text style={styles.detailLabel}>Transaction ID</Text>
                    <Text style={styles.detailMono} numberOfLines={1}>
                      {selectedReceipt.id}
                    </Text>
                  </View>
                </ScrollView>
              );
            })()}

            <TouchableOpacity
              style={styles.modalDoneBtn}
              onPress={() => setSelectedReceipt(null)}
              activeOpacity={0.85}
            >
              <Text style={styles.modalDoneBtnText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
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
    alignItems: 'center',
    justifyContent: 'center',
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
  headerSubtitle: {
    fontSize: 12,
    color: 'rgba(255, 255, 255, 0.85)',
    marginTop: 2,
  },
  summaryStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.card,
    marginHorizontal: Spacing.md,
    marginTop: Spacing.md,
    paddingVertical: 14,
    paddingHorizontal: Spacing.md,
    borderRadius: BorderRadius.lg,
    borderWidth: 1,
    borderColor: Colors.border,
    ...Shadows.sm,
  },
  summaryMetric: {
    flex: 1,
    alignItems: 'center',
  },
  summaryDivider: {
    width: 1,
    height: 28,
    backgroundColor: Colors.border,
  },
  summaryLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: Colors.textMuted,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  summaryValue: {
    fontSize: 18,
    fontWeight: '800',
    color: Colors.textPrimary,
    marginTop: 2,
  },
  filterRow: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: Spacing.md,
    paddingTop: Spacing.md,
    paddingBottom: Spacing.sm,
  },
  filterChip: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: BorderRadius.full,
    backgroundColor: Colors.card,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  filterChipActive: {
    backgroundColor: Colors.primary,
    borderColor: Colors.primary,
  },
  filterChipText: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.textSecondary,
  },
  filterChipTextActive: {
    color: Colors.textInverse,
  },
  listContent: {
    paddingHorizontal: Spacing.md,
    paddingTop: Spacing.xs,
  },
  card: {
    backgroundColor: Colors.card,
    borderRadius: BorderRadius.lg,
    padding: Spacing.md,
    marginBottom: Spacing.sm,
    borderWidth: 1,
    borderColor: Colors.border,
    ...Shadows.sm,
  },
  cardTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  cardLeftRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
  },
  cardIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardPlanTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  cardDateText: {
    fontSize: 12,
    color: Colors.textMuted,
    marginTop: 2,
  },
  cardRightCol: {
    alignItems: 'flex-end',
    gap: 4,
  },
  cardAmountText: {
    fontSize: 15,
    fontWeight: '800',
    color: Colors.textPrimary,
  },
  cardAmountMuted: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.textMuted,
  },
  statusPill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: BorderRadius.full,
    borderWidth: 1,
  },
  statusPillText: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  cardDivider: {
    height: 1,
    backgroundColor: Colors.divider,
    marginVertical: 10,
  },
  cardFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  cardMetaItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  cardMetaText: {
    fontSize: 12,
    color: Colors.textSecondary,
    fontWeight: '600',
  },
  cardholderText: {
    fontSize: 12,
    color: Colors.textMuted,
    maxWidth: '45%',
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing.xl,
  },
  emptyCard: {
    backgroundColor: Colors.card,
    borderRadius: BorderRadius.xl,
    padding: Spacing.xl,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: Colors.border,
    marginTop: Spacing.md,
    ...Shadows.sm,
  },
  emptyIconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: Colors.primaryBg,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Spacing.md,
  },
  centerTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: Colors.textPrimary,
    marginTop: Spacing.xs,
    textAlign: 'center',
  },
  centerSub: {
    fontSize: 13,
    color: Colors.textMuted,
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 19,
  },
  retryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: Spacing.md,
    backgroundColor: Colors.primary,
    paddingHorizontal: Spacing.lg,
    paddingVertical: 10,
    borderRadius: BorderRadius.full,
  },
  retryBtnText: {
    color: Colors.textInverse,
    fontSize: 14,
    fontWeight: '700',
  },
  upgradeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: Spacing.md,
    backgroundColor: Colors.primary,
    paddingHorizontal: Spacing.lg,
    paddingVertical: 11,
    borderRadius: BorderRadius.full,
  },
  upgradeBtnText: {
    color: Colors.textInverse,
    fontSize: 13,
    fontWeight: '700',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(48, 43, 41, 0.55)',
    justifyContent: 'flex-end',
  },
  modalCard: {
    backgroundColor: Colors.card,
    borderTopLeftRadius: BorderRadius.xl,
    borderTopRightRadius: BorderRadius.xl,
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.lg,
    maxHeight: '82%',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: Spacing.md,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: Colors.textPrimary,
  },
  receiptBanner: {
    backgroundColor: Colors.background,
    borderRadius: BorderRadius.lg,
    borderWidth: 1,
    borderColor: Colors.border,
    paddingVertical: Spacing.md,
    alignItems: 'center',
    marginBottom: Spacing.md,
  },
  receiptBannerAmount: {
    fontSize: 26,
    fontWeight: '900',
    color: Colors.textPrimary,
  },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: Colors.divider,
    gap: 12,
  },
  detailLabel: {
    fontSize: 13,
    color: Colors.textMuted,
    fontWeight: '600',
  },
  detailValue: {
    fontSize: 13,
    color: Colors.textPrimary,
    fontWeight: '700',
    flexShrink: 1,
    textAlign: 'right',
  },
  detailMono: {
    fontSize: 11,
    color: Colors.textSecondary,
    fontWeight: '600',
    flexShrink: 1,
    textAlign: 'right',
  },
  modalDoneBtn: {
    backgroundColor: Colors.primary,
    borderRadius: BorderRadius.md,
    paddingVertical: 13,
    alignItems: 'center',
    marginTop: Spacing.md,
  },
  modalDoneBtnText: {
    color: Colors.textInverse,
    fontSize: 15,
    fontWeight: '700',
  },
});
