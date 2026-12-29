import {
  PROMOTION_THRESHOLD,
  PROMOTION_POLICIES,
  DEFAULT_PROMOTION_POLICY,
  CLASS_PROGRESSION,
  isJhsClass,
  isFinalBeceClass,
  resolveNextClass,
  buildRepeatLabel,
} from '../constants/promotionMap.js';
import {
  SCHOOL_LEVELS,
  isKgClass,
  resolveSchoolLevel,
  normalizeKgRatingCode,
  getKgProficiencyMeta,
  deriveKgAreaRatingFromIndicators,
} from '../constants/curriculum.js';
import { findMatchingStudentAcrossTerm } from './rolloverHelpers.js';
export { isJhsClass, isKgClass, resolveNextClass, resolveSchoolLevel };

/**
 * Generates ordinal suffixes for ranks (e.g. 1 -> 1st, 2 -> 2nd, etc.).
 */
export function getOrdinalSuffix(rank) {
  if (!rank) return '';
  const r = parseInt(rank, 10);
  if (isNaN(r)) return rank;
  if (r % 100 >= 11 && r % 100 <= 13) {
    return `${r}th`;
  }
  const suffix = { 1: 'st', 2: 'nd', 3: 'rd' }[r % 10] || 'th';
  return `${r}${suffix}`;
}

/**
 * Calculates letter grade and remark based on overall total out of 100.
 */
export function calculateGrade(total, config = { formula: 'default' }) {
  const t = parseFloat(total) || 0;
  if (t >= 90) return { grade: "1", remark: "Highest" };
  if (t >= 80) return { grade: "2", remark: "Higher" };
  if (t >= 70) return { grade: "3", remark: "High" };
  if (t >= 60) return { grade: "4", remark: "High Average" };
  if (t >= 55) return { grade: "5", remark: "Average" };
  if (t >= 50) return { grade: "6", remark: "Low Average" };
  if (t >= 40) return { grade: "7", remark: "Low" };
  if (t >= 35) return { grade: "8", remark: "Lower" };
  return { grade: "9", remark: "Lowest" };
}

/**
 * Centralized function to calculate a student's subject scores.
 * Computes SBA totals, exams scaling, overall totals, and grades.
 */
export function calculateStudentSubjectScores(gw1, test, gw2, proj, exams, options = {}) {
  const pGw1 = parseFloat(gw1) || 0;
  const pTest = parseFloat(test) || 0;
  const pGw2 = parseFloat(gw2) || 0;
  const pProj = parseFloat(proj) || 0;
  const examAbsent = Boolean(
    options?.examAbsent ||
    options?.isAbsent ||
    (typeof exams === 'string' && /^(a|ab|abs)$/i.test(exams.trim()))
  );
  const pExams = examAbsent ? 0 : (parseFloat(exams) || 0);

  const sbaTotal = pGw1 + pTest + pGw2 + pProj;
  const scaledSba = (sbaTotal / 100) * 50;
  const scaledExam = pExams * 0.5;
  const overallTotal = scaledSba + scaledExam;

  // Keep earned SBA marks & grade normally when SBA > 0; show ABS / Absent only when no SBA & examAbsent
  const { grade, remark } =
    examAbsent && scaledSba <= 0
      ? { grade: 'ABS', remark: 'Absent' }
      : calculateGrade(overallTotal);

  return {
    sbaTotal,
    scaledSba,
    scaledExam,
    overallTotal,
    grade,
    remark,
    examAbsent,
  };
}

/**
 * Computes Kindergarten (KG 1 & KG 2) developmental proficiency results across learning areas.
 * Omits exam totals, BECE 1-9 grades, and competitive class rankings.
 */
export function computeKgClassResults(students, gradesStore = {}, learningAreas = [], areaMap = {}) {
  if (!students || students.length === 0) return [];

  return [...students]
    .sort((a, b) => a.sn - b.sn)
    .map((s) => {
      const subjects = {};
      const masteryCounts = { IND: 0, DEV: 0, EMG: 0, NYS: 0 };
      let assessedCount = 0;
      let rankOrderSum = 0;

      learningAreas.forEach((areaName) => {
        const areaKey = areaMap[areaName] || areaName;
        const rawEntry = gradesStore?.[areaKey]?.[s.sn] || {};
        const indicators =
          rawEntry.indicators && typeof rawEntry.indicators === 'object' ? rawEntry.indicators : {};
        const explicitCode = normalizeKgRatingCode(rawEntry.rating);
        const derivedCode = explicitCode || deriveKgAreaRatingFromIndicators(indicators);
        const isAreaAbsent = Boolean((rawEntry.examAbsent || rawEntry.isAbsent) && !derivedCode);
        const meta = getKgProficiencyMeta(derivedCode);
        const note = String(rawEntry.note || '').trim();

        if (meta.code) {
          masteryCounts[meta.code] += 1;
          assessedCount += 1;
          rankOrderSum += meta.rankOrder;
        }

        const totalIndicatorCount = Object.keys(indicators).length;
        const indMasteredCount = Object.values(indicators).filter(
          (v) => normalizeKgRatingCode(v) === 'IND'
        ).length;

        subjects[areaName] = {
          mode: 'kg',
          rating: meta.code,
          grade: isAreaAbsent ? 'ABS' : (meta.code || '-'),
          examAbsent: isAreaAbsent,
          label: isAreaAbsent ? 'Absent' : meta.label,
          shortLabel: isAreaAbsent ? 'ABS' : meta.shortLabel,
          remark: isAreaAbsent ? (note || 'Absent') : (note || meta.label),
          note,
          indicators,
          indicatorCount: totalIndicatorCount,
          indMasteredCount,
          rankOrder: meta.rankOrder,
          rank: '—',
          scaledSba: null,
          scaledExam: null,
          total: meta.rankOrder > 0 ? Math.round((meta.rankOrder / 4) * 100) : null,
        };
      });

      const avgRank = assessedCount > 0 ? rankOrderSum / assessedCount : 0;
      const readinessScore =
        assessedCount > 0 ? Math.round((avgRank / 4) * 1000) / 10 : null;

      let readinessStatus = 'Pending Observation';
      if (assessedCount > 0) {
        if (masteryCounts.NYS >= Math.ceil(assessedCount / 2) && masteryCounts.IND === 0) {
          readinessStatus = 'Needs Guided Support';
        } else if (avgRank >= 3.25) {
          readinessStatus = 'Consistently Ready';
        } else if (avgRank >= 2.25) {
          readinessStatus = 'Progressing Steadily';
        } else {
          readinessStatus = 'Emerging / Guided Practice';
        }
      }

      return {
        sn: s.sn,
        studentId: s.studentId || '',
        name: s.name,
        gender: s.gender || 'U',
        dateOfBirth: s.dateOfBirth || s.dob || '',
        attendance: s.attendance || 0,
        conduct: s.conduct || '',
        interest: s.interest || '',
        remarks: s.remarks || '',
        promotedTo: s.promotedTo || '',
        socialHabits: s.socialHabits || {},
        isKgResult: true,
        assessmentMode: 'kg',
        subjects,
        masteryCounts,
        assessedCount,
        readinessScore,
        readinessStatus,
        overallTotal: readinessScore ?? 0,
        overallRank: '—',
      };
    });
}

/**
 * Computes individual subject totals, grades, ranks, overall totals,
 * and overall ranks for the entire class, matching the Excel formulas.
 * Delegates to NaCCA Kindergarten developmental assessment when level === 'KG'.
 */
export function computeClassResults(students, gradesStore, subjects, subjectMap, options = {}) {
  if (!students || students.length === 0) return [];

  if (options?.level === SCHOOL_LEVELS.KG || isKgClass(options?.classLevel)) {
    return computeKgClassResults(students, gradesStore, subjects, subjectMap);
  }

  // Initialize scores per student
  const studentScores = students.reduce((acc, s) => {
    acc[s.sn] = {
      sn: s.sn,
      studentId: s.studentId || '',
      name: s.name,
      gender: s.gender || "U",
      dateOfBirth: s.dateOfBirth || s.dob || '',
      attendance: s.attendance || 0,
      conduct: s.conduct || "",
      interest: s.interest || "",
      remarks: s.remarks || "",
      promotedTo: s.promotedTo || "",
      subjects: {},
      overallTotal: 0
    };
    return acc;
  }, {});

  // Calculate scores per subject and compile lists for ranking
  subjects.forEach(subName => {
    const sheetKey = subjectMap[subName];
    const subGrades = gradesStore[sheetKey] || {};

    const subjectTotals = students.map(s => {
      const sg = subGrades[s.sn] || { gw1: 0, test: 0, gw2: 0, proj: 0, exams: 0 };
      
      const gw1 = sg.gw1;
      const test = sg.test;
      const gw2 = sg.gw2;
      const proj = sg.proj;
      const exams = sg.exams;
      const examAbsent = Boolean(sg.examAbsent || sg.isAbsent);

      const scores = calculateStudentSubjectScores(gw1, test, gw2, proj, exams, { examAbsent });

      return {
        sn: s.sn,
        scaledSba: scores.scaledSba,
        scaledExam: scores.scaledExam,
        overallTotal: scores.overallTotal,
        grade: scores.grade,
        remark: scores.remark,
        examAbsent: scores.examAbsent,
      };
    });

    // Sort descending for ranking
    const sortedTotals = [...subjectTotals].sort((a, b) => b.overallTotal - a.overallTotal);

    // Compute ranks (handling ties with 5-decimal rounding)
    const ranks = {};
    sortedTotals.forEach((item, idx) => {
      const rankIdx = idx + 1;
      const roundedTotal = Math.round(item.overallTotal * 100000) / 100000;
      const prevRoundedTotal = idx > 0 ? Math.round(sortedTotals[idx - 1].overallTotal * 100000) / 100000 : 0;
      
      if (idx > 0 && roundedTotal === prevRoundedTotal) {
        ranks[item.sn] = ranks[sortedTotals[idx - 1].sn];
      } else {
        ranks[item.sn] = rankIdx;
      }
    });

    // Save details to studentScores
    subjectTotals.forEach(item => {
      studentScores[item.sn].subjects[subName] = {
        scaledSba: item.scaledSba,
        scaledExam: item.scaledExam,
        total: item.overallTotal,
        grade: item.grade,
        remark: item.remark,
        examAbsent: Boolean(item.examAbsent),
        rank: getOrdinalSuffix(ranks[item.sn])
      };
      studentScores[item.sn].overallTotal += item.overallTotal;
    });
  });

  // Calculate overall class rankings
  const studentList = Object.values(studentScores);
  const sortedOverall = [...studentList].sort((a, b) => b.overallTotal - a.overallTotal);

  const overallRanks = {};
  sortedOverall.forEach((s, idx) => {
    const rankIdx = idx + 1;
    const roundedTotal = Math.round(s.overallTotal * 100000) / 100000;
    const prevRoundedTotal = idx > 0 ? Math.round(sortedOverall[idx - 1].overallTotal * 100000) / 100000 : 0;
    
    if (idx > 0 && roundedTotal === prevRoundedTotal) {
      overallRanks[s.sn] = overallRanks[sortedOverall[idx - 1].sn];
    } else {
      overallRanks[s.sn] = rankIdx;
    }
  });

  const isJhsMode = resolveSchoolLevel(options?.classLevel, options?.level) === SCHOOL_LEVELS.JHS;

  // Apply overall ranks
  studentList.forEach(s => {
    s.overallRank = getOrdinalSuffix(overallRanks[s.sn]);
    // Round for presentation (1 decimal place)
    s.overallTotal = Math.round(s.overallTotal * 10) / 10;
    
    // Round individual subject totals
    Object.keys(s.subjects).forEach(subName => {
      const sub = s.subjects[subName];
      sub.scaledSba = Math.round(sub.scaledSba * 10) / 10;
      sub.scaledExam = Math.round(sub.scaledExam * 10) / 10;
      sub.total = Math.round(sub.total * 10) / 10;
    });

    if (isJhsMode) {
      const agg = computeJhsBeceAggregate(s.subjects, subjects);
      s.aggregate = agg.aggregate;
      s.aggregateFormatted = agg.formatted;
    }
  });

  // Return list sorted by S/N (matching Excel roster ordering)
  return studentList.sort((a, b) => a.sn - b.sn);
}

function isJhsCoreSubjectName(subName = '') {
  const clean = String(subName || '').trim();
  return (
    /\benglish\b|^eng\.?\s*lang/i.test(clean) ||
    /\bmath/i.test(clean) ||
    /\bscience\b/i.test(clean) ||
    /\bsocial\s*studies\b|^social$/i.test(clean)
  );
}

/**
 * Computes WAEC/GES BECE Aggregate (4 Core + Best 2 Electives) for a JHS learner.
 * Core: English Language, Mathematics, Science, Social Studies (compulsory).
 * Best 2: lowest 2 numeric grades (1..9) among remaining elective subjects.
 * Returns `—` (`aggregate: null`) when marks are unentered or incomplete so blank
 * / partially uploaded gradebooks never display a misleading aggregate.
 */
export function computeJhsBeceAggregate(subjectsObj = {}, classSubjectNames = []) {
  const safeSubjects = subjectsObj && typeof subjectsObj === 'object' ? subjectsObj : {};
  const orderedNames =
    Array.isArray(classSubjectNames) && classSubjectNames.length > 0
      ? [...new Set(classSubjectNames.map((n) => String(n || '').trim()).filter(Boolean))]
      : Object.keys(safeSubjects);

  const entries = orderedNames.map((subName) => {
    const raw = safeSubjects[subName] || {};
    const total = Number(raw.total) || 0;
    const scaledSba = Number(raw.scaledSba) || 0;
    const scaledExam = Number(raw.scaledExam) || 0;
    const isExamAbsent = Boolean(raw.examAbsent || raw.isAbsent || String(raw.grade || '').toUpperCase() === 'ABS');
    const isRecorded = total > 0 || scaledSba > 0 || scaledExam > 0 || isExamAbsent;
    const parsedGrade = Number.parseInt(String(raw.grade ?? '').trim(), 10);
    const numericGrade =
      Number.isInteger(parsedGrade) && parsedGrade >= 1 && parsedGrade <= 9
        ? parsedGrade
        : Number.parseInt(calculateGrade(total).grade, 10) || 9;

    return {
      name: subName,
      total,
      isRecorded,
      numericGrade,
      isCore: isJhsCoreSubjectName(subName),
    };
  });

  const coreEntries = entries.filter((e) => e.isCore);
  const electiveEntries = entries.filter((e) => !e.isCore);

  const recordedCount = entries.filter((e) => e.isRecorded).length;
  const recordedCoreCount = coreEntries.filter((e) => e.isRecorded).length;
  const recordedElectiveCount = electiveEntries.filter((e) => e.isRecorded).length;

  const emptyResult = {
    aggregate: null,
    formatted: '—',
    isComplete: false,
    coreGrades: [],
    bestTwoElectives: [],
  };

  if (
    recordedCount === 0 ||
    (recordedCount < 6 &&
      (recordedCoreCount < Math.min(4, coreEntries.length) || recordedElectiveCount < 2))
  ) {
    return emptyResult;
  }

  if (coreEntries.length < 4 || electiveEntries.length < 2) {
    return emptyResult;
  }

  const chosenCore = coreEntries.slice(0, 4);
  const candidateElectives =
    recordedElectiveCount >= 2 ? electiveEntries.filter((e) => e.isRecorded) : electiveEntries;

  const sortedElectives = [...candidateElectives].sort((a, b) => {
    if (a.isRecorded !== b.isRecorded) return a.isRecorded ? -1 : 1;
    if (a.numericGrade !== b.numericGrade) return a.numericGrade - b.numericGrade;
    return b.total - a.total;
  });

  const bestTwoElectives = sortedElectives.slice(0, 2);
  if (bestTwoElectives.length < 2) {
    return emptyResult;
  }

  const coreSum = chosenCore.reduce((sum, item) => sum + item.numericGrade, 0);
  const bestTwoSum = bestTwoElectives.reduce((sum, item) => sum + item.numericGrade, 0);
  const aggregate = coreSum + bestTwoSum;

  return {
    aggregate,
    formatted: String(aggregate).padStart(2, '0'),
    isComplete: true,
    coreGrades: chosenCore.map((c) => ({ name: c.name, grade: c.numericGrade })),
    bestTwoElectives: bestTwoElectives.map((e) => ({ name: e.name, grade: e.numericGrade })),
  };
}

/**
 * Computes cumulative promotion recommendation across academic terms
 * with dynamic re-weighting for mid-year admissions.
 * Standard weights: Term 1 = 25% (0.25), Term 2 = 25% (0.25), Term 3 = 50% (0.50).
 * Mid-year dynamic re-weighting:
 *  - Admitted in Term 2 (T2 + T3): 1/3 (33.3%) Term 2, 2/3 (66.7%) Term 3
 *  - Admitted in Term 3 (T3 only): 100% Term 3
 * Matches learners across terms by permanent `studentId` first, then normalized name
 * (never blindly by mutable S/N) so mid-year alphabetical re-sorting never scrambles scores.
 * For Kindergarten (KG 1 & KG 2), computes developmental readiness transition.
 */
export function computeCumulativePromotion(termData, currentStudents, subjects, subjectMap, classLevel, options = {}) {
  if (!currentStudents || currentStudents.length === 0) return [];

  const resolvedLevel = resolveSchoolLevel(classLevel, options?.level);
  const policy = options?.policy || DEFAULT_PROMOTION_POLICY;
  const threshold = Number.isFinite(Number(options?.threshold))
    ? Number(options.threshold)
    : PROMOTION_THRESHOLD;
  const terms = ['Term 1', 'Term 2', 'Term 3'];
  const nextClass = resolveNextClass(classLevel);
  const isBeceFinal = isFinalBeceClass(classLevel) || /completed|bece/i.test(nextClass);
  const safeSubjects = Array.isArray(subjects) ? subjects : [];

  if (resolvedLevel === SCHOOL_LEVELS.KG) {
    const kgTermResults = {};
    terms.forEach((t) => {
      if (termData && termData[t] && Array.isArray(termData[t].students) && termData[t].students.length > 0 && termData[t].grades) {
        kgTermResults[t] = computeKgClassResults(
          termData[t].students,
          termData[t].grades,
          safeSubjects,
          subjectMap
        );
      } else {
        kgTermResults[t] = [];
      }
    });

    return currentStudents.map((student) => {
      const assessedEntries = [];
      const termScores = {};
      terms.forEach((t) => {
        const found = findMatchingStudentAcrossTerm(student, kgTermResults[t]);
        if (found && found.readinessScore !== null && found.assessedCount > 0) {
          const rounded = Math.round(found.readinessScore * 10) / 10;
          termScores[t] = rounded;
          assessedEntries.push({ term: t, score: found.readinessScore, status: found.readinessStatus });
        }
      });

      const readinessPct =
        assessedEntries.length > 0
          ? Math.round((assessedEntries.reduce((a, b) => a + b.score, 0) / assessedEntries.length) * 10) / 10
          : null;
      const meetsReadiness = readinessPct === null || readinessPct >= 35;
      // Under GES Wholesale policy, KG learners always transition unless teacher/Head explicitly selects Repeat
      const passed = policy === PROMOTION_POLICIES.THRESHOLD ? meetsReadiness : true;
      let readinessStatus = 'Pending Observation';
      if (readinessPct !== null) {
        if (readinessPct >= 81.25) readinessStatus = 'Consistently Ready';
        else if (readinessPct >= 56.25) readinessStatus = 'Progressing Steadily';
        else if (readinessPct >= 35) readinessStatus = 'Emerging / Guided Practice';
        else readinessStatus = 'Needs Guided Support';
      }

      return {
        sn: student.sn,
        studentId: student.studentId || '',
        name: student.name,
        isKg: true,
        annualScore: readinessPct,
        termScores,
        termsCounted: assessedEntries.map((e) => e.term),
        admissionTerm: assessedEntries[0]?.term || null,
        readinessStatus,
        meetsPassMark: meetsReadiness,
        autoPromotedTo: passed
          ? nextClass
          : buildRepeatLabel(classLevel, true),
        passed,
        policy,
      };
    });
  }

  const termResults = {};
  const termOfferedSubjects = {};

  terms.forEach((t) => {
    const tStudents = termData?.[t]?.students;
    const tGrades = termData?.[t]?.grades;
    if (Array.isArray(tStudents) && tStudents.length > 0 && tGrades && typeof tGrades === 'object') {
      // Detect which active subjects were actually graded/offered in term `t`
      // so adding a new subject in Term 2/3 never penalizes historical Term 1 averages.
      const offered = safeSubjects.filter((subName) => {
        const sheetKey = subjectMap?.[subName] || subName;
        const sheet = tGrades[sheetKey];
        if (!sheet || typeof sheet !== 'object') return false;
        return Object.values(sheet).some(
          (g) =>
            g &&
            (Number(g.gw1) > 0 ||
              Number(g.test) > 0 ||
              Number(g.gw2) > 0 ||
              Number(g.proj) > 0 ||
              Number(g.exams) > 0)
        );
      });
      const subjectsForTerm = offered.length > 0 ? offered : safeSubjects;
      termOfferedSubjects[t] = subjectsForTerm;
      termResults[t] = computeClassResults(tStudents, tGrades, subjectsForTerm, subjectMap, {
        level: resolvedLevel,
        classLevel,
      });
    } else {
      termOfferedSubjects[t] = [];
      termResults[t] = [];
    }
  });

  return currentStudents.map((student) => {
    const studentTerms = {};

    terms.forEach((t) => {
      const found = findMatchingStudentAcrossTerm(student, termResults[t]);
      if (!found) return;

      const subjectsForTerm = termOfferedSubjects[t] || [];
      if (subjectsForTerm.length === 0) return;

      const termGrades = termData?.[t]?.grades || {};
      const hasScores = subjectsForTerm.some((subName) => {
        const sheetKey = subjectMap?.[subName] || subName;
        const g = termGrades[sheetKey]?.[found.sn];
        return (
          g &&
          (Number(g.gw1) > 0 ||
            Number(g.test) > 0 ||
            Number(g.gw2) > 0 ||
            Number(g.proj) > 0 ||
            Number(g.exams) > 0)
        );
      });

      if (hasScores) {
        const termPercentage = Math.round((found.overallTotal / subjectsForTerm.length) * 10) / 10;
        studentTerms[t] = termPercentage;
      }
    });

    const availableTerms = Object.keys(studentTerms);
    let annualScore = null;
    let weightLabel = '';

    // Exact proportional re-weighting of standard 25% / 25% / 50% weights
    if (availableTerms.includes('Term 1') && availableTerms.includes('Term 2') && availableTerms.includes('Term 3')) {
      annualScore = 0.25 * studentTerms['Term 1'] + 0.25 * studentTerms['Term 2'] + 0.50 * studentTerms['Term 3'];
      weightLabel = 'T1+T2+T3';
    } else if (availableTerms.includes('Term 2') && availableTerms.includes('Term 3')) {
      // Mid-year admission in Term 2: 25/(25+50) = 1/3 (33.3%), 50/(25+50) = 2/3 (66.7%)
      annualScore = (1 / 3) * studentTerms['Term 2'] + (2 / 3) * studentTerms['Term 3'];
      weightLabel = 'T2+T3';
    } else if (availableTerms.includes('Term 1') && availableTerms.includes('Term 3')) {
      annualScore = (1 / 3) * studentTerms['Term 1'] + (2 / 3) * studentTerms['Term 3'];
      weightLabel = 'T1+T3';
    } else if (availableTerms.includes('Term 1') && availableTerms.includes('Term 2')) {
      annualScore = 0.50 * studentTerms['Term 1'] + 0.50 * studentTerms['Term 2'];
      weightLabel = 'T1+T2';
    } else if (availableTerms.length === 1) {
      // Single term (e.g. admitted in Term 3 only): 100% weight
      annualScore = studentTerms[availableTerms[0]];
      weightLabel = availableTerms[0].replace('Term ', 'T') + ' only';
    }

    if (annualScore !== null) {
      annualScore = Math.round(annualScore * 10) / 10;
    }

    const meetsPassMark = annualScore === null ? null : annualScore >= threshold;

    // Basic 9 (BECE final class) ALWAYS defaults to 'Completed / BECE' regardless of SBA average
    // (teachers/Head can still manually select 'Repeat BS. 9' on a specific learner if ever needed).
    // Under GES Wholesale policy (default), all other learners also promote by default unless
    // explicitly marked 'Repeat' by the teacher or Headteacher.
    if (isBeceFinal) {
      return {
        sn: student.sn,
        studentId: student.studentId || '',
        name: student.name,
        annualScore,
        termScores: studentTerms,
        termsCounted: availableTerms,
        admissionTerm: availableTerms[0] || null,
        weightLabel,
        meetsPassMark,
        isBeceFinal: true,
        autoPromotedTo: 'Completed / BECE',
        passed: true,
        policy,
      };
    }

    if (policy === PROMOTION_POLICIES.GES_WHOLESALE) {
      return {
        sn: student.sn,
        studentId: student.studentId || '',
        name: student.name,
        annualScore,
        termScores: studentTerms,
        termsCounted: availableTerms,
        admissionTerm: availableTerms[0] || null,
        weightLabel,
        meetsPassMark,
        isBeceFinal: false,
        autoPromotedTo: nextClass,
        passed: true,
        policy,
      };
    }

    // Strict pass-mark cutoff mode
    if (annualScore === null) {
      return {
        sn: student.sn,
        studentId: student.studentId || '',
        name: student.name,
        annualScore: null,
        termScores: studentTerms,
        termsCounted: [],
        admissionTerm: null,
        weightLabel: '',
        meetsPassMark: null,
        autoPromotedTo: '',
        passed: null,
        policy,
      };
    }

    const passed = annualScore >= threshold;
    const autoPromotedTo = passed
      ? nextClass
      : buildRepeatLabel(classLevel, false);

    return {
      sn: student.sn,
      studentId: student.studentId || '',
      name: student.name,
      annualScore,
      termScores: studentTerms,
      termsCounted: availableTerms,
      admissionTerm: availableTerms[0] || null,
      weightLabel,
      meetsPassMark,
      autoPromotedTo,
      passed,
      policy,
    };
  });
}

export {
  generateParentAdvisory,
  generateKgParentAdvisory,
  resolveEffectiveParentAdvisory,
  looksLikeSystemGeneratedAdvisory,
  formatLearnerAdvisoryName,
} from './advisoryEngine.js';
