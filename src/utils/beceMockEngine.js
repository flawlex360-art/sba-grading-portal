import { getOrdinalSuffix } from './calculations.js';
import { JHS_SUBJECTS_LIST } from '../constants/curriculum.js';
import {
  DEFAULT_TIMES_OPEN,
  PARENT_REPORT_TTL_MS,
  resolveHeadTeacherName,
} from './parentReportHelpers.js';

export const BECE_MOCK_ROLE = 'bece_mock_coordinator';
export const BECE_MOCK_PORTAL_TYPE = 'bece_mock';

export const BECE_ENTRY_MODES = {
  TOTAL_100: 'total_100',
  SPLIT_40_60: 'split_40_60',
};

const SUBJECT_SHORT_LABELS = {
  'ENG. LANG.': 'ENG',
  MATHS: 'MATH',
  SCIENCE: 'SCI',
  SOCIAL: 'SOC',
  'C. TECH': 'C.TEC',
  COMPUTING: 'COMP',
  RME: 'RME',
  'GH. LANG.': 'GH.L',
  'C. ARTS': 'C.ART',
  FRENCH: 'FRE',
  ARABIC: 'ARA',
};

export function isBeceCoreSubject(subjectOrName = '') {
  const name =
    typeof subjectOrName === 'string'
      ? subjectOrName
      : `${subjectOrName?.name || ''} ${subjectOrName?.key || ''}`;
  const clean = String(name || '').trim();
  return (
    /\benglish\b|^eng\.?\s*lang/i.test(clean) ||
    /\bmath/i.test(clean) ||
    /\bscience\b/i.test(clean) ||
    /\bsocial\s*studies\b|^social$/i.test(clean)
  );
}

/**
 * Standard 9 NaCCA BECE subjects ordered with the 4 compulsory Core subjects first
 * followed by the 5 standard Electives (plus optional French / Arabic).
 */
export const BECE_ALL_SUBJECTS = [
  ...JHS_SUBJECTS_LIST.filter((s) => isBeceCoreSubject(s)),
  ...JHS_SUBJECTS_LIST.filter((s) => !isBeceCoreSubject(s)),
].map((sub) => ({
  name: sub.name,
  key: sub.key,
  short: SUBJECT_SHORT_LABELS[sub.key] || sub.key.slice(0, 5).toUpperCase(),
  group: isBeceCoreSubject(sub) ? 'CORE' : 'ELECTIVE',
  optional: sub.key === 'FRENCH' || sub.key === 'ARABIC',
}));

export const BECE_DEFAULT_SUBJECTS = BECE_ALL_SUBJECTS.filter((s) => !s.optional);

export const BECE_GRADING_PRESETS = {
  websba_90: {
    id: 'websba_90',
    label: 'WebSBA Standard (90–100 = 1)',
    shortDesc: 'Scale: 1 (90–100) to 9 (0–34)',
    bands: [
      { grade: 1, min: 90, max: 100, remark: 'Highest' },
      { grade: 2, min: 80, max: 89, remark: 'Higher' },
      { grade: 3, min: 70, max: 79, remark: 'High' },
      { grade: 4, min: 60, max: 69, remark: 'High Average' },
      { grade: 5, min: 55, max: 59, remark: 'Average' },
      { grade: 6, min: 50, max: 54, remark: 'Low Average' },
      { grade: 7, min: 40, max: 49, remark: 'Low' },
      { grade: 8, min: 35, max: 39, remark: 'Lower' },
      { grade: 9, min: 0, max: 34, remark: 'Lowest' },
    ],
  },
  waec_80: {
    id: 'waec_80',
    label: 'Classic WAEC / GES Mock (80–100 = 1)',
    shortDesc: 'Scale: 1 (80–100) to 9 (0–34)',
    bands: [
      { grade: 1, min: 80, max: 100, remark: 'Highest' },
      { grade: 2, min: 70, max: 79, remark: 'Higher' },
      { grade: 3, min: 60, max: 69, remark: 'High' },
      { grade: 4, min: 55, max: 59, remark: 'High Average' },
      { grade: 5, min: 50, max: 54, remark: 'Average' },
      { grade: 6, min: 45, max: 49, remark: 'Low Average' },
      { grade: 7, min: 40, max: 44, remark: 'Low' },
      { grade: 8, min: 35, max: 39, remark: 'Lower' },
      { grade: 9, min: 0, max: 34, remark: 'Lowest' },
    ],
  },
};

export const BECE_AGGREGATE_BANDS = [
  {
    id: 'elite',
    label: '06 – 09 (Elite / Cat A+)',
    shortLabel: '06–09',
    min: 6,
    max: 9,
    standing: 'Distinction',
    csspsHint: 'Top Category A SHS / STEM',
    tone: 'emerald',
  },
  {
    id: 'distinction',
    label: '10 – 15 (Distinction)',
    shortLabel: '10–15',
    min: 10,
    max: 15,
    standing: 'Distinction',
    csspsHint: 'Category A & Top B SHS',
    tone: 'teal',
  },
  {
    id: 'merit',
    label: '16 – 24 (Merit / Good)',
    shortLabel: '16–24',
    min: 16,
    max: 24,
    standing: 'Merit',
    csspsHint: 'Category B & C SHS',
    tone: 'blue',
  },
  {
    id: 'pass',
    label: '25 – 30 (Pass / Credit)',
    shortLabel: '25–30',
    min: 25,
    max: 30,
    standing: 'Pass',
    csspsHint: 'GES Qualifying Pass (6–30)',
    tone: 'sky',
  },
  {
    id: 'borderline',
    label: '31 – 36 (Borderline / Near-Pass)',
    shortLabel: '31–36',
    min: 31,
    max: 36,
    standing: 'Needs Intervention',
    csspsHint: 'Priority Rescue Zone',
    tone: 'amber',
  },
  {
    id: 'intervention',
    label: '37 – 54 (Needs Intervention)',
    shortLabel: '37–54',
    min: 37,
    max: 54,
    standing: 'Needs Intervention',
    csspsHint: 'Intensive Remedial Needed',
    tone: 'rose',
  },
];

export function isBasic9ClassName(className = '') {
  const clean = String(className || '').trim();
  return /^(?:(?:BS\.?|Basic|B\.?|J\.?H\.?S\.?|Class)\s*9(?:\b|[A-Z])|(?:J\.?H\.?S\.?|Form)\s*3(?:\b|[A-Z]))/i.test(
    clean
  );
}

export function isBeceMockProfile(profile) {
  if (!profile || typeof profile !== 'object') return false;
  return profile.role === BECE_MOCK_ROLE || profile.portalType === BECE_MOCK_PORTAL_TYPE;
}

/**
 * Single source of truth for whether a school institution has been granted
 * access to the Basic 9 BECE Mock Analysis Portal by the Senior Super Admin.
 */
export function isBeceMockEnabledForInstitution(institution) {
  return Boolean(institution && institution.beceMockEnabled === true);
}

export function getGradingPreset(presetId = 'websba_90') {
  return BECE_GRADING_PRESETS[presetId] || BECE_GRADING_PRESETS.websba_90;
}

/**
 * Grades a 0-100 mock score according to the selected BECE preset (defaults to WebSBA 90-100 = 1).
 */
export function gradeMockScore(rawScore, presetId = 'websba_90') {
  const num = Number(rawScore);
  if (!Number.isFinite(num)) {
    return { grade: null, remark: '—' };
  }
  const rounded = Math.round(Math.max(0, Math.min(100, num)));
  const preset = getGradingPreset(presetId);
  for (const band of preset.bands) {
    if (rounded >= band.min) {
      return { grade: band.grade, remark: band.remark };
    }
  }
  return { grade: 9, remark: 'Lowest' };
}

/**
 * Classifies a candidate's BECE aggregate into GES Pass/Needs Intervention and detailed tier.
 */
export function classifyBeceAggregate(aggregate) {
  if (aggregate === null || aggregate === undefined || !Number.isFinite(Number(aggregate))) {
    return {
      gesStanding: 'Pending',
      tierStanding: 'Pending',
      bandId: null,
      isGesPass: false,
      isQualityPass: false,
      isAutoPlaceEligible: false,
      isNearPass: false,
    };
  }
  const agg = Number(aggregate);
  const band =
    BECE_AGGREGATE_BANDS.find((b) => agg >= b.min && agg <= b.max) ||
    BECE_AGGREGATE_BANDS[BECE_AGGREGATE_BANDS.length - 1];
  return {
    gesStanding: agg <= 30 ? 'Pass' : 'Needs Intervention',
    tierStanding: band.standing,
    bandId: band.id,
    bandLabel: band.label,
    csspsHint: band.csspsHint,
    isGesPass: agg >= 6 && agg <= 30,
    isQualityPass: agg >= 6 && agg <= 24,
    isAutoPlaceEligible: agg >= 6 && agg <= 36,
    isNearPass: agg >= 31 && agg <= 36,
  };
}

/**
 * Normalizes a single subject cell entry across single-score (0-100) and split (Paper 1 0-40 + Paper 2 0-60) modes.
 * Distinguishes blank (unentered) from absent ('ABS') and genuine numeric 0.
 */
export function resolveMockScoreCell(cell, entryMode = BECE_ENTRY_MODES.TOTAL_100) {
  if (cell === null || cell === undefined || cell === '') {
    return { score: null, paper1: null, paper2: null, isEntered: false, isAbsent: false };
  }

  if (typeof cell === 'number' || typeof cell === 'string') {
    const str = String(cell).trim().toUpperCase();
    if (!str) return { score: null, paper1: null, paper2: null, isEntered: false, isAbsent: false };
    if (str === 'ABS' || str === 'A') {
      return { score: null, paper1: null, paper2: null, isEntered: false, isAbsent: true };
    }
    const n = Number(str);
    if (!Number.isFinite(n)) {
      return { score: null, paper1: null, paper2: null, isEntered: false, isAbsent: false };
    }
    const clamped = Math.round(Math.max(0, Math.min(100, n)) * 10) / 10;
    return { score: clamped, paper1: null, paper2: null, isEntered: true, isAbsent: false };
  }

  if (cell.absent === true) {
    return { score: null, paper1: null, paper2: null, isEntered: false, isAbsent: true };
  }

  if (entryMode === BECE_ENTRY_MODES.SPLIT_40_60) {
    const hasP1 = cell.paper1 !== '' && cell.paper1 !== null && cell.paper1 !== undefined;
    const hasP2 = cell.paper2 !== '' && cell.paper2 !== null && cell.paper2 !== undefined;
    if (hasP1 || hasP2) {
      const p1Num = hasP1 ? Math.max(0, Math.min(40, Number(cell.paper1) || 0)) : 0;
      const p2Num = hasP2 ? Math.max(0, Math.min(60, Number(cell.paper2) || 0)) : 0;
      const total = Math.round((p1Num + p2Num) * 10) / 10;
      return {
        score: Math.min(100, total),
        paper1: hasP1 ? Math.round(p1Num * 10) / 10 : null,
        paper2: hasP2 ? Math.round(p2Num * 10) / 10 : null,
        isEntered: true,
        isAbsent: false,
      };
    }
    // Fallback to score field if switched from total_100 mode
    if (cell.score !== '' && cell.score !== null && cell.score !== undefined) {
      const n = Number(cell.score);
      if (Number.isFinite(n)) {
        const clamped = Math.round(Math.max(0, Math.min(100, n)) * 10) / 10;
        return { score: clamped, paper1: null, paper2: null, isEntered: true, isAbsent: false };
      }
    }
    return { score: null, paper1: null, paper2: null, isEntered: false, isAbsent: false };
  }

  // Default total_100 mode
  if (cell.score !== '' && cell.score !== null && cell.score !== undefined) {
    const n = Number(cell.score);
    if (Number.isFinite(n)) {
      const clamped = Math.round(Math.max(0, Math.min(100, n)) * 10) / 10;
      return { score: clamped, paper1: null, paper2: null, isEntered: true, isAbsent: false };
    }
  }
  // Graceful read if mock previously entered paper1/paper2
  const hasP1 = cell.paper1 !== '' && cell.paper1 !== null && cell.paper1 !== undefined;
  const hasP2 = cell.paper2 !== '' && cell.paper2 !== null && cell.paper2 !== undefined;
  if (hasP1 || hasP2) {
    const p1Num = hasP1 ? Math.max(0, Math.min(40, Number(cell.paper1) || 0)) : 0;
    const p2Num = hasP2 ? Math.max(0, Math.min(60, Number(cell.paper2) || 0)) : 0;
    return {
      score: Math.round(Math.min(100, p1Num + p2Num) * 10) / 10,
      paper1: hasP1 ? Math.round(p1Num * 10) / 10 : null,
      paper2: hasP2 ? Math.round(p2Num * 10) / 10 : null,
      isEntered: true,
      isAbsent: false,
    };
  }

  return { score: null, paper1: null, paper2: null, isEntered: false, isAbsent: false };
}

export function normalizeMockSubjects(rawSubjects) {
  const list = Array.isArray(rawSubjects) && rawSubjects.length > 0 ? rawSubjects : BECE_DEFAULT_SUBJECTS;
  const seen = new Set();
  const normalized = [];
  for (const sub of list) {
    if (!sub || !sub.key) continue;
    const key = String(sub.key).trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const isCore = sub.group === 'CORE' || isBeceCoreSubject(sub);
    normalized.push({
      name: String(sub.name || key).trim(),
      key,
      short: String(sub.short || SUBJECT_SHORT_LABELS[key] || key.slice(0, 5).toUpperCase()).trim(),
      group: isCore ? 'CORE' : 'ELECTIVE',
    });
  }
  // Keep 4 Core subjects first for clean WAEC broadsheet layout
  return [
    ...normalized.filter((s) => s.group === 'CORE'),
    ...normalized.filter((s) => s.group !== 'CORE'),
  ];
}

export function createNewMockEntry(mockNumber = 1, overrides = {}) {
  const num = Math.max(1, Math.floor(Number(mockNumber) || 1));
  const id = overrides.id || `mock_${num}`;
  return {
    id,
    number: num,
    title: overrides.title || `MOCK ${num}`,
    examDate: overrides.examDate || '',
    nextMockDate: overrides.nextMockDate || '',
    gradingPreset: overrides.gradingPreset || 'websba_90',
    entryMode: overrides.entryMode || BECE_ENTRY_MODES.TOTAL_100,
    timesOpen: Number(overrides.timesOpen) > 0 ? Number(overrides.timesOpen) : DEFAULT_TIMES_OPEN,
    createdAt: overrides.createdAt || new Date().toISOString(),
    scores: overrides.scores && typeof overrides.scores === 'object' ? overrides.scores : {},
    candidateMeta:
      overrides.candidateMeta && typeof overrides.candidateMeta === 'object' ? overrides.candidateMeta : {},
  };
}

/**
 * Counts how many score cells and distinct candidates have entered scores (or ABS) in a mock.
 * Used to give Headmasters clear safety feedback before permanently deleting a mock.
 */
export function countMockEnteredScores(mock) {
  const scoresMap = mock?.scores && typeof mock.scores === 'object' ? mock.scores : {};
  const entryMode = mock?.entryMode || BECE_ENTRY_MODES.TOTAL_100;
  let totalCells = 0;
  const candidateSns = new Set();

  for (const subjectScores of Object.values(scoresMap)) {
    if (!subjectScores || typeof subjectScores !== 'object') continue;
    for (const [snKey, rawCell] of Object.entries(subjectScores)) {
      const resolved = resolveMockScoreCell(rawCell, entryMode);
      if (resolved.isEntered || resolved.isAbsent) {
        totalCells += 1;
        candidateSns.add(String(snKey));
      }
    }
  }

  return {
    totalCells,
    candidatesWithScores: candidateSns.size,
  };
}

/**
 * Pure helper to safely remove an accidentally created mock from a Basic 9 Mock Portal payload.
 * Prevents deleting the last remaining mock and picks the nearest remaining mock if activeMockId was deleted.
 */
export function removeMockFromPortalData(portalData, mockIdToDelete) {
  const mocksMap = portalData?.mocks && typeof portalData.mocks === 'object' ? portalData.mocks : {};
  const existingKeys = Object.keys(mocksMap);

  if (!mockIdToDelete || !Object.prototype.hasOwnProperty.call(mocksMap, mockIdToDelete)) {
    return { ok: false, error: 'Selected mock could not be found.' };
  }
  if (existingKeys.length <= 1) {
    return {
      ok: false,
      error: 'You cannot delete the only remaining mock. At least one mock is required.',
    };
  }

  const orderedBefore = Object.values(mocksMap).sort((a, b) => {
    const na = Number(a?.number) || parseInt(String(a?.id || '').replace(/\D/g, ''), 10) || 0;
    const nb = Number(b?.number) || parseInt(String(b?.id || '').replace(/\D/g, ''), 10) || 0;
    return na - nb;
  });
  const deletedIdx = orderedBefore.findIndex((m) => m?.id === mockIdToDelete);
  const deletedMock = mocksMap[mockIdToDelete];

  const nextMocks = {};
  for (const [k, v] of Object.entries(mocksMap)) {
    if (k !== mockIdToDelete) {
      nextMocks[k] = v;
    }
  }

  const remainingOrdered = orderedBefore.filter((m) => m?.id !== mockIdToDelete);
  let nextActiveMockId = portalData.activeMockId;
  if (!nextActiveMockId || nextActiveMockId === mockIdToDelete || !nextMocks[nextActiveMockId]) {
    const fallbackIdx = Math.max(0, Math.min(deletedIdx - 1, remainingOrdered.length - 1));
    nextActiveMockId = remainingOrdered[fallbackIdx]?.id || Object.keys(nextMocks)[0];
  }

  return {
    ok: true,
    deletedMock,
    nextActiveMockId,
    nextData: {
      ...portalData,
      mocks: nextMocks,
      activeMockId: nextActiveMockId,
    },
  };
}

export function createInitialMockPortalData({
  coordinatorName = 'Basic 9 Mock Coordinator',
  schoolName = '',
  district = '',
  academicYear = '2026/2027',
  institutionId = '',
  headTeacherName = '',
  subjects = BECE_DEFAULT_SUBJECTS,
  candidates = [],
} = {}) {
  const mock1 = createNewMockEntry(1);
  return {
    portalType: BECE_MOCK_PORTAL_TYPE,
    institutionId: String(institutionId || '').trim(),
    metadata: {
      schoolName: String(schoolName || '').trim(),
      district: String(district || '').trim(),
      academicYear: String(academicYear || '2026/2027').trim(),
      classLevel: 'Basic 9',
      level: 'JHS',
      coordinatorName: String(coordinatorName || '').trim(),
      headTeacherName: String(headTeacherName || '').trim(),
      beceExamDate: '',
      subjects: normalizeMockSubjects(subjects),
    },
    candidates: Array.isArray(candidates) ? candidates : [],
    activeMockId: mock1.id,
    mocks: {
      [mock1.id]: mock1,
    },
    smsLogs: [],
    activeParentReportLinks: [],
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Generates a tailored, parent-friendly BECE Readiness Advisory for a candidate's Mock Report Card.
 */
export function buildBeceReadinessAdvisory(candidateResult) {
  if (!candidateResult) return '';
  const firstName = String(candidateResult.name || 'Candidate').trim().split(/\s+/)[0] || 'Candidate';
  const agg = candidateResult.aggregate;

  if (candidateResult.isAbsent || agg === null || agg === undefined) {
    return `${firstName} did not complete sufficient mock papers for a BECE Aggregate calculation. Parents are kindly advised to verify attendance and ensure full participation in upcoming mock exams.`;
  }

  const coreSubs = Object.values(candidateResult.subjects || {}).filter((s) => s.group === 'CORE');
  const weakCores = coreSubs
    .filter((s) => s.isEntered && s.grade >= 7)
    .sort((a, b) => a.score - b.score);
  const moderateCores = coreSubs
    .filter((s) => s.isEntered && s.grade >= 5 && s.grade <= 6)
    .sort((a, b) => a.score - b.score);

  const fmtList = (list) =>
    list
      .map((s) => `${s.name.replace(/ Language$/i, '')} (${Math.round(s.score)}%)`)
      .join(', ');

  if (agg <= 15) {
    if (weakCores.length > 0) {
      return `Distinction Standing (Aggregate ${agg}): ${firstName} is performing at Category A level, though ${fmtList(weakCores)} needs extra revision to protect a top placement. Maintain timed WAEC past-paper drills daily.`;
    }
    return `Distinction Standing (Aggregate ${agg}): ${firstName} demonstrated strong BECE readiness across core and elective papers. Parents are encouraged to sustain a balanced daily revision timetable and timed BECE past-question practice.`;
  }

  if (agg <= 24) {
    const focusList = weakCores.length > 0 ? weakCores : moderateCores.slice(0, 2);
    if (focusList.length > 0) {
      return `Merit Standing (Aggregate ${agg}): ${firstName} is on track for a strong SHS placement. Targeted 30-minute daily revision in ${fmtList(focusList)} can elevate this candidate into the Distinction bracket (Agg 6–15).`;
    }
    return `Merit Standing (Aggregate ${agg}): ${firstName} is progressing steadily toward BECE. Encourage consistent weekly past-paper practice and review of marking schemes to push into single-digit or low-teen aggregate.`;
  }

  if (agg <= 30) {
    if (weakCores.length > 0) {
      return `Core Subject Alert (Aggregate ${agg}): ${firstName} achieved a qualifying BECE pass, but requires targeted support in ${fmtList(weakCores)}. Parents are kindly advised to supervise 45 minutes of daily revision using BECE past papers and attend scheduled weekend remedial clinics.`;
    }
    return `Qualifying Pass (Aggregate ${agg}): ${firstName} meets the GES pass benchmark (6–30), but needs sharper exam technique to widen the safety margin before BECE. Supervise 45 minutes of daily past-paper practice at home.`;
  }

  if (agg <= 36) {
    const targets = (weakCores.length > 0 ? weakCores : coreSubs.filter((s) => s.isEntered).sort((a, b) => a.score - b.score)).slice(0, 2);
    const gap = agg - 30;
    return `Near-Pass Priority Alert (Aggregate ${agg}): ${firstName} is only ${gap} aggregate point${gap === 1 ? '' : 's'} away from the GES Pass benchmark (30). Focused coaching in ${targets.length > 0 ? fmtList(targets) : 'Core subjects'} plus mandatory weekend remedial classes can quickly lift this learner into a Pass.`;
  }

  const urgentTargets = (weakCores.length > 0 ? weakCores : coreSubs.filter((s) => s.isEntered).sort((a, b) => a.score - b.score)).slice(0, 3);
  return `Urgent BECE Intervention Required (Aggregate ${agg}): ${firstName} needs immediate structured support in ${urgentTargets.length > 0 ? fmtList(urgentTargets) : 'Core English, Mathematics, and Science'}. Parents are strongly advised to meet the Basic 9 class teacher, enforce daily supervised study, and ensure attendance at all remedial clinics.`;
}

/**
 * Computes full candidate rankings, WAEC Best-6 Aggregates, GES 6-30 Pass Rate,
 * Gender Disaggregation, Subject Grade 1-9 Matrix, Near-Pass Rescue Cohort, and Core Drag Alerts.
 */
export function computeMockAnalysis({ candidates = [], mock = {}, subjects = BECE_DEFAULT_SUBJECTS } = {}) {
  const activeSubjects = normalizeMockSubjects(subjects);
  const presetId = mock?.gradingPreset || 'websba_90';
  const entryMode = mock?.entryMode || BECE_ENTRY_MODES.TOTAL_100;
  const scoresMap = mock?.scores && typeof mock.scores === 'object' ? mock.scores : {};
  const metaMap = mock?.candidateMeta && typeof mock.candidateMeta === 'object' ? mock.candidateMeta : {};
  const maxPossibleTotal = activeSubjects.length * 100;

  const cleanCandidates = [...(Array.isArray(candidates) ? candidates : [])].sort(
    (a, b) => (Number(a.sn) || 0) - (Number(b.sn) || 0)
  );

  // 1. Determine which subjects actually have at least 1 score entered class-wide
  const enteredSubjectsCountMap = {};
  activeSubjects.forEach((sub) => {
    enteredSubjectsCountMap[sub.key] = 0;
  });

  const rawRows = cleanCandidates.map((cand) => {
    const cMeta = metaMap[cand.sn] || {};
    const wholeAbsent = cMeta.absent === true;
    const subjectEntries = {};
    let enteredCount = 0;
    let totalScore = 0;

    activeSubjects.forEach((sub) => {
      const rawCell = scoresMap?.[sub.key]?.[cand.sn];
      const resolved = wholeAbsent
        ? { score: null, paper1: null, paper2: null, isEntered: false, isAbsent: true }
        : resolveMockScoreCell(rawCell, entryMode);

      if (resolved.isEntered) {
        enteredCount += 1;
        totalScore += resolved.score;
        enteredSubjectsCountMap[sub.key] = (enteredSubjectsCountMap[sub.key] || 0) + 1;
      }

      const graded = resolved.isEntered
        ? gradeMockScore(resolved.score, presetId)
        : { grade: null, remark: resolved.isAbsent ? 'ABS' : '—' };

      subjectEntries[sub.key] = {
        key: sub.key,
        name: sub.name,
        short: sub.short,
        group: sub.group,
        score: resolved.score,
        paper1: resolved.paper1,
        paper2: resolved.paper2,
        isEntered: resolved.isEntered,
        isAbsent: resolved.isAbsent,
        grade: graded.grade,
        remark: graded.remark,
        rank: '—',
        isBestSix: false,
        displayGroup: sub.group,
      };
    });

    const isSat = !wholeAbsent && enteredCount > 0;
    return {
      ...cand,
      sn: cand.sn,
      indexNumber: String(cand.indexNumber || '').trim(),
      name: String(cand.name || '').trim(),
      gender: String(cand.gender || '').trim().toUpperCase(),
      attendance: cMeta.attendance ?? cand.attendance ?? '',
      conduct: cMeta.conduct ?? cand.conduct ?? '',
      interest: cMeta.interest ?? cand.interest ?? '',
      remarks: cMeta.remarks ?? cand.remarks ?? '',
      isAbsent: wholeAbsent,
      isSat,
      enteredCount,
      totalScore: Math.round(totalScore * 10) / 10,
      subjects: subjectEntries,
    };
  });

  // Subjects that actually have marks recorded in this mock
  const writtenSubjectKeys = activeSubjects
    .filter((sub) => (enteredSubjectsCountMap[sub.key] || 0) > 0)
    .map((sub) => sub.key);
  const writtenSubjectCount = writtenSubjectKeys.length;

  // 2. Compute per-subject ranks ONLY among candidates who actually have an entered score in that subject
  activeSubjects.forEach((sub) => {
    const scored = rawRows
      .filter((row) => row.subjects[sub.key]?.isEntered)
      .sort((a, b) => b.subjects[sub.key].score - a.subjects[sub.key].score);

    let lastScore = null;
    let lastRank = 0;
    scored.forEach((row, idx) => {
      const sc = row.subjects[sub.key].score;
      const rankNum = lastScore !== null && sc === lastScore ? lastRank : idx + 1;
      lastScore = sc;
      lastRank = rankNum;
      row.subjects[sub.key].rank = getOrdinalSuffix(rankNum);
      row.subjects[sub.key].rankNum = rankNum;
    });
  });

  // 3. Compute WAEC BECE Aggregate (4 Core + Best 2 Electives) for every candidate who sat
  const coreSubjects = activeSubjects.filter((s) => s.group === 'CORE');
  const electiveSubjects = activeSubjects.filter((s) => s.group !== 'CORE');

  const computedRows = rawRows.map((row) => {
    let aggregate = null;
    let coreSum = null;
    let bestTwoSum = null;
    const bestSixKeys = [];

    if (row.isSat && coreSubjects.length >= 4 && electiveSubjects.length >= 2) {
      // 4 Compulsory Core subjects (missing core paper treated as Grade 9 for sat candidates, matching WAEC)
      const chosenCores = coreSubjects.slice(0, 4).map((sub) => {
        const entry = row.subjects[sub.key];
        const effGrade = entry.isEntered ? entry.grade : 9;
        return { key: sub.key, grade: effGrade, score: entry.isEntered ? entry.score : -1, isEntered: entry.isEntered };
      });

      // Best 2 Electives: lowest numeric grade, tie-broken by highest raw score, preferring entered papers
      const sortedElectives = electiveSubjects
        .map((sub) => {
          const entry = row.subjects[sub.key];
          const effGrade = entry.isEntered ? entry.grade : 9;
          return { key: sub.key, grade: effGrade, score: entry.isEntered ? entry.score : -1, isEntered: entry.isEntered };
        })
        .sort((a, b) => {
          if (a.isEntered !== b.isEntered) return a.isEntered ? -1 : 1;
          if (a.grade !== b.grade) return a.grade - b.grade;
          return b.score - a.score;
        });

      const bestTwo = sortedElectives.slice(0, 2);
      coreSum = chosenCores.reduce((acc, item) => acc + item.grade, 0);
      bestTwoSum = bestTwo.reduce((acc, item) => acc + item.grade, 0);
      aggregate = coreSum + bestTwoSum;

      chosenCores.forEach((c) => {
        bestSixKeys.push(c.key);
        row.subjects[c.key].isBestSix = true;
        row.subjects[c.key].displayGroup = 'CORE';
      });
      bestTwo.forEach((e) => {
        bestSixKeys.push(e.key);
        row.subjects[e.key].isBestSix = true;
        row.subjects[e.key].displayGroup = 'ELECTIVE (BEST 2)';
      });
    }

    const standingInfo = classifyBeceAggregate(aggregate);
    const fullMeanAvg =
      activeSubjects.length > 0 && row.isSat
        ? Math.round((row.totalScore / activeSubjects.length) * 10) / 10
        : 0;
    const writtenMeanAvg =
      writtenSubjectCount > 0 && row.isSat
        ? Math.round((row.totalScore / writtenSubjectCount) * 10) / 10
        : 0;

    const enriched = {
      ...row,
      aggregate,
      aggregateFormatted: aggregate !== null ? String(aggregate).padStart(2, '0') : '—',
      coreSum,
      bestTwoSum,
      bestSixKeys,
      maxPossibleTotal,
      writtenMaxTotal: writtenSubjectCount * 100,
      meanAverage: fullMeanAvg,
      writtenAverage: writtenMeanAvg,
      gesStanding: row.isAbsent ? 'Absent' : standingInfo.gesStanding,
      tierStanding: row.isAbsent ? 'Absent' : standingInfo.tierStanding,
      bandId: standingInfo.bandId,
      csspsHint: standingInfo.csspsHint || '',
      isGesPass: standingInfo.isGesPass,
      isQualityPass: standingInfo.isQualityPass,
      isAutoPlaceEligible: standingInfo.isAutoPlaceEligible,
      isNearPass: standingInfo.isNearPass,
      position: '—',
      positionNum: null,
    };
    enriched.advisoryText = buildBeceReadinessAdvisory(enriched);
    return enriched;
  });

  // 4. Rank candidates Best-to-Worst: Aggregate ASC -> Total Raw Score DESC -> Core Sum ASC (WAEC/CSSPS authentic!)
  const rankedSat = computedRows
    .filter((r) => r.isSat && r.aggregate !== null)
    .sort((a, b) => {
      if (a.aggregate !== b.aggregate) return a.aggregate - b.aggregate;
      if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
      if ((a.coreSum ?? 99) !== (b.coreSum ?? 99)) return (a.coreSum ?? 99) - (b.coreSum ?? 99);
      return a.name.localeCompare(b.name);
    });

  let prevKey = null;
  let prevRankNum = 0;
  rankedSat.forEach((row, idx) => {
    const tieKey = `${row.aggregate}|${row.totalScore}`;
    const posNum = prevKey === tieKey ? prevRankNum : idx + 1;
    prevKey = tieKey;
    prevRankNum = posNum;
    row.positionNum = posNum;
    row.position = getOrdinalSuffix(posNum);
  });

  const nonSat = computedRows
    .filter((r) => !r.isSat || r.aggregate === null)
    .sort((a, b) => (Number(a.sn) || 0) - (Number(b.sn) || 0));

  const rankedCandidates = [...rankedSat, ...nonSat];

  // 5. Headline GES Statistics
  const registeredCount = computedRows.length;
  const satCount = rankedSat.length;
  const absentCount = computedRows.filter((r) => r.isAbsent).length;
  const unenteredCount = registeredCount - satCount - absentCount;

  const pass6to30Count = rankedSat.filter((r) => r.isGesPass).length;
  const quality6to24Count = rankedSat.filter((r) => r.isQualityPass).length;
  const autoPlace6to36Count = rankedSat.filter((r) => r.isAutoPlaceEligible).length;

  const pct = (part, whole) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0);

  const meanAggregate =
    satCount > 0
      ? Math.round((rankedSat.reduce((sum, r) => sum + r.aggregate, 0) / satCount) * 10) / 10
      : null;
  const meanTotal =
    satCount > 0
      ? Math.round((rankedSat.reduce((sum, r) => sum + r.totalScore, 0) / satCount) * 10) / 10
      : 0;
  const bestAggregate = satCount > 0 ? rankedSat[0].aggregate : null;
  const worstAggregate = satCount > 0 ? rankedSat[rankedSat.length - 1].aggregate : null;

  // 6. 6-Tier Aggregate Band Breakdown (with Boys / Girls split)
  const bandDistribution = BECE_AGGREGATE_BANDS.map((band) => {
    const matches = rankedSat.filter((r) => r.aggregate >= band.min && r.aggregate <= band.max);
    const boys = matches.filter((r) => r.gender === 'M' || r.gender === 'MALE').length;
    const girls = matches.filter((r) => r.gender === 'F' || r.gender === 'FEMALE').length;
    return {
      ...band,
      count: matches.length,
      percent: pct(matches.length, satCount),
      boys,
      girls,
    };
  });

  // 7. Gender-Disaggregated Analysis (Mandatory for GES Municipal Directorate Reports)
  const buildGenderStats = (subset) => {
    const sat = subset.filter((r) => r.isSat && r.aggregate !== null);
    const abs = subset.filter((r) => r.isAbsent).length;
    const passed = sat.filter((r) => r.isGesPass).length;
    const quality = sat.filter((r) => r.isQualityPass).length;
    const meanAgg =
      sat.length > 0
        ? Math.round((sat.reduce((acc, r) => acc + r.aggregate, 0) / sat.length) * 10) / 10
        : null;
    const bestAgg = sat.length > 0 ? Math.min(...sat.map((r) => r.aggregate)) : null;

    const subjectPassRate = (matchRe) => {
      const subObj = activeSubjects.find((s) => matchRe.test(`${s.name} ${s.key}`));
      if (!subObj) return null;
      const satSub = sat.filter((r) => r.subjects[subObj.key]?.isEntered);
      if (satSub.length === 0) return null;
      const passSub = satSub.filter((r) => r.subjects[subObj.key].grade <= 6).length;
      return pct(passSub, satSub.length);
    };

    return {
      registered: subset.length,
      sat: sat.length,
      absent: abs,
      pass6to30Count: passed,
      pass6to30Rate: pct(passed, sat.length),
      quality6to24Count: quality,
      quality6to24Rate: pct(quality, sat.length),
      meanAggregate: meanAgg,
      bestAggregate: bestAgg,
      mathsPassRate: subjectPassRate(/\bmath/i),
      sciencePassRate: subjectPassRate(/\bscience\b/i),
      englishPassRate: subjectPassRate(/\benglish\b|eng\.?\s*lang/i),
    };
  };

  const boysList = computedRows.filter((r) => r.gender === 'M' || r.gender === 'MALE');
  const girlsList = computedRows.filter((r) => r.gender === 'F' || r.gender === 'FEMALE');
  const genderBreakdown = {
    M: buildGenderStats(boysList),
    F: buildGenderStats(girlsList),
    total: buildGenderStats(computedRows),
  };

  // 8. Subject-by-Subject Grade 1-9 Distribution Matrix
  const subjectAnalytics = activeSubjects.map((sub) => {
    const entries = computedRows.map((r) => r.subjects[sub.key]);
    const entered = entries.filter((e) => e.isEntered);
    const absent = entries.filter((e) => e.isAbsent).length;
    const gradeCounts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0, 9: 0 };
    entered.forEach((e) => {
      if (e.grade >= 1 && e.grade <= 9) gradeCounts[e.grade] += 1;
    });

    const meanScore =
      entered.length > 0
        ? Math.round((entered.reduce((sum, e) => sum + e.score, 0) / entered.length) * 10) / 10
        : 0;
    const meanGrade =
      entered.length > 0
        ? Math.round((entered.reduce((sum, e) => sum + e.grade, 0) / entered.length) * 10) / 10
        : null;

    const p1Entries = entered.filter((e) => e.paper1 !== null);
    const p2Entries = entered.filter((e) => e.paper2 !== null);
    const paper1Mean =
      p1Entries.length > 0
        ? Math.round((p1Entries.reduce((sum, e) => sum + e.paper1, 0) / p1Entries.length) * 10) / 10
        : null;
    const paper2Mean =
      p2Entries.length > 0
        ? Math.round((p2Entries.reduce((sum, e) => sum + e.paper2, 0) / p2Entries.length) * 10) / 10
        : null;

    const highProfCount = gradeCounts[1] + gradeCounts[2] + gradeCounts[3];
    const passCount = highProfCount + gradeCounts[4] + gradeCounts[5] + gradeCounts[6];
    const failCount = gradeCounts[7] + gradeCounts[8] + gradeCounts[9];

    return {
      ...sub,
      enteredCount: entered.length,
      absentCount: absent,
      isWritten: entered.length > 0,
      meanScore,
      meanGrade,
      paper1Mean,
      paper2Mean,
      gradeCounts,
      highProfCount,
      highProfRate: pct(highProfCount, entered.length),
      passCount,
      passRate: pct(passCount, entered.length),
      failCount,
      failRate: pct(failCount, entered.length),
    };
  });

  // 9. Near-Pass Rescue Cohort (Aggregate 31–36)
  const nearPassRescue = rankedSat
    .filter((r) => r.isNearPass)
    .map((r) => {
      const gap = r.aggregate - 30;
      const bestSixEntries = r.bestSixKeys
        .map((k) => r.subjects[k])
        .filter((s) => s && s.isEntered)
        .sort((a, b) => b.grade - a.grade || a.score - b.score);
      const primaryTargets = bestSixEntries.slice(0, 2);
      return {
        sn: r.sn,
        indexNumber: r.indexNumber,
        name: r.name,
        gender: r.gender,
        aggregate: r.aggregate,
        pointsAbove30: gap,
        totalScore: r.totalScore,
        targets: primaryTargets.map((t) => ({
          name: t.name,
          short: t.short,
          group: t.group,
          score: t.score,
          grade: t.grade,
        })),
        actionTip:
          primaryTargets.length > 0
            ? `Target ${primaryTargets.map((t) => `${t.short} (${Math.round(t.score)}%, Gr ${t.grade})`).join(' & ')} to cut ${gap} pt${gap === 1 ? '' : 's'} into Pass (30)`
            : `Needs ${gap} aggregate point${gap === 1 ? '' : 's'} to reach Pass (30)`,
      };
    });

  // 10. Core Subject Drag Detector (strong electives Gr 1–4, dragged by weak Core Gr 7–9)
  const coreDragCandidates = rankedSat
    .filter((r) => {
      const strongElectives = Object.values(r.subjects).filter(
        (s) => s.group !== 'CORE' && s.isEntered && s.grade <= 4
      );
      const weakCores = Object.values(r.subjects).filter(
        (s) => s.group === 'CORE' && s.isEntered && s.grade >= 7
      );
      return strongElectives.length >= 1 && weakCores.length >= 1;
    })
    .map((r) => {
      const weakCores = Object.values(r.subjects)
        .filter((s) => s.group === 'CORE' && s.isEntered && s.grade >= 7)
        .sort((a, b) => a.score - b.score);
      const bestElectives = Object.values(r.subjects)
        .filter((s) => s.group !== 'CORE' && s.isEntered && s.grade <= 4)
        .sort((a, b) => a.grade - b.grade || b.score - a.score)
        .slice(0, 2);
      return {
        sn: r.sn,
        indexNumber: r.indexNumber,
        name: r.name,
        aggregate: r.aggregate,
        bestElectives: bestElectives.map((e) => `${e.short} (${e.grade})`),
        weakCores: weakCores.map((c) => `${c.short} (${Math.round(c.score)}%, Gr ${c.grade})`),
      };
    });

  return {
    subjects: activeSubjects,
    writtenSubjectKeys,
    writtenSubjectCount,
    gradingPreset: getGradingPreset(presetId),
    entryMode,
    candidatesBySn: computedRows,
    rankedCandidates,
    overview: {
      registered: registeredCount,
      sat: satCount,
      absent: absentCount,
      unentered: unenteredCount,
      pass6to30Count,
      pass6to30Rate: pct(pass6to30Count, satCount),
      quality6to24Count,
      quality6to24Rate: pct(quality6to24Count, satCount),
      autoPlace6to36Count,
      autoPlace6to36Rate: pct(autoPlace6to36Count, satCount),
      bestAggregate,
      worstAggregate,
      meanAggregate,
      meanTotal,
      maxPossibleTotal,
      bestCandidate: rankedSat[0] || null,
    },
    bandDistribution,
    genderBreakdown,
    subjectAnalytics,
    nearPassRescue,
    coreDragCandidates,
  };
}

/**
 * Tracks multi-mock class pass-rate progression and per-candidate aggregate trajectory across Mock 1..N.
 */
export function computeMockProgression({ candidates = [], mocks = {}, subjects = BECE_DEFAULT_SUBJECTS } = {}) {
  const orderedMocks = Object.values(mocks || {}).sort((a, b) => {
    const na = Number(a?.number) || parseInt(String(a?.id || '').replace(/\D/g, ''), 10) || 0;
    const nb = Number(b?.number) || parseInt(String(b?.id || '').replace(/\D/g, ''), 10) || 0;
    if (na !== nb) return na - nb;
    return String(a?.title || '').localeCompare(String(b?.title || ''));
  });

  const mockSeries = [];
  const candBySn = new Map();

  orderedMocks.forEach((m) => {
    const analysis = computeMockAnalysis({ candidates, mock: m, subjects });
    mockSeries.push({
      id: m.id,
      title: m.title || m.id,
      examDate: m.examDate || '',
      sat: analysis.overview.sat,
      pass6to30Count: analysis.overview.pass6to30Count,
      pass6to30Rate: analysis.overview.pass6to30Rate,
      quality6to24Rate: analysis.overview.quality6to24Rate,
      meanAggregate: analysis.overview.meanAggregate,
      bestAggregate: analysis.overview.bestAggregate,
      boysPassRate: analysis.genderBreakdown.M.pass6to30Rate,
      girlsPassRate: analysis.genderBreakdown.F.pass6to30Rate,
    });

    analysis.candidatesBySn.forEach((c) => {
      if (!candBySn.has(c.sn)) {
        candBySn.set(c.sn, {
          sn: c.sn,
          indexNumber: c.indexNumber,
          name: c.name,
          gender: c.gender,
          history: [],
        });
      }
      candBySn.get(c.sn).history.push({
        mockId: m.id,
        mockTitle: m.title || m.id,
        aggregate: c.aggregate,
        totalScore: c.totalScore,
        position: c.position,
        isSat: c.isSat,
        isGesPass: c.isGesPass,
      });
    });
  });

  const candidateTrajectories = [...candBySn.values()].map((entry) => {
    const satPoints = entry.history.filter((h) => h.isSat && h.aggregate !== null);
    const first = satPoints[0] || null;
    const latest = satPoints[satPoints.length - 1] || null;
    const prev = satPoints.length >= 2 ? satPoints[satPoints.length - 2] : null;
    // Lower BECE aggregate is BETTER, so negative delta (e.g., 34 -> 27 = -7) means improvement!
    const deltaFromFirst =
      first && latest && satPoints.length >= 2 ? latest.aggregate - first.aggregate : null;
    const deltaFromPrev =
      prev && latest ? latest.aggregate - prev.aggregate : null;

    let trend = 'steady';
    if (deltaFromPrev !== null) {
      if (deltaFromPrev <= -2) trend = 'improved';
      else if (deltaFromPrev >= 2) trend = 'declined';
    }

    return {
      ...entry,
      latestAggregate: latest ? latest.aggregate : null,
      firstAggregate: first ? first.aggregate : null,
      deltaFromFirst,
      deltaFromPrev,
      trend,
    };
  });

  return {
    orderedMocks,
    mockSeries,
    candidateTrajectories,
  };
}

/**
 * Auto-generates sequential 10-digit WAEC BECE index numbers for candidates
 * (e.g., centrePrefix = "0703070", startSeq = 1 -> "0703070001", "0703070002", ...).
 */
export function generateSequentialIndexNumbers(
  candidates = [],
  centrePrefix = '',
  startSeq = 1,
  { overwriteExisting = false } = {}
) {
  const cleanPrefix = String(centrePrefix || '').replace(/\D/g, '');
  if (!cleanPrefix) return candidates;
  const seqStart = Math.max(1, Math.floor(Number(startSeq) || 1));
  const padLen = Math.max(3, 10 - cleanPrefix.length);

  let nextNum = seqStart;
  return (Array.isArray(candidates) ? candidates : []).map((cand) => {
    const existing = String(cand.indexNumber || '').trim();
    if (existing && !overwriteExisting) {
      return cand;
    }
    const indexNumber = `${cleanPrefix}${String(nextNum).padStart(padLen, '0')}`;
    nextNum += 1;
    return { ...cand, indexNumber };
  });
}

/**
 * Merges learners from one or more existing WebSBA Basic 9 class docs (`BS. 9`, `BS. 9A`, `JHS 3`, etc.)
 * into the Mock Portal candidate list without wiping existing WAEC index numbers or mock scores.
 * Copies full learner details: name, normalized gender, date of birth (dob), parent name, parent phone,
 * studentId, sourceClass, and optional per-mock meta (attendance, conduct, interest).
 */
export function syncCandidatesFromBs9Rosters(
  existingCandidates = [],
  bs9StudentsList = [],
  { overwriteContacts = false } = {}
) {
  const existing = Array.isArray(existingCandidates) ? existingCandidates.map((c) => ({ ...c })) : [];
  const incoming = Array.isArray(bs9StudentsList) ? bs9StudentsList : [];

  const normGender = (g) => {
    const u = String(g || '').trim().toUpperCase();
    if (u === 'M' || u === 'MALE' || u === 'BOY') return 'M';
    if (u === 'F' || u === 'FEMALE' || u === 'GIRL') return 'F';
    return '';
  };

  const looksLikeValidPhone = (p) => {
    const digits = String(p || '').replace(/\D/g, '');
    return digits.length >= 9 && digits.length <= 14;
  };

  const byStudentId = new Map();
  const byNormName = new Map();
  let maxSn = 0;

  existing.forEach((c) => {
    const snNum = Number(c.sn) || 0;
    if (snNum > maxSn) maxSn = snNum;
    if (c.studentId) byStudentId.set(String(c.studentId), c);
    const norm = String(c.name || '').trim().toUpperCase().replace(/\s+/g, ' ');
    if (norm) byNormName.set(norm, c);
  });

  let addedCount = 0;
  let updatedCount = 0;
  const importedMetaBySn = {};

  incoming.forEach((stu) => {
    const cleanName = String(stu?.name || '').trim();
    if (!cleanName) return;
    const norm = cleanName.toUpperCase().replace(/\s+/g, ' ');
    const inGender = normGender(stu.gender);
    const inParentName = String(stu.parentName || '').trim();
    const inParentPhone = String(stu.parentPhone || '').trim();
    const inDob = String(stu.dateOfBirth || stu.dob || '').trim();
    const inSourceClass = String(stu.sourceClass || '').trim();

    const matched =
      (stu.studentId && byStudentId.get(String(stu.studentId))) ||
      byNormName.get(norm);

    let targetSn;
    if (matched) {
      let changed = false;
      if (inParentName && (overwriteContacts || !matched.parentName) && matched.parentName !== inParentName) {
        matched.parentName = inParentName;
        changed = true;
      }
      if (
        inParentPhone &&
        (overwriteContacts || !matched.parentPhone || (!looksLikeValidPhone(matched.parentPhone) && looksLikeValidPhone(inParentPhone))) &&
        matched.parentPhone !== inParentPhone
      ) {
        matched.parentPhone = inParentPhone;
        changed = true;
      }
      if (inDob && (overwriteContacts || !matched.dob) && matched.dob !== inDob) {
        matched.dob = inDob;
        changed = true;
      }
      if (inGender && (overwriteContacts || !matched.gender) && matched.gender !== inGender) {
        matched.gender = inGender;
        changed = true;
      }
      if (stu.studentId && !matched.studentId) {
        matched.studentId = String(stu.studentId);
        changed = true;
      }
      if (inSourceClass && !matched.sourceClass) {
        matched.sourceClass = inSourceClass;
        changed = true;
      }
      if (changed) updatedCount += 1;
      targetSn = matched.sn;
    } else {
      maxSn += 1;
      const created = {
        sn: maxSn,
        studentId: stu.studentId || '',
        indexNumber: '',
        name: cleanName.toUpperCase(),
        gender: inGender,
        dob: inDob,
        parentName: inParentName,
        parentPhone: inParentPhone,
        sourceClass: inSourceClass,
      };
      existing.push(created);
      if (created.studentId) byStudentId.set(created.studentId, created);
      byNormName.set(norm, created);
      addedCount += 1;
      targetSn = created.sn;
    }

    const attNum = Number(stu.attendance);
    const metaPatch = {};
    if (Number.isFinite(attNum) && attNum > 0) metaPatch.attendance = String(attNum);
    if (stu.conduct && String(stu.conduct).trim()) metaPatch.conduct = String(stu.conduct).trim();
    if (stu.interest && String(stu.interest).trim()) metaPatch.interest = String(stu.interest).trim();
    if (Object.keys(metaPatch).length > 0) {
      importedMetaBySn[targetSn] = metaPatch;
    }
  });

  return {
    candidates: existing,
    addedCount,
    updatedCount,
    importedMetaBySn,
  };
}

/**
 * Builds a 30-day mobile parent report snapshot (`assessmentMode: 'bece_mock'`)
 * for the PublicParentReportView when parents tap a BECE Mock SMS link.
 */
export function buildBeceMockParentSnapshot({
  candidateResult,
  mock = {},
  metadata = {},
  institution = null,
  analysis = null,
  mockDocUid = '',
  token = '',
  nowMs = Date.now(),
}) {
  const issuedMs = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const expiresAtMs = issuedMs + PARENT_REPORT_TTL_MS;
  const cleanToken = String(token || '').trim().toLowerCase();
  const schoolName =
    String(institution?.schoolName || institution?.name || metadata?.schoolName || 'Our School').trim() ||
    'Our School';

  const rawCoordName = String(metadata?.coordinatorName || metadata?.teacherName || '').trim();
  const teacherName =
    rawCoordName && rawCoordName.toLowerCase() !== 'new teacher' && rawCoordName.toLowerCase() !== 'teacher'
      ? rawCoordName
      : '';

  const subjectsArr = (analysis?.subjects || BECE_DEFAULT_SUBJECTS).map((sub) => {
    const s = candidateResult?.subjects?.[sub.key] || {};
    return {
      name: sub.name,
      short: sub.short,
      group: s.displayGroup || sub.group,
      isCore: String(s.displayGroup || sub.group || '').toUpperCase() === 'CORE',
      isBestSix: Boolean(s.isBestSix),
      isEntered: Boolean(s.isEntered),
      isAbsent: Boolean(s.isAbsent),
      total: s.isEntered ? s.score : null,
      paper1: s.paper1 ?? null,
      paper2: s.paper2 ?? null,
      grade: s.isEntered ? String(s.grade) : s.isAbsent ? 'ABS' : '-',
      rank: s.isEntered ? s.rank : '-',
      remark: s.remark || '-',
    };
  });

  return {
    isParentReportSnapshot: true,
    version: 2,
    assessmentMode: 'bece_mock',
    entryMode: mock?.entryMode || BECE_ENTRY_MODES.SINGLE_100,
    token: cleanToken,
    createdAt: new Date(issuedMs).toISOString(),
    expiresAt: new Date(expiresAtMs).toISOString(),
    createdAtMs: issuedMs,
    expiresAtMs,
    teacherUid: String(mockDocUid || '').trim(),
    institutionId: String(institution?.id || metadata?.institutionId || '').trim(),
    schoolId: String(institution?.id || metadata?.institutionId || '').trim(),
    schoolName,
    district: String(metadata?.district || institution?.district || '').trim(),
    schoolCrestUrl: String(institution?.schoolCrestUrl || metadata?.schoolCrestUrl || '').trim(),
    teacherName,
    headTeacherName: resolveHeadTeacherName(institution, metadata),
    className: metadata?.classLevel || 'Basic 9',
    academicYear: String(metadata?.academicYear || '').trim(),
    term: String(mock?.title || 'MOCK 1').trim(),
    mockTitle: String(mock?.title || 'MOCK 1').trim(),
    examDate: String(mock?.examDate || '').trim(),
    reopeningDate: String(mock?.nextMockDate || '').trim(),
    gradingScaleDesc: getGradingPreset(mock?.gradingPreset).shortDesc,
    timesOpen: String(mock?.timesOpen || DEFAULT_TIMES_OPEN),
    classSize: analysis?.overview?.registered || null,
    studentSn: candidateResult?.sn ?? null,
    indexNumber: String(candidateResult?.indexNumber || '').trim(),
    studentName: String(candidateResult?.name || 'Candidate').trim(),
    gender: String(candidateResult?.gender || '').trim(),
    parentName: String(candidateResult?.parentName || 'Parent/Guardian').trim() || 'Parent/Guardian',
    overallTotal: candidateResult?.totalScore ?? 0,
    maxPossibleTotal: candidateResult?.maxPossibleTotal ?? subjectsArr.length * 100,
    average: candidateResult?.meanAverage ?? 0,
    overallRank: candidateResult?.position || '-',
    aggregate: candidateResult?.aggregate ?? null,
    aggregateFormatted: candidateResult?.aggregateFormatted || '—',
    coreSum: candidateResult?.coreSum ?? null,
    bestTwoSum: candidateResult?.bestTwoSum ?? null,
    gesStanding: candidateResult?.gesStanding || 'Pending',
    tierStanding: candidateResult?.tierStanding || 'Pending',
    attendance: String(candidateResult?.attendance || ''),
    conduct: String(candidateResult?.conduct || '').trim(),
    interest: String(candidateResult?.interest || '').trim(),
    remarks: String(candidateResult?.remarks || '').trim(),
    parentAdvisoryNote: candidateResult?.advisoryText || '',
    advisorySubtitle: 'BECE READINESS ADVISORY',
    subjects: subjectsArr,
  };
}
