import {
  SCHOOL_LEVELS,
  KG_SOCIAL_HABITS,
  KG_PROFICIENCY_SCALE,
  filterActiveSubjectsForLevel,
  getDefaultSubjectsListForLevel,
  resolveSchoolLevel,
} from '../constants/curriculum.js';
import {
  calculateGrade,
  computeJhsBeceAggregate,
  computeCumulativePromotion,
} from './calculations.js';
import {
  resolveHeadTeacherName,
  formatReportAttendanceValue,
  resolveEffectiveTimesOpen,
  isPlaceholderTeacherName,
} from './parentReportHelpers.js';
import { formatPromotionRowDisplay, normalizeTermKey } from './rolloverHelpers.js';
import { calculateAgeFromDob } from './rosterHelpers.js';
import { isJhsCoreSubject, getShortSubjectLabel } from './classBroadsheetPdfGenerator.js';
import { GHANA_COA_DATA_URI } from './logoAsset.js';

const archiveImageCache = new Map();

function sanitizeFileSegment(raw = '', fallback = 'TermlyRecord') {
  const clean = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 42);
  return clean || fallback;
}

function escapeHtml(value = '') {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizeGenderShort(g) {
  const u = String(g || '').trim().toUpperCase();
  if (u === 'M' || u === 'MALE' || u === 'BOY') return 'M';
  if (u === 'F' || u === 'FEMALE' || u === 'GIRL') return 'F';
  return '—';
}

function formatScore1(val, dashIfZero = false) {
  if (val === null || val === undefined || val === '' || Number.isNaN(Number(val))) return '—';
  const num = Number(val);
  if (dashIfZero && num === 0) return '—';
  const rounded = Math.round(num * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

function formatArchiveDate(dateStr) {
  if (!dateStr) return '—';
  try {
    const clean = String(dateStr).trim();
    if (!clean) return '—';
    const isIsoDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(clean);
    const d = new Date(clean);
    if (Number.isNaN(d.getTime())) return clean;
    return d.toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      ...(isIsoDateOnly ? { timeZone: 'UTC' } : {}),
    });
  } catch {
    return String(dateStr || '—');
  }
}

function truncateText(str, maxLen = 40) {
  const clean = String(str || '').trim().replace(/\s+/g, ' ');
  if (!clean) return '';
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(0, maxLen - 1)).trim()}...`;
}

function summarizeSocialHabits(rawHabits) {
  if (!rawHabits || typeof rawHabits !== 'object') return '—';
  const counts = { IND: 0, DEV: 0, EMG: 0, NYS: 0 };
  KG_SOCIAL_HABITS.forEach((h) => {
    const code = String(rawHabits[h.id] || '').trim().toUpperCase();
    if (code in counts) counts[code] += 1;
  });
  const parts = Object.entries(counts)
    .filter(([, n]) => n > 0)
    .map(([k, n]) => `${n} ${k}`);
  return parts.length > 0 ? parts.join(', ') : '—';
}

function resolveAdaptiveSection2Layout(rowCount) {
  if (rowCount <= 20) return { rowH: 6.4, fontPt: 8.3, minPt: 6.6 };
  if (rowCount <= 28) return { rowH: 5.5, fontPt: 7.7, minPt: 6.2 };
  if (rowCount <= 36) return { rowH: 4.8, fontPt: 7.2, minPt: 5.9 };
  return { rowH: 5.2, fontPt: 7.4, minPt: 6.0 };
}

/**
 * Computes exact page layout plan for the 2–4+ sheet A4 Landscape Termly Record Pack.
 * Keeps typical classes (20–35 learners) strictly within 3 to 4 crisp A4 Landscape sheets.
 */
function computeSectionPagePlan({ rowCount, isKgMode }) {
  const maxContentY = 199.0; // leave 11mm for running footer + bottom margin
  const sec1FirstBodyY = 7.0 + 25.0 + 10.5; // 42.5mm (extra room for bold Academic Year banner)
  const sec1ContBodyY = 7.0 + 8.5 + 10.5; // 26.0mm
  const sec1RowH = isKgMode ? (rowCount <= 20 ? 7.0 : 9.4) : 8.0;
  const sec1MeanH = isKgMode ? 7.6 : 8.4;
  const sec1FootNoteH = 5.5;

  // Simulate Section 1 pages
  let y = sec1FirstBodyY;
  let sec1Pages = 1;
  for (let i = 0; i < rowCount; i++) {
    if (y + sec1RowH > maxContentY) {
      sec1Pages += 1;
      y = sec1ContBodyY;
    }
    y += sec1RowH;
  }
  if (y + sec1MeanH + sec1FootNoteH > maxContentY) {
    sec1Pages += 1;
  }

  // Simulate Section 2 pages (Conduct, Attendance, Interest, Remarks, Promotion)
  const s2 = resolveAdaptiveSection2Layout(rowCount);
  const sec2FirstBodyY = 7.0 + 13.5 + 8.5; // 29.0mm
  const sec2ContBodyY = 7.0 + 8.5 + 8.5; // 24.0mm
  let y2 = sec2FirstBodyY;
  let sec2Pages = 1;
  for (let i = 0; i < rowCount; i++) {
    if (y2 + s2.rowH > maxContentY) {
      sec2Pages += 1;
      y2 = sec2ContBodyY;
    }
    y2 += s2.rowH;
  }

  // Give Section 3 its own spacious, crisp executive sheet (guarantees zero bottom overflow).
  // Total = 3 sheets for <=20 learners (including KG 20!), 4 sheets for 21-35 learners!
  const combineSec2AndSec3 = false;
  const sec3Pages = 1;

  return {
    sec1Pages,
    sec2Pages,
    sec3Pages,
    combineSec2AndSec3,
    totalPages: Math.max(1, sec1Pages + sec2Pages + sec3Pages),
    sec1RowH,
    sec1MeanH,
    sec2RowH: s2.rowH,
    sec2FontPt: s2.fontPt,
    sec2MinPt: s2.minPt,
  };
}

/**
 * Prepares the unified Comprehensive Termly Class Performance Archive model used by:
 * 1. ConsolidatedView.jsx (preview stats & sheet count confirmation modal)
 * 2. generateTermlyArchivePdf() (downloaded 2–4 sheet A4 Landscape PDF)
 * 3. printTermlyArchive() (isolated A4 Landscape direct browser print)
 */
export function prepareTermlyArchiveModel({
  computedResults = [],
  teacherSubjects = [],
  metadata = {},
  institution = null,
  viewingTerm = '',
  termData = null,
} = {}) {
  const schoolLevel = resolveSchoolLevel(metadata?.classLevel, metadata?.level);
  const isKgMode =
    schoolLevel === SCHOOL_LEVELS.KG ||
    (Array.isArray(computedResults) && computedResults.some((s) => s?.isKgResult));
  const isJhsMode = !isKgMode && schoolLevel === SCHOOL_LEVELS.JHS;

  const rawSubs =
    Array.isArray(teacherSubjects) && teacherSubjects.length > 0
      ? filterActiveSubjectsForLevel(teacherSubjects, schoolLevel, metadata?.classLevel)
      : getDefaultSubjectsListForLevel(schoolLevel, metadata?.classLevel);

  const enrichedSubs = rawSubs.map((sub) => {
    const core = isJhsMode ? isJhsCoreSubject(sub) : false;
    return {
      key: sub.name,
      code: sub.key || sub.name,
      name: sub.name,
      short: getShortSubjectLabel(sub),
      group: isJhsMode ? (core ? 'CORE' : 'ELECTIVE') : isKgMode ? 'AREA' : 'SUBJECT',
      subLabel: isJhsMode ? (core ? 'Core' : 'Elec') : isKgMode ? 'Area' : 'Subj',
    };
  });

  const orderedSubjects = isJhsMode
    ? [
        ...enrichedSubs.filter((s) => s.group === 'CORE'),
        ...enrichedSubs.filter((s) => s.group !== 'CORE'),
      ]
    : enrichedSubs;

  const subjectLookupNames = orderedSubjects.map((s) => s.key);
  const subjectCount = Math.max(orderedSubjects.length, 1);
  const timesOpen = resolveEffectiveTimesOpen(metadata, institution);
  const canonicalTerm = normalizeTermKey(viewingTerm || metadata?.term || 'Term 1');

  // Auto-resolve Term 3 promotion status if termData was provided
  const autoPromoBySn = {};
  if (canonicalTerm === 'Term 3' && termData && typeof termData === 'object') {
    try {
      const subjectMap = {};
      orderedSubjects.forEach((s) => {
        subjectMap[s.name] = s.code;
      });
      const currentStudents = (Array.isArray(computedResults) ? computedResults : []).map((r) => ({
        sn: r.sn,
        studentId: r.studentId || '',
        name: r.name,
        gender: r.gender,
        promotedTo: r.promotedTo || '',
      }));
      const promoList = computeCumulativePromotion(
        termData,
        currentStudents,
        subjectLookupNames,
        subjectMap,
        metadata?.classLevel,
        { level: schoolLevel, policy: institution?.promotionPolicy }
      );
      promoList.forEach((p) => {
        if (p?.sn !== undefined && p.autoPromotedTo) {
          autoPromoBySn[p.sn] = p.autoPromotedTo;
        }
      });
    } catch {
      // Non-fatal: fall back to manual promotedTo only
    }
  }

  const rows = (Array.isArray(computedResults) ? computedResults : []).map((stu) => {
    const subjectsObj = stu?.subjects && typeof stu.subjects === 'object' ? stu.subjects : {};
    const sex = normalizeGenderShort(stu?.gender);
    const rawAtt = formatReportAttendanceValue(stu?.attendance);
    const attNum = Number(rawAtt);
    const hasAtt = Boolean(rawAtt) && Number.isFinite(attNum) && attNum > 0;
    const attendancePct =
      hasAtt && timesOpen > 0 ? Math.min(100, Math.round((attNum / timesOpen) * 1000) / 10) : null;
    const attendanceDisplay = hasAtt ? `${rawAtt}/${timesOpen}` : '—';
    const attendanceDetail = hasAtt
      ? `${rawAtt}/${timesOpen} (${Math.round(attendancePct)}%)`
      : `___ / ${timesOpen}`;

    const rawPromo =
      canonicalTerm === 'Term 3'
        ? String(stu?.promotedTo || '').trim() || String(autoPromoBySn[stu?.sn] || '').trim()
        : '';
    const promoFormatted = rawPromo ? formatPromotionRowDisplay(rawPromo, isKgMode) : { label: '', value: '' };
    const promotedToDisplay = promoFormatted.value
      ? `${promoFormatted.label} ${promoFormatted.value}`.replace(/\s+/g, ' ').trim()
      : '';

    const ageYears = stu?.dateOfBirth ? calculateAgeFromDob(stu.dateOfBirth) : null;

    if (isKgMode) {
      const cells = {};
      orderedSubjects.forEach((sub) => {
        const res = subjectsObj[sub.key] || {};
        const rating = String(res.rating || '').trim().toUpperCase();
        const indCount = Number(res.indicatorCount || 0) || 0;
        const indMastered = Number(res.indMasteredCount || 0) || 0;
        const milestonesText = indCount > 0 ? `${indMastered}/${indCount}` : '—';
        cells[sub.key] = {
          rating: rating || '—',
          label: res.label || '',
          milestonesText,
          noteExcerpt: truncateText(res.note || '', 42),
          isRecorded: Boolean(rating),
          isBestSix: false,
          numericGrade: null,
        };
      });
      const isOnTrack =
        (stu.masteryCounts?.IND || 0) + (stu.masteryCounts?.DEV || 0) > 0 &&
        (stu.masteryCounts?.NYS || 0) === 0;
      const readinessVal =
        stu.readinessScore !== null && stu.readinessScore !== undefined
          ? Number(stu.readinessScore)
          : null;
      return {
        sn: stu.sn,
        name: String(stu.name || '').trim().toUpperCase(),
        gender: sex,
        ageYears,
        cells,
        overallTotal: null,
        averagePct: readinessVal,
        aggregate: null,
        meanGrade: null,
        summaryVal: readinessVal !== null ? `${readinessVal.toFixed(1)}%` : '—',
        standing: stu.readinessStatus || 'In Progress',
        isPass: isOnTrack,
        isSat: (stu.assessedCount || 0) > 0,
        position: ageYears !== null ? `${ageYears}y` : '—',
        rankNum: Number(stu.sn) || 999,
        attendanceDisplay,
        attendanceDetail,
        attendancePct,
        hasAtt,
        conduct: String(stu.conduct || '').trim(),
        interest: String(stu.interest || '').trim(),
        remarks: String(stu.remarks || '').trim(),
        promotedToDisplay,
        socialHabitsSummary: summarizeSocialHabits(stu.socialHabits),
      };
    }

    // Primary & JHS
    const cells = {};
    let recordedCount = 0;
    let gradeSum = 0;
    let totalScoreSum = 0;

    orderedSubjects.forEach((sub) => {
      const res = subjectsObj[sub.key] || {};
      const scaledSba = Math.round((Number(res.scaledSba) || 0) * 10) / 10;
      const scaledExam = Math.round((Number(res.scaledExam) || 0) * 10) / 10;
      const total = Math.round((Number(res.total) || 0) * 10) / 10;
      const examAbsent = Boolean(res.examAbsent);
      const isRecorded = total > 0 || scaledSba > 0 || scaledExam > 0 || examAbsent;
      const parsedGrade = Number.parseInt(String(res.grade ?? '').trim(), 10);
      const numericGrade = isRecorded
        ? Number.isInteger(parsedGrade) && parsedGrade >= 1 && parsedGrade <= 9
          ? parsedGrade
          : Number.parseInt(calculateGrade(total).grade, 10) || 9
        : null;

      if (isRecorded && numericGrade !== null) {
        recordedCount += 1;
        gradeSum += numericGrade;
        totalScoreSum += total;
      }

      const displayGrade =
        examAbsent && scaledSba <= 0
          ? 'ABS'
          : numericGrade !== null
            ? String(numericGrade)
            : '—';

      cells[sub.key] = {
        scaledSba,
        scaledExam,
        total,
        examAbsent,
        grade: displayGrade,
        numericGrade,
        isRecorded,
        isBestSix: false,
        topText: isRecorded
          ? examAbsent && scaledSba <= 0
            ? 'ABS'
            : `${formatScore1(total)} (${displayGrade})`
          : '—',
        subText: isRecorded
          ? `${formatScore1(scaledSba)} / ${examAbsent ? 'ABS' : formatScore1(scaledExam)}`
          : '',
      };
    });

    const isSat = recordedCount > 0;
    const overallTotal =
      Math.round((Number(stu.overallTotal) > 0 ? Number(stu.overallTotal) : totalScoreSum) * 10) / 10;
    const averagePct = isSat
      ? Math.round((overallTotal / subjectCount) * 10) / 10
      : null;
    const meanGrade = isSat ? Math.round((gradeSum / recordedCount) * 10) / 10 : null;

    let aggregate = null;
    let standing = 'Pending';
    let isPass = false;

    if (isJhsMode) {
      const aggInfo = computeJhsBeceAggregate(subjectsObj, subjectLookupNames);
      aggregate = aggInfo.aggregate;

      const bestSixKeys = new Set();
      orderedSubjects.forEach((s) => {
        if (s.group === 'CORE' && cells[s.key]?.isRecorded) bestSixKeys.add(s.key);
      });
      const recordedElecs = orderedSubjects
        .filter((s) => s.group !== 'CORE' && cells[s.key]?.isRecorded)
        .sort((a, b) => {
          const ga = cells[a.key].numericGrade ?? 9;
          const gb = cells[b.key].numericGrade ?? 9;
          if (ga !== gb) return ga - gb;
          return (cells[b.key].total || 0) - (cells[a.key].total || 0);
        });
      recordedElecs.slice(0, 2).forEach((s) => bestSixKeys.add(s.key));
      bestSixKeys.forEach((k) => {
        if (cells[k]) cells[k].isBestSix = true;
      });

      if (aggregate !== null) {
        isPass = aggregate >= 6 && aggregate <= 30;
        standing = isPass ? 'Pass' : 'Needs Intervention';
      } else if (isSat) {
        isPass = (averagePct ?? 0) >= 50;
        standing = isPass ? 'Pass' : 'Needs Intervention';
      }
    } else if (isSat) {
      isPass = (averagePct ?? 0) >= 50;
      standing = isPass ? 'Pass' : 'Needs Intervention';
    }

    const parsedPos = Number.parseInt(String(stu.overallRank || ''), 10);
    return {
      sn: stu.sn,
      name: String(stu.name || '').trim().toUpperCase(),
      gender: sex,
      ageYears,
      cells,
      overallTotal,
      averagePct,
      aggregate,
      meanGrade,
      summaryVal: isJhsMode
        ? aggregate !== null
          ? String(aggregate)
          : '—'
        : meanGrade !== null
        ? String(meanGrade)
        : '—',
      standing,
      isPass,
      isSat,
      position: isSat ? stu.overallRank || '—' : '—',
      rankNum: Number.isFinite(parsedPos) ? parsedPos : 999,
      attendanceDisplay,
      attendanceDetail,
      attendancePct,
      hasAtt,
      conduct: String(stu.conduct || '').trim(),
      interest: String(stu.interest || '').trim(),
      remarks: String(stu.remarks || '').trim(),
      promotedToDisplay,
      socialHabitsSummary: '',
    };
  });

  // Sort ranked rows best-to-worst (KG keeps roster S/N order)
  const rankedRows = [...rows].sort((a, b) => {
    if (isKgMode) return (Number(a.sn) || 0) - (Number(b.sn) || 0);
    if (a.isSat !== b.isSat) return a.isSat ? -1 : 1;
    if (isJhsMode) {
      const aa = a.aggregate ?? 999;
      const ab = b.aggregate ?? 999;
      if (aa !== ab) return aa - ab;
      if ((b.overallTotal || 0) !== (a.overallTotal || 0)) return (b.overallTotal || 0) - (a.overallTotal || 0);
    } else {
      if ((b.overallTotal || 0) !== (a.overallTotal || 0)) return (b.overallTotal || 0) - (a.overallTotal || 0);
      if (a.rankNum !== b.rankNum) return a.rankNum - b.rankNum;
    }
    return a.name.localeCompare(b.name);
  });

  // Subject-by-Subject Statistical Matrix (with Grade 1–9 distribution or KG IND/DEV/EMG/NYS counts)
  const subjectStats = orderedSubjects.map((sub) => {
    if (isKgMode) {
      const counts = { IND: 0, DEV: 0, EMG: 0, NYS: 0 };
      let assessedCount = 0;
      rankedRows.forEach((r) => {
        const rating = r.cells[sub.key]?.rating;
        if (rating && rating in counts) {
          counts[rating] += 1;
          assessedCount += 1;
        }
      });
      const onTrackCount = counts.IND + counts.DEV;
      const onTrackRate = assessedCount > 0 ? Math.round((onTrackCount / assessedCount) * 1000) / 10 : 0;
      return {
        key: sub.key,
        name: sub.name,
        short: sub.short,
        group: sub.group,
        assessedCount,
        counts,
        onTrackCount,
        onTrackRate,
      };
    }

    const gradeDist = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0, 9: 0 };
    let satCount = 0;
    let sbaSum = 0;
    let examSum = 0;
    let totSum = 0;
    let grdSum = 0;
    let passCount = 0;
    let highest = null;
    let lowest = null;

    rankedRows.forEach((r) => {
      const c = r.cells[sub.key];
      if (!c?.isRecorded) return;
      satCount += 1;
      sbaSum += c.scaledSba;
      examSum += c.scaledExam;
      totSum += c.total;
      if (c.numericGrade >= 1 && c.numericGrade <= 9) {
        grdSum += c.numericGrade;
        gradeDist[c.numericGrade] += 1;
        if (c.numericGrade <= 6) passCount += 1;
      }
      if (highest === null || c.total > highest) highest = c.total;
      if (lowest === null || c.total < lowest) lowest = c.total;
    });

    return {
      key: sub.key,
      name: sub.name,
      short: sub.short,
      group: sub.group,
      satCount,
      meanSba: satCount > 0 ? Math.round((sbaSum / satCount) * 10) / 10 : null,
      meanExam: satCount > 0 ? Math.round((examSum / satCount) * 10) / 10 : null,
      meanTotal: satCount > 0 ? Math.round((totSum / satCount) * 10) / 10 : null,
      highest,
      lowest,
      meanGrade: satCount > 0 ? Math.round((grdSum / satCount) * 10) / 10 : null,
      passCount,
      passRate: satCount > 0 ? Math.round((passCount / satCount) * 1000) / 10 : 0,
      gradeDist,
    };
  });

  // Class Overview & Demographic KPIs
  const registered = rankedRows.length;
  const boysCount = rankedRows.filter((r) => r.gender === 'M').length;
  const girlsCount = rankedRows.filter((r) => r.gender === 'F').length;
  const satRows = rankedRows.filter((r) => r.isSat);
  const sat = satRows.length;
  const passCount = satRows.filter((r) => r.isPass).length;
  const passRate = sat > 0 ? Math.round((passCount / sat) * 1000) / 10 : 0;

  const avgVals = satRows.map((r) => r.averagePct).filter((v) => v !== null && Number.isFinite(v));
  const classAveragePct =
    avgVals.length > 0 ? Math.round((avgVals.reduce((a, b) => a + b, 0) / avgVals.length) * 10) / 10 : 0;

  const boysVals = satRows.filter((r) => r.gender === 'M' && r.averagePct !== null).map((r) => r.averagePct);
  const girlsVals = satRows.filter((r) => r.gender === 'F' && r.averagePct !== null).map((r) => r.averagePct);
  const boysAvgPct =
    boysVals.length > 0 ? Math.round((boysVals.reduce((a, b) => a + b, 0) / boysVals.length) * 10) / 10 : null;
  const girlsAvgPct =
    girlsVals.length > 0 ? Math.round((girlsVals.reduce((a, b) => a + b, 0) / girlsVals.length) * 10) / 10 : null;

  const meanTotal =
    !isKgMode && sat > 0
      ? Math.round((satRows.reduce((acc, r) => acc + (Number(r.overallTotal) || 0), 0) / sat) * 10) / 10
      : null;
  const maxPossibleTotal = isKgMode ? null : orderedSubjects.length * 100;

  const aggVals = satRows.map((r) => r.aggregate).filter((v) => v !== null);
  const meanAggregate =
    aggVals.length > 0 ? Math.round((aggVals.reduce((a, b) => a + b, 0) / aggVals.length) * 10) / 10 : null;

  const mgVals = satRows.map((r) => r.meanGrade).filter((v) => v !== null);
  const overallMeanGrade =
    mgVals.length > 0 ? Math.round((mgVals.reduce((a, b) => a + b, 0) / mgVals.length) * 10) / 10 : null;

  const attVals = rankedRows.filter((r) => r.attendancePct !== null).map((r) => r.attendancePct);
  const meanAttendancePct =
    attVals.length > 0 ? Math.round((attVals.reduce((a, b) => a + b, 0) / attVals.length) * 10) / 10 : null;

  const topPerformers = isKgMode
    ? [...satRows].sort((a, b) => (b.averagePct || 0) - (a.averagePct || 0)).slice(0, 5)
    : satRows.slice(0, 5);

  const interventionRows = satRows.filter((r) => !r.isPass);
  const interventionList = [...interventionRows]
    .sort((a, b) => {
      if (isJhsMode) return (b.aggregate ?? 99) - (a.aggregate ?? 99);
      return (a.averagePct ?? 0) - (b.averagePct ?? 0);
    })
    .slice(0, 5);

  // Weakest subject summary for school action planning
  const scoredSubjects = isKgMode
    ? subjectStats.filter((s) => s.assessedCount > 0).sort((a, b) => a.onTrackRate - b.onTrackRate)
    : subjectStats.filter((s) => s.satCount > 0).sort((a, b) => (a.meanTotal ?? 0) - (b.meanTotal ?? 0));
  const weakestSubject = scoredSubjects[0] || null;
  const strongestSubject = scoredSubjects[scoredSubjects.length - 1] || null;

  const rawClassTeacher = String(metadata?.teacherName || '').trim();
  const classTeacherName = isPlaceholderTeacherName(rawClassTeacher) ? '' : rawClassTeacher.toUpperCase();
  const headTeacherName = resolveHeadTeacherName(institution, metadata).toUpperCase();
  const schoolName = String(institution?.schoolName || metadata?.schoolName || 'BASIC SCHOOL')
    .trim()
    .toUpperCase();
  const district = String(metadata?.district || institution?.district || '').trim().toUpperCase();
  const classLevel = String(metadata?.classLevel || 'CLASS').trim().toUpperCase();
  const academicYear = String(metadata?.academicYear || '').trim() || '2026/2027';
  const crestSrc = String(institution?.schoolCrestUrl || metadata?.schoolCrestUrl || '').trim();
  const vacationDate = formatArchiveDate(metadata?.date);
  const reopeningDate = formatArchiveDate(metadata?.nextTermBegins || metadata?.reopeningDate);

  const pagePlan = computeSectionPagePlan({ rowCount: rankedRows.length, isKgMode });

  return {
    isKgMode,
    isJhsMode,
    header: {
      schoolName,
      district,
      crestSrc,
      classLevel,
      term: canonicalTerm.toUpperCase(),
      termKey: canonicalTerm,
      academicYear,
      vacationDate,
      reopeningDate,
      timesOpen,
      classTeacherName,
      headTeacherName,
      level: schoolLevel,
    },
    subjects: orderedSubjects,
    rankedRows,
    subjectStats,
    overview: {
      registered,
      boysCount,
      girlsCount,
      sat,
      passCount,
      passRate,
      classAveragePct,
      boysAvgPct,
      girlsAvgPct,
      meanTotal,
      maxPossibleTotal,
      meanAggregate,
      overallMeanGrade,
      meanAttendancePct,
      topPerformers,
      interventionCount: interventionRows.length,
      interventionList,
      weakestSubject,
      strongestSubject,
    },
    pagePlan,
    estimatedPages: pagePlan.totalPages,
  };
}

export function buildTermlyArchiveFilename(model) {
  const h = model?.header || {};
  return `${sanitizeFileSegment(h.schoolName, 'School')}_${sanitizeFileSegment(h.classLevel, 'Class')}_${sanitizeFileSegment(h.termKey || h.term, 'Term1')}_${sanitizeFileSegment(h.academicYear, 'Year')}_TermlyRecord.pdf`;
}

async function resolveEmblemAsset(src, targetSizePx = 220) {
  const cleanSrc = String(src || '').trim();
  if (!cleanSrc) return null;
  if (archiveImageCache.has(cleanSrc)) return archiveImageCache.get(cleanSrc);

  const isDirectRaster = /^data:image\/(png|jpeg|jpg);base64,/i.test(cleanSrc);
  if (typeof Image === 'undefined' || typeof document === 'undefined') {
    if (isDirectRaster) {
      const format = /^data:image\/jpe?g/i.test(cleanSrc) ? 'JPEG' : 'PNG';
      const asset = { dataUrl: cleanSrc, width: 1, height: 1, format };
      archiveImageCache.set(cleanSrc, asset);
      return asset;
    }
    return null;
  }

  return new Promise((resolve) => {
    const img = new Image();
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      if (val) archiveImageCache.set(cleanSrc, val);
      resolve(val);
    };
    const timer = setTimeout(() => finish(null), 5000);
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const nw = img.naturalWidth || img.width || targetSizePx;
      const nh = img.naturalHeight || img.height || targetSizePx;
      if (isDirectRaster) {
        const format = /^data:image\/jpe?g/i.test(cleanSrc) ? 'JPEG' : 'PNG';
        finish({ dataUrl: cleanSrc, width: nw, height: nh, format });
        return;
      }
      try {
        const scale = Math.min(1, targetSizePx / Math.max(nw, nh, 1));
        const cw = Math.max(1, Math.round(nw * scale));
        const ch = Math.max(1, Math.round(nh * scale));
        const canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, cw, ch);
        ctx.drawImage(img, 0, 0, cw, ch);
        finish({ dataUrl: canvas.toDataURL('image/png'), width: nw, height: nh, format: 'PNG' });
      } catch {
        finish(null);
      }
    };
    img.onerror = () => finish(null);
    img.src = cleanSrc;
  });
}

function addContainedEmblem(pdf, asset, boxX, boxY, boxW, boxH, alias) {
  if (!asset?.dataUrl) return;
  try {
    const aspect = (asset.width || 1) / (asset.height || 1);
    let drawW = boxW;
    let drawH = boxW / aspect;
    if (drawH > boxH) {
      drawH = boxH;
      drawW = boxH * aspect;
    }
    const dx = boxX + (boxW - drawW) / 2;
    const dy = boxY + (boxH - drawH) / 2;
    pdf.addImage(asset.dataUrl, asset.format || 'PNG', dx, dy, drawW, drawH, alias, 'FAST');
  } catch {
    // Skip emblem if decode fails
  }
}

function drawFittedText(pdf, text, x, y, maxW, maxPt, minPt = 5.8, align = 'left') {
  const str = String(text ?? '');
  let size = maxPt;
  pdf.setFontSize(size);
  if (maxW > 0) {
    while (size > minPt && pdf.getTextWidth(str) > maxW) {
      size = Math.max(minPt, Number((size - 0.25).toFixed(2)));
      pdf.setFontSize(size);
    }
  }
  let outStr = str;
  if (maxW > 0 && pdf.getTextWidth(outStr) > maxW && outStr.length > 4) {
    while (outStr.length > 3 && pdf.getTextWidth(`${outStr}...`) > maxW) {
      outStr = outStr.slice(0, -1).trimEnd();
    }
    outStr = `${outStr}...`;
  }
  pdf.text(outStr, x, y, { align });
  return size;
}

function triggerPdfDownload(pdf, filename) {
  try {
    const blob = pdf.output('blob');
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 15000);
  } catch {
    pdf.save(filename);
  }
}

function drawRunningFooters(pdf, model) {
  const totalPages = pdf.getNumberOfPages();
  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();
  const marginX = 8.0;
  const h = model.header;
  const leftLabel = `${h.schoolName}  •  ${h.classLevel}  •  ${h.term} (${h.academicYear}) — Official Physical Termly Record`;

  for (let p = 1; p <= totalPages; p++) {
    pdf.setPage(p);
    pdf.setDrawColor(160, 160, 160);
    pdf.setLineWidth(0.2);
    pdf.line(marginX, pageH - 7.8, pageW - marginX, pageH - 7.8);
    pdf.setTextColor(70, 70, 70);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(6.9);
    pdf.text(leftLabel, marginX, pageH - 4.4, { align: 'left' });
    pdf.setFont('helvetica', 'bold');
    pdf.text(`Page ${p} of ${totalPages}  |  Madifor Technologies WebSBA`, pageW - marginX, pageH - 4.4, {
      align: 'right',
    });
  }
  pdf.setTextColor(0, 0, 0);
}

function drawSectionContinuationHeader(pdf, { marginX, usableW, title, rightMeta, startY = 7.0 }) {
  pdf.setFillColor(15, 62, 54);
  pdf.rect(marginX, startY, usableW, 7.6, 'F');
  pdf.setTextColor(255, 255, 255);
  pdf.setFont('helvetica', 'bold');
  drawFittedText(pdf, title, marginX + 2.5, startY + 5.1, usableW * 0.56, 8.6, 6.8, 'left');
  pdf.setFont('helvetica', 'bold');
  drawFittedText(pdf, rightMeta, marginX + usableW - 2.5, startY + 5.1, usableW * 0.42, 8.2, 6.4, 'right');
  pdf.setTextColor(0, 0, 0);
  return startY + 8.8;
}

/**
 * Generates the Comprehensive Termly Class Performance Record Pack (A4 Landscape, 2–4 sheets for typical classes).
 *  - Section 1: Dual-line Scores & Grades Master Sheet (SBA 50% + Exam 50% + Total 100% + Grade)
 *  - Section 2: Attendance, Conduct, Interest, Teacher's Remarks & Standing / Term 3 Promotion Register
 *  - Section 3: Term Statistical Summary Matrix (Grade 1–9 / KG Mastery), Top 5, Intervention List & Official Sign-Off
 */
export async function generateTermlyArchivePdf({
  model = null,
  computedResults = [],
  teacherSubjects = [],
  metadata = {},
  institution = null,
  viewingTerm = '',
  termData = null,
  download = true,
  filename = '',
} = {}) {
  const archive =
    model ||
    prepareTermlyArchiveModel({
      computedResults,
      teacherSubjects,
      metadata,
      institution,
      viewingTerm,
      termData,
    });

  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const [coaAsset, crestAsset] = await Promise.all([
    resolveEmblemAsset(GHANA_COA_DATA_URI, 220),
    archive.header.crestSrc ? resolveEmblemAsset(archive.header.crestSrc, 220) : Promise.resolve(null),
  ]);

  const pageW = pdf.internal.pageSize.getWidth(); // 297mm
  const marginX = 8.0;
  const usableW = pageW - marginX * 2; // 281mm
  const centerX = marginX + usableW / 2;
  const maxContentY = 199.0;
  const h = archive.header;
  const ov = archive.overview;
  const plan = archive.pagePlan;
  const contRightMeta = `ACADEMIC YEAR: ${h.academicYear}  •  ${h.classLevel}  •  ${h.term}  •  Roll: ${ov.registered}`;

  // =========================================================================
  // SECTION 1: COMPREHENSIVE ACADEMIC SCORES & GRADES (SBA + EXAM + TOTAL)
  // =========================================================================
  const subCount = Math.max(archive.subjects.length, 1);
  let s1Cols = [];
  if (archive.isKgMode) {
    const wSn = 9.0;
    const wName = 52.0;
    const wSex = 8.0;
    const wReady = 15.0;
    const wStatus = 25.0;
    const wAtt = 12.0;
    const wArea = (usableW - (wSn + wName + wSex + wReady + wStatus + wAtt)) / subCount;
    s1Cols = [
      { label: 'S/N', sub: '', w: wSn, align: 'center' },
      { label: 'Learner Name', sub: '', w: wName, align: 'left' },
      { label: 'Sex', sub: '', w: wSex, align: 'center' },
      ...archive.subjects.map((sub) => ({
        label: sub.short,
        sub: 'Rating (Milestones) / Note',
        w: wArea,
        align: 'left',
        isSub: true,
      })),
      { label: 'Score', sub: '(%)', w: wReady, align: 'center' },
      { label: 'Readiness', sub: 'Status', w: wStatus, align: 'left' },
      { label: 'Att.', sub: `(${h.timesOpen})`, w: wAtt, align: 'center' },
    ];
  } else {
    const wSn = 8.5;
    const wName = subCount >= 11 ? 42.0 : subCount === 10 ? 45.0 : 50.0;
    const wSex = 7.5;
    const wTotal = 14.5;
    const wAvg = 11.5;
    const wAgg = 11.5;
    const wPos = 10.5;
    const wAtt = 12.0;
    const fixedW = wSn + wName + wSex + wTotal + wAvg + wAgg + wPos + wAtt;
    const wSub = (usableW - fixedW) / subCount;
    s1Cols = [
      { label: 'S/N', sub: '', w: wSn, align: 'center' },
      { label: 'Learner Name', sub: '', w: wName, align: 'left' },
      { label: 'Sex', sub: '', w: wSex, align: 'center' },
      ...archive.subjects.map((sub) => ({
        label: sub.short,
        sub: archive.isJhsMode ? `${sub.subLabel} • S/E` : 'Tot(G) / S·E',
        w: wSub,
        align: 'center',
        isSub: true,
      })),
      { label: 'Total', sub: `(${ov.maxPossibleTotal})`, w: wTotal, align: 'center' },
      { label: 'Avg', sub: '(%)', w: wAvg, align: 'center' },
      { label: archive.isJhsMode ? 'BECE' : 'Mean', sub: archive.isJhsMode ? 'Agg' : 'Grd', w: wAgg, align: 'center' },
      { label: 'Pos', sub: '', w: wPos, align: 'center' },
      { label: 'Att.', sub: `(${h.timesOpen})`, w: wAtt, align: 'center' },
    ];
  }

  const drawSec1Header = (startY) => {
    const hdrH = 10.5;
    pdf.setFillColor(236, 244, 242);
    pdf.setDrawColor(0, 0, 0);
    pdf.setLineWidth(0.35);
    pdf.rect(marginX, startY, usableW, hdrH, 'FD');

    let cx = marginX;
    s1Cols.forEach((col, i) => {
      if (i > 0) pdf.line(cx, startY, cx, startY + hdrH);
      const tx = col.align === 'center' ? cx + col.w / 2 : cx + 1.5;
      if (col.sub) {
        pdf.setFont('helvetica', 'bold');
        drawFittedText(pdf, col.label, tx, startY + 4.4, col.w - 1.4, 8.2, 6.2, col.align);
        pdf.setFont('helvetica', 'normal');
        pdf.setTextColor(60, 60, 60);
        drawFittedText(pdf, col.sub, tx, startY + 8.6, col.w - 1.2, 5.9, 4.9, col.align);
        pdf.setTextColor(0, 0, 0);
      } else {
        pdf.setFont('helvetica', 'bold');
        drawFittedText(pdf, col.label, tx, startY + 6.4, col.w - 1.6, 8.2, 6.4, col.align);
      }
      cx += col.w;
    });
    return startY + hdrH;
  };

  // Page 1 Official GES Masthead
  const topY = 6.5;
  const logoSize = 15.5;
  if (coaAsset) addContainedEmblem(pdf, coaAsset, marginX + 2.0, topY, logoSize, logoSize, 'ta_coa');
  if (crestAsset) addContainedEmblem(pdf, crestAsset, marginX + usableW - logoSize - 2.0, topY, logoSize, logoSize, 'ta_crest');

  const hdrMaxW = usableW - (logoSize + 10) * 2;
  pdf.setTextColor(0, 0, 0);
  pdf.setFont('helvetica', 'bold');
  const gesLine = h.district ? `GHANA EDUCATION SERVICE  •  ${h.district}` : 'GHANA EDUCATION SERVICE';
  drawFittedText(pdf, gesLine, centerX, topY + 3.6, hdrMaxW, 9.6, 7.6, 'center');
  drawFittedText(pdf, h.schoolName, centerX, topY + 9.0, hdrMaxW, 13.8, 10.5, 'center');
  const docTitle = archive.isKgMode
    ? `${h.classLevel} — ${h.term} COMPREHENSIVE KINDERGARTEN DEVELOPMENTAL RECORD`
    : `${h.classLevel} — ${h.term} COMPREHENSIVE ACADEMIC RECORD (SBA 50% | EXAM 50% | TOTAL 100% | GRADE)`;
  drawFittedText(pdf, docTitle, centerX, topY + 13.5, hdrMaxW, 9.3, 7.3, 'center');

  // Prominent Bold ACADEMIC YEAR strip right on top of the archive
  pdf.setFillColor(15, 62, 54);
  pdf.roundedRect(centerX - 48.0, topY + 15.0, 96.0, 4.9, 1.0, 1.0, 'F');
  pdf.setTextColor(255, 255, 255);
  pdf.setFont('helvetica', 'bold');
  drawFittedText(pdf, `ACADEMIC YEAR: ${h.academicYear}  •  ${h.term}`, centerX, topY + 18.4, 92.0, 9.0, 7.2, 'center');
  pdf.setTextColor(0, 0, 0);

  const metaStrip = archive.isKgMode
    ? `Roll: ${ov.registered} (${ov.boysCount}M / ${ov.girlsCount}F)  |  Assessed: ${ov.sat}  |  On-Track: ${ov.passRate}%  |  Days Open: ${h.timesOpen}  |  Vac: ${h.vacationDate}  |  Reopens: ${h.reopeningDate}`
    : `Roll: ${ov.registered} (${ov.boysCount}M / ${ov.girlsCount}F)  |  Sat: ${ov.sat}  |  Class Avg: ${ov.classAveragePct}%  |  ${archive.isJhsMode ? 'Pass (Agg 6-30)' : 'Pass (50%+)'}: ${ov.passRate}% (${ov.passCount}/${ov.sat})  |  Days Open: ${h.timesOpen}  |  Reopens: ${h.reopeningDate}`;
  pdf.setFont('helvetica', 'normal');
  pdf.setTextColor(40, 40, 40);
  drawFittedText(pdf, metaStrip, centerX, topY + 23.2, usableW - 4, 7.5, 6.2, 'center');
  pdf.setTextColor(0, 0, 0);

  let y = drawSec1Header(topY + 25.5);
  const s1RowH = plan.sec1RowH;

  archive.rankedRows.forEach((row, idx) => {
    if (y + s1RowH > maxContentY) {
      pdf.addPage();
      const bodyTop = drawSectionContinuationHeader(pdf, {
        marginX,
        usableW,
        title: `${h.schoolName} — SECTION 1 (CONT.): COMPREHENSIVE SCORES & GRADES`,
        rightMeta: contRightMeta,
      });
      y = drawSec1Header(bodyTop);
    }

    pdf.setDrawColor(0, 0, 0);
    pdf.setLineWidth(0.2);
    if (row.isPass) {
      pdf.setFillColor(246, 253, 248);
      pdf.rect(marginX, y, usableW, s1RowH, 'FD');
    } else if (idx % 2 === 1) {
      pdf.setFillColor(250, 250, 251);
      pdf.rect(marginX, y, usableW, s1RowH, 'FD');
    } else {
      pdf.rect(marginX, y, usableW, s1RowH);
    }

    let rx = marginX;
    s1Cols.forEach((col, ci) => {
      if (ci > 0) pdf.line(rx, y, rx, y + s1RowH);
      const midY = y + s1RowH / 2 + 1.1;

      if (archive.isKgMode) {
        if (ci === 0) {
          pdf.setFont('helvetica', 'normal');
          drawFittedText(pdf, String(idx + 1), rx + col.w / 2, midY, col.w - 1.2, 7.8, 6.2, 'center');
        } else if (ci === 1) {
          pdf.setFont('helvetica', 'bold');
          drawFittedText(pdf, row.name, rx + 1.4, midY, col.w - 2.4, 7.8, 6.0, 'left');
        } else if (ci === 2) {
          pdf.setFont('helvetica', 'normal');
          drawFittedText(pdf, row.gender, rx + col.w / 2, midY, col.w - 1.2, 7.4, 6.0, 'center');
        } else if (ci < 3 + archive.subjects.length) {
          const sub = archive.subjects[ci - 3];
          const c = row.cells[sub.key];
          pdf.setFont('helvetica', 'bold');
          pdf.setTextColor(0, 0, 0);
          const topLbl = c?.isRecorded ? `${c.rating} • ${c.label} (${c.milestonesText})` : 'Pending';
          const topYOffset = s1RowH <= 8.0 ? 3.2 : 4.2;
          const noteYOffset = s1RowH <= 8.0 ? 6.2 : 7.8;
          drawFittedText(pdf, topLbl, rx + 1.4, y + topYOffset, col.w - 2.8, 6.7, 5.2, 'left');
          if (c?.noteExcerpt) {
            pdf.setFont('helvetica', 'normal');
            pdf.setTextColor(65, 65, 65);
            drawFittedText(pdf, c.noteExcerpt, rx + 1.4, y + noteYOffset, col.w - 2.8, 5.7, 4.7, 'left');
            pdf.setTextColor(0, 0, 0);
          }
        } else if (ci === 3 + archive.subjects.length) {
          pdf.setFont('helvetica', 'bold');
          drawFittedText(pdf, row.summaryVal, rx + col.w / 2, midY, col.w - 1.4, 7.8, 6.2, 'center');
        } else if (ci === 4 + archive.subjects.length) {
          pdf.setFont('helvetica', row.isPass ? 'bold' : 'normal');
          drawFittedText(pdf, row.standing, rx + 1.4, midY, col.w - 2.2, 7.0, 5.5, 'left');
        } else {
          pdf.setFont('helvetica', 'normal');
          drawFittedText(pdf, row.attendanceDisplay, rx + col.w / 2, midY, col.w - 1.2, 7.2, 5.8, 'center');
        }
      } else {
        const subIdx = ci - 3;
        if (ci === 0) {
          pdf.setFont('helvetica', 'normal');
          drawFittedText(pdf, String(idx + 1), rx + col.w / 2, midY, col.w - 1.0, 7.5, 6.0, 'center');
        } else if (ci === 1) {
          pdf.setFont('helvetica', 'bold');
          drawFittedText(pdf, row.name, rx + 1.4, midY, col.w - 2.2, 7.7, 5.8, 'left');
        } else if (ci === 2) {
          pdf.setFont('helvetica', 'normal');
          drawFittedText(pdf, row.gender, rx + col.w / 2, midY, col.w - 1.0, 7.2, 6.0, 'center');
        } else if (subIdx >= 0 && subIdx < archive.subjects.length) {
          const sub = archive.subjects[subIdx];
          const c = row.cells[sub.key];
          if (c?.isRecorded) {
            pdf.setFont('helvetica', c.isBestSix || !archive.isJhsMode ? 'bold' : 'normal');
            pdf.setTextColor(0, 0, 0);
            drawFittedText(pdf, c.topText, rx + col.w / 2, y + 3.45, col.w - 1.0, 7.5, 5.4, 'center');
            pdf.setFont('helvetica', 'normal');
            pdf.setTextColor(71, 85, 105);
            drawFittedText(pdf, c.subText, rx + col.w / 2, y + 6.55, col.w - 1.0, 5.8, 4.7, 'center');
            pdf.setTextColor(0, 0, 0);
          } else {
            pdf.setFont('helvetica', 'normal');
            pdf.setTextColor(120, 120, 120);
            drawFittedText(pdf, '—', rx + col.w / 2, midY, col.w - 1.0, 7.2, 5.8, 'center');
            pdf.setTextColor(0, 0, 0);
          }
        } else {
          const tailOffset = ci - (3 + archive.subjects.length);
          pdf.setFont('helvetica', tailOffset === 1 || tailOffset === 4 ? 'normal' : 'bold');
          const txt =
            tailOffset === 0
              ? row.isSat ? formatScore1(row.overallTotal) : '—'
              : tailOffset === 1
              ? row.averagePct !== null ? `${formatScore1(row.averagePct)}%` : '—'
              : tailOffset === 2
              ? row.summaryVal
              : tailOffset === 3
              ? row.position
              : row.attendanceDisplay;
          drawFittedText(pdf, txt, rx + col.w / 2, midY, col.w - 1.2, 7.6, 5.6, 'center');
        }
      }
      rx += col.w;
    });
    y += s1RowH;
  });

  // Section 1 Bottom CLASS MEAN Row
  const meanH = plan.sec1MeanH;
  if (y + meanH + 5.5 > maxContentY) {
    pdf.addPage();
    const bodyTop = drawSectionContinuationHeader(pdf, {
      marginX,
      usableW,
      title: `${h.schoolName} — SECTION 1 (CONT.): CLASS MEAN SUMMARY`,
      rightMeta: contRightMeta,
    });
    y = drawSec1Header(bodyTop);
  }

  pdf.setFillColor(235, 240, 242);
  pdf.setDrawColor(0, 0, 0);
  pdf.setLineWidth(0.4);
  pdf.rect(marginX, y, usableW, meanH, 'FD');

  const lblSpanW = s1Cols[0].w + s1Cols[1].w + s1Cols[2].w;
  pdf.setFont('helvetica', 'bold');
  drawFittedText(
    pdf,
    archive.isKgMode ? 'CLASS ON-TRACK %:' : 'CLASS MEAN:',
    marginX + lblSpanW - 2.0,
    y + meanH / 2 + 1.1,
    lblSpanW - 3.0,
    7.8,
    6.4,
    'right'
  );

  let mx = marginX + lblSpanW;
  archive.subjectStats.forEach((st, i) => {
    const colW = s1Cols[3 + i].w;
    pdf.line(mx, y, mx, y + meanH);
    if (archive.isKgMode) {
      drawFittedText(
        pdf,
        st.assessedCount > 0 ? `${st.onTrackRate}% On-Track (${st.onTrackCount}/${st.assessedCount})` : '—',
        mx + colW / 2,
        y + meanH / 2 + 1.1,
        colW - 2.0,
        7.0,
        5.5,
        'center'
      );
    } else if (st.satCount > 0) {
      pdf.setFont('helvetica', 'bold');
      pdf.setTextColor(0, 0, 0);
      drawFittedText(pdf, `${formatScore1(st.meanTotal)} (${st.meanGrade})`, mx + colW / 2, y + 3.6, colW - 1.0, 6.9, 5.1, 'center');
      pdf.setFont('helvetica', 'normal');
      pdf.setTextColor(65, 65, 65);
      drawFittedText(pdf, `${formatScore1(st.meanSba)} / ${formatScore1(st.meanExam)}`, mx + colW / 2, y + 6.7, colW - 1.0, 5.6, 4.6, 'center');
      pdf.setTextColor(0, 0, 0);
    } else {
      drawFittedText(pdf, '—', mx + colW / 2, y + meanH / 2 + 1.1, colW - 1.0, 7.0, 5.5, 'center');
    }
    mx += colW;
  });

  const meanTailItems = archive.isKgMode
    ? [
        { w: s1Cols[3 + subCount].w, text: `${ov.classAveragePct}%` },
        { w: s1Cols[4 + subCount].w, text: `${ov.passRate}% On-Track` },
        { w: s1Cols[5 + subCount].w, text: ov.meanAttendancePct !== null ? `${ov.meanAttendancePct}%` : '—' },
      ]
    : [
        { w: s1Cols[3 + subCount].w, text: ov.meanTotal !== null ? formatScore1(ov.meanTotal) : '—' },
        { w: s1Cols[4 + subCount].w, text: ov.sat > 0 ? `${ov.classAveragePct}%` : '—' },
        {
          w: s1Cols[5 + subCount].w,
          text: archive.isJhsMode
            ? ov.meanAggregate !== null ? String(ov.meanAggregate) : '—'
            : ov.overallMeanGrade !== null ? String(ov.overallMeanGrade) : '—',
        },
        { w: s1Cols[6 + subCount].w, text: '—' },
        { w: s1Cols[7 + subCount].w, text: ov.meanAttendancePct !== null ? `${ov.meanAttendancePct}%` : '—' },
      ];
  pdf.setFont('helvetica', 'bold');
  meanTailItems.forEach((it) => {
    pdf.line(mx, y, mx, y + meanH);
    drawFittedText(pdf, it.text, mx + it.w / 2, y + meanH / 2 + 1.1, it.w - 1.2, 7.2, 5.4, 'center');
    mx += it.w;
  });

  y += meanH + 4.0;
  pdf.setFont('helvetica', 'italic');
  pdf.setFontSize(6.6);
  pdf.setTextColor(70, 70, 70);
  const footNote = archive.isKgMode
    ? 'Key: IND = Independent • DEV = Developing • EMG = Emerging • NYS = Not Yet Started. Milestones show IND mastered / total rated.'
    : `Cell Format — Top: Total Score 100% (Grade 1-9)  •  Bottom: SBA 50% / Exam 50%  •  ${archive.isJhsMode ? 'Bold subject cells = JHS Best-6 (4 Core + Best 2 Electives) counted toward BECE Aggregate. Ranked Best to Worst.' : 'Green tint = Pass (50%+ overall average). Ranked Best to Worst.'}`;
  pdf.text(footNote, marginX, y);
  pdf.setTextColor(0, 0, 0);

  // =========================================================================
  // SECTION 2: ATTENDANCE, CONDUCT, INTEREST, REMARKS & STANDING REGISTER
  // =========================================================================
  pdf.addPage();
  const s2Cols = [
    { label: 'S/N', w: 8.5, align: 'center' },
    { label: 'Learner Name', w: 48.0, align: 'left' },
    { label: 'Sex', w: 7.5, align: 'center' },
    { label: archive.isKgMode ? 'Age' : 'Pos', w: 10.5, align: 'center' },
    { label: `Attendance (${h.timesOpen})`, w: 20.5, align: 'center' },
    { label: 'Conduct & Attitude', w: 42.0, align: 'left' },
    { label: 'Interest / Talent', w: 29.0, align: 'left' },
    {
      label: archive.isKgMode ? "Facilitator's Remarks" : "Class Teacher's Remarks",
      w: 71.0,
      align: 'left',
    },
    {
      label: archive.isKgMode ? 'Habits / Transition' : 'Standing / Promotion',
      w: 44.0,
      align: 'left',
    },
  ];

  const drawSec2Header = (startY) => {
    const hdrH = 8.5;
    pdf.setFillColor(236, 244, 242);
    pdf.setDrawColor(0, 0, 0);
    pdf.setLineWidth(0.35);
    pdf.rect(marginX, startY, usableW, hdrH, 'FD');
    let cx = marginX;
    pdf.setFont('helvetica', 'bold');
    s2Cols.forEach((col, i) => {
      if (i > 0) pdf.line(cx, startY, cx, startY + hdrH);
      const tx = col.align === 'center' ? cx + col.w / 2 : cx + 1.5;
      drawFittedText(pdf, col.label, tx, startY + 5.5, col.w - 2.0, 7.6, 5.8, col.align);
      cx += col.w;
    });
    return startY + hdrH;
  };

  let y2 = drawSectionContinuationHeader(pdf, {
    marginX,
    usableW,
    title: `${h.schoolName} — SECTION 2: ATTENDANCE, CONDUCT, INTEREST, REMARKS & STANDING`,
    rightMeta: contRightMeta,
  });
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(6.9);
  pdf.setTextColor(60, 60, 60);
  pdf.text(
    `Academic Year: ${h.academicYear}  •  Term: ${h.term}  •  Total Days Open: ${h.timesOpen}  •  Vacation Date: ${h.vacationDate}  •  Next Term Begins: ${h.reopeningDate}`,
    marginX,
    y2 + 3.2
  );
  pdf.setTextColor(0, 0, 0);
  y2 = drawSec2Header(y2 + 5.0);

  archive.rankedRows.forEach((row, idx) => {
    if (y2 + plan.sec2RowH > maxContentY) {
      pdf.addPage();
      const bodyTop = drawSectionContinuationHeader(pdf, {
        marginX,
        usableW,
        title: `${h.schoolName} — SECTION 2 (CONT.): CONDUCT, ATTENDANCE & REMARKS`,
        rightMeta: contRightMeta,
      });
      y2 = drawSec2Header(bodyTop);
    }

    pdf.setDrawColor(0, 0, 0);
    pdf.setLineWidth(0.2);
    if (idx % 2 === 1) {
      pdf.setFillColor(249, 250, 251);
      pdf.rect(marginX, y2, usableW, plan.sec2RowH, 'FD');
    } else {
      pdf.rect(marginX, y2, usableW, plan.sec2RowH);
    }

    const standingText = archive.isKgMode
      ? row.promotedToDisplay
        ? `${row.promotedToDisplay} (${row.socialHabitsSummary})`
        : row.socialHabitsSummary !== '—'
        ? `Habits: ${row.socialHabitsSummary}`
        : row.standing
      : row.promotedToDisplay || row.standing;

    const vals = [
      { text: String(idx + 1), bold: false },
      { text: row.name, bold: true },
      { text: row.gender, bold: false },
      { text: row.position, bold: true },
      { text: row.attendanceDetail, bold: row.hasAtt },
      { text: row.conduct || '—', bold: false },
      { text: row.interest || '—', bold: false },
      { text: row.remarks || '—', bold: false },
      { text: standingText, bold: row.isPass || Boolean(row.promotedToDisplay) },
    ];

    let cx = marginX;
    const ty = y2 + plan.sec2RowH / 2 + 1.05;
    vals.forEach((v, ci) => {
      const col = s2Cols[ci];
      if (ci > 0) pdf.line(cx, y2, cx, y2 + plan.sec2RowH);
      pdf.setFont('helvetica', v.bold ? 'bold' : 'normal');
      const tx = col.align === 'center' ? cx + col.w / 2 : cx + 1.4;
      drawFittedText(pdf, v.text, tx, ty, col.w - 2.2, plan.sec2FontPt, plan.sec2MinPt, col.align);
      cx += col.w;
    });
    y2 += plan.sec2RowH;
  });

  // =========================================================================
  // SECTION 3: TERM STATISTICAL SUMMARY MATRIX & OFFICIAL SIGN-OFF
  // =========================================================================
  let y3;
  if (plan.combineSec2AndSec3) {
    y3 = y2 + 6.5;
  } else {
    pdf.addPage();
    y3 = drawSectionContinuationHeader(pdf, {
      marginX,
      usableW,
      title: `${h.schoolName} — SECTION 3: TERM STATISTICAL SUMMARY, GRADE MATRIX & OFFICIAL SIGN-OFF`,
      rightMeta: contRightMeta,
    });
  }

  // 3.1 KPI Strip (6 cards)
  const kpiCards = [
    { label: 'TOTAL ROLL', value: `${ov.registered}`, sub: `${ov.boysCount} Boys  •  ${ov.girlsCount} Girls` },
    { label: archive.isKgMode ? 'ASSESSED' : 'LEARNERS SAT', value: `${ov.sat} / ${ov.registered}`, sub: `${ov.registered > 0 ? Math.round((ov.sat / ov.registered) * 100) : 0}% Coverage` },
    { label: archive.isKgMode ? 'MASTERY INDEX' : 'CLASS AVERAGE', value: `${ov.classAveragePct}%`, sub: ov.meanTotal !== null ? `Mean Total: ${ov.meanTotal} / ${ov.maxPossibleTotal}` : 'NaCCA KG Scale' },
    {
      label: archive.isKgMode ? 'ON-TRACK RATE' : archive.isJhsMode ? 'BECE PASS (6-30)' : 'PASS RATE (50%+)',
      value: `${ov.passRate}%`,
      sub: `${ov.passCount} of ${ov.sat} learners`,
    },
    {
      label: 'GENDER SPLIT',
      value: `${ov.boysAvgPct !== null ? `${ov.boysAvgPct}%` : '—'} | ${ov.girlsAvgPct !== null ? `${ov.girlsAvgPct}%` : '—'}`,
      sub: 'Boys Avg  |  Girls Avg',
    },
    {
      label: 'ATTENDANCE AVG',
      value: ov.meanAttendancePct !== null ? `${ov.meanAttendancePct}%` : 'Not Rec.',
      sub: `${h.timesOpen} days open this term`,
    },
  ];

  const kGap = 3.0;
  const kW = (usableW - kGap * (kpiCards.length - 1)) / kpiCards.length;
  const kH = 17.5;
  kpiCards.forEach((card, idx) => {
    const kx = marginX + idx * (kW + kGap);
    pdf.setFillColor(246, 249, 248);
    pdf.setDrawColor(15, 62, 54);
    pdf.setLineWidth(0.35);
    pdf.roundedRect(kx, y3, kW, kH, 1.5, 1.5, 'FD');

    pdf.setFont('helvetica', 'bold');
    pdf.setTextColor(15, 62, 54);
    drawFittedText(pdf, card.label, kx + kW / 2, y3 + 4.5, kW - 2.4, 6.8, 5.6, 'center');

    pdf.setTextColor(0, 0, 0);
    drawFittedText(pdf, card.value, kx + kW / 2, y3 + 11.2, kW - 2.4, 11.8, 8.2, 'center');

    pdf.setFont('helvetica', 'normal');
    pdf.setTextColor(75, 85, 99);
    drawFittedText(pdf, card.sub, kx + kW / 2, y3 + 15.6, kW - 2.4, 6.4, 5.2, 'center');
  });
  pdf.setTextColor(0, 0, 0);
  y3 += kH + 5.5;

  // 3.2 Subject-by-Subject Performance & Grade Distribution Matrix
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8.5);
  pdf.text(
    archive.isKgMode
      ? 'LEARNING AREA PROFICIENCY DISTRIBUTION MATRIX'
      : 'SUBJECT-BY-SUBJECT PERFORMANCE & GRADE 1–9 DISTRIBUTION MATRIX',
    marginX,
    y3
  );
  y3 += 2.2;

  const matCols = archive.isKgMode
    ? [
        { label: 'Learning Area', w: 75.0, align: 'left' },
        { label: 'Assessed', w: 22.0, align: 'center' },
        { label: 'IND (Independent)', w: 30.0, align: 'center' },
        { label: 'DEV (Developing)', w: 30.0, align: 'center' },
        { label: 'EMG (Emerging)', w: 30.0, align: 'center' },
        { label: 'NYS (Not Started)', w: 30.0, align: 'center' },
        { label: 'On-Track (IND+DEV)', w: 34.0, align: 'center' },
        { label: 'On-Track %', w: 30.0, align: 'center' },
      ]
    : [
        { label: 'Subject', w: 52.0, align: 'left' },
        { label: 'Sat', w: 11.0, align: 'center' },
        { label: 'Mean SBA', w: 16.0, align: 'center' },
        { label: 'Mean Exam', w: 16.0, align: 'center' },
        { label: 'Mean Tot', w: 16.0, align: 'center' },
        { label: 'High', w: 12.0, align: 'center' },
        { label: 'Low', w: 12.0, align: 'center' },
        { label: 'Mean Grd', w: 14.0, align: 'center' },
        { label: 'Pass %', w: 15.0, align: 'center' },
        ...Array.from({ length: 9 }, (_, i) => ({ label: `G${i + 1}`, w: 13.0, align: 'center' })),
      ];

  const mHdrH = 7.6;
  const mRowH = archive.isKgMode ? 7.2 : Math.min(6.4, Math.max(5.0, 56.0 / Math.max(archive.subjectStats.length, 1)));
  pdf.setFillColor(236, 244, 242);
  pdf.setDrawColor(0, 0, 0);
  pdf.setLineWidth(0.35);
  pdf.rect(marginX, y3, usableW, mHdrH, 'FD');

  let mx3 = marginX;
  pdf.setFont('helvetica', 'bold');
  matCols.forEach((col, i) => {
    if (i > 0) pdf.line(mx3, y3, mx3, y3 + mHdrH);
    const tx = col.align === 'center' ? mx3 + col.w / 2 : mx3 + 1.6;
    drawFittedText(pdf, col.label, tx, y3 + 4.9, col.w - 1.6, 7.2, 5.8, col.align);
    mx3 += col.w;
  });
  y3 += mHdrH;

  archive.subjectStats.forEach((st, rIdx) => {
    pdf.setDrawColor(0, 0, 0);
    pdf.setLineWidth(0.2);
    if (rIdx % 2 === 1) {
      pdf.setFillColor(249, 250, 251);
      pdf.rect(marginX, y3, usableW, mRowH, 'FD');
    } else {
      pdf.rect(marginX, y3, usableW, mRowH);
    }

    const rowData = archive.isKgMode
      ? [
          { text: st.name, bold: true },
          { text: String(st.assessedCount), bold: false },
          { text: String(st.counts.IND), bold: true },
          { text: String(st.counts.DEV), bold: false },
          { text: String(st.counts.EMG), bold: false },
          { text: String(st.counts.NYS), bold: st.counts.NYS > 0 },
          { text: String(st.onTrackCount), bold: true },
          { text: `${st.onTrackRate}%`, bold: true },
        ]
      : [
          { text: st.name, bold: true },
          { text: String(st.satCount), bold: false },
          { text: formatScore1(st.meanSba), bold: false },
          { text: formatScore1(st.meanExam), bold: false },
          { text: formatScore1(st.meanTotal), bold: true },
          { text: formatScore1(st.highest), bold: false },
          { text: formatScore1(st.lowest), bold: false },
          { text: st.meanGrade !== null ? String(st.meanGrade) : '—', bold: true },
          { text: st.satCount > 0 ? `${st.passRate}%` : '—', bold: true },
          ...Array.from({ length: 9 }, (_, i) => ({
            text: st.gradeDist[i + 1] > 0 ? String(st.gradeDist[i + 1]) : '·',
            bold: st.gradeDist[i + 1] > 0,
          })),
        ];

    let rx = marginX;
    const ty = y3 + mRowH / 2 + 1.05;
    rowData.forEach((cell, ci) => {
      const col = matCols[ci];
      if (ci > 0) pdf.line(rx, y3, rx, y3 + mRowH);
      pdf.setFont('helvetica', cell.bold ? 'bold' : 'normal');
      const tx = col.align === 'center' ? rx + col.w / 2 : rx + 1.6;
      drawFittedText(pdf, cell.text, tx, ty, col.w - 1.8, 7.2, 5.6, col.align);
      rx += col.w;
    });
    y3 += mRowH;
  });

  y3 += 5.5;

  // 3.3 Two-Column Action Panel: Top 5 Performers | Support Needed + Grading Scale
  const boxGap = 5.0;
  const boxW = (usableW - boxGap) / 2;
  const boxH = 49.0;

  // Left: Top 5 Performers
  pdf.setFillColor(246, 253, 248);
  pdf.setDrawColor(16, 120, 75);
  pdf.setLineWidth(0.35);
  pdf.roundedRect(marginX, y3, boxW, boxH, 1.5, 1.5, 'FD');

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8.2);
  pdf.setTextColor(15, 62, 54);
  pdf.text(
    archive.isKgMode ? 'TOP READINESS LEARNERS (HIGHEST MILESTONES)' : 'TOP 5 PERFORMERS THIS TERM',
    marginX + 3.0,
    y3 + 5.5
  );
  pdf.setTextColor(0, 0, 0);

  let py = y3 + 11.2;
  if (ov.topPerformers.length === 0) {
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.6);
    pdf.text('No assessed learners recorded yet.', marginX + 3.0, py);
  } else {
    ov.topPerformers.forEach((p, idx) => {
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(7.6);
      const posTxt = archive.isKgMode ? `${idx + 1}.` : `${p.position}`;
      pdf.text(posTxt, marginX + 3.0, py);
      drawFittedText(pdf, p.name, marginX + 12.0, py, boxW - 56.0, 7.6, 6.2, 'left');
      pdf.setFont('helvetica', 'normal');
      const rightTxt = archive.isKgMode
        ? `${p.summaryVal}  •  ${p.standing}`
        : `${formatScore1(p.overallTotal)} (${p.averagePct}%)  •  ${archive.isJhsMode ? 'Agg' : 'Grd'} ${p.summaryVal}`;
      drawFittedText(pdf, rightTxt, marginX + boxW - 3.0, py, 44.0, 7.3, 5.8, 'right');
      py += 6.0;
    });
  }

  // Right: Priority Academic Support & Key Focus Areas
  const rxBox = marginX + boxW + boxGap;
  pdf.setFillColor(255, 250, 244);
  pdf.setDrawColor(194, 100, 12);
  pdf.setLineWidth(0.35);
  pdf.roundedRect(rxBox, y3, boxW, boxH, 1.5, 1.5, 'FD');

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8.2);
  pdf.setTextColor(154, 52, 18);
  pdf.text(
    `PRIORITY SUPPORT SUMMARY (${ov.interventionCount} LEARNER${ov.interventionCount === 1 ? '' : 'S'})`,
    rxBox + 3.0,
    y3 + 5.5
  );
  pdf.setTextColor(0, 0, 0);

  let iy = y3 + 11.2;
  if (ov.interventionList.length === 0) {
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.6);
    pdf.text('All assessed learners met the pass / on-track benchmark this term.', rxBox + 3.0, iy);
  } else {
    ov.interventionList.forEach((p) => {
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(7.4);
      drawFittedText(pdf, p.name, rxBox + 3.0, iy, boxW - 50.0, 7.4, 6.0, 'left');
      pdf.setFont('helvetica', 'normal');
      const rTxt = archive.isKgMode
        ? `${p.summaryVal}  •  ${p.standing}`
        : `${p.averagePct !== null ? `${p.averagePct}%` : '—'}  •  ${archive.isJhsMode ? 'Agg' : 'Grd'} ${p.summaryVal}`;
      drawFittedText(pdf, rTxt, rxBox + boxW - 3.0, iy, 44.0, 7.2, 5.8, 'right');
      iy += 5.4;
    });
    if (ov.interventionCount > ov.interventionList.length) {
      pdf.setFont('helvetica', 'italic');
      pdf.setFontSize(6.6);
      pdf.setTextColor(100, 60, 20);
      pdf.text(
        `+ ${ov.interventionCount - ov.interventionList.length} more learner(s) listed in Section 1 & 2 above.`,
        rxBox + 3.0,
        Math.min(iy, y3 + boxH - 11.2)
      );
      pdf.setTextColor(0, 0, 0);
    }
  }

  // Highlight strongest & focus subject inside right box footer
  if (ov.strongestSubject || ov.weakestSubject) {
    pdf.setDrawColor(230, 195, 160);
    pdf.setLineWidth(0.2);
    pdf.line(rxBox + 3.0, y3 + boxH - 9.0, rxBox + boxW - 3.0, y3 + boxH - 9.0);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(6.7);
    const focusTxt = archive.isKgMode
      ? `Strongest Area: ${ov.strongestSubject?.short || '—'} (${ov.strongestSubject?.onTrackRate ?? 0}%)   •   Focus Area: ${ov.weakestSubject?.short || '—'} (${ov.weakestSubject?.onTrackRate ?? 0}%)`
      : `Top Subject: ${ov.strongestSubject?.short || '—'} (${formatScore1(ov.strongestSubject?.meanTotal)}%)   •   Needs Coaching: ${ov.weakestSubject?.short || '—'} (${formatScore1(ov.weakestSubject?.meanTotal)}%)`;
    drawFittedText(pdf, focusTxt, rxBox + 3.0, y3 + boxH - 3.8, boxW - 6.0, 6.8, 5.5, 'left');
  }

  y3 += boxH + 4.5;

  // Compact Grading Interpretation Strip
  pdf.setFillColor(244, 244, 245);
  pdf.setDrawColor(160, 160, 160);
  pdf.setLineWidth(0.25);
  pdf.rect(marginX, y3, usableW, 6.8, 'FD');
  pdf.setFont('helvetica', 'bold');
  const scaleText = archive.isKgMode
    ? `NaCCA KG SCALE:  ${KG_PROFICIENCY_SCALE.map((t) => `${t.code} = ${t.label}`).join('   |   ')}`
    : 'GES GRADING SCALE:  1 (90–100 Highest)  |  2 (80–89 Higher)  |  3 (70–79 High)  |  4 (60–69 High Avg)  |  5 (55–59 Avg)  |  6 (50–54 Low Avg)  |  7 (40–49 Low)  |  8 (35–39 Lower)  |  9 (0–34 Lowest)';
  drawFittedText(pdf, scaleText, centerX, y3 + 4.5, usableW - 6.0, 6.7, 5.4, 'center');

  // 3.4 Official Certification, Sign-Off & School Stamp Box (Pinned cleanly near bottom)
  const sigBlockY = Math.max(y3 + 18.0, 168.0);
  pdf.setDrawColor(0, 0, 0);
  pdf.setLineWidth(0.45);

  const leftSigCenter = marginX + 54.0;
  const midSigCenter = marginX + 162.0;

  pdf.line(leftSigCenter - 38.0, sigBlockY, leftSigCenter + 38.0, sigBlockY);
  pdf.line(midSigCenter - 38.0, sigBlockY, midSigCenter + 38.0, sigBlockY);

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8.2);
  pdf.text(archive.isKgMode ? 'CLASS FACILITATOR SIGNATURE' : 'FORM MASTER / CLASS TEACHER', leftSigCenter, sigBlockY + 4.5, { align: 'center' });
  pdf.text("HEADTEACHER'S SIGNATURE", midSigCenter, sigBlockY + 4.5, { align: 'center' });

  pdf.setFontSize(7.8);
  if (h.classTeacherName) {
    drawFittedText(pdf, h.classTeacherName, leftSigCenter, sigBlockY + 8.6, 76.0, 7.8, 6.2, 'center');
  }
  if (h.headTeacherName) {
    drawFittedText(pdf, h.headTeacherName, midSigCenter, sigBlockY + 8.6, 76.0, 7.8, 6.2, 'center');
  }
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(7.2);
  pdf.text('Date: ____________________', leftSigCenter, sigBlockY + 13.0, { align: 'center' });
  pdf.text('Date: ____________________', midSigCenter, sigBlockY + 13.0, { align: 'center' });

  // Official Dashed School Stamp Box
  const stampX = marginX + usableW - 46.0;
  const stampY = sigBlockY - 9.0;
  pdf.setLineDashPattern([1.6, 1.2], 0);
  pdf.setDrawColor(90, 90, 90);
  pdf.setLineWidth(0.35);
  pdf.roundedRect(stampX, stampY, 45.0, 21.0, 1.5, 1.5);
  pdf.setLineDashPattern([], 0);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(6.6);
  pdf.setTextColor(100, 100, 100);
  pdf.text('OFFICIAL SCHOOL', stampX + 22.5, stampY + 9.4, { align: 'center' });
  pdf.text('STAMP & SEAL', stampX + 22.5, stampY + 13.2, { align: 'center' });
  pdf.setTextColor(0, 0, 0);

  // Add running "Page X of Y" footers across every sheet
  drawRunningFooters(pdf, archive);

  const resolvedFilename = filename || buildTermlyArchiveFilename(archive);
  if (download && typeof window !== 'undefined' && typeof document !== 'undefined') {
    triggerPdfDownload(pdf, resolvedFilename);
  }

  return {
    pdf,
    filename: resolvedFilename,
    pageCount: pdf.getNumberOfPages(),
    rowCount: archive.rankedRows.length,
  };
}

/**
 * Generates self-contained A4 Landscape HTML for direct browser printing via isolated iframe.
 */
export function buildTermlyArchivePrintHtml({
  model = null,
  computedResults = [],
  teacherSubjects = [],
  metadata = {},
  institution = null,
  viewingTerm = '',
  termData = null,
} = {}) {
  const archive =
    model ||
    prepareTermlyArchiveModel({
      computedResults,
      teacherSubjects,
      metadata,
      institution,
      viewingTerm,
      termData,
    });
  const h = archive.header;
  const ov = archive.overview;
  const subHeaders = archive.subjects
    .map(
      (s) =>
        `<th>${escapeHtml(s.short)}<span class="sub">${escapeHtml(
          archive.isKgMode ? 'Rating / Note' : archive.isJhsMode ? `${s.subLabel} • S/E` : 'Tot(G) / S·E'
        )}</span></th>`
    )
    .join('');

  const sec1Rows = archive.rankedRows
    .map((r, idx) => {
      const subTds = archive.subjects
        .map((s) => {
          const c = r.cells[s.key];
          if (archive.isKgMode) {
            return `<td class="l"><div class="top">${escapeHtml(
              c?.isRecorded ? `${c.rating} • ${c.label} (${c.milestonesText})` : 'Pending'
            )}</div>${c?.noteExcerpt ? `<div class="bot">${escapeHtml(c.noteExcerpt)}</div>` : ''}</td>`;
          }
          if (!c?.isRecorded) return `<td class="c muted">—</td>`;
          return `<td class="c"><div class="top${c.isBestSix || !archive.isJhsMode ? ' bold' : ''}">${escapeHtml(c.topText)}</div><div class="bot">${escapeHtml(c.subText)}</div></td>`;
        })
        .join('');
      if (archive.isKgMode) {
        return `<tr class="${r.isPass ? 'pass' : ''}">
          <td class="c">${idx + 1}</td>
          <td class="l bold">${escapeHtml(r.name)}</td>
          <td class="c">${escapeHtml(r.gender)}</td>
          ${subTds}
          <td class="c bold">${escapeHtml(r.summaryVal)}</td>
          <td class="l">${escapeHtml(r.standing)}</td>
          <td class="c">${escapeHtml(r.attendanceDisplay)}</td>
        </tr>`;
      }
      return `<tr class="${r.isPass ? 'pass' : ''}">
        <td class="c">${idx + 1}</td>
        <td class="l bold">${escapeHtml(r.name)}</td>
        <td class="c">${escapeHtml(r.gender)}</td>
        ${subTds}
        <td class="c bold">${escapeHtml(r.isSat ? formatScore1(r.overallTotal) : '—')}</td>
        <td class="c">${escapeHtml(r.averagePct !== null ? `${formatScore1(r.averagePct)}%` : '—')}</td>
        <td class="c bold">${escapeHtml(r.summaryVal)}</td>
        <td class="c bold">${escapeHtml(r.position)}</td>
        <td class="c">${escapeHtml(r.attendanceDisplay)}</td>
      </tr>`;
    })
    .join('');

  const sec2Rows = archive.rankedRows
    .map(
      (r, idx) => `<tr>
        <td class="c">${idx + 1}</td>
        <td class="l bold">${escapeHtml(r.name)}</td>
        <td class="c">${escapeHtml(r.gender)}</td>
        <td class="c bold">${escapeHtml(r.position)}</td>
        <td class="c">${escapeHtml(r.attendanceDetail)}</td>
        <td class="l">${escapeHtml(r.conduct || '—')}</td>
        <td class="l">${escapeHtml(r.interest || '—')}</td>
        <td class="l">${escapeHtml(r.remarks || '—')}</td>
        <td class="l${r.isPass || r.promotedToDisplay ? ' bold' : ''}">${escapeHtml(
          archive.isKgMode ? r.promotedToDisplay || r.socialHabitsSummary || r.standing : r.promotedToDisplay || r.standing
        )}</td>
      </tr>`
    )
    .join('');

  const matrixRows = archive.subjectStats
    .map((st) => {
      if (archive.isKgMode) {
        return `<tr>
          <td class="l bold">${escapeHtml(st.name)}</td>
          <td class="c">${st.assessedCount}</td>
          <td class="c bold">${st.counts.IND}</td>
          <td class="c">${st.counts.DEV}</td>
          <td class="c">${st.counts.EMG}</td>
          <td class="c">${st.counts.NYS}</td>
          <td class="c bold">${st.onTrackCount}</td>
          <td class="c bold">${st.onTrackRate}%</td>
        </tr>`;
      }
      return `<tr>
        <td class="l bold">${escapeHtml(st.name)}</td>
        <td class="c">${st.satCount}</td>
        <td class="c">${escapeHtml(formatScore1(st.meanSba))}</td>
        <td class="c">${escapeHtml(formatScore1(st.meanExam))}</td>
        <td class="c bold">${escapeHtml(formatScore1(st.meanTotal))}</td>
        <td class="c">${escapeHtml(formatScore1(st.highest))}</td>
        <td class="c">${escapeHtml(formatScore1(st.lowest))}</td>
        <td class="c bold">${escapeHtml(st.meanGrade !== null ? String(st.meanGrade) : '—')}</td>
        <td class="c bold">${st.satCount > 0 ? `${st.passRate}%` : '—'}</td>
        ${Array.from({ length: 9 }, (_, i) => `<td class="c">${st.gradeDist[i + 1] > 0 ? st.gradeDist[i + 1] : '·'}</td>`).join('')}
      </tr>`;
    })
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(h.schoolName)} — ${escapeHtml(h.classLevel)} ${escapeHtml(h.term)} Comprehensive Termly Record</title>
<style>
  @page { size: A4 landscape; margin: 8mm; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { margin: 0; font-family: Arial, Helvetica, sans-serif; color: #000; background: #fff; font-size: 7.4pt; }
  .hdr { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 6px; }
  .emblem { width: 48px; height: 48px; object-fit: contain; }
  .hdr-mid { flex: 1; text-align: center; }
  .ges { font-size: 9.5pt; font-weight: 700; }
  .school { font-size: 13.5pt; font-weight: 900; margin-top: 1px; }
  .title { font-size: 9.2pt; font-weight: 800; margin-top: 1px; }
  .meta { font-size: 7.4pt; color: #222; margin-top: 2px; }
  .sec-bar { background: #0f3e36; color: #fff; font-weight: 800; font-size: 8.5pt; padding: 4px 8px; display: flex; justify-content: space-between; margin-bottom: 5px; }
  .page-break { page-break-before: always; }
  table { width: 100%; border-collapse: collapse; border: 1.4px solid #000; }
  thead { display: table-header-group; }
  tr { page-break-inside: avoid; }
  th, td { border: 1px solid #000; padding: 2.5px 3px; }
  thead th { background: #ecf4f2; font-weight: 800; font-size: 7.1pt; text-align: center; }
  .sub { display: block; font-size: 5.8pt; font-weight: 400; color: #333; }
  tr.pass { background: #f6fdf8; }
  td.c { text-align: center; }
  td.l { text-align: left; }
  .bold { font-weight: 700; }
  .muted { color: #888; }
  .top { font-size: 7.1pt; line-height: 1.15; }
  .bot { font-size: 5.7pt; color: #475569; line-height: 1.1; }
  tfoot td { background: #ebf0f2; font-weight: 700; border-top: 1.4px solid #000; }
  .kpis { display: grid; grid-template-columns: repeat(6, 1fr); gap: 6px; margin-bottom: 10px; }
  .kpi { border: 1px solid #0f3e36; background: #f6f9f8; border-radius: 4px; padding: 6px 4px; text-align: center; }
  .kpi-l { font-size: 6.4pt; font-weight: 800; color: #0f3e36; }
  .kpi-v { font-size: 11pt; font-weight: 900; margin: 2px 0; }
  .kpi-s { font-size: 6pt; color: #555; }
  .two-col { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 10px; }
  .box { border: 1px solid #0f3e36; border-radius: 4px; padding: 8px; background: #f6fdf8; }
  .box.warn { border-color: #c2640c; background: #fffaf4; }
  .box h4 { margin: 0 0 6px; font-size: 7.8pt; }
  .list-row { display: flex; justify-content: space-between; font-size: 7.2pt; padding: 2px 0; }
  .scale { margin-top: 8px; background: #f4f4f5; border: 1px solid #999; padding: 4px 6px; text-align: center; font-size: 6.6pt; font-weight: 700; }
  .sigs { display: grid; grid-template-columns: 1fr 1fr 140px; gap: 28px; margin-top: 32px; align-items: end; text-align: center; page-break-inside: avoid; }
  .sig-line { border-top: 1.4px solid #000; padding-top: 4px; font-weight: 800; font-size: 7.8pt; }
  .sig-name { font-size: 7.4pt; font-weight: 700; margin-top: 2px; }
  .stamp { border: 1.2px dashed #555; border-radius: 4px; height: 58px; display: flex; align-items: center; justify-content: center; font-size: 6.5pt; font-weight: 800; color: #555; }
  .foot { margin-top: 6px; font-size: 6.4pt; color: #444; font-style: italic; }
</style>
</head>
<body>
  <header class="hdr">
    <img class="emblem" src="${escapeHtml(GHANA_COA_DATA_URI)}" alt="Ghana Coat of Arms" />
    <div class="hdr-mid">
      <div class="ges">${h.district ? `GHANA EDUCATION SERVICE &bull; ${escapeHtml(h.district)}` : 'GHANA EDUCATION SERVICE'}</div>
      <div class="school">${escapeHtml(h.schoolName)}</div>
      <div class="title">${escapeHtml(h.classLevel)} — ${escapeHtml(h.term)} COMPREHENSIVE ACADEMIC RECORD</div>
      <div style="display:inline-block; background:#0f3e36; color:#fff; font-weight:900; font-size:9.2pt; padding:2px 12px; border-radius:4px; margin:3px 0; letter-spacing:0.04em;">ACADEMIC YEAR: ${escapeHtml(h.academicYear)} &bull; ${escapeHtml(h.term)}</div>
      <div class="meta">Roll: ${ov.registered} (${ov.boysCount}M/${ov.girlsCount}F) | Sat: ${ov.sat} | Class Avg: ${ov.classAveragePct}% | Pass: ${ov.passRate}% | Days Open: ${h.timesOpen} | Reopens: ${escapeHtml(h.reopeningDate)}</div>
    </div>
    ${h.crestSrc ? `<img class="emblem" src="${escapeHtml(h.crestSrc)}" alt="School Crest" />` : '<div class="emblem"></div>'}
  </header>

  <table>
    <thead>
      <tr>
        <th style="width:24px">S/N</th>
        <th style="text-align:left; min-width:130px">Learner Name</th>
        <th style="width:22px">Sex</th>
        ${subHeaders}
        ${archive.isKgMode ? '<th>Score<span class="sub">(%)</span></th><th>Readiness</th><th>Att.</th>' : `<th>Total<span class="sub">(${ov.maxPossibleTotal})</span></th><th>Avg<span class="sub">(%)</span></th><th>${archive.isJhsMode ? 'BECE<span class="sub">Agg</span>' : 'Mean<span class="sub">Grd</span>'}</th><th>Pos</th><th>Att.<span class="sub">(${h.timesOpen})</span></th>`}
      </tr>
    </thead>
    <tbody>${sec1Rows}</tbody>
    <tfoot>
      <tr>
        <td colspan="3" style="text-align:right">${archive.isKgMode ? 'ON-TRACK %:' : 'CLASS MEAN:'}</td>
        ${archive.subjectStats
          .map((st) =>
            archive.isKgMode
              ? `<td class="c">${st.assessedCount > 0 ? `${st.onTrackRate}%` : '—'}</td>`
              : `<td class="c"><div class="top">${st.satCount > 0 ? `${formatScore1(st.meanTotal)} (${st.meanGrade})` : '—'}</div><div class="bot">${st.satCount > 0 ? `${formatScore1(st.meanSba)} / ${formatScore1(st.meanExam)}` : ''}</div></td>`
          )
          .join('')}
        ${archive.isKgMode
          ? `<td class="c">${ov.classAveragePct}%</td><td class="c">${ov.passRate}%</td><td class="c">${ov.meanAttendancePct !== null ? `${ov.meanAttendancePct}%` : '—'}</td>`
          : `<td class="c">${ov.meanTotal !== null ? formatScore1(ov.meanTotal) : '—'}</td><td class="c">${ov.sat > 0 ? `${ov.classAveragePct}%` : '—'}</td><td class="c">${escapeHtml(archive.isJhsMode ? String(ov.meanAggregate ?? '—') : String(ov.overallMeanGrade ?? '—'))}</td><td class="c">—</td><td class="c">${ov.meanAttendancePct !== null ? `${ov.meanAttendancePct}%` : '—'}</td>`}
      </tr>
    </tfoot>
  </table>
  <div class="foot">Cell Format — Top: Total Score 100% (Grade 1–9) • Bottom: SBA 50% / Exam 50% • Ranked Best to Worst.</div>

  <div class="page-break">
    <div class="sec-bar">
      <span>${escapeHtml(h.schoolName)} — SECTION 2: ATTENDANCE, CONDUCT, INTEREST, REMARKS &amp; STANDING</span>
      <span>ACADEMIC YEAR: ${escapeHtml(h.academicYear)} &bull; ${escapeHtml(h.classLevel)} &bull; ${escapeHtml(h.term)}</span>
    </div>
    <table>
      <thead>
        <tr>
          <th style="width:24px">S/N</th>
          <th style="text-align:left">Learner Name</th>
          <th style="width:22px">Sex</th>
          <th style="width:30px">${archive.isKgMode ? 'Age' : 'Pos'}</th>
          <th style="width:58px">Attendance (${h.timesOpen})</th>
          <th style="text-align:left">Conduct &amp; Attitude</th>
          <th style="text-align:left">Interest / Talent</th>
          <th style="text-align:left">${archive.isKgMode ? "Facilitator's Remarks" : "Class Teacher's Remarks"}</th>
          <th style="text-align:left">${archive.isKgMode ? 'Habits / Transition' : 'Standing / Promotion'}</th>
        </tr>
      </thead>
      <tbody>${sec2Rows}</tbody>
    </table>
  </div>

  <div class="page-break">
    <div class="sec-bar">
      <span>${escapeHtml(h.schoolName)} — SECTION 3: TERM STATISTICAL SUMMARY, GRADE MATRIX &amp; SIGN-OFF</span>
      <span>ACADEMIC YEAR: ${escapeHtml(h.academicYear)} &bull; ${escapeHtml(h.classLevel)} &bull; ${escapeHtml(h.term)}</span>
    </div>
    <div class="kpis">
      <div class="kpi"><div class="kpi-l">TOTAL ROLL</div><div class="kpi-v">${ov.registered}</div><div class="kpi-s">${ov.boysCount} Boys • ${ov.girlsCount} Girls</div></div>
      <div class="kpi"><div class="kpi-l">LEARNERS SAT</div><div class="kpi-v">${ov.sat} / ${ov.registered}</div><div class="kpi-s">${ov.registered > 0 ? Math.round((ov.sat / ov.registered) * 100) : 0}% Coverage</div></div>
      <div class="kpi"><div class="kpi-l">CLASS AVERAGE</div><div class="kpi-v">${ov.classAveragePct}%</div><div class="kpi-s">${ov.meanTotal !== null ? `Mean: ${ov.meanTotal}/${ov.maxPossibleTotal}` : 'NaCCA KG'}</div></div>
      <div class="kpi"><div class="kpi-l">${archive.isKgMode ? 'ON-TRACK RATE' : archive.isJhsMode ? 'BECE PASS (6–30)' : 'PASS RATE'}</div><div class="kpi-v">${ov.passRate}%</div><div class="kpi-s">${ov.passCount} of ${ov.sat} learners</div></div>
      <div class="kpi"><div class="kpi-l">GENDER SPLIT</div><div class="kpi-v">${ov.boysAvgPct ?? '—'}% | ${ov.girlsAvgPct ?? '—'}%</div><div class="kpi-s">Boys | Girls</div></div>
      <div class="kpi"><div class="kpi-l">ATTENDANCE</div><div class="kpi-v">${ov.meanAttendancePct !== null ? `${ov.meanAttendancePct}%` : '—'}</div><div class="kpi-s">${h.timesOpen} days open</div></div>
    </div>

    <table>
      <thead>
        <tr>
          <th style="text-align:left">Subject</th>
          ${archive.isKgMode
            ? '<th>Assessed</th><th>IND</th><th>DEV</th><th>EMG</th><th>NYS</th><th>On-Track</th><th>On-Track %</th>'
            : '<th>Sat</th><th>Mean SBA</th><th>Mean Exam</th><th>Mean Tot</th><th>High</th><th>Low</th><th>Mean Grd</th><th>Pass %</th><th>G1</th><th>G2</th><th>G3</th><th>G4</th><th>G5</th><th>G6</th><th>G7</th><th>G8</th><th>G9</th>'}
        </tr>
      </thead>
      <tbody>${matrixRows}</tbody>
    </table>

    <div class="two-col">
      <div class="box">
        <h4>TOP 5 PERFORMERS THIS TERM</h4>
        ${ov.topPerformers.map((p, i) => `<div class="list-row"><strong>${archive.isKgMode ? `${i + 1}.` : escapeHtml(p.position)} ${escapeHtml(p.name)}</strong><span>${escapeHtml(archive.isKgMode ? p.summaryVal : `${formatScore1(p.overallTotal)} (${p.averagePct}%)`)}</span></div>`).join('') || '<div>No records yet.</div>'}
      </div>
      <div class="box warn">
        <h4>PRIORITY SUPPORT SUMMARY (${ov.interventionCount})</h4>
        ${ov.interventionList.map((p) => `<div class="list-row"><strong>${escapeHtml(p.name)}</strong><span>${escapeHtml(archive.isKgMode ? p.standing : `${p.averagePct ?? '—'}% • ${archive.isJhsMode ? 'Agg' : 'Grd'} ${p.summaryVal}`)}</span></div>`).join('') || '<div>All learners met the benchmark.</div>'}
      </div>
    </div>

    <div class="scale">${archive.isKgMode
      ? escapeHtml(`NaCCA KG SCALE: ${KG_PROFICIENCY_SCALE.map((t) => `${t.code} = ${t.label}`).join('  |  ')}`)
      : 'GES GRADING SCALE: 1 (90–100 Highest) | 2 (80–89 Higher) | 3 (70–79 High) | 4 (60–69 High Avg) | 5 (55–59 Avg) | 6 (50–54 Low Avg) | 7 (40–49 Low) | 8 (35–39 Lower) | 9 (0–34 Lowest)'}</div>

    <div class="sigs">
      <div><div class="sig-line">${archive.isKgMode ? 'CLASS FACILITATOR SIGNATURE' : 'FORM MASTER / CLASS TEACHER'}</div><div class="sig-name">${escapeHtml(h.classTeacherName)}</div><div>Date: _________________</div></div>
      <div><div class="sig-line">HEADTEACHER'S SIGNATURE</div><div class="sig-name">${escapeHtml(h.headTeacherName)}</div><div>Date: _________________</div></div>
      <div class="stamp">OFFICIAL SCHOOL<br/>STAMP &amp; SEAL</div>
    </div>
  </div>
</body>
</html>`;
}

/**
 * Prints the Comprehensive Termly Class Performance Record directly via an isolated A4 Landscape print iframe.
 */
export async function printTermlyArchive(options = {}) {
  const html = buildTermlyArchivePrintHtml(options);
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { printed: false, html };
  }

  return new Promise((resolve, reject) => {
    try {
      const iframe = document.createElement('iframe');
      iframe.setAttribute('aria-hidden', 'true');
      iframe.style.position = 'fixed';
      iframe.style.right = '0';
      iframe.style.bottom = '0';
      iframe.style.width = '0';
      iframe.style.height = '0';
      iframe.style.border = '0';
      document.body.appendChild(iframe);

      const cleanup = () => {
        setTimeout(() => {
          try {
            if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
          } catch {
            // ignore cleanup errors
          }
        }, 1200);
      };

      iframe.onload = () => {
        try {
          const win = iframe.contentWindow;
          win.focus();
          win.print();
          cleanup();
          resolve({ printed: true });
        } catch (err) {
          cleanup();
          reject(err);
        }
      };

      iframe.srcdoc = html;
    } catch (err) {
      reject(err);
    }
  });
}
