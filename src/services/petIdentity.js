import * as FileSystem from 'expo-file-system/legacy';

// Shared helpers for pet auto-identification (Option A: biometric pre-filter + visual verification).

export const IDENTITY_CONFIG = {
  // Minimum top-candidate confidence (0-100) required for exact-match auto-recording.
  AUTO_SAVE_MIN_CONFIDENCE: 85,
  // Minimum lead (percentage points) the top candidate must have over the runner-up.
  AUTO_SAVE_MIN_MARGIN: 20,
  // How many candidates survive the Stage 1 biometric pre-filter.
  SHORTLIST_SIZE: 3,
  // Max reference photos per candidate sent to Stage 2 visual verification (all 7 angles).
  MAX_REFERENCE_PHOTOS_PER_PET: 7,
  MAX_REFERENCE_PHOTOS_SMALL_SHORTLIST: 7,
  // Thumbnail edge length (px) requested from Cloudinary for reference photos.
  THUMBNAIL_SIZE: 768,
  // Current biometric profile schema version.
  BIOMETRIC_PROFILE_VERSION: 4,
};

// Body-part angles ordered by how useful they are for telling individual pets apart on face/ID photos.
const ANGLE_PRIORITY = ['front', 'left_face', 'right_face', 'side_face', 'top_face', 'face', 'left_side', 'right_side', 'side', 'body', 'back', 'chest', 'ears', 'tail', 'paws'];

// For general clinical/body scans, keep a cross-angle spread (front + all body zones) before extra face angles.
const GENERAL_SCAN_ANGLE_PRIORITY = ['front', 'left_side', 'right_side', 'back', 'chest', 'left_face', 'right_face', 'side_face', 'top_face', 'face', 'side', 'body', 'ears', 'tail', 'paws'];

export const isRemoteUrl = (value) => typeof value === 'string' && /^https?:\/\//i.test(value);

export function getRemotePhotoUrl(photo) {
  if (!photo) return null;
  if (isRemoteUrl(photo.imageUrl)) return photo.imageUrl;
  if (isRemoteUrl(photo.cloudUrl)) return photo.cloudUrl;
  if (isRemoteUrl(photo.uri)) return photo.uri;
  return null;
}

// Inserts a Cloudinary delivery transformation so we download a small, compressed thumbnail.
export function buildCloudinaryThumbUrl(url, size = IDENTITY_CONFIG.THUMBNAIL_SIZE) {
  if (!isRemoteUrl(url) || !url.includes('/image/upload/')) return url;
  return url.replace('/image/upload/', `/image/upload/c_limit,w_${size},h_${size},q_auto:good,f_jpg/`);
}

export async function uploadBase64ToCloudinary(base64Data, mimeType = 'image/jpeg', { timeoutMs = 15000 } = {}) {
  const cloudName = process.env.EXPO_PUBLIC_CLOUDINARY_CLOUD_NAME;
  const uploadPreset = process.env.EXPO_PUBLIC_CLOUDINARY_UPLOAD_PRESET;
  if (!cloudName || !uploadPreset || !base64Data) return null;

  const clean = stripDataUriPrefix(base64Data);
  const body = new FormData();
  body.append('file', `data:${mimeType || 'image/jpeg'};base64,${clean}`);
  body.append('upload_preset', uploadPreset);
  body.append('cloud_name', cloudName);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/upload`, {
      method: 'POST',
      body,
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const json = await response.json();
    return json?.secure_url || null;
  } catch (err) {
    console.warn('Reference photo upload failed:', err?.message);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const thumbCache = new Map();
const MAX_THUMB_CACHE = 40;

const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function stripDataUriPrefix(value) {
  if (typeof value !== 'string') return '';
  const commaIdx = value.indexOf(',');
  return value.startsWith('data:') && commaIdx >= 0 ? value.slice(commaIdx + 1) : value;
}

function uint8ArrayToBase64(bytes) {
  if (!bytes || bytes.length === 0) return '';
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let output = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b1 = bytes[i];
    const hasB2 = i + 1 < bytes.length;
    const hasB3 = i + 2 < bytes.length;
    const b2 = hasB2 ? bytes[i + 1] : 0;
    const b3 = hasB3 ? bytes[i + 2] : 0;
    const triplet = (b1 << 16) | (b2 << 8) | b3;
    output += BASE64_CHARS[(triplet >> 18) & 63];
    output += BASE64_CHARS[(triplet >> 12) & 63];
    output += hasB2 ? BASE64_CHARS[(triplet >> 6) & 63] : '=';
    output += hasB3 ? BASE64_CHARS[triplet & 63] : '=';
  }
  return output;
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    if (typeof FileReader === 'undefined') {
      resolve('');
      return;
    }
    const reader = new FileReader();
    reader.onloadend = () => {
      resolve(stripDataUriPrefix(String(reader.result || '')));
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function hashUrl(url) {
  let hash = 5381;
  for (let i = 0; i < url.length; i++) {
    hash = ((hash << 5) + hash + url.charCodeAt(i)) >>> 0;
  }
  return hash.toString(36);
}

function cacheThumbnail(url, base64) {
  if (!base64) return null;
  if (thumbCache.size >= MAX_THUMB_CACHE) thumbCache.delete(thumbCache.keys().next().value);
  thumbCache.set(url, base64);
  return base64;
}

export async function fetchImageAsBase64(url, { timeoutMs = 10000 } = {}) {
  if (!isRemoteUrl(url)) return null;
  if (thumbCache.has(url)) return thumbCache.get(url);

  // Native (React Native / Hermes): downloadAsync + readAsStringAsync avoids Blob/FileReader quirks.
  if (FileSystem?.downloadAsync && FileSystem?.readAsStringAsync && FileSystem?.cacheDirectory) {
    try {
      const dest = `${FileSystem.cacheDirectory}pawscura_thumb_${hashUrl(url)}.jpg`;
      let exists = false;
      if (FileSystem.getInfoAsync) {
        const info = await FileSystem.getInfoAsync(dest).catch(() => null);
        exists = Boolean(info?.exists && (info?.size === undefined || info.size > 0));
      }
      if (!exists) {
        const dl = await FileSystem.downloadAsync(url, dest);
        if (dl && typeof dl.status === 'number' && (dl.status < 200 || dl.status >= 300)) {
          throw new Error(`HTTP ${dl.status}`);
        }
      }
      const b64 = await FileSystem.readAsStringAsync(dest, { encoding: 'base64' });
      const clean = stripDataUriPrefix(b64);
      if (clean && clean.length > 0) {
        return cacheThumbnail(url, clean);
      }
    } catch (nativeErr) {
      console.warn('Native thumbnail download failed, falling back to fetch:', nativeErr?.message);
    }
  }

  // Web / Node / fetch fallback
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) return null;
    if (typeof response.arrayBuffer === 'function') {
      const buf = await response.arrayBuffer();
      const base64 = uint8ArrayToBase64(new Uint8Array(buf));
      if (base64) return cacheThumbnail(url, base64);
    }
    if (typeof response.blob === 'function') {
      const base64 = await blobToBase64(await response.blob());
      if (base64) return cacheThumbnail(url, base64);
    }
    return null;
  } catch (err) {
    console.warn('Reference thumbnail fetch failed:', err?.message);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Resolves a reference photo into inline image data:
// 1) remote Cloudinary URL, 2) inline base64, 3) local device URI.
export async function resolvePhotoImageData(photo, { thumbSize = IDENTITY_CONFIG.THUMBNAIL_SIZE } = {}) {
  if (!photo) return null;

  const remote = getRemotePhotoUrl(photo);
  if (remote) {
    const data = await fetchImageAsBase64(buildCloudinaryThumbUrl(remote, thumbSize));
    if (data) return { data, mimeType: 'image/jpeg' };
  }

  if (typeof photo.base64 === 'string' && photo.base64.length > 0) {
    const clean = stripDataUriPrefix(photo.base64);
    if (clean) return { data: clean, mimeType: photo.mimeType || 'image/jpeg' };
  }

  if (typeof photo.uri === 'string' && photo.uri.length > 0 && !isRemoteUrl(photo.uri)) {
    if (FileSystem?.readAsStringAsync) {
      try {
        const localB64 = await FileSystem.readAsStringAsync(photo.uri, { encoding: 'base64' });
        const clean = stripDataUriPrefix(localB64);
        if (clean) {
          const mime = photo.uri.toLowerCase().endsWith('.png') ? 'image/png' : (photo.mimeType || 'image/jpeg');
          return { data: clean, mimeType: mime };
        }
      } catch (err) {
        console.warn('Local reference photo read failed:', err?.message);
      }
    }
  }

  return null;
}

export function sortPhotosByIdentityValue(photos = []) {
  const rank = (angle) => {
    const idx = ANGLE_PRIORITY.indexOf(angle);
    return idx === -1 ? ANGLE_PRIORITY.length : idx;
  };
  return [...(Array.isArray(photos) ? photos : [])].sort((a, b) => rank(a?.angle) - rank(b?.angle));
}

export function getPetReferenceCandidates(pet) {
  if (!pet) return [];
  const sorted = sortPhotosByIdentityValue(pet.referencePhotos).filter(Boolean);
  const topRemote = getRemotePhotoUrl({ imageUrl: pet.primaryPhotoUrl || pet.imageUrl || pet.photoUrl });
  const topLocalUri = !isRemoteUrl(pet.primaryPhotoUri) ? pet.primaryPhotoUri : null;

  if (sorted.length > 0) {
    if (topRemote && !sorted.some((p) => getRemotePhotoUrl(p))) {
      return sorted.map((p, idx) => (idx === 0 ? { ...p, imageUrl: topRemote } : p));
    }
    return sorted;
  }

  if (topRemote || topLocalUri) {
    return [
      {
        angle: 'front',
        ...(topRemote ? { imageUrl: topRemote } : {}),
        ...(topLocalUri ? { uri: topLocalUri } : {}),
      },
    ];
  }
  return [];
}

export function selectReferencePhotosForVerification(
  pet,
  maxCount = IDENTITY_CONFIG.MAX_REFERENCE_PHOTOS_PER_PET,
  { isDedicatedIdPhoto = false } = {}
) {
  const candidates = getPetReferenceCandidates(pet);
  if (candidates.length === 0 || maxCount <= 0) return [];
  if (isDedicatedIdPhoto) {
    return candidates.slice(0, maxCount);
  }
  const rankGeneral = (angle) => {
    const idx = GENERAL_SCAN_ANGLE_PRIORITY.indexOf(angle);
    return idx === -1 ? GENERAL_SCAN_ANGLE_PRIORITY.length : idx;
  };
  return [...candidates]
    .sort((a, b) => rankGeneral(a?.angle) - rankGeneral(b?.angle))
    .slice(0, maxCount);
}

export function formatBiometricProfile(profile) {
  if (!profile || typeof profile !== 'object') return 'No biometric profile on file.';
  const list = (v) => (Array.isArray(v) ? v.filter(Boolean).join(', ') : v || '');
  const bySide = profile.bodyMarkingsBySide && typeof profile.bodyMarkingsBySide === 'object'
    ? profile.bodyMarkingsBySide
    : null;
  const sideNotes = bySide
    ? [
        bySide.leftSide && String(bySide.leftSide).toLowerCase() !== 'unknown' ? `Left(${bySide.leftSide})` : null,
        bySide.rightSide && String(bySide.rightSide).toLowerCase() !== 'unknown' ? `Right(${bySide.rightSide})` : null,
        bySide.back && String(bySide.back).toLowerCase() !== 'unknown' ? `Back(${bySide.back})` : null,
        bySide.chest && String(bySide.chest).toLowerCase() !== 'unknown' ? `Chest(${bySide.chest})` : null,
      ].filter(Boolean).join(', ')
    : '';

  const legs = profile.legsAndPaws && typeof profile.legsAndPaws === 'object' ? profile.legsAndPaws : null;
  const legNotes = legs
    ? [
        ['FrontLeft', legs.frontLeft],
        ['FrontRight', legs.frontRight],
        ['HindLeft', legs.hindLeft],
        ['HindRight', legs.hindRight],
        ['Pads/claws', legs.pawPadsAndClaws],
      ]
        .filter(([, v]) => v && String(v).toLowerCase() !== 'unknown')
        .map(([k, v]) => `${k}(${v})`)
        .join(', ')
    : '';

  const fields = [
    ['Coat colors', list(profile.coatColors)],
    ['Coat pattern', profile.coatPattern],
    ['Coat length', profile.coatLength],
    ['Coat texture', profile.coatTexture],
    ['Distinctive markings', list(profile.distinctiveMarkings)],
    ['Face markings', profile.facialMarkings || profile.faceFeatures],
    ['Ears', profile.earDetails || profile.earShape],
    ['Eyes & nose', profile.eyeAndNoseDetails],
    ['Eyes', !profile.eyeAndNoseDetails ? profile.eyeColor : null],
    ['Nose', !profile.eyeAndNoseDetails ? profile.noseColor : null],
    ['Side markings', sideNotes],
    ['Legs & paws', legNotes],
    ['Build', profile.bodyBuild],
    ['Tail', profile.tailType],
    ['Other identifiers', list(profile.otherIdentifiers)],
    ['Distinguishing summary', profile.summary],
  ]
    .filter(([, v]) => v && String(v).trim() && String(v).toLowerCase() !== 'unknown')
    .map(([k, v]) => `${k}: ${v}`);
  return fields.length > 0 ? fields.join('; ') : 'No biometric profile on file.';
}

const clampConfidence = (value) => {
  const num = Number(value);
  if (!Number.isFinite(num)) return null;
  return Math.max(0, Math.min(100, Math.round(num)));
};

const hasConcreteContradiction = (value) => {
  if (!value || typeof value !== 'string') return false;
  const normalized = value.trim().toLowerCase().replace(/[.!]+$/, '');
  return (
    normalized.length > 0 &&
    normalized !== 'none' &&
    normalized !== 'n/a' &&
    normalized !== 'no' &&
    normalized !== 'nil' &&
    normalized !== 'none observed'
  );
};

// Merges a model's ranked output with the real candidate list and decides whether
// the scan can be auto-saved or must be confirmed by the user.
export function finalizeIdentificationRanking(rawRanking = [], candidates = [], extras = {}) {
  const byId = new Map(candidates.map((p) => [p.id, p]));
  const seen = new Set();
  const ranked = [];

  (Array.isArray(rawRanking) ? rawRanking : []).forEach((entry) => {
    const pet = byId.get(entry?.petId);
    if (!pet || seen.has(pet.id)) return;
    seen.add(pet.id);
    ranked.push({
      petId: pet.id,
      petName: pet.name,
      confidence: clampConfidence(entry.confidence),
      reasoning: entry.reasoning || null,
      contradictingTraits: entry.contradictingTraits || null,
    });
  });

  ranked.sort((a, b) => (b.confidence ?? -1) - (a.confidence ?? -1));

  candidates.forEach((pet) => {
    if (!seen.has(pet.id)) {
      ranked.push({ petId: pet.id, petName: pet.name, confidence: null, reasoning: null, contradictingTraits: null });
    }
  });

  const top = ranked[0] && ranked[0].confidence !== null ? ranked[0] : null;
  const runnerUp = ranked[1]?.confidence ?? 0;
  const margin = top ? top.confidence - runnerUp : 0;
  const missingCoverage = Boolean(extras.missingReferenceCoverage);
  const isUnregisteredPet =
    extras.isRegisteredMatch === false || extras.matchQuality === 'no_match';
  const poorMatch = extras.matchQuality === 'poor_match';
  const isExactMatch = extras.matchQuality === 'exact_match';
  const isStrongEvidence = extras.identityEvidence === 'strong';
  const isCloseUp = extras.scanRegion === 'close_up';
  const hasWinnerContradiction = Boolean(top && hasConcreteContradiction(top.contradictingTraits));
  const hasMargin =
    candidates.length <= 1 ? true : margin >= IDENTITY_CONFIG.AUTO_SAVE_MIN_MARGIN;

  const needsConfirmation =
    isUnregisteredPet ||
    !top ||
    !isExactMatch ||
    !isStrongEvidence ||
    isCloseUp ||
    missingCoverage ||
    hasWinnerContradiction ||
    top.confidence < IDENTITY_CONFIG.AUTO_SAVE_MIN_CONFIDENCE ||
    !hasMargin;

  let confirmationReason = null;
  if (isUnregisteredPet) {
    confirmationReason =
      extras.unregisteredReason ||
      extras.confirmationReason ||
      'This photo does not appear to match any of your registered pets, so it was not recorded under another pet.';
  } else if (needsConfirmation) {
    confirmationReason = extras.confirmationReason || null;
    if (!confirmationReason) {
      if (!top) {
        confirmationReason = 'Could not match this photo to a registered pet.';
      } else if (isCloseUp) {
        confirmationReason =
          'This close-up photo (such as a neck or skin patch) does not show enough identifying features to auto-record safely.';
      } else if (hasWinnerContradiction) {
        confirmationReason =
          'Some visual traits conflicted with your registered pet — please confirm or take a face photo.';
      } else if (missingCoverage) {
        confirmationReason =
          'Reference photos are missing for one or more pets — please confirm manually.';
      } else if (poorMatch) {
        confirmationReason = 'Visual traits did not clearly match your registered pets.';
      } else if (!isExactMatch) {
        confirmationReason =
          'This pet looks only somewhat similar (not an exact match) — please confirm.';
      } else if (!isStrongEvidence) {
        confirmationReason =
          'Not enough distinct identifying evidence in this photo — please confirm or take a face photo.';
      } else if (!hasMargin) {
        confirmationReason = 'Several of your pets look nearly tied in this photo.';
      } else {
        confirmationReason = `Exact match confidence is below ${IDENTITY_CONFIG.AUTO_SAVE_MIN_CONFIDENCE}% — please confirm.`;
      }
    }
  }

  return {
    matchedPetId: isUnregisteredPet ? null : top ? top.petId : null,
    matchedPetName: isUnregisteredPet ? null : top ? top.petName : null,
    matchConfidence: isUnregisteredPet ? null : top ? top.confidence : null,
    matchMargin: isUnregisteredPet ? null : top ? margin : null,
    reasoning: isUnregisteredPet ? confirmationReason : top?.reasoning || confirmationReason,
    candidates: ranked,
    needsConfirmation,
    isUnregisteredPet,
    confirmationReason,
    identityEvidence: extras.identityEvidence || null,
    matchQuality: extras.matchQuality || null,
    missingReferenceCoverage: missingCoverage,
    stage: extras.stage || null,
  };
}

const normalizeAngleKey = (val) =>
  String(val || '')
    .trim()
    .toLowerCase()
    .split(/[\s(|]/)[0];

// Evaluates the Pass 2 angle-by-angle adversarial audit against all expected reference angles.
export function evaluatePerPhotoAudit(audit, expectedAngles = []) {
  const entries = (Array.isArray(audit?.perPhotoAudit) ? audit.perPhotoAudit : []).map((e) => ({
    ...e,
    verdict: String(e?.verdict || '').trim().toLowerCase(),
    angleKey: normalizeAngleKey(e?.angle),
  }));

  const contradictingEntries = entries.filter((e) => e.verdict === 'contradicts');
  const contradictingAnglesRaw = Array.isArray(audit?.contradictingAngles)
    ? audit.contradictingAngles.filter(Boolean)
    : [];
  const contradictingAngles = [
    ...new Set([
      ...contradictingEntries.map((e) => e.angleKey).filter(Boolean),
      ...contradictingAnglesRaw.map(normalizeAngleKey).filter(Boolean),
    ]),
  ];

  // Rule A: Any single angle contradicts -> reject as unregistered.
  if (
    audit?.anyAngleContradicts === true ||
    contradictingEntries.length > 0 ||
    contradictingAngles.length > 0 ||
    hasConcreteContradiction(audit?.contradictionReason)
  ) {
    return {
      status: 'contradicted',
      approved: false,
      isUnregisteredPet: true,
      needsConfirmation: true,
      contradictingAngles,
      reason:
        audit?.contradictionReason ||
        'One or more registered reference photos contradicted the scanned photo.',
    };
  }

  // Rule B: All expected angles must be inspected.
  const expectedKeys = [
    ...new Set((Array.isArray(expectedAngles) ? expectedAngles : []).map(normalizeAngleKey).filter(Boolean)),
  ];
  const auditedKeys = new Set(entries.map((e) => e.angleKey).filter(Boolean));
  const missingAuditAngles = expectedKeys.filter((k) => !auditedKeys.has(k));

  if (expectedKeys.length > 0 && (entries.length < expectedKeys.length || missingAuditAngles.length > 0)) {
    return {
      status: 'incomplete_audit',
      approved: false,
      isUnregisteredPet: false,
      needsConfirmation: true,
      missingAuditAngles,
      reason:
        'Not all registered reference photo angles could be verified against this scan — please confirm manually.',
    };
  }

  // Rule C: At least one overlapping/consistent angle required.
  const consistentEntries = entries.filter((e) => e.verdict === 'consistent');
  if (consistentEntries.length === 0) {
    return {
      status: 'unverified_region',
      approved: false,
      isUnregisteredPet: false,
      needsConfirmation: true,
      reason:
        'None of the registered reference photos clearly matched the body region shown in this scan — please confirm or take a face photo.',
    };
  }

  // Rule D: Final confirmation & confidence >= AUTO_SAVE_MIN_CONFIDENCE.
  const conf = clampConfidence(audit?.confidence);
  if (
    audit?.sameIndividualConfirmed !== true ||
    conf === null ||
    conf < IDENTITY_CONFIG.AUTO_SAVE_MIN_CONFIDENCE
  ) {
    return {
      status: 'uncertain',
      approved: false,
      isUnregisteredPet: false,
      needsConfirmation: true,
      confidence: conf,
      reason:
        audit?.contradictionReason ||
        'Could not confirm an exact individual match across all registered photos — please confirm.',
    };
  }

  return {
    status: 'confirmed',
    approved: true,
    isUnregisteredPet: false,
    needsConfirmation: false,
    confidence: conf,
    consistentAngles: consistentEntries.map((e) => e.angleKey),
  };
}
