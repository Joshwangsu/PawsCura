import React, { createContext, useState, useEffect, useContext, useRef } from 'react';
import { collection, query, where, onSnapshot, addDoc, deleteDoc, doc, updateDoc, getDocs, serverTimestamp, writeBatch } from 'firebase/firestore';
import { db } from '../services/firebaseConfig';
import { useAuth } from './AuthContext';
import { showAlert } from '../components/CustomAlert';
import { extractPetBiometricProfile } from '../services/gemini';
import { IDENTITY_CONFIG, getRemotePhotoUrl, resolvePhotoImageData, uploadBase64ToCloudinary } from '../services/petIdentity';

const HealthContext = createContext();

export const useHealth = () => useContext(HealthContext);

export const HealthProvider = ({ children }) => {
  const [pets, setPets] = useState([]);
  const [petPhotos, setPetPhotos] = useState([]);
  const [healthLogs, setHealthLogs] = useState([]);
  const [detectedAnomalies, setDetectedAnomalies] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const { user } = useAuth();
  const profileJobsRef = useRef(new Set());
  const backfillAttemptedRef = useRef(new Set());

  useEffect(() => {
    if (!user) {
      setPets([]);
      setPetPhotos([]);
      setHealthLogs([]);
      setDetectedAnomalies([]);
      setLoading(false);
      setError(null);
      return;
    }

    setLoading(true);
    setError(null);
    let petsSettled = false;
    let logsSettled = false;
    const markSettled = () => {
      if (petsSettled && logsSettled) {
        setLoading(false);
      }
    };

    const qPets = query(collection(db, 'pets'), where('userId', '==', user.uid));
    const unsubPets = onSnapshot(qPets, (snapshot) => {
      const petsData = snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id }));
      // Sort client-side to avoid needing a Firestore composite index immediately
      petsData.sort((a, b) => {
        const timeA = a.createdAt?.toMillis ? a.createdAt.toMillis() : 0;
        const timeB = b.createdAt?.toMillis ? b.createdAt.toMillis() : 0;
        return timeB - timeA;
      });
      setPets(petsData);
      setError(null);
      petsSettled = true;
      markSettled();
    }, (err) => {
      console.warn('Pets snapshot error:', err?.message);
      setError('Unable to load your pets right now. Please check your connection.');
      petsSettled = true;
      markSettled();
    });

    const qPhotos = query(collection(db, 'petPhotos'), where('userId', '==', user.uid));
    const unsubPhotos = onSnapshot(qPhotos, (snapshot) => {
      setPetPhotos(snapshot.docs.map((d) => ({ ...d.data(), id: d.id, petPhotosId: d.id })));
    }, (err) => {
      console.warn('PetPhotos snapshot error:', err?.message);
    });

    const qLogs = query(collection(db, 'healthRecords'), where('userId', '==', user.uid));
    const unsubLogs = onSnapshot(qLogs, (snapshot) => {
      const logsData = snapshot.docs.map(doc => {
        const data = doc.data();
        let formattedDate = data.date;
        if (data.date && data.date.toDate) {
          formattedDate = data.date.toDate().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
        }
        return {
          ...data,
          id: doc.id,
          assessmentRecordId: doc.id,
          status: data.status || data.severity || 'Moderate',
          severity: data.severity || data.status || 'Moderate',
          date: formattedDate,
          _timestamp: data.date,
        };
      });
      logsData.sort((a, b) => {
        const timeA = a._timestamp?.toMillis ? a._timestamp.toMillis() : 0;
        const timeB = b._timestamp?.toMillis ? b._timestamp.toMillis() : 0;
        return timeB - timeA;
      });
      setHealthLogs(logsData);
      logsSettled = true;
      markSettled();
    }, (err) => {
      console.warn('HealthLogs snapshot error:', err?.message);
      setError((prev) => prev || 'Unable to load health records right now. Please check your connection.');
      logsSettled = true;
      markSettled();
    });

    const qAnomalies = query(collection(db, 'detectedAnomalies'), where('userId', '==', user.uid));
    const unsubAnomalies = onSnapshot(qAnomalies, (snapshot) => {
      setDetectedAnomalies(snapshot.docs.map((d) => ({ ...d.data(), id: d.id, detectedAnomalyId: d.id })));
    }, (err) => {
      console.warn('DetectedAnomalies snapshot error:', err?.message);
    });

    return () => {
      unsubPets();
      unsubPhotos();
      unsubLogs();
      unsubAnomalies();
    };
  }, [user]);

  const sanitizeForFirestore = (obj) => {
    const clean = {};
    Object.keys(obj || {}).forEach((key) => {
      if (obj[key] !== undefined) {
        clean[key] = obj[key];
      }
    });
    return clean;
  };

  const deletePetPhotosForPet = async (petId) => {
    if (!user || !petId) return;
    const q = query(collection(db, 'petPhotos'), where('userId', '==', user.uid));
    const snap = await getDocs(q);
    await Promise.all(
      snap.docs
        .filter((d) => d.data().petId === petId)
        .map((d) => deleteDoc(d.ref))
    );
  };

  const syncPetPhotosCollection = async (petId, photos = []) => {
    if (!user || !petId) return;
    try {
      await deletePetPhotosForPet(petId);
      if (!Array.isArray(photos) || photos.length === 0) return;
      await Promise.all(
        photos.map((p) =>
          addDoc(collection(db, 'petPhotos'), {
            petId,
            userId: user.uid,
            imageUrl: p.imageUrl || p.uri || '',
            angle: p.angle || 'front',
            createdAt: serverTimestamp(),
          })
        )
      );
    } catch (err) {
      console.warn('Failed syncing petPhotos collection:', err?.message);
    }
  };

  const syncDetectedAnomaliesCollection = async (assessmentRecordId, petId, anomalies = []) => {
    if (!user || !assessmentRecordId || !Array.isArray(anomalies) || anomalies.length === 0) return;
    try {
      await Promise.all(
        anomalies.map((item) =>
          addDoc(collection(db, 'detectedAnomalies'), {
            assessmentRecordId,
            userId: user.uid,
            petId: petId || null,
            name: typeof item === 'string' ? item : (item.name || item.condition || 'Unspecified Anomaly'),
            confidence: typeof item === 'object' ? (item.confidence ?? null) : null,
            createdAt: serverTimestamp(),
          })
        )
      );
    } catch (err) {
      console.warn('Failed writing detectedAnomalies collection:', err?.message);
    }
  };

  const addHealthLog = async (newLog) => {
    if (!user) return;
    try {
      const docRef = await addDoc(collection(db, 'healthRecords'), {
        ...sanitizeForFirestore(newLog),
        userId: user.uid,
        date: serverTimestamp()
      });
      await syncDetectedAnomaliesCollection(docRef.id, newLog.petId, newLog.detectedAnomalies);
      return docRef;
    } catch (error) {
      console.error("Error adding health record: ", error);
      throw error;
    }
  };

  const updateHealthLog = async (logId, updatedFields) => {
    if (!user || !logId) return;
    try {
      await updateDoc(doc(db, 'healthRecords', logId), updatedFields);
    } catch (error) {
      console.error("Error updating health record: ", error);
    }
  };

  const parseNumericField = (val) => {
    if (val === undefined || val === null || val === '' || val === 'Unknown') {
      return '';
    }
    const num = parseFloat(val);
    return Number.isFinite(num) && num >= 0 ? num : '';
  };

  // Sanitize reference photos so Firestore document size remains safely under the 1MB limit.
  // Photos with a Cloudinary URL drop their base64 entirely; otherwise only a small primary photo keeps base64.
  const sanitizeReferencePhotos = (photos) => {
    if (!Array.isArray(photos)) return [];
    return photos.map((p, idx) => {
      const remoteUrl = getRemotePhotoUrl(p);
      const isPrimary = p.angle === 'front' || idx === 0;
      const keepBase64 = !remoteUrl && isPrimary && p.base64 && typeof p.base64 === 'string' && p.base64.length <= 450000;
      return {
        angle: p.angle || 'front',
        uri: p.uri || '',
        mimeType: p.mimeType || 'image/jpeg',
        ...(remoteUrl ? { imageUrl: remoteUrl } : {}),
        ...(keepBase64 ? { base64: p.base64 } : {})
      };
    });
  };

  // Uploads any reference photo that only exists locally (base64 or device URI) so every angle is available for identification.
  const uploadReferencePhotos = async (photos) => {
    if (!Array.isArray(photos)) return [];
    return Promise.all(
      photos.map(async (p) => {
        if (!p || getRemotePhotoUrl(p)) return p;
        let b64 = p.base64;
        let mime = p.mimeType || 'image/jpeg';
        if (!b64 && p.uri) {
          const resolved = await resolvePhotoImageData(p);
          if (resolved?.data) {
            b64 = resolved.data;
            mime = resolved.mimeType || mime;
          }
        }
        if (!b64) return p;
        const url = await uploadBase64ToCloudinary(b64, mime);
        return url ? { ...p, imageUrl: url } : p;
      })
    );
  };

  // Builds and stores the pet's visual biometric fingerprint in the background.
  const refreshBiometricProfile = async (petId, photos, petMeta = {}) => {
    if (!user || !petId || !Array.isArray(photos) || photos.length === 0) return;
    if (profileJobsRef.current.has(petId)) return;
    profileJobsRef.current.add(petId);
    try {
      const profile = await extractPetBiometricProfile(photos, petMeta);
      if (profile) {
        await updateDoc(doc(db, 'pets', petId), {
          biometricProfile: sanitizeForFirestore(profile),
          biometricProfileUpdatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      console.warn('Biometric profile refresh skipped:', err?.message);
    } finally {
      profileJobsRef.current.delete(petId);
    }
  };

  // Backfill: migrate existing pets whose reference photos lack Cloudinary URLs or biometric profiles.
  const migratePetIdentityData = async (pet) => {
    if (!user || !pet?.id || !Array.isArray(pet.referencePhotos) || pet.referencePhotos.length === 0) return;
    const needsPhotoUpload = pet.referencePhotos.some((p) => !getRemotePhotoUrl(p) && (p.base64 || p.uri));
    let photosForProfile = pet.referencePhotos;

    if (needsPhotoUpload) {
      try {
        const uploaded = await uploadReferencePhotos(pet.referencePhotos);
        const sanitized = sanitizeReferencePhotos(uploaded);
        const uploadedAny = sanitized.some((p) => Boolean(getRemotePhotoUrl(p)));
        if (uploadedAny) {
          const primaryRef = sanitized.find((p) => p.angle === 'front') || sanitized[0];
          const primaryRemoteUrl = getRemotePhotoUrl(primaryRef);
          await updateDoc(doc(db, 'pets', pet.id), {
            referencePhotos: sanitized,
            ...(primaryRemoteUrl ? { primaryPhotoUrl: primaryRemoteUrl } : {}),
          });
          await syncPetPhotosCollection(pet.id, sanitized);
          photosForProfile = uploaded;
        }
      } catch (err) {
        console.warn('Reference photo backfill skipped:', err?.message);
      }
    }

    const currentVersion = pet.biometricProfile?.version || 1;
    const currentCount = pet.biometricProfile?.sourcePhotoCount || 0;
    const needsBiometricRefresh =
      !pet.biometricProfile ||
      currentVersion < IDENTITY_CONFIG.BIOMETRIC_PROFILE_VERSION ||
      currentCount < pet.referencePhotos.length;

    if (needsBiometricRefresh || needsPhotoUpload) {
      await refreshBiometricProfile(pet.id, photosForProfile, pet);
    }
  };

  useEffect(() => {
    if (!user || pets.length === 0) return;
    pets
      .filter((p) => {
        if (backfillAttemptedRef.current.has(p.id)) return false;
        if (!Array.isArray(p.referencePhotos) || p.referencePhotos.length === 0) return false;
        const missingRemote = p.referencePhotos.some((ph) => !getRemotePhotoUrl(ph));
        const currentVersion = p.biometricProfile?.version || 1;
        const currentCount = p.biometricProfile?.sourcePhotoCount || 0;
        const staleBiometrics =
          !p.biometricProfile ||
          currentVersion < IDENTITY_CONFIG.BIOMETRIC_PROFILE_VERSION ||
          currentCount < p.referencePhotos.length;
        return staleBiometrics || missingRemote;
      })
      .slice(0, 3)
      .forEach((p) => {
        backfillAttemptedRef.current.add(p.id);
        migratePetIdentityData(p);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, pets]);

  const addPet = async (newPet) => {
    if (!user) return;
    try {
      const uploadedPhotos = newPet.referencePhotos ? await uploadReferencePhotos(newPet.referencePhotos) : [];
      const sanitizedPhotos = sanitizeReferencePhotos(uploadedPhotos);
      const primaryRef = sanitizedPhotos.find((p) => p.angle === 'front') || sanitizedPhotos[0];
      const primaryRemoteUrl = getRemotePhotoUrl(primaryRef);
      const petDocRef = await addDoc(collection(db, 'pets'), {
        ...sanitizeForFirestore(newPet),
        referencePhotos: sanitizedPhotos,
        ...(primaryRemoteUrl ? { primaryPhotoUrl: primaryRemoteUrl } : {}),
        age: parseNumericField(newPet.age),
        weight: parseNumericField(newPet.weight),
        userId: user.uid,
        createdAt: serverTimestamp()
      });
      await syncPetPhotosCollection(petDocRef.id, sanitizedPhotos);
      // Uses the in-memory photos (with base64) so profile extraction works even if uploads failed.
      refreshBiometricProfile(petDocRef.id, uploadedPhotos, newPet);
    } catch (error) {
      console.error("Error adding pet: ", error);
      showAlert({ title: 'Save Error', message: 'Failed to save pet profile. Please try again.', type: 'error' });
      throw error;
    }
  };

  const deletePet = async (petId) => {
    if (!user || !petId) return;
    try {
      await deletePetPhotosForPet(petId);
      const [logsSnap, anomaliesSnap] = await Promise.all([
        getDocs(query(collection(db, 'healthRecords'), where('petId', '==', petId))),
        getDocs(query(collection(db, 'detectedAnomalies'), where('petId', '==', petId))),
      ]);
      const batch = writeBatch(db);
      logsSnap.docs
        .filter((d) => d.data()?.userId === user.uid)
        .forEach((d) => batch.delete(d.ref));
      anomaliesSnap.docs
        .filter((d) => d.data()?.userId === user.uid)
        .forEach((d) => batch.delete(d.ref));
      batch.delete(doc(db, 'pets', petId));
      await batch.commit();
    } catch (error) {
      console.error("Error deleting pet: ", error);
      throw error;
    }
  };

  const updatePet = async (petId, updatedFields) => {
    if (!user || !petId) return;
    try {
      const payload = {};
      
      Object.keys(updatedFields).forEach((key) => {
        if (updatedFields[key] !== undefined) {
          payload[key] = updatedFields[key];
        }
      });

      if (updatedFields.age !== undefined) {
        payload.age = parseNumericField(updatedFields.age);
      }
      if (updatedFields.weight !== undefined) {
        payload.weight = parseNumericField(updatedFields.weight);
      }

      let uploadedPhotos = null;
      if (updatedFields.referencePhotos !== undefined) {
        uploadedPhotos = await uploadReferencePhotos(updatedFields.referencePhotos);
        payload.referencePhotos = sanitizeReferencePhotos(uploadedPhotos);
        const primaryRef = payload.referencePhotos.find((p) => p.angle === 'front') || payload.referencePhotos[0];
        const primaryRemoteUrl = getRemotePhotoUrl(primaryRef);
        if (primaryRemoteUrl) {
          payload.primaryPhotoUrl = primaryRemoteUrl;
        }
      }

      if (Object.keys(payload).length === 0) {
        console.warn("updatePet called with no actual modifications.");
        return;
      }

      await updateDoc(doc(db, 'pets', petId), payload);
      if (updatedFields.referencePhotos !== undefined) {
        await syncPetPhotosCollection(petId, payload.referencePhotos);
        const existing = pets.find((p) => p.id === petId) || {};
        refreshBiometricProfile(petId, uploadedPhotos, { ...existing, ...updatedFields });
      }
    } catch (error) {
      console.error("Error updating pet: ", error);
      throw error;
    }
  };

  // Moves an assessment (and its detected anomalies) to a different pet, e.g. after "Wrong pet?".
  const reassignHealthLog = async (logId, targetPet) => {
    if (!user || !logId || !targetPet?.id) return;
    const snap = await getDocs(
      query(collection(db, 'detectedAnomalies'), where('assessmentRecordId', '==', logId))
    );
    const batch = writeBatch(db);
    batch.update(doc(db, 'healthRecords', logId), {
      petId: targetPet.id,
      petName: targetPet.name || '',
      petIcon: targetPet.icon || 'paw',
      breed: targetPet.breed || '',
      petReassigned: true,
      petReassignedAt: serverTimestamp(),
    });
    snap.docs
      .filter((d) => d.data()?.userId === user.uid)
      .forEach((d) => batch.update(d.ref, { petId: targetPet.id }));
    await batch.commit();
  };

  return (
    <HealthContext.Provider
      value={{
        pets,
        petPhotos,
        healthLogs,
        detectedAnomalies,
        loading,
        error,
        addHealthLog,
        updateHealthLog,
        reassignHealthLog,
        addPet,
        deletePet,
        updatePet,
      }}
    >
      {children}
    </HealthContext.Provider>
  );
};
