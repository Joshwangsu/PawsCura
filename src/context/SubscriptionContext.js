import React, { createContext, useState, useEffect, useContext, useRef } from 'react';
import {
  doc,
  onSnapshot,
  setDoc,
  updateDoc,
  collection,
  query,
  where,
  getDocs,
  addDoc,
  serverTimestamp,
  increment,
} from 'firebase/firestore';
import { signOut } from 'firebase/auth';
import { db, auth } from '../services/firebaseConfig';
import { useAuth } from './AuthContext';
import { showAlert } from '../components/CustomAlert';
import { getLocalIsoDate } from '../services/ads';

export const PREMIUM_PLAN_CONFIG = {
  name: 'Premium',
  currency: 'PHP',
  currencySymbol: '₱',
  price: 499,
  priceDisplay: '₱499',
  freePriceDisplay: '₱0',
  freePriceMonthlyDisplay: '₱0.00',
  durationDays: 30,
  intervalLabel: '/mo',
};

const SubscriptionContext = createContext();

export const useSubscription = () => useContext(SubscriptionContext);

function toJsDate(value) {
  if (!value) return null;
  if (typeof value?.toDate === 'function') return value.toDate();
  if (value instanceof Date) return value;
  if (typeof value?.seconds === 'number') return new Date(value.seconds * 1000);
  const parsed = new Date(value);
  return isNaN(parsed.getTime()) ? null : parsed;
}

export const SubscriptionProvider = ({ children }) => {
  const { user } = useAuth();
  const [isPremium, setIsPremium] = useState(false);
  const [subscriptionStatus, setSubscriptionStatus] = useState('free');
  const [subscriptionEndDate, setSubscriptionEndDate] = useState(null);
  const [subscriptionStartDate, setSubscriptionStartDate] = useState(null);
  const [autoRenew, setAutoRenew] = useState(false);
  const [scanUsage, setScanUsage] = useState({ count: 0, date: '' });
  const [loading, setLoading] = useState(true);
  const subFallbackFetchedRef = useRef(false);

  useEffect(() => {
    subFallbackFetchedRef.current = false;
    if (!user) {
      setIsPremium(false);
      setSubscriptionStatus('free');
      setSubscriptionEndDate(null);
      setSubscriptionStartDate(null);
      setAutoRenew(false);
      setScanUsage({ count: 0, date: '' });
      setLoading(false);
      return;
    }

    const userDocRef = doc(db, 'users', user.uid);

    const unsubscribe = onSnapshot(
      userDocRef,
      (docSnapshot) => {
        if (docSnapshot.exists()) {
          const data = docSnapshot.data();

          if (data.isSuspended) {
            setLoading(false);
            signOut(auth).catch((err) => console.log(err));
            showAlert({
              title: 'Account Suspended',
              message: 'Your account has been suspended by an administrator.',
              type: 'error',
            });
            return;
          }

          if (data.role && data.role !== 'user') {
            setLoading(false);
            signOut(auth).catch((err) => console.log(err));
            showAlert({
              title: 'Access Restricted',
              message: 'This account role cannot sign into the PawsCura mobile app.',
              type: 'error',
            });
            return;
          }

          const endDate = toJsDate(data.subscriptionEndDate);
          const startDate = toJsDate(data.subscriptionStartDate);
          const nowMs = Date.now();
          const isExpired = Boolean(endDate && endDate.getTime() <= nowMs);
          const persistedStatus = data.subscriptionStatus;

          setSubscriptionStartDate(startDate);

          if (isExpired && (data.isPremium || persistedStatus === 'active' || persistedStatus === 'cancelled')) {
            setIsPremium(false);
            setSubscriptionStatus('expired');
            setSubscriptionEndDate(endDate);
            setAutoRenew(false);
            setDoc(
              userDocRef,
              {
                isPremium: false,
                subscriptionStatus: 'expired',
                autoRenew: false,
              },
              { merge: true }
            ).catch((err) => console.warn('Subscription expiration sync warning:', err?.message));
          } else if (persistedStatus === 'cancelled') {
            const hasRemainingPeriod = Boolean(endDate && endDate.getTime() > nowMs);
            setIsPremium(hasRemainingPeriod);
            setSubscriptionStatus(hasRemainingPeriod ? 'cancelled' : 'expired');
            setSubscriptionEndDate(endDate);
            setAutoRenew(false);
          } else if (persistedStatus === 'expired') {
            setIsPremium(false);
            setSubscriptionStatus('expired');
            setSubscriptionEndDate(endDate);
            setAutoRenew(false);
          } else {
            const activeFlag = !!data.isPremium;
            setIsPremium(activeFlag);
            setSubscriptionStatus(persistedStatus || (activeFlag ? 'active' : 'free'));
            setSubscriptionEndDate(endDate);
            setAutoRenew(activeFlag ? data.autoRenew !== false : false);
          }

          // Fallback lookup for legacy premium users missing subscriptionEndDate on users/{uid}
          if (data.isPremium && !endDate && !subFallbackFetchedRef.current) {
            subFallbackFetchedRef.current = true;
            getDocs(query(collection(db, 'subscriptions'), where('userId', '==', user.uid)))
              .then((subSnap) => {
                let latestEnd = null;
                let latestStart = null;
                let latestDocStatus = null;
                subSnap.docs.forEach((d) => {
                  const s = d.data();
                  if (s.status === 'active' || s.status === 'cancelled') {
                    const eDate = toJsDate(s.endDate);
                    if (eDate && (!latestEnd || eDate.getTime() > latestEnd.getTime())) {
                      latestEnd = eDate;
                      latestStart = toJsDate(s.startDate);
                      latestDocStatus = s.status;
                    }
                  }
                });
                if (latestEnd) {
                  setSubscriptionEndDate(latestEnd);
                  if (latestStart) setSubscriptionStartDate(latestStart);
                  setDoc(
                    userDocRef,
                    {
                      subscriptionEndDate: latestEnd,
                      ...(latestStart ? { subscriptionStartDate: latestStart } : {}),
                      ...(latestDocStatus ? { subscriptionStatus: latestDocStatus } : {}),
                    },
                    { merge: true }
                  ).catch((err) => console.warn('Subscription fallback sync warning:', err?.message));
                }
              })
              .catch((err) => console.warn('Subscription fallback lookup warning:', err?.message));
          }

          const fallbackFullName = data.username || user.displayName || (user.email ? user.email.split('@')[0] : 'User');
          const nameParts = fallbackFullName.trim().split(/\s+/);
          const derivedFirst = data.firstName || nameParts[0] || 'User';
          const derivedLast = data.lastName !== undefined ? data.lastName : nameParts.slice(1).join(' ');
          if (!data.username || !data.email || !data.firstName || !data.role) {
            updateDoc(userDocRef, {
              userId: user.uid,
              firstName: derivedFirst,
              lastName: derivedLast,
              username: fallbackFullName,
              email: data.email || user.email || '',
              role: data.role || 'user',
            }).catch((err) => console.log(`Error updating user details: ${err}`));
          }

          const todayStr = getLocalIsoDate();
          if (data.scanUsageDate !== todayStr) {
            setDoc(
              userDocRef,
              {
                scanUsageCount: 0,
                scanUsageDate: todayStr,
              },
              { merge: true }
            ).catch((err) => console.warn('Reset scan count warning:', err?.message));
            setScanUsage({ count: 0, date: todayStr });
          } else {
            setScanUsage({
              count: data.scanUsageCount || 0,
              date: data.scanUsageDate,
            });
          }
        } else {
          const todayStr = getLocalIsoDate();
          const fallbackFullName = user.displayName || (user.email ? user.email.split('@')[0] : 'User');
          const nameParts = fallbackFullName.trim().split(/\s+/);
          setDoc(userDocRef, {
            userId: user.uid,
            firstName: nameParts[0] || 'User',
            lastName: nameParts.slice(1).join(' '),
            username: fallbackFullName,
            email: user.email || '',
            role: 'user',
            isPremium: false,
            subscriptionStatus: 'free',
            autoRenew: false,
            scanUsageCount: 0,
            scanUsageDate: todayStr,
          }).catch((err) => console.warn('Init user profile warning:', err?.message));
        }
        setLoading(false);
      },
      (err) => {
        console.warn('User subscription snapshot error:', err?.message);
        setLoading(false);
      }
    );

    return () => unsubscribe();
  }, [user]);

  const incrementScanCount = async () => {
    if (!user || isPremium) return;
    try {
      const userDocRef = doc(db, 'users', user.uid);
      const todayStr = getLocalIsoDate();
      await setDoc(
        userDocRef,
        {
          scanUsageCount: scanUsage.date === todayStr ? increment(1) : 1,
          scanUsageDate: todayStr,
        },
        { merge: true }
      );
    } catch (err) {
      console.warn('Failed to increment scan count (likely offline):', err?.message);
    }
  };

  const activatePremiumSubscription = async ({ cardholderName = '', cardBrand = 'Card', cardLast4 = '' } = {}) => {
    if (!user?.uid) {
      throw new Error('You must be signed in to activate a subscription.');
    }

    const endDate = new Date();
    endDate.setDate(endDate.getDate() + PREMIUM_PLAN_CONFIG.durationDays);

    const subDocRef = await addDoc(collection(db, 'subscriptions'), {
      userId: user.uid,
      planType: 'premium',
      status: 'active',
      autoRenew: true,
      startDate: serverTimestamp(),
      endDate,
    });

    await addDoc(collection(db, 'payments'), {
      userId: user.uid,
      subscriptionId: subDocRef.id,
      amount: PREMIUM_PLAN_CONFIG.price,
      currency: PREMIUM_PLAN_CONFIG.currency,
      status: 'Success',
      method: cardBrand || 'Card',
      cardLast4: cardLast4 || '',
      planName: PREMIUM_PLAN_CONFIG.name,
      userEmail: user.email || '',
      cardholderName: cardholderName || '',
      date: serverTimestamp(),
    });

    const userDocRef = doc(db, 'users', user.uid);
    const nowStart = new Date();
    await setDoc(
      userDocRef,
      {
        isPremium: true,
        subscriptionStatus: 'active',
        autoRenew: true,
        subscriptionStartDate: serverTimestamp(),
        subscriptionEndDate: endDate,
      },
      { merge: true }
    );

    setIsPremium(true);
    setSubscriptionStatus('active');
    setAutoRenew(true);
    setSubscriptionStartDate(nowStart);
    setSubscriptionEndDate(endDate);

    return {
      subscriptionId: subDocRef.id,
      endDate,
    };
  };

  const cancelSubscription = async () => {
    if (!user?.uid) {
      throw new Error('You must be signed in to cancel your subscription.');
    }

    const qSub = query(
      collection(db, 'subscriptions'),
      where('userId', '==', user.uid)
    );
    const subSnapshot = await getDocs(qSub);

    let activeSubId = 'local_subscription';
    let preservedEnd = subscriptionEndDate || null;
    let cancelledCount = 0;

    for (const subDoc of subSnapshot.docs) {
      const subData = subDoc.data();
      if (subData.status === 'active') {
        activeSubId = subDoc.id;
        const docEnd = toJsDate(subData.endDate);
        if (docEnd && (!preservedEnd || docEnd.getTime() > preservedEnd.getTime())) {
          preservedEnd = docEnd;
        }
        await updateDoc(subDoc.ref, {
          status: 'cancelled',
          autoRenew: false,
          cancelledAt: serverTimestamp(),
        });
        cancelledCount += 1;
      }
    }

    const hasRemainingPeriod = Boolean(preservedEnd && preservedEnd.getTime() > Date.now());
    const nextStatus = hasRemainingPeriod ? 'cancelled' : 'expired';

    await addDoc(collection(db, 'payments'), {
      userId: user.uid,
      subscriptionId: activeSubId,
      amount: 0,
      currency: PREMIUM_PLAN_CONFIG.currency,
      status: 'Cancelled',
      method: 'Card',
      planName: PREMIUM_PLAN_CONFIG.name,
      userEmail: user.email || '',
      date: serverTimestamp(),
    });

    const userDocRef = doc(db, 'users', user.uid);
    await setDoc(
      userDocRef,
      {
        isPremium: hasRemainingPeriod,
        subscriptionStatus: nextStatus,
        autoRenew: false,
        ...(preservedEnd ? { subscriptionEndDate: preservedEnd } : {}),
      },
      { merge: true }
    );

    setIsPremium(hasRemainingPeriod);
    setSubscriptionStatus(nextStatus);
    setAutoRenew(false);
    setSubscriptionEndDate(preservedEnd);

    return {
      cancelledCount,
      subscriptionId: activeSubId,
      retainsAccessUntil: hasRemainingPeriod ? preservedEnd : null,
    };
  };

  const resumeSubscription = async () => {
    if (!user?.uid) {
      throw new Error('You must be signed in to resume your subscription.');
    }
    if (!subscriptionEndDate || subscriptionEndDate.getTime() <= Date.now()) {
      throw new Error('Your previous billing period has already ended. Please subscribe again.');
    }

    const qSub = query(
      collection(db, 'subscriptions'),
      where('userId', '==', user.uid)
    );
    const subSnapshot = await getDocs(qSub);

    let targetDocRef = null;
    let latestCancelledEnd = null;
    for (const subDoc of subSnapshot.docs) {
      const subData = subDoc.data();
      if (subData.status === 'cancelled') {
        const docEnd = toJsDate(subData.endDate);
        if (!targetDocRef || (docEnd && (!latestCancelledEnd || docEnd.getTime() > latestCancelledEnd.getTime()))) {
          targetDocRef = subDoc.ref;
          latestCancelledEnd = docEnd;
        }
      }
    }

    if (targetDocRef) {
      await updateDoc(targetDocRef, {
        status: 'active',
        autoRenew: true,
        resumedAt: serverTimestamp(),
      });
    }

    const userDocRef = doc(db, 'users', user.uid);
    await setDoc(
      userDocRef,
      {
        isPremium: true,
        subscriptionStatus: 'active',
        autoRenew: true,
      },
      { merge: true }
    );

    setIsPremium(true);
    setSubscriptionStatus('active');
    setAutoRenew(true);

    return {
      endDate: latestCancelledEnd || subscriptionEndDate,
    };
  };

  const toggleAutoRenew = async (enabled) => {
    if (!user?.uid) {
      throw new Error('You must be signed in to update auto-renewal.');
    }
    const nextEnabled = Boolean(enabled);
    if (nextEnabled && subscriptionEndDate && subscriptionEndDate.getTime() <= Date.now()) {
      throw new Error('Your previous billing period has already ended. Please subscribe again.');
    }

    const qSub = query(
      collection(db, 'subscriptions'),
      where('userId', '==', user.uid)
    );
    const subSnapshot = await getDocs(qSub);

    let targetDocRef = null;
    let latestEnd = null;
    for (const subDoc of subSnapshot.docs) {
      const subData = subDoc.data();
      if (subData.status === 'active' || subData.status === 'cancelled') {
        const docEnd = toJsDate(subData.endDate);
        if (!targetDocRef || (docEnd && (!latestEnd || docEnd.getTime() > latestEnd.getTime()))) {
          targetDocRef = subDoc.ref;
          latestEnd = docEnd;
        }
      }
    }

    if (targetDocRef) {
      await updateDoc(targetDocRef, {
        autoRenew: nextEnabled,
        ...(nextEnabled ? { status: 'active' } : {}),
        updatedAt: serverTimestamp(),
      });
    }

    const userDocRef = doc(db, 'users', user.uid);
    await setDoc(
      userDocRef,
      {
        autoRenew: nextEnabled,
        ...(nextEnabled ? { subscriptionStatus: 'active', isPremium: true } : {}),
      },
      { merge: true }
    );

    setAutoRenew(nextEnabled);
    if (nextEnabled) {
      setSubscriptionStatus('active');
      setIsPremium(true);
    }

    return { autoRenew: nextEnabled };
  };

  return (
    <SubscriptionContext.Provider
      value={{
        isPremium,
        subscriptionStatus,
        subscriptionEndDate,
        subscriptionStartDate,
        autoRenew,
        scanUsage,
        incrementScanCount,
        activatePremiumSubscription,
        cancelSubscription,
        resumeSubscription,
        toggleAutoRenew,
        loading,
      }}
    >
      {children}
    </SubscriptionContext.Provider>
  );
};
