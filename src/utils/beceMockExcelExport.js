import ExcelJS from 'exceljs';
import {
  BECE_DEFAULT_SUBJECTS,
  computeMockAnalysis,
  computeMockProgression,
} from './beceMockEngine.js';

function cleanSeg(raw = '', fallback = 'Mock') {
  return (
    String(raw || '')
      .trim()
      .replace(/[^a-zA-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40) || fallback
  );
}

function styleHeaderRow(row) {
  row.font = { bold: true };
  row.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFF1F5F9' },
  };
}

function autoFitColumns(ws, minWidth = 10, maxWidth = 34) {
  ws.columns.forEach((col) => {
    let best = minWidth;
    col.eachCell({ includeEmpty: false }, (cell) => {
      const len = String(cell.value ?? '').length + 3;
      if (len > best) best = len;
    });
    col.width = Math.min(maxWidth, best);
  });
}

/**
 * Exports a styled multi-sheet Excel (.xlsx) workbook for Basic 9 Mock analysis using ExcelJS:
 * 1. Master Broadsheet (Ranked Best to Worst)
 * 2. GES Pass Analysis (Agg 6-30 Pass %, Gender Split & 6-Tier Bands)
 * 3. Subject Grade 1-9 Matrix
 * 4. Mock Progression (when 2+ mocks exist)
 */
export async function exportMockAnalysisToExcel({
  candidates = [],
  mock = {},
  mocks = {},
  metadata = {},
  institution = null,
  subjects = BECE_DEFAULT_SUBJECTS,
  analysis = null,
  download = true,
} = {}) {
  const computed = analysis || computeMockAnalysis({ candidates, mock, subjects });
  const schoolName = String(institution?.schoolName || metadata?.schoolName || 'Basic School').trim();
  const mockTitle = String(mock?.title || 'MOCK 1').trim();
  const wb = new ExcelJS.Workbook();
  wb.creator = 'WebSBA Basic 9 Mock Portal';
  wb.created = new Date();

  // Sheet 1: Master Aggregate Broadsheet (Grades Only, Position in Last Column)
  const wsBs = wb.addWorksheet('Master Broadsheet');
  const titleRow = wsBs.addRow([`${schoolName.toUpperCase()} — BASIC 9 ${mockTitle.toUpperCase()} GRADES & MASTER AGGREGATE SHEET`]);
  titleRow.font = { bold: true, size: 15 };
  const subTitleRow = wsBs.addRow([
    `Academic Year: ${metadata?.academicYear || ''} | Roll: ${computed.overview.registered} | Sat: ${computed.overview.sat} | GES Pass (6-30): ${computed.overview.pass6to30Rate}%`,
  ]);
  subTitleRow.font = { size: 12 };
  wsBs.addRow([]);

  const bsHdr = wsBs.addRow([
    'Index No.',
    'Candidate Name',
    'Sex',
    ...computed.subjects.map((s) => `${s.short} (${s.group === 'CORE' ? 'Core' : 'Elec'})`),
    `Total (${computed.overview.maxPossibleTotal})`,
    'BECE Agg',
    'Standing',
    'Pos',
  ]);
  styleHeaderRow(bsHdr);
  bsHdr.font = { bold: true, size: 12 };

  computed.rankedCandidates.forEach((c) => {
    const r = wsBs.addRow([
      c.indexNumber || '',
      c.name,
      c.gender || '',
      ...computed.subjects.map((s) => {
        const info = c.subjects[s.key];
        if (!info || (!info.isEntered && !info.isAbsent)) return '-';
        if (info.isAbsent) return 'ABS';
        return info.grade;
      }),
      c.isSat ? c.totalScore : '-',
      c.aggregate !== null ? c.aggregate : '-',
      c.gesStanding,
      c.position,
    ]);
    r.font = { size: 12 };
  });

  const meanRow = wsBs.addRow([
    '',
    'CLASS MEAN GRADE',
    '',
    ...computed.subjectAnalytics.map((sa) => (sa.isWritten && sa.meanGrade !== null ? sa.meanGrade : '-')),
    computed.overview.sat > 0 ? computed.overview.meanTotal : '-',
    computed.overview.meanAggregate !== null ? computed.overview.meanAggregate : '-',
    'Mean Agg',
    '-',
  ]);
  styleHeaderRow(meanRow);
  meanRow.font = { bold: true, size: 12 };
  autoFitColumns(wsBs);

  // Sheet 2: GES Statistical Summary & Gender Breakdown
  const wsSum = wb.addWorksheet('GES Pass Analysis');
  const sumTitle = wsSum.addRow([`${schoolName.toUpperCase()} — BASIC 9 ${mockTitle.toUpperCase()} GES STATISTICAL SUMMARY`]);
  sumTitle.font = { bold: true, size: 13 };
  wsSum.addRow([]);
  styleHeaderRow(wsSum.addRow(['HEADLINE METRIC', 'VALUE']));
  [
    ['Registered Candidates', computed.overview.registered],
    ['Candidates Sat', computed.overview.sat],
    ['Absent Candidates', computed.overview.absent],
    ['GES Pass Count (Agg 6-30)', computed.overview.pass6to30Count],
    ['GES Pass Rate (Agg 6-30)', `${computed.overview.pass6to30Rate}%`],
    ['Quality Pass Rate (Agg 6-24)', `${computed.overview.quality6to24Rate}%`],
    ['CSSPS Auto-Placement Eligible (Agg 6-36)', `${computed.overview.autoPlace6to36Rate}%`],
    ['Mean BECE Aggregate', computed.overview.meanAggregate ?? '-'],
    ['Best Aggregate', computed.overview.bestAggregate ?? '-'],
    ['Worst Aggregate', computed.overview.worstAggregate ?? '-'],
  ].forEach((r) => wsSum.addRow(r));

  wsSum.addRow([]);
  styleHeaderRow(
    wsSum.addRow(['GENDER DISAGGREGATED ANALYSIS', 'ROLL', 'SAT', 'ABS', 'PASS (6-30)', 'PASS %', 'MEAN AGG', 'BEST AGG', 'MATHS 1-6%', 'SCIENCE 1-6%'])
  );
  const g = computed.genderBreakdown;
  [
    ['Boys (Male)', g.M],
    ['Girls (Female)', g.F],
    ['TOTAL COHORT', g.total],
  ].forEach(([label, d]) => {
    const r = wsSum.addRow([
      label,
      d.registered,
      d.sat,
      d.absent,
      d.pass6to30Count,
      `${d.pass6to30Rate}%`,
      d.meanAggregate ?? '-',
      d.bestAggregate ?? '-',
      d.mathsPassRate !== null ? `${d.mathsPassRate}%` : '-',
      d.sciencePassRate !== null ? `${d.sciencePassRate}%` : '-',
    ]);
    if (label === 'TOTAL COHORT') r.font = { bold: true };
  });

  wsSum.addRow([]);
  styleHeaderRow(wsSum.addRow(['AGGREGATE BAND DISTRIBUTION', 'BOYS', 'GIRLS', 'TOTAL', '% OF SAT', 'CSSPS STANDING']));
  computed.bandDistribution.forEach((b) => {
    wsSum.addRow([b.label, b.boys, b.girls, b.count, `${b.percent}%`, b.csspsHint]);
  });
  autoFitColumns(wsSum);

  // Sheet 3: Subject Grade 1-9 Distribution Matrix
  const wsSub = wb.addWorksheet('Subject Grade 1-9');
  styleHeaderRow(
    wsSub.addRow(['Subject', 'Group', 'Sat', 'Gr 1', 'Gr 2', 'Gr 3', 'Gr 4', 'Gr 5', 'Gr 6', 'Gr 7', 'Gr 8', 'Gr 9', 'Mean %', 'High Prof (1-3)%', 'Pass (1-6)%', 'Fail (7-9)%'])
  );
  computed.subjectAnalytics.forEach((sa) => {
    wsSub.addRow([
      sa.name,
      sa.group,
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
      sa.isWritten ? `${sa.meanScore}%` : '-',
      sa.isWritten ? `${sa.highProfRate}%` : '-',
      sa.isWritten ? `${sa.passRate}%` : '-',
      sa.isWritten ? `${sa.failRate}%` : '-',
    ]);
  });
  autoFitColumns(wsSub);

  // Sheet 4: Multi-Mock Progression (if multiple mocks exist)
  if (Object.values(mocks || {}).length >= 2) {
    const prog = computeMockProgression({ candidates, mocks, subjects });
    const wsProg = wb.addWorksheet('Mock Progression');
    styleHeaderRow(
      wsProg.addRow([
        'Index No.',
        'Candidate Name',
        'Sex',
        ...prog.orderedMocks.map((m) => `${m.title} Agg`),
        'Change (First to Latest)',
        'Trend',
      ])
    );
    prog.candidateTrajectories.forEach((t) => {
      wsProg.addRow([
        t.indexNumber || '',
        t.name,
        t.gender || '',
        ...t.history.map((h) => (h.isSat && h.aggregate !== null ? h.aggregate : '-')),
        t.deltaFromFirst !== null ? (t.deltaFromFirst > 0 ? `+${t.deltaFromFirst}` : String(t.deltaFromFirst)) : '-',
        t.trend.toUpperCase(),
      ]);
    });
    autoFitColumns(wsProg);
  }

  const fileName = `${cleanSeg(schoolName, 'School')}_Basic9_${cleanSeg(mockTitle, 'Mock1')}_BECE_Analysis.xlsx`;
  const buffer = await wb.xlsx.writeBuffer();

  if (download && typeof window !== 'undefined' && typeof document !== 'undefined') {
    const blob = new Blob([buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 15000);
  }

  return { fileName, buffer };
}
