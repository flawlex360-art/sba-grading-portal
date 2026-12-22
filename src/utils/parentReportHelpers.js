import {
  SCHOOL_LEVELS,
  KG_SOCIAL_HABITS,
  getKgProficiencyMeta,
  normalizeKgRatingCode,
  resolveSchoolLevel,
} from '../constants/curriculum.js';
import { calculateAgeFromDob } from './rosterHelpers.js';
import { getDirectImageUrl } from './crestHelpers.js';
import { resolveEffectiveParentAdvisory } from './advisoryEngine.js';
import { computeJhsBeceAggregate } from './calculations.js';

export { getDirectImageUrl };

export const GES_GRADING_SCALE = [
  { grade: '1', range: '90 – 100', remark: 'Highest', tier: 'emerald', summary: 'Outstanding mastery' },
  { grade: '2', range: '80 – 89', remark: 'Higher', tier: 'emerald', summary: 'Very strong performance' },
  { grade: '3', range: '70 – 79', remark: 'High', tier: 'sky', summary: 'Strong understanding' },
  { grade: '4', range: '60 – 69', remark: 'High Average', tier: 'sky', summary: 'Good solid progress' },
  { grade: '5', range: '55 – 59', remark: 'Average', tier: 'amber', summary: 'Satisfactory pass' },
  { grade: '6', range: '50 – 54', remark: 'Low Average', tier: 'amber', summary: 'Pass — room to improve' },
  { grade: '7', range: '40 – 49', remark: 'Low', tier: 'rose', summary: 'Needs extra study support' },
  { grade: '8', range: '35 – 39', remark: 'Lower', tier: 'rose', summary: 'Needs close supervision' },
  { grade: '9', range: '0 – 34', remark: 'Lowest', tier: 'rose', summary: 'Needs urgent academic help' },
];

export const BECE_AGGREGATE_BANDS = [
  { range: '06 – 15', label: 'Distinction', tier: 'emerald', desc: 'Top Category A SHS ready' },
  { range: '16 – 24', label: 'Credit', tier: 'sky', desc: 'Strong SHS placement track' },
  { range: '25 – 30', label: 'Pass', tier: 'amber', desc: 'Meets GES BECE Pass benchmark' },
  { range: '31 – 54', label: 'Needs Support', tier: 'rose', desc: 'Needs targeted extra coaching' },
];

export const PARENT_REPORT_TTL_DAYS = 30;
export const PARENT_REPORT_TTL_MS = PARENT_REPORT_TTL_DAYS * 24 * 60 * 60 * 1000;
export const PARENT_REPORT_DOC_PREFIX = 'pr_';
export const PARENT_REPORTS_COLLECTION = 'parentReports';
export const LEGACY_PARENT_REPORTS_COLLECTION = 'schools';
export const MAX_ACTIVE_REPORT_LINKS_ON_DOC = 200;

export const DEFAULT_TERM_DATE = '2026-12-17';
export const DEFAULT_NEXT_TERM_BEGINS = '2027-01-04';
export const DEFAULT_TIMES_OPEN = 60;
const LEGACY_DEFAULT_TIMES_OPEN = 57;

/**
 * Sanitizes a whole-number text input so users can freely clear the field without
 * getting stuck with a leading zero (e.g., "059" -> "59", "" -> "", "0" -> "0").
 *
 * @param {string|number|null|undefined} rawValue
 * @returns {string}
 */
export function sanitizeWholeNumberInput(rawValue) {
  if (rawValue === null || rawValue === undefined) return '';
  const digitsOnly = String(rawValue).replace(/[^\d]/g, '');
  if (digitsOnly === '') return '';
  return digitsOnly.replace(/^0+(\d)/, '$1');
}

/**
 * Resolves the effective `timesOpen` (Total School Days Open) for a class, honoring:
 * 1. A school-wide `institution.timesOpen` set by the Headteacher (unless the teacher
 *    explicitly saved a newer class-specific `timesOpenUpdatedAt` afterwards).
 * 2. Any teacher-saved class value when the Headteacher has not set a school-wide value.
 * 3. The system default (`60`) for untouched legacy classes.
 *
 * @param {object|null|undefined} rawMetadata
 * @param {object|null|undefined} [institution=null]
 * @returns {number}
 */
export function resolveEffectiveTimesOpen(rawMetadata = {}, institution = null) {
  const meta = rawMetadata && typeof rawMetadata === 'object' ? rawMetadata : {};
  const inst = institution && typeof institution === 'object' ? institution : null;

  const instOpenNum = Number(inst?.timesOpen);
  const hasInstOpen = Number.isFinite(instOpenNum) && instOpenNum > 0;
  const metaOpenNum = Number(meta.timesOpen);
  const hasMetaOpen = Number.isFinite(metaOpenNum) && metaOpenNum > 0;

  if (hasInstOpen) {
    const instUpdated = String(inst?.timesOpenUpdatedAt || inst?.termSettingsUpdatedAt || '').trim();
    const metaUpdated = String(meta.timesOpenUpdatedAt || meta.termSettingsUpdatedAt || '').trim();
    if (hasMetaOpen && metaUpdated && (!instUpdated || metaUpdated > instUpdated)) {
      return Math.round(metaOpenNum);
    }
    return Math.round(instOpenNum);
  }

  const rawNext = String(meta.nextTermBegins || '').trim();
  const hasTeacherSavedSettings =
    meta.termSettingsCustomized === true || rawNext.length > 0;

  if (hasTeacherSavedSettings) {
    return hasMetaOpen ? Math.round(metaOpenNum) : DEFAULT_TIMES_OPEN;
  }

  return hasMetaOpen && metaOpenNum !== LEGACY_DEFAULT_TIMES_OPEN
    ? Math.round(metaOpenNum)
    : DEFAULT_TIMES_OPEN;
}

export const REPORT_PRINT_MODES = {
  BOTH: 'both',
  FIRST_ONLY: 'first-only',
};

/**
 * Normalizes a report card print mode to either 'both' (Front & Back: Page 1 + Page 2)
 * or 'first-only' (Page 1 Only: 1 sheet per learner).
 *
 * @param {string|null|undefined} rawMode
 * @returns {'both'|'first-only'}
 */
export function normalizeReportPrintMode(rawMode) {
  return rawMode === REPORT_PRINT_MODES.FIRST_ONLY
    ? REPORT_PRINT_MODES.FIRST_ONLY
    : REPORT_PRINT_MODES.BOTH;
}

/**
 * Formats learner attendance for report cards.
 * Returns an empty string when attendance is 0, negative, or blank so printed
 * report cards leave a clean writable blank space for pen entry.
 *
 * @param {string|number|null|undefined} rawAttendance
 * @returns {string}
 */
export function formatReportAttendanceValue(rawAttendance) {
  if (rawAttendance === null || rawAttendance === undefined) return '';
  const clean = String(rawAttendance).trim();
  if (!clean) return '';
  const num = Number(clean);
  if (!Number.isNaN(num)) {
    return num > 0 ? clean : '';
  }
  return clean;
}

/**
 * Applies school-wide term defaults set by the Headteacher (`timesOpen`, `termDate`,
 * `nextTermBegins`) or system defaults (`60`, `2026-12-17`, `2027-01-04`), while
 * honoring any later class-specific override saved by the Class Teacher.
 *
 * @param {object|null|undefined} rawMetadata
 * @param {object|null|undefined} [institution=null]
 * @returns {object}
 */
export function applyDefaultTermSettings(rawMetadata = {}, institution = null) {
  const meta = rawMetadata && typeof rawMetadata === 'object' ? rawMetadata : {};
  const inst = institution && typeof institution === 'object' ? institution : null;

  const rawDate = String(meta.date || '').trim();
  const rawNext = String(meta.nextTermBegins || '').trim();
  const instDate = String(inst?.termDate || '').trim();
  const instNext = String(inst?.nextTermBegins || '').trim();
  const instOpenNum = Number(inst?.timesOpen);
  const hasInstTermDefaults = Boolean(
    instDate || instNext || (Number.isFinite(instOpenNum) && instOpenNum > 0)
  );

  const instUpdatedAt = String(inst?.termSettingsUpdatedAt || inst?.timesOpenUpdatedAt || '').trim();
  const metaUpdatedAt = String(meta.termSettingsUpdatedAt || meta.timesOpenUpdatedAt || '').trim();
  const teacherOverrodeAfterHead = Boolean(
    metaUpdatedAt && (!instUpdatedAt || metaUpdatedAt > instUpdatedAt)
  );

  const resolvedTimesOpen = resolveEffectiveTimesOpen(meta, inst);

  if (hasInstTermDefaults && !teacherOverrodeAfterHead) {
    return {
      ...meta,
      date: instDate || rawDate || DEFAULT_TERM_DATE,
      nextTermBegins: instNext || rawNext || DEFAULT_NEXT_TERM_BEGINS,
      timesOpen: resolvedTimesOpen,
    };
  }

  const hasTeacherSavedSettings =
    meta.termSettingsCustomized === true || rawNext.length > 0;

  if (hasTeacherSavedSettings) {
    return {
      ...meta,
      date: rawDate || instDate || DEFAULT_TERM_DATE,
      nextTermBegins: rawNext || instNext,
      timesOpen: resolvedTimesOpen,
    };
  }

  return {
    ...meta,
    date: instDate || DEFAULT_TERM_DATE,
    nextTermBegins: instNext || DEFAULT_NEXT_TERM_BEGINS,
    timesOpen: resolvedTimesOpen,
  };
}

const TOKEN_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

/**
 * Generates an unguessable lowercase alphanumeric token suitable for compact SMS URLs.
 * Uses unambiguous characters (omits i/l/o/0/1) for readability if typed manually.
 * @param {number} length
 * @returns {string}
 */
export function generateReportToken(length = 10) {
  const targetLen = Math.max(8, Math.min(24, Math.floor(Number(length) || 10)));
  const bytes = new Uint8Array(targetLen);
  const cryptoObj = typeof globalThis !== 'undefined' ? globalThis.crypto : null;

  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    cryptoObj.getRandomValues(bytes);
  } else {
    for (let i = 0; i < targetLen; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }

  let out = '';
  for (let i = 0; i < targetLen; i++) {
    out += TOKEN_ALPHABET[bytes[i] % TOKEN_ALPHABET.length];
  }
  return out;
}

/**
 * Maps a short share token to its Firestore document ID inside the `schools` collection.
 * Returns null if the token format is invalid.
 * @param {string} token
 * @returns {string|null}
 */
export function getParentReportDocId(token) {
  const clean = String(token || '').trim().toLowerCase();
  if (!/^[a-z0-9]{6,24}$/.test(clean)) return null;
  return `${PARENT_REPORT_DOC_PREFIX}${clean}`;
}

/**
 * Extracts a report token from a URL pathname like `/r/k8x2m9pqab`.
 * @param {string} pathname
 * @returns {string|null}
 */
export function parseReportTokenFromPathname(pathname) {
  const path = String(pathname || '').trim();
  const match = path.match(/^\/r\/([a-z0-9]{6,24})\/?$/i);
  return match ? match[1].toLowerCase() : null;
}

/**
 * Resolves the authoritative Headteacher's name for a class or report card.
 * When the School Admin has set `headTeacherName` on the institution document
 * (even if cleared intentionally), that institutional value takes precedence
 * over any legacy per-class metadata value.
 * @param {object|null|undefined} institution
 * @param {object|null|undefined} metadata
 * @returns {string}
 */
export function resolveHeadTeacherName(institution, metadata) {
  if (institution && Object.prototype.hasOwnProperty.call(institution, 'headTeacherName')) {
    return String(institution.headTeacherName || '').trim();
  }
  return String(metadata?.headTeacherName || '').trim();
}

/**
 * Returns true when a teacher display name is empty or a default placeholder
 * generated when a Headteacher creates an account without typing a name.
 * @param {string|null|undefined} rawName
 * @returns {boolean}
 */
export function isPlaceholderTeacherName(rawName) {
  const clean = String(rawName || '').trim().toLowerCase();
  return !clean || clean === 'new teacher' || clean === 'teacher';
}

/**
 * Resolves the authoritative display name for a Class Teacher across
 * `teachers/{uid}.name` and `schools/{uid}.metadata.teacherName`.
 * Prefers any real (non-placeholder) name entered by the teacher or admin in
 * class metadata so names entered on the Teacher Home tab immediately reflect
 * back on the Headteacher and Senior Super User portals.
 * @param {string|null|undefined} teacherDocName
 * @param {string|null|undefined} schoolMetaTeacherName
 * @returns {string}
 */
export function resolveSyncedTeacherName(teacherDocName, schoolMetaTeacherName) {
  const docName = String(teacherDocName || '').trim();
  const metaName = String(schoolMetaTeacherName || '').trim();

  if (metaName && !isPlaceholderTeacherName(metaName)) {
    return metaName;
  }
  if (docName && !isPlaceholderTeacherName(docName)) {
    return docName;
  }
  return docName || 'New Teacher';
}

/**
 * Builds the canonical parent report URL included in SMS messages.
 * @param {string} token
 * @param {string} [origin]
 * @returns {string}
 */
export function buildParentReportUrl(token, origin) {
  const cleanToken = String(token || '').trim().toLowerCase();
  if (!cleanToken) return '';
  const fallbackOrigin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://sba-portal.vercel.app';
  const cleanOrigin = String(origin || fallbackOrigin).replace(/\/+$/, '');
  return `${cleanOrigin}/r/${cleanToken}`;
}

function roundScore(val) {
  if (val === '' || val === null || val === undefined) return null;
  const num = Number(val);
  if (Number.isNaN(num)) return null;
  return Math.round(num * 10) / 10;
}

function normalizeSubjectEntries(subjectsObj) {
  if (!subjectsObj || typeof subjectsObj !== 'object') return [];
  return Object.entries(subjectsObj)
    .filter(([, details]) => details && typeof details === 'object')
    .map(([subjectName, details]) => {
      const mode = details.mode === 'kg' ? 'kg' : 'sba';
      const rating = mode === 'kg' ? normalizeKgRatingCode(details.rating || details.grade) : '';
      const meta = mode === 'kg' ? getKgProficiencyMeta(rating) : null;
      return {
        name: String(subjectName || '').trim(),
        mode,
        rating,
        label: mode === 'kg' ? String(details.label || meta?.label || '').trim() : '',
        note: String(details.note || '').trim(),
        indicatorCount: Number(details.indicatorCount || 0) || 0,
        indMasteredCount: Number(details.indMasteredCount || 0) || 0,
        scaledSba: mode === 'kg' ? null : roundScore(details.scaledSba),
        scaledExam: mode === 'kg' ? null : roundScore(details.scaledExam),
        examAbsent: Boolean(details.examAbsent || details.isAbsent),
        total: mode === 'kg' ? null : roundScore(details.total),
        grade:
          mode === 'kg'
            ? rating || '-'
            : details.grade !== undefined && details.grade !== null
            ? String(details.grade)
            : '-',
        remark:
          mode === 'kg'
            ? String(details.note || meta?.label || '').trim()
            : String(details.remark || '').trim(),
        rank:
          mode === 'kg'
            ? '—'
            : details.rank !== undefined && details.rank !== null
            ? String(details.rank)
            : '-',
      };
    })
    .filter(
      (entry) =>
        entry.name.length > 0 &&
        (entry.mode === 'kg' ||
          entry.total !== null ||
          entry.scaledSba !== null ||
          entry.scaledExam !== null)
    );
}

function normalizeSocialHabitsSnapshot(rawHabits) {
  if (!rawHabits || typeof rawHabits !== 'object') return [];
  return KG_SOCIAL_HABITS.map((habit) => {
    const code = normalizeKgRatingCode(rawHabits[habit.id]);
    if (!code) return null;
    const meta = getKgProficiencyMeta(code);
    return {
      id: habit.id,
      label: habit.label,
      rating: code,
      ratingLabel: meta.label,
    };
  }).filter(Boolean);
}

/**
 * Builds a minimal, privacy-conscious mobile report snapshot for a single learner.
 * Omits phone numbers, API keys, and teacher credentials; sets 30-day expiry timestamps.
 * @param {object} params
 * @returns {object}
 */
export function buildParentReportSnapshot({
  learner,
  metadata = {},
  institution = null,
  viewingTerm = '',
  teacherUid = '',
  token,
  nowMs = Date.now(),
}) {
  const issuedMs = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const expiresAtMs = issuedMs + PARENT_REPORT_TTL_MS;
  const cleanToken = String(token || '').trim().toLowerCase();

  const schoolName = String(
    institution?.schoolName || institution?.name || metadata?.schoolName || 'Our School'
  ).trim() || 'Our School';
  const schoolCrestUrl = String(
    institution?.schoolCrestUrl || metadata?.schoolCrestUrl || ''
  ).trim();
  const headTeacherName = resolveHeadTeacherName(institution, metadata);
  const resolvedTerm = String(viewingTerm || metadata?.term || 'Term 1').trim() || 'Term 1';
  const className = String(
    metadata?.classLevel || metadata?.className || learner?.className || ''
  ).trim();
  const subjects = normalizeSubjectEntries(learner?.subjects);
  const isKgMode =
    resolveSchoolLevel(className, metadata?.level) === SCHOOL_LEVELS.KG ||
    Boolean(learner?.isKgResult) ||
    subjects.some((s) => s.mode === 'kg');
  const learnerAge = calculateAgeFromDob(learner?.dateOfBirth || learner?.dob, new Date(issuedMs));

  const avgRaw = learner?.averageScore ?? learner?.average;
  const avgNum =
    !isKgMode && avgRaw !== null && avgRaw !== undefined && avgRaw !== ''
      ? roundScore(avgRaw)
      : null;
  const totalNum =
    !isKgMode &&
    learner?.overallTotal !== null &&
    learner?.overallTotal !== undefined &&
    learner?.overallTotal !== ''
      ? roundScore(learner.overallTotal)
      : null;

  const kgAssessedCount = isKgMode
    ? subjects.filter((s) => Boolean(s.rating || (s.grade && s.grade !== '-'))).length
    : subjects.length;

  const advisoryInfo = resolveEffectiveParentAdvisory({
    student: learner,
    result: {
      ...learner,
      subjects: learner?.subjects || {},
      assessedCount: kgAssessedCount,
    },
    metadata: { ...metadata, classLevel: className },
    viewingTerm: resolvedTerm,
    isKgMode,
  });

  const isJhsMode = !isKgMode && resolveSchoolLevel(className, metadata?.level) === SCHOOL_LEVELS.JHS;
  const aggInfo = isJhsMode ? computeJhsBeceAggregate(learner?.subjects || {}) : null;
  const coreNames = Array.isArray(aggInfo?.coreGrades) ? aggInfo.coreGrades.map((c) => c.name) : [];
  const bestTwoNames = Array.isArray(aggInfo?.bestTwoElectives)
    ? aggInfo.bestTwoElectives.map((e) => e.name)
    : [];
  const coreNameSet = new Set(coreNames.map((n) => n.toLowerCase()));
  const bestSixNameSet = new Set([...coreNames, ...bestTwoNames].map((n) => n.toLowerCase()));
  const coreSum =
    aggInfo && aggInfo.isComplete
      ? aggInfo.coreGrades.reduce((acc, item) => acc + (Number(item.grade) || 0), 0)
      : null;
  const bestTwoSum =
    aggInfo && aggInfo.isComplete
      ? aggInfo.bestTwoElectives.reduce((acc, item) => acc + (Number(item.grade) || 0), 0)
      : null;

  const enrichedSubjects = isJhsMode
    ? subjects.map((subj) => {
        const lower = String(subj.name || '').trim().toLowerCase();
        return {
          ...subj,
          isCore: coreNameSet.has(lower),
          isBestSix: bestSixNameSet.has(lower),
        };
      })
    : subjects;

  const rawTeacherName = String(metadata?.teacherName || '').trim();
  const teacherName = isPlaceholderTeacherName(rawTeacherName) ? '' : rawTeacherName;
  const district = String(metadata?.district || institution?.district || '').trim();
  const termDate = String(metadata?.date || '').trim();
  const maxPossibleTotal = isKgMode ? null : enrichedSubjects.length * 100;

  return {
    isParentReportSnapshot: true,
    version: 2,
    assessmentMode: isKgMode ? 'kg' : 'sba',
    token: cleanToken,
    createdAt: new Date(issuedMs).toISOString(),
    expiresAt: new Date(expiresAtMs).toISOString(),
    createdAtMs: issuedMs,
    expiresAtMs,
    teacherUid: String(teacherUid || '').trim(),
    institutionId: String(institution?.id || metadata?.institutionId || '').trim(),
    schoolId: String(institution?.id || metadata?.institutionId || '').trim(),
    schoolName,
    district,
    schoolCrestUrl,
    teacherName,
    headTeacherName,
    className,
    academicYear: String(metadata?.academicYear || '').trim(),
    term: resolvedTerm,
    termDate,
    timesOpen: metadata?.timesOpen !== undefined && metadata?.timesOpen !== null && metadata?.timesOpen !== ''
      ? String(metadata.timesOpen)
      : '',
    reopeningDate: String(metadata?.nextTermBegins || metadata?.reopeningDate || '').trim(),
    classSize: Number(learner?.classSize || 0) || null,
    studentSn: learner?.sn ?? null,
    studentName: String(learner?.name || 'Learner').trim() || 'Learner',
    learnerAge,
    gender: String(learner?.gender || '').trim(),
    parentName: String(learner?.parentName || 'Parent/Guardian').trim() || 'Parent/Guardian',
    readinessStatus: isKgMode
      ? String(learner?.readinessStatus || 'Pending Observation').trim()
      : '',
    socialHabits: isKgMode ? normalizeSocialHabitsSnapshot(learner?.socialHabits) : [],
    overallTotal: isKgMode ? null : totalNum,
    maxPossibleTotal,
    average: isKgMode ? null : avgNum,
    overallRank: isKgMode
      ? '—'
      : String(learner?.overallRank || learner?.position || '-').trim() || '-',
    aggregate: aggInfo ? aggInfo.aggregate : null,
    aggregateFormatted: aggInfo ? aggInfo.formatted : '',
    coreSum,
    bestTwoSum,
    bestSixSubjects: [...coreNames, ...bestTwoNames],
    attendance: learner?.attendance !== undefined && learner?.attendance !== null ? String(learner.attendance) : '',
    conduct: String(learner?.conduct || '').trim(),
    interest: String(learner?.interest || '').trim(),
    remarks: String(learner?.remarks || '').trim(),
    parentAdvisoryNote: advisoryInfo.text,
    advisorySubtitle: advisoryInfo.diagnosticSubtitle,
    promotedTo: String(learner?.promotedTo || '').trim(),
    subjects: enrichedSubjects,
  };
}

/**
 * Derives parent-friendly plain-English insights, aggregate breakdowns, standings,
 * and subject highlights from ANY parent report snapshot (both v1 already-sent links
 * and v2 enriched links) without requiring extra Firestore reads.
 *
 * @param {object|null|undefined} report
 * @returns {object}
 */
export function deriveParentReportInsights(report) {
  const safe = report && typeof report === 'object' ? report : {};
  const rawSubjects = Array.isArray(safe.subjects) ? safe.subjects : [];
  const isBeceMockReport = safe.assessmentMode === 'bece_mock';
  const resolvedLevel = resolveSchoolLevel(safe.className);
  const isKgReport =
    !isBeceMockReport &&
    (safe.assessmentMode === 'kg' ||
      resolvedLevel === SCHOOL_LEVELS.KG ||
      rawSubjects.some((s) => s.mode === 'kg'));
  const isJhsReport = !isKgReport && (isBeceMockReport || resolvedLevel === SCHOOL_LEVELS.JHS);

  const maxPossibleTotal =
    !isKgReport && Number(safe.maxPossibleTotal) > 0
      ? Number(safe.maxPossibleTotal)
      : !isKgReport && rawSubjects.length > 0
      ? rawSubjects.length * 100
      : null;

  // Backfill JHS aggregate breakdown on v1 snapshots using client-side computeJhsBeceAggregate
  let effectiveAggregate =
    safe.aggregate !== null && safe.aggregate !== undefined && safe.aggregate !== ''
      ? Number(safe.aggregate)
      : null;
  if (effectiveAggregate !== null && !Number.isFinite(effectiveAggregate)) {
    effectiveAggregate = null;
  }
  let effectiveAggregateFormatted = String(safe.aggregateFormatted || '').trim();
  if (effectiveAggregateFormatted === '—' || effectiveAggregateFormatted === '-') {
    effectiveAggregateFormatted = '';
  }
  let coreSum =
    safe.coreSum !== null && safe.coreSum !== undefined && Number.isFinite(Number(safe.coreSum))
      ? Number(safe.coreSum)
      : null;
  let bestTwoSum =
    safe.bestTwoSum !== null && safe.bestTwoSum !== undefined && Number.isFinite(Number(safe.bestTwoSum))
      ? Number(safe.bestTwoSum)
      : null;

  const coreSet = new Set();
  const bestSixSet = new Set();

  if (isBeceMockReport) {
    for (const s of rawSubjects) {
      const lower = String(s.name || '').trim().toLowerCase();
      if (s.isCore || String(s.group || '').toUpperCase() === 'CORE') {
        coreSet.add(lower);
      }
      if (s.isBestSix) {
        bestSixSet.add(lower);
      }
    }
  } else if (isJhsReport && rawSubjects.length > 0) {
    const hasSavedFlags = rawSubjects.some((s) => s.isCore || s.isBestSix);
    if (hasSavedFlags) {
      for (const s of rawSubjects) {
        const lower = String(s.name || '').trim().toLowerCase();
        if (s.isCore) coreSet.add(lower);
        if (s.isBestSix) bestSixSet.add(lower);
      }
    }
    if (!hasSavedFlags || coreSum === null || bestTwoSum === null || effectiveAggregate === null) {
      const subjMap = {};
      for (const s of rawSubjects) {
        if (!s?.name) continue;
        subjMap[s.name] = {
          total: s.total ?? 0,
          scaledSba: s.scaledSba ?? 0,
          scaledExam: s.scaledExam ?? 0,
          grade: s.grade,
        };
      }
      const computed = computeJhsBeceAggregate(subjMap, rawSubjects.map((s) => s.name));
      if (computed?.isComplete) {
        if (effectiveAggregate === null) effectiveAggregate = computed.aggregate;
        if (!effectiveAggregateFormatted) effectiveAggregateFormatted = computed.formatted;
        if (coreSum === null) {
          coreSum = computed.coreGrades.reduce((sum, item) => sum + (Number(item.grade) || 0), 0);
        }
        if (bestTwoSum === null) {
          bestTwoSum = computed.bestTwoElectives.reduce((sum, item) => sum + (Number(item.grade) || 0), 0);
        }
        if (!hasSavedFlags) {
          computed.coreGrades.forEach((c) => {
            const lower = String(c.name || '').trim().toLowerCase();
            coreSet.add(lower);
            bestSixSet.add(lower);
          });
          computed.bestTwoElectives.forEach((e) => {
            bestSixSet.add(String(e.name || '').trim().toLowerCase());
          });
        }
      }
    }
  }

  if (effectiveAggregate !== null && !effectiveAggregateFormatted) {
    effectiveAggregateFormatted = String(effectiveAggregate).padStart(2, '0');
  }

  const enrichedSubjects = rawSubjects.map((subj) => {
    const lower = String(subj?.name || '').trim().toLowerCase();
    const isCore = Boolean(subj?.isCore) || coreSet.has(lower);
    const isBestSix = Boolean(subj?.isBestSix) || bestSixSet.has(lower);
    const isBestTwoElective = isBestSix && !isCore;
    const totalNum =
      subj?.total !== null && subj?.total !== undefined && subj?.total !== '' && !Number.isNaN(Number(subj.total))
        ? Number(subj.total)
        : null;
    const parsedGrade = Number.parseInt(String(subj?.grade ?? '').trim(), 10);
    const numericGrade = Number.isInteger(parsedGrade) && parsedGrade >= 1 && parsedGrade <= 9 ? parsedGrade : null;
    const scaleRow = numericGrade ? GES_GRADING_SCALE.find((r) => Number(r.grade) === numericGrade) : null;
    const gradeRemark = String(subj?.remark || '').trim() || scaleRow?.remark || '';
    const examAbsent = Boolean(subj?.examAbsent);
    const isAbsent = Boolean(subj?.isAbsent) || String(subj?.grade || '').toUpperCase() === 'ABS';
    const isPending = isBeceMockReport
      ? subj?.isEntered === false && !isAbsent
      : !isKgReport && !examAbsent && totalNum === null && subj?.scaledSba === null && subj?.scaledExam === null;

    return {
      ...subj,
      isCore,
      isBestSix,
      isBestTwoElective,
      totalNum,
      numericGrade,
      gradeRemark,
      examAbsent,
      isAbsent,
      isPending,
      percentWidth: totalNum !== null ? Math.max(0, Math.min(100, totalNum)) : 0,
    };
  });

  // Compute parent-friendly overall standing
  let standing = null;
  if (!isKgReport) {
    if (isJhsReport && effectiveAggregate !== null) {
      if (effectiveAggregate <= 15) {
        standing = {
          label: safe.gesStanding || 'Distinction',
          tier: 'emerald',
          hint: 'Excellent BECE track (Aggregate 6–15)',
        };
      } else if (effectiveAggregate <= 24) {
        standing = {
          label: safe.gesStanding || 'Credit',
          tier: 'sky',
          hint: 'Strong BECE pass track (Aggregate 16–24)',
        };
      } else if (effectiveAggregate <= 30) {
        standing = {
          label: safe.gesStanding || 'Pass',
          tier: 'amber',
          hint: 'Within BECE Pass range (Aggregate 25–30)',
        };
      } else {
        standing = {
          label: safe.gesStanding || 'Needs Extra Support',
          tier: 'rose',
          hint: 'Above BECE Pass mark (30) — extra home study recommended',
        };
      }
    } else if (safe.average !== null && safe.average !== undefined && !Number.isNaN(Number(safe.average))) {
      const avg = Number(safe.average);
      if (avg >= 80) {
        standing = { label: 'Excellent', tier: 'emerald', hint: 'Outstanding overall class performance' };
      } else if (avg >= 70) {
        standing = { label: 'Very Good', tier: 'emerald', hint: 'Strong performance across subjects' };
      } else if (avg >= 60) {
        standing = { label: 'Good', tier: 'sky', hint: 'Solid progress — keep encouraging' };
      } else if (avg >= 50) {
        standing = { label: 'Average', tier: 'amber', hint: 'Satisfactory — can reach higher with steady revision' };
      } else {
        standing = { label: 'Needs Extra Support', tier: 'rose', hint: 'Needs closer homework supervision and support' };
      }
    }
  }

  // Strongest & Focus subjects for quick parent understanding
  const scoredSubjects = !isKgReport
    ? enrichedSubjects.filter((s) => !s.isAbsent && !s.isPending && s.totalNum !== null)
    : [];
  let strongestSubject = null;
  let focusSubject = null;
  let passingSubjectsCount = 0;

  if (scoredSubjects.length > 0) {
    const sortedDesc = [...scoredSubjects].sort((a, b) => b.totalNum - a.totalNum);
    strongestSubject = sortedDesc[0];
    const lowest = sortedDesc[sortedDesc.length - 1];
    if (
      scoredSubjects.length > 1 &&
      lowest.name !== strongestSubject.name &&
      (lowest.totalNum < 60 || (lowest.numericGrade !== null && lowest.numericGrade >= 6))
    ) {
      focusSubject = lowest;
    }
    passingSubjectsCount = scoredSubjects.filter((s) =>
      s.numericGrade !== null ? s.numericGrade <= 6 : s.totalNum >= 50
    ).length;
  }

  // Attendance breakdown
  const displayAttendance = formatReportAttendanceValue(safe.attendance);
  const timesOpenNum = Number(safe.timesOpen);
  const attNum = Number(displayAttendance);
  const hasAttendance = Boolean(displayAttendance);
  const attendancePercent =
    hasAttendance && Number.isFinite(attNum) && Number.isFinite(timesOpenNum) && timesOpenNum > 0
      ? Math.min(100, Math.round((attNum / timesOpenNum) * 100))
      : null;
  const attendanceLabel = hasAttendance
    ? Number.isFinite(timesOpenNum) && timesOpenNum > 0
      ? `${displayAttendance} out of ${timesOpenNum} days`
      : `${displayAttendance} days`
    : 'Not recorded yet';

  return {
    isBeceMockReport,
    isKgReport,
    isJhsReport,
    maxPossibleTotal,
    effectiveAggregate,
    effectiveAggregateFormatted,
    coreSum,
    bestTwoSum,
    hasSplitMockPapers:
      isBeceMockReport && enrichedSubjects.some((s) => s.paper1 !== null && s.paper1 !== undefined),
    standing,
    enrichedSubjects,
    scoredSubjectsCount: scoredSubjects.length,
    passingSubjectsCount,
    strongestSubject,
    focusSubject,
    hasAttendance,
    displayAttendance,
    timesOpen: Number.isFinite(timesOpenNum) && timesOpenNum > 0 ? timesOpenNum : null,
    attendancePercent,
    attendanceLabel,
  };
}

/**
 * Determines whether a stored report snapshot should be deactivated / treated as expired.
 * @param {object|null|undefined} snapshot
 * @param {number} [nowMs]
 * @returns {boolean}
 */
export function isParentReportExpired(snapshot, nowMs = Date.now()) {
  if (!snapshot || typeof snapshot !== 'object') return true;
  if (snapshot.isParentReportSnapshot !== true) return true;
  const expiryMs = Number(snapshot.expiresAtMs);
  if (!Number.isFinite(expiryMs) || expiryMs <= 0) return true;
  return Number(nowMs) > expiryMs;
}

/**
 * Separates active report link tracking entries from expired ones that can be batch-deleted.
 * @param {Array<{token: string, expiresAtMs: number}>} links
 * @param {number} [nowMs]
 * @param {number} [maxActive]
 * @returns {{ activeLinks: Array<object>, expiredTokens: Array<string> }}
 */
export function partitionExpiredReportLinks(
  links = [],
  nowMs = Date.now(),
  maxActive = MAX_ACTIVE_REPORT_LINKS_ON_DOC
) {
  const safeList = Array.isArray(links) ? links : [];
  const activeLinks = [];
  const expiredTokens = [];
  const seenTokens = new Set();

  for (const item of safeList) {
    if (!item || typeof item !== 'object') continue;
    const token = String(item.token || '').trim().toLowerCase();
    if (!token || seenTokens.has(token)) continue;
    seenTokens.add(token);

    const expiryMs = Number(item.expiresAtMs);
    if (!Number.isFinite(expiryMs) || Number(nowMs) > expiryMs) {
      expiredTokens.push(token);
    } else {
      activeLinks.push({
        token,
        expiresAtMs: expiryMs,
        studentSn: item.studentSn ?? null,
        term: String(item.term || '').trim(),
      });
    }
  }

  // Keep newest active links bounded so teacher doc size stays minimal
  if (activeLinks.length > maxActive) {
    activeLinks.sort((a, b) => a.expiresAtMs - b.expiresAtMs);
    const overflow = activeLinks.splice(0, activeLinks.length - maxActive);
    for (const oldItem of overflow) {
      expiredTokens.push(oldItem.token);
    }
  }

  return { activeLinks, expiredTokens };
}
