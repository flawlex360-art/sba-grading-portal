import {
  SCHOOL_LEVELS,
  normalizeKgRatingCode,
  deriveKgAreaRatingFromIndicators,
  resolveSchoolLevel,
} from '../constants/curriculum.js';
import {
  buildTeacherSubjectInfo,
  compareClassNames,
} from './schoolDataHandlers.js';
import { normalizeTermKey } from './rolloverHelpers.js';

const LEVEL_SORT_ORDER = {
  [SCHOOL_LEVELS.KG]: 1,
  [SCHOOL_LEVELS.PRIMARY]: 2,
  [SCHOOL_LEVELS.JHS]: 3,
};

function isAbsentEntry(g) {
  if (!g || typeof g !== 'object') return false;
  return Boolean(
    g.examAbsent ||
    g.isAbsent ||
    (typeof g.exams === 'string' && /^(a|ab|abs)$/i.test(g.exams.trim()))
  );
}

function hasNumericSubjectEntry(g) {
  if (!g || typeof g !== 'object') return false;
  if (isAbsentEntry(g)) return true;
  return (
    Number(g.gw1 ?? g.test1 ?? 0) > 0 ||
    Number(g.test ?? g.groupWork ?? 0) > 0 ||
    Number(g.gw2 ?? g.test2 ?? 0) > 0 ||
    Number(g.proj ?? g.projectWork ?? 0) > 0 ||
    Number(g.exams ?? 0) > 0
  );
}

function hasKgAreaEntry(g) {
  if (!g || typeof g !== 'object') return false;
  if (isAbsentEntry(g)) return true;
  if (normalizeKgRatingCode(g.rating || g.grade)) return true;
  return Boolean(deriveKgAreaRatingFromIndicators(g.indicators));
}

function findAssignedSubjectTeacherName(allTeachers = [], classUid = '', subjectKey = '') {
  if (!classUid || !subjectKey || !Array.isArray(allTeachers)) return '';
  const targetKey = String(subjectKey).trim().toUpperCase();
  for (const t of allTeachers) {
    if (!t || t.uid === classUid) continue;
    const alloc = t.classAllocations?.[classUid];
    if (!alloc || !Array.isArray(alloc.subjects)) continue;
    const hit = alloc.subjects.some(
      (s) => String(s?.key || '').trim().toUpperCase() === targetKey
    );
    if (hit) {
      return String(t.name || t.email || '').trim();
    }
  }
  return '';
}

/**
 * Computes school-wide per-class and per-subject mark-entry readiness for a given term.
 * Respects KG / Primary / JHS levels, school-wide disabled subjects, per-class excluded subjects,
 * and JHS subject teacher allocations.
 */
export function computeSchoolTermReadiness({
  classesData = [],
  allTeachers = [],
  institution = null,
  termKey = 'Term 1',
}) {
  const normalizedTerm = normalizeTermKey(termKey || institution?.activeTerm || 'Term 1');

  const sortedClasses = [...(Array.isArray(classesData) ? classesData : [])].sort((a, b) => {
    const lvlA = resolveSchoolLevel(a.assignedClass || a.schoolData?.metadata?.classLevel, a.level);
    const lvlB = resolveSchoolLevel(b.assignedClass || b.schoolData?.metadata?.classLevel, b.level);
    const ordA = LEVEL_SORT_ORDER[lvlA] ?? 9;
    const ordB = LEVEL_SORT_ORDER[lvlB] ?? 9;
    if (ordA !== ordB) return ordA - ordB;
    return compareClassNames(a.assignedClass || '', b.assignedClass || '');
  });

  let readyClasses = 0;
  let inProgressClasses = 0;
  let notStartedClasses = 0;
  let noRosterClasses = 0;
  let totalSubjectsExpected = 0;
  let totalSubjectsEntered = 0;

  const classReports = sortedClasses.map((cls) => {
    const termBucket = cls.schoolData?.terms?.[normalizedTerm] || { students: [], grades: {} };
    const students = Array.isArray(termBucket.students) ? termBucket.students : [];
    const grades = termBucket.grades && typeof termBucket.grades === 'object' ? termBucket.grades : {};
    const { level, teacherSubjects } = buildTeacherSubjectInfo(
      cls,
      cls.schoolData?.metadata,
      institution
    );
    const isKg = level === SCHOOL_LEVELS.KG;
    const isJhs = level === SCHOOL_LEVELS.JHS;

    if (students.length === 0) {
      noRosterClasses += 1;
      return {
        uid: cls.uid,
        assignedClass: cls.assignedClass || cls.schoolData?.metadata?.classLevel || 'Class',
        teacherName: cls.name || cls.schoolData?.metadata?.teacherName || 'Unassigned',
        level,
        studentCount: 0,
        status: 'no_roster',
        enteredSubjectsCount: 0,
        completeSubjectsCount: 0,
        totalSubjectsCount: teacherSubjects.length,
        completionPct: 0,
        missingSubjects: [],
        partialSubjects: [],
        subjectsDetail: [],
        rawClass: cls,
      };
    }

    const absentLearnerSnSet = new Set();
    const subjectsDetail = teacherSubjects.map((sub) => {
      const subGrades = grades[sub.key] || grades[sub.name] || {};
      let learnersEntered = 0;
      let absentCount = 0;
      for (const st of students) {
        const entry = subGrades[st.sn] ?? subGrades[String(st.sn)];
        if (isAbsentEntry(entry)) {
          absentCount += 1;
          absentLearnerSnSet.add(st.sn);
        }
        if (isKg ? hasKgAreaEntry(entry) : hasNumericSubjectEntry(entry)) {
          learnersEntered += 1;
        }
      }
      const status =
        learnersEntered === 0
          ? 'missing'
          : learnersEntered >= students.length
            ? 'complete'
            : 'partial';
      const subjectTeacherName = isJhs
        ? findAssignedSubjectTeacherName(allTeachers, cls.uid, sub.key)
        : '';
      return {
        key: sub.key,
        name: sub.name,
        learnersEntered,
        absentCount,
        studentCount: students.length,
        status,
        subjectTeacherName,
      };
    });

    const missingSubjects = subjectsDetail.filter((s) => s.status === 'missing');
    const partialSubjects = subjectsDetail.filter((s) => s.status === 'partial');
    const completeSubjectsCount = subjectsDetail.filter((s) => s.status === 'complete').length;
    const enteredSubjectsCount = subjectsDetail.length - missingSubjects.length;
    const totalSubjectsCount = subjectsDetail.length;
    const completionPct =
      totalSubjectsCount > 0 ? Math.round((enteredSubjectsCount / totalSubjectsCount) * 100) : 0;

    totalSubjectsExpected += totalSubjectsCount;
    totalSubjectsEntered += enteredSubjectsCount;

    let status = 'in_progress';
    if (totalSubjectsCount > 0 && missingSubjects.length === 0 && partialSubjects.length === 0) {
      status = 'ready';
      readyClasses += 1;
    } else if (enteredSubjectsCount === 0) {
      status = 'not_started';
      notStartedClasses += 1;
    } else {
      status = 'in_progress';
      inProgressClasses += 1;
    }

    return {
      uid: cls.uid,
      assignedClass: cls.assignedClass || cls.schoolData?.metadata?.classLevel || 'Class',
      teacherName: cls.name || cls.schoolData?.metadata?.teacherName || 'Unassigned',
      level,
      studentCount: students.length,
      absentLearnersCount: absentLearnerSnSet.size,
      status,
      enteredSubjectsCount,
      completeSubjectsCount,
      totalSubjectsCount,
      completionPct,
      missingSubjects,
      partialSubjects,
      subjectsDetail,
      rawClass: cls,
    };
  });

  const overallSubjectPct =
    totalSubjectsExpected > 0
      ? Math.round((totalSubjectsEntered / totalSubjectsExpected) * 100)
      : 0;

  return {
    termKey: normalizedTerm,
    totalClasses: classReports.length,
    readyClasses,
    inProgressClasses,
    notStartedClasses,
    noRosterClasses,
    totalSubjectsExpected,
    totalSubjectsEntered,
    overallSubjectPct,
    classes: classReports,
  };
}
