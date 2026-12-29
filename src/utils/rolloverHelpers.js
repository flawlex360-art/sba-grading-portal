import { generateStudentId, normalizeStudentName, normalizeGender, normalizeDateOfBirth } from './rosterHelpers.js';
import {
  DEFAULT_PROMOTION_POLICY,
  PROMOTION_POLICIES,
  isFinalBeceClass,
  resolveNextClass,
} from '../constants/promotionMap.js';
import { SCHOOL_LEVELS, resolveSchoolLevel } from '../constants/curriculum.js';

export const TERM_KEYS = ['Term 1', 'Term 2', 'Term 3'];

export const TERM_KEY_TO_WORD = {
  'Term 1': 'ONE',
  'Term 2': 'TWO',
  'Term 3': 'THREE',
};

export const TERM_ORDER_MAP = {
  'Term 1': 1,
  'Term 2': 2,
  'Term 3': 3,
};

/**
 * Normalizes any term representation ('Term 1', 'ONE', '1st Term', 'Term 2', 'TWO', etc.)
 * into canonical `'Term 1' | 'Term 2' | 'Term 3'`.
 */
export function normalizeTermKey(rawTerm = '') {
  const clean = String(rawTerm || '').trim().toUpperCase();
  if (clean === 'TERM 2' || clean === 'TWO' || clean === '2ND TERM' || clean === '2') return 'Term 2';
  if (clean === 'TERM 3' || clean === 'THREE' || clean === '3RD TERM' || clean === '3') return 'Term 3';
  return 'Term 1';
}

/**
 * Returns numeric sequence order (1, 2, or 3) for a term key.
 */
export function getTermOrder(rawTerm = 'Term 1') {
  return TERM_ORDER_MAP[normalizeTermKey(rawTerm)] || 1;
}

/**
 * Returns true when `candidateTerm` is either the current `activeTerm` or a previously
 * completed term (i.e. not a future term that has not become active yet).
 *
 * Examples:
 *  - activeTerm = 'Term 1' -> Term 1 (true), Term 2 (false), Term 3 (false)
 *  - activeTerm = 'Term 2' -> Term 1 (true), Term 2 (true), Term 3 (false)
 *  - activeTerm = 'Term 3' -> Term 1 (true), Term 2 (true), Term 3 (true)
 */
export function isTermSelectable(candidateTerm, activeTerm = 'Term 1') {
  return getTermOrder(candidateTerm) <= getTermOrder(activeTerm);
}

/**
 * Returns true when the Headteacher has locked marks/edits for `termKey` on `institution`.
 * Supports both boolean (`lockedTerms["Term 1"] === true`) and object (`{ locked: true }`).
 */
export function isTermLocked(institution, termKey = 'Term 1') {
  if (!institution || typeof institution !== 'object') return false;
  const lockedMap = institution.lockedTerms;
  if (!lockedMap || typeof lockedMap !== 'object') return false;
  const normalized = normalizeTermKey(termKey);
  const entry = lockedMap[normalized] ?? lockedMap[termKey];
  if (entry === true) return true;
  if (entry && typeof entry === 'object' && entry.locked === true) return true;
  return false;
}

/**
 * Builds canonical ordered term options (`Term 1`, `Term 2`, `Term 3`) with `disabled` flags
 * for any future term that is not active yet, while keeping every term visible in selectors.
 */
export function getOrderedTermOptions(termsSource = null, activeTerm = 'Term 1') {
  const normalizedActive = normalizeTermKey(activeTerm);
  const activeOrder = getTermOrder(normalizedActive);

  const extraKeys = Array.isArray(termsSource)
    ? termsSource
    : termsSource && typeof termsSource === 'object'
      ? Object.keys(termsSource)
      : [];

  const canonicalSet = new Set(TERM_KEYS);
  extraKeys.forEach((k) => {
    const clean = String(k || '').trim();
    if (clean) canonicalSet.add(clean);
  });

  const sortedKeys = [...canonicalSet].sort((a, b) => {
    const oa = TERM_ORDER_MAP[a] ?? 99;
    const ob = TERM_ORDER_MAP[b] ?? 99;
    if (oa !== ob) return oa - ob;
    return a.localeCompare(b);
  });

  return sortedKeys.map((key) => {
    const order = TERM_ORDER_MAP[key] ?? 99;
    const isFuture = order > activeOrder;
    const isActive = key === normalizedActive;
    const isCompleted = order < activeOrder;
    return {
      key,
      isActive,
      isCompleted,
      isFuture,
      disabled: isFuture,
      label: isFuture ? `${key} (Not Active)` : key,
    };
  });
}

/**
 * Converts canonical term key into report card metadata word ('ONE' | 'TWO' | 'THREE').
 */
export function termKeyToMetadataWord(termKey = 'Term 1') {
  return TERM_KEY_TO_WORD[normalizeTermKey(termKey)] || 'ONE';
}

/**
 * Computes the next academic year string (e.g. '2026/2027' -> '2027/2028').
 */
export function computeNextAcademicYear(currentYear = '2026/2027') {
  const clean = String(currentYear || '').trim();
  const match = clean.match(/^(\d{4})\s*\/\s*(\d{4})$/);
  if (match) {
    return `${Number(match[1]) + 1}/${Number(match[2]) + 1}`;
  }
  const singleYear = clean.match(/^(\d{4})$/);
  if (singleYear) {
    const y = Number(singleYear[1]) + 1;
    return `${y}/${y + 1}`;
  }
  const nowYear = new Date().getFullYear();
  return `${nowYear}/${nowYear + 1}`;
}

/**
 * Ensures every learner in a roster array has a stable `studentId` without mutating existing IDs or grades.
 * Returns `{ students, mutated }`.
 */
export function ensureStudentsHaveIds(students = []) {
  const list = Array.isArray(students) ? students : [];
  let mutated = false;
  const next = list.map((s) => {
    if (!s || typeof s !== 'object') return s;
    if (s.studentId && String(s.studentId).trim()) return s;
    mutated = true;
    return {
      ...s,
      studentId: generateStudentId(),
    };
  });
  return { students: next, mutated };
}

/**
 * Matches a learner from a target/current term against a historical term's results or roster.
 * Priority:
 *  1. Exact permanent `studentId` match (100% immune to alphabetical S/N reshuffling or renaming)
 *  2. Exact normalized full name match (backward-compatible for legacy records without `studentId`),
 *     disambiguating duplicate names by DOB, then gender, then closest S/N.
 * NEVER blindly matches two different learners purely because they share the same `sn`.
 */
export function findMatchingStudentAcrossTerm(targetStudent, historicalList = []) {
  if (!targetStudent || !Array.isArray(historicalList) || historicalList.length === 0) {
    return null;
  }

  const targetId = String(targetStudent.studentId || '').trim();
  if (targetId) {
    const byId = historicalList.find(
      (candidate) => String(candidate?.studentId || '').trim() === targetId
    );
    if (byId) return byId;
  }

  const targetName = normalizeStudentName(targetStudent.name);
  if (!targetName) return null;

  const nameMatches = historicalList.filter(
    (candidate) => normalizeStudentName(candidate?.name) === targetName
  );
  if (nameMatches.length === 0) return null;
  if (nameMatches.length === 1) return nameMatches[0];

  // Disambiguate identical names by DOB -> gender -> closest S/N
  const targetDob = normalizeDateOfBirth(targetStudent.dateOfBirth || targetStudent.dob || '');
  if (targetDob) {
    const dobMatches = nameMatches.filter(
      (c) => normalizeDateOfBirth(c?.dateOfBirth || c?.dob || '') === targetDob
    );
    if (dobMatches.length === 1) return dobMatches[0];
  }

  const targetGender = normalizeGender(targetStudent.gender);
  if (targetGender !== 'U') {
    const genderMatches = nameMatches.filter((c) => normalizeGender(c?.gender) === targetGender);
    if (genderMatches.length === 1) return genderMatches[0];
  }

  const targetSn = Number(targetStudent.sn) || 0;
  return [...nameMatches].sort(
    (a, b) => Math.abs((Number(a?.sn) || 0) - targetSn) - Math.abs((Number(b?.sn) || 0) - targetSn)
  )[0];
}

/**
 * Strips term-specific evaluation fields (attendance, conduct, remarks, promotion, advisory, KG habits)
 * while preserving permanent learner identity & parent contact details for carryover to a new term or year.
 * Optionally attaches clean rollover metadata (e.g. `rolloverStatus: 'repeated'` for retained learners).
 */
export function createCleanCarryoverStudent(student, snOverride = null, extraFields = null) {
  const cleanName = normalizeStudentName(student?.name);
  const cleanGender = normalizeGender(student?.gender);
  const cleanDob = normalizeDateOfBirth(student?.dateOfBirth || student?.dob || '');
  const carried = {
    studentId: String(student?.studentId || '').trim() || generateStudentId(),
    sn: snOverride !== null ? snOverride : Number(student?.sn) || 1,
    name: cleanName || String(student?.name || '').trim(),
    gender: cleanGender,
    attendance: 0,
    conduct: '',
    interest: '',
    remarks: '',
    promotedTo: '',
    parentAdvisoryNote: '',
    parentAdvisoryCustomized: false,
  };
  if (cleanDob) {
    carried.dateOfBirth = cleanDob;
  }
  if (student?.parentName && String(student.parentName).trim()) {
    carried.parentName = String(student.parentName).trim();
  }
  if (student?.parentPhone && String(student.parentPhone).trim()) {
    carried.parentPhone = String(student.parentPhone).trim();
  }
  if (extraFields && typeof extraFields === 'object') {
    Object.assign(carried, extraFields);
  }
  return carried;
}

/**
 * Builds a snapshot of the outgoing term's date/attendance metadata so viewing or reprinting
 * historical terms later never gets mutated by next term's dates or days open.
 */
export function buildTermMetaSnapshot(metadata = {}, institution = null, termKey = 'Term 1') {
  const safeMeta = metadata && typeof metadata === 'object' ? metadata : {};
  const safeInst = institution && typeof institution === 'object' ? institution : {};
  const rawDays = Number(safeMeta.timesOpen || safeInst.timesOpen || 60);
  return {
    date: String(safeMeta.date || safeInst.termDate || '').trim(),
    nextTermBegins: String(safeMeta.nextTermBegins || safeInst.nextTermBegins || '').trim(),
    timesOpen: Number.isFinite(rawDays) && rawDays > 0 ? Math.round(rawDays) : 60,
    headTeacherName: String(safeInst.headTeacherName || safeMeta.headTeacherName || '').trim(),
    academicYear: String(safeInst.academicYear || safeMeta.academicYear || '').trim(),
    term: termKeyToMetadataWord(termKey),
    snapshottedAt: new Date().toISOString(),
  };
}

/**
 * Plans the non-destructive Firestore update for a single class document during a term switch
 * (e.g. Term 1 -> Term 2 or Term 2 -> Term 3).
 *
 * Guarantees:
 * - Stamps permanent `studentId` on source term students if missing (without touching grades).
 * - Preserves outgoing term's `meta` snapshot so historical dates/days open stay immutable.
 * - Carries forward roster into `newTerm` ONLY when `newTerm.students` is currently empty —
 *   NEVER overwrites existing students or grades if `newTerm` already has data!
 * - Updates `activeTerm` and `metadata.term` so every portal immediately opens on `newTerm`.
 */
export function buildClassTermTransitionPlan({
  schoolData = {},
  oldTerm = 'Term 1',
  newTerm = 'Term 2',
  institution = null,
}) {
  const fromKey = normalizeTermKey(oldTerm);
  const toKey = normalizeTermKey(newTerm);
  const currentTerms = schoolData?.terms ? structuredClone(schoolData.terms) : {};

  TERM_KEYS.forEach((k) => {
    if (!currentTerms[k]) {
      currentTerms[k] = { students: [], grades: {}, rosterVersion: 0 };
    }
  });

  // 1. Ensure permanent studentId exists on outgoing term students
  const sourceStudentsRaw = Array.isArray(currentTerms[fromKey]?.students)
    ? currentTerms[fromKey].students
    : [];
  const { students: stampedSourceStudents, mutated: sourceStamped } =
    ensureStudentsHaveIds(sourceStudentsRaw);
  currentTerms[fromKey] = {
    ...currentTerms[fromKey],
    students: stampedSourceStudents,
    // Keep existing term meta snapshot if already captured; otherwise snapshot current metadata
    meta: currentTerms[fromKey]?.meta || buildTermMetaSnapshot(schoolData?.metadata, institution, fromKey),
  };

  // 2. Carry forward roster into newTerm ONLY if newTerm has NO learners yet
  const targetExistingStudents = Array.isArray(currentTerms[toKey]?.students)
    ? currentTerms[toKey].students
    : [];
  let carriedForwardCount = 0;

  if (targetExistingStudents.length === 0 && stampedSourceStudents.length > 0) {
    // Also preserve any existing grades map if somehow present (defensive), else {}
    const carriedRoster = [...stampedSourceStudents]
      .sort((a, b) => (Number(a.sn) || 0) - (Number(b.sn) || 0))
      .map((stu, idx) => createCleanCarryoverStudent(stu, idx + 1));
    currentTerms[toKey] = {
      ...currentTerms[toKey],
      students: carriedRoster,
      grades: currentTerms[toKey]?.grades && Object.keys(currentTerms[toKey].grades).length > 0
        ? currentTerms[toKey].grades
        : {},
      rosterVersion: Number(currentTerms[toKey]?.rosterVersion || 0),
    };
    carriedForwardCount = carriedRoster.length;
  }

  return {
    terms: currentTerms,
    activeTerm: toKey,
    metadataTermWord: termKeyToMetadataWord(toKey),
    sourceStamped,
    carriedForwardCount,
    skippedCarryoverBecausePopulated: targetExistingStudents.length > 0,
  };
}

/**
 * Checks whether an archive snapshot has meaningful student or grade data.
 * Used to prevent accidentally overwriting a populated archive with an empty snapshot.
 */
export function archiveHasData(archiveObj) {
  if (!archiveObj || typeof archiveObj !== 'object') return false;
  const studentCount = Array.isArray(archiveObj.students) ? archiveObj.students.length : 0;
  const gradeKeys =
    archiveObj.grades && typeof archiveObj.grades === 'object'
      ? Object.keys(archiveObj.grades).filter(
          (k) => archiveObj.grades[k] && Object.keys(archiveObj.grades[k]).length > 0
        )
      : [];
  return studentCount > 0 || gradeKeys.length > 0;
}

/**
 * Normalizes a class label for cross-class matching during End-of-Year Promotion
 * (e.g. 'BS. 7A' -> 'BS7A', 'Basic 7' -> 'BS7', 'KG 2' -> 'KG2').
 */
export function normalizeClassKey(className = '') {
  const clean = String(className || '').trim().toUpperCase();
  const kgMatch = clean.match(/^(?:KG\.?|KINDERGARTEN)\s*([12])([A-Z]?)$/);
  if (kgMatch) return `KG${kgMatch[1]}${kgMatch[2] || ''}`;
  const bsMatch = clean.match(/^(?:BS\.?|BASIC|PRIMARY|CLASS|P\.?|JHS)\s*([1-9])([A-Z]?)$/);
  if (bsMatch) {
    if (clean.startsWith('JHS')) {
      return `BS${Number(bsMatch[1]) + 6}${bsMatch[2] || ''}`;
    }
    return `BS${bsMatch[1]}${bsMatch[2] || ''}`;
  }
  return clean.replace(/[^A-Z0-9]/g, '');
}

/**
 * Interprets a learner's final promotion decision for End-of-Year Rollover.
 *
 * Rules:
 * - Always respects explicit manual overrides in `student.promotedTo` first.
 * - Under `ges_wholesale` (default): promotes every learner (and graduates BS. 9) unless
 *   explicitly marked Repeat / Retain / Extended Readiness in `student.promotedTo`.
 * - Under `threshold`: falls back to `autoPromo` cutoff (still graduating BS. 9 unless manually repeated).
 * Returns `{ action: 'promote' | 'repeat' | 'graduate', destinationClass: string, isManualOverride: boolean }`.
 */
export function resolveEndOfYearLearnerDestination(
  student,
  currentClassLevel,
  autoPromo = null,
  options = {}
) {
  const policy = options?.policy || DEFAULT_PROMOTION_POLICY;
  const manual = String(student?.promotedTo || '').trim();
  const isManualOverride = Boolean(manual);
  const curKey = normalizeClassKey(currentClassLevel);
  const nextClass = resolveNextClass(currentClassLevel);
  const isBeceFinal = isFinalBeceClass(currentClassLevel) || /completed|bece/i.test(nextClass);

  // 1. Check explicit manual override from Report Card / Term 3 Promotion Sheet first
  if (manual) {
    const upperManual = manual.toUpperCase();
    if (/\b(REPEAT|RETAIN|EXTENDED\s+READINESS)\b/.test(upperManual)) {
      return { action: 'repeat', destinationClass: currentClassLevel, isManualOverride: true };
    }
    if (/\b(COMPLETED|BECE|GRADUAT)\b/.test(upperManual)) {
      return { action: 'graduate', destinationClass: 'Completed / BECE', isManualOverride: true };
    }
    const stripped = manual.replace(/^promoted\s+to\s+/i, '').trim();
    if (stripped && stripped.toLowerCase() !== 'the next class') {
      const destKey = normalizeClassKey(stripped);
      if (destKey && destKey === curKey) {
        return { action: 'repeat', destinationClass: currentClassLevel, isManualOverride: true };
      }
      if (destKey) {
        return { action: 'promote', destinationClass: stripped, isManualOverride: true };
      }
    }
  }

  // 2. Final-year BECE class (BS. 9 / JHS 3) always completes unless explicitly marked Repeat above
  if (isBeceFinal) {
    return { action: 'graduate', destinationClass: 'Completed / BECE', isManualOverride: false };
  }

  // 3. Under GES Wholesale policy (default), everyone without an explicit Repeat mark advances
  if (policy === PROMOTION_POLICIES.GES_WHOLESALE) {
    return { action: 'promote', destinationClass: nextClass, isManualOverride: false };
  }

  // 4. Under strict pass-mark cutoff policy, check autoPromo recommendation
  const autoDecision = String(autoPromo?.autoPromotedTo || '').trim();
  if (/\b(REPEAT|RETAIN|EXTENDED\s+READINESS)\b/i.test(autoDecision) || autoPromo?.passed === false) {
    return { action: 'repeat', destinationClass: currentClassLevel, isManualOverride: false };
  }

  return { action: 'promote', destinationClass: nextClass, isManualOverride: false };
}

/**
 * Builds the full school-wide End-of-Year Promotion plan across all classes in an institution.
 * - Supports GES Wholesale + Teacher Repeats Only (default) OR strict pass-mark threshold mode.
 * - Supports explicit stream routing overrides via `customDestinationByUid[sourceUid] = targetUid`.
 * - Tags retained learners with `{ rolloverStatus: 'repeated', repeatedFromYear }` so Headteachers
 *   can immediately filter and late-promote them forward if needed in the new year.
 * - Produces a rich `perClassPlan` preview table for confirmation before committing to Firestore.
 */
export function buildEndOfYearPromotionPlan({
  classEntries = [], // Array<{ uid, assignedClass, level, teacherName, schoolData, promotionMap }>
  promoteLearners = true,
  policy = DEFAULT_PROMOTION_POLICY,
  academicYear = '',
  customDestinationByUid = {},
}) {
  // Index available destination classes by normalized key (and detect duplicate class names!)
  const classUidByExactKey = new Map();
  const classUidByBaseKey = new Map();
  const exactKeyCounts = new Map();
  const entryByUid = new Map();
  const nextRostersByUid = {};

  classEntries.forEach((entry) => {
    if (!entry?.uid) return;
    entryByUid.set(entry.uid, entry);
    nextRostersByUid[entry.uid] = [];
    const exactKey = normalizeClassKey(entry.assignedClass);
    if (exactKey) {
      exactKeyCounts.set(exactKey, (exactKeyCounts.get(exactKey) || 0) + 1);
      if (!classUidByExactKey.has(exactKey)) {
        classUidByExactKey.set(exactKey, entry.uid);
      }
    }
    const baseKey = exactKey.replace(/[A-Z]+$/, '');
    if (baseKey && !classUidByBaseKey.has(baseKey)) {
      classUidByBaseKey.set(baseKey, entry.uid);
    }
  });

  const graduatedLearners = [];
  const perClassPlan = [];
  const summary = {
    promotedCount: 0,
    repeatedCount: 0,
    graduatedCount: 0,
    unmatchedTransitionCount: 0,
    duplicateDestinationWarnings: 0,
  };

  if (!promoteLearners) {
    classEntries.forEach((entry) => {
      const t3 = Array.isArray(entry.schoolData?.terms?.['Term 3']?.students)
        ? entry.schoolData.terms['Term 3'].students
        : [];
      const fallback =
        t3.length > 0
          ? t3
          : entry.schoolData?.terms?.['Term 2']?.students?.length
            ? entry.schoolData.terms['Term 2'].students
            : entry.schoolData?.terms?.['Term 1']?.students || [];
      perClassPlan.push({
        sourceUid: entry.uid,
        sourceClass: entry.assignedClass || entry.schoolData?.metadata?.classLevel || 'Class',
        sourceTeacherName: entry.teacherName || '',
        totalCount: fallback.length,
        promotedCount: 0,
        repeatedCount: 0,
        graduatedCount: 0,
        unmatchedCount: 0,
        defaultTargetUid: '',
        targetUid: '',
        targetClass: 'Empty (Start Fresh)',
        targetTeacherName: '',
        duplicateTargetWarning: false,
        repeatedNames: [],
      });
    });
    return { nextRostersByUid, graduatedLearners, summary, perClassPlan };
  }

  classEntries.forEach((entry) => {
    const t3Students = Array.isArray(entry.schoolData?.terms?.['Term 3']?.students)
      ? entry.schoolData.terms['Term 3'].students
      : [];
    // Fallback to Term 2 or Term 1 roster only if Term 3 roster is completely empty
    const sourceStudents =
      t3Students.length > 0
        ? t3Students
        : Array.isArray(entry.schoolData?.terms?.['Term 2']?.students) &&
            entry.schoolData.terms['Term 2'].students.length > 0
          ? entry.schoolData.terms['Term 2'].students
          : Array.isArray(entry.schoolData?.terms?.['Term 1']?.students)
            ? entry.schoolData.terms['Term 1'].students
            : [];

    const { students: stamped } = ensureStudentsHaveIds(sourceStudents);
    const classLevel = entry.assignedClass || entry.schoolData?.metadata?.classLevel || '';
    const defaultNextClassName = resolveNextClass(classLevel);
    const defaultNextExact = normalizeClassKey(defaultNextClassName);
    const defaultNextBase = defaultNextExact.replace(/[A-Z]+$/, '');
    const defaultAutoTargetUid =
      !isFinalBeceClass(classLevel) && !/completed|bece/i.test(defaultNextClassName)
        ? classUidByExactKey.get(defaultNextExact) || classUidByBaseKey.get(defaultNextBase) || ''
        : '';
    const overrideTargetUid =
      customDestinationByUid && typeof customDestinationByUid[entry.uid] === 'string'
        ? customDestinationByUid[entry.uid]
        : null;
    const effectiveDefaultDestUid =
      overrideTargetUid !== null ? overrideTargetUid : defaultAutoTargetUid;

    const duplicateTargetWarning = Boolean(
      !overrideTargetUid &&
      defaultAutoTargetUid &&
      (exactKeyCounts.get(defaultNextExact) || 0) > 1
    );
    if (duplicateTargetWarning) {
      summary.duplicateDestinationWarnings += 1;
    }

    const rowPlan = {
      sourceUid: entry.uid,
      sourceClass: classLevel,
      sourceTeacherName: entry.teacherName || '',
      totalCount: stamped.length,
      promotedCount: 0,
      repeatedCount: 0,
      graduatedCount: 0,
      unmatchedCount: 0,
      defaultTargetUid: defaultAutoTargetUid,
      targetUid: effectiveDefaultDestUid,
      targetClass: effectiveDefaultDestUid
        ? entryByUid.get(effectiveDefaultDestUid)?.assignedClass || defaultNextClassName
        : isFinalBeceClass(classLevel)
          ? 'Completed / BECE (Archive)'
          : `${defaultNextClassName} (External Archive)`,
      targetTeacherName: effectiveDefaultDestUid
        ? entryByUid.get(effectiveDefaultDestUid)?.teacherName || ''
        : '',
      duplicateTargetWarning,
      repeatedNames: [],
    };

    stamped.forEach((stu) => {
      const autoPromo = entry.promotionMap?.[stu.sn] || null;
      const decision = resolveEndOfYearLearnerDestination(stu, classLevel, autoPromo, { policy });

      if (decision.action === 'graduate') {
        summary.graduatedCount += 1;
        rowPlan.graduatedCount += 1;
        graduatedLearners.push({
          ...createCleanCarryoverStudent(stu, graduatedLearners.length + 1),
          fromClass: classLevel,
          outcome: decision.destinationClass,
          annualScore: autoPromo?.annualScore ?? null,
        });
        return;
      }

      if (decision.action === 'repeat') {
        summary.repeatedCount += 1;
        rowPlan.repeatedCount += 1;
        rowPlan.repeatedNames.push(stu.name);
        nextRostersByUid[entry.uid].push(
          createCleanCarryoverStudent(stu, 0, {
            rolloverStatus: 'repeated',
            ...(academicYear ? { repeatedFromYear: String(academicYear).trim() } : {}),
          })
        );
        return;
      }

      // Promoted: match explicit target override (unless learner manually targeted another specific class)
      const destExact = normalizeClassKey(decision.destinationClass);
      const destBase = destExact.replace(/[A-Z]+$/, '');
      const autoMatchedUid = classUidByExactKey.get(destExact) || classUidByBaseKey.get(destBase) || '';
      const useClassOverride =
        overrideTargetUid !== null &&
        (!decision.isManualOverride || destExact === defaultNextExact);
      const destUid = useClassOverride ? overrideTargetUid : autoMatchedUid;

      if (destUid && nextRostersByUid[destUid]) {
        summary.promotedCount += 1;
        rowPlan.promotedCount += 1;
        nextRostersByUid[destUid].push(createCleanCarryoverStudent(stu, 0));
      } else {
        // E.g. Primary-only school where BS. 6 promotes to BS. 7 (no JHS class in this institution)
        summary.unmatchedTransitionCount += 1;
        rowPlan.unmatchedCount += 1;
        graduatedLearners.push({
          ...createCleanCarryoverStudent(stu, graduatedLearners.length + 1),
          fromClass: classLevel,
          outcome: `Promoted to ${decision.destinationClass} (External / Next Level)`,
          annualScore: autoPromo?.annualScore ?? null,
        });
      }
    });

    perClassPlan.push(rowPlan);
  });

  // Deduplicate by studentId, sort A–Z, and assign fresh sequential S/N 1..N per class
  Object.keys(nextRostersByUid).forEach((uid) => {
    const seen = new Set();
    const deduped = nextRostersByUid[uid].filter((s) => {
      const key = s.studentId || normalizeStudentName(s.name);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    deduped.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    nextRostersByUid[uid] = deduped.map((s, idx) => ({ ...s, sn: idx + 1 }));
  });

  return { nextRostersByUid, graduatedLearners, summary, perClassPlan };
}

/**
 * Formats a promotion label and value cleanly for Report Cards so it never prints
 * redundant text like "Promoted to: Promoted to BS. 8" or "Promoted to: To Repeat BS. 7".
 */
export function formatPromotionRowDisplay(rawPromotedTo = '', isKg = false) {
  const clean = String(rawPromotedTo || '').trim();
  if (!clean) return { label: '', value: '' };

  if (/\b(REPEAT|RETAIN|EXTENDED\s+READINESS)\b/i.test(clean)) {
    return {
      label: isKg ? 'Transition Status:' : 'Promotion Status:',
      value: clean,
    };
  }

  if (/\b(COMPLETED|BECE|GRADUAT)\b/i.test(clean)) {
    return {
      label: 'Status:',
      value: clean.replace(/^promoted\s+to\s+/i, '').trim(),
    };
  }

  return {
    label: isKg ? 'Transition to:' : 'Promoted to:',
    value: clean.replace(/^promoted\s+to\s+/i, '').trim(),
  };
}
