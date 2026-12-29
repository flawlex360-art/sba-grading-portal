import { resolveNextClass } from '../constants/promotionMap.js';
import {
  generateStudentId,
  normalizeDateOfBirth,
  normalizeGender,
  normalizeStudentName,
  stripInternalRowFields,
} from './rosterHelpers.js';

/**
 * Extracts a canonical base grade token without stream suffixes (e.g. "BS. 5A" -> "BS 5", "KG 1B" -> "KG 1").
 * Used to determine whether two classes are parallel streams of the same level.
 * @param {string} className
 * @returns {string}
 */
export function extractBaseClassLevel(className = '') {
  const norm = String(className || '')
    .trim()
    .toUpperCase()
    .replace(/\./g, '')
    .replace(/\s+/g, ' ');
  if (!norm) return '';

  // Match KG / Nursery / Creche + number (strip optional stream letter like "KG 1A" -> "KG 1")
  const kgMatch = norm.match(/^(KG|KINDERGARTEN|NURSERY|CRECHE)\s*(\d+)\s*[A-Z]?$/);
  if (kgMatch) {
    const prefix = kgMatch[1] === 'KINDERGARTEN' ? 'KG' : kgMatch[1];
    return `${prefix} ${kgMatch[2]}`;
  }

  // Match JHS 1..3 -> BS 7..9 so JHS 1A and BS 7B normalize identically
  const jhsMatch = norm.match(/^(?:JHS|FORM)\s*([1-3])\s*[A-Z]?$/);
  if (jhsMatch) {
    return `BS ${Number(jhsMatch[1]) + 6}`;
  }

  // Match Primary / Basic / BS / B / P / Class + 1..9 (strip optional stream letter)
  const basicMatch = norm.match(/^(?:BS|BASIC|PRIMARY|PRY|CLASS|B|P)\s*(\d+)\s*[A-Z]?$/);
  if (basicMatch) {
    return `BS ${Number(basicMatch[1])}`;
  }

  return norm;
}

/**
 * Returns true when moving learners between two parallel streams at the same class level
 * (e.g. BS. 5A <-> BS. 5B, KG 1A <-> KG 1B), where carrying over current-term marks makes sense.
 * Returns false when promoting/demoting across class levels (e.g. BS. 4 -> BS. 5).
 * @param {string} sourceClass
 * @param {string} destClass
 * @returns {boolean}
 */
export function isSameLevelStreamTransfer(sourceClass = '', destClass = '') {
  const baseA = extractBaseClassLevel(sourceClass);
  const baseB = extractBaseClassLevel(destClass);
  if (!baseA || !baseB) return false;
  return baseA === baseB;
}

/**
 * Suggests the most natural destination class UID for a transfer/late-promotion dialog
 * (preferring the next class in GES progression, e.g. BS. 4 -> BS. 5).
 * @param {string} sourceClassLevel
 * @param {Array<{ uid: string, assignedClass?: string }>} availableClasses
 * @returns {string}
 */
export function suggestDefaultDestinationClassUid(sourceClassLevel = '', availableClasses = []) {
  if (!Array.isArray(availableClasses) || availableClasses.length === 0) return '';
  const nextLabel = resolveNextClass(sourceClassLevel);
  if (nextLabel && nextLabel !== 'the next class' && !/completed|bece/i.test(nextLabel)) {
    const targetBase = extractBaseClassLevel(nextLabel);
    // Exact normalized match first
    const exactHit = availableClasses.find(
      (c) =>
        String(c?.assignedClass || '').trim().toUpperCase().replace(/\./g, '').replace(/\s+/g, ' ') ===
        String(nextLabel).trim().toUpperCase().replace(/\./g, '').replace(/\s+/g, ' ')
    );
    if (exactHit?.uid) return exactHit.uid;

    // Stream match on next base level (e.g. BS. 5A when moving from BS. 4)
    const baseHit = availableClasses.find(
      (c) => extractBaseClassLevel(c?.assignedClass) === targetBase
    );
    if (baseHit?.uid) return baseHit.uid;
  }
  return availableClasses[0]?.uid || '';
}

function remapGradesBySnMap(rawGrades = {}, snMap = {}) {
  const safeGrades = rawGrades && typeof rawGrades === 'object' ? rawGrades : {};
  const remapped = {};
  Object.keys(safeGrades).forEach((subjectKey) => {
    const subjectBucket = safeGrades[subjectKey];
    if (!subjectBucket || typeof subjectBucket !== 'object') {
      remapped[subjectKey] = {};
      return;
    }
    const nextSubjectBucket = {};
    Object.keys(subjectBucket).forEach((oldSn) => {
      const newSn = snMap[oldSn] ?? snMap[Number(oldSn)];
      if (newSn != null) {
        nextSubjectBucket[newSn] = structuredClone(subjectBucket[oldSn]);
      }
    });
    remapped[subjectKey] = nextSubjectBucket;
  });
  return remapped;
}

/**
 * Pure deterministic planner for atomically moving one or more learners from a source class
 * to a destination class (e.g. late promotion of a repeated learner after probation, or stream change).
 *
 * Guarantees:
 * - Both source and destination rosters are sorted A-Z with clean sequential S/Ns (1..N).
 * - ALL existing learners' grades in BOTH classes are safely remapped via snMap so no marks scramble.
 * - `studentId`, `dateOfBirth`, `parentName`, and `parentPhone` travel intact with moved learners.
 * - `rolloverStatus` and `repeatedFromYear` are cleared on arrival in the destination class.
 * - `carryOverGrades: false` (default for class promotions) resets term remarks/attendance and does
 *   not mix lower-class marks into the new class; `carryOverGrades: true` (default for same-level
 *   stream switches) carries over matching subject scores and term remarks.
 * - Both `sourceRosterVersion` and `destRosterVersion` increment to guard against stale gradebook writes.
 *
 * @param {object} params
 * @returns {object}
 */
export function planLearnerTransferBetweenClasses({
  sourceTermBucket = {},
  destTermBucket = {},
  selectedSns = [],
  sourceClassLevel = '',
  destClassLevel = '',
  carryOverGrades = false,
  nowIso = new Date().toISOString(),
} = {}) {
  const selectedSnSet = new Set(
    (Array.isArray(selectedSns) ? selectedSns : [])
      .map((sn) => Number(sn))
      .filter((sn) => Number.isFinite(sn) && sn > 0)
  );

  if (selectedSnSet.size === 0) {
    return { error: 'Select at least one learner to move.' };
  }

  const sourceStudents = Array.isArray(sourceTermBucket?.students) ? sourceTermBucket.students : [];
  const sourceGrades =
    sourceTermBucket?.grades && typeof sourceTermBucket.grades === 'object'
      ? sourceTermBucket.grades
      : {};
  const destStudents = Array.isArray(destTermBucket?.students) ? destTermBucket.students : [];
  const destGrades =
    destTermBucket?.grades && typeof destTermBucket.grades === 'object'
      ? destTermBucket.grades
      : {};

  const movingLearners = [];
  const remainingSource = [];

  sourceStudents.forEach((stu) => {
    if (!stu || !normalizeStudentName(stu.name)) return;
    if (selectedSnSet.has(Number(stu.sn))) {
      movingLearners.push(stu);
    } else {
      remainingSource.push(stu);
    }
  });

  if (movingLearners.length === 0) {
    return { error: 'None of the selected learners were found in the source class.' };
  }

  // 1. Rebuild & A-Z sort remaining source roster + remap source grades safely
  const sortedRemainingSource = [...remainingSource].sort((a, b) => {
    const cmp = normalizeStudentName(a.name).localeCompare(normalizeStudentName(b.name), undefined, {
      sensitivity: 'base',
    });
    if (cmp !== 0) return cmp;
    return (Number(a.sn) || 0) - (Number(b.sn) || 0);
  });

  const sourceSnMap = {};
  const nextSourceStudents = sortedRemainingSource.map((stu, idx) => {
    const newSn = idx + 1;
    if (stu.sn != null) {
      sourceSnMap[stu.sn] = newSn;
      sourceSnMap[String(stu.sn)] = newSn;
    }
    return {
      ...stripInternalRowFields(stu),
      sn: newSn,
      name: normalizeStudentName(stu.name),
      gender: normalizeGender(stu.gender),
    };
  });

  const nextSourceGrades = remapGradesBySnMap(sourceGrades, sourceSnMap);

  // 2. Prepare existing destination learners & deduplicate incoming learners
  const existingDestById = new Map();
  const existingDestByName = new Map();

  const workingDestItems = destStudents
    .filter((stu) => stu && normalizeStudentName(stu.name))
    .map((stu) => {
      const cleanName = normalizeStudentName(stu.name);
      const item = {
        _isExistingDest: true,
        _origDestSn: stu.sn,
        _origSourceSn: null,
        data: {
          ...stripInternalRowFields(stu),
          studentId: stu.studentId || generateStudentId(),
          name: cleanName,
          gender: normalizeGender(stu.gender),
        },
      };
      if (item.data.studentId) existingDestById.set(item.data.studentId, item);
      existingDestByName.set(cleanName, item);
      return item;
    });

  const deduplicatedNames = [];
  const actuallyAddedNames = [];

  movingLearners.forEach((stu) => {
    const cleanName = normalizeStudentName(stu.name);
    const cleanGender = normalizeGender(stu.gender);
    const cleanDob = normalizeDateOfBirth(stu.dateOfBirth || stu.dob);
    const cleanParentName = String(stu.parentName || '').trim();
    const cleanParentPhone = String(stu.parentPhone || '').trim();

    const existingMatch =
      (stu.studentId && existingDestById.get(stu.studentId)) ||
      existingDestByName.get(cleanName) ||
      null;

    if (existingMatch) {
      // Backfill any missing identity/contact fields on the existing destination record without duplicating
      if (normalizeGender(existingMatch.data.gender) === 'U' && cleanGender !== 'U') {
        existingMatch.data.gender = cleanGender;
      }
      if (!existingMatch.data.dateOfBirth && cleanDob) {
        existingMatch.data.dateOfBirth = cleanDob;
      }
      if (!existingMatch.data.parentName && cleanParentName) {
        existingMatch.data.parentName = cleanParentName;
      }
      if (!existingMatch.data.parentPhone && cleanParentPhone) {
        existingMatch.data.parentPhone = cleanParentPhone;
      }
      deduplicatedNames.push(cleanName);
      return;
    }

    const arrivedStudent = {
      studentId: stu.studentId || generateStudentId(),
      sn: 0,
      name: cleanName,
      gender: cleanGender,
      attendance: carryOverGrades ? Number(stu.attendance || 0) : 0,
      conduct: carryOverGrades ? String(stu.conduct || '') : '',
      interest: carryOverGrades ? String(stu.interest || '') : '',
      remarks: carryOverGrades ? String(stu.remarks || '') : '',
      promotedTo: '',
      parentAdvisoryNote: '',
      parentAdvisoryCustomized: false,
      transferredFromClass: String(sourceClassLevel || '').trim(),
      transferredAt: nowIso,
    };

    if (cleanDob) arrivedStudent.dateOfBirth = cleanDob;
    if (cleanParentName) arrivedStudent.parentName = cleanParentName;
    if (cleanParentPhone) arrivedStudent.parentPhone = cleanParentPhone;
    if (carryOverGrades && stu.socialHabits && typeof stu.socialHabits === 'object') {
      arrivedStudent.socialHabits = structuredClone(stu.socialHabits);
    }

    const newItem = {
      _isExistingDest: false,
      _origDestSn: null,
      _origSourceSn: stu.sn,
      data: arrivedStudent,
    };
    workingDestItems.push(newItem);
    existingDestById.set(arrivedStudent.studentId, newItem);
    existingDestByName.set(cleanName, newItem);
    actuallyAddedNames.push(cleanName);
  });

  // 3. Sort combined destination roster A-Z (with stable tie-breaker) and build snMaps
  workingDestItems.sort((a, b) => {
    const cmp = a.data.name.localeCompare(b.data.name, undefined, { sensitivity: 'base' });
    if (cmp !== 0) return cmp;
    if (a._isExistingDest !== b._isExistingDest) return a._isExistingDest ? -1 : 1;
    return (Number(a._origDestSn ?? a._origSourceSn) || 0) - (Number(b._origDestSn ?? b._origSourceSn) || 0);
  });

  const destSnMap = {};
  const incomingSnMap = {};
  const nextDestStudents = workingDestItems.map((item, idx) => {
    const newSn = idx + 1;
    if (item._isExistingDest && item._origDestSn != null) {
      destSnMap[item._origDestSn] = newSn;
      destSnMap[String(item._origDestSn)] = newSn;
    } else if (!item._isExistingDest && item._origSourceSn != null) {
      incomingSnMap[item._origSourceSn] = newSn;
      incomingSnMap[String(item._origSourceSn)] = newSn;
    }
    return {
      ...item.data,
      sn: newSn,
    };
  });

  // 4. Remap existing destination grades safely, and optionally carry over moved learners' marks
  const nextDestGrades = remapGradesBySnMap(destGrades, destSnMap);

  if (carryOverGrades) {
    Object.keys(sourceGrades).forEach((subjectKey) => {
      const srcSub = sourceGrades[subjectKey];
      if (!srcSub || typeof srcSub !== 'object') return;
      Object.keys(incomingSnMap).forEach((oldSourceSn) => {
        const scoreRow = srcSub[oldSourceSn];
        if (!scoreRow || typeof scoreRow !== 'object') return;
        const newDestSn = incomingSnMap[oldSourceSn];
        if (newDestSn == null) return;
        if (!nextDestGrades[subjectKey] || typeof nextDestGrades[subjectKey] !== 'object') {
          nextDestGrades[subjectKey] = {};
        }
        if (!nextDestGrades[subjectKey][newDestSn]) {
          nextDestGrades[subjectKey][newDestSn] = structuredClone(scoreRow);
        }
      });
    });
  }

  const nextSourceRosterVersion = (Number(sourceTermBucket?.rosterVersion) || 0) + 1;
  const nextDestRosterVersion = (Number(destTermBucket?.rosterVersion) || 0) + 1;

  return {
    error: null,
    sourceClassLevel: String(sourceClassLevel || '').trim(),
    destClassLevel: String(destClassLevel || '').trim(),
    carryOverGrades: Boolean(carryOverGrades),
    movedCount: movingLearners.length,
    addedCount: actuallyAddedNames.length,
    movedLearners: movingLearners.map((s) => ({
      sn: s.sn,
      name: normalizeStudentName(s.name),
      studentId: s.studentId || '',
    })),
    deduplicatedNames,
    nextSourceStudents,
    nextSourceGrades,
    nextSourceRosterVersion,
    nextDestStudents,
    nextDestGrades,
    nextDestRosterVersion,
    sourceSnMap,
    destSnMap,
    incomingSnMap,
  };
}
