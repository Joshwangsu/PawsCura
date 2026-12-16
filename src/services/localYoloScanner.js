
export const BEST_PT_CLASSES = [
  'alopecia',
  'crust_scale',
  'erythema',
  'excoriation',
  'hot_spot',
  'hyperpigmentation',
  'lichenification',
  'mass_growth',
  'oral_lesion',
  'papule_pustule',
  'swelling',
  'ulceration',
  'conjunctival_redness',
  'corneal_opacity',
  'eyelid_mass',
  'eyelid_swelling',
  'lens_opacity',
  'ocular_discharge',
];

// Vet-validated intrinsic symptom severity weights (averaged across Vet 1-4 survey responses)
export const SYMPTOM_SEVERITY_WEIGHTS = {
  ulceration: 0.79,
  hot_spot: 0.80,
  mass_growth: 0.78,
  corneal_opacity: 0.69,
  lens_opacity: 0.70,
  oral_lesion: 0.73,
  eyelid_mass: 0.80,
  lichenification: 0.64,
  excoriation: 0.58,
  papule_pustule: 0.46,
  swelling: 0.76,
  eyelid_swelling: 0.77,
  crust_scale: 0.66,
  ocular_discharge: 0.64,
  conjunctival_redness: 0.50,
  erythema: 0.44,
  alopecia: 0.60,
  hyperpigmentation: 0.46,
};

// Vet-validated disease-symptom weights (Conditions 01-15 averaged ignoring 0.00/0.01/0.02/0.002)
// plus unclassified finding profiles per Section 3.4 C.
export const DISEASE_PROFILES = [
  {
    disease: 'Sarcoptic Mange (Scabies)',
    category: 'Skin Diseases',
    primarySymptoms: ['crust_scale', 'excoriation', 'alopecia'],
    weights: {
      crust_scale: 0.80,
      excoriation: 0.84,
      alopecia: 0.83,
      erythema: 0.46,
      lichenification: 0.38,
      papule_pustule: 0.31,
    },
    synergy: [
      { req: ['alopecia', 'crust_scale'], bonus: 0.22, note: 'Hair loss with thick crusty scaling' },
      { req: ['alopecia', 'excoriation'], bonus: 0.18, note: 'Intense pruritus causing scratch excoriations & hair loss' },
      { req: ['crust_scale', 'lichenification'], bonus: 0.15, note: 'Chronic crusted & thickened leathery skin' },
    ],
  },
  {
    disease: 'Demodectic Mange (Demodicosis)',
    category: 'Skin Diseases',
    primarySymptoms: ['alopecia', 'hyperpigmentation', 'lichenification'],
    weights: {
      alopecia: 0.93,
      hyperpigmentation: 0.76,
      lichenification: 0.69,
      erythema: 0.46,
      crust_scale: 0.50,
      papule_pustule: 0.31,
    },
    synergy: [
      { req: ['alopecia', 'hyperpigmentation'], bonus: 0.18, note: 'Follicular hair loss with darkened hyperpigmented skin' },
      { req: ['alopecia', 'lichenification'], bonus: 0.18, note: 'Chronic alopecia with thickened leathery skin' },
      { req: ['alopecia', 'erythema'], bonus: 0.14, note: 'Patchy or periocular hair loss with red skin' },
    ],
  },
  {
    disease: 'Atopic / Allergic Dermatitis',
    category: 'Skin Diseases',
    primarySymptoms: ['erythema', 'excoriation', 'alopecia'],
    weights: {
      erythema: 0.93,
      excoriation: 0.88,
      alopecia: 0.81,
      lichenification: 0.49,
      hyperpigmentation: 0.44,
      hot_spot: 0.39,
    },
    synergy: [
      { req: ['erythema', 'alopecia'], bonus: 0.18, note: 'Inflamed red skin with self-induced hair thinning' },
      { req: ['erythema', 'excoriation'], bonus: 0.18, note: 'Pruritic erythema with scratch marks' },
    ],
  },
  {
    disease: 'Flea Allergy Dermatitis (FAD)',
    category: 'Skin Diseases',
    primarySymptoms: ['papule_pustule', 'excoriation', 'hot_spot'],
    weights: {
      papule_pustule: 0.83,
      excoriation: 0.80,
      hot_spot: 0.80,
      alopecia: 0.69,
      erythema: 0.58,
      crust_scale: 0.48,
    },
    synergy: [
      { req: ['alopecia', 'excoriation'], bonus: 0.16, note: 'Self-trauma hair loss and scratching from flea bite hypersensitivity' },
      { req: ['papule_pustule', 'crust_scale'], bonus: 0.16, note: 'Miliary crusted papules from flea bites' },
    ],
  },
  {
    disease: 'Ringworm (Dermatophytosis)',
    category: 'Skin Diseases',
    primarySymptoms: ['alopecia', 'crust_scale'],
    weights: {
      alopecia: 0.83,
      crust_scale: 0.85,
      erythema: 0.58,
      papule_pustule: 0.35,
      hyperpigmentation: 0.23,
    },
    synergy: [
      { req: ['alopecia', 'crust_scale'], bonus: 0.18, note: 'Circular/focal hair loss with dry scaling and broken hairs' },
    ],
  },
  {
    disease: 'Cataract (Lens Opacity)',
    category: 'Eye Diseases',
    primarySymptoms: ['lens_opacity'],
    weights: {
      lens_opacity: 0.95,
      corneal_opacity: 0.58,
      conjunctival_redness: 0.20,
    },
    synergy: [],
  },
  {
    disease: 'Corneal Ulcer (Ulcerative Keratitis)',
    category: 'Eye Diseases',
    primarySymptoms: ['corneal_opacity', 'conjunctival_redness'],
    weights: {
      corneal_opacity: 0.90,
      conjunctival_redness: 0.73,
      ocular_discharge: 0.70,
      eyelid_swelling: 0.52,
    },
    synergy: [
      { req: ['corneal_opacity', 'conjunctival_redness'], bonus: 0.22, note: 'Cloudy corneal defect with intense conjunctival redness' },
      { req: ['corneal_opacity', 'ocular_discharge'], bonus: 0.18, note: 'Corneal opacity accompanied by ocular discharge' },
    ],
  },
  {
    disease: 'Conjunctivitis',
    category: 'Eye Diseases',
    primarySymptoms: ['conjunctival_redness', 'ocular_discharge'],
    weights: {
      conjunctival_redness: 0.93,
      ocular_discharge: 0.68,
      eyelid_swelling: 0.70,
    },
    synergy: [
      { req: ['conjunctival_redness', 'ocular_discharge'], bonus: 0.22, note: 'Hyperemic red conjunctiva with active eye discharge' },
      { req: ['conjunctival_redness', 'eyelid_swelling'], bonus: 0.16, note: 'Red conjunctiva with eyelid swelling' },
    ],
  },
  {
    disease: 'Dry Eye Syndrome (KCS)',
    category: 'Eye Diseases',
    primarySymptoms: ['ocular_discharge', 'conjunctival_redness', 'corneal_opacity'],
    weights: {
      ocular_discharge: 0.93,
      conjunctival_redness: 0.78,
      corneal_opacity: 0.77,
      eyelid_swelling: 0.48,
      crust_scale: 0.22,
    },
    synergy: [
      { req: ['ocular_discharge', 'corneal_opacity', 'conjunctival_redness'], bonus: 0.24, note: 'Classic KCS triad: thick discharge + cloudy cornea + red conjunctiva' },
      { req: ['ocular_discharge', 'corneal_opacity'], bonus: 0.16, note: 'Sticky ocular discharge with corneal cloudiness' },
    ],
  },
  {
    disease: 'Blepharitis (Eyelid Inflammation)',
    category: 'Eye Diseases',
    primarySymptoms: ['eyelid_swelling', 'erythema', 'crust_scale'],
    weights: {
      eyelid_swelling: 0.93,
      erythema: 0.71,
      crust_scale: 0.55,
      alopecia: 0.45,
      conjunctival_redness: 0.60,
      ocular_discharge: 0.59,
    },
    synergy: [
      { req: ['eyelid_swelling', 'conjunctival_redness'], bonus: 0.18, note: 'Swollen inflamed eyelid margin with conjunctival redness' },
      { req: ['eyelid_swelling', 'ocular_discharge'], bonus: 0.15, note: 'Eyelid inflammation with ocular discharge' },
    ],
  },
  {
    disease: 'Abrasion / Superficial Wound',
    category: 'Wounds',
    primarySymptoms: ['excoriation', 'erythema'],
    weights: {
      excoriation: 0.91,
      erythema: 0.80,
      crust_scale: 0.47,
      alopecia: 0.40,
      swelling: 0.63,
    },
    synergy: [
      { req: ['excoriation', 'erythema'], bonus: 0.16, note: 'Superficial epidermal scrape with localized redness' },
    ],
  },
  {
    disease: 'Laceration / Open Wound',
    category: 'Wounds',
    primarySymptoms: ['ulceration', 'excoriation'],
    weights: {
      ulceration: 0.93,
      excoriation: 0.76,
      erythema: 0.61,
      swelling: 0.69,
      crust_scale: 0.52,
    },
    synergy: [
      { req: ['ulceration', 'excoriation'], bonus: 0.18, note: 'Full-thickness open skin wound with surrounding abrasions' },
      { req: ['ulceration', 'erythema'], bonus: 0.16, note: 'Raw exposed ulcerated tissue' },
    ],
  },
  {
    disease: 'Possible Puncture-Type Wound',
    category: 'Wounds',
    primarySymptoms: ['ulceration', 'swelling'],
    weights: {
      ulceration: 0.85,
      swelling: 0.83,
      erythema: 0.47,
      crust_scale: 0.48,
      alopecia: 0.40,
    },
    synergy: [
      { req: ['ulceration', 'swelling'], bonus: 0.18, note: 'Focal puncture defect with surrounding soft-tissue swelling' },
    ],
  },
  {
    disease: 'Infected Wound (Possible)',
    category: 'Wounds',
    primarySymptoms: ['ulceration', 'papule_pustule', 'hot_spot'],
    weights: {
      ulceration: 0.88,
      papule_pustule: 0.85,
      hot_spot: 0.69,
      swelling: 0.76,
      erythema: 0.53,
      crust_scale: 0.45,
    },
    synergy: [
      { req: ['ulceration', 'papule_pustule'], bonus: 0.20, note: 'Ulcerated wound with purulent papules/pustules' },
      { req: ['ulceration', 'swelling'], bonus: 0.18, note: 'Swollen infected dermis with ulceration' },
    ],
  },
  {
    disease: 'Skin Abscess (Possible)',
    category: 'Wounds',
    primarySymptoms: ['swelling', 'papule_pustule'],
    weights: {
      swelling: 0.85,
      papule_pustule: 0.74,
      erythema: 0.67,
      ulceration: 0.69,
      crust_scale: 0.42,
      alopecia: 0.25,
    },
    synergy: [
      { req: ['swelling', 'ulceration'], bonus: 0.18, note: 'Ruptured or draining cutaneous abscess' },
      { req: ['swelling', 'erythema'], bonus: 0.16, note: 'Localized warm erythematous soft-tissue swelling' },
    ],
  },
  {
    disease: 'Unclassified Oral Lesion (Veterinary Examination Recommended)',
    category: 'Oral',
    primarySymptoms: ['oral_lesion'],
    requirePrimary: true,
    weights: {
      oral_lesion: 1.00,
      ulceration: 0.40,
      erythema: 0.30,
      swelling: 0.30,
    },
    synergy: [
      { req: ['oral_lesion', 'ulceration'], bonus: 0.16, note: 'Ulcerated oral tissue anomaly requiring clinic exam' },
    ],
  },
  {
    disease: 'Unclassified Mass / Growth (Veterinary Examination Recommended)',
    category: 'Skin / Soft Tissue',
    primarySymptoms: ['mass_growth'],
    requirePrimary: true,
    weights: {
      mass_growth: 1.00,
      swelling: 0.45,
      ulceration: 0.35,
      erythema: 0.25,
    },
    synergy: [
      { req: ['mass_growth', 'ulceration'], bonus: 0.18, note: 'Raised soft-tissue mass with surface ulceration' },
    ],
  },
  {
    disease: 'Unclassified Eyelid Mass (Veterinary Examination Recommended)',
    category: 'Eye Diseases',
    primarySymptoms: ['eyelid_mass'],
    requirePrimary: true,
    weights: {
      eyelid_mass: 1.00,
      eyelid_swelling: 0.45,
      conjunctival_redness: 0.30,
      ocular_discharge: 0.25,
    },
    synergy: [
      { req: ['eyelid_mass', 'conjunctival_redness'], bonus: 0.16, note: 'Eyelid margin mass irritating the conjunctiva' },
    ],
  },
];

export function evaluateClinicalSeverity(detections = []) {
  if (!detections || detections.length === 0) {
    return {
      level: 'None',
      urgencyLevel: 'Safe',
      score: 0.0,
      color: '#059669',
      reasons: ['No clinical symptom boxes detected above threshold.'],
    };
  }

  const uniqueClasses = new Set();
  let maxIntrinsic = 0.0;
  let weightedSum = 0.0;
  let totalArea = 0.0;

  detections.forEach((d) => {
    const cname = d.class_name || d.className;
    const conf = Number(d.conf ?? (d.confidence ? d.confidence / 100 : 0.5));
    const w = Number(d.w ?? 0.15);
    const h = Number(d.h ?? 0.15);
    const area = w * h;
    totalArea += area;
    uniqueClasses.add(cname);

    const sw = SYMPTOM_SEVERITY_WEIGHTS[cname] ?? 0.5;
    if (sw > maxIntrinsic) maxIntrinsic = sw;
    const boxImpact = sw * (0.65 + 0.35 * conf) * (1.0 + Math.min(0.6, area * 1.4));
    weightedSum += boxImpact;
  });

  const coOccurrenceBonus = Math.max(0, uniqueClasses.size - 1) * 11.0;
  const multiBoxBonus = Math.min(18.0, Math.max(0, detections.length - 1) * 5.5);
  const areaBonus = Math.min(22.0, totalArea * 28.0);

  const rawIndex = maxIntrinsic * 46.0 + weightedSum * 14.0 + coOccurrenceBonus + multiBoxBonus + areaBonus;
  const score = Math.round(Math.min(98.0, Math.max(8.0, rawIndex)) * 10) / 10;

  const reasons = [];
  if (maxIntrinsic >= 0.75) {
    const highSyms = [...uniqueClasses].filter((c) => (SYMPTOM_SEVERITY_WEIGHTS[c] || 0) >= 0.75);
    reasons.push(`High-severity tissue symptom present: ${highSyms.join(', ')}`);
  }
  if (uniqueClasses.size >= 2) {
    reasons.push(`${uniqueClasses.size} distinct co-occurring symptoms (${[...uniqueClasses].sort().join(', ')})`);
  }
  const areaPct = Math.round(Math.min(100.0, totalArea * 100) * 10) / 10;
  if (detections.length > 1) {
    reasons.push(`${detections.length} lesion regions detected (${areaPct}% cumulative box area)`);
  } else {
    reasons.push(`Single localized lesion (${areaPct}% image area)`);
  }

  let level = 'Mild';
  let urgencyLevel = 'Mild';
  let color = '#0284C7';
  if (score >= 68.0) {
    level = 'Severe';
    urgencyLevel = 'Urgent';
    color = '#DC2626';
  } else if (score >= 40.0) {
    level = 'Moderate';
    urgencyLevel = 'Moderate';
    color = '#D97706';
  }

  return { level, urgencyLevel, score, color, reasons };
}

export function predictClinicalDiseases(detections = [], topK = 5) {
  if (!detections || detections.length === 0) return [];

  const symptomMaxConf = {};
  const symptomCounts = {};

  detections.forEach((d) => {
    const cname = d.class_name || d.className;
    const conf = Number(d.conf ?? (d.confidence ? d.confidence / 100 : 0.5));
    symptomCounts[cname] = (symptomCounts[cname] || 0) + 1;
    if (conf > (symptomMaxConf[cname] || 0)) {
      symptomMaxConf[cname] = conf;
    }
  });

  const presentSet = new Set(Object.keys(symptomMaxConf));
  const ranked = [];

  DISEASE_PROFILES.forEach((prof) => {
    if (prof.requirePrimary) {
      const hasPrimary = (prof.primarySymptoms || []).some((s) => presentSet.has(s));
      if (!hasPrimary) return;
    }

    let totalWeight = 0.0;
    let matchedWeightSum = 0.0;
    const matchedSymptoms = [];
    const clinicalNotes = [];

    Object.entries(prof.weights).forEach(([sym, weight]) => {
      totalWeight += weight;
      if (symptomMaxConf[sym] !== undefined) {
        const c = symptomMaxConf[sym];
        const cnt = symptomCounts[sym] || 1;
        // Count each unique symptom class once so repeated boxes cannot inflate match score
        matchedWeightSum += weight * Math.pow(c, 0.72);
        const cntStr = cnt > 1 ? ` ×${cnt}` : '';
        matchedSymptoms.push(`${sym}${cntStr} (${Math.round(c * 100)}%)`);
      }
    });

    if (matchedSymptoms.length === 0) return;

    const primaryList = Array.isArray(prof.primarySymptoms) ? prof.primarySymptoms : [];
    let primaryWeightTotal = 0.0;
    let primaryMatchedSum = 0.0;
    primaryList.forEach((sym) => {
      const w = prof.weights[sym] || 0;
      primaryWeightTotal += w;
      if (symptomMaxConf[sym] !== undefined) {
        primaryMatchedSum += w * Math.pow(symptomMaxConf[sym], 0.72);
      }
    });

    const coverageScore = totalWeight > 0 ? matchedWeightSum / totalWeight : 0;
    const primaryCoverage = primaryWeightTotal > 0 ? primaryMatchedSum / primaryWeightTotal : coverageScore;
    let rawScore = 0.55 * coverageScore + 0.45 * primaryCoverage;

    (prof.synergy || []).forEach((rule) => {
      if (rule.req.every((r) => presentSet.has(r))) {
        rawScore += (rule.bonus || 0) * 0.4;
        clinicalNotes.push(rule.note);
      }
    });

    const confidence = Math.round(Math.min(97.5, rawScore * 100) * 10) / 10;
    if (confidence >= 15.0) {
      ranked.push({
        disease: prof.disease,
        category: prof.category,
        confidence,
        matched_symptoms: matchedSymptoms,
        clinical_notes: clinicalNotes,
      });
    }
  });

  ranked.sort((a, b) => b.confidence - a.confidence);
  return ranked.slice(0, topK);
}

export const YOLO_DETECTION_CONF_THRESHOLD = 0.20;
export const YOLO_ANCHOR_GATE_THRESHOLD = 0.40;
export const YOLO_NMS_THRESHOLD = 0.45;

export function applyDualThresholdGate(
  detections = [],
  anchorThreshold = YOLO_ANCHOR_GATE_THRESHOLD,
  minConf = YOLO_DETECTION_CONF_THRESHOLD
) {
  if (!Array.isArray(detections) || detections.length === 0) {
    return {
      passedGate: false,
      detections: [],
      maxConfidence: 0,
      anchorThreshold,
      minConf,
    };
  }

  const eligible = detections.filter((d) => {
    const conf = Number(d?.conf ?? (d?.confidence ? d.confidence / 100 : 0));
    return Number.isFinite(conf) && conf >= minConf;
  });

  if (eligible.length === 0) {
    return {
      passedGate: false,
      detections: [],
      maxConfidence: 0,
      anchorThreshold,
      minConf,
    };
  }

  let maxConfidence = 0;
  for (const d of eligible) {
    const conf = Number(d?.conf ?? (d?.confidence ? d.confidence / 100 : 0));
    if (conf > maxConfidence) maxConfidence = conf;
  }

  const passedGate = maxConfidence >= anchorThreshold;
  return {
    passedGate,
    detections: passedGate ? eligible : [],
    maxConfidence,
    anchorThreshold,
    minConf,
  };
}

const VALID_CLASS_INDEX = new Map(BEST_PT_CLASSES.map((c, idx) => [c, idx]));

function normalizeDetectionList(list = []) {
  const byClass = new Map();
  (Array.isArray(list) ? list : []).forEach((item) => {
    const className = String(item?.class_name || item?.className || '')
      .trim()
      .toLowerCase();
    if (!VALID_CLASS_INDEX.has(className)) return;
    const rawConf = Number(item?.conf ?? (item?.confidence ? item.confidence / 100 : 0));
    if (!Number.isFinite(rawConf) || rawConf <= 0) return;
    const conf = rawConf > 1 ? rawConf / 100 : rawConf;
    const prev = byClass.get(className);
    if (!prev || conf > prev.conf) {
      byClass.set(className, {
        class_id: VALID_CLASS_INDEX.get(className),
        class_name: className,
        conf,
        ...(item?.xc !== undefined ? { xc: item.xc, yc: item.yc, w: item.w, h: item.h } : {}),
      });
    }
  });
  return byClass;
}

/**
 * Fuses on-device YOLO detections with Gemini second-reader symptom detections.
 * Local YOLO + local clinical scoring remain the primary authority; Gemini suppresses
 * weak false positives on healthy pets and rescues missed visible symptoms.
 */
export function fuseSymptomDetections(
  localDetections = [],
  geminiDetections = [],
  { geminiConfirmedHealthy = false } = {}
) {
  const localByClass = normalizeDetectionList(localDetections);
  const geminiByClass = normalizeDetectionList(geminiDetections);
  const allClasses = new Set([...localByClass.keys(), ...geminiByClass.keys()]);

  const fused = [];
  allClasses.forEach((cls) => {
    const loc = localByClass.get(cls);
    const gem = geminiByClass.get(cls);

    if (loc && gem) {
      fused.push({
        ...loc,
        conf: Math.round(Math.min(0.97, Math.max(loc.conf, gem.conf) + 0.08) * 1000) / 1000,
        source: 'hybrid_agreed',
      });
    } else if (loc && !gem) {
      if (geminiConfirmedHealthy) {
        if (loc.conf >= 0.72) {
          fused.push({
            ...loc,
            conf: Math.round(loc.conf * 0.85 * 1000) / 1000,
            source: 'local_high_conf',
          });
        }
      } else if (loc.conf >= 0.45) {
        fused.push({
          ...loc,
          conf: Math.round(loc.conf * 0.9 * 1000) / 1000,
          source: 'local_only',
        });
      }
    } else if (!loc && gem && gem.conf >= 0.5) {
      fused.push({
        ...gem,
        conf: Math.min(0.92, Math.round(gem.conf * 0.92 * 1000) / 1000),
        source: 'gemini_assisted',
      });
    }
  });

  fused.sort((a, b) => b.conf - a.conf);
  return fused.map((det, idx) => ({
    ...det,
    id: `fused_det_${idx}`,
  }));
}

/**
 * Builds the standardized clinical assessment payload from raw YOLO or vision symptom detections.
 */
export function buildAssessmentFromDetections(
  rawDetections = [],
  registeredPets = [],
  {
    modelLabel = 'Standalone On-Device YOLOv11m Mobile',
    anchorThreshold = YOLO_ANCHOR_GATE_THRESHOLD,
    minConf = YOLO_DETECTION_CONF_THRESHOLD,
  } = {}
) {
  const firstPet = registeredPets && registeredPets.length > 0 ? registeredPets[0] : null;
  const gateResult = applyDualThresholdGate(
    Array.isArray(rawDetections) ? rawDetections : [],
    anchorThreshold,
    minConf
  );
  const detections = gateResult.detections;

  const sevInfo = evaluateClinicalSeverity(detections);
  const diseases = predictClinicalDiseases(detections, 5);

  const lvl = (sevInfo.level || 'None').toLowerCase();
  const urgencyLevel =
    lvl === 'severe' ? 'Urgent' : lvl === 'moderate' ? 'Moderate' : lvl === 'mild' ? 'Mild' : 'Safe';

  const targetPetLabel = firstPet ? firstPet.name : 'your pet';

  if (!detections || detections.length === 0 || !diseases || diseases.length === 0) {
    return {
      status: 'success',
      model: modelLabel,
      matchedPetId: firstPet ? firstPet.id : null,
      matchedPetName: firstPet ? firstPet.name : null,
      matchConfidence: firstPet ? 94 : 0,
      suspectedCondition: 'No Visible Anomaly Detected',
      confidence: 95.0,
      urgencyLevel: 'Safe',
      severityLevel: 'Safe',
      severityScore: 0,
      severityReasons: ['Healthy visual presentation with no elevated anomaly markers detected'],
      detectedSymptoms: [],
      detections: [],
      rawDetections: Array.isArray(rawDetections) ? rawDetections : [],
      alternatives: [],
      analysis: `Visual assessment analyzed ${targetPetLabel}'s photo and detected no visible skin lesions, hair loss, swellings, or ocular/oral abnormalities above screening thresholds.`,
      recommendedAction:
        'Continue regular grooming and preventive care. Monitor if your pet exhibits itching, rubbing, or behavior changes.',
    };
  }

  const topDis = diseases[0];
  const suspectedCondition = topDis.disease;
  const primaryConf = topDis.confidence;
  const alternatives = (diseases.slice(1, 4) || []).map((d) => ({
    condition: d.disease,
    confidence: d.confidence,
    category: d.category,
  }));

  const detectedSymptoms = detections.map(
    (d) => `${(d.class_name || d.className).replace(/_/g, ' ')} (${Math.round((d.conf || 0.7) * 100)}%)`
  );

  const notesStr = topDis.clinical_notes && topDis.clinical_notes.length > 0
    ? ` Clinical synergy: ${topDis.clinical_notes.join('; ')}.`
    : '';
  const reasonsStr = sevInfo.reasons && sevInfo.reasons.length > 0
    ? sevInfo.reasons.join(' • ')
    : 'Localized tissue anomaly';

  const analysisText =
    `Visual AI detected symptoms on ${targetPetLabel}: ${detectedSymptoms.join(', ')}. ` +
    `Severity Index: ${sevInfo.level} (${sevInfo.score}% — ${reasonsStr}). ` +
    `Primary differential match is ${suspectedCondition} (${primaryConf}% confidence).${notesStr}`;

  let recommendedAction = 'Keep the affected area clean, dry, and cool. Avoid human OTC medications.';
  if (urgencyLevel === 'Urgent') {
    recommendedAction =
      'High-severity clinical symptoms detected. Prevent self-trauma with an e-collar and arrange prompt veterinary examination.';
  } else if (urgencyLevel === 'Moderate') {
    recommendedAction =
      'Prevent scratching or rubbing of the lesion and schedule a veterinary evaluation within 24–48 hours.';
  } else {
    recommendedAction =
      'Keep the area clean and dry, avoid harsh shampoos, and monitor closely over the next 48 hours.';
  }

  return {
    status: 'success',
    model: modelLabel,
    matchedPetId: firstPet ? firstPet.id : null,
    matchedPetName: firstPet ? firstPet.name : null,
    matchConfidence: firstPet ? 94 : 0,
    suspectedCondition,
    confidence: primaryConf,
    urgencyLevel,
    severityLevel: sevInfo.level,
    severityScore: sevInfo.score,
    severityReasons: sevInfo.reasons,
    detectedSymptoms,
    detections,
    rawDetections: Array.isArray(rawDetections) ? rawDetections : [],
    alternatives,
    analysis: analysisText,
    recommendedAction,
  };
}

export async function runLocalYoloScan(base64Image, mimeType = 'image/jpeg', registeredPets = [], imageUri = null) {
  let rawDetections = null;
  try {
    const { detectWithNcnn } = await import('../../modules/yolo-ncnn/index.js');
    const ncnnDets = await detectWithNcnn(
      imageUri || base64Image,
      YOLO_DETECTION_CONF_THRESHOLD,
      YOLO_NMS_THRESHOLD
    );
    if (Array.isArray(ncnnDets)) {
      rawDetections = ncnnDets;
    }
  } catch (e) {
    console.warn('[YoloNcnn] detectWithNcnn error:', e?.message || e);
  }

  // Native NCNN runs in Android dev/release builds; return null when unavailable so the
  // caller routes to real multimodal vision screening rather than fabricating Base64 hashes.
  if (!Array.isArray(rawDetections)) {
    return null;
  }

  return buildAssessmentFromDetections(rawDetections, registeredPets, {
    modelLabel: 'Standalone On-Device YOLOv11m Mobile',
  });
}
