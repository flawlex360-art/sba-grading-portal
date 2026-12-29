import {
  doc,
  setDoc,
  updateDoc,
  writeBatch,
  runTransaction,
  FieldPath,
  Timestamp,
} from 'firebase/firestore';
import {
  SCHOOL_LEVELS,
  KG_LEARNING_AREAS,
  DEFAULT_KG_SUBJECT_MAP,
  DEFAULT_PRIMARY_SUBJECT_MAP,
  DEFAULT_JHS_SUBJECT_MAP,
  getDefaultSubjectMapForLevel,
  getDefaultSubjectsListForLevel,
  getInstitutionDisabledSubjectKeys,
  filterActiveSubjectsForLevel,
  isJhsClass,
  resolveSchoolLevel,
} from '../constants/curriculum.js';
import { DEFAULT_MNOTIFY_SENDER_ID, normalizeSmsSenderId } from './mnotifyHelpers.js';
import { normalizeDateOfBirth, normalizeStudentName } from './rosterHelpers.js';
import { planLearnerTransferBetweenClasses } from './learnerTransferHelpers.js';
import {
  buildParentReportSnapshot,
  buildParentReportUrl,
  generateReportToken,
  getParentReportDocId,
  partitionExpiredReportLinks,
  PARENT_REPORTS_COLLECTION,
  LEGACY_PARENT_REPORTS_COLLECTION,
  resolveHeadTeacherName,
  isPlaceholderTeacherName,
  resolveSyncedTeacherName,
  DEFAULT_TERM_DATE,
  DEFAULT_NEXT_TERM_BEGINS,
  DEFAULT_TIMES_OPEN,
  sanitizeWholeNumberInput,
  resolveEffectiveTimesOpen,
  applyDefaultTermSettings,
  REPORT_PRINT_MODES,
  normalizeReportPrintMode,
} from './parentReportHelpers.js';

export {
  SCHOOL_LEVELS,
  DEFAULT_KG_SUBJECT_MAP,
  DEFAULT_PRIMARY_SUBJECT_MAP,
  DEFAULT_JHS_SUBJECT_MAP,
  resolveSchoolLevel,
  resolveHeadTeacherName,
  isPlaceholderTeacherName,
  resolveSyncedTeacherName,
  DEFAULT_TERM_DATE,
  DEFAULT_NEXT_TERM_BEGINS,
  DEFAULT_TIMES_OPEN,
  sanitizeWholeNumberInput,
  resolveEffectiveTimesOpen,
  applyDefaultTermSettings,
  REPORT_PRINT_MODES,
  normalizeReportPrintMode,
};

/**
 * Normalizes a class SMS gateway configuration object with safe defaults.
 * @param {object|null|undefined} rawConfig
 * @returns {{ provider: string, senderId: string, apiKey: string, dispatchSecret: string }}
 */
export function normalizeGatewayConfig(rawConfig) {
  if (rawConfig && typeof rawConfig === 'object') {
    return {
      provider: rawConfig.provider || 'mnotify',
      senderId: normalizeSmsSenderId(rawConfig.senderId || DEFAULT_MNOTIFY_SENDER_ID),
      apiKey: rawConfig.apiKey || '',
      dispatchSecret: rawConfig.dispatchSecret || '',
    };
  }
  return {
    provider: 'mnotify',
    senderId: DEFAULT_MNOTIFY_SENDER_ID,
    apiKey: '',
    dispatchSecret: '',
  };
}

/**
 * Resolves subject maps and lists for a Form Master class from its teacher profile.
 * @param {object|null|undefined} teacherProfile
 * @returns {{ subjectMap: object, subjectsList: string[], teacherSubjects: Array<{name: string, key: string}> }}
 */
export function buildTeacherSubjectInfo(teacherProfile, classMetadata = null, institution = null) {
  const assignedClass =
    teacherProfile?.assignedClass ||
    classMetadata?.classLevel ||
    teacherProfile?.schoolData?.metadata?.classLevel ||
    '';
  const resolvedLevel = resolveSchoolLevel(assignedClass, teacherProfile?.level || classMetadata?.level);
  const disabledKeys = [
    ...getInstitutionDisabledSubjectKeys(institution),
    ...(Array.isArray(teacherProfile?.excludedSubjects)
      ? teacherProfile.excludedSubjects.map((k) => String(k || '').trim().toUpperCase()).filter(Boolean)
      : []),
  ];
  const hasExplicitSubjects = Array.isArray(teacherProfile?.subjects) && teacherProfile.subjects.length > 0;
  const subjects = filterActiveSubjectsForLevel(
    teacherProfile?.subjects,
    resolvedLevel,
    assignedClass,
    disabledKeys
  );
  if (hasExplicitSubjects && subjects.length > 0) {
    const subjectMap = {};
    subjects.forEach((sub) => {
      subjectMap[sub.name] = sub.key;
    });
    return {
      level: resolvedLevel,
      subjectMap,
      subjectsList: subjects.map((s) => s.name),
      teacherSubjects: subjects,
    };
  }

  const fallback = getDefaultSubjectMapForLevel(resolvedLevel, assignedClass, disabledKeys);

  return {
    level: resolvedLevel,
    subjectMap: fallback,
    subjectsList: Object.keys(fallback),
    teacherSubjects: Object.entries(fallback).map(([name, key]) => ({ name, key })),
  };
}

/**
 * Builds the list of classes accessible to a logged-in teacher.
 * - Class Teachers (Form Masters) get their own home class first (`isFormMaster: true`),
 *   plus any additional JHS classes allocated to them as a visiting Subject Teacher (`isFormMaster: false`).
 * - Dedicated Subject Teachers (`role === 'subject_teacher'`) get only their allocated JHS classes (`isFormMaster: false`).
 * @param {object|null|undefined} profile
 * @param {string|null|undefined} uid
 * @returns {Array<{ classUid: string, className: string, isFormMaster: boolean, allocatedSubjects: Array<{name: string, key: string}>|null }>}
 */
export function buildAccessibleClasses(profile, uid) {
  if (!profile || !uid) return [];
  const list = [];
  const allocMap = profile.classAllocations || {};
  const isDedicatedSubjectTeacher = profile.role === 'subject_teacher';

  // 1. If the teacher is a Form Master / Class Teacher, add their home class first
  if (!isDedicatedSubjectTeacher && profile.assignedClass && profile.assignedClass !== 'Subject Teacher') {
    const homeIsJhs = isJhsClass(profile.assignedClass);
    const homeAlloc = homeIsJhs ? allocMap[uid] : null;
    list.push({
      classUid: uid,
      className: profile.assignedClass,
      isFormMaster: true,
      allocatedSubjects:
        homeIsJhs && Array.isArray(homeAlloc?.subjects) && homeAlloc.subjects.length > 0
          ? homeAlloc.subjects
          : null,
    });
  }

  // 2. Add any additional JHS classes allocated to this teacher (strictly JHS classes only)
  const canHaveSubjectAllocations =
    isDedicatedSubjectTeacher ||
    !profile.assignedClass ||
    profile.assignedClass === 'Subject Teacher' ||
    isJhsClass(profile.assignedClass);

  if (canHaveSubjectAllocations) {
    Object.entries(allocMap).forEach(([targetUid, alloc]) => {
      const cUid = alloc?.classUid || targetUid;
      if (!cUid) return;
      if (list.some((item) => item.classUid === cUid)) return;
      if (alloc?.className && !isJhsClass(alloc.className)) return;
      if (Array.isArray(alloc?.subjects) && alloc.subjects.length > 0) {
        list.push({
          classUid: cUid,
          className: alloc.className || 'Assigned Class',
          isFormMaster: false,
          allocatedSubjects: alloc.subjects,
        });
      }
    });
  }

  return list;
}

/**
 * Resolves full class subjects (for Report Cards / Broadsheet / Overview) and Gradebook subjects
 * for the currently active class view.
 *
 * IMPORTANT: Class Teachers (Form Masters) viewing their own home class (`!isSubjectTeacherMode`)
 * ALWAYS receive full Gradebook access (`gradebookSubjects = fullClassSubjects`) so they can enter
 * marks for ALL subjects in their class, even if they also teach specific JHS subjects.
 * Gradebook tabs are restricted to `allocatedSubjects` ONLY in Subject Teacher mode
 * (dedicated Subject Teachers, or when a Form Master switches to another teacher's JHS class).
 *
 * @param {object} params
 * @returns {{
 *   level: string,
 *   subjectMap: Record<string, string>,
 *   subjectsList: string[],
 *   teacherSubjects: Array<{name: string, key: string}>,
 *   gradebookSubjects: Array<{name: string, key: string}>
 * }}
 */
export function resolveActiveTeacherSubjects({
  userProfile = null,
  classOwnerProfile = null,
  activeClassEntry = null,
  metadata = null,
  institution = null,
  isSubjectTeacherMode = false,
} = {}) {
  const ownerProf = classOwnerProfile || userProfile;
  const effectiveClassName =
    activeClassEntry?.className ||
    metadata?.classLevel ||
    classOwnerProfile?.assignedClass ||
    userProfile?.assignedClass ||
    'BS. 7';
  const resolvedLevel = resolveSchoolLevel(
    effectiveClassName,
    ownerProf?.level || metadata?.level
  );
  const disabledKeys = [
    ...getInstitutionDisabledSubjectKeys(institution),
    ...(Array.isArray(ownerProf?.excludedSubjects)
      ? ownerProf.excludedSubjects.map((k) => String(k || '').trim().toUpperCase()).filter(Boolean)
      : []),
  ];
  const ownerHasExplicitSubjects =
    Array.isArray(ownerProf?.subjects) && ownerProf.subjects.length > 0;
  let fullClassSubjects = [];

  const filteredOwnerSubjects = filterActiveSubjectsForLevel(
    ownerProf?.subjects,
    resolvedLevel,
    effectiveClassName,
    disabledKeys
  );
  if (ownerHasExplicitSubjects && filteredOwnerSubjects.length > 0) {
    fullClassSubjects = [...filteredOwnerSubjects];
  } else {
    const fallbackMap = getDefaultSubjectMapForLevel(resolvedLevel, effectiveClassName, disabledKeys);
    fullClassSubjects = Object.entries(fallbackMap).map(([name, key]) => ({
      name,
      key,
    }));
  }

  // Ensure any active (non-disabled, non-excluded) allocated subjects (e.g. French or Arabic)
  // for the active class are included in fullClassSubjects
  const cleanedAllocSubjects = filterActiveSubjectsForLevel(
    activeClassEntry?.allocatedSubjects,
    resolvedLevel,
    effectiveClassName,
    disabledKeys
  );
  if (cleanedAllocSubjects.length > 0) {
    cleanedAllocSubjects.forEach((allocSub) => {
      if (allocSub?.key && !fullClassSubjects.some((s) => s.key === allocSub.key)) {
        fullClassSubjects = [...fullClassSubjects, allocSub];
      }
    });
  }

  const fullMap = {};
  fullClassSubjects.forEach((sub) => {
    fullMap[sub.name] = sub.key;
  });

  // Restrict Gradebook tabs ONLY when operating in Subject Teacher mode (not for a Class Teacher in their own class!)
  const gradebookSubjects =
    isSubjectTeacherMode && cleanedAllocSubjects.length > 0
      ? cleanedAllocSubjects
      : fullClassSubjects;

  return {
    level: resolvedLevel,
    subjectMap: fullMap,
    subjectsList: fullClassSubjects.map((s) => s.name),
    teacherSubjects: fullClassSubjects,
    gradebookSubjects,
  };
}

/**
 * Compares class labels in natural order (e.g. BS. 1, BS. 1A, BS. 1B, BS. 2 ... BS. 9).
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function compareClassNames(a = '', b = '') {
  const cleanA = String(a || '').trim();
  const cleanB = String(b || '').trim();
  const matchA = cleanA.match(/(\d+)\s*([A-Z]*)/i);
  const matchB = cleanB.match(/(\d+)\s*([A-Z]*)/i);
  if (matchA && matchB) {
    const numDiff = Number(matchA[1]) - Number(matchB[1]);
    if (numDiff !== 0) return numDiff;
    const streamA = (matchA[2] || '').toUpperCase();
    const streamB = (matchB[2] || '').toUpperCase();
    if (streamA !== streamB) return streamA.localeCompare(streamB);
  }
  return cleanA.localeCompare(cleanB, undefined, { numeric: true, sensitivity: 'base' });
}

/**
 * Separates and naturally sorts Primary and JHS class teacher records for class-by-class subject management.
 * Excludes dedicated Subject Teachers, admins, and KG classes.
 * @param {Array<object>} teachers
 * @returns {{ primaryClasses: Array<object>, jhsClasses: Array<object> }}
 */
export function groupAndSortClassesByLevel(teachers = []) {
  const primaryClasses = [];
  const jhsClasses = [];
  (Array.isArray(teachers) ? teachers : []).forEach((t) => {
    if (!t?.uid || t.isAdmin || t.isSeniorSuperUser) return;
    if (
      t.role === 'subject_teacher' ||
      t.role === 'bece_mock_coordinator' ||
      t.portalType === 'bece_mock' ||
      !t.assignedClass ||
      t.assignedClass === 'Subject Teacher'
    ) return;
    const clsLevel = resolveSchoolLevel(t.assignedClass, t.level);
    if (clsLevel === SCHOOL_LEVELS.PRIMARY) {
      primaryClasses.push(t);
    } else if (clsLevel === SCHOOL_LEVELS.JHS) {
      jhsClasses.push(t);
    }
  });
  const sorter = (a, b) => {
    const clsDiff = compareClassNames(a.assignedClass, b.assignedClass);
    if (clsDiff !== 0) return clsDiff;
    return String(a.name || '').localeCompare(String(b.name || ''));
  };
  primaryClasses.sort(sorter);
  jhsClasses.sort(sorter);
  return { primaryClasses, jhsClasses };
}

/**
 * Computes active and inactive (removed or unadded optional) subjects for a single class,
 * strictly aligned with `buildTeacherSubjectInfo` and curriculum exclusions (no OWOP, no BS. 1-3 Computing).
 * @param {object|null|undefined} classTeacher
 * @param {object|null|undefined} institution
 * @returns {{ level: string, activeSubjects: Array<{name: string, key: string}>, inactiveSubjects: Array<{name: string, key: string, isRemoved: boolean, isOptionalElective: boolean}>, removedCount: number }}
 */
export function getClassSubjectStatus(classTeacher, institution = null) {
  if (!classTeacher) {
    return { level: SCHOOL_LEVELS.PRIMARY, activeSubjects: [], inactiveSubjects: [], removedCount: 0 };
  }
  const level = resolveSchoolLevel(classTeacher.assignedClass, classTeacher.level);
  const institutionDisabledSet = new Set(getInstitutionDisabledSubjectKeys(institution));
  const classExcludedSet = new Set(
    (Array.isArray(classTeacher.excludedSubjects) ? classTeacher.excludedSubjects : [])
      .map((k) => String(k || '').trim().toUpperCase())
      .filter(Boolean)
  );

  const curriculumCatalog = getDefaultSubjectsListForLevel(level, classTeacher.assignedClass, []);
  const catalogByKey = new Map();
  curriculumCatalog.forEach((sub) => {
    const upperKey = String(sub?.key || '').trim().toUpperCase();
    if (upperKey && !catalogByKey.has(upperKey)) {
      catalogByKey.set(upperKey, { name: String(sub.name || upperKey).trim(), key: sub.key });
    }
  });
  filterActiveSubjectsForLevel(classTeacher.subjects, level, classTeacher.assignedClass, []).forEach((sub) => {
    const upperKey = String(sub?.key || '').trim().toUpperCase();
    if (upperKey && !catalogByKey.has(upperKey)) {
      catalogByKey.set(upperKey, { name: String(sub.name || upperKey).trim(), key: sub.key });
    }
  });

  const resolvedInfo = buildTeacherSubjectInfo(classTeacher, null, institution);
  const activeKeySet = new Set(
    resolvedInfo.teacherSubjects.map((s) => String(s?.key || '').trim().toUpperCase()).filter(Boolean)
  );

  const activeSubjects = [];
  const inactiveSubjects = [];

  catalogByKey.forEach((sub, upperKey) => {
    if (activeKeySet.has(upperKey)) {
      activeSubjects.push(sub);
    } else {
      const isOptionalElective =
        (upperKey === 'FRENCH' || upperKey === 'ARABIC') &&
        !classExcludedSet.has(upperKey) &&
        !institutionDisabledSet.has(upperKey);
      inactiveSubjects.push({
        ...sub,
        isRemoved: !isOptionalElective,
        isOptionalElective,
      });
    }
  });

  // Explicitly removed subjects come first; unadded optional electives (French/Arabic) follow neatly
  inactiveSubjects.sort((a, b) => Number(b.isRemoved) - Number(a.isRemoved));

  return {
    level,
    activeSubjects,
    inactiveSubjects,
    removedCount: inactiveSubjects.filter((s) => s.isRemoved).length,
  };
}

/**
 * Builds the exact Firestore patch plan to remove or restore/add a subject for ONE specific class.
 * - Removing updates only that class's `subjects` & `excludedSubjects` and cleans up any Subject Teacher
 *   `classAllocations[targetClass.uid]` entries pointing to that class/subject.
 * - Restoring restores the subject ONLY for that class. If the subject was previously disabled school-wide
 *   in `institution.disabledSubjects`, it migrates that key to `excludedSubjects` on other affected classes
 *   so restoring for one class never unexpectedly turns it back on for other classes.
 * @param {object} params
 * @returns {{ targetUid?: string, targetPatch?: object, institutionNextDisabled?: string[]|null, otherTeacherPatches?: Array<{uid: string, patch: object}>, error: string|null }}
 */
export function computeClassSubjectTogglePlan({
  targetClass,
  subjectObj,
  shouldRemove,
  teachers = [],
  institution = null,
}) {
  if (!targetClass?.uid || !subjectObj?.key) {
    return { error: 'No active class or subject selected.' };
  }

  const targetKey = String(subjectObj.key).trim().toUpperCase();
  const status = getClassSubjectStatus(targetClass, institution);
  const curriculumCatalog = getDefaultSubjectsListForLevel(status.level, targetClass.assignedClass, []);
  const existingExcluded = [
    ...new Set(
      (Array.isArray(targetClass.excludedSubjects) ? targetClass.excludedSubjects : [])
        .map((k) => String(k || '').trim().toUpperCase())
        .filter(Boolean)
    ),
  ];

  if (shouldRemove) {
    const nextSubjects = status.activeSubjects.filter(
      (s) => String(s?.key || '').trim().toUpperCase() !== targetKey
    );
    if (nextSubjects.length === 0) {
      return { error: 'At least one subject must remain active for this class.' };
    }

    const nextExcluded = [...new Set([...existingExcluded, targetKey])];
    const targetPatch = {
      subjects: nextSubjects,
      excludedSubjects: nextExcluded,
    };
    const otherTeacherPatches = [];

    (Array.isArray(teachers) ? teachers : []).forEach((holder) => {
      if (!holder?.uid || !holder.classAllocations?.[targetClass.uid]) return;
      const entry = holder.classAllocations[targetClass.uid];
      if (
        !entry ||
        !Array.isArray(entry.subjects) ||
        !entry.subjects.some((s) => String(s?.key || '').trim().toUpperCase() === targetKey)
      ) {
        return;
      }

      const nextAlloc = structuredClone(holder.classAllocations);
      const nextAllocKeys = structuredClone(holder.allocationKeys || {});
      const filteredSubs = nextAlloc[targetClass.uid].subjects.filter(
        (s) => String(s?.key || '').trim().toUpperCase() !== targetKey
      );
      if (filteredSubs.length === 0) {
        delete nextAlloc[targetClass.uid];
        delete nextAllocKeys[targetClass.uid];
      } else {
        nextAlloc[targetClass.uid].subjects = filteredSubs;
        nextAllocKeys[targetClass.uid] = filteredSubs.map((s) => s.key);
      }

      if (holder.uid === targetClass.uid) {
        targetPatch.classAllocations = nextAlloc;
        targetPatch.allocationKeys = nextAllocKeys;
      } else {
        otherTeacherPatches.push({
          uid: holder.uid,
          patch: {
            classAllocations: nextAlloc,
            allocationKeys: nextAllocKeys,
          },
        });
      }
    });

    return {
      targetUid: targetClass.uid,
      targetPatch,
      institutionNextDisabled: null,
      otherTeacherPatches,
      error: null,
    };
  }

  // Restore / Add subject for this class only
  const matchedSub =
    curriculumCatalog.find((s) => String(s?.key || '').trim().toUpperCase() === targetKey) || {
      name: String(subjectObj.name || targetKey).trim(),
      key: subjectObj.key,
    };
  const orderIndex = new Map(
    curriculumCatalog.map((s, idx) => [String(s?.key || '').trim().toUpperCase(), idx])
  );
  const merged = [...status.activeSubjects];
  if (!merged.some((s) => String(s?.key || '').trim().toUpperCase() === targetKey)) {
    merged.push(matchedSub);
  }
  merged.sort((a, b) => {
    const idxA = orderIndex.has(String(a?.key || '').trim().toUpperCase())
      ? orderIndex.get(String(a?.key || '').trim().toUpperCase())
      : 999;
    const idxB = orderIndex.has(String(b?.key || '').trim().toUpperCase())
      ? orderIndex.get(String(b?.key || '').trim().toUpperCase())
      : 999;
    return idxA - idxB;
  });

  const nextExcluded = existingExcluded.filter((k) => k !== targetKey);
  const targetPatch = {
    subjects: merged,
    excludedSubjects: nextExcluded,
  };

  const institutionDisabledKeys = getInstitutionDisabledSubjectKeys(institution);
  let institutionNextDisabled = null;
  const otherTeacherPatches = [];

  if (institutionDisabledKeys.includes(targetKey)) {
    institutionNextDisabled = institutionDisabledKeys.filter((k) => k !== targetKey);
    (Array.isArray(teachers) ? teachers : []).forEach((other) => {
      if (!other?.uid || other.uid === targetClass.uid || other.isAdmin || other.isSeniorSuperUser) return;
      if (
        other.role === 'subject_teacher' ||
        other.role === 'bece_mock_coordinator' ||
        other.portalType === 'bece_mock' ||
        !other.assignedClass ||
        other.assignedClass === 'Subject Teacher'
      ) return;
      const otherLevel = resolveSchoolLevel(other.assignedClass, other.level);
      if (otherLevel === SCHOOL_LEVELS.KG) return;
      const otherCurriculum = getDefaultSubjectsListForLevel(otherLevel, other.assignedClass, []);
      if (!otherCurriculum.some((s) => String(s?.key || '').trim().toUpperCase() === targetKey)) return;

      const otherExcluded = [
        ...new Set([
          ...(Array.isArray(other.excludedSubjects)
            ? other.excludedSubjects.map((k) => String(k || '').trim().toUpperCase()).filter(Boolean)
            : []),
          targetKey,
        ]),
      ];
      const otherPatch = { excludedSubjects: otherExcluded };
      if (
        Array.isArray(other.subjects) &&
        other.subjects.some((s) => String(s?.key || '').trim().toUpperCase() === targetKey)
      ) {
        otherPatch.subjects = other.subjects.filter(
          (s) => String(s?.key || '').trim().toUpperCase() !== targetKey
        );
      }
      otherTeacherPatches.push({ uid: other.uid, patch: otherPatch });
    });
  }

  return {
    targetUid: targetClass.uid,
    targetPatch,
    institutionNextDisabled,
    otherTeacherPatches,
    error: null,
  };
}

/**
 * Computes surgical Firestore patches for only the school default fields that actually changed
 * (headTeacherName, timesOpen, termDate, nextTermBegins), preventing unnecessary overwrites
 * of teacher-customized dates when only the Headteacher's Name or Days Open is edited.
 * @param {object} params
 * @returns {{ instPatch: object, classDocPatch: object, hasChanges: boolean, invalidReason: string|null, committedSnapshot: object }}
 */
export function buildSchoolSettingsDiffPatch({
  nextValues = {},
  prevValues = {},
  nowIso = new Date().toISOString(),
} = {}) {
  const nextHead = String(nextValues?.headTeacherName ?? '').trim();
  const prevHead = String(prevValues?.headTeacherName ?? '').trim();

  const nextDaysStr = sanitizeWholeNumberInput(nextValues?.timesOpen);
  const nextDaysNum = parseInt(nextDaysStr, 10);
  const prevDaysStr = sanitizeWholeNumberInput(prevValues?.timesOpen);
  const prevDaysNum = parseInt(prevDaysStr, 10);

  const nextDate = String(nextValues?.termDate || '').trim();
  const prevDate = String(prevValues?.termDate || '').trim();

  const nextReopen = String(nextValues?.nextTermBegins || '').trim();
  const prevReopen = String(prevValues?.nextTermBegins || '').trim();

  const daysValid =
    nextDaysStr.length > 0 && Number.isFinite(nextDaysNum) && nextDaysNum >= 1 && nextDaysNum <= 365;
  const dateValid = /^\d{4}-\d{2}-\d{2}$/.test(nextDate);
  const reopenValid = /^\d{4}-\d{2}-\d{2}$/.test(nextReopen);

  const headChanged = nextHead !== prevHead;
  const daysChanged = daysValid && nextDaysNum !== prevDaysNum;
  const dateChanged = dateValid && nextDate !== prevDate;
  const reopenChanged = reopenValid && nextReopen !== prevReopen;

  const instPatch = {};
  const classDocPatch = {};
  const committedSnapshot = {
    headTeacherName: prevHead,
    timesOpen: prevDaysStr || String(DEFAULT_TIMES_OPEN),
    termDate: prevDate || DEFAULT_TERM_DATE,
    nextTermBegins: prevReopen || DEFAULT_NEXT_TERM_BEGINS,
  };

  if (headChanged) {
    instPatch.headTeacherName = nextHead;
    classDocPatch['metadata.headTeacherName'] = nextHead;
    committedSnapshot.headTeacherName = nextHead;
  }

  if (daysChanged) {
    instPatch.timesOpen = nextDaysNum;
    instPatch.timesOpenUpdatedAt = nowIso;
    classDocPatch['metadata.timesOpen'] = nextDaysNum;
    classDocPatch['metadata.timesOpenUpdatedAt'] = nowIso;
    committedSnapshot.timesOpen = String(nextDaysNum);
  }

  if (dateChanged) {
    instPatch.termDate = nextDate;
    instPatch.termSettingsUpdatedAt = nowIso;
    classDocPatch['metadata.date'] = nextDate;
    classDocPatch['metadata.termSettingsUpdatedAt'] = nowIso;
    committedSnapshot.termDate = nextDate;
  }

  if (reopenChanged) {
    instPatch.nextTermBegins = nextReopen;
    instPatch.termSettingsUpdatedAt = nowIso;
    classDocPatch['metadata.nextTermBegins'] = nextReopen;
    classDocPatch['metadata.termSettingsUpdatedAt'] = nowIso;
    committedSnapshot.nextTermBegins = nextReopen;
  }

  let invalidReason = null;
  if (!daysValid) {
    invalidReason = 'Enter days open (1–365)';
  } else if (!dateValid) {
    invalidReason = 'Select a valid vacation date';
  } else if (!reopenValid) {
    invalidReason = 'Select a valid reopening date';
  }

  return {
    instPatch,
    classDocPatch,
    hasChanges: Object.keys(instPatch).length > 0,
    invalidReason,
    committedSnapshot,
  };
}

/**
 * Merges class metadata with institution/teacher fallbacks for reports and SMS alerts.
 * @param {object} params
 * @returns {object}
 */
export function buildClassTermMetadata({ classData, selectedTeacher, institution, selectedTerm }) {
  const baseMeta =
    classData?.metadata && typeof classData.metadata === 'object' ? classData.metadata : {};
  const resolvedMeta = applyDefaultTermSettings(baseMeta, institution);
  const currentActiveTerm = institution?.activeTerm || classData?.activeTerm || 'Term 1';
  const targetTerm = selectedTerm || resolvedMeta.term || currentActiveTerm;
  const historicalTermMeta =
    targetTerm !== currentActiveTerm &&
    classData?.terms?.[targetTerm]?.meta &&
    typeof classData.terms[targetTerm].meta === 'object'
      ? classData.terms[targetTerm].meta
      : null;

  const academicYear =
    historicalTermMeta?.academicYear ||
    resolvedMeta.academicYear ||
    resolvedMeta.year ||
    institution?.academicYear ||
    '';
  const classLevel = resolvedMeta.classLevel || selectedTeacher?.assignedClass || '';
  return {
    ...resolvedMeta,
    ...(historicalTermMeta
      ? {
          date: historicalTermMeta.date || resolvedMeta.date,
          nextTermBegins: historicalTermMeta.nextTermBegins || resolvedMeta.nextTermBegins,
          timesOpen: Number(historicalTermMeta.timesOpen) > 0 ? Number(historicalTermMeta.timesOpen) : resolvedMeta.timesOpen,
        }
      : {}),
    schoolName: institution?.schoolName || resolvedMeta.schoolName || '',
    headTeacherName: historicalTermMeta?.headTeacherName || resolveHeadTeacherName(institution, resolvedMeta),
    academicYear,
    year: resolvedMeta.year || academicYear,
    classLevel,
    level: resolveSchoolLevel(classLevel, selectedTeacher?.level || resolvedMeta.level),
    term: targetTerm,
  };
}

/**
 * Replaces a single learner entry by `sn` (or appends it if missing) inside a roster array.
 * @param {Array<object>} studentsList
 * @param {object} updatedStudent
 * @returns {Array<object>}
 */
export function mergeStudentReportUpdate(studentsList = [], updatedStudent) {
  const safeList = Array.isArray(studentsList) ? studentsList : [];
  if (!updatedStudent || updatedStudent.sn === undefined || updatedStudent.sn === null) {
    return safeList;
  }
  let found = false;
  const next = safeList.map((stu) => {
    if (stu.sn === updatedStudent.sn) {
      found = true;
      return updatedStudent;
    }
    return stu;
  });
  return found ? next : [...safeList, updatedStudent];
}

/**
 * Applies parent contact patches to the target term and propagates matched learner names across all terms.
 * @param {object} serverTerms
 * @param {string} activeTerm
 * @param {object} contactUpdatesBySn
 * @param {Array<object>} fallbackStudents
 * @returns {Record<string, Array<object>>}
 */
function applyStudentOnboardingPatch(stu, patch) {
  const next = {
    ...stu,
    parentName: patch.parentName || '',
    parentPhone: patch.parentPhone || '',
  };
  if (Object.prototype.hasOwnProperty.call(patch, 'dateOfBirth')) {
    const cleanDob = normalizeDateOfBirth(patch.dateOfBirth);
    if (cleanDob) {
      next.dateOfBirth = cleanDob;
    } else {
      delete next.dateOfBirth;
    }
    delete next.dob;
  }
  return next;
}

export function applyParentContactUpdatesToTerms(
  serverTerms = {},
  activeTerm = 'Term 1',
  contactUpdatesBySn = {},
  fallbackStudents = []
) {
  const safeTerms = serverTerms && typeof serverTerms === 'object' ? serverTerms : {};
  const activeStudents = Array.isArray(safeTerms[activeTerm]?.students)
    ? safeTerms[activeTerm].students
    : Array.isArray(fallbackStudents)
      ? fallbackStudents
      : [];

  const contactByNormName = new Map();
  const nextActiveStudents = activeStudents.map((stu) => {
    const patch = contactUpdatesBySn[stu.sn];
    if (!patch) return stu;
    const cleanNameKey = normalizeStudentName(stu.name);
    if (cleanNameKey) {
      const termPatch = {
        parentName: patch.parentName || '',
        parentPhone: patch.parentPhone || '',
      };
      if (Object.prototype.hasOwnProperty.call(patch, 'dateOfBirth')) {
        termPatch.dateOfBirth = normalizeDateOfBirth(patch.dateOfBirth);
      }
      contactByNormName.set(cleanNameKey, termPatch);
    }
    return applyStudentOnboardingPatch(stu, patch);
  });

  const updatedTermStudentsMap = { [activeTerm]: nextActiveStudents };

  Object.keys(safeTerms).forEach((termKey) => {
    if (termKey === activeTerm) return;
    const list = safeTerms[termKey]?.students;
    if (!Array.isArray(list) || list.length === 0 || contactByNormName.size === 0) return;
    let modified = false;
    const nextList = list.map((stu) => {
      const matchPatch = contactByNormName.get(normalizeStudentName(stu.name));
      if (!matchPatch) return stu;
      modified = true;
      return applyStudentOnboardingPatch(stu, matchPatch);
    });
    if (modified) {
      updatedTermStudentsMap[termKey] = nextList;
    }
  });

  return updatedTermStudentsMap;
}

/**
 * Transactionally saves a single learner's edited report card fields in a class document.
 * Preserves concurrent edits to other learners on the server.
 * @param {object} params
 * @returns {Promise<Array<object>|null>}
 */
export async function saveStudentReportTransaction({
  db,
  targetDocId,
  termKey,
  updatedStudent,
  fallbackStudents = [],
}) {
  if (!db || !targetDocId || !termKey || !updatedStudent) return null;

  const schoolRef = doc(db, 'schools', targetDocId);
  let nextStudents = null;

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(schoolRef);
    const sData = snap.exists() ? snap.data() : {};
    const serverStudents = Array.isArray(sData?.terms?.[termKey]?.students)
      ? sData.terms[termKey].students
      : fallbackStudents;

    nextStudents = mergeStudentReportUpdate(serverStudents, updatedStudent);
    if (snap.exists()) {
      tx.update(schoolRef, new FieldPath('terms', termKey, 'students'), nextStudents);
    } else {
      tx.set(schoolRef, { terms: { [termKey]: { students: nextStudents } } }, { merge: true });
    }
  });

  return nextStudents;
}

/**
 * Atomically batch-updates Term 3 `promotedTo` decisions for all learners in a single class
 * inside one Firestore transaction without disturbing grades, attendance, conduct, or remarks.
 * @param {object} params
 * @returns {Promise<Array<object>|null>}
 */
export async function saveBatchStudentPromotionsTransaction({
  db,
  targetDocId,
  termKey = 'Term 3',
  promotedToBySn = {},
  fallbackStudents = [],
}) {
  if (!db || !targetDocId || !termKey || !promotedToBySn || typeof promotedToBySn !== 'object') {
    return null;
  }

  const schoolRef = doc(db, 'schools', targetDocId);
  let nextStudents = null;

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(schoolRef);
    const sData = snap.exists() ? snap.data() : {};
    const serverStudents = Array.isArray(sData?.terms?.[termKey]?.students)
      ? sData.terms[termKey].students
      : fallbackStudents;

    nextStudents = serverStudents.map((stu) => {
      const hasNum = Object.prototype.hasOwnProperty.call(promotedToBySn, stu.sn);
      const hasStr = Object.prototype.hasOwnProperty.call(promotedToBySn, String(stu.sn));
      if (!hasNum && !hasStr) return stu;
      const rawVal = hasNum ? promotedToBySn[stu.sn] : promotedToBySn[String(stu.sn)];
      return {
        ...stu,
        promotedTo: String(rawVal ?? '').trim(),
      };
    });

    if (snap.exists()) {
      tx.update(schoolRef, new FieldPath('terms', termKey, 'students'), nextStudents);
    } else {
      tx.set(schoolRef, { terms: { [termKey]: { students: nextStudents } } }, { merge: true });
    }
  });

  return nextStudents;
}

/**
 * Atomically transfers (or late-promotes) one or more learners between two class documents
 * (`schools/{sourceUid}` -> `schools/{destUid}`) within a single Firestore transaction.
 * Safely re-sorts both rosters A-Z, remaps all existing grades in both classes via snMap,
 * increments `rosterVersion` on both classes, and clears `rolloverStatus` on arrival.
 * @param {object} params
 * @returns {Promise<object>}
 */
export async function executeAtomicLearnerTransfer({
  db,
  sourceUid,
  destUid,
  destClassSeed = null,
  termKey = 'Term 1',
  selectedSns = [],
  sourceClassLevel = '',
  destClassLevel = '',
  carryOverGrades = false,
}) {
  if (!db || !sourceUid || !destUid) {
    throw new Error('Missing source or destination class reference.');
  }
  if (sourceUid === destUid) {
    throw new Error('Source and destination classes must be different.');
  }

  const sourceRef = doc(db, 'schools', sourceUid);
  const destRef = doc(db, 'schools', destUid);
  const nowIso = new Date().toISOString();
  let committedPlan = null;
  let seededDestDoc = null;

  await runTransaction(db, async (tx) => {
    const [sourceSnap, destSnap] = await Promise.all([tx.get(sourceRef), tx.get(destRef)]);

    if (!sourceSnap.exists()) {
      throw new Error('Source class data could not be found.');
    }

    const sourceData = sourceSnap.data() || {};
    const destExists = destSnap.exists();
    const destData = destExists ? destSnap.data() || {} : (destClassSeed || {});

    const sourceTermBucket = sourceData.terms?.[termKey] || {
      students: Array.isArray(sourceData.students) ? sourceData.students : [],
      grades: sourceData.grades && typeof sourceData.grades === 'object' ? sourceData.grades : {},
      rosterVersion: 0,
    };
    const destTermBucket = destData.terms?.[termKey] || {
      students: [],
      grades: {},
      rosterVersion: 0,
    };

    const plan = planLearnerTransferBetweenClasses({
      sourceTermBucket,
      destTermBucket,
      selectedSns,
      sourceClassLevel: sourceClassLevel || sourceData.metadata?.classLevel || '',
      destClassLevel: destClassLevel || destData.metadata?.classLevel || '',
      carryOverGrades,
      nowIso,
    });

    if (plan.error) {
      throw new Error(plan.error);
    }

    committedPlan = plan;

    tx.update(
      sourceRef,
      new FieldPath('terms', termKey, 'students'),
      plan.nextSourceStudents,
      new FieldPath('terms', termKey, 'grades'),
      plan.nextSourceGrades,
      new FieldPath('terms', termKey, 'rosterVersion'),
      plan.nextSourceRosterVersion
    );

    if (destExists) {
      tx.update(
        destRef,
        new FieldPath('terms', termKey, 'students'),
        plan.nextDestStudents,
        new FieldPath('terms', termKey, 'grades'),
        plan.nextDestGrades,
        new FieldPath('terms', termKey, 'rosterVersion'),
        plan.nextDestRosterVersion
      );
    } else {
      seededDestDoc = {
        ...(destClassSeed || {}),
        activeTerm: destClassSeed?.activeTerm || termKey,
        terms: {
          'Term 1': { students: [], grades: {}, rosterVersion: 0 },
          'Term 2': { students: [], grades: {}, rosterVersion: 0 },
          'Term 3': { students: [], grades: {}, rosterVersion: 0 },
          ...(destClassSeed?.terms || {}),
          [termKey]: {
            students: plan.nextDestStudents,
            grades: plan.nextDestGrades,
            rosterVersion: plan.nextDestRosterVersion,
          },
        },
      };
      tx.set(destRef, seededDestDoc);
    }
  });

  return {
    ...committedPlan,
    seededDestDoc,
  };
}

/**
 * Transactionally saves parent contact updates on the selected term and cross-propagates across terms.
 * @param {object} params
 * @returns {Promise<Record<string, Array<object>>|null>}
 */
export async function saveParentContactsTransaction({
  db,
  targetDocId,
  activeTerm,
  contactUpdatesBySn,
  fallbackStudents = [],
}) {
  if (!db || !targetDocId || !contactUpdatesBySn || Object.keys(contactUpdatesBySn).length === 0) {
    return null;
  }

  const schoolRef = doc(db, 'schools', targetDocId);
  let updatedTermStudentsMap = {};

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(schoolRef);
    const sData = snap.exists() ? snap.data() : {};
    const serverTerms = sData.terms ? structuredClone(sData.terms) : {};

    updatedTermStudentsMap = applyParentContactUpdatesToTerms(
      serverTerms,
      activeTerm,
      contactUpdatesBySn,
      fallbackStudents
    );

    if (snap.exists()) {
      const fieldPathUpdates = [];
      Object.entries(updatedTermStudentsMap).forEach(([tKey, tStudents]) => {
        fieldPathUpdates.push(new FieldPath('terms', tKey, 'students'), tStudents);
      });
      tx.update(schoolRef, ...fieldPathUpdates);
    } else {
      tx.set(
        schoolRef,
        { terms: { [activeTerm]: { students: updatedTermStudentsMap[activeTerm] || [] } } },
        { merge: true }
      );
    }
  });

  return updatedTermStudentsMap;
}

/**
 * Opportunistically deletes expired 30-day parent report snapshot documents from Firestore.
 * @param {object} params
 * @returns {Promise<Array<object>>}
 */
export async function cleanupExpiredParentReportsInDoc({ db, targetDocId, rawLinks = [] }) {
  const { activeLinks, expiredTokens } = partitionExpiredReportLinks(rawLinks, Date.now());
  if (!db || !targetDocId || expiredTokens.length === 0) {
    return activeLinks;
  }

  try {
    const collectionByToken = new Map();
    (Array.isArray(rawLinks) ? rawLinks : []).forEach((item) => {
      const tok = String(item?.token || '').trim().toLowerCase();
      if (tok) {
        collectionByToken.set(tok, item?.collection || LEGACY_PARENT_REPORTS_COLLECTION);
      }
    });

    const toDeleteNow = expiredTokens.slice(0, 100);
    const remainingExpiredSet = new Set(expiredTokens.slice(100));
    const keptRemaining = (Array.isArray(rawLinks) ? rawLinks : []).filter((item) =>
      remainingExpiredSet.has(String(item?.token || '').trim().toLowerCase())
    );
    const nextTracking = [...activeLinks, ...keptRemaining];

    const batch = writeBatch(db);
    toDeleteNow.forEach((tok) => {
      const snapDocId = getParentReportDocId(tok);
      if (snapDocId) {
        const targetCol = collectionByToken.get(tok) || LEGACY_PARENT_REPORTS_COLLECTION;
        batch.delete(doc(db, targetCol, snapDocId));
      }
    });
    batch.update(doc(db, 'schools', targetDocId), {
      activeParentReportLinks: nextTracking,
    });
    await batch.commit();
  } catch (err) {
    console.warn('Expired parent report cleanup warning:', err);
  }

  return activeLinks;
}

/**
 * Publishes per-learner 30-day parent mobile report snapshots and updates tracking links on the class doc.
 * @param {object} params
 * @returns {Promise<{ linksBySn: object, createdTokens: string[], activeLinks: Array<object> }>}
 */
export async function publishParentReportsInDoc({
  db,
  targetDocId,
  targetLearners = [],
  activeLinks = [],
  metadata = {},
  institution = null,
  viewingTerm = 'Term 1',
  teacherUid = '',
  origin,
}) {
  if (!db || !targetDocId || !Array.isArray(targetLearners) || targetLearners.length === 0) {
    return { linksBySn: {}, createdTokens: [], activeLinks: Array.isArray(activeLinks) ? activeLinks : [] };
  }

  const nowMs = Date.now();
  const cleanActiveLinks = await cleanupExpiredParentReportsInDoc({
    db,
    targetDocId,
    rawLinks: activeLinks,
  });
  const existingTokensSet = new Set(cleanActiveLinks.map((item) => item.token));

  const linksBySn = {};
  const createdTokens = [];
  const newTrackingEntries = [];
  const writeOps = [];

  for (const learner of targetLearners) {
    let token = '';
    for (let attempt = 0; attempt < 5; attempt++) {
      const candidate = generateReportToken(10);
      if (!existingTokensSet.has(candidate)) {
        token = candidate;
        existingTokensSet.add(candidate);
        break;
      }
    }
    if (!token) token = generateReportToken(12);

    const snapshotData = buildParentReportSnapshot({
      learner,
      metadata,
      institution,
      viewingTerm,
      teacherUid,
      token,
      nowMs,
    });
    snapshotData.expireAt = Timestamp.fromMillis(snapshotData.expiresAtMs);

    const snapDocId = getParentReportDocId(token);
    if (!snapDocId) continue;

    writeOps.push({ snapDocId, snapshotData });
    createdTokens.push(token);
    linksBySn[learner.sn] = {
      token,
      url: buildParentReportUrl(token, origin),
    };
    newTrackingEntries.push({
      token,
      expiresAtMs: snapshotData.expiresAtMs,
      studentSn: learner.sn,
      term: snapshotData.term,
      collection: PARENT_REPORTS_COLLECTION,
    });
  }

  for (let i = 0; i < writeOps.length; i += 40) {
    const chunk = writeOps.slice(i, i + 40);
    const batch = writeBatch(db);
    chunk.forEach(({ snapDocId, snapshotData }) => {
      batch.set(doc(db, PARENT_REPORTS_COLLECTION, snapDocId), snapshotData);
    });
    await batch.commit();
  }

  const combinedForOverflow = [...cleanActiveLinks, ...newTrackingEntries];
  const overflowColByToken = new Map();
  combinedForOverflow.forEach((item) => {
    const tok = String(item?.token || '').trim().toLowerCase();
    if (tok) overflowColByToken.set(tok, item?.collection || LEGACY_PARENT_REPORTS_COLLECTION);
  });

  const { activeLinks: finalActiveLinks, expiredTokens: overflowTokens } =
    partitionExpiredReportLinks(combinedForOverflow, nowMs);

  try {
    if (overflowTokens.length > 0) {
      const purgeBatch = writeBatch(db);
      overflowTokens.slice(0, 100).forEach((oldTok) => {
        const oldDocId = getParentReportDocId(oldTok);
        if (oldDocId) {
          const targetCol = overflowColByToken.get(oldTok) || LEGACY_PARENT_REPORTS_COLLECTION;
          purgeBatch.delete(doc(db, targetCol, oldDocId));
        }
      });
      purgeBatch.update(doc(db, 'schools', targetDocId), {
        activeParentReportLinks: finalActiveLinks,
      });
      await purgeBatch.commit();
    } else {
      await updateDoc(doc(db, 'schools', targetDocId), {
        activeParentReportLinks: finalActiveLinks,
      });
    }
  } catch (err) {
    console.warn('Parent report tracking update warning:', err);
  }

  return { linksBySn, createdTokens, activeLinks: finalActiveLinks };
}

/**
 * Deletes unused parent report snapshots (e.g. if an SMS dispatch fails) and updates class tracking.
 * @param {object} params
 * @returns {Promise<Array<object>>}
 */
export async function deleteParentReportsInDoc({ db, targetDocId, tokens = [], activeLinks = [] }) {
  const safeLinks = Array.isArray(activeLinks) ? activeLinks : [];
  const colByToken = new Map();
  safeLinks.forEach((item) => {
    const tok = String(item?.token || '').trim().toLowerCase();
    if (tok && item?.collection) colByToken.set(tok, item.collection);
  });

  const cleanTokens = [
    ...new Set(
      (Array.isArray(tokens) ? tokens : [])
        .map((t) => String(t || '').trim().toLowerCase())
        .filter((t) => Boolean(getParentReportDocId(t)))
    ),
  ];

  if (!db || !targetDocId || cleanTokens.length === 0) return safeLinks;

  const deleteSet = new Set(cleanTokens);
  const nextTracking = safeLinks.filter(
    (item) => !deleteSet.has(String(item?.token || '').trim().toLowerCase())
  );

  try {
    for (let i = 0; i < cleanTokens.length; i += 100) {
      const chunk = cleanTokens.slice(i, i + 100);
      const batch = writeBatch(db);
      chunk.forEach((tok) => {
        const snapDocId = getParentReportDocId(tok);
        if (!snapDocId) return;
        const explicitCol = colByToken.get(tok);
        if (explicitCol) {
          batch.delete(doc(db, explicitCol, snapDocId));
        } else {
          batch.delete(doc(db, PARENT_REPORTS_COLLECTION, snapDocId));
          batch.delete(doc(db, LEGACY_PARENT_REPORTS_COLLECTION, snapDocId));
        }
      });
      if (i + 100 >= cleanTokens.length) {
        batch.update(doc(db, 'schools', targetDocId), {
          activeParentReportLinks: nextTracking,
        });
      }
      await batch.commit();
    }
  } catch (err) {
    console.warn('Failed to delete unused parent report snapshots:', err);
  }

  return nextTracking;
}

/**
 * Prepends an SMS dispatch log entry (bounded to the latest 50) on a class document.
 * @param {object} params
 * @returns {Promise<Array<object>>}
 */
export async function appendSmsLogInDoc({ db, targetDocId, prevLogs = [], newLog }) {
  const updatedLogs = [newLog, ...(Array.isArray(prevLogs) ? prevLogs : [])].slice(0, 50);
  if (db && targetDocId) {
    try {
      await setDoc(doc(db, 'schools', targetDocId), { smsLogs: updatedLogs }, { merge: true });
    } catch (e) {
      console.error('SMS log sync error:', e);
    }
  }
  return updatedLogs;
}

/**
 * Transactionally increments school SMS package creditsUsed and optional live wallet balance.
 * @param {object} params
 * @returns {Promise<object|null>}
 */
export async function recordInstitutionSmsUsageTransaction({
  db,
  institutionId,
  creditsConsumed = 0,
  extra = {},
}) {
  const delta = Math.max(0, Math.round(Number(creditsConsumed) || 0));
  if (!db || !institutionId || delta <= 0) return null;

  const instRef = doc(db, 'institutions', institutionId);
  const nowIso = new Date().toISOString();
  try {
    return await runTransaction(db, async (tx) => {
      const snap = await tx.get(instRef);
      const current = snap.exists() ? snap.data() : {};
      const prevPkg =
        current?.smsPackage && typeof current.smsPackage === 'object' ? current.smsPackage : {};
      const nextUsed = Math.max(0, Math.round(Number(prevPkg.creditsUsed || 0) + delta));
      const nextPkg = {
        ...prevPkg,
        packageId: prevPkg.packageId || 'custom',
        packageName: prevPkg.packageName || 'School Package',
        creditsAllocated: Math.max(0, Math.round(Number(prevPkg.creditsAllocated) || 0)),
        creditsUsed: nextUsed,
        enforceQuota: prevPkg.enforceQuota !== false,
        lastUsedAt: nowIso,
        updatedAt: nowIso,
        ...(extra?.latestMnotifyCreditLeft !== null && extra?.latestMnotifyCreditLeft !== undefined
          ? { lastMnotifyBalance: Number(extra.latestMnotifyCreditLeft) }
          : {}),
      };
      tx.set(instRef, { smsPackage: nextPkg }, { merge: true });
      return nextPkg;
    });
  } catch (e) {
    console.error('SMS credit deduction error:', e);
    return null;
  }
}
