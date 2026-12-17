import {
  BECE_DEFAULT_SUBJECTS,
  BECE_ENTRY_MODES,
  computeMockAnalysis,
  getGradingPreset,
} from './beceMockEngine.js';
import {
  DEFAULT_TIMES_OPEN,
  formatReportAttendanceValue,
  resolveHeadTeacherName,
} from './parentReportHelpers.js';
import { GHANA_COA_DATA_URI } from './logoAsset.js';

const mockImageCache = new Map();

function sanitizeFileSegment(raw = '', fallback = 'Mock') {
  const clean = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 42);
  return clean || fallback;
}

function formatMockPdfDate(dateStr) {
  if (!dateStr) return '-';
  try {
    const clean = String(dateStr).trim();
    if (!clean) return '-';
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
    return String(dateStr || '-');
  }
}

async function resolveEmblemAsset(src, targetSizePx = 260) {
  const cleanSrc = String(src || '').trim();
  if (!cleanSrc) return null;
  if (mockImageCache.has(cleanSrc)) return mockImageCache.get(cleanSrc);

  if (typeof window === 'undefined' || typeof document === 'undefined' || typeof Image === 'undefined') {
    if (/^data:image\/(png|jpeg|jpg);base64,/i.test(cleanSrc)) {
      const format = /^data:image\/jpe?g/i.test(cleanSrc) ? 'JPEG' : 'PNG';
      const asset = { dataUrl: cleanSrc, width: 1, height: 1, format };
      mockImageCache.set(cleanSrc, asset);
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
      if (val) mockImageCache.set(cleanSrc, val);
      resolve(val);
    };
    const timer = setTimeout(() => {
      if (isDirectRaster) {
        finish({
          dataUrl: cleanSrc,
          width: 1,
          height: 1,
          format: /^data:image\/jpe?g/i.test(cleanSrc) ? 'JPEG' : 'PNG',
        });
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
      if (isDirectRaster) {
        finish({
          dataUrl: cleanSrc,
          width: natW,
          height: natH,
          format: /^data:image\/jpe?g/i.test(cleanSrc) ? 'JPEG' : 'PNG',
        });
        return;
      }
      try {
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

function addContainedEmblem(pdf, asset, boxX, boxY, boxW, boxH, alias) {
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
    pdf.addImage(asset.dataUrl, asset.format || 'PNG', drawX, drawY, drawW, drawH, alias, 'FAST');
  } catch {
    // Graceful fallback if image cannot be embedded
  }
}

function drawFittedText(pdf, text, x, y, maxWidth, baseSize, minSize = 6.5, align = 'left') {
  const clean = String(text ?? '');
  let size = baseSize;
  pdf.setFontSize(size);
  while (size > minSize && pdf.getTextWidth(clean) > maxWidth) {
    size -= 0.35;
    pdf.setFontSize(size);
  }
  let out = clean;
  if (pdf.getTextWidth(out) > maxWidth) {
    while (out.length > 1 && pdf.getTextWidth(`${out}...`) > maxWidth) {
      out = out.slice(0, -1);
    }
    out = `${out}...`;
  }
  pdf.text(out, x, y, { align });
  pdf.setFontSize(baseSize);
}

function triggerPdfDownload(pdf, filename) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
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

/**
 * 1. CANDIDATE MOCK REPORT CARD PDF (A4 Portrait — 1 Page per Candidate)
 * Replicates the clean executive Basic 9 Mock Report Card layout with 3 Hero KPI cards,
 * Best-6 asterisk table, Attendance/Conduct/Remarks, BECE Readiness Advisory, and Signatures.
 */
export async function generateMockReportCardsPdf({
  candidates = [],
  mock = {},
  metadata = {},
  institution = null,
  subjects = BECE_DEFAULT_SUBJECTS,
  analysis = null,
  singleCandidateSn = null,
  download = true,
  filename = '',
} = {}) {
  const computed =
    analysis || computeMockAnalysis({ candidates, mock, subjects });
  const targetList =
    singleCandidateSn !== null && singleCandidateSn !== undefined
      ? computed.rankedCandidates.filter((c) => Number(c.sn) === Number(singleCandidateSn))
      : computed.rankedCandidates;

  if (targetList.length === 0) {
    throw new Error('No Basic 9 candidates available to generate mock report cards.');
  }

  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const crestSrc = institution?.schoolCrestUrl || metadata?.schoolCrestUrl || '';
  const [coaAsset, crestAsset] = await Promise.all([
    resolveEmblemAsset(GHANA_COA_DATA_URI, 260),
    crestSrc ? resolveEmblemAsset(crestSrc, 260) : Promise.resolve(null),
  ]);

  const pageW = pdf.internal.pageSize.getWidth(); // 210mm
  const pageH = pdf.internal.pageSize.getHeight(); // 297mm
  const marginX = 12.0;
  const marginRight = 14.0;
  const usableW = pageW - marginX - marginRight; // 184mm
  const centerX = marginX + usableW / 2;

  const schoolName = String(institution?.schoolName || metadata?.schoolName || 'BASIC SCHOOL').trim().toUpperCase();
  const district = String(metadata?.district || institution?.district || '').trim().toUpperCase();
  const mockTitle = String(mock?.title || 'MOCK 1').trim().toUpperCase();
  const academicYear = String(metadata?.academicYear || '2026/2027').trim();
  const rollCount = computed.overview.registered || targetList.length;
  const timesOpen = Number(mock?.timesOpen) > 0 ? Number(mock.timesOpen) : DEFAULT_TIMES_OPEN;
  const headTeacherName = resolveHeadTeacherName(institution, metadata).toUpperCase();
  const coordinatorName = String(metadata?.coordinatorName || metadata?.teacherName || '').trim().toUpperCase();
  const presetInfo = getGradingPreset(mock?.gradingPreset);
  const isSplitMode = mock?.entryMode === BECE_ENTRY_MODES.SPLIT_40_60;

  targetList.forEach((cand, idx) => {
    if (idx > 0) pdf.addPage();

    // --- 1. Header ---
    const startY = 12.0;
    const logoSize = 18.0;
    if (coaAsset) addContainedEmblem(pdf, coaAsset, marginX, startY, logoSize, logoSize, 'mock_coa');
    if (crestAsset) addContainedEmblem(pdf, crestAsset, marginX + usableW - logoSize, startY, logoSize, logoSize, 'mock_crest');

    let y = startY + 4.4;
    pdf.setTextColor(0, 0, 0);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(11.5);
    pdf.text('GHANA EDUCATION SERVICE', centerX, y, { align: 'center' });
    y += 4.2;

    if (district) {
      pdf.setFontSize(9.5);
      pdf.text(district, centerX, y, { align: 'center' });
      y += 4.8;
    }

    pdf.setFontSize(14.0);
    drawFittedText(pdf, schoolName, centerX, y, usableW - 44, 14.0, 10.0, 'center');
    y += 6.2;

    pdf.setFontSize(10.8);
    pdf.text(`BASIC 9 MOCK EXAMINATION REPORT CARD — ${mockTitle}`, centerX, y, { align: 'center' });
    y += 2.6;

    pdf.setDrawColor(0, 0, 0);
    pdf.setLineWidth(0.55);
    pdf.line(marginX, y, marginX + usableW, y);
    y += 6.8;

    // --- 2. Candidate Particulars Grid ---
    const colGap = 8.0;
    const colW = (usableW - colGap) / 2;
    const leftLabelW = 31.0;
    const rightLabelW = 35.0;
    const bioRows = [
      ['LEARNER NAME:', String(cand.name || '').toUpperCase(), 'CLASS POSITION:', cand.position || '—'],
      ['INDEX NUMBER:', cand.indexNumber || '—', 'NO. ON ROLL:', String(rollCount)],
      ['CLASS / LEVEL:', metadata?.classLevel || 'Basic 9', 'ACADEMIC YEAR:', academicYear],
      ['MOCK DATE:', formatMockPdfDate(mock?.examDate), 'NEXT MOCK / TERM:', formatMockPdfDate(mock?.nextMockDate)],
    ];

    bioRows.forEach(([ll, lv, rl, rv]) => {
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(8.4);
      pdf.setTextColor(0, 0, 0);
      pdf.text(ll, marginX, y);
      drawFittedText(pdf, lv, marginX + leftLabelW + 1, y, colW - leftLabelW - 2, 9.2, 7.2);
      pdf.setDrawColor(110, 110, 110);
      pdf.setLineWidth(0.22);
      pdf.line(marginX + leftLabelW, y + 1.3, marginX + colW, y + 1.3);

      const rx = marginX + colW + colGap;
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(8.4);
      pdf.text(rl, rx, y);
      drawFittedText(pdf, rv, rx + rightLabelW + 1, y, colW - rightLabelW - 2, 9.2, 7.2);
      pdf.line(rx + rightLabelW, y + 1.3, rx + colW, y + 1.3);
      y += 6.4;
    });
    y += 2.0;

    // --- 3. Three Hero KPI Cards ---
    const kpiGap = 4.0;
    const kpiW = (usableW - kpiGap * 2) / 3;
    const kpiH = 22.5;

    // Card 1: BECE Aggregate (Best 6) — slightly highlighted border & soft tint
    pdf.setFillColor(244, 246, 249);
    pdf.setDrawColor(0, 0, 0);
    pdf.setLineWidth(0.5);
    pdf.roundedRect(marginX, y, kpiW, kpiH, 2.0, 2.0, 'FD');

    const c1x = marginX + kpiW / 2;
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.6);
    pdf.setTextColor(40, 40, 40);
    pdf.text('BECE AGGREGATE (BEST 6)', c1x, y + 5.2, { align: 'center' });
    pdf.setFontSize(17.5);
    pdf.setTextColor(0, 0, 0);
    pdf.text(cand.aggregate !== null ? String(cand.aggregate) : '—', c1x, y + 13.5, { align: 'center' });
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.4);
    pdf.setTextColor(55, 55, 55);
    const aggSub =
      cand.coreSum !== null && cand.bestTwoSum !== null
        ? `4 Core (${cand.coreSum}) + Best 2 Elec (${cand.bestTwoSum})`
        : 'Pending Core + Elective Marks';
    drawFittedText(pdf, aggSub, c1x, y + 19.2, kpiW - 4, 7.4, 6.2, 'center');

    // Card 2: Overall Mock Score
    const x2 = marginX + kpiW + kpiGap;
    const c2x = x2 + kpiW / 2;
    pdf.setFillColor(255, 255, 255);
    pdf.setDrawColor(90, 90, 90);
    pdf.setLineWidth(0.32);
    pdf.roundedRect(x2, y, kpiW, kpiH, 2.0, 2.0, 'FD');

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.6);
    pdf.setTextColor(40, 40, 40);
    pdf.text('OVERALL MOCK SCORE', c2x, y + 5.2, { align: 'center' });
    pdf.setFontSize(14.5);
    pdf.setTextColor(0, 0, 0);
    const scoreMain = cand.isSat ? `${cand.totalScore} / ${cand.maxPossibleTotal}` : `— / ${cand.maxPossibleTotal}`;
    drawFittedText(pdf, scoreMain, c2x, y + 13.2, kpiW - 4, 14.5, 10.5, 'center');
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.5);
    pdf.setTextColor(55, 55, 55);
    const writtenDiff = computed.writtenSubjectCount > 0 && computed.writtenSubjectCount < computed.subjects.length;
    const avgSub = cand.isSat
      ? writtenDiff
        ? `Mean: ${cand.meanAverage}% (${cand.writtenAverage}% written)`
        : `Mean Average: ${cand.meanAverage}%`
      : 'Not Sat';
    drawFittedText(pdf, avgSub, c2x, y + 19.2, kpiW - 4, 7.5, 6.2, 'center');

    // Card 3: BECE Standing
    const x3 = x2 + kpiW + kpiGap;
    const c3x = x3 + kpiW / 2;
    pdf.setFillColor(255, 255, 255);
    pdf.setDrawColor(90, 90, 90);
    pdf.setLineWidth(0.32);
    pdf.roundedRect(x3, y, kpiW, kpiH, 2.0, 2.0, 'FD');

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.6);
    pdf.setTextColor(40, 40, 40);
    pdf.text('BECE STANDING', c3x, y + 5.2, { align: 'center' });
    pdf.setFontSize(12.2);
    pdf.setTextColor(0, 0, 0);
    const standingLabel =
      cand.isGesPass && cand.aggregate <= 15
        ? 'Distinction'
        : cand.isGesPass && cand.aggregate <= 24
        ? 'Merit (Pass)'
        : cand.gesStanding;
    drawFittedText(pdf, standingLabel, c3x, y + 13.2, kpiW - 4, 12.2, 8.5, 'center');
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.4);
    pdf.setTextColor(55, 55, 55);
    pdf.text(isSplitMode ? 'Obj (40%) + Written (60%)' : '100% Mock Assessment', c3x, y + 19.2, { align: 'center' });

    y += kpiH + 5.5;

    // --- 4. Subject Breakdown Table ---
    const cols = isSplitMode
      ? [
          { label: 'SUBJECT', w: usableW * 0.31, align: 'left' },
          { label: 'GROUP', w: usableW * 0.16, align: 'center' },
          { label: 'P1 / P2', w: usableW * 0.12, align: 'center' },
          { label: 'SCORE\n(100%)', w: usableW * 0.11, align: 'center' },
          { label: 'GRADE', w: usableW * 0.08, align: 'center' },
          { label: 'RANK', w: usableW * 0.08, align: 'center' },
          { label: 'REMARK', w: usableW * 0.14, align: 'left' },
        ]
      : [
          { label: 'SUBJECT', w: usableW * 0.34, align: 'left' },
          { label: 'GROUP', w: usableW * 0.17, align: 'center' },
          { label: 'MOCK SCORE\n(100%)', w: usableW * 0.14, align: 'center' },
          { label: 'GRADE', w: usableW * 0.10, align: 'center' },
          { label: 'RANK', w: usableW * 0.09, align: 'center' },
          { label: 'REMARK', w: usableW * 0.16, align: 'left' },
        ];

    const hdrH = 10.2;
    const subCount = Math.max(computed.subjects.length, 1);
    const rowH = subCount <= 9 ? 8.8 : subCount === 10 ? 8.1 : 7.4;
    const tableStartY = y;

    pdf.setFillColor(244, 244, 245);
    pdf.setDrawColor(0, 0, 0);
    pdf.setLineWidth(0.4);
    pdf.rect(marginX, y, usableW, hdrH, 'FD');

    let cx = marginX;
    pdf.setTextColor(0, 0, 0);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.8);
    cols.forEach((col, i) => {
      if (i > 0) pdf.line(cx, y, cx, y + hdrH);
      const lines = col.label.split('\n');
      const tx = col.align === 'center' ? cx + col.w / 2 : cx + 2.2;
      const lineStep = 3.4;
      const startLineY = y + hdrH / 2 - ((lines.length - 1) * lineStep) / 2 + 1.0;
      lines.forEach((ln, li) => pdf.text(ln, tx, startLineY + li * lineStep, { align: col.align }));
      cx += col.w;
    });
    y += hdrH;

    pdf.setLineWidth(0.24);
    computed.subjects.forEach((sub) => {
      const sInfo = cand.subjects[sub.key] || {};
      const subjectLabel = sInfo.isBestSix ? `${sub.name} *` : sub.name;
      const groupLabel = sInfo.displayGroup || sub.group;
      const scoreText = sInfo.isEntered ? String(sInfo.score) : sInfo.isAbsent ? 'ABS' : '—';
      const gradeText = sInfo.isEntered ? String(sInfo.grade) : sInfo.isAbsent ? 'ABS' : '—';
      const rankText = sInfo.isEntered ? sInfo.rank : '—';
      const remarkText = sInfo.isEntered ? sInfo.remark : sInfo.isAbsent ? 'Absent' : 'Not Sat';

      if (sInfo.isBestSix) {
        pdf.setFillColor(250, 251, 253);
        pdf.rect(marginX, y, usableW, rowH, 'FD');
      } else {
        pdf.rect(marginX, y, usableW, rowH);
      }

      const cells = isSplitMode
        ? [
            { text: subjectLabel, bold: true },
            { text: groupLabel, bold: false, size: 7.4 },
            {
              text:
                sInfo.paper1 !== null || sInfo.paper2 !== null
                  ? `${sInfo.paper1 ?? '-'} / ${sInfo.paper2 ?? '-'}`
                  : '—',
              bold: false,
              size: 7.8,
            },
            { text: scoreText, bold: true },
            { text: gradeText, bold: true },
            { text: rankText, bold: false },
            { text: remarkText, bold: false },
          ]
        : [
            { text: subjectLabel, bold: true },
            { text: groupLabel, bold: false, size: 7.5 },
            { text: scoreText, bold: true },
            { text: gradeText, bold: true },
            { text: rankText, bold: false },
            { text: remarkText, bold: false },
          ];

      let rx = marginX;
      const textY = y + rowH / 2 + 1.1;
      cells.forEach((cell, i) => {
        const col = cols[i];
        if (i > 0) pdf.line(rx, y, rx, y + rowH);
        pdf.setFont('helvetica', cell.bold ? 'bold' : 'normal');
        const tx = col.align === 'center' ? rx + col.w / 2 : rx + 2.2;
        drawFittedText(pdf, cell.text, tx, textY, col.w - 3.6, cell.size || 8.6, 6.6, col.align);
        rx += col.w;
      });
      y += rowH;
    });

    pdf.setLineWidth(0.5);
    pdf.rect(marginX, tableStartY, usableW, y - tableStartY);
    y += 4.2;

    // Best-6 explanatory footnote
    pdf.setFont('helvetica', 'italic');
    pdf.setFontSize(7.4);
    pdf.setTextColor(65, 65, 65);
    const aggNote = cand.aggregate !== null ? ` (${cand.aggregate})` : '';
    pdf.text(
      `* Subjects marked with an asterisk (4 Core + Best 2 Electives) form the learner's BECE Aggregate${aggNote}. ${presetInfo.shortDesc}.`,
      marginX,
      y
    );
    pdf.setTextColor(0, 0, 0);
    y += 7.0;

    // --- 5. Attendance, Conduct, Interest & Remarks ---
    const attDisplay = formatReportAttendanceValue(cand.attendance);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.4);
    pdf.text('ATTENDANCE:', marginX, y);
    const attValX = marginX + 24.5;
    if (attDisplay) {
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(8.8);
      pdf.text(`${attDisplay} out of ${timesOpen}`, attValX, y);
    } else {
      pdf.setDrawColor(100, 100, 100);
      pdf.setLineWidth(0.22);
      pdf.line(attValX, y + 1.0, attValX + 11, y + 1.0);
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(8.8);
      pdf.text(`out of ${timesOpen}`, attValX + 12.5, y);
    }
    pdf.setDrawColor(125, 125, 125);
    pdf.setLineWidth(0.2);
    pdf.line(attValX, y + 1.3, marginX + usableW * 0.48, y + 1.3);

    const condLabelX = marginX + usableW * 0.51;
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.4);
    pdf.text('CONDUCT:', condLabelX, y);
    pdf.setFont('helvetica', 'normal');
    drawFittedText(
      pdf,
      cand.conduct || 'Respectful and attentive',
      condLabelX + 20,
      y,
      usableW * 0.49 - 21,
      8.8,
      7.2
    );
    pdf.line(condLabelX + 19.5, y + 1.3, marginX + usableW, y + 1.3);
    y += 6.2;

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.4);
    pdf.text('INTEREST:', marginX, y);
    pdf.setFont('helvetica', 'normal');
    drawFittedText(pdf, cand.interest || '—', marginX + 24.5, y, usableW - 26, 8.8, 7.2);
    pdf.line(marginX + 24.0, y + 1.3, marginX + usableW, y + 1.3);
    y += 6.2;

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.4);
    pdf.text("TEACHER'S REMARKS:", marginX, y);
    pdf.setFont('helvetica', 'normal');
    drawFittedText(
      pdf,
      cand.remarks || (cand.isGesPass ? 'Good effort; keep preparing steadily for BECE.' : 'Requires focused daily revision and remedial coaching before BECE.'),
      marginX + 38.0,
      y,
      usableW - 39,
      8.8,
      7.2
    );
    pdf.line(marginX + 37.5, y + 1.3, marginX + usableW, y + 1.3);
    y += 6.5;

    // --- 6. BECE Readiness Advisory Box ---
    const advPad = 3.2;
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8.2);
    const advLines = pdf.splitTextToSize(cand.advisoryText || '', usableW - advPad * 2).slice(0, 4);
    const advBoxH = 7.2 + Math.max(2, advLines.length) * 4.0 + 2.5;
    pdf.setFillColor(249, 250, 251);
    pdf.setDrawColor(120, 120, 120);
    pdf.setLineWidth(0.28);
    pdf.roundedRect(marginX, y, usableW, advBoxH, 1.5, 1.5, 'FD');

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.0);
    pdf.setTextColor(0, 0, 0);
    pdf.text('BECE READINESS ADVISORY FOR PARENT/GUARDIAN:', marginX + advPad, y + 5.0);

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8.2);
    pdf.setTextColor(35, 35, 35);
    advLines.forEach((ln, li) => {
      pdf.text(ln, marginX + advPad, y + 9.4 + li * 4.0);
    });
    y += advBoxH;

    // --- 7. Signatures (Mathematically Locked Inside Page 1) ---
    const sigLineY = Math.min(pageH - 18.0, y + 16.0);
    const leftCenterX = marginX + usableW * 0.25;
    const rightCenterX = marginX + usableW * 0.75;
    const halfW = 30.0;

    pdf.setDrawColor(0, 0, 0);
    pdf.setLineWidth(0.45);
    pdf.line(leftCenterX - halfW, sigLineY, leftCenterX + halfW, sigLineY);
    pdf.line(rightCenterX - halfW, sigLineY, rightCenterX + halfW, sigLineY);

    pdf.setTextColor(0, 0, 0);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.2);
    pdf.text("CLASS TEACHER'S SIGNATURE", leftCenterX, sigLineY + 4.2, { align: 'center' });
    pdf.text("HEADMASTER'S SIGNATURE & STAMP", rightCenterX, sigLineY + 4.2, { align: 'center' });

    if (coordinatorName && coordinatorName !== 'BASIC 9 MOCK COORDINATOR') {
      pdf.setFontSize(8.4);
      drawFittedText(pdf, coordinatorName, leftCenterX, sigLineY + 8.2, usableW * 0.45, 8.4, 7.0, 'center');
    }
    if (headTeacherName) {
      pdf.setFontSize(8.4);
      drawFittedText(pdf, headTeacherName, rightCenterX, sigLineY + 8.2, usableW * 0.45, 8.4, 7.0, 'center');
    }
  });

  const resolvedFilename =
    filename ||
    (targetList.length === 1
      ? `${sanitizeFileSegment(targetList[0].name, 'Candidate')}_Basic9_${sanitizeFileSegment(mockTitle, 'Mock1')}_Report.pdf`
      : `${sanitizeFileSegment(schoolName, 'School')}_Basic9_${sanitizeFileSegment(mockTitle, 'Mock1')}_AllReports.pdf`);

  if (download) {
    triggerPdfDownload(pdf, resolvedFilename);
  }

  return {
    pdf,
    filename: resolvedFilename,
    pageCount: pdf.getNumberOfPages(),
    candidateCount: targetList.length,
  };
}

/**
 * 2. MASTER AGGREGATE BROADSHEET PDF (A4 Landscape — Ranked Best to Worst)
 * Replicates attached Sample 2 with Score(Grade) cells, auto multi-page continuation headers,
 * Class Mean / Averages footer row, and Form Master + Headmaster Signatures.
 */
export async function generateMockBroadsheetPdf({
  candidates = [],
  mock = {},
  metadata = {},
  institution = null,
  subjects = BECE_DEFAULT_SUBJECTS,
  analysis = null,
  download = true,
  filename = '',
} = {}) {
  const computed = analysis || computeMockAnalysis({ candidates, mock, subjects });
  if (computed.rankedCandidates.length === 0) {
    throw new Error('No Basic 9 candidates available to export Master Aggregate Sheet.');
  }

  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const crestSrc = institution?.schoolCrestUrl || metadata?.schoolCrestUrl || '';
  const [coaAsset, crestAsset] = await Promise.all([
    resolveEmblemAsset(GHANA_COA_DATA_URI, 260),
    crestSrc ? resolveEmblemAsset(crestSrc, 260) : Promise.resolve(null),
  ]);

  const pageW = pdf.internal.pageSize.getWidth(); // 297mm
  const pageH = pdf.internal.pageSize.getHeight(); // 210mm
  const marginX = 9.0;
  const usableW = pageW - marginX * 2; // 279mm
  const centerX = marginX + usableW / 2;

  const schoolName = String(institution?.schoolName || metadata?.schoolName || 'BASIC SCHOOL').trim().toUpperCase();
  const district = String(metadata?.district || institution?.district || '').trim().toUpperCase();
  const mockTitle = String(mock?.title || 'MOCK 1').trim().toUpperCase();
  const academicYear = String(metadata?.academicYear || '2026/2027').trim();
  const headTeacherName = resolveHeadTeacherName(institution, metadata).toUpperCase();
  const coordinatorName = String(metadata?.coordinatorName || metadata?.teacherName || '').trim().toUpperCase();

  // Dynamic column geometry (handles 9, 10, or 11 subjects cleanly)
  const subCount = computed.subjects.length;
  const wPos = 10.5;
  const wIdx = 22.0;
  const wName = subCount <= 9 ? 44.0 : 38.0;
  const wSex = 8.5;
  const wTotal = 13.5;
  const wAvg = 13.0;
  const wAgg = 12.0;
  const wStanding = 27.5;
  const fixedW = wPos + wIdx + wName + wSex + wTotal + wAvg + wAgg + wStanding;
  const wSub = (usableW - fixedW) / Math.max(subCount, 1);

  const columns = [
    { label: 'Pos', subLabel: '', w: wPos, align: 'center' },
    { label: 'Index No.', subLabel: '', w: wIdx, align: 'center' },
    { label: 'Candidate Name', subLabel: '', w: wName, align: 'left' },
    { label: 'Sex', subLabel: '', w: wSex, align: 'center' },
    ...computed.subjects.map((sub) => ({
      label: sub.short,
      subLabel: sub.group === 'CORE' ? 'Core' : 'Elec',
      w: wSub,
      align: 'center',
    })),
    { label: 'Total', subLabel: `(${computed.overview.maxPossibleTotal})`, w: wTotal, align: 'center' },
    { label: 'Avg', subLabel: '(%)', w: wAvg, align: 'center' },
    { label: 'BECE', subLabel: 'Agg', w: wAgg, align: 'center' },
    { label: 'Standing', subLabel: '', w: wStanding, align: 'left' },
  ];

  const drawBroadsheetHeader = (startY) => {
    const hdrH = 9.0;
    pdf.setFillColor(244, 244, 245);
    pdf.setDrawColor(0, 0, 0);
    pdf.setLineWidth(0.35);
    pdf.rect(marginX, startY, usableW, hdrH, 'FD');

    let cx = marginX;
    pdf.setTextColor(0, 0, 0);
    columns.forEach((col, i) => {
      if (i > 0) pdf.line(cx, startY, cx, startY + hdrH);
      const tx = col.align === 'center' ? cx + col.w / 2 : cx + 1.6;
      pdf.setFont('helvetica', 'bold');
      if (col.subLabel) {
        pdf.setFontSize(7.2);
        pdf.text(col.label, tx, startY + 4.0, { align: col.align });
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(6.2);
        pdf.text(col.subLabel, tx, startY + 7.4, { align: col.align });
      } else {
        pdf.setFontSize(7.2);
        pdf.text(col.label, tx, startY + 5.6, { align: col.align });
      }
      cx += col.w;
    });
    return startY + hdrH;
  };

  // --- Page 1 Title Block ---
  const topY = 8.0;
  const logoSize = 15.5;
  if (coaAsset) addContainedEmblem(pdf, coaAsset, marginX + 3, topY, logoSize, logoSize, 'bs_coa');
  if (crestAsset) addContainedEmblem(pdf, crestAsset, marginX + usableW - logoSize - 3, topY, logoSize, logoSize, 'bs_crest');

  pdf.setTextColor(0, 0, 0);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(9.5);
  const topLine = district ? `GHANA EDUCATION SERVICE  •  ${district}` : 'GHANA EDUCATION SERVICE';
  pdf.text(topLine, centerX, topY + 3.6, { align: 'center' });

  pdf.setFontSize(13.5);
  pdf.text(schoolName, centerX, topY + 9.2, { align: 'center' });

  pdf.setFontSize(9.2);
  pdf.text(
    `BASIC 9 — ${mockTitle} ANALYSIS & MASTER AGGREGATE SHEET (RANKED BEST TO WORST)`,
    centerX,
    topY + 13.8,
    { align: 'center' }
  );

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(7.8);
  pdf.text(
    `Academic Year: ${academicYear} | No. On Roll: ${computed.overview.registered} | Sat: ${computed.overview.sat} | Pass Rate (Agg 6–30): ${computed.overview.pass6to30Rate}% (${computed.overview.pass6to30Count}/${computed.overview.sat}) | Aggregate = 4 Core + Best 2 Electives`,
    centerX,
    topY + 17.8,
    { align: 'center' }
  );

  let y = drawBroadsheetHeader(topY + 20.8);
  const rowH = 5.4;
  const maxContentY = pageH - 12.0;

  computed.rankedCandidates.forEach((cand) => {
    if (y + rowH > maxContentY) {
      pdf.addPage();
      y = drawBroadsheetHeader(10.0);
    }

    // Subtle light green tint on GES Pass rows (Agg 6–30) for instant visual scanning
    if (cand.isGesPass) {
      pdf.setFillColor(246, 253, 248);
      pdf.rect(marginX, y, usableW, rowH, 'FD');
    } else {
      pdf.rect(marginX, y, usableW, rowH);
    }

    const rowCells = [
      { text: cand.position || '—', bold: true },
      { text: cand.indexNumber || '—', bold: false },
      { text: String(cand.name || '').toUpperCase(), bold: true },
      { text: cand.gender || '—', bold: false },
      ...computed.subjects.map((sub) => {
        const s = cand.subjects[sub.key];
        if (!s || (!s.isEntered && !s.isAbsent)) return { text: '—', bold: false };
        if (s.isAbsent) return { text: 'ABS', bold: false };
        return { text: `${Math.round(s.score)}(${s.grade})`, bold: false };
      }),
      { text: cand.isSat ? String(cand.totalScore) : '—', bold: true },
      { text: cand.isSat ? `${cand.meanAverage}%` : '—', bold: false },
      { text: cand.aggregate !== null ? String(cand.aggregate) : '—', bold: true },
      { text: cand.gesStanding, bold: cand.isGesPass },
    ];

    let rx = marginX;
    const textY = y + rowH / 2 + 1.05;
    pdf.setLineWidth(0.2);
    pdf.setDrawColor(0, 0, 0);
    rowCells.forEach((cell, ci) => {
      const col = columns[ci];
      if (ci > 0) pdf.line(rx, y, rx, y + rowH);
      pdf.setFont('helvetica', cell.bold ? 'bold' : 'normal');
      const tx = col.align === 'center' ? rx + col.w / 2 : rx + 1.5;
      drawFittedText(pdf, cell.text, tx, textY, col.w - 2.4, 7.1, 5.6, col.align);
      rx += col.w;
    });
    y += rowH;
  });

  // --- Bottom CLASS MEAN / AVERAGES Row + Signatures ---
  if (y + rowH + 22 > pageH - 8) {
    pdf.addPage();
    y = drawBroadsheetHeader(10.0);
  }

  const meanH = 6.2;
  pdf.setFillColor(244, 244, 245);
  pdf.setDrawColor(0, 0, 0);
  pdf.setLineWidth(0.4);
  pdf.rect(marginX, y, usableW, meanH, 'FD');

  const labelSpanW = wPos + wIdx + wName + wSex;
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(7.2);
  pdf.text('CLASS MEAN / AVERAGES:', marginX + labelSpanW - 2.0, y + 4.1, { align: 'right' });

  let mx = marginX + labelSpanW;
  computed.subjectAnalytics.forEach((sa) => {
    pdf.line(mx, y, mx, y + meanH);
    const val = sa.isWritten ? `${sa.meanScore}%` : '—';
    drawFittedText(pdf, val, mx + wSub / 2, y + 4.1, wSub - 1.6, 7.0, 5.6, 'center');
    mx += wSub;
  });

  // Total, Avg, Mean Agg, Label
  const summaryTail = [
    { w: wTotal, text: computed.overview.sat > 0 ? String(computed.overview.meanTotal) : '—' },
    { w: wAvg, text: '-' },
    { w: wAgg, text: computed.overview.meanAggregate !== null ? String(computed.overview.meanAggregate) : '—' },
    { w: wStanding, text: 'Mean Agg', align: 'left' },
  ];
  summaryTail.forEach((item) => {
    pdf.line(mx, y, mx, y + meanH);
    const align = item.align || 'center';
    const tx = align === 'center' ? mx + item.w / 2 : mx + 1.6;
    drawFittedText(pdf, item.text, tx, y + 4.1, item.w - 2.2, 7.1, 5.8, align);
    mx += item.w;
  });

  y += meanH + 14.0;
  const sigLeftX = marginX + usableW * 0.25;
  const sigRightX = marginX + usableW * 0.75;
  pdf.setLineWidth(0.45);
  pdf.line(sigLeftX - 28, y, sigLeftX + 28, y);
  pdf.line(sigRightX - 28, y, sigRightX + 28, y);

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(7.8);
  pdf.text('FORM MASTER / CLASS TEACHER', sigLeftX, y + 4.0, { align: 'center' });
  pdf.text("HEADMASTER'S SIGNATURE & STAMP", sigRightX, y + 4.0, { align: 'center' });
  if (coordinatorName && coordinatorName !== 'BASIC 9 MOCK COORDINATOR') {
    pdf.setFontSize(7.6);
    pdf.text(coordinatorName, sigLeftX, y + 7.6, { align: 'center' });
  }
  if (headTeacherName) {
    pdf.setFontSize(7.6);
    pdf.text(headTeacherName, sigRightX, y + 7.6, { align: 'center' });
  }

  const resolvedFilename =
    filename ||
    `${sanitizeFileSegment(schoolName, 'School')}_Basic9_${sanitizeFileSegment(mockTitle, 'Mock1')}_MasterAggregateSheet.pdf`;

  if (download) {
    triggerPdfDownload(pdf, resolvedFilename);
  }

  return {
    pdf,
    filename: resolvedFilename,
    pageCount: pdf.getNumberOfPages(),
    candidateCount: computed.rankedCandidates.length,
  };
}

/**
 * 3. GES MUNICIPAL DIRECTORATE STATISTICAL SUMMARY PDF (A4 Portrait)
 * Official executive pack: Agg 6–30 Pass Rate %, Gender Disaggregation, 6-Tier Bands,
 * Subject Grade 1–9 Matrix, Near-Pass Rescue Cohort (Agg 31–36), and Headmaster Signature.
 */
export async function generateMockAnalyticsSummaryPdf({
  candidates = [],
  mock = {},
  metadata = {},
  institution = null,
  subjects = BECE_DEFAULT_SUBJECTS,
  analysis = null,
  download = true,
  filename = '',
} = {}) {
  const computed = analysis || computeMockAnalysis({ candidates, mock, subjects });
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const crestSrc = institution?.schoolCrestUrl || metadata?.schoolCrestUrl || '';
  const [coaAsset, crestAsset] = await Promise.all([
    resolveEmblemAsset(GHANA_COA_DATA_URI, 260),
    crestSrc ? resolveEmblemAsset(crestSrc, 260) : Promise.resolve(null),
  ]);

  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();
  const marginX = 12.0;
  const usableW = pageW - marginX * 2;
  const centerX = marginX + usableW / 2;

  const schoolName = String(institution?.schoolName || metadata?.schoolName || 'BASIC SCHOOL').trim().toUpperCase();
  const district = String(metadata?.district || institution?.district || '').trim().toUpperCase();
  const mockTitle = String(mock?.title || 'MOCK 1').trim().toUpperCase();
  const academicYear = String(metadata?.academicYear || '2026/2027').trim();
  const headTeacherName = resolveHeadTeacherName(institution, metadata).toUpperCase();

  // Header
  const topY = 10.0;
  const logoSize = 15.5;
  if (coaAsset) addContainedEmblem(pdf, coaAsset, marginX, topY, logoSize, logoSize, 'an_coa');
  if (crestAsset) addContainedEmblem(pdf, crestAsset, marginX + usableW - logoSize, topY, logoSize, logoSize, 'an_crest');

  let y = topY + 4.0;
  pdf.setTextColor(0, 0, 0);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(10.5);
  pdf.text('GHANA EDUCATION SERVICE', centerX, y, { align: 'center' });
  y += 4.0;
  if (district) {
    pdf.setFontSize(8.8);
    pdf.text(district, centerX, y, { align: 'center' });
    y += 4.2;
  }
  pdf.setFontSize(12.8);
  drawFittedText(pdf, schoolName, centerX, y, usableW - 40, 12.8, 9.5, 'center');
  y += 5.2;
  pdf.setFontSize(9.5);
  pdf.text(`BASIC 9 — ${mockTitle} BECE STATISTICAL ANALYSIS REPORT (${academicYear})`, centerX, y, { align: 'center' });
  y += 2.4;
  pdf.setLineWidth(0.5);
  pdf.line(marginX, y, marginX + usableW, y);
  y += 5.0;

  // 4 Headline KPI Cards
  const kpiGap = 3.0;
  const kpiW = (usableW - kpiGap * 3) / 4;
  const kpiH = 18.0;
  const kpis = [
    {
      label: 'GES PASS RATE (6–30)',
      val: `${computed.overview.pass6to30Rate}%`,
      sub: `${computed.overview.pass6to30Count} of ${computed.overview.sat} sat`,
    },
    {
      label: 'QUALITY PASS (6–24)',
      val: `${computed.overview.quality6to24Rate}%`,
      sub: `${computed.overview.quality6to24Count} candidate${computed.overview.quality6to24Count === 1 ? '' : 's'}`,
    },
    {
      label: 'MEAN AGGREGATE',
      val: computed.overview.meanAggregate !== null ? String(computed.overview.meanAggregate) : '—',
      sub: `Best: ${computed.overview.bestAggregate ?? '—'} | Worst: ${computed.overview.worstAggregate ?? '—'}`,
    },
    {
      label: 'CANDIDATES SAT',
      val: `${computed.overview.sat} / ${computed.overview.registered}`,
      sub: `Absent: ${computed.overview.absent}`,
    },
  ];
  kpis.forEach((k, idx) => {
    const x = marginX + idx * (kpiW + kpiGap);
    pdf.setFillColor(idx === 0 ? 240 : 250, idx === 0 ? 250 : 250, idx === 0 ? 245 : 250);
    pdf.setDrawColor(80, 80, 80);
    pdf.setLineWidth(0.3);
    pdf.roundedRect(x, y, kpiW, kpiH, 1.5, 1.5, 'FD');
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(6.6);
    pdf.text(k.label, x + kpiW / 2, y + 4.5, { align: 'center' });
    pdf.setFontSize(12.2);
    pdf.text(k.val, x + kpiW / 2, y + 11.2, { align: 'center' });
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(6.6);
    pdf.text(k.sub, x + kpiW / 2, y + 15.6, { align: 'center' });
  });
  y += kpiH + 6.0;

  // Section 1: Gender-Disaggregated Pass Table
  const drawSimpleTable = (title, headers, widths, aligns, rows, startY) => {
    let ty = startY;
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.5);
    pdf.setTextColor(0, 0, 0);
    pdf.text(title, marginX, ty);
    ty += 2.0;

    const hh = 6.2;
    const rh = 5.4;
    pdf.setFillColor(244, 244, 245);
    pdf.setDrawColor(0, 0, 0);
    pdf.setLineWidth(0.35);
    pdf.rect(marginX, ty, usableW, hh, 'FD');
    let cx = marginX;
    pdf.setFontSize(7.2);
    headers.forEach((h, i) => {
      if (i > 0) pdf.line(cx, ty, cx, ty + hh);
      const tx = aligns[i] === 'center' ? cx + widths[i] / 2 : cx + 1.8;
      drawFittedText(pdf, h, tx, ty + 4.1, widths[i] - 2.4, 7.2, 5.8, aligns[i]);
      cx += widths[i];
    });
    ty += hh;

    pdf.setLineWidth(0.2);
    rows.forEach((row, rIdx) => {
      const isTotalRow = rIdx === rows.length - 1 && String(row[0]).toUpperCase().includes('TOTAL');
      if (isTotalRow) {
        pdf.setFillColor(246, 247, 249);
        pdf.rect(marginX, ty, usableW, rh, 'FD');
      } else {
        pdf.rect(marginX, ty, usableW, rh);
      }
      let rx = marginX;
      row.forEach((cell, ci) => {
        if (ci > 0) pdf.line(rx, ty, rx, ty + rh);
        pdf.setFont('helvetica', isTotalRow || ci === 0 ? 'bold' : 'normal');
        const tx = aligns[ci] === 'center' ? rx + widths[ci] / 2 : rx + 1.8;
        drawFittedText(pdf, String(cell), tx, ty + 3.8, widths[ci] - 2.4, 7.2, 5.8, aligns[ci]);
        rx += widths[ci];
      });
      ty += rh;
    });
    pdf.setLineWidth(0.4);
    pdf.rect(marginX, startY + 2.0, usableW, ty - (startY + 2.0));
    return ty + 5.5;
  };

  const g = computed.genderBreakdown;
  y = drawSimpleTable(
    '1. GENDER-DISAGGREGATED BECE PASS ANALYSIS (AGGREGATE 6–30)',
    ['GROUP', 'ROLL', 'SAT', 'ABS', 'PASS (6–30)', 'PASS %', 'MEAN AGG', 'BEST AGG', 'MATH 1–6%', 'SCI 1–6%'],
    [28, 14, 14, 14, 22, 18, 19, 17, 19, 21],
    ['left', 'center', 'center', 'center', 'center', 'center', 'center', 'center', 'center', 'center'],
    [
      ['Boys (Male)', g.M.registered, g.M.sat, g.M.absent, g.M.pass6to30Count, `${g.M.pass6to30Rate}%`, g.M.meanAggregate ?? '—', g.M.bestAggregate ?? '—', g.M.mathsPassRate !== null ? `${g.M.mathsPassRate}%` : '—', g.M.sciencePassRate !== null ? `${g.M.sciencePassRate}%` : '—'],
      ['Girls (Female)', g.F.registered, g.F.sat, g.F.absent, g.F.pass6to30Count, `${g.F.pass6to30Rate}%`, g.F.meanAggregate ?? '—', g.F.bestAggregate ?? '—', g.F.mathsPassRate !== null ? `${g.F.mathsPassRate}%` : '—', g.F.sciencePassRate !== null ? `${g.F.sciencePassRate}%` : '—'],
      ['TOTAL COHORT', g.total.registered, g.total.sat, g.total.absent, g.total.pass6to30Count, `${g.total.pass6to30Rate}%`, g.total.meanAggregate ?? '—', g.total.bestAggregate ?? '—', g.total.mathsPassRate !== null ? `${g.total.mathsPassRate}%` : '—', g.total.sciencePassRate !== null ? `${g.total.sciencePassRate}%` : '—'],
    ],
    y
  );

  // Section 2: 6-Tier Aggregate Band Breakdown
  y = drawSimpleTable(
    '2. BECE AGGREGATE BAND DISTRIBUTION & CSSPS READINESS',
    ['AGGREGATE BAND', 'BOYS', 'GIRLS', 'TOTAL', '% OF SAT', 'CSSPS PLACEMENT STANDING'],
    [48, 18, 18, 18, 22, usableW - 124],
    ['left', 'center', 'center', 'center', 'center', 'left'],
    computed.bandDistribution.map((b) => [
      b.label,
      b.boys,
      b.girls,
      b.count,
      `${b.percent}%`,
      b.csspsHint,
    ]),
    y
  );

  // Section 3: Subject Grade 1–9 Distribution Matrix
  const subW = 42;
  const gW = 9.2; // 9 grade cols = 82.8mm
  const satW = 11.2;
  const meanW = 16;
  const passW = 17;
  const failW = usableW - subW - satW - gW * 9 - meanW - passW;
  y = drawSimpleTable(
    '3. SUBJECT-BY-SUBJECT GRADE (1–9) DISTRIBUTION MATRIX',
    ['SUBJECT', 'SAT', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'MEAN%', 'PASS 1–6', 'FAIL 7–9'],
    [subW, satW, gW, gW, gW, gW, gW, gW, gW, gW, gW, meanW, passW, failW],
    ['left', 'center', 'center', 'center', 'center', 'center', 'center', 'center', 'center', 'center', 'center', 'center', 'center', 'center'],
    computed.subjectAnalytics.map((sa) => [
      sa.name,
      sa.enteredCount,
      sa.gradeCounts[1],
      sa.gradeCounts[2],
      sa.gradeCounts[3],
      sa.gradeCounts[4],
      sa.gradeCounts[5],
      sa.gradeCounts[6],
      sa.gradeCounts[7],
      sa.gradeCounts[8],
      sa.gradeCounts[9],
      sa.isWritten ? `${sa.meanScore}%` : '—',
      sa.isWritten ? `${sa.passRate}%` : '—',
      sa.isWritten ? `${sa.failRate}%` : '—',
    ]),
    y
  );

  // Section 4: Near-Pass Rescue Cohort (Agg 31–36) — Page 2 if tight
  if (computed.nearPassRescue.length > 0) {
    const neededH = 14 + Math.min(computed.nearPassRescue.length, 15) * 5.4;
    if (y + neededH > pageH - 28) {
      pdf.addPage();
      y = 14.0;
    }
    y = drawSimpleTable(
      `4. PRIORITY NEAR-PASS RESCUE COHORT — AGGREGATE 31–36 (${computed.nearPassRescue.length} CANDIDATES)`,
      ['INDEX NO.', 'CANDIDATE NAME', 'AGG', 'GAP', 'RECOMMENDED INTERVENTION TARGETS'],
      [25, 44, 13, 14, usableW - 96],
      ['center', 'left', 'center', 'center', 'left'],
      computed.nearPassRescue.slice(0, 18).map((c) => [
        c.indexNumber || '—',
        c.name,
        c.aggregate,
        `+${c.pointsAbove30}`,
        c.actionTip,
      ]),
      y
    );
  }

  // Headmaster Signature & Stamp
  if (y + 20 > pageH - 10) {
    pdf.addPage();
    y = 22.0;
  }
  const sigY = Math.min(pageH - 16.0, y + 12.0);
  pdf.setDrawColor(0, 0, 0);
  pdf.setLineWidth(0.45);
  pdf.line(marginX + usableW * 0.08, sigY, marginX + usableW * 0.42, sigY);
  pdf.line(marginX + usableW * 0.58, sigY, marginX + usableW * 0.92, sigY);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8.0);
  pdf.text('BECE COORDINATOR / FORM MASTER', marginX + usableW * 0.25, sigY + 4.2, { align: 'center' });
  pdf.text("HEADMASTER'S SIGNATURE & STAMP", marginX + usableW * 0.75, sigY + 4.2, { align: 'center' });
  if (headTeacherName) {
    pdf.text(headTeacherName, marginX + usableW * 0.75, sigY + 8.0, { align: 'center' });
  }

  const resolvedFilename =
    filename ||
    `${sanitizeFileSegment(schoolName, 'School')}_Basic9_${sanitizeFileSegment(mockTitle, 'Mock1')}_GES_Analytics_Report.pdf`;

  if (download) {
    triggerPdfDownload(pdf, resolvedFilename);
  }

  return {
    pdf,
    filename: resolvedFilename,
    pageCount: pdf.getNumberOfPages(),
  };
}
