import {
  computeJhsBeceAggregate,
  resolveEffectiveParentAdvisory,
} from './calculations.js';
import {
  SCHOOL_LEVELS,
  KG_LEARNING_AREAS,
  KG_PROFICIENCY_SCALE,
  KG_SOCIAL_HABITS,
  getKgProficiencyMeta,
  normalizeKgRatingCode,
  resolveSchoolLevel,
} from '../constants/curriculum.js';
import {
  DEFAULT_TIMES_OPEN,
  REPORT_PRINT_MODES,
  normalizeReportPrintMode,
  resolveHeadTeacherName,
} from './schoolDataHandlers.js';
import { formatReportAttendanceValue } from './parentReportHelpers.js';
import { formatPromotionRowDisplay } from './rolloverHelpers.js';
import { calculateAgeFromDob } from './rosterHelpers.js';
import { GHANA_COA_DATA_URI } from './logoAsset.js';

const TERM_DISPLAY_MAP = {
  'Term 1': 'ONE',
  'Term 2': 'TWO',
  'Term 3': 'THREE',
};

const GRADING_SCALE_ROWS = [
  ['90 - 100', '1', 'Highest'],
  ['80 - 89', '2', 'Higher'],
  ['70 - 79', '3', 'High'],
  ['60 - 69', '4', 'High Average'],
  ['55 - 59', '5', 'Average'],
  ['50 - 54', '6', 'Low Average'],
  ['40 - 49', '7', 'Low'],
  ['35 - 39', '8', 'Lower'],
  ['0 - 34', '9', 'Lowest'],
];

const imagePngCache = new Map();

function sanitizeFileSegment(raw = '', fallback = 'Report') {
  const clean = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 42);
  return clean || fallback;
}

/**
 * Formats an ISO date string ("2026-12-17") into "Dec 17, 2026".
 */
function formatPdfDate(dateStr) {
  if (!dateStr) return '';
  try {
    const clean = String(dateStr).trim();
    const isIsoDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(clean);
    const date = new Date(clean);
    if (Number.isNaN(date.getTime())) return clean;
    return date.toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      ...(isIsoDateOnly ? { timeZone: 'UTC' } : {}),
    });
  } catch {
    return String(dateStr || '');
  }
}

/**
 * Builds a clean, descriptive filename for single or batch report card PDFs.
 */
export function buildReportPdfFilename({
  schoolName = '',
  classLevel = '',
  viewingTerm = 'Term 1',
  pageMode = REPORT_PRINT_MODES.BOTH,
  singleStudentName = '',
} = {}) {
  const normalizedMode = normalizeReportPrintMode(pageMode);
  const modeTag = normalizedMode === REPORT_PRINT_MODES.FIRST_ONLY ? 'Page1Only' : 'FrontAndBack';
  const classTag = sanitizeFileSegment(classLevel, 'Class');
  const termTag = sanitizeFileSegment(viewingTerm, 'Term1');

  if (singleStudentName) {
    const learnerTag = sanitizeFileSegment(singleStudentName, 'Learner');
    return `${learnerTag}_${classTag}_${termTag}_${modeTag}.pdf`;
  }
  const schoolTag = sanitizeFileSegment(schoolName, 'School');
  return `${schoolTag}_${classTag}_${termTag}_${modeTag}.pdf`;
}

/**
 * Computes exact download preview metrics for the verification modal before saving.
 */
export function buildReportPdfSummary({
  students = [],
  scope = 'all',
  selectedStudent = null,
  pageMode = REPORT_PRINT_MODES.BOTH,
  schoolName = '',
  classLevel = '',
  viewingTerm = 'Term 1',
} = {}) {
  const normalizedMode = normalizeReportPrintMode(pageMode);
  const pagesPerLearner = normalizedMode === REPORT_PRINT_MODES.FIRST_ONLY ? 1 : 2;
  const targetStudents =
    scope === 'single' && selectedStudent
      ? [selectedStudent]
      : (Array.isArray(students) ? students : []);
  const learnerCount = targetStudents.length;
  const totalPages = learnerCount * pagesPerLearner;
  const filename = buildReportPdfFilename({
    schoolName,
    classLevel,
    viewingTerm,
    pageMode: normalizedMode,
    singleStudentName: scope === 'single' && selectedStudent ? selectedStudent.name : '',
  });

  return {
    scope: scope === 'single' && selectedStudent ? 'single' : 'all',
    pageMode: normalizedMode,
    pagesPerLearner,
    learnerCount,
    totalPages,
    filename,
    targetStudents,
  };
}

/**
 * Converts an SVG/PNG/JPEG data URL or external image URL into a cached PNG/JPEG asset
 * with exact natural dimensions so jsPDF can render it with aspect-ratio-preserving
 * object-contain scaling. Fails gracefully to null if offline or CORS-blocked.
 */
async function resolveImageAsPngDataUrl(src, targetSizePx = 280) {
  const cleanSrc = String(src || '').trim();
  if (!cleanSrc) return null;
  if (imagePngCache.has(cleanSrc)) return imagePngCache.get(cleanSrc);

  // In non-browser environments (e.g., Node unit tests), skip DOM Image/canvas cleanly
  if (typeof window === 'undefined' || typeof document === 'undefined' || typeof Image === 'undefined') {
    if (/^data:image\/(png|jpeg|jpg);base64,/i.test(cleanSrc)) {
      const format = /^data:image\/jpe?g/i.test(cleanSrc) ? 'JPEG' : 'PNG';
      const fallbackAsset = { dataUrl: cleanSrc, width: 1, height: 1, format };
      imagePngCache.set(cleanSrc, fallbackAsset);
      return fallbackAsset;
    }
    return null;
  }

  const isDirectRasterDataUri = /^data:image\/(png|jpeg|jpg);base64,/i.test(cleanSrc);

  return new Promise((resolve) => {
    const img = new Image();
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      if (val) imagePngCache.set(cleanSrc, val);
      resolve(val);
    };

    const timer = setTimeout(() => {
      if (isDirectRasterDataUri) {
        const format = /^data:image\/jpe?g/i.test(cleanSrc) ? 'JPEG' : 'PNG';
        finish({ dataUrl: cleanSrc, width: 1, height: 1, format });
      } else {
        finish(null);
      }
    }, 4000);

    if (!cleanSrc.startsWith('data:')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => {
      clearTimeout(timer);
      const natW = img.naturalWidth || targetSizePx;
      const natH = img.naturalHeight || targetSizePx;

      if (isDirectRasterDataUri) {
        const format = /^data:image\/jpe?g/i.test(cleanSrc) ? 'JPEG' : 'PNG';
        finish({ dataUrl: cleanSrc, width: natW, height: natH, format });
        return;
      }

      try {
        // Fit longest side to targetSizePx (upscaling small SVGs cleanly, downscaling huge crests)
        const maxSide = Math.max(natW, natH, 1);
        const isSvg = /^data:image\/svg\+xml/i.test(cleanSrc);
        const scale = isSvg ? targetSizePx / maxSide : Math.min(targetSizePx / maxSide, 1);
        const w = Math.max(1, Math.round(natW * scale));
        const h = Math.max(1, Math.round(natH * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          finish(null);
          return;
        }
        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        finish({ dataUrl: canvas.toDataURL('image/png'), width: w, height: h, format: 'PNG' });
      } catch {
        finish(null);
      }
    };
    img.onerror = () => {
      clearTimeout(timer);
      finish(null);
    };
    img.src = cleanSrc;
  });
}

function addContainedImage(pdf, asset, boxX, boxY, boxW, boxH, alias) {
  if (!asset || !asset.dataUrl) return;
  try {
    const natW = Number(asset.width) > 0 ? Number(asset.width) : 1;
    const natH = Number(asset.height) > 0 ? Number(asset.height) : 1;
    const ratio = natW / natH;
    let drawW = boxW;
    let drawH = boxW / ratio;
    if (drawH > boxH) {
      drawH = boxH;
      drawW = boxH * ratio;
    }
    const drawX = boxX + (boxW - drawW) / 2;
    const drawY = boxY + (boxH - drawH) / 2;
    const format = asset.format || (/^data:image\/jpe?g/i.test(asset.dataUrl) ? 'JPEG' : 'PNG');
    pdf.addImage(asset.dataUrl, format, drawX, drawY, drawW, drawH, alias, 'FAST');
  } catch {
    // Ignore emblem decode failures so report PDFs always generate
  }
}

function drawCenteredTruncatedOrWrapped(pdf, text, centerX, startY, maxWidth, lineHeightMm) {
  const lines = pdf.splitTextToSize(String(text || '').trim(), maxWidth);
  lines.forEach((line, idx) => {
    pdf.text(line, centerX, startY + idx * lineHeightMm, { align: 'center' });
  });
  return startY + lines.length * lineHeightMm;
}

function drawFittedSingleLine(pdf, text, x, y, maxWidth, baseFontSize, minFontSize = 7, align = 'left') {
  const clean = String(text ?? '');
  let size = baseFontSize;
  pdf.setFontSize(size);
  while (size > minFontSize && pdf.getTextWidth(clean) > maxWidth) {
    size -= 0.4;
    pdf.setFontSize(size);
  }
  let output = clean;
  if (pdf.getTextWidth(output) > maxWidth) {
    while (output.length > 1 && pdf.getTextWidth(`${output}...`) > maxWidth) {
      output = output.slice(0, -1);
    }
    output = `${output}...`;
  }
  pdf.text(output, x, y, { align });
  pdf.setFontSize(baseFontSize);
}

function drawHeaderBlock(pdf, {
  marginX,
  usableW,
  startY,
  titleText,
  metadata,
  coaPng,
  crestPng,
}) {
  const centerX = marginX + usableW / 2;
  const logoSize = 18.5;
  const centerMaxW = usableW - 44;

  if (coaPng) {
    addContainedImage(pdf, coaPng, marginX, startY, logoSize, logoSize, 'ghana_coa');
  }
  if (crestPng) {
    addContainedImage(pdf, crestPng, marginX + usableW - logoSize, startY, logoSize, logoSize, 'school_crest');
  }

  let y = startY + 4.6;
  pdf.setTextColor(0, 0, 0);
  pdf.setFont('times', 'bold');
  pdf.setFontSize(15);
  pdf.text('GHANA EDUCATION SERVICE', centerX, y, { align: 'center' });
  y += 4.9;

  const district = String(metadata?.district || '').trim().toUpperCase();
  if (district) {
    pdf.setFontSize(9.5);
    pdf.text(district, centerX, y, { align: 'center' });
    y += 4.9;
  }

  const schoolName = String(metadata?.schoolName || 'SCHOOL NAME').trim().toUpperCase();
  pdf.setFontSize(12.2);
  y = drawCenteredTruncatedOrWrapped(pdf, schoolName, centerX, y, centerMaxW, 4.7);

  // Thin divider above report subtitle
  const dividerY = Math.max(y - 0.6, startY + 16.0);
  pdf.setDrawColor(195, 195, 195);
  pdf.setLineWidth(0.22);
  pdf.line(marginX + 20, dividerY, marginX + usableW - 20, dividerY);

  pdf.setFont('times', 'bold');
  pdf.setFontSize(10.5);
  pdf.text(titleText.toUpperCase(), centerX, dividerY + 4.8, { align: 'center' });

  const bottomY = Math.max(dividerY + 7.2, startY + logoSize + 3.0);
  pdf.setDrawColor(0, 0, 0);
  pdf.setLineWidth(0.65);
  pdf.line(marginX, bottomY, marginX + usableW, bottomY);
  return bottomY + 3.2;
}

function drawBioGrid(pdf, { marginX, usableW, startY, rows }) {
  const colGap = 9;
  const colW = (usableW - colGap) / 2;
  const rowH = 6.7;
  let y = startY;

  rows.forEach(([leftLabel, leftVal, rightLabel, rightVal]) => {
    const leftLabelW = 32;
    const rightLabelW = 37;

    // Left pair
    pdf.setFont('times', 'bold');
    pdf.setFontSize(9.2);
    pdf.setTextColor(0, 0, 0);
    pdf.text(leftLabel, marginX, y);
    pdf.setFont('times', 'bold');
    drawFittedSingleLine(pdf, leftVal || '', marginX + leftLabelW + 1, y, colW - leftLabelW - 2, 10.5, 7.8);
    pdf.setDrawColor(115, 115, 115);
    pdf.setLineWidth(0.22);
    pdf.line(marginX + leftLabelW, y + 1.2, marginX + colW, y + 1.2);

    // Right pair
    const rx = marginX + colW + colGap;
    pdf.setFont('times', 'bold');
    pdf.setFontSize(9.2);
    pdf.text(rightLabel, rx, y);
    drawFittedSingleLine(pdf, rightVal || '', rx + rightLabelW + 1, y, colW - rightLabelW - 2, 10.5, 7.8);
    pdf.line(rx + rightLabelW, y + 1.2, rx + colW, y + 1.2);

    y += rowH;
  });

  pdf.setDrawColor(200, 200, 200);
  pdf.setLineWidth(0.22);
  pdf.line(marginX, y - 1.4, marginX + usableW, y - 1.4);
  return y + 3.0;
}

function drawConductAndRemarksBox(pdf, {
  marginX,
  usableW,
  startY,
  maxBottomY,
  conduct,
  interest,
  remarks,
  remarksLabel,
  promotionDisplay,
  compact = false,
}) {
  const rows = [
    { label: 'CONDUCT:', value: String(conduct || '').trim() || 'N/A', bold: true },
    { label: 'INTEREST:', value: String(interest || '').trim() || 'N/A', bold: true },
    { label: remarksLabel.toUpperCase(), value: String(remarks || '').trim() || 'N/A', bold: true },
  ];
  if (promotionDisplay?.value) {
    rows.push({
      label: (promotionDisplay.label || 'PROMOTED TO:').toUpperCase(),
      value: promotionDisplay.value,
      bold: true,
    });
  }

  const padX = 4.0;
  const padY = compact ? 2.8 : 3.8;
  const labelW = 58;
  const valueW = usableW - padX * 2 - labelW - 2;
  const fontSize = compact ? 9.8 : 10.8;
  const lineH = compact ? 4.4 : 5.0;
  const rowGap = compact ? 2.3 : 3.4;

  // Measure wrapped lines first so the box height is exact and never collides with signatures
  const prepared = rows.map((r) => {
    pdf.setFont('times', r.bold ? 'bold' : 'normal');
    pdf.setFontSize(fontSize);
    const wrapped = pdf.splitTextToSize(r.value, valueW).slice(0, 2);
    return { ...r, lines: wrapped.length > 0 ? wrapped : ['N/A'] };
  });

  const totalContentH = prepared.reduce((acc, r) => acc + r.lines.length * lineH + rowGap, 0) - rowGap;
  const boxH = Math.min(totalContentH + padY * 2 + 1.2, Math.max(22, maxBottomY - startY));

  pdf.setFillColor(250, 250, 250);
  pdf.setDrawColor(115, 115, 115);
  pdf.setLineWidth(0.32);
  pdf.roundedRect(marginX, startY, usableW, boxH, 1.5, 1.5, 'FD');

  let y = startY + padY + 3.4;
  prepared.forEach((r) => {
    if (y > startY + boxH - 1.5) return;
    pdf.setTextColor(0, 0, 0);
    pdf.setFont('times', 'bold');
    pdf.setFontSize(compact ? 9.0 : 9.6);
    pdf.text(r.label, marginX + padX, y);

    pdf.setFont('times', r.bold ? 'bold' : 'normal');
    pdf.setFontSize(fontSize);
    const valX = marginX + padX + labelW;
    r.lines.forEach((line, idx) => {
      pdf.text(line, valX, y + idx * lineH);
    });

    const underlineY = y + (r.lines.length - 1) * lineH + 1.2;
    pdf.setDrawColor(125, 125, 125);
    pdf.setLineWidth(0.22);
    pdf.line(valX, underlineY, marginX + usableW - padX, underlineY);

    y += r.lines.length * lineH + rowGap;
  });

  return startY + boxH;
}

function drawSignaturesAndFooter(pdf, {
  marginX,
  usableW,
  pageH,
  contentBottomY = null,
  teacherLabel,
  teacherName,
  headTeacherName,
  totalPages,
}) {
  // Flow signatures & Page 1 footer directly beneath the Conduct/Remarks card (matching Print Preview!)
  // while mathematically clamping inside Page 1 so they can NEVER spill onto Page 2.
  const maxSigLineY = pageH - 22.0;
  const sigLineY =
    contentBottomY !== null
      ? Math.min(maxSigLineY, contentBottomY + 17.5)
      : maxSigLineY;

  const leftCenterX = marginX + usableW * 0.25;
  const rightCenterX = marginX + usableW * 0.75;
  const lineHalfW = 33;

  pdf.setDrawColor(0, 0, 0);
  pdf.setLineWidth(0.5);
  pdf.line(leftCenterX - lineHalfW, sigLineY, leftCenterX + lineHalfW, sigLineY);
  pdf.line(rightCenterX - lineHalfW, sigLineY, rightCenterX + lineHalfW, sigLineY);

  pdf.setTextColor(0, 0, 0);
  pdf.setFont('times', 'bold');
  pdf.setFontSize(9.5);
  pdf.text(teacherLabel.toUpperCase(), leftCenterX, sigLineY + 4.4, { align: 'center' });
  pdf.text("HEADTEACHER'S SIGNATURE", rightCenterX, sigLineY + 4.4, { align: 'center' });

  const rawTeacher = String(teacherName || '').trim();
  const displayTeacher =
    rawTeacher && rawTeacher.toLowerCase() !== 'new teacher' ? rawTeacher.toUpperCase() : '';
  const displayHead = String(headTeacherName || '').trim().toUpperCase();

  pdf.setFont('times', 'bold');
  pdf.setFontSize(10.0);
  if (displayTeacher) {
    drawFittedSingleLine(pdf, displayTeacher, leftCenterX, sigLineY + 9.2, usableW * 0.46, 10.0, 7.8, 'center');
  }
  if (displayHead) {
    drawFittedSingleLine(pdf, displayHead, rightCenterX, sigLineY + 9.2, usableW * 0.46, 10.0, 7.8, 'center');
  }

  // Page 1 footer directly beneath the printed names (NO Madifor attribution on Page 1!)
  const footerLineY = Math.min(pageH - 12.2, sigLineY + 13.5);
  const footerY = footerLineY + 3.8;
  pdf.setDrawColor(200, 200, 200);
  pdf.setLineWidth(0.22);
  pdf.line(marginX, footerLineY, marginX + usableW, footerLineY);
  pdf.setFont('times', 'bold');
  pdf.setFontSize(8.5);
  pdf.text(`Page 1 of ${totalPages}`, marginX + usableW, footerY, { align: 'right' });
}

function drawPage2Continuation(pdf, {
  marginX,
  usableW,
  pageH,
  metadata,
  student,
  displayTerm,
  isKg,
  advisoryInfo,
  totalPages,
}) {
  let y = 20;

  // Continuation header
  pdf.setTextColor(0, 0, 0);
  pdf.setFont('times', 'bold');
  pdf.setFontSize(9.5);
  const schoolLine = [
    String(metadata?.schoolName || '').trim().toUpperCase(),
    String(metadata?.district || '').trim().toUpperCase(),
  ]
    .filter(Boolean)
    .join('  •  ');
  drawFittedSingleLine(pdf, schoolLine, marginX, y, usableW * 0.70, 9.5, 7.5);

  pdf.setFontSize(9);
  const rightTag = `${metadata?.classLevel ? `${metadata.classLevel} • ` : ''}TERM: ${displayTerm}`;
  pdf.text(rightTag.toUpperCase(), marginX + usableW, y, { align: 'right' });

  y += 2.0;
  pdf.setDrawColor(180, 180, 180);
  pdf.setLineWidth(0.2);
  pdf.line(marginX, y, marginX + usableW, y);
  y += 4.0;

  pdf.setFont('times', 'bold');
  pdf.setFontSize(9);
  const sectionTitle = isKg
    ? 'DEVELOPMENTAL PROFICIENCY KEY & EARLY LEARNING ADVISORY'
    : 'GRADING INTERPRETATION & PARENT ACADEMIC ADVISORY';
  pdf.text(sectionTitle, marginX, y);
  drawFittedSingleLine(
    pdf,
    `LEARNER: ${String(student?.name || '').toUpperCase()}`,
    marginX + usableW,
    y,
    usableW * 0.40,
    9,
    7.5,
    'right'
  );

  y += 2.0;
  pdf.setDrawColor(0, 0, 0);
  pdf.setLineWidth(0.45);
  pdf.line(marginX, y, marginX + usableW, y);
  y += 5.0;

  // Key table (9pt compact)
  pdf.setFont('times', 'bold');
  pdf.setFontSize(9);
  pdf.text(
    isKg ? 'NACCA KINDERGARTEN DEVELOPMENTAL PROFICIENCY KEY' : 'GRADING INTERPRETATION',
    marginX,
    y
  );
  y += 2.2;

  const keyCols = isKg
    ? [
        { header: 'CODE', w: 28, align: 'center' },
        { header: 'LEVEL', w: 48, align: 'left' },
        { header: 'DESCRIPTOR', w: usableW - 76, align: 'left' },
      ]
    : [
        { header: 'SCORE RANGE', w: 60, align: 'left' },
        { header: 'GRADE', w: 38, align: 'center' },
        { header: 'INTERPRETATION', w: usableW - 98, align: 'left' },
      ];

  const keyRows = isKg
    ? KG_PROFICIENCY_SCALE.map((t) => [t.code, t.label, t.description])
    : GRADING_SCALE_ROWS;

  const hdrH = 5.8;
  const rowH = isKg ? 6.6 : 5.2;

  // Header background
  pdf.setFillColor(244, 244, 245);
  pdf.setDrawColor(0, 0, 0);
  pdf.setLineWidth(0.35);
  pdf.rect(marginX, y, usableW, hdrH, 'FD');

  let cx = marginX;
  pdf.setFont('times', 'bold');
  pdf.setFontSize(8.8);
  keyCols.forEach((col, i) => {
    if (i > 0) pdf.line(cx, y, cx, y + hdrH);
    const tx = col.align === 'center' ? cx + col.w / 2 : cx + 2.5;
    pdf.text(col.header, tx, y + 4.0, { align: col.align });
    cx += col.w;
  });
  y += hdrH;

  pdf.setLineWidth(0.25);
  keyRows.forEach((row) => {
    pdf.rect(marginX, y, usableW, rowH);
    let rx = marginX;
    row.forEach((cell, i) => {
      const col = keyCols[i];
      if (i > 0) pdf.line(rx, y, rx, y + rowH);
      const isBoldCell = (isKg && i === 0) || (!isKg && i === 1);
      pdf.setFont('times', isBoldCell ? 'bold' : 'normal');
      pdf.setFontSize(8.8);
      const tx = col.align === 'center' ? rx + col.w / 2 : rx + 2.5;
      drawFittedSingleLine(pdf, cell, tx, y + rowH - 1.6, col.w - 4.5, 8.8, 7.2, col.align);
      rx += col.w;
    });
    y += rowH;
  });

  // Outer heavy border for key table
  pdf.setLineWidth(0.45);
  pdf.rect(marginX, y - keyRows.length * rowH - hdrH, usableW, keyRows.length * rowH + hdrH);
  y += 6.5;

  // Parent / Guardian Academic Advisory (9pt)
  pdf.setFont('times', 'bold');
  pdf.setFontSize(9);
  pdf.text(
    isKg ? 'EARLY LEARNING HOME ADVISORY' : 'PARENT / GUARDIAN ACADEMIC ADVISORY',
    marginX,
    y
  );
  if (advisoryInfo?.diagnosticSubtitle) {
    pdf.setFontSize(8.2);
    pdf.setTextColor(70, 70, 70);
    pdf.text(String(advisoryInfo.diagnosticSubtitle).toUpperCase(), marginX + usableW, y, { align: 'right' });
    pdf.setTextColor(0, 0, 0);
  }
  y += 1.6;
  pdf.setDrawColor(0, 0, 0);
  pdf.setLineWidth(0.35);
  pdf.line(marginX, y, marginX + usableW, y);
  y += 2.6;

  pdf.setFont('times', 'normal');
  pdf.setFontSize(9);
  const advPad = 3.2;
  const advLines = pdf.splitTextToSize(String(advisoryInfo?.text || '').trim(), usableW - advPad * 2);
  const advLineH = 4.1;
  const ackHeight = 36;
  const maxAdvBoxH = Math.max(24, pageH - 14 - ackHeight - y - 5);
  const maxAdvLines = Math.max(4, Math.floor((maxAdvBoxH - advPad * 2) / advLineH));
  const clippedAdvLines = advLines.slice(0, maxAdvLines);
  const advBoxH = clippedAdvLines.length * advLineH + advPad * 2;

  pdf.setFillColor(250, 250, 250);
  pdf.setDrawColor(110, 110, 110);
  pdf.setLineWidth(0.3);
  pdf.roundedRect(marginX, y, usableW, advBoxH, 1.5, 1.5, 'FD');

  clippedAdvLines.forEach((line, idx) => {
    pdf.text(line, marginX + advPad, y + advPad + 3.0 + idx * advLineH);
  });
  y += advBoxH + 6.0;

  // Parent / Guardian Acknowledgment Slip
  const slipH = 33;
  pdf.setFillColor(255, 255, 255);
  pdf.setDrawColor(0, 0, 0);
  pdf.setLineWidth(0.35);
  pdf.roundedRect(marginX, y, usableW, slipH, 1.5, 1.5, 'FD');

  const sp = 3.5;
  let sy = y + 4.8;
  pdf.setFont('times', 'bold');
  pdf.setFontSize(9);
  pdf.text('PARENT / GUARDIAN ACKNOWLEDGMENT SLIP', marginX + sp, sy);
  pdf.setFont('times', 'italic');
  pdf.setFontSize(8.2);
  pdf.setTextColor(70, 70, 70);
  pdf.text(
    `Please sign and return copy to ${isKg ? 'class facilitator' : 'class teacher'}`,
    marginX + usableW - sp,
    sy,
    { align: 'right' }
  );
  pdf.setTextColor(0, 0, 0);

  sy += 1.8;
  pdf.setDrawColor(190, 190, 190);
  pdf.setLineWidth(0.2);
  pdf.line(marginX + sp, sy, marginX + usableW - sp, sy);

  sy += 4.0;
  pdf.setFont('times', 'italic');
  pdf.setFontSize(8.8);
  const stmt = isKg
    ? '"I have reviewed my ward\'s Kindergarten developmental report and home play activities above."'
    : '"I have reviewed my ward\'s terminal performance, conduct, and recommendations above."';
  pdf.text(stmt, marginX + sp, sy);

  sy += 4.6;
  pdf.setFont('times', 'bold');
  pdf.setFontSize(8.2);
  pdf.text('PARENT / GUARDIAN COMMENT (OPTIONAL):', marginX + sp, sy);
  sy += 4.8;
  pdf.setDrawColor(130, 130, 130);
  pdf.setLineWidth(0.2);
  pdf.line(marginX + sp, sy, marginX + usableW - sp, sy);

  // 3 signature columns inside slip
  const sigY = y + slipH - 6.0;
  const gap = 8;
  const sigW = (usableW - sp * 2 - gap * 2) / 3;
  pdf.setDrawColor(0, 0, 0);
  pdf.setLineWidth(0.3);
  ['PARENT / GUARDIAN NAME', 'SIGNATURE', 'DATE'].forEach((lbl, idx) => {
    const sx = marginX + sp + idx * (sigW + gap);
    pdf.line(sx, sigY, sx + sigW, sigY);
    pdf.setFont('times', 'bold');
    pdf.setFontSize(8);
    pdf.text(lbl, sx, sigY + 3.4);
  });

  // Page 2 Footer directly below the Acknowledgment Slip (matching Print Preview!)
  const footerLineY = Math.min(pageH - 12.2, y + slipH + 9.0);
  const footerY = footerLineY + 3.8;
  pdf.setDrawColor(200, 200, 200);
  pdf.setLineWidth(0.22);
  pdf.line(marginX, footerLineY, marginX + usableW, footerLineY);
  pdf.setFont('times', 'italic');
  pdf.setFontSize(8.2);
  pdf.setTextColor(80, 80, 80);
  pdf.text('Madifor Technologies (0592664865)', marginX, footerY);
  pdf.setTextColor(0, 0, 0);
  pdf.setFont('times', 'bold');
  pdf.setFontSize(8.5);
  pdf.text(`Page 2 of ${totalPages}`, marginX + usableW, footerY, { align: 'right' });
}

function renderSbaStudentPages(pdf, {
  student,
  result,
  metadata,
  subjects,
  rollCount,
  displayTerm,
  viewingTerm,
  institution,
  showPage2,
  totalPages,
  autoPromotedTo,
  coaPng,
  crestPng,
}) {
  const marginX = 13.5;
  const marginRight = 18.0;
  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();
  const usableW = pageW - marginX - marginRight;
  const schoolLevel = resolveSchoolLevel(metadata?.classLevel, metadata?.level);
  const isJhsReport = schoolLevel === SCHOOL_LEVELS.JHS;
  const headTeacherName = resolveHeadTeacherName(institution, metadata);
  const overallMax = metadata?.timesOpen || DEFAULT_TIMES_OPEN;
  const maxScore = (subjects.length || 10) * 100;

  const jhsAggregate = isJhsReport
    ? computeJhsBeceAggregate(result.subjects, subjects.map((s) => s.key))
    : null;

  const resolvedPromotedTo =
    viewingTerm === 'Term 3'
      ? (String(student.promotedTo || '').trim() || String(autoPromotedTo || '').trim())
      : '';
  const promotionDisplay = formatPromotionRowDisplay(resolvedPromotedTo, false);
  const hasPromotionRow = Boolean(promotionDisplay.value);

  // 1. Header (pushed down ~4 lines from top edge for clean vertical balance)
  let y = drawHeaderBlock(pdf, {
    marginX,
    usableW,
    startY: 20,
    titleText: "Learner's Terminal Report Card",
    metadata,
    coaPng,
    crestPng,
  });

  // 2. Bio Grid (leave ~2 lines below the thick horizontal header line)
  y = drawBioGrid(pdf, {
    marginX,
    usableW,
    startY: y + 8.0,
    rows: [
      ['NAME:', String(student.name || '').toUpperCase(), 'CLASS POSITION:', result.overallRank || '—'],
      ['CLASS:', metadata?.classLevel || '', 'NO. ON ROLL:', String(rollCount)],
      ['ACADEMIC YEAR:', metadata?.academicYear || '', 'TERM:', displayTerm],
      ['DATE:', formatPdfDate(metadata?.date), 'NEXT TERM BEGINS:', formatPdfDate(metadata?.nextTermBegins)],
    ],
  });

  // 3. Subjects Table (matching ReportCard.jsx Print Preview columns, headers, and bold legibility)
  const wSubject = usableW * 0.34;
  const wSba = usableW * 0.11;
  const wExams = usableW * 0.11;
  const wTotal = usableW * 0.115;
  const wGrade = usableW * 0.085;
  const wRank = usableW * 0.08;
  const wRemarks = usableW - (wSubject + wSba + wExams + wTotal + wGrade + wRank);

  const cols = [
    { label: 'SUBJECT', w: wSubject, align: 'left' },
    { label: 'SBA SCORE\n(50%)', w: wSba, align: 'center' },
    { label: 'EXAMS\nSCORE\n(50%)', w: wExams, align: 'center' },
    { label: 'TOTAL\nSCORE\n(100%)', w: wTotal, align: 'center' },
    { label: 'GRADE', w: wGrade, align: 'center' },
    { label: 'RANK', w: wRank, align: 'center' },
    { label: 'REMARKS', w: wRemarks, align: 'left' },
  ];

  const reservedBelowTable = (hasPromotionRow ? 46 : 38) + 34 + 16; // Conduct box + Signatures + Totals + breathing room
  const availableTableH = pageH - reservedBelowTable - y;
  const headerH = 13.4;
  const subCount = Math.max(subjects.length, 1);
  const preferredRowH =
    subCount <= 8 ? 9.8 : subCount === 9 ? 9.0 : subCount === 10 ? 8.2 : 7.4;
  const rowH = Math.max(6.0, Math.min(preferredRowH, (availableTableH - headerH) / subCount));
  const tableStartY = y;

  // Table header
  pdf.setFillColor(244, 244, 245);
  pdf.setDrawColor(0, 0, 0);
  pdf.setLineWidth(0.35);
  pdf.rect(marginX, y, usableW, headerH, 'FD');

  let cx = marginX;
  pdf.setFont('times', 'bold');
  pdf.setFontSize(8.3);
  pdf.setTextColor(0, 0, 0);
  cols.forEach((col, i) => {
    if (i > 0) pdf.line(cx, y, cx, y + headerH);
    const lines = col.label.split('\n');
    const tx = col.align === 'center' ? cx + col.w / 2 : cx + 2.4;
    const lineStep = 3.5;
    const totalTextH = (lines.length - 1) * lineStep;
    const firstLineY = y + headerH / 2 - totalTextH / 2 + 1.1;
    lines.forEach((ln, li) => {
      pdf.text(ln, tx, firstLineY + li * lineStep, { align: col.align });
    });
    cx += col.w;
  });
  y += headerH;

  // Table body rows (bold typography matches Book Antiqua font-semibold print richness)
  const rowFontSize = rowH < 7.0 ? 9.4 : rowH < 8.4 ? 10.0 : 10.6;
  pdf.setLineWidth(0.25);
  subjects.forEach((sub) => {
    const subRes = result.subjects?.[sub.key] || {
      scaledSba: 0,
      scaledExam: 0,
      total: 0,
      grade: '9',
      rank: '—',
      remark: 'Lowest',
    };

    pdf.rect(marginX, y, usableW, rowH);
    const cells = [
      { text: sub.name, bold: true },
      { text: Number(subRes.scaledSba || 0).toFixed(1), bold: true },
      { text: subRes.examAbsent ? 'ABS' : Number(subRes.scaledExam || 0).toFixed(1), bold: true },
      { text: Number(subRes.total || 0).toFixed(1), bold: true },
      { text: String(subRes.grade || ''), bold: true },
      { text: String(subRes.rank || ''), bold: true },
      { text: String(subRes.remark || ''), bold: true },
    ];

    let rx = marginX;
    const textY = y + rowH / 2 + 1.25;
    cells.forEach((cell, i) => {
      const col = cols[i];
      if (i > 0) pdf.line(rx, y, rx, y + rowH);
      pdf.setFont('times', cell.bold ? 'bold' : 'normal');
      const tx = col.align === 'center' ? rx + col.w / 2 : rx + 2.4;
      drawFittedSingleLine(pdf, cell.text, tx, textY, col.w - 3.8, rowFontSize, 7.5, col.align);
      rx += col.w;
    });
    y += rowH;
  });

  // Heavy outer border around subject table
  pdf.setLineWidth(0.5);
  pdf.rect(marginX, tableStartY, usableW, y - tableStartY);
  y += 3.0;

  // 4. Totals Summary Strip (Overall Score [+ Aggregate for JHS] + Attendance with blank-on-zero pen line)
  const stripH = 9.8;
  pdf.setFillColor(250, 250, 250);
  pdf.setDrawColor(0, 0, 0);
  pdf.setLineWidth(0.45);
  pdf.roundedRect(marginX, y, usableW, stripH, 1.2, 1.2, 'FD');

  const stripTextY = y + 6.3;
  const displayAttendance = formatReportAttendanceValue(student.attendance);

  const drawAttendanceText = (xStart) => {
    pdf.setFont('times', 'bold');
    pdf.setFontSize(9.4);
    pdf.text('ATTENDANCE:', xStart, stripTextY);
    const valX = xStart + pdf.getTextWidth('ATTENDANCE:') + 1.5;
    if (displayAttendance) {
      pdf.setFont('times', 'bold');
      pdf.setFontSize(10.4);
      pdf.text(displayAttendance, valX, stripTextY);
      const valW = pdf.getTextWidth(displayAttendance);
      pdf.setFont('times', 'normal');
      pdf.setFontSize(9.2);
      pdf.text(`OUT OF ${overallMax}`, valX + valW + 1.5, stripTextY);
    } else {
      // Blank writable line for pen entry when attendance is 0
      pdf.setDrawColor(80, 80, 80);
      pdf.setLineWidth(0.32);
      pdf.line(valX, stripTextY + 0.8, valX + 11.5, stripTextY + 0.8);
      pdf.setFont('times', 'normal');
      pdf.setFontSize(9.2);
      pdf.text(`OUT OF ${overallMax}`, valX + 13.2, stripTextY);
    }
  };

  if (isJhsReport) {
    // 3-section bar: Overall Score | Aggregate | Attendance (proportional to usableW)
    pdf.setFont('times', 'bold');
    pdf.setFontSize(9.4);
    pdf.text('OVERALL SCORE:', marginX + 3.2, stripTextY);
    const sValX = marginX + 3.2 + pdf.getTextWidth('OVERALL SCORE:') + 1.4;
    pdf.setFontSize(10.4);
    const totalStr = Number(result.overallTotal || 0).toFixed(1);
    pdf.text(totalStr, sValX, stripTextY);
    const totalW = pdf.getTextWidth(totalStr);
    pdf.setFont('times', 'normal');
    pdf.setFontSize(9.1);
    pdf.text(`OUT OF ${maxScore}`, sValX + totalW + 1.4, stripTextY);

    // Center divider & Aggregate
    const div1X = marginX + usableW * 0.43;
    const div2X = marginX + usableW * 0.64;
    pdf.setDrawColor(160, 160, 160);
    pdf.setLineWidth(0.25);
    pdf.line(div1X, y + 1.6, div1X, y + stripH - 1.6);
    pdf.line(div2X, y + 1.6, div2X, y + stripH - 1.6);

    const aggCenterX = (div1X + div2X) / 2;
    pdf.setFont('times', 'bold');
    pdf.setFontSize(9.4);
    const aggText = `AGGREGATE: ${jhsAggregate?.formatted || '—'}`;
    pdf.text(aggText, aggCenterX, stripTextY, { align: 'center' });

    drawAttendanceText(div2X + 3.2);
  } else {
    // 2-section bar: Overall Score | Attendance
    pdf.setFont('times', 'bold');
    pdf.setFontSize(9.8);
    pdf.text('OVERALL SCORE:', marginX + 3.8, stripTextY);
    const sValX = marginX + 3.8 + pdf.getTextWidth('OVERALL SCORE:') + 1.6;
    pdf.setFontSize(10.8);
    const totalStr = Number(result.overallTotal || 0).toFixed(1);
    pdf.text(totalStr, sValX, stripTextY);
    const totalW = pdf.getTextWidth(totalStr);
    pdf.setFont('times', 'normal');
    pdf.setFontSize(9.5);
    pdf.text(`OUT OF ${maxScore}`, sValX + totalW + 1.6, stripTextY);

    drawAttendanceText(marginX + usableW * 0.52);
  }

  y += stripH + 3.4;

  // 5. Conduct, Interest, Class Teacher's Remarks & Optional Term 3 Promotion
  const signaturesTopLimit = pageH - 36.0;
  const conductBottomY = drawConductAndRemarksBox(pdf, {
    marginX,
    usableW,
    startY: y,
    maxBottomY: signaturesTopLimit,
    conduct: student.conduct,
    interest: student.interest,
    remarks: student.remarks,
    remarksLabel: "Class Teacher's Remarks:",
    promotionDisplay,
    compact: subjects.length >= 11 || (subjects.length >= 10 && hasPromotionRow),
  });

  // 6. Locked Signatures & Page 1 Footer
  drawSignaturesAndFooter(pdf, {
    marginX,
    usableW,
    pageH,
    contentBottomY: conductBottomY,
    teacherLabel: "Class Teacher's Signature",
    teacherName: metadata?.teacherName,
    headTeacherName,
    totalPages,
  });

  // 7. Optional Page 2 (Front & Back)
  if (showPage2) {
    pdf.addPage();
    const advisoryInfo = resolveEffectiveParentAdvisory({
      student,
      result,
      metadata,
      teacherSubjects: subjects,
      viewingTerm,
      isKgMode: false,
    });
    drawPage2Continuation(pdf, {
      marginX,
      usableW,
      pageH,
      metadata,
      student,
      displayTerm,
      isKg: false,
      advisoryInfo,
      totalPages,
    });
  }
}

function renderKgStudentPages(pdf, {
  student,
  result,
  metadata,
  areas,
  rollCount,
  displayTerm,
  viewingTerm,
  institution,
  showPage2,
  totalPages,
  autoPromotedTo,
  coaPng,
  crestPng,
}) {
  const marginX = 13.5;
  const marginRight = 18.0;
  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();
  const usableW = pageW - marginX - marginRight;
  const headTeacherName = resolveHeadTeacherName(institution, metadata);
  const overallMax = metadata?.timesOpen || DEFAULT_TIMES_OPEN;
  const learnerDob = student?.dateOfBirth || student?.dob || '';
  const ageYears = learnerDob ? calculateAgeFromDob(learnerDob) : null;

  const resolvedPromotedTo =
    viewingTerm === 'Term 3'
      ? (String(student.promotedTo || '').trim() || String(autoPromotedTo || '').trim())
      : '';
  const promotionDisplay = formatPromotionRowDisplay(resolvedPromotedTo, true);

  // 1. Header (pushed down ~4 lines from top edge for clean vertical balance)
  let y = drawHeaderBlock(pdf, {
    marginX,
    usableW,
    startY: 20,
    titleText: 'Kindergarten Developmental Progress Report',
    metadata,
    coaPng,
    crestPng,
  });

  // 2. Bio Grid (leave ~2 lines below the thick horizontal header line)
  y = drawBioGrid(pdf, {
    marginX,
    usableW,
    startY: y + 8.0,
    rows: [
      ['NAME:', String(student.name || '').toUpperCase(), 'LEARNER AGE:', ageYears !== null ? `${ageYears} Years` : 'N/A'],
      ['CLASS:', metadata?.classLevel || '', 'NO. ON ROLL:', String(rollCount)],
      ['ACADEMIC YEAR:', metadata?.academicYear || '', 'TERM:', displayTerm],
      ['DATE:', formatPdfDate(metadata?.date), 'NEXT TERM BEGINS:', formatPdfDate(metadata?.nextTermBegins)],
    ],
  });

  // 3. Learning Areas Table
  const areaCols = [
    { label: 'LEARNING AREA', w: 50, align: 'left' },
    { label: 'MILESTONES', w: 24, align: 'center' },
    { label: 'PROFICIENCY', w: 38, align: 'center' },
    { label: 'FACILITATOR OBSERVATION', w: usableW - 112, align: 'left' },
  ];
  const hdrH = 7.5;
  const rowH = 11.5;
  const tableStartY = y;

  pdf.setFillColor(244, 244, 245);
  pdf.setDrawColor(0, 0, 0);
  pdf.setLineWidth(0.35);
  pdf.rect(marginX, y, usableW, hdrH, 'FD');

  let cx = marginX;
  pdf.setFont('times', 'bold');
  pdf.setFontSize(8.2);
  areaCols.forEach((col, i) => {
    if (i > 0) pdf.line(cx, y, cx, y + hdrH);
    const tx = col.align === 'center' ? cx + col.w / 2 : cx + 2.2;
    pdf.text(col.label, tx, y + 4.8, { align: col.align });
    cx += col.w;
  });
  y += hdrH;

  pdf.setLineWidth(0.22);
  areas.forEach((area) => {
    const info = result.subjects?.[area.name] || {};
    const ratingCode = normalizeKgRatingCode(info.rating);
    const ratingMeta = getKgProficiencyMeta(ratingCode);
    const milestonesText = info.indicatorCount > 0 ? `${info.indMasteredCount}/${info.indicatorCount} IND` : '—';
    const profText = ratingCode ? `${ratingCode} • ${ratingMeta.shortLabel}` : 'Pending';
    const obsText = String(info.note || info.remark || ratingMeta.label || '—');

    pdf.rect(marginX, y, usableW, rowH);
    const cells = [
      { text: area.name, bold: true },
      { text: milestonesText, bold: false },
      { text: profText, bold: true },
      { text: obsText, bold: false },
    ];
    let rx = marginX;
    cells.forEach((cell, i) => {
      const col = areaCols[i];
      if (i > 0) pdf.line(rx, y, rx, y + rowH);
      pdf.setFont('times', cell.bold ? 'bold' : 'normal');
      pdf.setFontSize(8.8);
      if (i === 3) {
        const lines = pdf.splitTextToSize(cell.text, col.w - 4).slice(0, 2);
        lines.forEach((ln, li) => pdf.text(ln, rx + 2.2, y + 4.6 + li * 4.0));
      } else {
        const tx = col.align === 'center' ? rx + col.w / 2 : rx + 2.2;
        drawFittedSingleLine(pdf, cell.text, tx, y + rowH / 2 + 1.2, col.w - 3.6, 8.8, 7.2, col.align);
      }
      rx += col.w;
    });
    y += rowH;
  });
  pdf.setLineWidth(0.5);
  pdf.rect(marginX, tableStartY, usableW, y - tableStartY);
  y += 4.0;

  // 4. Personal & Social Habits Checklist (2-column compact card)
  const socialHabits = student.socialHabits && typeof student.socialHabits === 'object' ? student.socialHabits : {};
  const habitsRows = Math.ceil(KG_SOCIAL_HABITS.length / 2);
  const habitRowH = 5.4;
  const habitsBoxH = 7.5 + habitsRows * habitRowH + 2.5;

  pdf.setFillColor(255, 255, 255);
  pdf.setDrawColor(0, 0, 0);
  pdf.setLineWidth(0.35);
  pdf.roundedRect(marginX, y, usableW, habitsBoxH, 1.2, 1.2, 'FD');

  pdf.setFont('times', 'bold');
  pdf.setFontSize(8.8);
  pdf.text('PERSONAL & SOCIAL HABITS', marginX + 3, y + 5.0);
  pdf.setFont('times', 'italic');
  pdf.setFontSize(7.8);
  pdf.text('IND = Independently • DEV = Developing • EMG = Emerging • NYS = Not Yet', marginX + usableW - 3, y + 5.0, { align: 'right' });

  const colGap = 6;
  const hColW = (usableW - 6 - colGap) / 2;
  KG_SOCIAL_HABITS.forEach((habit, idx) => {
    const colIdx = idx % 2;
    const rowIdx = Math.floor(idx / 2);
    const hx = marginX + 3 + colIdx * (hColW + colGap);
    const hy = y + 10.5 + rowIdx * habitRowH;
    const hCode = normalizeKgRatingCode(socialHabits[habit.id]);
    const hMeta = getKgProficiencyMeta(hCode);
    const badge = hCode ? `${hCode} • ${hMeta.shortLabel}` : '—';

    pdf.setFont('times', 'normal');
    drawFittedSingleLine(pdf, habit.label, hx, hy, hColW - 26, 8.2, 6.8);
    pdf.setFont('times', 'bold');
    pdf.setFontSize(8.0);
    pdf.text(badge, hx + hColW, hy, { align: 'right' });
    pdf.setDrawColor(210, 210, 210);
    pdf.setLineWidth(0.18);
    pdf.line(hx, hy + 1.2, hx + hColW, hy + 1.2);
  });
  y += habitsBoxH + 3.2;

  // 5. Attendance Strip (blank pen line when 0)
  const attH = 8.2;
  pdf.setFillColor(250, 250, 250);
  pdf.setDrawColor(0, 0, 0);
  pdf.setLineWidth(0.4);
  pdf.roundedRect(marginX, y, usableW, attH, 1.2, 1.2, 'FD');

  const attTextY = y + 5.4;
  const displayAttendance = formatReportAttendanceValue(student.attendance);
  pdf.setFont('times', 'bold');
  pdf.setFontSize(9.5);
  pdf.text('ATTENDANCE:', marginX + 3.5, attTextY);
  const valX = marginX + 3.5 + pdf.getTextWidth('ATTENDANCE:') + 1.6;
  if (displayAttendance) {
    pdf.setFontSize(10.5);
    pdf.text(displayAttendance, valX, attTextY);
    const attValW = pdf.getTextWidth(displayAttendance);
    pdf.setFont('times', 'normal');
    pdf.setFontSize(9.5);
    pdf.text(`OUT OF ${overallMax}`, valX + attValW + 1.6, attTextY);
  } else {
    pdf.setDrawColor(80, 80, 80);
    pdf.setLineWidth(0.3);
    pdf.line(valX, attTextY + 0.8, valX + 12, attTextY + 0.8);
    pdf.setFont('times', 'normal');
    pdf.setFontSize(9.5);
    pdf.text(`OUT OF ${overallMax}`, valX + 13.8, attTextY);
  }
  y += attH + 3.5;

  // 6. Conduct, Interest, Facilitator's Remarks & Optional Transition
  const kgConductBottomY = drawConductAndRemarksBox(pdf, {
    marginX,
    usableW,
    startY: y,
    maxBottomY: pageH - 36.0,
    conduct: student.conduct,
    interest: student.interest,
    remarks: student.remarks,
    remarksLabel: "Facilitator's Remarks:",
    promotionDisplay,
    compact: true,
  });

  // 7. Locked Signatures & Page 1 Footer
  drawSignaturesAndFooter(pdf, {
    marginX,
    usableW,
    pageH,
    contentBottomY: kgConductBottomY,
    teacherLabel: "Class Facilitator's Signature",
    teacherName: metadata?.teacherName,
    headTeacherName,
    totalPages,
  });

  // 8. Optional Page 2
  if (showPage2) {
    pdf.addPage();
    const advisoryInfo = resolveEffectiveParentAdvisory({
      student,
      result,
      metadata,
      teacherSubjects: areas,
      viewingTerm,
      isKgMode: true,
    });
    drawPage2Continuation(pdf, {
      marginX,
      usableW,
      pageH,
      metadata,
      student,
      displayTerm,
      isKg: true,
      advisoryInfo,
      totalPages,
    });
  }
}

/**
 * Generates a crisp, pagination-proof vector PDF (A4) for one or all learners in a class.
 * Works identically on Android phones, iPhones, and desktop browsers with zero print-dialog overflow.
 *
 * @param {object} params
 * @param {Array<object>} params.students - Learners to include in the PDF
 * @param {object} params.metadata - Class metadata
 * @param {Array<object>} params.calculatedScores - Computed class results
 * @param {Array<object>} params.teacherSubjects - Active class subjects/learning areas
 * @param {string} params.viewingTerm - 'Term 1' | 'Term 2' | 'Term 3'
 * @param {object|null} params.institution - Institution document
 * @param {string} [params.pageMode='both'] - 'both' (Front & Back) | 'first-only' (Page 1 Only)
 * @param {object} [params.promotionMap={}] - Auto-computed Term 3 promotion map keyed by sn
 * @param {boolean} [params.download=true] - Trigger browser file download automatically
 * @param {string} [params.filename] - Optional custom filename
 * @returns {Promise<{ pdf: object, filename: string, pageCount: number, learnerCount: number }>}
 */
export async function generateReportCardsPdf({
  students = [],
  metadata = {},
  calculatedScores = [],
  teacherSubjects = [],
  viewingTerm = 'Term 1',
  institution = null,
  pageMode = REPORT_PRINT_MODES.BOTH,
  promotionMap = {},
  rollCountOverride = null,
  download = true,
  filename = '',
} = {}) {
  const targetStudents = Array.isArray(students) ? students.filter(Boolean) : [];
  if (targetStudents.length === 0) {
    throw new Error('No learners available to export to PDF.');
  }

  const normalizedMode = normalizeReportPrintMode(pageMode);
  const showPage2 = normalizedMode !== REPORT_PRINT_MODES.FIRST_ONLY;
  const totalPagesPerLearner = showPage2 ? 2 : 1;
  const displayTerm = TERM_DISPLAY_MAP[viewingTerm] || viewingTerm || metadata?.term || '';

  const schoolLevel = resolveSchoolLevel(metadata?.classLevel, metadata?.level);
  const isKg =
    schoolLevel === SCHOOL_LEVELS.KG ||
    (Array.isArray(calculatedScores) && calculatedScores.some((r) => r?.isKgResult));

  const sbaSubjects =
    Array.isArray(teacherSubjects) && teacherSubjects.length > 0
      ? teacherSubjects.map((sub) => ({ name: sub.name, key: sub.name }))
      : [
          { name: 'English Language', key: 'English Language' },
          { name: 'Mathematics', key: 'Mathematics' },
          { name: 'Science', key: 'Science' },
          { name: 'Career Technology', key: 'Career Technology' },
          { name: 'Social Studies', key: 'Social Studies' },
          { name: 'Computing', key: 'Computing' },
          { name: 'Religious and Moral Education', key: 'Religious and Moral Education' },
          { name: 'Ghanaian Language', key: 'Ghanaian Language' },
          { name: 'Creative Arts & Design', key: 'Creative Arts & Design' },
        ];

  const kgAreas =
    Array.isArray(teacherSubjects) && teacherSubjects.length > 0
      ? teacherSubjects.map((sub) => ({ name: sub.name, key: sub.key || sub.name }))
      : KG_LEARNING_AREAS;

  const rollCount =
    Number(rollCountOverride) > 0
      ? Number(rollCountOverride)
      : Array.isArray(calculatedScores) && calculatedScores.length > 0
        ? calculatedScores.length
        : targetStudents.length;

  // Dynamic import keeps initial bundle fast
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  // Pre-resolve Ghana Coat of Arms & School Crest once per PDF generation
  const crestSource = institution?.schoolCrestUrl || metadata?.schoolCrestUrl || '';
  const [coaPng, crestPng] = await Promise.all([
    resolveImageAsPngDataUrl(GHANA_COA_DATA_URI, 220),
    crestSource ? resolveImageAsPngDataUrl(crestSource, 220) : Promise.resolve(null),
  ]);

  targetStudents.forEach((student, idx) => {
    if (idx > 0) {
      pdf.addPage();
    }
    const result =
      (Array.isArray(calculatedScores) ? calculatedScores.find((s) => s.sn === student.sn) : null) || {
        overallTotal: 0,
        overallRank: '—',
        subjects: {},
        readinessStatus: 'In Progress',
      };
    const autoPromotedTo = promotionMap?.[student.sn]?.autoPromotedTo || '';

    if (isKg) {
      renderKgStudentPages(pdf, {
        student,
        result,
        metadata,
        areas: kgAreas,
        rollCount,
        displayTerm,
        viewingTerm,
        institution,
        showPage2,
        totalPages: totalPagesPerLearner,
        autoPromotedTo,
        coaPng,
        crestPng,
      });
    } else {
      renderSbaStudentPages(pdf, {
        student,
        result,
        metadata,
        subjects: sbaSubjects,
        rollCount,
        displayTerm,
        viewingTerm,
        institution,
        showPage2,
        totalPages: totalPagesPerLearner,
        autoPromotedTo,
        coaPng,
        crestPng,
      });
    }
  });

  const resolvedFilename =
    filename ||
    buildReportPdfFilename({
      schoolName: institution?.schoolName || metadata?.schoolName || 'School',
      classLevel: metadata?.classLevel || 'Class',
      viewingTerm,
      pageMode: normalizedMode,
      singleStudentName: targetStudents.length === 1 ? targetStudents[0].name : '',
    });

  if (download && typeof window !== 'undefined' && typeof document !== 'undefined') {
    try {
      const blob = pdf.output('blob');
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = resolvedFilename;
      link.rel = 'noopener';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 15000);
    } catch {
      pdf.save(resolvedFilename);
    }
  }

  return {
    pdf,
    filename: resolvedFilename,
    pageCount: pdf.getNumberOfPages(),
    learnerCount: targetStudents.length,
  };
}
