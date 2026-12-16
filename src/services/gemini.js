import {
  runLocalYoloScan,
  buildAssessmentFromDetections,
  fuseSymptomDetections,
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
  evaluatePerPhotoAudit,
  finalizeIdentificationRanking,
  formatBiometricProfile,
  getPetReferenceCandidates,
  resolvePhotoImageData,
  selectReferencePhotosForVerification,
  sortPhotosByIdentityValue,
} from './petIdentity.js';

const getGeminiApiKey = () => (process.env.EXPO_PUBLIC_GEMINI_API_KEY || '').trim();

const MODEL_CHAIN = [
  'gemini-flash-lite-latest',
  'gemini-3.5-flash-lite',
  'gemini-2.5-flash',
  'gemini-3-flash-preview',
];
// Stronger visual-reasoning chain reserved for biometric profiling & multi-pet identification.
const IDENTITY_MODEL_CHAIN = [
  'gemini-2.5-flash',
  'gemini-3-flash-preview',
  'gemini-3.5-flash-lite',
  'gemini-flash-lite-latest',
];
const MAX_TOTAL_ATTEMPTS = 5;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildModelGenConfig(model, baseConfig) {
  if (!baseConfig) return null;
  const cfg = { ...baseConfig };
  // thinkingConfig is needed on gemini-2.5-flash & gemini-3-flash-preview to avoid internal thinking truncation
  if (
    (model === 'gemini-2.5-flash' || model === 'gemini-3-flash-preview') &&
    cfg.thinkingBudget !== undefined
  ) {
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

async function callGeminiWithFallback(
  contents,
  { timeoutMs = 10000, generationConfig = null, systemInstruction = null, models = MODEL_CHAIN, returnMeta = false } = {}
) {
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
  let primaryServerRetried = false;

  for (let i = 0; i < models.length && attempts < MAX_TOTAL_ATTEMPTS; i++) {
    const model = models[i];
    attempts += 1;

    try {
      const text = await callGeminiRestSingle(model, contents, timeoutMs, generationConfig, systemInstruction);
      return returnMeta ? { text, model } : text;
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

      // Allow 1 brief retry on the primary model for transient 5xx high-demand spikes before falling back
      if (
        i === 0 &&
        !primaryServerRetried &&
        classified.code === ERROR_TYPES.SERVER_ERROR &&
        attempts < MAX_TOTAL_ATTEMPTS
      ) {
        primaryServerRetried = true;
        attempts += 1;
        await sleep(550);
        try {
          const retryText = await callGeminiRestSingle(model, contents, timeoutMs, generationConfig, systemInstruction);
          return returnMeta ? { text: retryText, model } : retryText;
        } catch (primaryRetryErr) {
          lastErr =
            primaryRetryErr instanceof GeminiRequestError
              ? primaryRetryErr
              : classifyException(primaryRetryErr, { isOnline: true, model });
        }
      }

      const hasMoreModels = i < models.length - 1 && attempts < MAX_TOTAL_ATTEMPTS;
      if (hasMoreModels) {
        if (lastErr.code === ERROR_TYPES.SERVER_ERROR || lastErr.code === ERROR_TYPES.TIMEOUT) {
          await sleep(350);
        }
        continue;
      }

      // On final model, allow at most one brief retry for transient 5xx/timeout within attempt budget
      if (
        attempts < MAX_TOTAL_ATTEMPTS &&
        (lastErr.code === ERROR_TYPES.SERVER_ERROR || lastErr.code === ERROR_TYPES.TIMEOUT)
      ) {
        attempts += 1;
        await sleep(450);
        try {
          const finalText = await callGeminiRestSingle(model, contents, timeoutMs, generationConfig, systemInstruction);
          return returnMeta ? { text: finalText, model } : finalText;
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
The attached labeled photos show ONE registered pet from multiple angles (front face, left/right side face, left/right side body, back, chest).
Your job is to extract exact fur undertones, coat texture, markings, and micro-features that distinguish THIS individual pet from another pet of the exact same breed and general color.
Ignore temporary background, lighting, or clinic surfaces. Collars/harnesses/tags may be listed under otherIdentifiers.
DO NOT diagnose diseases.

Respond ONLY with raw JSON:
{
  "coatColors": ["exact primary, secondary, and undertone fur shades, e.g. 'warm golden-cream with pale cream belly' or 'chocolate brown with tan eyebrows'"],
  "coatPattern": "solid | bicolor | tricolor | tabby | brindle | merle | spotted | tuxedo | calico | tortoiseshell | pointed | shaded | other (describe exact boundaries)",
  "coatLength": "short | medium | long | wire | curly | hairless",
  "coatTexture": "straight/sleek | fluffy/plush | wavy | tight curls | coarse/wiry, plus grooming cut around face/ears/paws",
  "distinctiveMarkings": ["precise anatomical location, size, shape, and color of patches, forehead blazes, socks, freckling, ticking, spots, scars, or asymmetrical tinting"],
  "facialMarkings": "muzzle shape & color, facial mask or cream/dark rings, eye-rim pigment, tear-stain tinting, whisker pad / beard coloration",
  "earDetails": "ear shape (erect/folded/drop/rose) + exact color vs head color, darker ear tips or shading, feathering/fur length",
  "eyeAndNoseDetails": "eye color/darkness (or heterochromia) + nose leather pigment (solid black, liver brown, pink-spotted/snow nose, butterfly nose)",
  "bodyMarkingsBySide": {
    "leftSide": "distinct fur markings, shading, spots, or patch edges visible on the left flank/shoulder/leg, PLUS any head, crown, ear, nape, or neck/collar markings visible in the left-side photo",
    "rightSide": "distinct fur markings, shading, spots, or patch edges visible on the right flank/shoulder/leg, PLUS any head, crown, ear, nape, or neck/collar markings visible in the right-side photo",
    "back": "dorsal stripe, saddle shading, spine color gradient, or spots along the back, PLUS any head, crown, ear, nape, or neck/collar markings visible in the back photo",
    "chest": "chest bib/star/blaze shape, throat coloration, and underbody fur shade"
  },
  "legsAndPaws": {
    "frontLeft": "fur color of upper/lower front-left leg, sock/glove/mitten height, leg stripe bands or spots, color boundary position",
    "frontRight": "same for front-right leg",
    "hindLeft": "same for hind-left leg, including hock/heel color and back-of-leg stripe ('tabby boot') if any",
    "hindRight": "same for hind-right leg",
    "pawPadsAndClaws": "toe fur color, toe-tuft color, pad pigment (pink/black/mottled), claw color (white/black)"
  },
  "bodyBuild": "small/medium/large, slim/stocky/muscular, leg proportions",
  "tailType": "length, carriage, curl, and tip/underside coloration",
  "otherIdentifiers": ["collar color/pattern, tags, notched ear, freckles on nose/muzzle, dewclaws, etc."],
  "summary": "One detailed sentence focusing strictly on what distinguishes this specific pet from another pet of the same breed."
}
Use "unknown" only when an area is genuinely not visible in any attached photo.
`;

// Builds a structured visual fingerprint for a registered pet from its reference photos.
export async function extractPetBiometricProfile(referencePhotos = [], petMeta = {}) {
  if (!getGeminiApiKey()) return null;

  const sourcePhotos =
    Array.isArray(referencePhotos) && referencePhotos.length > 0
      ? sortPhotosByIdentityValue(referencePhotos)
      : getPetReferenceCandidates(petMeta);
  const ordered = sourcePhotos.slice(0, 7);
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
      timeoutMs: 30000,
      generationConfig: {
        temperature: 0,
        responseMimeType: 'application/json',
        maxOutputTokens: 1600,
        thinkingBudget: 512,
      },
    });
    const parsed = parseJsonObject(text);
    return {
      ...parsed,
      sourcePhotoCount: resolved.length,
      version: IDENTITY_CONFIG.BIOMETRIC_PROFILE_VERSION,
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
Compare EVERY visible detail in the scan photo (fur undertones, coat texture/curl, asymmetrical markings, forehead blaze, muzzle color, ear shading/tips, eye & nose leather pigment, side/chest/back patches, collar) against each candidate's biometric description.
Score how likely each candidate is the pet in the photo (0-100). Heavily penalize concrete contradictions in coat undertone, ear shading, nose/eye pigment, fur texture, or marking placement.
If the photo is a close-up with very few identifying traits, keep scores close together rather than guessing.
DO NOT diagnose diseases.

CANDIDATES:
${block}

Respond ONLY with raw JSON:
{
  "visibleTraits": "short description of exact fur undertones, markings, texture, and pigment visible in the scan",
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

const ANGLE_LABELS = {
  front: 'front (Front Face)',
  left_face: 'left_face (Left Side Face)',
  right_face: 'right_face (Right Side Face)',
  left_side: 'left_side (Left Side Body)',
  right_side: 'right_side (Right Side Body)',
  back: 'back (Back / Top View)',
  chest: 'chest (Chest & Markings)',
};

function formatAngleLabel(angle) {
  const key = String(angle || 'unknown').trim().toLowerCase();
  return ANGLE_LABELS[key] || String(angle || 'unknown');
}

// Stage 2 (Pass 1): contrastive visual verification against all labeled reference photos of the shortlist.
async function verifyCandidatesVisually(
  base64Image,
  mimeType,
  shortlist,
  { isDedicatedIdPhoto = false } = {}
) {
  const parts = [];
  const candidateLines = [];

  const perPetLimit = IDENTITY_CONFIG.MAX_REFERENCE_PHOTOS_PER_PET;
  const pass1ThumbSize = shortlist.length >= 3 ? 512 : IDENTITY_CONFIG.THUMBNAIL_SIZE;

  const selectedPerPet = shortlist.map((pet) =>
    selectReferencePhotosForVerification(pet, perPetLimit, { isDedicatedIdPhoto })
  );

  const photoSets = await Promise.all(
    selectedPerPet.map(async (ordered) => {
      const images = await Promise.all(
        ordered.map((p) => resolvePhotoImageData(p, { thumbSize: pass1ThumbSize }))
      );
      return images
        .map((img, idx) => (img ? { ...img, angle: ordered[idx]?.angle || 'unknown' } : null))
        .filter(Boolean);
    })
  );

  const expectedCounts = selectedPerPet.map((ordered) => ordered.length);
  const loadedCounts = photoSets.map((s) => s.length);
  const missingAnglesByPet = selectedPerPet.map((ordered, idx) => {
    const loadedAngleSet = new Set(photoSets[idx].map((p) => String(p.angle || '').toLowerCase()));
    return ordered
      .map((p) => p?.angle || 'unknown')
      .filter((a) => !loadedAngleSet.has(String(a).toLowerCase()));
  });

  const totalLoaded = loadedCounts.reduce((acc, n) => acc + n, 0);
  if (totalLoaded === 0) {
    return {
      noReferencePhotosAtAll: true,
      missingReferenceCoverage: true,
      expectedCounts,
      loadedCounts,
      missingAnglesByPet,
      ranking: [],
    };
  }
  const missingReferenceCoverage = loadedCounts.some((c, idx) => c === 0 || c < expectedCounts[idx]);

  shortlist.forEach((pet, idx) => {
    const attachedAngles = photoSets[idx].map((p) => formatAngleLabel(p.angle)).join(', ') || 'none';
    candidateLines.push(
      `[Candidate #${idx + 1}] ID: "${pet.id}", Name: "${pet.name}", ${describeCandidateMeta(pet)}\n  Biometrics: ${formatBiometricProfile(pet.biometricProfile)}\n  Reference photos attached: ${photoSets[idx].length}/${expectedCounts[idx]} (Angles: ${attachedAngles})`
    );
  });

  const sourceHint = isDedicatedIdPhoto
    ? 'The input image is a dedicated PET IDENTIFICATION PHOTO (face/head/body). Verify facial markings, ear shading, nose pigment, eye spacing/color, and fur texture closely. Set "identityEvidence" to "weak" only if the face/body is heavily obscured, dark, or cropped too close.'
    : 'CRITICAL CROSS-PART & INCIDENTAL-ANATOMY HINT: The scan may show ANY body region — head, neck, nape, ears, back, flank, legs, paws, or tail — and side/back body photos (right_side, left_side, back, chest) frequently capture the head, crown, ears, and neck too! Inspect EVERY attached photo of EVERY candidate and actively match/disprove across all visible anatomy.';

  const prompt = `
You are a strict Forensic Pet Visual Identification Analyst for PawsCura.
Your default assumption is UNREGISTERED / NO MATCH until concrete, contradiction-free visual evidence proves an EXACT individual match to one of the registered candidates below.
Verify whether the ${isDedicatedIdPhoto ? 'PET IDENTIFICATION PHOTO' : 'SCAN PHOTO'} is an EXACT individual match to a candidate OR an UNREGISTERED/different pet that must NOT be recorded under any candidate.

EVIDENCE-FIRST ANALYSIS PROTOCOL (complete each step objectively before scoring):
STEP 1 — AUDIT THE SCAN PHOTO ALONE ("scanRegion" & "scanVisualAudit"):
Examine ONLY the scan photo first. Describe exact fur colors & undertones, whether light or dark fur dominates the visible region, exact patch shapes and boundaries (e.g., isolated dark oval/spade spot surrounded by white vs continuous white collar band across dark tabby back, white V-wedge cutting into crown vs solid dark tabby crown), stripe width/spacing, paw/sock markings, tail rings/tip, fur length/texture, ear backs/tips, muzzle/eye/nose pigment, and collar/tags.

STEP 2 — AUDIT EVERY ATTACHED ANGLE OF EVERY CANDIDATE ALONE ("candidateVisualAudits"):
ALL-PHOTOS / INCIDENTAL-ANATOMY RULE: Never ignore body photos (right_side, left_side, back, chest) when the scan shows a head, ears, crown, or neck (or vice versa), because side-body photos frequently show the neck, nape, ears, and head too! Inspect EVERY attached photo of EVERY candidate individually and list what anatomy and markings are visible in each angle in "angleFindings".
Note that a candidate with "Reference photos attached: 0" cannot be visually verified cleanly.

STEP 2b — REGION-FOCUSED MATCHING ("regionMatching"):
First name the exact anatomical region in the scan (e.g., front leg, hind leg, paw, tail, flank, neck, face). Then for EACH candidate, list which attached angles ALSO show that same region (legs and paws are usually visible in left_side, right_side, front, chest and back photos; tails in back/side photos) and compare ONLY region-specific traits:
- LEGS/PAWS: leg fur color vs body color, sock/glove/mitten height and edge shape, leg stripe bands (count, thickness, spacing), spots, hock/back-of-leg stripe, toe fur color, pad pigment (pink/black/mottled), claw color, fur length on legs.
- TAIL: ring count/spacing, tip color, underside color, fluffiness.
- NECK/HEAD: collar band vs isolated patches, crown wedge, ear colors.
A trait that clearly differs on the same region (e.g., white sock vs solid tabby leg, pink pads vs black pads) is a HARD contradiction for that candidate. When several candidates share the same coat color, these region-specific traits decide the winner.

STEP 3 — SKEPTICAL GEOMETRIC COMPARISON ("geometricComparison"):
Compare the SAME anatomical regions whenever visible across ANY angle (e.g., neck/head visible in right_side or left_side vs neck/head in scan, crown between the ears, nape/neck, shoulders, upper back, flanks, paws, tail) AND cross-body patterns.
Check rigorously for COLOR-INVERSION or GEOMETRIC LAYOUT CONFLICTS:
- Sharing the same general colors (e.g., both brown tabby and white) is NOT a match if their spatial layout/proportions conflict (e.g., an unbroken white collar band across a solid dark tabby back/crown vs a mostly white neck with an isolated dark spot and a white wedge dividing the crown).
- If ANY single photo angle of a candidate contradicts the scan, treat it as a HARD contradiction ("isRegisteredMatch": false, "matchQuality": "no_match", confidence <= 35).

STEP 4 — SCORE & DECIDE ("ranking", "identityEvidence", "isRegisteredMatch", "matchQuality"):
CRITICAL ACCURACY RULES:
1. NEVER force a match just because a candidate shares the same species, breed, or general color palette, or is the "closest" / only registered pet. If ANY visible coat color, patch/blaze geometry, crown/neck/back layout, stripe/spot placement, or ear/nose/paw trait in ANY angle conflicts with ALL candidates, set "isRegisteredMatch": false, "matchQuality": "no_match", give all candidates confidence <= 35, and state the exact geometric mismatch in "unregisteredReason".
2. FEATURELESS CLOSE-UP RULE: If the scan is a close-up of a neck, belly, bare skin, or plain solid/monochrome fur patch without clear facial anatomy, collar/tag, or unmistakable multi-color stripes/spots/markings, you MUST set "scanRegion": "close_up", "identityEvidence": "weak", "matchQuality": "possible_match", and keep confidence <= 60 (NEVER set "exact_match").
3. CROSS-BODY-PART RECOGNITION: If the scan shows a different body area (e.g., tail + feet/legs/flank) that displays the same distinctive multi-feature fur pattern (distinct tabby stripes, bi/tri-color markings, socks, spots, tail rings) as a candidate with ZERO contradicting traits across ALL attached photos and consistent geometry, set "isRegisteredMatch": true, "identityEvidence": "strong", "matchQuality": "exact_match", confidence >= 85.
4. EXACT MATCH THRESHOLD: Set "isRegisteredMatch": true, "identityEvidence": "strong", "matchQuality": "exact_match" (confidence 85–98) ONLY when distinctive markings and spatial geometry match clearly with zero contradicting traits across ALL attached reference angles. If traits look merely close, blurry, or ambiguous between lookalikes, set "isRegisteredMatch": false, "matchQuality": "possible_match" (confidence 50–74) so the owner confirms safely.
${sourceHint}
DO NOT diagnose diseases.

CANDIDATES (${shortlist.length} registered):
${candidateLines.join('\n')}

Respond ONLY with raw JSON using this exact field order (evidence before verdict):
{
  "scanRegion": "full_body | face | partial_body | tail_or_limbs | close_up",
  "scanVisualAudit": "concrete colors, light/dark dominance, exact patch shapes/boundaries, stripes, crown/neck/back/paw/tail/ear details visible in the scan photo alone",
  "candidateVisualAudits": [
    {
      "petId": "candidate ID",
      "angleFindings": [
        {
          "angle": "exact angle ID from attached photo label",
          "visibleAnatomyAndMarkings": "every visible body part (including incidental head/crown/ears/neck in side/body photos) and exact markings/colors seen in this angle"
        }
      ],
      "referenceVisualAudit": "overall synthesis of markings across all attached angles of this candidate"
    }
  ],
  "regionMatching": [
    {
      "petId": "candidate ID",
      "scanRegion": "exact region in scan (e.g. hind left leg + paw)",
      "anglesShowingRegion": ["angle IDs that show the same region"],
      "regionTraitComparison": "sock height, leg stripes, toe/pad/claw color, fur color & length on that region compared to this candidate"
    }
  ],
  "geometricComparison": "strict anatomical & spatial comparison between scan and candidates across all angles, explicitly calling out any color-inversion or patch-geometry contradictions",
  "ranking": [
    {
      "petId": "candidate ID",
      "matchingTraits": "specific markings, fur stripes, undertones, or anatomical traits matching this candidate, or none",
      "contradictingTraits": "specific markings, patch geometry, color inversion, or coat/anatomical traits conflicting with this candidate in any angle, or none",
      "confidence": 0,
      "reasoning": "1 short sentence weighing matching and contradicting traits"
    }
  ],
  "identityEvidence": "weak | moderate | strong",
  "isRegisteredMatch": false,
  "matchQuality": "no_match | poor_match | possible_match | exact_match",
  "unregisteredReason": "1 short sentence explaining the exact visual mismatch when isRegisteredMatch is false, or null if isRegisteredMatch is true"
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
      parts.push({ text: `[Candidate #${idx + 1} | ID: ${pet.id} | Name: ${pet.name} | Angle: ${formatAngleLabel(img.angle)}]` });
      parts.push({ inlineData: { data: img.data, mimeType: img.mimeType } });
    });
  });

  const { text, model } = await callGeminiWithFallback([{ role: 'user', parts }], {
    models: IDENTITY_MODEL_CHAIN,
    timeoutMs: 35000,
    returnMeta: true,
    generationConfig: {
      temperature: 0,
      responseMimeType: 'application/json',
      maxOutputTokens: 3200,
      thinkingBudget: 1024,
    },
  });
  const parsed = parseJsonObject(text);
  return {
    ...parsed,
    missingReferenceCoverage,
    expectedCounts,
    loadedCounts,
    missingAnglesByPet,
    photoSets,
    pass1ThumbSize,
    modelUsed: model,
  };
}

// Stage 2 (Pass 2): skeptical adversarial audit across EVERY attached reference angle of the proposed winner.
async function auditCandidateMatchAcrossAllPhotos(
  base64Image,
  mimeType,
  candidatePet,
  candidatePhotos,
  { isDedicatedIdPhoto = false, pass1ThumbSize = IDENTITY_CONFIG.THUMBNAIL_SIZE } = {}
) {
  if (!candidatePet) return null;

  const selected = selectReferencePhotosForVerification(
    candidatePet,
    IDENTITY_CONFIG.MAX_REFERENCE_PHOTOS_PER_PET,
    { isDedicatedIdPhoto }
  );
  const expectedCount = selected.length;
  if (expectedCount === 0) return null;

  let winnerPhotos = Array.isArray(candidatePhotos) ? candidatePhotos : [];
  if (pass1ThumbSize < IDENTITY_CONFIG.THUMBNAIL_SIZE || winnerPhotos.length < expectedCount) {
    const resolved = await Promise.all(
      selected.map((p) => resolvePhotoImageData(p, { thumbSize: IDENTITY_CONFIG.THUMBNAIL_SIZE }))
    );
    winnerPhotos = resolved
      .map((img, idx) => (img ? { ...img, angle: selected[idx]?.angle || 'unknown' } : null))
      .filter(Boolean);
  }

  if (winnerPhotos.length === 0 || winnerPhotos.length < expectedCount) {
    return null;
  }

  const attachedAngles = winnerPhotos.map((p) => p.angle);
  const angleListText = winnerPhotos.map((p) => formatAngleLabel(p.angle)).join(', ');

  const prompt = `
You are an Adversarial Forensic Auditor for PawsCura.
A previous pass proposed that the ${isDedicatedIdPhoto ? 'PET IDENTIFICATION PHOTO' : 'SCAN PHOTO'} might belong to registered candidate "${candidatePet.name}" (ID: "${candidatePet.id}").
Your job is to TRY TO DISPROVE that match by checking EVERY SINGLE attached reference photo angle one by one.

CRITICAL INSTRUCTIONS:
1. You MUST produce one entry in "perPhotoAudit" for EVERY attached reference angle (${winnerPhotos.length} photos: ${angleListText}).
2. NEVER assume a side-body or back photo (like right_side, left_side, back, chest) is irrelevant when the scan shows the head, crown, ears, or neck — side-body photos (especially right_side and left_side) and back photos very often show the neck, nape, ears, and head too! Look closely at the neck, head, crown, ears, shoulders, back, flanks, tail, and coat pattern in EVERY attached photo.
3. For each attached photo, determine:
   - What body parts & incidental anatomy are visible in that photo ("visibleBodyParts").
   - Whether ANY anatomical region or distinctive pattern overlaps with what is visible in the scan ("overlapsScanRegion": true or false).
   - How the exact marking geometry, light/dark color proportions, patch boundaries, crown/nape/collar layout, or stripes compare ("regionComparison").
   - "verdict":
     * "contradicts" — if there is ANY geometric, patch-shape, color-inversion, crown/neck/collar layout, or marking conflict between that reference photo and the scan.
     * "consistent" — if the overlapping region clearly matches the scan's exact markings/geometry with ZERO contradictions.
     * "not_comparable" — ONLY if that reference photo genuinely does not show the scanned anatomical region AND has no shared continuous coat markings to compare.
4. ANY single photo angle with "verdict": "contradicts" DISPROVES the match: set "anyAngleContradicts": true, list the conflicting angle(s) in "contradictingAngles", explain clearly in "contradictionReason", set "sameIndividualConfirmed": false, and keep "confidence" <= 35.
5. Set "sameIndividualConfirmed": true and "confidence" >= 85 ONLY if ZERO angles contradict AND at least one overlapping angle is "consistent" with unmistakable individual markings.
6. REGION-SPECIFIC CHECKLIST: if the scan shows a leg or paw, compare leg fur color, sock/glove height and edge, leg stripe bands, toe fur, pad pigment and claw color against the legs visible in EVERY attached photo (side, front, chest, back). If the scan shows a tail, compare rings, tip and underside color. If it shows the neck/head, compare collar/crown/ear layout. Any mismatch on the same region = "contradicts".

CANDIDATE PROFILE:
ID: "${candidatePet.id}", Name: "${candidatePet.name}", ${describeCandidateMeta(candidatePet)}
Biometrics: ${formatBiometricProfile(candidatePet.biometricProfile)}

Respond ONLY with raw JSON using this exact field order:
{
  "scanAnatomicalRegion": "anatomical region(s) and orientation visible in the scan photo",
  "scanKeyMarkings": "exact patch shapes, light vs dark fur layout, collar/crown/neck/back/tail/face markings seen in the scan",
  "perPhotoAudit": [
    {
      "angle": "exact angle ID (${attachedAngles.join(' | ')})",
      "visibleBodyParts": "every body part visible in this reference photo, including incidental head/crown/ears/neck in side/back photos",
      "overlapsScanRegion": false,
      "regionComparison": "concrete comparison of overlapping anatomy/markings or note why no overlap exists",
      "verdict": "consistent | contradicts | not_comparable"
    }
  ],
  "anyAngleContradicts": false,
  "contradictingAngles": [],
  "contradictionReason": null,
  "consistentOverlappingAngles": [],
  "sameIndividualConfirmed": false,
  "confidence": 0
}
`;

  const parts = [
    { text: prompt },
    {
      text: isDedicatedIdPhoto
        ? '[PET IDENTIFICATION PHOTO - verify against every angle below]'
        : '[SCAN PHOTO - verify against every angle below]',
    },
    { inlineData: { data: base64Image, mimeType: mimeType || 'image/jpeg' } },
  ];
  winnerPhotos.forEach((img) => {
    parts.push({ text: `[Candidate "${candidatePet.name}" | Angle: ${formatAngleLabel(img.angle)}]` });
    parts.push({ inlineData: { data: img.data, mimeType: img.mimeType } });
  });

  const { text, model } = await callGeminiWithFallback([{ role: 'user', parts }], {
    models: IDENTITY_MODEL_CHAIN,
    timeoutMs: 35000,
    returnMeta: true,
    generationConfig: {
      temperature: 0,
      responseMimeType: 'application/json',
      maxOutputTokens: 2800,
      thinkingBudget: 1024,
    },
  });
  const parsed = parseJsonObject(text);
  return {
    audit: parsed,
    expectedAngles: attachedAngles,
    modelUsed: model,
  };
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

  if (!getGeminiApiKey() || !base64Image) {
    // Never silently assign to a pet — ask the user instead.
    return finalizeIdentificationRanking([], candidates, { stage: 'unavailable' });
  }

  let shortlist = candidates;
  let stage = candidates.length === 1 ? 'single_candidate_visual_verification' : 'visual_verification';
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
    let result = finalizeIdentificationRanking(verification?.ranking, candidates, {
      identityEvidence: verification?.identityEvidence || null,
      matchQuality: verification?.matchQuality || null,
      scanRegion: verification?.scanRegion || null,
      isRegisteredMatch:
        typeof verification?.isRegisteredMatch === 'boolean' ? verification.isRegisteredMatch : null,
      unregisteredReason: verification?.unregisteredReason || null,
      missingReferenceCoverage: Boolean(verification?.missingReferenceCoverage),
      stage,
    });

    let pass2Status = 'skipped';
    let pass2ContradictingAngles = [];

    // Run Pass 2 skeptical per-angle audit whenever Pass 1 proposes auto-recording
    if (!result.needsConfirmation && result.matchedPetId) {
      const winnerIdx = shortlist.findIndex((p) => p.id === result.matchedPetId);
      const winnerPet = winnerIdx >= 0 ? shortlist[winnerIdx] : null;
      const winnerPhotos = winnerIdx >= 0 ? verification?.photoSets?.[winnerIdx] || [] : [];

      if (!winnerPet) {
        result = {
          ...result,
          needsConfirmation: true,
          confirmationReason: 'Could not verify the matched candidate against all reference photos.',
          stage: `${stage}+all_photo_audit(no_candidate)`,
        };
        pass2Status = 'no_candidate';
      } else {
        try {
          const pass1Thumb = verification?.pass1ThumbSize || IDENTITY_CONFIG.THUMBNAIL_SIZE;
          const runnerUpId = result.candidates?.[1]?.confidence != null ? result.candidates[1].petId : null;
          const runnerUpIdx = runnerUpId ? shortlist.findIndex((p) => p.id === runnerUpId) : -1;
          const runnerUpPet = runnerUpIdx >= 0 ? shortlist[runnerUpIdx] : null;

          // Contrastive check: audit the winner AND the closest lookalike in parallel.
          const [auditPack, runnerUpPack] = await Promise.all([
            auditCandidateMatchAcrossAllPhotos(base64Image, mimeType, winnerPet, winnerPhotos, {
              isDedicatedIdPhoto,
              pass1ThumbSize: pass1Thumb,
            }),
            runnerUpPet
              ? auditCandidateMatchAcrossAllPhotos(
                  base64Image,
                  mimeType,
                  runnerUpPet,
                  verification?.photoSets?.[runnerUpIdx] || [],
                  { isDedicatedIdPhoto, pass1ThumbSize: pass1Thumb }
                ).catch(() => null)
              : Promise.resolve(null),
          ]);
          const runnerUpEval = runnerUpPack
            ? evaluatePerPhotoAudit(runnerUpPack.audit, runnerUpPack.expectedAngles)
            : null;

          if (!auditPack) {
            pass2Status = 'incomplete_photos';
            result = {
              ...result,
              needsConfirmation: true,
              confirmationReason:
                'Some registered reference photo angles could not be loaded for full verification — please confirm your pet below.',
              stage: `${stage}+all_photo_audit(incomplete_photos)`,
            };
          } else {
            const auditEval = evaluatePerPhotoAudit(auditPack.audit, auditPack.expectedAngles);
            pass2Status = auditEval.status;
            pass2ContradictingAngles = auditEval.contradictingAngles || [];

            if (auditEval.status === 'contradicted') {
              result = {
                ...result,
                matchedPetId: null,
                matchedPetName: null,
                matchConfidence: null,
                matchMargin: null,
                matchQuality: 'no_match',
                isUnregisteredPet: true,
                needsConfirmation: true,
                confirmationReason: auditEval.reason,
                reasoning: auditEval.reason,
                stage: `${stage}+all_photo_audit(contradicted)`,
              };
            } else if (!auditEval.approved) {
              result = {
                ...result,
                needsConfirmation: true,
                confirmationReason: auditEval.reason,
                stage: `${stage}+all_photo_audit(${auditEval.status})`,
              };
            } else if (runnerUpEval?.approved) {
              pass2Status = 'ambiguous_lookalike';
              result = {
                ...result,
                needsConfirmation: true,
                confirmationReason: `${winnerPet.name} and ${runnerUpPet.name} both match this body region — please confirm which pet this is.`,
                stage: `${stage}+all_photo_audit(ambiguous_lookalike)`,
              };
            } else {
              result = {
                ...result,
                stage: `${stage}+all_photo_audit(confirmed)`,
              };
            }
          }
        } catch (auditErr) {
          console.warn('[PetIdentity] Pass 2 all-photo audit failed; requiring user confirmation:', auditErr?.message);
          pass2Status = 'failed';
          result = {
            ...result,
            needsConfirmation: true,
            confirmationReason:
              'Could not finish verifying all registered photo angles — please confirm your pet below.',
            stage: `${stage}+all_photo_audit(failed)`,
          };
        }
      }
    }

    console.log('[PetIdentity]', {
      stage: result.stage,
      expectedCounts: verification?.expectedCounts,
      loadedCounts: verification?.loadedCounts,
      modelUsed: verification?.modelUsed || null,
      pass2Status,
      pass2ContradictingAngles,
      scanRegion: verification?.scanRegion || null,
      identityEvidence: verification?.identityEvidence || null,
      isRegisteredMatch: !result.isUnregisteredPet && (verification?.isRegisteredMatch ?? null),
      matchQuality: result.matchQuality,
      scanVisualAudit: verification?.scanVisualAudit || null,
      geometricComparison:
        verification?.geometricComparison || verification?.candidateDifferences || null,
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
  const symptomVerifier = options.symptomVerifier || detectSymptomsWithGeminiVision;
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

  let isUnregisteredPet = false;
  let matchQuality = null;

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
    } else if (matchingSpeciesPets.length >= 1) {
      const idSourceBase64 = hasIdentityPhoto ? identityPhoto.base64 : base64Image;
      const idSourceMime = hasIdentityPhoto ? (identityPhoto.mimeType || 'image/jpeg') : mimeType;
      const idResult = await petIdentifier(idSourceBase64, idSourceMime, matchingSpeciesPets, {
        isDedicatedIdPhoto: hasIdentityPhoto,
      });
      isUnregisteredPet = Boolean(idResult?.isUnregisteredPet);
      matchQuality = idResult?.matchQuality || null;
      matchedPet = isUnregisteredPet
        ? null
        : matchingSpeciesPets.find((p) => p.id === idResult?.matchedPetId) || null;
      matchConfidence = idResult?.matchConfidence ?? null;
      matchReasoning = idResult?.reasoning || null;
      matchCandidates = Array.isArray(idResult?.candidates) ? idResult.candidates : [];
      needsPetConfirmation = isUnregisteredPet || !matchedPet || Boolean(idResult?.needsConfirmation);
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
    isUnregisteredPet,
    matchQuality,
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
  let screeningResult = null;

  if (localYoloResult) {
    const rawLocalDets = Array.isArray(localYoloResult.rawDetections)
      ? localYoloResult.rawDetections
      : localYoloResult.detections || [];
    let geminiAssist = null;
    try {
      geminiAssist = await symptomVerifier(base64Image, mimeType, targetPetsList, {
        localDetections: rawLocalDets,
        returnRaw: true,
      });
    } catch (assistErr) {
      console.warn('Gemini second-reader assist skipped; using standalone local YOLO:', assistErr?.message);
    }

    if (geminiAssist && typeof geminiAssist.hasVisibleAnomaly === 'boolean') {
      const fusedDetections = fuseSymptomDetections(
        rawLocalDets,
        geminiAssist.detections || [],
        { geminiConfirmedHealthy: geminiAssist.hasVisibleAnomaly === false }
      );
      const fusedAssessment = buildAssessmentFromDetections(fusedDetections, targetPetsList, {
        modelLabel: 'Hybrid On-Device YOLOv11m + Gemini Assisted',
      });
      screeningResult = {
        ...fusedAssessment,
        hybridAssisted: true,
        visualObservation: geminiAssist.visualObservation || null,
      };
    } else {
      screeningResult = localYoloResult;
    }
  } else {
    screeningResult = await visionFallbackRunner(base64Image, mimeType, targetPetsList);
  }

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

  const finalResult = await descriptionGenerator(annotatedLocal, descriptionPetMatch, {
    base64Image,
    mimeType,
  });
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
 * Gemini Vision symptom assistant & second-reader verifier.
 * Only detects visual symptoms from BEST_PT_CLASSES; final anomaly ranking is
 * always computed deterministically by the local clinical engine (buildAssessmentFromDetections).
 */
export async function detectSymptomsWithGeminiVision(
  base64Image,
  mimeType = 'image/jpeg',
  registeredPets = [],
  { localDetections = null, returnRaw = false } = {}
) {
  if (!base64Image || typeof base64Image !== 'string') {
    return null;
  }

  const allowedClassesList = BEST_PT_CLASSES.join(', ');
  const hasLocalContext = Array.isArray(localDetections);
  const localSummary = hasLocalContext
    ? localDetections.length > 0
      ? localDetections
          .map((d) => `${d.class_name || d.className} (${Math.round((d.conf || 0) * 100)}%)`)
          .join(', ')
      : 'None detected above threshold'
    : null;

  const secondReaderBlock = hasLocalContext
    ? `\nON-DEVICE LOCAL YOLO CANDIDATE DETECTIONS:\n${localSummary}\nAct as a veterinary second-reader: confirm true symptoms from the photo, reject noisy false positives (if the pet actually looks healthy, set "hasVisibleAnomaly": false and "detections": []), and report any clearly visible symptom from the allowed list that local YOLO missed.`
    : '';

  const VISION_SCREENING_PROMPT = `
You are a veterinary clinical vision screening assistant.
Carefully inspect the attached pet photo for externally visible dermatological, ocular, oral, or physical abnormalities.
${secondReaderBlock}

ALLOWED SYMPTOM CLASSES (use ONLY exact names from this list):
${allowedClassesList}

STRICT DIAGNOSTIC RULES:
1. Inspect the ACTUAL image closely. Do NOT invent, guess, or assume any symptom that is not clearly visible in the photo.
2. Do NOT diagnose a disease name — only report visible symptoms from the allowed list so the local clinical engine computes the suspected anomaly.
3. If the visible coat, fur, skin, eyes, ears, and mouth look healthy, normal, clean, and free of visible lesions, redness, scabs, hair loss patches, nodules, swelling, or discharge, set "hasVisibleAnomaly": false and "detections": [].
4. Normal healthy dark/pink skin pigment, normal coat markings, lighting shadows, collars, or blurry fur are NOT anomalies.
5. Only if a distinct clinical abnormality from the allowed list is clearly visible, set "hasVisibleAnomaly": true and list the observed detections with realistic confidence scores (0.45 to 0.95).

Respond ONLY with valid JSON:
{
  "hasVisibleAnomaly": true or false,
  "visualObservation": "Brief neutral description of what is visible and the anatomical location (e.g. left ear flap, flank, healthy coat).",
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

    const visualObservation =
      typeof parsed.visualObservation === 'string' ? parsed.visualObservation.trim() : null;

    if (!parsed.hasVisibleAnomaly) {
      if (returnRaw) {
        return {
          hasVisibleAnomaly: false,
          visualObservation,
          detections: [],
        };
      }
      return {
        ...buildAssessmentFromDetections([], registeredPets, {
          modelLabel: 'Local Clinical Engine (Gemini Vision Assisted)',
        }),
        visualObservation,
      };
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

    if (returnRaw) {
      return {
        hasVisibleAnomaly: normalizedDetections.length > 0,
        visualObservation,
        detections: normalizedDetections,
      };
    }

    return {
      ...buildAssessmentFromDetections(normalizedDetections, registeredPets, {
        modelLabel: 'Local Clinical Engine (Gemini Vision Assisted)',
      }),
      visualObservation,
    };
  } catch (err) {
    const classified =
      err instanceof GeminiRequestError ? err : classifyException(err, { isOnline: null });
    console.warn(`Gemini clinical vision assist failed (${classified.code}):`, classified.message);
    return null;
  }
}

async function generateTextDescriptionFromLocalFindings(
  localYoloResult,
  petMatch,
  { base64Image = null, mimeType = 'image/jpeg' } = {}
) {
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
  const observationLine = localYoloResult.visualObservation
    ? `\n- Visual Observation: ${localYoloResult.visualObservation}`
    : '';

  const DYNAMIC_PROMPT = isHealthyResult
    ? `
You are a Veterinary AI Assistant for PawsCura.
Write a warm, reassuring summary and preventive recommendation based SOLELY on the healthy screening findings below (and the attached photo if present).

LOCAL AI SCREENING FINDINGS:
- Target Pet: ${targetPetName}
- Result: No Visible Anomaly Detected (Safe / Normal visual presentation)
- Severity Score: 0%${observationLine}

CRITICAL RULES:
1. NEVER invent lesions, skin diseases, medications, or Elizabethan collars since no visible anomalies were detected.
2. "analysis": 2-3 clear sentences explaining that the photo for ${targetPetName} showed no visible external skin, fur, eye, or ear abnormalities above screening thresholds, referencing the visible body area accurately, along with gentle routine preventive care and a note to watch for non-visual signs (scratching, discomfort, behavioral changes).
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
Write a compassionate, clear health assessment Description and Recommended Action anchored strictly to our Local AI Engine's primary finding below, while using the attached photo (if present) only to describe the visible anatomical area accurately.

LOCAL AI ASSESSMENT FINDINGS:
- Target Pet: ${targetPetName}
- Detected Symptoms: ${symptomsList}
- Severity: ${localYoloResult.severityLevel} (${localYoloResult.severityScore}%)
- Urgency: ${localYoloResult.urgencyLevel}
- Primary Suspected Anomaly: ${localYoloResult.suspectedCondition} (${localYoloResult.confidence}%)
- Other Possible Anomalies: ${alternativesList}${observationLine}

CRITICAL RULES:
1. NEVER use the word "diagnosis". Use "suspected anomaly" or "preliminary finding".
2. NEVER contradict, replace, or rename the Primary Suspected Anomaly (${localYoloResult.suspectedCondition}) decided by our Local AI engine.
3. "analysis": 3-4 sentence clinical description with: accurate observations of ${symptomsList} (naming the visible body area shown in the photo), practical home-care recommendations, and explicit WHAT TO AVOID (no human medications, prevent scratching/licking).
4. "recommendedAction": 1-2 sentence directive.

Respond ONLY with valid JSON:
{
  "analysis": "Clinical description with observations, recommendations, and what to avoid.",
  "recommendedAction": "1-2 sentence immediate directive."
}
Return raw JSON only.
`;

  try {
    const cleanB64 =
      base64Image && typeof base64Image === 'string'
        ? base64Image.includes(',') ? base64Image.split(',')[1] : base64Image
        : null;
    const parts = [{ text: DYNAMIC_PROMPT }];
    if (cleanB64) {
      parts.push({
        inlineData: {
          mimeType: mimeType || 'image/jpeg',
          data: cleanB64,
        },
      });
    }
    const contents = [{ role: 'user', parts }];
    const text = await callGeminiWithFallback(contents, {
      timeoutMs: 14000,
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
