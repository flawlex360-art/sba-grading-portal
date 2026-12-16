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

export const PARENT_REPORT_TTL_DAYS = 30;
export const PARENT_REPORT_TTL_MS = PARENT_REPORT_TTL_DAYS * 24 * 60 * 60 * 1000;
export const PARENT_REPORT_DOC_PREFIX = 'pr_';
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

  return {
    isParentReportSnapshot: true,
    version: 1,
    assessmentMode: isKgMode ? 'kg' : 'sba',
    token: cleanToken,
    createdAt: new Date(issuedMs).toISOString(),
    expiresAt: new Date(expiresAtMs).toISOString(),
    createdAtMs: issuedMs,
    expiresAtMs,
    teacherUid: String(teacherUid || '').trim(),
    schoolId: String(institution?.id || metadata?.institutionId || '').trim(),
    schoolName,
    schoolCrestUrl,
    headTeacherName,
    className,
    academicYear: String(metadata?.academicYear || '').trim(),
    term: resolvedTerm,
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
    average: isKgMode ? null : avgNum,
    overallRank: isKgMode
      ? '—'
      : String(learner?.overallRank || learner?.position || '-').trim() || '-',
    aggregate: aggInfo ? aggInfo.aggregate : null,
    aggregateFormatted: aggInfo ? aggInfo.formatted : '',
    attendance: learner?.attendance !== undefined && learner?.attendance !== null ? String(learner.attendance) : '',
    conduct: String(learner?.conduct || '').trim(),
    interest: String(learner?.interest || '').trim(),
    remarks: String(learner?.remarks || '').trim(),
    parentAdvisoryNote: advisoryInfo.text,
    advisorySubtitle: advisoryInfo.diagnosticSubtitle,
    promotedTo: String(learner?.promotedTo || '').trim(),
    subjects,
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
