import {
  SCHOOL_LEVELS,
  filterActiveSubjectsForLevel,
  getDefaultSubjectsListForLevel,
  resolveSchoolLevel,
} from '../constants/curriculum.js';
import { calculateGrade, computeJhsBeceAggregate } from './calculations.js';
import { resolveHeadTeacherName } from './parentReportHelpers.js';
import { GHANA_COA_DATA_URI } from './logoAsset.js';

const broadsheetImageCache = new Map();

const SUBJECT_SHORT_MAP = {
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
  HISTORY: 'HIST',
  OWOP: 'OWOP',
  PE: 'P.E.',
  'LANG. & LIT.': 'LIT',
  NUMERACY: 'NUM',
  CREATIVITY: 'CREAT',
};

function sanitizeFileSegment(raw = '', fallback = 'Broadsheet') {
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

export function isJhsCoreSubject(subOrName = '') {
  const txt =
    typeof subOrName === 'string'
      ? subOrName
      : `${subOrName?.name || ''} ${subOrName?.key || ''}`;
  const clean = String(txt || '').trim();
  return (
    /\benglish\b|^eng\.?\s*lang/i.test(clean) ||
    /\bmath/i.test(clean) ||
    /\bscience\b/i.test(clean) ||
    /\bsocial\s*studies\b|^social$/i.test(clean)
  );
}

export function getShortSubjectLabel(sub = {}) {
  const keyUpper = String(sub.key || '').trim().toUpperCase();
  if (SUBJECT_SHORT_MAP[keyUpper]) return SUBJECT_SHORT_MAP[keyUpper];
  const nameUpper = String(sub.name || keyUpper).trim().toUpperCase();
  if (SUBJECT_SHORT_MAP[nameUpper]) return SUBJECT_SHORT_MAP[nameUpper];
  if (/\benglish\b/i.test(nameUpper)) return 'ENG';
  if (/\bmath/i.test(nameUpper)) return 'MATH';
  if (/\bscience\b/i.test(nameUpper)) return 'SCI';
  if (/\bsocial\b/i.test(nameUpper)) return 'SOC';
  if (/\bcareer\b/i.test(nameUpper)) return 'C.TEC';
  if (/\bcomput/i.test(nameUpper)) return 'COMP';
  if (/\breligious\b|\brme\b/i.test(nameUpper)) return 'RME';
  if (/\bghana/i.test(nameUpper)) return 'GH.L';
  if (/\bcreative\b/i.test(nameUpper)) return 'C.ART';
  if (/\bhistory\b/i.test(nameUpper)) return 'HIST';
  if (/\bfrench\b/i.test(nameUpper)) return 'FRE';
  if (/\barabic\b/i.test(nameUpper)) return 'ARA';
  return (keyUpper || nameUpper).slice(0, 5);
}

function normalizeGenderShort(g) {
  const u = String(g || '').trim().toUpperCase();
  if (u === 'M' || u === 'MALE' || u === 'BOY') return 'M';
  if (u === 'F' || u === 'FEMALE' || u === 'GIRL') return 'F';
  return '—';
}

/**
 * Prepares the unified Grades-Only Master Broadsheet data model used by:
 * 1. ConsolidatedView.jsx (on-screen executive sheet)
 * 2. generateClassBroadsheetPdf() (saved Landscape A4 PDF)
 * 3. printClassBroadsheet() (isolated Landscape A4 direct print)
 */
export function prepareClassBroadsheetModel({
  computedResults = [],
  teacherSubjects = [],
  metadata = {},
  institution = null,
  viewingTerm = '',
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
      key: sub.name, // lookup key in computedResults[i].subjects
      code: sub.key || sub.name,
      name: sub.name,
      short: getShortSubjectLabel(sub),
      group: isJhsMode ? (core ? 'CORE' : 'ELECTIVE') : isKgMode ? 'AREA' : 'SUBJECT',
      subLabel: isJhsMode ? (core ? 'Core' : 'Elec') : isKgMode ? 'Area' : 'Grd',
    };
  });

  // For JHS, place the 4 compulsory Core subjects first (matching WAEC / Basic 9 broadsheet)
  const orderedSubjects = isJhsMode
    ? [
        ...enrichedSubs.filter((s) => s.group === 'CORE'),
        ...enrichedSubs.filter((s) => s.group !== 'CORE'),
      ]
    : enrichedSubs;

  const subjectLookupNames = orderedSubjects.map((s) => s.key);
  const subjectCount = Math.max(orderedSubjects.length, 1);

  const rows = (Array.isArray(computedResults) ? computedResults : []).map((stu) => {
    const subjectsObj = stu?.subjects && typeof stu.subjects === 'object' ? stu.subjects : {};
    const sex = normalizeGenderShort(stu?.gender);

    if (isKgMode) {
      const cells = {};
      orderedSubjects.forEach((sub) => {
        const res = subjectsObj[sub.key] || {};
        cells[sub.key] = {
          display: res.rating || '—',
          isRecorded: Boolean(res.rating),
          isBestSix: false,
          numericGrade: null,
        };
      });
      const isOnTrack =
        (stu.masteryCounts?.IND || 0) + (stu.masteryCounts?.DEV || 0) > 0 &&
        (stu.masteryCounts?.NYS || 0) === 0;
      return {
        sn: stu.sn,
        name: String(stu.name || '').trim().toUpperCase(),
        gender: sex,
        cells,
        aggregate: null,
        meanGrade: null,
        summaryVal: stu.readinessScore !== null && stu.readinessScore !== undefined ? `${stu.readinessScore}%` : '—',
        standing: stu.readinessStatus || 'In Progress',
        isPass: isOnTrack,
        isSat: (stu.assessedCount || 0) > 0,
        position: '—',
        rankNum: Number(stu.sn) || 999,
        overallTotal: stu.overallTotal || 0,
        raw: stu,
      };
    }

    // JHS & Primary: Grades Only (1-9); unentered 0-score cells render as '—'
    const cells = {};
    let recordedCount = 0;
    let gradeSum = 0;

    orderedSubjects.forEach((sub) => {
      const res = subjectsObj[sub.key] || {};
      const total = Number(res.total) || 0;
      const scaledSba = Number(res.scaledSba) || 0;
      const scaledExam = Number(res.scaledExam) || 0;
      const isRecorded = total > 0 || scaledSba > 0 || scaledExam > 0;
      const parsedGrade = Number.parseInt(String(res.grade ?? '').trim(), 10);
      const numericGrade =
        isRecorded
          ? Number.isInteger(parsedGrade) && parsedGrade >= 1 && parsedGrade <= 9
            ? parsedGrade
            : Number.parseInt(calculateGrade(total).grade, 10) || 9
          : null;

      if (isRecorded && numericGrade !== null) {
        recordedCount += 1;
        gradeSum += numericGrade;
      }

      cells[sub.key] = {
        display: isRecorded && numericGrade !== null ? String(numericGrade) : '—',
        isRecorded,
        isBestSix: false,
        numericGrade,
        total,
      };
    });

    const isSat = recordedCount > 0;
    const meanGrade = isSat ? Math.round((gradeSum / recordedCount) * 10) / 10 : null;
    const avgScore = (Number(stu.overallTotal) || 0) / subjectCount;

    let aggregate = null;
    let standing = 'Pending';
    let isPass = false;

    if (isJhsMode) {
      const aggInfo = computeJhsBeceAggregate(subjectsObj, subjectLookupNames);
      aggregate = aggInfo.aggregate;
      // Highlight Best-6 subjects (4 Core + Best 2 Electives) just like Basic 9 broadsheet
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
        isPass = avgScore >= 50;
        standing = isPass ? 'Pass' : 'Needs Intervention';
      }
    } else if (isSat) {
      isPass = avgScore >= 50;
      standing = isPass ? 'Pass' : 'Needs Intervention';
    }

    const parsedPos = Number.parseInt(String(stu.overallRank || ''), 10);
    return {
      sn: stu.sn,
      name: String(stu.name || '').trim().toUpperCase(),
      gender: sex,
      cells,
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
      position: isSat ? String(stu.overallRank || '—') : '—',
      rankNum: isSat && Number.isFinite(parsedPos) ? parsedPos : 9999,
      overallTotal: Number(stu.overallTotal) || 0,
      avgScore,
      raw: stu,
    };
  });

  // Sort ranked best to worst (KG keeps S/N roster order)
  const rankedRows = [...rows].sort((a, b) => {
    if (isKgMode) return (Number(a.sn) || 0) - (Number(b.sn) || 0);
    if (a.rankNum !== b.rankNum) return a.rankNum - b.rankNum;
    if (isJhsMode && a.aggregate !== null && b.aggregate !== null && a.aggregate !== b.aggregate) {
      return a.aggregate - b.aggregate;
    }
    if (b.overallTotal !== a.overallTotal) return b.overallTotal - a.overallTotal;
    return (Number(a.sn) || 0) - (Number(b.sn) || 0);
  });

  // Subject Class Mean Grades (or KG predominant rating)
  const subjectMeans = orderedSubjects.map((sub) => {
    if (isKgMode) {
      const counts = { IND: 0, DEV: 0, EMG: 0, NYS: 0 };
      let assessed = 0;
      rankedRows.forEach((r) => {
        const code = r.cells[sub.key]?.display;
        if (code && counts[code] !== undefined) {
          counts[code] += 1;
          assessed += 1;
        }
      });
      const topCode = assessed > 0 ? Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0] : '—';
      return { key: sub.key, display: topCode, meanGrade: null, isWritten: assessed > 0 };
    }

    let sum = 0;
    let count = 0;
    rankedRows.forEach((r) => {
      const c = r.cells[sub.key];
      if (c?.isRecorded && c.numericGrade !== null) {
        sum += c.numericGrade;
        count += 1;
      }
    });
    const meanGrade = count > 0 ? Math.round((sum / count) * 10) / 10 : null;
    return {
      key: sub.key,
      display: meanGrade !== null ? String(meanGrade) : '—',
      meanGrade,
      isWritten: count > 0,
    };
  });

  const registered = rankedRows.length;
  const satRows = rankedRows.filter((r) => r.isSat);
  const sat = satRows.length;
  const passCount = satRows.filter((r) => r.isPass).length;
  const passRate = sat > 0 ? Math.round((passCount / sat) * 1000) / 10 : 0;

  const aggValues = satRows.map((r) => r.aggregate).filter((v) => v !== null && Number.isFinite(v));
  const meanAggregate =
    aggValues.length > 0
      ? Math.round((aggValues.reduce((s, v) => s + v, 0) / aggValues.length) * 10) / 10
      : null;

  const meanGradeValues = satRows.map((r) => r.meanGrade).filter((v) => v !== null && Number.isFinite(v));
  const overallMeanGrade =
    meanGradeValues.length > 0
      ? Math.round((meanGradeValues.reduce((s, v) => s + v, 0) / meanGradeValues.length) * 10) / 10
      : null;

  const meanTotal =
    !isKgMode && sat > 0
      ? Math.round((satRows.reduce((s, r) => s + (Number(r.overallTotal) || 0), 0) / sat) * 10) / 10
      : null;
  const maxPossibleTotal = orderedSubjects.length * 100;

  const schoolName = String(institution?.schoolName || metadata?.schoolName || 'BASIC SCHOOL').trim().toUpperCase();
  const district = String(metadata?.district || institution?.district || '').trim().toUpperCase();
  const classLevel = String(metadata?.classLevel || 'CLASS').trim().toUpperCase();
  const termRaw = String(viewingTerm || metadata?.term || 'TERM 1').trim().toUpperCase();
  const academicYear = String(metadata?.academicYear || institution?.academicYear || '2026/2027').trim();
  const headTeacherName = resolveHeadTeacherName(institution, metadata).toUpperCase();
  const classTeacherName = String(metadata?.teacherName || metadata?.classTeacherName || '').trim().toUpperCase();
  const crestSrc = String(institution?.schoolCrestUrl || metadata?.schoolCrestUrl || '').trim();

  const sheetTitle = isKgMode
    ? `${classLevel} — ${termRaw} DEVELOPMENTAL MASTERY BROADSHEET`
    : isJhsMode
    ? `${classLevel} — ${termRaw} GRADES & MASTER AGGREGATE SHEET (RANKED BEST TO WORST)`
    : `${classLevel} — ${termRaw} GRADES & MASTER BROADSHEET (RANKED BEST TO WORST)`;

  const summaryLine = isKgMode
    ? `Academic Year: ${academicYear} | No. On Roll: ${registered} | Assessed: ${sat} | On-Track Mastery: ${passRate}% (${passCount}/${sat}) | IND / DEV / EMG / NYS`
    : isJhsMode
    ? `Academic Year: ${academicYear} | No. On Roll: ${registered} | Sat: ${sat} | Pass Rate (Agg 6–30): ${passRate}% (${passCount}/${sat}) | Aggregate = 4 Core + Best 2 Electives`
    : `Academic Year: ${academicYear} | No. On Roll: ${registered} | Sat: ${sat} | Pass Rate: ${passRate}% (${passCount}/${sat}) | Grades Scale: 1 (Highest) to 9 (Lowest)`;

  return {
    schoolLevel,
    isKgMode,
    isJhsMode,
    subjects: orderedSubjects,
    rankedRows,
    subjectMeans,
    overview: {
      registered,
      sat,
      passCount,
      passRate,
      meanAggregate,
      overallMeanGrade,
      meanTotal,
      maxPossibleTotal,
    },
    header: {
      schoolName,
      district,
      classLevel,
      term: termRaw,
      academicYear,
      headTeacherName,
      classTeacherName,
      crestSrc,
      sheetTitle,
      summaryLine,
    },
  };
}

async function resolveEmblemAsset(src, targetSizePx = 260) {
  const cleanSrc = String(src || '').trim();
  if (!cleanSrc) return null;
  if (broadsheetImageCache.has(cleanSrc)) return broadsheetImageCache.get(cleanSrc);

  if (typeof window === 'undefined' || typeof document === 'undefined' || typeof Image === 'undefined') {
    if (/^data:image\/(png|jpeg|jpg);base64,/i.test(cleanSrc)) {
      const format = /^data:image\/jpe?g/i.test(cleanSrc) ? 'JPEG' : 'PNG';
      const asset = { dataUrl: cleanSrc, width: 1, height: 1, format };
      broadsheetImageCache.set(cleanSrc, asset);
      return asset;
    }
    return null;
  }

  const isDirectRaster = /^data:image\/(png|jpeg|jpg);base64,/i.test(cleanSrc);

  return new Promise((resolve) => {
    const img = new Image();
    let done = false;
    const finish = (val) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (val) broadsheetImageCache.set(cleanSrc, val);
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
  const aspect = (asset.width || 1) / (asset.height || 1);
  let drawW = boxW;
  let drawH = boxH;
  if (aspect > 1) drawH = boxW / aspect;
  else if (aspect < 1) drawW = boxH * aspect;
  const dx = boxX + (boxW - drawW) / 2;
  const dy = boxY + (boxH - drawH) / 2;
  pdf.addImage(asset.dataUrl, asset.format || 'PNG', dx, dy, drawW, drawH, alias, 'FAST');
}

function drawFittedText(pdf, text, x, y, maxW, maxPt, minPt = 7.2, align = 'left') {
  const str = String(text ?? '');
  let size = maxPt;
  pdf.setFontSize(size);
  if (maxW > 0) {
    while (size > minPt && pdf.getTextWidth(str) > maxW) {
      size = Math.max(minPt, Number((size - 0.25).toFixed(2)));
      pdf.setFontSize(size);
    }
  }
  pdf.text(str, x, y, { align });
  return size;
}

function triggerPdfDownload(pdf, filename) {
  const blob = pdf.output('blob');
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    return;
  }
  pdf.save(filename);
}

/**
 * Generates and downloads an executive A4 Landscape Grades-Only Master Broadsheet PDF
 * matching the exact layout, +2pt typography, column order (Pos last), and official GES header/signatures
 * of the Basic 9 Master Aggregate Sheet.
 */
export async function generateClassBroadsheetPdf({
  computedResults = [],
  teacherSubjects = [],
  metadata = {},
  institution = null,
  viewingTerm = '',
  model = null,
  download = true,
  filename = '',
} = {}) {
  const bs =
    model ||
    prepareClassBroadsheetModel({
      computedResults,
      teacherSubjects,
      metadata,
      institution,
      viewingTerm,
    });

  if (bs.rankedRows.length === 0) {
    throw new Error('No student records available to save as PDF.');
  }

  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const [coaAsset, crestAsset] = await Promise.all([
    resolveEmblemAsset(GHANA_COA_DATA_URI, 260),
    bs.header.crestSrc ? resolveEmblemAsset(bs.header.crestSrc, 260) : Promise.resolve(null),
  ]);

  const pageW = pdf.internal.pageSize.getWidth(); // 297mm
  const pageH = pdf.internal.pageSize.getHeight(); // 210mm
  const marginX = 9.0;
  const usableW = pageW - marginX * 2; // 279mm
  const centerX = marginX + usableW / 2;

  const subCount = Math.max(bs.subjects.length, 1);
  const wSn = 12.0;
  const wName = bs.isKgMode ? 76.0 : subCount <= 9 ? 65.0 : 54.0;
  const wSex = 10.0;
  const wTotal = bs.isKgMode ? 0 : 16.5;
  const wAgg = bs.isKgMode ? 20.0 : 15.5;
  const wStanding = 35.5;
  const wPos = 14.0;
  const fixedW = wSn + wName + wSex + wTotal + wAgg + wStanding + wPos;
  const wSub = (usableW - fixedW) / subCount;

  const summaryColLabel = bs.isKgMode
    ? { label: 'Mastery', subLabel: '(%)' }
    : bs.isJhsMode
    ? { label: 'BECE', subLabel: 'Agg' }
    : { label: 'Mean', subLabel: 'Grd' };

  const columns = [
    { label: 'S/N', subLabel: '', w: wSn, align: 'center' },
    { label: bs.isKgMode ? 'Learner Name' : 'Candidate / Student Name', subLabel: '', w: wName, align: 'left' },
    { label: 'Sex', subLabel: '', w: wSex, align: 'center' },
    ...bs.subjects.map((sub) => ({
      label: sub.short,
      subLabel: sub.subLabel,
      w: wSub,
      align: 'center',
    })),
    ...(!bs.isKgMode
      ? [{ label: 'Total', subLabel: `(${bs.overview.maxPossibleTotal || subCount * 100})`, w: wTotal, align: 'center' }]
      : []),
    { label: summaryColLabel.label, subLabel: summaryColLabel.subLabel, w: wAgg, align: 'center' },
    { label: 'Standing', subLabel: '', w: wStanding, align: 'left' },
    { label: bs.isKgMode ? 'No.' : 'Pos', subLabel: '', w: wPos, align: 'center' },
  ];

  const drawTableHeader = (startY) => {
    const hdrH = 11.0;
    pdf.setFillColor(244, 244, 245);
    pdf.setDrawColor(0, 0, 0);
    pdf.setLineWidth(0.35);
    pdf.rect(marginX, startY, usableW, hdrH, 'FD');

    let cx = marginX;
    pdf.setTextColor(0, 0, 0);
    columns.forEach((col, i) => {
      if (i > 0) pdf.line(cx, startY, cx, startY + hdrH);
      const tx = col.align === 'center' ? cx + col.w / 2 : cx + 1.8;
      if (col.subLabel) {
        pdf.setFont('helvetica', 'bold');
        drawFittedText(pdf, col.label, tx, startY + 4.8, col.w - 1.6, 9.2, 7.6, col.align);
        pdf.setFont('helvetica', 'normal');
        drawFittedText(pdf, col.subLabel, tx, startY + 9.1, col.w - 1.6, 8.2, 7.0, col.align);
      } else {
        pdf.setFont('helvetica', 'bold');
        drawFittedText(pdf, col.label, tx, startY + 6.8, col.w - 2.0, 9.2, 7.8, col.align);
      }
      cx += col.w;
    });
    return startY + hdrH;
  };

  // --- Page 1 Official GES Title Block ---
  const topY = 7.5;
  const logoSize = 16.5;
  if (coaAsset) addContainedEmblem(pdf, coaAsset, marginX + 2.5, topY, logoSize, logoSize, 'cbs_coa');
  if (crestAsset) addContainedEmblem(pdf, crestAsset, marginX + usableW - logoSize - 2.5, topY, logoSize, logoSize, 'cbs_crest');

  const headerTextMaxW = usableW - (logoSize + 10) * 2;
  pdf.setTextColor(0, 0, 0);
  pdf.setFont('helvetica', 'bold');
  const topLine = bs.header.district
    ? `GHANA EDUCATION SERVICE  •  ${bs.header.district}`
    : 'GHANA EDUCATION SERVICE';
  drawFittedText(pdf, topLine, centerX, topY + 4.2, headerTextMaxW, 11.5, 9.2, 'center');
  drawFittedText(pdf, bs.header.schoolName, centerX, topY + 10.4, headerTextMaxW, 15.5, 12.0, 'center');
  drawFittedText(pdf, bs.header.sheetTitle, centerX, topY + 15.4, headerTextMaxW, 11.2, 9.0, 'center');

  pdf.setFont('helvetica', 'normal');
  drawFittedText(pdf, bs.header.summaryLine, centerX, topY + 20.0, usableW - 4, 9.8, 7.8, 'center');

  let y = drawTableHeader(topY + 23.0);
  const rowH = 6.4;
  const maxContentY = pageH - 11.0;

  bs.rankedRows.forEach((row, idx) => {
    if (y + rowH > maxContentY) {
      pdf.addPage();
      y = drawTableHeader(10.0);
    }

    if (row.isPass) {
      pdf.setFillColor(246, 253, 248);
      pdf.rect(marginX, y, usableW, rowH, 'FD');
    } else {
      pdf.rect(marginX, y, usableW, rowH);
    }

    const rowCells = [
      { text: String(idx + 1), bold: false },
      { text: row.name, bold: true },
      { text: row.gender, bold: false },
      ...bs.subjects.map((sub) => {
        const c = row.cells[sub.key];
        return { text: c?.display || '—', bold: Boolean(c?.isBestSix || (!bs.isJhsMode && c?.isRecorded)) };
      }),
      ...(!bs.isKgMode ? [{ text: row.isSat ? String(row.overallTotal) : '—', bold: true }] : []),
      { text: row.summaryVal, bold: true },
      { text: row.standing, bold: row.isPass },
      { text: bs.isKgMode ? String(row.sn) : row.position, bold: true },
    ];

    let rx = marginX;
    const textY = y + rowH / 2 + 1.25;
    pdf.setLineWidth(0.2);
    pdf.setDrawColor(0, 0, 0);
    rowCells.forEach((cell, ci) => {
      const col = columns[ci];
      if (ci > 0) pdf.line(rx, y, rx, y + rowH);
      pdf.setFont('helvetica', cell.bold ? 'bold' : 'normal');
      const tx = col.align === 'center' ? rx + col.w / 2 : rx + 1.8;
      drawFittedText(pdf, cell.text, tx, textY, col.w - 2.4, 9.1, 7.6, col.align);
      rx += col.w;
    });
    y += rowH;
  });

  // --- Footer: CLASS MEAN GRADE + Signatures ---
  const meanH = 7.4;
  if (y + meanH + 24 > pageH - 8) {
    pdf.addPage();
    y = drawTableHeader(10.0);
  }

  pdf.setFillColor(244, 244, 245);
  pdf.setDrawColor(0, 0, 0);
  pdf.setLineWidth(0.4);
  pdf.rect(marginX, y, usableW, meanH, 'FD');

  const labelSpanW = wSn + wName + wSex;
  const meanTextY = y + meanH / 2 + 1.25;
  pdf.setFont('helvetica', 'bold');
  drawFittedText(
    pdf,
    bs.isKgMode ? 'CLASS TYPICAL RATING:' : 'CLASS MEAN GRADE:',
    marginX + labelSpanW - 2.2,
    meanTextY,
    labelSpanW - 4,
    9.2,
    7.8,
    'right'
  );

  let mx = marginX + labelSpanW;
  bs.subjectMeans.forEach((sm) => {
    pdf.line(mx, y, mx, y + meanH);
    drawFittedText(pdf, sm.display, mx + wSub / 2, meanTextY, wSub - 1.6, 9.0, 7.6, 'center');
    mx += wSub;
  });

  const tailSummary = bs.isKgMode
    ? `${bs.overview.passRate}%`
    : bs.isJhsMode
    ? bs.overview.meanAggregate !== null
      ? String(bs.overview.meanAggregate)
      : '—'
    : bs.overview.overallMeanGrade !== null
    ? String(bs.overview.overallMeanGrade)
    : '—';

  const tailLabel = bs.isKgMode ? 'On-Track' : bs.isJhsMode ? 'Mean Agg' : 'Mean Grd';

  const summaryTail = [
    ...(!bs.isKgMode
      ? [{ w: wTotal, text: bs.overview.meanTotal !== null ? String(bs.overview.meanTotal) : '—', align: 'center' }]
      : []),
    { w: wAgg, text: tailSummary, align: 'center' },
    { w: wStanding, text: tailLabel, align: 'left' },
    { w: wPos, text: '—', align: 'center' },
  ];
  summaryTail.forEach((item) => {
    pdf.line(mx, y, mx, y + meanH);
    const tx = item.align === 'center' ? mx + item.w / 2 : mx + 1.8;
    drawFittedText(pdf, item.text, tx, meanTextY, item.w - 2.4, 9.1, 7.8, item.align);
    mx += item.w;
  });

  y += meanH + 15.0;
  const sigLeftX = marginX + usableW * 0.25;
  const sigRightX = marginX + usableW * 0.75;
  pdf.setLineWidth(0.45);
  pdf.line(sigLeftX - 32, y, sigLeftX + 32, y);
  pdf.line(sigRightX - 32, y, sigRightX + 32, y);

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(9.8);
  pdf.text('FORM MASTER / CLASS TEACHER', sigLeftX, y + 4.8, { align: 'center' });
  pdf.text("HEADMASTER'S SIGNATURE & STAMP", sigRightX, y + 4.8, { align: 'center' });
  if (bs.header.classTeacherName) {
    pdf.setFontSize(9.6);
    pdf.text(bs.header.classTeacherName, sigLeftX, y + 9.2, { align: 'center' });
  }
  if (bs.header.headTeacherName) {
    pdf.setFontSize(9.6);
    pdf.text(bs.header.headTeacherName, sigRightX, y + 9.2, { align: 'center' });
  }

  const resolvedFilename =
    filename ||
    `${sanitizeFileSegment(bs.header.schoolName, 'School')}_${sanitizeFileSegment(bs.header.classLevel, 'Class')}_${sanitizeFileSegment(bs.header.term, 'Term1')}_MasterBroadsheet.pdf`;

  if (download) {
    triggerPdfDownload(pdf, resolvedFilename);
  }

  return {
    pdf,
    filename: resolvedFilename,
    pageCount: pdf.getNumberOfPages(),
    rowCount: bs.rankedRows.length,
  };
}

/**
 * Builds clean A4 Landscape HTML for directly printing the Class Master Broadsheet.
 */
export function buildClassBroadsheetPrintHtml(options = {}) {
  const bs = options.model || prepareClassBroadsheetModel(options);
  if (bs.rankedRows.length === 0) {
    throw new Error('No student records available to print.');
  }

  const topLine = bs.header.district
    ? `GHANA EDUCATION SERVICE &bull; ${escapeHtml(bs.header.district)}`
    : 'GHANA EDUCATION SERVICE';
  const summaryColTitle = bs.isKgMode ? 'Mastery<br/>(%)' : bs.isJhsMode ? 'BECE<br/>Agg' : 'Mean<br/>Grd';
  const tailVal = bs.isKgMode
    ? `${bs.overview.passRate}%`
    : bs.isJhsMode
    ? bs.overview.meanAggregate ?? '—'
    : bs.overview.overallMeanGrade ?? '—';
  const tailLabel = bs.isKgMode ? 'On-Track' : bs.isJhsMode ? 'Mean Agg' : 'Mean Grd';

  const bodyRows = bs.rankedRows
    .map(
      (row, idx) => `<tr class="${row.isPass ? 'pass-row' : ''}">
        <td class="c">${idx + 1}</td>
        <td class="l bold">${escapeHtml(row.name)}</td>
        <td class="c">${escapeHtml(row.gender)}</td>
        ${bs.subjects
          .map((sub) => {
            const c = row.cells[sub.key];
            const isB = Boolean(c?.isBestSix || (!bs.isJhsMode && c?.isRecorded));
            return `<td class="c${isB ? ' bold' : ''}">${escapeHtml(c?.display || '—')}</td>`;
          })
          .join('')}
        ${!bs.isKgMode ? `<td class="c bold">${escapeHtml(row.isSat ? String(row.overallTotal) : '—')}</td>` : ''}
        <td class="c bold">${escapeHtml(row.summaryVal)}</td>
        <td class="l${row.isPass ? ' bold' : ''}">${escapeHtml(row.standing)}</td>
        <td class="c bold">${escapeHtml(bs.isKgMode ? String(row.sn) : row.position)}</td>
      </tr>`
    )
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(bs.header.schoolName)} — ${escapeHtml(bs.header.classLevel)} Broadsheet</title>
<style>
  @page { size: A4 landscape; margin: 9mm; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { margin: 0; font-family: Arial, Helvetica, sans-serif; color: #000; background: #fff; }
  .hdr { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 8px; }
  .emblem { width: 54px; height: 54px; object-fit: contain; }
  .emblem-sp { width: 54px; height: 54px; }
  .hdr-mid { flex: 1; text-align: center; }
  .ges { font-size: 11.5pt; font-weight: 700; }
  .school { font-size: 15.5pt; font-weight: 900; margin-top: 2px; }
  .title { font-size: 11pt; font-weight: 800; margin-top: 2px; }
  .meta { font-size: 9.5pt; margin-top: 3px; }
  table { width: 100%; border-collapse: collapse; border: 1.5px solid #000; font-size: 9.1pt; }
  th, td { border: 1px solid #000; padding: 4px 5px; }
  thead th { background: #f4f4f5; font-weight: 800; font-size: 9pt; text-align: center; }
  thead th.l { text-align: left; }
  .sub-lbl { display: block; font-size: 8pt; font-weight: 400; margin-top: 1px; }
  tr.pass-row { background: #f6fdf8; }
  td.c { text-align: center; }
  td.l { text-align: left; }
  td.bold { font-weight: 700; }
  tfoot td { background: #f4f4f5; font-weight: 800; border-top: 1.5px solid #000; padding: 5px; }
  .sigs { display: grid; grid-template-columns: 1fr 1fr; gap: 80px; margin-top: 28px; text-align: center; page-break-inside: avoid; }
  .sig-line { border-top: 1.4px solid #000; width: 220px; margin: 0 auto 5px; }
  .sig-role { font-size: 9.8pt; font-weight: 800; }
  .sig-name { font-size: 9.5pt; font-weight: 700; margin-top: 2px; }
</style>
</head>
<body>
  <header class="hdr">
    <img class="emblem" src="${escapeHtml(GHANA_COA_DATA_URI)}" alt="Ghana Coat of Arms" />
    <div class="hdr-mid">
      <div class="ges">${topLine}</div>
      <div class="school">${escapeHtml(bs.header.schoolName)}</div>
      <div class="title">${escapeHtml(bs.header.sheetTitle)}</div>
      <div class="meta">${escapeHtml(bs.header.summaryLine)}</div>
    </div>
    ${bs.header.crestSrc ? `<img class="emblem" src="${escapeHtml(bs.header.crestSrc)}" alt="School Crest" />` : '<div class="emblem-sp"></div>'}
  </header>
  <table>
    <thead>
      <tr>
        <th style="width:4.5%">S/N</th>
        <th class="l" style="width:27%">${bs.isKgMode ? 'Learner Name' : 'Candidate / Student Name'}</th>
        <th style="width:4%">Sex</th>
        ${bs.subjects
          .map(
            (s) => `<th>${escapeHtml(s.short)}<span class="sub-lbl">${escapeHtml(s.subLabel)}</span></th>`
          )
          .join('')}
        ${!bs.isKgMode ? `<th style="width:6%">Total<span class="sub-lbl">(${escapeHtml(bs.overview.maxPossibleTotal || bs.subjects.length * 100)})</span></th>` : ''}
        <th style="width:6%">${summaryColTitle}</th>
        <th class="l" style="width:12.5%">Standing</th>
        <th style="width:5%">${bs.isKgMode ? 'No.' : 'Pos'}</th>
      </tr>
    </thead>
    <tbody>${bodyRows}</tbody>
    <tfoot>
      <tr>
        <td colspan="3" style="text-align:right">${bs.isKgMode ? 'CLASS TYPICAL RATING:' : 'CLASS MEAN GRADE:'}</td>
        ${bs.subjectMeans.map((sm) => `<td class="c">${escapeHtml(sm.display)}</td>`).join('')}
        ${!bs.isKgMode ? `<td class="c">${escapeHtml(bs.overview.meanTotal !== null ? String(bs.overview.meanTotal) : '—')}</td>` : ''}
        <td class="c">${escapeHtml(tailVal)}</td>
        <td class="l">${escapeHtml(tailLabel)}</td>
        <td class="c">—</td>
      </tr>
    </tfoot>
  </table>
  <footer class="sigs">
    <div>
      <div class="sig-line"></div>
      <div class="sig-role">FORM MASTER / CLASS TEACHER</div>
      ${bs.header.classTeacherName ? `<div class="sig-name">${escapeHtml(bs.header.classTeacherName)}</div>` : ''}
    </div>
    <div>
      <div class="sig-line"></div>
      <div class="sig-role">HEADMASTER'S SIGNATURE &amp; STAMP</div>
      ${bs.header.headTeacherName ? `<div class="sig-name">${escapeHtml(bs.header.headTeacherName)}</div>` : ''}
    </div>
  </footer>
</body>
</html>`;
}

export async function printClassBroadsheet(options = {}) {
  const html = buildClassBroadsheetPrintHtml(options);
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
          if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
        }, 1200);
      };

      const frameWin = iframe.contentWindow;
      const frameDoc = frameWin?.document || iframe.contentDocument;
      if (!frameWin || !frameDoc) {
        cleanup();
        reject(new Error('Could not initialize print frame.'));
        return;
      }

      frameDoc.open();
      frameDoc.write(html);
      frameDoc.close();

      let triggered = false;
      const triggerPrint = () => {
        if (triggered) return;
        triggered = true;
        try {
          frameWin.focus();
          frameWin.onafterprint = cleanup;
          frameWin.print();
          setTimeout(cleanup, 60000);
          resolve({ printed: true });
        } catch (err) {
          cleanup();
          reject(err);
        }
      };

      const imgs = Array.from(frameDoc.images || []);
      if (imgs.length === 0) {
        setTimeout(triggerPrint, 120);
      } else {
        let settled = 0;
        const onImgDone = () => {
          settled += 1;
          if (settled >= imgs.length) setTimeout(triggerPrint, 80);
        };
        imgs.forEach((img) => {
          if (img.complete) onImgDone();
          else {
            img.addEventListener('load', onImgDone, { once: true });
            img.addEventListener('error', onImgDone, { once: true });
          }
        });
        setTimeout(triggerPrint, 1500);
      }
    } catch (err) {
      reject(err);
    }
  });
}
