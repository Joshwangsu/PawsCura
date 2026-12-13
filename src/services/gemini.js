import {
  runLocalYoloScan,
  buildAssessmentFromDetections,
  BEST_PT_CLASSES,
} from './localYoloScanner.js';
import {
  ERROR_TYPES,
  GeminiRequestError,
  checkInternetConnectivity,
  classifyHttpError,
  classifyException,
  getErrorMessage,
} from '../utils/network.js';
import {
  VALIDATION_STATUS,
  computeImageFingerprint,
  normalizePetSpecies,
  parseGeminiValidationResponse,
  verifyRegisteredPetSpecies,
} from '../utils/petImageValidation.js';
import {
  IDENTITY_CONFIG,
  finalizeIdentificationRanking,
  formatBiometricProfile,
  getPetReferenceCandidates,
  resolvePhotoImageData,
  sortPhotosByIdentityValue,
} from './petIdentity.js';

const getGeminiApiKey = () => (process.env.EXPO_PUBLIC_GEMINI_API_KEY || '').trim();

const MODEL_CHAIN = [
  'gemini-flash-lite-latest',
  'gemini-3.5-flash-lite',
  'gemini-3-flash-preview',
];
// Stronger visual-reasoning chain reserved for biometric profiling & multi-pet identification.
const IDENTITY_MODEL_CHAIN = [
  'gemini-3-flash-preview',
  'gemini-3.5-flash-lite',
  'gemini-flash-lite-latest',
];
const MAX_TOTAL_ATTEMPTS = 3;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildModelGenConfig(model, baseConfig) {
  if (!baseConfig) return null;
  const cfg = { ...baseConfig };
  // thinkingConfig is needed on gemini-3-flash-preview to avoid internal thinking truncation
  if (model === 'gemini-3-flash-preview' && cfg.thinkingBudget !== undefined) {
    cfg.thinkingConfig = { thinkingBudget: cfg.thinkingBudget };
  }
  delete cfg.thinkingBudget;
  return cfg;
}

async function callGeminiRestSingle(model, contents, timeoutMs = 10000, generationConfig = null, systemInstruction = null) {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new GeminiRequestError({
      code: ERROR_TYPES.AUTH_ERROR,
      model,
      retryable: false,
      message: 'Gemini API key is missing or empty.',
    });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const payload = { contents };
    if (systemInstruction) {
      payload.systemInstruction = { parts: [{ text: systemInstruction }] };
    }
    const modelCfg = buildModelGenConfig(model, generationConfig);
    if (modelCfg) {
      payload.generationConfig = modelCfg;
    }

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    const json = await response.json().catch(() => ({}));
    if (!response.ok) {
      const msg = json?.error?.message || `Gemini HTTP ${response.status}`;
      throw classifyHttpError(response.status, msg, model);
    }

    const parts = json?.candidates?.[0]?.content?.parts || [];
    const text = parts.map((p) => p?.text || '').join('').trim();
    if (!text) {
      throw new GeminiRequestError({
        code: ERROR_TYPES.API_ERROR,
        httpStatus: response.status,
        model,
        retryable: false,
        message: 'Gemini returned an empty candidate response.',
      });
    }
    return text;
  } catch (err) {
    if (err instanceof GeminiRequestError) throw err;
    throw classifyException(err, { isOnline: true, model });
  } finally {
    clearTimeout(timer);
  }
}

async function callGeminiWithFallback(contents, { timeoutMs = 10000, generationConfig = null, systemInstruction = null, models = MODEL_CHAIN } = {}) {
  if (!getGeminiApiKey()) {
    throw new GeminiRequestError({
      code: ERROR_TYPES.AUTH_ERROR,
      retryable: false,
      message: 'Gemini API key not configured',
    });
  }

  const isOnline = await checkInternetConnectivity(2500);
  if (!isOnline) {
    throw new GeminiRequestError({
      code: ERROR_TYPES.NO_INTERNET,
      retryable: false,
      message: 'Device has no active internet connection',
    });
  }

  let lastErr = null;
  let attempts = 0;

  for (let i = 0; i < models.length && attempts < MAX_TOTAL_ATTEMPTS; i++) {
    const model = models[i];
    attempts += 1;

    try {
      return await callGeminiRestSingle(model, contents, timeoutMs, generationConfig, systemInstruction);
    } catch (err) {
      let classified = err instanceof GeminiRequestError ? err : classifyException(err, { isOnline: true, model });

      if (
        classified.code === ERROR_TYPES.SERVER_ERROR &&
        classified.httpStatus === null
      ) {
        const stillOnline = await checkInternetConnectivity(1800);
        if (!stillOnline) {
          classified = new GeminiRequestError({
            code: ERROR_TYPES.NO_INTERNET,
            model,
            retryable: false,
            message: 'Lost internet connectivity during request',
            cause: err,
          });
        }
      }

      lastErr = classified;

      // Never retry or hop models for true offline, invalid auth, or 400 malformed input
      if (
        classified.code === ERROR_TYPES.NO_INTERNET ||
        classified.code === ERROR_TYPES.AUTH_ERROR ||
        (classified.code === ERROR_TYPES.API_ERROR && classified.httpStatus === 400)
      ) {
        throw classified;
      }

      const hasMoreModels = i < models.length - 1 && attempts < MAX_TOTAL_ATTEMPTS;
      if (hasMoreModels) {
        if (classified.code === ERROR_TYPES.SERVER_ERROR || classified.code === ERROR_TYPES.TIMEOUT) {
          await sleep(350);
        }
        continue;
      }

      // On final model, allow at most one brief retry for transient 5xx/timeout within attempt budget
      if (
        attempts < MAX_TOTAL_ATTEMPTS &&
        (classified.code === ERROR_TYPES.SERVER_ERROR || classified.code === ERROR_TYPES.TIMEOUT)
      ) {
        attempts += 1;
        await sleep(450);
        try {
          return await callGeminiRestSingle(model, contents, timeoutMs, generationConfig, systemInstruction);
        } catch (retryErr) {
          lastErr =
            retryErr instanceof GeminiRequestError
              ? retryErr
              : classifyException(retryErr, { isOnline: true, model });
        }
      }
    }
  }

  throw lastErr || new GeminiRequestError({ code: ERROR_TYPES.UNKNOWN_ERROR });
}

const CHATBOT_MAX_HISTORY = 12;

export async function chatWithVet(messageHistory = [], { scanContext = null } = {}) {
  if (!getGeminiApiKey()) {
    throw new GeminiRequestError({
      code: ERROR_TYPES.AUTH_ERROR,
      retryable: false,
      message: 'Gemini API key is missing or not configured.',
    });
  }

  const validMessages = (Array.isArray(messageHistory) ? messageHistory : []).filter(
    (m) => m && !m.isError && typeof m.text === 'string' && m.text.trim().length > 0
  );

  let trimmedMessages = validMessages;
  if (validMessages.length > CHATBOT_MAX_HISTORY) {
    const first = validMessages[0];
    const isScanContextIntro = first?.role === 'assistant' && first.text.includes('AI assessment');
    const tailCount = isScanContextIntro ? CHATBOT_MAX_HISTORY - 1 : CHATBOT_MAX_HISTORY;
    const recent = validMessages.slice(-tailCount);
    trimmedMessages = isScanContextIntro ? [first, ...recent] : recent;
  }

  const formattedHistory = [];
  for (const msg of trimmedMessages) {
    const role = msg.role === 'assistant' ? 'model' : 'user';
    if (formattedHistory.length === 0 && role === 'model') {
      formattedHistory.push({
        role: 'user',
        parts: [{ text: `Context for our conversation:\n${msg.text}` }],
      });
    } else {
      formattedHistory.push({
        role,
        parts: [{ text: msg.text.trim() }],
      });
    }
  }

  if (formattedHistory.length === 0) {
    throw new GeminiRequestError({
      code: ERROR_TYPES.API_ERROR,
      retryable: false,
      message: 'Cannot send an empty message to the chatbot.',
    });
  }

  let systemInstruction =
    'You are PawsCura AI Virtual Vet Assistant, a helpful, empathetic veterinary guidance assistant for dog and cat owners. ' +
    'Stay strictly focused on dogs and cats: visible skin, ear, eye, coat, or oral anomalies, preventive care, safe home care, what to avoid (never apply human medications or steroids without vet approval; prevent scratching/licking), and when urgent clinic care is needed (poisoning/toxic foods, difficulty breathing, seizures, collapse, severe bleeding, trauma). ' +
    'Never claim to provide a definitive veterinary diagnosis; frame findings as preliminary guidance and recommend a licensed veterinarian for examination. ' +
    'Remember prior turns in the conversation to answer follow-up questions accurately. Keep responses clear, well-structured, and concise. ' +
    'If a question is completely unrelated to dogs, cats, or pet health, politely redirect back to PawsCura pet health assistance.';

  if (scanContext && scanContext.suspectedCondition) {
    const petName = scanContext.matchedPetName || scanContext.petName || 'the pet';
    const symptoms = Array.isArray(scanContext.detectedSymptoms)
      ? scanContext.detectedSymptoms.map((s) => (typeof s === 'string' ? s : s.class_name)).join(', ')
      : '';
    systemInstruction +=
      `\n\nACTIVE PET SCAN CONTEXT: Pet="${petName}", Preliminary Suspected Anomaly="${scanContext.suspectedCondition}", ` +
      `Urgency="${scanContext.urgencyLevel || 'Moderate'}", Symptoms="${symptoms || 'Unspecified'}".`;
  }

  return await callGeminiWithFallback(formattedHistory, {
    timeoutMs: 12000,
    systemInstruction,
    generationConfig: {
      temperature: 0.4,
      maxOutputTokens: 450,
    },
  });
}

function parseJsonObject(text) {
  const stripped = (text || '').replace(/```json/gi, '').replace(/```/g, '').trim();
  const jsonCandidate = stripped.match(/\{[\s\S]*\}/)?.[0] || stripped;
  return JSON.parse(jsonCandidate);
}

function describeCandidateMeta(pet) {
  const bits = [
    `Species: ${pet.species || 'Unknown'}`,
    `Breed: ${pet.breed || 'Unknown'}`,
    pet.gender ? `Sex: ${pet.gender}` : null,
    pet.age !== undefined && pet.age !== '' ? `Age: ${pet.age} yrs` : null,
    pet.weight !== undefined && pet.weight !== '' ? `Weight: ${pet.weight} kg` : null,
  ].filter(Boolean);
  return bits.join(', ');
}

const BIOMETRIC_PROFILE_PROMPT = `
You are a Pet Visual Biometrics Specialist for PawsCura.
The attached photos all show ONE registered pet from different angles.
Extract the stable physical traits that distinguish THIS individual from other pets of the same breed.
Ignore temporary things (lighting, background, toys). Collars/harnesses may be listed under otherIdentifiers.
DO NOT diagnose diseases.

Respond ONLY with raw JSON:
{
  "coatColors": ["primary and secondary fur colors, most dominant first"],
  "coatPattern": "solid | bicolor | tricolor | tabby | brindle | merle | spotted | tuxedo | calico | tortoiseshell | pointed | other (with detail)",
  "coatLength": "short | medium | long | wire | curly | hairless",
  "distinctiveMarkings": ["precise location + shape of patches, blazes, socks, spots, scars"],
  "faceFeatures": "muzzle length/color, facial mask, blaze, whisker pads",
  "earShape": "erect | folded | semi-erect | drop | rose | cropped, plus color",
  "eyeColor": "eye color(s), heterochromia if any",
  "noseColor": "nose leather color / spotting",
  "bodyBuild": "small/medium/large, slim/stocky",
  "tailType": "length, shape, color/tip",
  "otherIdentifiers": ["collar color, tags, missing teeth, notched ear, etc."],
  "summary": "One sentence describing how to recognize this exact pet."
}
Use "unknown" for traits not visible.
`;

// Builds a structured visual fingerprint for a registered pet from its reference photos.
export async function extractPetBiometricProfile(referencePhotos = [], petMeta = {}) {
  if (!getGeminiApiKey()) return null;

  const sourcePhotos =
    Array.isArray(referencePhotos) && referencePhotos.length > 0
      ? sortPhotosByIdentityValue(referencePhotos)
      : getPetReferenceCandidates(petMeta);
  const ordered = sourcePhotos.slice(0, 5);
  const resolved = (await Promise.all(ordered.map((p) => resolvePhotoImageData(p)))).map((img, idx) =>
    img ? { ...img, angle: ordered[idx]?.angle || 'unknown' } : null
  ).filter(Boolean);

  if (resolved.length === 0) return null;

  const parts = [
    {
      text: `${BIOMETRIC_PROFILE_PROMPT}\nPet metadata (for context only): Name: ${petMeta.name || 'Unknown'}, ${describeCandidateMeta(petMeta)}`,
    },
  ];
  resolved.forEach((img) => {
    parts.push({ text: `[Reference photo | Angle: ${img.angle}]` });
    parts.push({ inlineData: { data: img.data, mimeType: img.mimeType } });
  });

  try {
    const text = await callGeminiWithFallback([{ role: 'user', parts }], {
      models: IDENTITY_MODEL_CHAIN,
      timeoutMs: 25000,
      generationConfig: {
        temperature: 0,
        responseMimeType: 'application/json',
        maxOutputTokens: 1200,
        thinkingBudget: 256,
      },
    });
    const parsed = parseJsonObject(text);
    return {
      ...parsed,
      sourcePhotoCount: resolved.length,
      version: 1,
    };
  } catch (error) {
    console.warn('Biometric profile extraction failed:', error?.message);
    return null;
  }
}

// Stage 1 (Option A): cheap text-only biometric pre-filter. One scan image + text fingerprints.
async function shortlistCandidatesByBiometrics(base64Image, mimeType, candidates) {
  const block = candidates
    .map(
      (p, idx) =>
        `[Candidate #${idx + 1}] ID: "${p.id}", Name: "${p.name}", ${describeCandidateMeta(p)}\n  Biometrics: ${formatBiometricProfile(p.biometricProfile)}`
    )
    .join('\n');

  const prompt = `
You are a Pet Visual Identification Specialist for PawsCura.
Compare the visible physical traits in the scan photo against each registered candidate's biometric description.
Score how likely each candidate is the pet in the photo (0-100). Penalize clear contradictions (wrong coat color/pattern, ear type, size).
If the photo is a close-up with few identifying traits, keep scores close together rather than guessing.
DO NOT diagnose diseases.

CANDIDATES:
${block}

Respond ONLY with raw JSON:
{
  "visibleTraits": "short description of identifying traits visible in the scan",
  "scores": [{ "petId": "candidate ID", "score": 0 }]
}
`;

  const text = await callGeminiWithFallback(
    [{ role: 'user', parts: [{ text: prompt }, { inlineData: { data: base64Image, mimeType: mimeType || 'image/jpeg' } }] }],
    {
      models: IDENTITY_MODEL_CHAIN,
      timeoutMs: 15000,
      generationConfig: {
        temperature: 0,
        responseMimeType: 'application/json',
        maxOutputTokens: 1000,
        thinkingBudget: 256,
      },
    }
  );
  const parsed = parseJsonObject(text);
  const scoreMap = new Map(
    (Array.isArray(parsed?.scores) ? parsed.scores : []).map((s) => [s?.petId, Number(s?.score) || 0])
  );
  return [...candidates]
    .sort((a, b) => (scoreMap.get(b.id) ?? -1) - (scoreMap.get(a.id) ?? -1))
    .slice(0, IDENTITY_CONFIG.SHORTLIST_SIZE);
}

// Stage 2: fine-grained visual verification against labeled reference photos of the shortlist.
async function verifyCandidatesVisually(
  base64Image,
  mimeType,
  shortlist,
  { isDedicatedIdPhoto = false } = {}
) {
  const parts = [];
  const candidateLines = [];

  const photoSets = await Promise.all(
    shortlist.map(async (pet) => {
      const ordered = getPetReferenceCandidates(pet).slice(0, IDENTITY_CONFIG.MAX_REFERENCE_PHOTOS_PER_PET);
      const images = await Promise.all(ordered.map((p) => resolvePhotoImageData(p)));
      return images.map((img, idx) => (img ? { ...img, angle: ordered[idx]?.angle || 'unknown' } : null)).filter(Boolean);
    })
  );

  const loadedCounts = photoSets.map((s) => s.length);
  const totalLoaded = loadedCounts.reduce((acc, n) => acc + n, 0);
  if (totalLoaded === 0) {
    return {
      noReferencePhotosAtAll: true,
      missingReferenceCoverage: true,
      loadedCounts,
      ranking: [],
    };
  }
  const missingReferenceCoverage = loadedCounts.some((c) => c === 0);

  shortlist.forEach((pet, idx) => {
    candidateLines.push(
      `[Candidate #${idx + 1}] ID: "${pet.id}", Name: "${pet.name}", ${describeCandidateMeta(pet)}\n  Biometrics: ${formatBiometricProfile(pet.biometricProfile)}\n  Reference photos attached: ${photoSets[idx].length}`
    );
  });

  const sourceHint = isDedicatedIdPhoto
    ? 'The input image is a dedicated PET IDENTIFICATION PHOTO (face/whole body) captured alongside a separate clinical close-up. Still verify clearly visible traits and set "identityEvidence" to "weak" if the pet face/body is obscured, overly dark, or cropped too close.'
    : 'If the scan is a close-up (paw, skin, ear canal, eye) without enough identifying traits, set "identityEvidence" to "weak" and keep confidences close.';

  const prompt = `
You are a Pet Visual Identification Specialist for PawsCura.
Identify WHICH registered candidate is shown in the ${isDedicatedIdPhoto ? 'PET IDENTIFICATION PHOTO' : 'SCAN PHOTO'} by strictly comparing individual physical traits against each candidate's labeled reference photos and biometric profile.

CRITICAL ACCURACY RULES:
1. Inspect concrete visual markings side-by-side: exact patch/blaze shapes and placement, coat color boundaries, fur pattern/stripes, ear shape & tip color, muzzle/mask color, eye & nose pigment, coat length, and body proportions.
2. Only assign "matchQuality": "exact_match" and confidence >= 80 when at least TWO distinct visual traits match the winner AND clearly contradict the other candidates.
3. If two candidates look genuinely indistinguishable from this angle, set "matchQuality": "poor_match" (or keep confidence <= 60) so the owner confirms safely. Otherwise give your best-supported winner > 60 confidence.
4. Never guess solely from candidate order, pet name, or species/breed alone.
5. Note that a candidate with "Reference photos attached: 0" cannot be visually ruled out if traits aren't contradicted — factor that into "matchQuality".
${sourceHint}
DO NOT diagnose diseases.

CANDIDATES:
${candidateLines.join('\n')}

Respond ONLY with raw JSON:
{
  "scanRegion": "full_body | face | partial_body | close_up",
  "identityEvidence": "strong | moderate | weak",
  "matchQuality": "exact_match | possible_match | poor_match",
  "ranking": [
    {
      "petId": "candidate ID",
      "confidence": 0,
      "matchingTraits": "specific visual traits matching this candidate, or none",
      "contradictingTraits": "specific visual traits that conflict with this candidate, or none",
      "reasoning": "1 short sentence citing specific matching and contradicting traits"
    }
  ]
}
`;

  parts.push({ text: prompt });
  parts.push({
    text: isDedicatedIdPhoto
      ? '[PET IDENTIFICATION PHOTO (face/whole body) - identify this pet]'
      : '[SCAN PHOTO - identify this pet]',
  });
  parts.push({ inlineData: { data: base64Image, mimeType: mimeType || 'image/jpeg' } });
  shortlist.forEach((pet, idx) => {
    photoSets[idx].forEach((img) => {
      parts.push({ text: `[Candidate #${idx + 1} | ID: ${pet.id} | Name: ${pet.name} | Angle: ${img.angle}]` });
      parts.push({ inlineData: { data: img.data, mimeType: img.mimeType } });
    });
  });

  const text = await callGeminiWithFallback([{ role: 'user', parts }], {
    models: IDENTITY_MODEL_CHAIN,
    timeoutMs: 25000,
    generationConfig: {
      temperature: 0,
      responseMimeType: 'application/json',
      maxOutputTokens: 1600,
      thinkingBudget: 512,
    },
  });
  const parsed = parseJsonObject(text);
  return { ...parsed, missingReferenceCoverage, loadedCounts };
}

export async function visuallyIdentifyPet(
  base64Image,
  mimeType = 'image/jpeg',
  registeredPets = [],
  options = {}
) {
  const candidates = (Array.isArray(registeredPets) ? registeredPets : []).filter((p) => p && p.id);
  const isDedicatedIdPhoto = Boolean(options?.isDedicatedIdPhoto);

  if (candidates.length === 0) {
    return finalizeIdentificationRanking([], [], { stage: 'none' });
  }

  if (candidates.length === 1) {
    return finalizeIdentificationRanking(
      [{ petId: candidates[0].id, confidence: 98, reasoning: `Only registered pet of this species (${candidates[0].name}).` }],
      candidates,
      { stage: 'single_candidate', identityEvidence: 'strong', matchQuality: 'exact_match' }
    );
  }

  if (!getGeminiApiKey() || !base64Image) {
    // Never silently assign to the first pet — ask the user instead.
    return finalizeIdentificationRanking([], candidates, { stage: 'unavailable' });
  }

  let shortlist = candidates;
  let stage = 'visual_verification';
  if (candidates.length > IDENTITY_CONFIG.SHORTLIST_SIZE) {
    try {
      shortlist = await shortlistCandidatesByBiometrics(base64Image, mimeType, candidates);
      stage = 'biometric_prefilter+visual_verification';
    } catch (error) {
      console.warn('Biometric pre-filter failed, verifying a reduced candidate set:', error?.message);
      shortlist = candidates.slice(0, IDENTITY_CONFIG.SHORTLIST_SIZE + 1);
      stage = 'visual_verification(prefilter_failed)';
    }
  }

  try {
    const verification = await verifyCandidatesVisually(base64Image, mimeType, shortlist, {
      isDedicatedIdPhoto,
    });
    if (verification?.noReferencePhotosAtAll) {
      console.warn('[PetIdentity] No reference photos could be loaded for any shortlisted candidate.', verification.loadedCounts);
      return finalizeIdentificationRanking([], candidates, {
        stage: 'no_reference_photos',
        missingReferenceCoverage: true,
        confirmationReason: 'Reference photos could not be loaded for your pets. Open Pet Profiles to re-save photos or select your pet below.',
      });
    }
    const result = finalizeIdentificationRanking(verification?.ranking, candidates, {
      identityEvidence: verification?.identityEvidence || null,
      matchQuality: verification?.matchQuality || null,
      missingReferenceCoverage: Boolean(verification?.missingReferenceCoverage),
      stage,
    });
    console.log('[PetIdentity]', {
      stage,
      loadedCounts: verification?.loadedCounts,
      matchQuality: verification?.matchQuality,
      top: result.matchedPetName,
      confidence: result.matchConfidence,
      margin: result.matchMargin,
      needsConfirmation: result.needsConfirmation,
    });
    return { ...result, scanRegion: verification?.scanRegion || null, dualStep: isDedicatedIdPhoto };
  } catch (error) {
    console.warn('Pet visual verification failed; user confirmation required:', error?.message);
    return finalizeIdentificationRanking([], candidates, { stage: 'failed' });
  }
}

const validationCache = new Map();
const MAX_VALIDATION_CACHE = 10;

export function clearValidationCache() {
  validationCache.clear();
}

function getCachedValidation(fingerprint) {
  if (!fingerprint) return null;
  return validationCache.get(fingerprint) || null;
}

function setCachedValidation(fingerprint, verdict) {
  if (!fingerprint || !verdict || verdict.validated !== true) return;
  if (validationCache.size >= MAX_VALIDATION_CACHE) {
    const oldestKey = validationCache.keys().next().value;
    if (oldestKey) validationCache.delete(oldestKey);
  }
  validationCache.set(fingerprint, verdict);
}

/**
 * Uses Gemini Vision (single fast call) to validate whether the uploaded photo
 * depicts a single suitable real dog or cat before running local YOLOv11m NCNN.
 * Fails closed on network loss, timeout, quota limit, server error, or malformed JSON.
 */
export async function validatePetImageWithGemini(
  base64Image,
  mimeType = 'image/jpeg',
  { forceRevalidate = false } = {}
) {
  const cleanBase64 =
    typeof base64Image === 'string' && base64Image.includes(',')
      ? base64Image.split(',')[1]
      : base64Image;

  if (!cleanBase64 || typeof cleanBase64 !== 'string' || cleanBase64.trim().length < 50) {
    return {
      validated: false,
      isValid: false,
      offline: false,
      errorCode: ERROR_TYPES.API_ERROR,
      validationStatus: VALIDATION_STATUS.INVALID_IMAGE,
      detectedSpecies: 'unknown',
      animalVisibility: 'none',
      animalCount: 0,
      imageSuitability: 'unsuitable',
      rejectionReason: 'The selected image appears empty or unreadable. Please upload a clear photo of a dog or cat.',
      canRetry: false,
      malformedResponse: false,
    };
  }

  const fingerprint = computeImageFingerprint(cleanBase64);
  if (!forceRevalidate) {
    const cached = getCachedValidation(fingerprint);
    if (cached) return cached;
  }

  if (!getGeminiApiKey()) {
    return {
      validated: false,
      isValid: false,
      offline: false,
      errorCode: ERROR_TYPES.AUTH_ERROR,
      validationStatus: VALIDATION_STATUS.VALIDATION_FAILED,
      detectedSpecies: 'unknown',
      animalVisibility: 'none',
      animalCount: 0,
      imageSuitability: 'unsuitable',
      rejectionReason: getErrorMessage(ERROR_TYPES.AUTH_ERROR, 'validation'),
      canRetry: true,
      malformedResponse: false,
    };
  }

  const VALIDATION_PROMPT = `
You are a strict image validation gatekeeper for PawsCura, a canine and feline visual inspection app.
Inspect ONLY the visual suitability and animal species in the attached photo. Do NOT diagnose diseases or screen for health conditions.

Classify the image using these exact rules:
1. VALID_DOG: Exactly 1 real dog (including a clear close-up of a dog's skin, fur, eye, ear, paw, or mouth) is recognizable and suitable for visual inspection (detectedSpecies="dog", animalCount=1, animalVisibility="clear" or "partial", imageSuitability="suitable", rejectionReason="").
2. VALID_CAT: Exactly 1 real cat (including a clear close-up of a cat's skin, fur, eye, ear, paw, or mouth) is recognizable and suitable for visual inspection (detectedSpecies="cat", animalCount=1, animalVisibility="clear" or "partial", imageSuitability="suitable", rejectionReason="").
3. MULTIPLE_ANIMALS: More than 1 dog/cat or ambiguous multiple animals are visible (animalCount>=2, imageSuitability="unsuitable").
4. NO_ANIMAL: No real dog or cat is present (e.g., human, selfie, hand alone, bird, reptile, rodent, livestock, object, food, plant, landscape, screenshot, text, cartoon, or drawing) (detectedSpecies="none", animalCount=0, imageSuitability="unsuitable").
5. UNCLEAR_OR_OBSTRUCTED: Animal may be present, or subject is too blurry, dark, overexposed, low-resolution, or covered/obstructed to inspect reliably (animalVisibility="obscured" or "none", imageSuitability="unsuitable").
6. INVALID_IMAGE: Corrupted, blank, or otherwise unusable image (detectedSpecies="unknown", animalVisibility="none", imageSuitability="unsuitable").

Respond ONLY with a valid JSON object matching this exact schema:
{
  "validationStatus": "VALID_DOG | VALID_CAT | NO_ANIMAL | UNCLEAR_OR_OBSTRUCTED | MULTIPLE_ANIMALS | INVALID_IMAGE",
  "detectedSpecies": "dog | cat | none | unknown",
  "animalVisibility": "clear | partial | obscured | none",
  "animalCount": 1,
  "imageSuitability": "suitable | unsuitable",
  "rejectionReason": ""
}
Return raw JSON only. No markdown fences.
`;

  const contents = [
    {
      role: 'user',
      parts: [
        { text: VALIDATION_PROMPT },
        {
          inlineData: {
            data: cleanBase64,
            mimeType: mimeType || 'image/jpeg',
          },
        },
      ],
    },
  ];

  const genConfig = {
    temperature: 0,
    maxOutputTokens: 320,
    responseMimeType: 'application/json',
    thinkingBudget: 0,
  };

  try {
    const text = await callGeminiWithFallback(contents, {
      timeoutMs: 10000,
      generationConfig: genConfig,
    });

    const parsed = parseGeminiValidationResponse(text);
    const result = {
      ...parsed,
      offline: false,
      errorCode: parsed.malformedResponse ? ERROR_TYPES.API_ERROR : null,
    };

    if (result.validated === true) {
      setCachedValidation(fingerprint, result);
    }

    return result;
  } catch (err) {
    const classified =
      err instanceof GeminiRequestError ? err : classifyException(err, { isOnline: null });
    console.warn(`Gemini pet validation unavailable (${classified.code}):`, classified.message);
    return {
      validated: false,
      isValid: false,
      offline: classified.code === ERROR_TYPES.NO_INTERNET,
      errorCode: classified.code,
      validationStatus: VALIDATION_STATUS.VALIDATION_FAILED,
      detectedSpecies: 'unknown',
      animalVisibility: 'none',
      animalCount: 0,
      imageSuitability: 'unsuitable',
      rejectionReason: getErrorMessage(classified.code, 'validation'),
      canRetry: true,
      malformedResponse: false,
    };
  }
}

export async function analyzePetCondition(
  base64Image,
  mimeType = 'image/jpeg',
  registeredPets = [],
  imageUri = null,
  options = {}
) {
  const allPets = Array.isArray(registeredPets) ? registeredPets : [];
  const yoloRunner = options.yoloRunner || runLocalYoloScan;
  const visionFallbackRunner = options.visionFallbackRunner || detectSymptomsWithGeminiVision;
  const descriptionGenerator = options.descriptionGenerator || generateTextDescriptionFromLocalFindings;
  const petIdentifier = options.petIdentifier || visuallyIdentifyPet;
  const identityPhoto = options.identityPhoto && options.identityPhoto.base64 ? options.identityPhoto : null;
  const hasIdentityPhoto = Boolean(identityPhoto);

  const validation = await validatePetImageWithGemini(base64Image, mimeType, {
    forceRevalidate: Boolean(options.forceRevalidate),
  });

  let identityValidation = null;
  if (hasIdentityPhoto) {
    identityValidation = await validatePetImageWithGemini(
      identityPhoto.base64,
      identityPhoto.mimeType || 'image/jpeg',
      { forceRevalidate: Boolean(options.forceRevalidate) }
    );
  }

  let matchedPet = null;
  let matchConfidence = null;
  let matchReasoning = null;
  let matchCandidates = [];
  let needsPetConfirmation = false;
  let confirmationReason = null;
  let identityEvidence = null;
  let detectedSpecies = null;
  let speciesVerified = false;

  if (options.selectedPet) {
    if (hasIdentityPhoto) {
      const identityCheck = verifyRegisteredPetSpecies(identityValidation, options.selectedPet);
      if (!identityCheck.matched) {
        return {
          status: identityCheck.status,
          isValidPet: false,
          failedStep: 'identity',
          validationStatus: identityCheck.validationStatus,
          detectedSpecies: identityValidation.detectedSpecies || 'unknown',
          expectedSpecies: identityCheck.expectedSpecies || null,
          animalVisibility: identityValidation.animalVisibility || 'none',
          animalCount: identityValidation.animalCount ?? 0,
          imageSuitability: identityValidation.imageSuitability || 'unsuitable',
          validationReason: `Step 1 (Photo of Your Pet): ${identityCheck.reason}`,
          canRetry: Boolean(identityCheck.canRetry),
          errorCode: identityValidation.errorCode || null,
          validation: identityValidation,
        };
      }
    }

    const speciesCheck = verifyRegisteredPetSpecies(validation, options.selectedPet);
    if (!speciesCheck.matched) {
      return {
        status: speciesCheck.status,
        isValidPet: false,
        failedStep: hasIdentityPhoto ? 'clinical' : null,
        validationStatus: speciesCheck.validationStatus,
        detectedSpecies: validation.detectedSpecies || 'unknown',
        expectedSpecies: speciesCheck.expectedSpecies || null,
        animalVisibility: validation.animalVisibility || 'none',
        animalCount: validation.animalCount ?? 0,
        imageSuitability: validation.imageSuitability || 'unsuitable',
        validationReason: hasIdentityPhoto
          ? `Step 2 (Clinical Photo): ${speciesCheck.reason}`
          : speciesCheck.reason,
        canRetry: Boolean(speciesCheck.canRetry),
        errorCode: validation.errorCode || null,
        validation,
      };
    }
    matchedPet = options.selectedPet;
    detectedSpecies = speciesCheck.detectedSpecies;
    speciesVerified = Boolean(speciesCheck.speciesVerified);
  } else {
    let identitySpecies = null;
    if (hasIdentityPhoto) {
      const identityCheck = verifyRegisteredPetSpecies(identityValidation, null);
      if (!identityCheck.matched) {
        return {
          status: identityCheck.status,
          isValidPet: false,
          failedStep: 'identity',
          validationStatus: identityCheck.validationStatus,
          detectedSpecies: identityValidation.detectedSpecies || 'unknown',
          expectedSpecies: identityCheck.expectedSpecies || null,
          animalVisibility: identityValidation.animalVisibility || 'none',
          animalCount: identityValidation.animalCount ?? 0,
          imageSuitability: identityValidation.imageSuitability || 'unsuitable',
          validationReason: `Step 1 (Photo of Your Pet): ${identityCheck.reason}`,
          canRetry: Boolean(identityCheck.canRetry),
          errorCode: identityValidation.errorCode || null,
          validation: identityValidation,
        };
      }
      identitySpecies = identityCheck.detectedSpecies;
    }

    const baseCheck = verifyRegisteredPetSpecies(validation, null);
    if (!baseCheck.matched) {
      return {
        status: baseCheck.status,
        isValidPet: false,
        failedStep: hasIdentityPhoto ? 'clinical' : null,
        validationStatus: baseCheck.validationStatus,
        detectedSpecies: validation.detectedSpecies || 'unknown',
        expectedSpecies: baseCheck.expectedSpecies || null,
        animalVisibility: validation.animalVisibility || 'none',
        animalCount: validation.animalCount ?? 0,
        imageSuitability: validation.imageSuitability || 'unsuitable',
        validationReason: hasIdentityPhoto
          ? `Step 2 (Clinical Photo): ${baseCheck.reason}`
          : baseCheck.reason,
        canRetry: Boolean(baseCheck.canRetry),
        errorCode: validation.errorCode || null,
        validation,
      };
    }

    if (hasIdentityPhoto && identitySpecies && identitySpecies !== baseCheck.detectedSpecies) {
      return {
        status: 'species_mismatch',
        isValidPet: false,
        failedStep: 'mismatch',
        validationStatus: VALIDATION_STATUS.SPECIES_MISMATCH,
        detectedSpecies: baseCheck.detectedSpecies,
        expectedSpecies: identitySpecies,
        animalVisibility: validation.animalVisibility || 'none',
        animalCount: validation.animalCount ?? 1,
        imageSuitability: validation.imageSuitability || 'suitable',
        validationReason: `Photo mismatch: Step 1 shows a ${identitySpecies}, while Step 2 shows a ${baseCheck.detectedSpecies}. Please make sure both photos are of the same pet.`,
        canRetry: false,
        errorCode: null,
        validation,
      };
    }

    detectedSpecies = baseCheck.detectedSpecies;
    const matchingSpeciesPets = allPets.filter(
      (p) => normalizePetSpecies(p?.species) === detectedSpecies
    );

    if (allPets.length > 0 && matchingSpeciesPets.length === 0) {
      return {
        status: 'species_mismatch',
        isValidPet: false,
        validationStatus: VALIDATION_STATUS.SPECIES_MISMATCH,
        detectedSpecies,
        expectedSpecies: normalizePetSpecies(allPets[0]?.species) || null,
        animalVisibility: validation.animalVisibility || 'none',
        animalCount: validation.animalCount ?? 1,
        imageSuitability: validation.imageSuitability || 'suitable',
        validationReason: `Species mismatch: The uploaded photo shows a ${detectedSpecies}, which does not match any of your registered pets. Please upload a photo of your registered pet or add a ${detectedSpecies} profile first.`,
        canRetry: false,
        errorCode: null,
        validation,
      };
    } else if (matchingSpeciesPets.length === 1) {
      matchedPet = matchingSpeciesPets[0];
      matchConfidence = 98;
      matchReasoning = `Only registered ${detectedSpecies} (${matchingSpeciesPets[0].name}).`;
      speciesVerified = true;
    } else if (matchingSpeciesPets.length > 1) {
      const idSourceBase64 = hasIdentityPhoto ? identityPhoto.base64 : base64Image;
      const idSourceMime = hasIdentityPhoto ? (identityPhoto.mimeType || 'image/jpeg') : mimeType;
      const idResult = await petIdentifier(idSourceBase64, idSourceMime, matchingSpeciesPets, {
        isDedicatedIdPhoto: hasIdentityPhoto,
      });
      matchedPet = matchingSpeciesPets.find((p) => p.id === idResult?.matchedPetId) || null;
      matchConfidence = idResult?.matchConfidence ?? null;
      matchReasoning = idResult?.reasoning || null;
      matchCandidates = Array.isArray(idResult?.candidates) ? idResult.candidates : [];
      needsPetConfirmation = !matchedPet || Boolean(idResult?.needsConfirmation);
      confirmationReason = idResult?.confirmationReason || null;
      identityEvidence = idResult?.identityEvidence || null;
      speciesVerified = true;
    }
  }

  const petMatch = {
    matchedPetId: matchedPet ? matchedPet.id : null,
    matchedPetName: matchedPet ? matchedPet.name : 'your pet',
    matchConfidence,
    matchReasoning,
    speciesVerified,
    validatedSpecies: detectedSpecies,
  };

  const identityFields = {
    matchCandidates,
    needsPetConfirmation,
    confirmationReason,
    identityEvidence,
    captureMode: hasIdentityPhoto ? 'dual_step' : 'single_step',
    dualStepVerified: hasIdentityPhoto,
  };

  const targetPetName = needsPetConfirmation ? 'your pet' : petMatch.matchedPetName;
  const descriptionPetMatch = needsPetConfirmation
    ? { ...petMatch, matchedPetName: 'your pet' }
    : petMatch;
  const targetPetsList = matchedPet && !needsPetConfirmation ? [matchedPet] : [];

  const localYoloResult = await yoloRunner(base64Image, mimeType, targetPetsList, imageUri);
  const screeningResult =
    localYoloResult ||
    (await visionFallbackRunner(base64Image, mimeType, targetPetsList));

  if (!screeningResult) {
    return {
      status: 'validation_failed',
      isValidPet: false,
      validationStatus: VALIDATION_STATUS.VALIDATION_FAILED,
      detectedSpecies: detectedSpecies || validation.detectedSpecies || 'unknown',
      animalVisibility: validation.animalVisibility || 'none',
      animalCount: validation.animalCount ?? 0,
      imageSuitability: validation.imageSuitability || 'suitable',
      validationReason:
        'Visual symptom screening could not complete on this device right now. Please check your internet connection and try again.',
      canRetry: true,
      errorCode: ERROR_TYPES.API_ERROR,
      validation,
    };
  }

  const annotatedLocal = {
    ...screeningResult,
    matchedPetId: petMatch.matchedPetId,
    matchedPetName: targetPetName,
    matchConfidence: petMatch.matchConfidence ?? null,
    matchReasoning: petMatch.matchReasoning || null,
    validatedSpecies: detectedSpecies,
    speciesVerified,
    validation,
  };

  const finalResult = await descriptionGenerator(annotatedLocal, descriptionPetMatch);
  return {
    ...finalResult,
    matchedPetId: petMatch.matchedPetId,
    matchedPetName: petMatch.matchedPetName,
    validatedSpecies: detectedSpecies,
    speciesVerified,
    validation,
    ...identityFields,
  };
}

/**
 * Fallback clinical visual screening using multimodal Gemini Vision when native
 * on-device YOLO NCNN inference is unavailable on the current platform/build.
 */
export async function detectSymptomsWithGeminiVision(
  base64Image,
  mimeType = 'image/jpeg',
  registeredPets = []
) {
  if (!base64Image || typeof base64Image !== 'string') {
    return null;
  }

  const allowedClassesList = BEST_PT_CLASSES.join(', ');
  const VISION_SCREENING_PROMPT = `
You are a veterinary clinical vision screening assistant.
Carefully inspect the attached pet photo for externally visible dermatological, ocular, oral, or physical abnormalities.

ALLOWED SYMPTOM CLASSES (use ONLY exact names from this list):
${allowedClassesList}

STRICT DIAGNOSTIC RULES:
1. Inspect the ACTUAL image closely. Do NOT invent, guess, or assume any symptom that is not clearly visible in the photo.
2. If the visible coat, fur, skin, eyes, ears, and mouth look healthy, normal, clean, and free of visible lesions, redness, scabs, hair loss patches, nodules, swelling, or discharge, set "hasVisibleAnomaly": false and "detections": [].
3. Normal healthy dark/pink skin pigment, normal coat markings, lighting shadows, collars, or blurry fur are NOT anomalies.
4. Only if a distinct clinical abnormality from the allowed list is clearly visible, set "hasVisibleAnomaly": true and list the observed detections with realistic confidence scores (0.45 to 0.95).

Respond ONLY with valid JSON:
{
  "hasVisibleAnomaly": true or false,
  "visualObservation": "Brief neutral summary of what is visible in the photo.",
  "detections": [
    {
      "class_name": "exact_class_from_allowed_list",
      "conf": 0.72
    }
  ]
}
Return raw JSON only.
`.trim();

  try {
    const cleanBase64 = base64Image.includes(',') ? base64Image.split(',')[1] : base64Image;
    const contents = [
      {
        role: 'user',
        parts: [
          { text: VISION_SCREENING_PROMPT },
          {
            inlineData: {
              mimeType: mimeType || 'image/jpeg',
              data: cleanBase64,
            },
          },
        ],
      },
    ];

    const text = await callGeminiWithFallback(contents, {
      timeoutMs: 22000,
      models: IDENTITY_MODEL_CHAIN,
      generationConfig: {
        temperature: 0,
        maxOutputTokens: 1200,
        responseMimeType: 'application/json',
        thinkingBudget: 256,
      },
    });

    const parsed = parseJsonObject(text);
    if (!parsed || typeof parsed.hasVisibleAnomaly !== 'boolean') {
      return null;
    }

    if (!parsed.hasVisibleAnomaly) {
      return buildAssessmentFromDetections([], registeredPets, {
        modelLabel: 'Cloud Clinical Vision Screening (Gemini)',
      });
    }

    const validClassIndex = new Map(BEST_PT_CLASSES.map((c, idx) => [c, idx]));
    const rawList = Array.isArray(parsed.detections) ? parsed.detections : [];
    const normalizedDetections = rawList
      .map((item, idx) => {
        const rawClass = String(item?.class_name || item?.className || '')
          .trim()
          .toLowerCase();
        if (!validClassIndex.has(rawClass)) return null;
        const numericConf = Number(item?.conf ?? item?.confidence);
        const boundedConf = Number.isFinite(numericConf)
          ? Math.min(0.96, Math.max(0.4, numericConf > 1 ? numericConf / 100 : numericConf))
          : 0.65;
        return {
          id: `vision_det_${idx}`,
          class_id: validClassIndex.get(rawClass),
          class_name: rawClass,
          conf: boundedConf,
        };
      })
      .filter(Boolean);

    return buildAssessmentFromDetections(normalizedDetections, registeredPets, {
      modelLabel: 'Cloud Clinical Vision Screening (Gemini)',
    });
  } catch (err) {
    const classified =
      err instanceof GeminiRequestError ? err : classifyException(err, { isOnline: null });
    console.warn(`Gemini clinical vision fallback failed (${classified.code}):`, classified.message);
    return null;
  }
}

async function generateTextDescriptionFromLocalFindings(localYoloResult, petMatch) {
  const targetPetName = petMatch.matchedPetName || localYoloResult.matchedPetName || 'the pet';
  const rawSymptoms = (localYoloResult.detectedSymptoms || [])
    .map((s) => (typeof s === 'string' ? s : s.class_name))
    .filter(Boolean);
  const symptomsList = rawSymptoms.join(', ') || 'None detected';
  const isHealthyResult =
    localYoloResult.urgencyLevel === 'Safe' ||
    localYoloResult.suspectedCondition === 'No Visible Anomaly Detected' ||
    rawSymptoms.length === 0;

  const alternativesList =
    (localYoloResult.alternatives || []).map((a) => `${a.condition} (${a.confidence}%)`).join(', ') || 'None';

  const DYNAMIC_PROMPT = isHealthyResult
    ? `
You are a Veterinary AI Assistant for PawsCura.
Write a warm, reassuring summary and preventive recommendation based SOLELY on the healthy screening findings below.

SCREENING FINDINGS:
- Target Pet: ${targetPetName}
- Result: No Visible Anomaly Detected (Safe / Normal visual presentation)
- Severity Score: 0%

CRITICAL RULES:
1. NEVER invent lesions, skin diseases, medications, or Elizabethan collars since no visible anomalies were detected.
2. "analysis": 2-3 clear sentences explaining that the photo for ${targetPetName} showed no visible external skin, fur, eye, or ear abnormalities above screening thresholds, along with gentle routine preventive care and a note to watch for non-visual signs (scratching, discomfort, behavioral changes).
3. "recommendedAction": 1-2 sentence preventive wellness directive.

Respond ONLY with valid JSON:
{
  "analysis": "Reassuring healthy-pet visual screening summary and routine preventive advice.",
  "recommendedAction": "1-2 sentence wellness directive."
}
Return raw JSON only.
`
    : `
You are a Veterinary AI Assistant for PawsCura.
Write a compassionate, clear health assessment Description and Recommended Action based SOLELY on the structured findings from our visual screening model below.

VISUAL AI ASSESSMENT FINDINGS:
- Target Pet: ${targetPetName}
- Detected Symptoms: ${symptomsList}
- Severity: ${localYoloResult.severityLevel} (${localYoloResult.severityScore}%)
- Urgency: ${localYoloResult.urgencyLevel}
- Primary Suspected Anomaly: ${localYoloResult.suspectedCondition} (${localYoloResult.confidence}%)
- Other Possible Anomalies: ${alternativesList}

CRITICAL RULES:
1. NEVER use the word "diagnosis". Use "suspected anomaly" or "preliminary finding".
2. "analysis": 3-4 sentence clinical description with: Observations of ${symptomsList}, practical home-care recommendations, and explicit WHAT TO AVOID (no human medications, prevent scratching/licking).
3. "recommendedAction": 1-2 sentence directive.

Respond ONLY with valid JSON:
{
  "analysis": "Clinical description with observations, recommendations, and what to avoid.",
  "recommendedAction": "1-2 sentence immediate directive."
}
Return raw JSON only.
`;

  try {
    const contents = [{ role: 'user', parts: [{ text: DYNAMIC_PROMPT }] }];
    const text = await callGeminiWithFallback(contents, {
      timeoutMs: 12000,
      generationConfig: {
        temperature: 0.3,
        maxOutputTokens: 512,
        responseMimeType: 'application/json',
        thinkingBudget: 0,
      },
    });

    const stripped = (text || '').replace(/```json/gi, '').replace(/```/g, '').trim();
    const jsonCandidate = stripped.match(/\{[\s\S]*\}/)?.[0] || stripped;
    const parsed = JSON.parse(jsonCandidate);

    const defaultAnalysis = isHealthyResult
      ? `Visual screening for ${targetPetName} found no visible skin lesions, hair loss, swellings, or surface abnormalities. Continue routine coat care and monitor for itching or behavior changes.`
      : `Preliminary assessment indicates suspected ${localYoloResult.suspectedCondition} based on detected symptoms (${symptomsList}) on ${targetPetName}. Recommendations: Keep clean and dry, avoid human topical medications, and prevent scratching.`;

    const defaultAction = isHealthyResult
      ? 'Continue regular grooming, nutrition, and routine veterinary wellness checks.'
      : 'Keep the area clean, prevent scratching, and schedule a veterinary evaluation if symptoms persist.';

    return {
      ...localYoloResult,
      matchedPetId: petMatch.matchedPetId || localYoloResult.matchedPetId,
      matchedPetName: targetPetName,
      matchConfidence: petMatch.matchConfidence || localYoloResult.matchConfidence,
      aiErrorCode: null,
      analysis: parsed.analysis || localYoloResult.analysis || defaultAnalysis,
      recommendedAction:
        parsed.recommendedAction || localYoloResult.recommendedAction || defaultAction,
    };
  } catch (err) {
    const classified =
      err instanceof GeminiRequestError ? err : classifyException(err, { isOnline: null });
    console.warn(`Gemini text generation failed (${classified.code}):`, classified.message);
    return {
      ...localYoloResult,
      matchedPetId: petMatch.matchedPetId || localYoloResult.matchedPetId,
      matchedPetName: targetPetName,
      matchConfidence: petMatch.matchConfidence || localYoloResult.matchConfidence,
      aiErrorCode: classified.code,
      analysis: getErrorMessage(classified.code, 'scan_description'),
      recommendedAction:
        localYoloResult.recommendedAction ||
        (isHealthyResult
          ? 'Continue regular grooming and monitor for any behavioral changes.'
          : 'Keep the affected area clean and dry, prevent self-trauma, and monitor closely.'),
    };
  }
}
