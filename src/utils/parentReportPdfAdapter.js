import {
  DEFAULT_TIMES_OPEN,
  REPORT_PRINT_MODES,
  deriveParentReportInsights,
} from './parentReportHelpers.js';
import { BECE_ENTRY_MODES } from './beceMockEngine.js';

function sanitizeFileSegment(raw = '', fallback = 'Report') {
  const clean = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return clean || fallback;
}

/**
 * Generates and downloads an official A4 PDF report card directly from a public
 * parent SMS report snapshot (`sba`, `kg`, or `bece_mock`).
 * Works reliably on Android/iOS mobile browsers where `window.print()` is often blocked.
 *
 * @param {object} report - Snapshot loaded from `schools/pr_<token>`
 * @param {object} [options]
 * @param {boolean} [options.download=true]
 * @returns {Promise<{ pdf: object, filename: string, pageCount: number }>}
 */
export async function generateParentSnapshotPdf(report, { download = true } = {}) {
  if (!report || typeof report !== 'object') {
    throw new Error('Report data is unavailable.');
  }

  const insights = deriveParentReportInsights(report);
  const sn = Number(report.studentSn) || 1;
  const studentTag = sanitizeFileSegment(report.studentName, 'Learner');
  const classTag = sanitizeFileSegment(report.className, 'Class');
  const termTag = sanitizeFileSegment(report.term || report.mockTitle, 'Term');

  // 1. Basic 9 BECE Mock Report Card PDF
  if (insights.isBeceMockReport) {
    const { generateMockReportCardsPdf } = await import('./beceMockPdfGenerator.js');

    const subjectsMeta = insights.enrichedSubjects.map((sub, idx) => ({
      key: String(sub.short || sub.name || `SUB_${idx + 1}`),
      name: String(sub.name || `Subject ${idx + 1}`),
      short: String(sub.short || sub.name || `S${idx + 1}`).slice(0, 8),
      group: sub.isCore ? 'CORE' : 'ELECTIVE',
    }));

    const subjResultMap = {};
    let enteredCount = 0;
    let writtenSum = 0;
    insights.enrichedSubjects.forEach((sub, idx) => {
      const key = subjectsMeta[idx].key;
      const isEntered = sub.isAbsent ? false : sub.totalNum !== null;
      if (isEntered) {
        enteredCount += 1;
        writtenSum += sub.totalNum;
      }
      subjResultMap[key] = {
        score: sub.totalNum,
        paper1: sub.paper1 ?? null,
        paper2: sub.paper2 ?? null,
        grade: sub.numericGrade ?? sub.grade ?? '-',
        rank: sub.rank && sub.rank !== '-' ? String(sub.rank) : '—',
        remark: sub.gradeRemark || '-',
        displayGroup: sub.group || (sub.isCore ? 'CORE' : 'ELECTIVE'),
        isBestSix: Boolean(sub.isBestSix),
        isEntered,
        isAbsent: Boolean(sub.isAbsent),
      };
    });

    const maxPossibleTotal = insights.maxPossibleTotal || subjectsMeta.length * 100;
    const totalScore =
      report.overallTotal !== null && report.overallTotal !== undefined
        ? Number(report.overallTotal)
        : Math.round(writtenSum * 10) / 10;
    const meanAverage =
      report.average !== null && report.average !== undefined
        ? Number(report.average)
        : maxPossibleTotal > 0
          ? Math.round((totalScore / maxPossibleTotal) * 1000) / 10
          : 0;
    const writtenAverage =
      enteredCount > 0 ? Math.round((writtenSum / enteredCount) * 10) / 10 : meanAverage;
    const agg = insights.effectiveAggregate;

    const candEntry = {
      sn,
      name: String(report.studentName || 'Candidate').trim(),
      indexNumber: String(report.indexNumber || '').trim(),
      gender: String(report.gender || '').trim(),
      position: String(report.overallRank || '—').trim() || '—',
      isSat: enteredCount > 0 || totalScore > 0,
      aggregate: agg,
      aggregateFormatted: insights.effectiveAggregateFormatted || '—',
      coreSum: insights.coreSum,
      bestTwoSum: insights.bestTwoSum,
      totalScore,
      maxPossibleTotal,
      meanAverage,
      writtenAverage,
      isGesPass: agg !== null && agg <= 30,
      gesStanding: String(report.gesStanding || insights.standing?.label || 'Pending').trim(),
      tierStanding: String(report.tierStanding || insights.standing?.label || 'Pending').trim(),
      attendance: report.attendance ?? '',
      conduct: String(report.conduct || '').trim(),
      interest: String(report.interest || '').trim(),
      remarks: String(report.remarks || '').trim(),
      advisoryText: String(report.parentAdvisoryNote || '').trim(),
      subjects: subjResultMap,
    };

    const syntheticAnalysis = {
      subjects: subjectsMeta,
      writtenSubjectCount: enteredCount || subjectsMeta.length,
      overview: {
        registered: Number(report.classSize) || 1,
      },
      rankedCandidates: [candEntry],
    };

    const isSplit =
      report.entryMode === BECE_ENTRY_MODES.SPLIT_40_60 || insights.hasSplitMockPapers;

    return generateMockReportCardsPdf({
      candidates: [candEntry],
      mock: {
        title: String(report.mockTitle || report.term || 'MOCK 1').trim(),
        examDate: String(report.examDate || report.termDate || '').trim(),
        nextMockDate: String(report.reopeningDate || '').trim(),
        timesOpen: insights.timesOpen || DEFAULT_TIMES_OPEN,
        entryMode: isSplit ? BECE_ENTRY_MODES.SPLIT_40_60 : BECE_ENTRY_MODES.SINGLE_100,
        gradingPreset: 'websba_default',
      },
      metadata: {
        schoolName: report.schoolName,
        district: report.district || '',
        schoolCrestUrl: report.schoolCrestUrl || '',
        classLevel: report.className || 'Basic 9',
        academicYear: report.academicYear || '',
        teacherName: report.teacherName || '',
        coordinatorName: report.teacherName || '',
        headTeacherName: report.headTeacherName || '',
      },
      institution: {
        schoolName: report.schoolName,
        district: report.district || '',
        schoolCrestUrl: report.schoolCrestUrl || '',
        headTeacherName: report.headTeacherName || '',
      },
      subjects: subjectsMeta,
      analysis: syntheticAnalysis,
      singleCandidateSn: sn,
      download,
      filename: `${studentTag}_${classTag}_${termTag}_MockReport.pdf`,
    });
  }

  // 2. Regular Terminal Report Card PDF (Primary, JHS, or Kindergarten)
  const { generateReportCardsPdf } = await import('./reportCardPdfGenerator.js');

  const socialHabitsMap = {};
  if (Array.isArray(report.socialHabits)) {
    report.socialHabits.forEach((h) => {
      if (h?.id && h?.rating) {
        socialHabitsMap[h.id] = h.rating;
      }
    });
  }

  const subjectsMap = {};
  const teacherSubjects = insights.enrichedSubjects.map((sub) => {
    const key = String(sub.name || '').trim();
    if (insights.isKgReport) {
      subjectsMap[key] = {
        mode: 'kg',
        rating: sub.rating || (sub.grade && sub.grade !== '-' ? sub.grade : ''),
        grade: sub.rating || sub.grade || '-',
        label: sub.label || '',
        note: sub.note || '',
        indicatorCount: Number(sub.indicatorCount || 0) || 0,
        indMasteredCount: Number(sub.indMasteredCount || 0) || 0,
      };
    } else {
      subjectsMap[key] = {
        mode: 'sba',
        scaledSba: Number(sub.scaledSba ?? 0) || 0,
        scaledExam: Number(sub.scaledExam ?? 0) || 0,
        examAbsent: Boolean(sub.examAbsent || sub.isAbsent),
        total: Number(sub.total ?? 0) || 0,
        grade: String(sub.grade || '-'),
        rank: String(sub.rank || '-'),
        remark: sub.gradeRemark || '',
      };
    }
    return { name: key, key };
  });

  const syntheticStudent = {
    sn,
    name: String(report.studentName || 'Learner').trim(),
    gender: String(report.gender || '').trim(),
    attendance: report.attendance ?? '',
    conduct: String(report.conduct || '').trim(),
    interest: String(report.interest || '').trim(),
    remarks: String(report.remarks || '').trim(),
    promotedTo: String(report.promotedTo || '').trim(),
    socialHabits: socialHabitsMap,
    parentAdvisoryNote: String(report.parentAdvisoryNote || '').trim(),
    parentAdvisoryCustomized: Boolean(String(report.parentAdvisoryNote || '').trim()),
  };

  const syntheticResult = {
    sn,
    isKgResult: insights.isKgReport,
    readinessStatus: report.readinessStatus || 'In Progress',
    overallTotal: Number(report.overallTotal ?? 0) || 0,
    overallRank: String(report.overallRank || '—').trim() || '—',
    subjects: subjectsMap,
  };

  const viewingTerm = String(report.term || 'Term 1').trim() || 'Term 1';
  const metadata = {
    schoolName: report.schoolName || 'School',
    district: report.district || '',
    schoolCrestUrl: report.schoolCrestUrl || '',
    classLevel: report.className || '',
    academicYear: report.academicYear || '',
    term: viewingTerm,
    date: report.termDate || '',
    nextTermBegins: report.reopeningDate || '',
    timesOpen: insights.timesOpen || DEFAULT_TIMES_OPEN,
    teacherName: report.teacherName || '',
    headTeacherName: report.headTeacherName || '',
  };

  const institution = {
    schoolName: report.schoolName || 'School',
    district: report.district || '',
    schoolCrestUrl: report.schoolCrestUrl || '',
    headTeacherName: report.headTeacherName || '',
  };

  return generateReportCardsPdf({
    students: [syntheticStudent],
    metadata,
    calculatedScores: [syntheticResult],
    teacherSubjects,
    viewingTerm,
    institution,
    pageMode: REPORT_PRINT_MODES.BOTH,
    rollCountOverride: Number(report.classSize) > 0 ? Number(report.classSize) : 1,
    download,
    filename: `${studentTag}_${classTag}_${termTag}_ReportCard.pdf`,
  });
}
