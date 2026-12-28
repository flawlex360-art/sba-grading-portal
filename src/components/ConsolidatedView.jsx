import React, { useState, useMemo, useRef } from 'react';
import {
  Award,
  Download,
  Printer,
  TrendingUp,
  CheckCircle,
  AlertTriangle,
  BarChart2,
  Sparkles,
  Loader2,
  FileText,
  Archive,
  Share2,
  X,
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import toast from 'react-hot-toast';
import { GradeDistributionChart, SubjectPerformanceChart } from './AnalyticsCharts';
import { generateClassSummary } from '../utils/aiSummary';
import {
  SCHOOL_LEVELS,
  JHS_SUBJECTS_LIST,
  filterActiveSubjectsForLevel,
  getDefaultSubjectsListForLevel,
  resolveSchoolLevel,
} from '../constants/curriculum';
import {
  generateClassBroadsheetPdf,
  prepareClassBroadsheetModel,
  printClassBroadsheet,
} from '../utils/classBroadsheetPdfGenerator';
import {
  prepareTermlyArchiveModel,
  generateTermlyArchivePdf,
  printTermlyArchive,
} from '../utils/termlyArchivePdfGenerator';
import { GHANA_COA_DATA_URI } from '../utils/logoAsset';
import SchoolCrestImage from './SchoolCrestImage';
import { canSharePdfFiles, shareOrDownloadPdf } from '../utils/mobilePdfShare';
import { useAndroidBackButton } from '../utils/mobileUxHelpers';

const DEFAULT_JHS_HEADERS = JHS_SUBJECTS_LIST
  .filter((s) => s.key !== 'FRENCH' && s.key !== 'ARABIC')
  .map((s) => ({ name: s.key, key: s.name }));

export default function ConsolidatedView({
  computedResults = [],
  teacherSubjects = [],
  onPrintAnalytics,
  metadata = {},
  institution = null,
  viewingTerm = '',
  termData = null,
}) {
  const schoolLevel = resolveSchoolLevel(metadata?.classLevel, metadata?.level);
  const isKgMode = schoolLevel === SCHOOL_LEVELS.KG || computedResults.some((s) => s?.isKgResult);

  const SUBJECT_HEADERS =
    teacherSubjects && teacherSubjects.length > 0
      ? filterActiveSubjectsForLevel(teacherSubjects, schoolLevel, metadata?.classLevel).map((sub) => ({
          name: sub.key,
          key: sub.name,
        }))
      : schoolLevel === SCHOOL_LEVELS.JHS
      ? DEFAULT_JHS_HEADERS
      : getDefaultSubjectsListForLevel(schoolLevel, metadata?.classLevel).map((sub) => ({
          name: sub.key,
          key: sub.name,
        }));

  const [filter, setFilter] = useState('all'); // Primary/JHS: all|pass|top5|bottom5|atRisk|boys|girls; KG: all|ind|dev|support|boys|girls
  const [aiSummary, setAiSummary] = useState('');
  const [isGeneratingSummary, setIsGeneratingSummary] = useState(false);
  const [isSavingPdf, setIsSavingPdf] = useState(false);
  const [isPrinting, setIsPrinting] = useState(false);
  const [isSavingArchive, setIsSavingArchive] = useState(false);
  const [isPrintingArchive, setIsPrintingArchive] = useState(false);
  const [archiveConfirmOpen, setArchiveConfirmOpen] = useState(false);
  const pdfLockRef = useRef(false);
  const pdfCooldownRef = useRef(0);
  const archiveLockRef = useRef(false);
  const archiveCooldownRef = useRef(0);
  const supportsNativeShare = useMemo(() => canSharePdfFiles(), []);

  useAndroidBackButton(archiveConfirmOpen, () => {
    if (!isSavingArchive) setArchiveConfirmOpen(false);
  });

  const isMaleGender = (g) => {
    const u = String(g || '').trim().toUpperCase();
    return u === 'M' || u === 'MALE' || u === 'BOY';
  };
  const isFemaleGender = (g) => {
    const u = String(g || '').trim().toUpperCase();
    return u === 'F' || u === 'FEMALE' || u === 'GIRL';
  };

  // Full Grades-Only Broadsheet Model (matches Basic 9 Master Aggregate Sheet PDF)
  const fullBroadsheet = useMemo(
    () =>
      prepareClassBroadsheetModel({
        computedResults,
        teacherSubjects,
        metadata,
        institution,
        viewingTerm,
      }),
    [computedResults, teacherSubjects, metadata, institution, viewingTerm]
  );

  // Full Comprehensive Termly Archive Model (2–4 A4 Landscape Sheets: always includes full class)
  const termlyArchiveModel = useMemo(
    () =>
      prepareTermlyArchiveModel({
        computedResults,
        teacherSubjects,
        metadata,
        institution,
        viewingTerm,
        termData,
      }),
    [computedResults, teacherSubjects, metadata, institution, viewingTerm, termData]
  );

  // Filtered rows respecting quick filter pills while keeping official full-class rankings & class means
  const filteredBroadsheetRows = useMemo(() => {
    const base = fullBroadsheet.rankedRows;
    if (isKgMode) {
      if (filter === 'ind') {
        return base.filter((r) => (r.raw?.masteryCounts?.IND || 0) > 0 && (r.raw?.masteryCounts?.NYS || 0) === 0);
      }
      if (filter === 'dev') return base.filter((r) => (r.raw?.masteryCounts?.DEV || 0) > 0);
      if (filter === 'support') {
        return base.filter((r) => (r.raw?.masteryCounts?.NYS || 0) > 0 || (r.raw?.masteryCounts?.EMG || 0) > 0);
      }
      if (filter === 'boys') return base.filter((r) => r.gender === 'M');
      if (filter === 'girls') return base.filter((r) => r.gender === 'F');
      return base;
    }

    if (filter === 'pass') return base.filter((r) => r.isPass);
    if (filter === 'top5') return base.slice(0, 5);
    if (filter === 'bottom5') return base.slice(-5);
    if (filter === 'atRisk') return base.filter((r) => r.isSat && !r.isPass);
    if (filter === 'boys') return base.filter((r) => r.gender === 'M');
    if (filter === 'girls') return base.filter((r) => r.gender === 'F');
    return base;
  }, [fullBroadsheet.rankedRows, filter, isKgMode]);

  const activeBroadsheetModel = useMemo(
    () => ({
      ...fullBroadsheet,
      rankedRows: filteredBroadsheetRows,
    }),
    [fullBroadsheet, filteredBroadsheetRows]
  );

  // Keep rankedResults array for AI Summary compatibility
  const rankedResults = useMemo(
    () => filteredBroadsheetRows.map((r) => r.raw).filter(Boolean),
    [filteredBroadsheetRows]
  );

  // Analytics calculations for KPIs & AI Summary
  const analytics = useMemo(() => {
    if (!computedResults || computedResults.length === 0) return null;

    const totalStudents = computedResults.length;
    const activeSubHeaders = SUBJECT_HEADERS;
    const subjectCount = activeSubHeaders.length || (isKgMode ? 4 : 9);

    let sumAverages = 0;
    let avgDenominator = 0;
    let passCount = 0;
    let boyTotal = 0;
    let boyCount = 0;
    let girlTotal = 0;
    let girlCount = 0;

    const subjectTotals = {};
    const subjectCounts = {};
    activeSubHeaders.forEach((sub) => {
      subjectTotals[sub.key] = 0;
      subjectCounts[sub.key] = 0;
    });

    computedResults.forEach((student) => {
      let studentAvg = null;
      if (isKgMode) {
        if (typeof student.readinessScore === 'number') {
          studentAvg = student.readinessScore;
          sumAverages += studentAvg;
          avgDenominator += 1;
        }
        if (
          (student.masteryCounts?.IND || 0) + (student.masteryCounts?.DEV || 0) > 0 &&
          (student.masteryCounts?.NYS || 0) === 0
        ) {
          passCount++;
        }
      } else {
        studentAvg = (student.overallTotal || 0) / subjectCount;
        sumAverages += studentAvg;
        avgDenominator += 1;
        if (studentAvg >= 50) passCount++;
      }

      if (studentAvg !== null) {
        if (isMaleGender(student.gender)) {
          boyTotal += studentAvg;
          boyCount++;
        }
        if (isFemaleGender(student.gender)) {
          girlTotal += studentAvg;
          girlCount++;
        }
      }

      activeSubHeaders.forEach((sub) => {
        const res = student.subjects?.[sub.key];
        if (res && typeof res.total === 'number' && (!isKgMode || res.rating)) {
          subjectTotals[sub.key] += res.total;
          subjectCounts[sub.key] += 1;
        }
      });
    });

    let bestSubject = { name: '-', avg: 0 };
    let worstSubject = { name: '-', avg: 100 };
    let foundAny = false;

    activeSubHeaders.forEach((sub) => {
      const cnt = subjectCounts[sub.key];
      const avg = cnt > 0 ? subjectTotals[sub.key] / cnt : 0;
      if (cnt > 0) foundAny = true;
      if (avg >= bestSubject.avg && cnt > 0) bestSubject = { name: sub.name || sub.key.substring(0, 8), avg };
      if (avg <= worstSubject.avg && cnt > 0) worstSubject = { name: sub.name || sub.key.substring(0, 8), avg };
    });

    if (!foundAny) {
      worstSubject = { name: '-', avg: 0 };
    }

    return {
      classAverage: avgDenominator > 0 ? (sumAverages / avgDenominator).toFixed(1) : '0.0',
      passRate: ((passCount / totalStudents) * 100).toFixed(1),
      boyAvg: boyCount > 0 ? (boyTotal / boyCount).toFixed(1) : '-',
      girlAvg: girlCount > 0 ? (girlTotal / girlCount).toFixed(1) : '-',
      bestSubject,
      worstSubject,
      totalStudents,
    };
  }, [computedResults, SUBJECT_HEADERS, isKgMode]);

  const handleSaveBroadsheetPdf = async ({ share = false } = {}) => {
    if (pdfLockRef.current || isSavingPdf) return;
    if (activeBroadsheetModel.rankedRows.length === 0) {
      toast.error('No learner records available to save.');
      return;
    }
    const now = Date.now();
    if (!share && now < pdfCooldownRef.current) {
      toast('Broadsheet PDF already downloaded. Wait a moment before saving again.');
      return;
    }

    pdfLockRef.current = true;
    setIsSavingPdf(true);
    try {
      const res = await generateClassBroadsheetPdf({
        model: activeBroadsheetModel,
        download: !share,
      });
      pdfCooldownRef.current = Date.now() + 2500;
      if (share) {
        const shareRes = await shareOrDownloadPdf({
          pdf: res.pdf,
          filename: res.filename,
          title: `${activeBroadsheetModel.header.classLevel} Broadsheet`,
          text: `${activeBroadsheetModel.header.schoolName} — ${activeBroadsheetModel.header.classLevel} ${activeBroadsheetModel.header.term} Broadsheet`,
        });
        if (shareRes.outcome === 'shared') toast.success(`Shared ${res.filename}`);
        else if (shareRes.outcome === 'downloaded') toast.success(`Saved ${res.filename} to your device!`);
      } else {
        toast.success(`Saved ${res.filename} to your device!`);
      }
    } catch (err) {
      console.error('Broadsheet PDF export failed:', err);
      toast.error(err?.message || 'Could not save Broadsheet PDF.');
    } finally {
      pdfLockRef.current = false;
      setIsSavingPdf(false);
    }
  };

  const handlePrintBroadsheet = async () => {
    if (isPrinting || activeBroadsheetModel.rankedRows.length === 0) return;
    setIsPrinting(true);
    try {
      await printClassBroadsheet({ model: activeBroadsheetModel });
    } catch (err) {
      console.error('Broadsheet print failed:', err);
      toast.error(err?.message || 'Could not open print dialog.');
    } finally {
      setIsPrinting(false);
    }
  };

  const handleOpenArchiveConfirm = () => {
    if (termlyArchiveModel.rankedRows.length === 0) {
      toast.error('No learner records available to archive yet.');
      return;
    }
    const now = Date.now();
    if (now < archiveCooldownRef.current) {
      toast('Termly Record PDF already downloaded. Wait a moment before saving again.');
      return;
    }
    setArchiveConfirmOpen(true);
  };

  const handleConfirmSaveArchivePdf = async ({ share = false } = {}) => {
    if (archiveLockRef.current || isSavingArchive) return;
    archiveLockRef.current = true;
    setIsSavingArchive(true);
    try {
      const res = await generateTermlyArchivePdf({
        model: termlyArchiveModel,
        download: !share,
      });
      archiveCooldownRef.current = Date.now() + 2500;
      setArchiveConfirmOpen(false);
      if (share) {
        const shareRes = await shareOrDownloadPdf({
          pdf: res.pdf,
          filename: res.filename,
          title: `${termlyArchiveModel.header.classLevel} Termly Record (${termlyArchiveModel.header.term})`,
          text: `${termlyArchiveModel.header.schoolName} — ${termlyArchiveModel.header.classLevel} ${termlyArchiveModel.header.term} (${termlyArchiveModel.header.academicYear})`,
        });
        if (shareRes.outcome === 'shared') toast.success(`Shared ${res.filename}`);
        else if (shareRes.outcome === 'downloaded') toast.success(`Saved ${res.filename} (${res.pageCount} A4 Landscape sheets)!`);
      } else {
        toast.success(`Saved ${res.filename} (${res.pageCount} A4 Landscape sheets)!`);
      }
    } catch (err) {
      console.error('Termly Archive PDF export failed:', err);
      toast.error(err?.message || 'Could not save Termly Record PDF.');
    } finally {
      archiveLockRef.current = false;
      setIsSavingArchive(false);
    }
  };

  const handlePrintTermlyArchive = async () => {
    if (isPrintingArchive || termlyArchiveModel.rankedRows.length === 0) return;
    setIsPrintingArchive(true);
    try {
      await printTermlyArchive({ model: termlyArchiveModel });
    } catch (err) {
      console.error('Termly Archive print failed:', err);
      toast.error(err?.message || 'Could not open print dialog.');
    } finally {
      setIsPrintingArchive(false);
    }
  };

  const handleGenerateSummary = async () => {
    setIsGeneratingSummary(true);
    try {
      const apiKey = import.meta.env.VITE_GEMINI_API_KEY || '';
      const summary = await generateClassSummary(analytics, rankedResults, apiKey, metadata);
      setAiSummary(summary);
    } catch (error) {
      console.error('Error generating summary:', error);
      toast.error(error?.message || 'Could not generate AI Summary.');
    } finally {
      setIsGeneratingSummary(false);
    }
  };

  const handlePrintSummary = () => {
    const printContent = document.getElementById('ai-summary-content');
    if (!printContent) return;

    const WindowPrt = window.open('', '', 'left=0,top=0,width=800,height=900,toolbar=0,scrollbars=0,status=0');
    WindowPrt.document.write(`
      <html>
        <head>
          <title>Class Performance Review</title>
          <style>
            body { font-family: system-ui, sans-serif; line-height: 1.6; color: #18181b; padding: 2rem; max-width: 800px; margin: 0 auto; }
            h1 { font-size: 24px; margin-bottom: 24px; border-bottom: 2px solid #e4e4e7; padding-bottom: 8px; }
            h3 { font-size: 18px; color: #111; margin-top: 24px; margin-bottom: 12px; }
            p { margin-bottom: 16px; font-size: 14px; }
            ul { margin-bottom: 16px; padding-left: 24px; }
            li { margin-bottom: 4px; font-size: 14px; }
            strong { font-weight: 600; color: #000; }
            @media print { body { padding: 0; } }
          </style>
        </head>
        <body>
          <h1>Class Performance Review</h1>
          ${printContent.innerHTML}
        </body>
      </html>
    `);
    WindowPrt.document.close();
    WindowPrt.focus();
    setTimeout(() => {
      WindowPrt.print();
      WindowPrt.close();
    }, 250);
  };

  const handleExportCSV = () => {
    if (activeBroadsheetModel.rankedRows.length === 0) return;

    const bs = activeBroadsheetModel;
    const summaryTitle = bs.isKgMode ? 'Mastery (%)' : bs.isJhsMode ? 'BECE Agg' : 'Mean Grade';
    const headers = [
      'S/N',
      bs.isKgMode ? 'Learner Name' : 'Candidate / Student Name',
      'Sex',
      ...bs.subjects.map((s) => `${s.short} (${s.subLabel})`),
      ...(!bs.isKgMode ? [`Total (${bs.overview.maxPossibleTotal || bs.subjects.length * 100})`] : []),
      summaryTitle,
      'Standing',
      bs.isKgMode ? 'No.' : 'Pos',
    ];
    const csvRows = [headers.join(',')];

    bs.rankedRows.forEach((r, idx) => {
      const row = [
        idx + 1,
        `"${r.name}"`,
        r.gender,
        ...bs.subjects.map((s) => r.cells[s.key]?.display || '-'),
        ...(!bs.isKgMode ? [r.isSat ? r.overallTotal : '-'] : []),
        r.summaryVal,
        `"${r.standing}"`,
        bs.isKgMode ? r.sn : r.position,
      ];
      csvRows.push(row.join(','));
    });

    const blob = new Blob([csvRows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute(
      'download',
      `${(bs.header.classLevel || 'class').replace(/[^a-z0-9]+/gi, '_').toLowerCase()}_grades_broadsheet.csv`
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  };

  const bs = activeBroadsheetModel;
  const summaryColHeading = bs.isKgMode ? 'Mastery' : bs.isJhsMode ? 'BECE' : 'Mean';
  const summaryColSub = bs.isKgMode ? '(%)' : bs.isJhsMode ? 'Agg' : 'Grd';
  const footerSummaryVal = bs.isKgMode
    ? `${bs.overview.passRate}%`
    : bs.isJhsMode
    ? bs.overview.meanAggregate ?? '—'
    : bs.overview.overallMeanGrade ?? '—';
  const footerSummaryLabel = bs.isKgMode ? 'On-Track' : bs.isJhsMode ? 'Mean Agg' : 'Mean Grd';

  return (
    <div className="space-y-6">
      {/* 1. KPIs Row (2-per-row on mobile, 4-per-row on desktop) */}
      {analytics && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 sm:gap-4 no-print">
          <div className="glass-card p-3 sm:p-4 flex flex-col justify-center min-w-0">
            <div className="flex items-center gap-1.5 sm:gap-2 text-zinc-500 dark:text-zinc-400 mb-1.5 sm:mb-2">
              <TrendingUp className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-emerald-500 shrink-0" />
              <span className="text-[10px] font-bold uppercase tracking-wider truncate">
                {isKgMode ? 'Mastery Index' : 'Class Average'}
              </span>
            </div>
            <div className="text-xl sm:text-2xl font-black text-zinc-800 dark:text-zinc-100">{analytics.classAverage}%</div>
          </div>
          <div className="glass-card p-3 sm:p-4 flex flex-col justify-center min-w-0">
            <div className="flex items-center gap-1.5 sm:gap-2 text-zinc-500 dark:text-zinc-400 mb-1.5 sm:mb-2">
              <CheckCircle className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-blue-500 shrink-0" />
              <span className="text-[10px] font-bold uppercase tracking-wider truncate">
                {isKgMode ? 'On-Track Mastery' : bs.isJhsMode ? 'Pass Rate (Agg 6–30)' : 'Pass Rate'}
              </span>
            </div>
            <div className="text-xl sm:text-2xl font-black text-zinc-800 dark:text-zinc-100">
              {bs.isJhsMode ? `${bs.overview.passRate}%` : `${analytics.passRate}%`}
            </div>
          </div>
          <div className="glass-card p-3 sm:p-4 flex flex-col justify-center border-l-4 border-emerald-500 min-w-0">
            <div className="flex items-center gap-1.5 sm:gap-2 text-zinc-500 dark:text-zinc-400 mb-1.5 sm:mb-2">
              <Award className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-emerald-500 shrink-0" />
              <span className="text-[10px] font-bold uppercase tracking-wider truncate">
                {isKgMode ? 'Strongest Area' : 'Top Subject'}
              </span>
            </div>
            <div className="text-base sm:text-xl font-bold text-zinc-800 dark:text-zinc-100 truncate" title={analytics.bestSubject.name}>
              {analytics.bestSubject.name}
            </div>
            <div className="text-[11px] sm:text-xs text-zinc-400 font-semibold">
              {analytics.bestSubject.avg.toFixed(1)}% {isKgMode ? 'mastery' : 'avg'}
            </div>
          </div>
          <div className="glass-card p-3 sm:p-4 flex flex-col justify-center border-l-4 border-rose-500 min-w-0">
            <div className="flex items-center gap-1.5 sm:gap-2 text-zinc-500 dark:text-zinc-400 mb-1.5 sm:mb-2">
              <AlertTriangle className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-rose-500 shrink-0" />
              <span className="text-[10px] font-bold uppercase tracking-wider truncate">
                {isKgMode ? 'Focus Area' : 'Lowest Subject'}
              </span>
            </div>
            <div className="text-base sm:text-xl font-bold text-zinc-800 dark:text-zinc-100 truncate" title={analytics.worstSubject.name}>
              {analytics.worstSubject.name}
            </div>
            <div className="text-[11px] sm:text-xs text-zinc-400 font-semibold">
              {analytics.worstSubject.avg.toFixed(1)}% {isKgMode ? 'mastery' : 'avg'}
            </div>
          </div>
        </div>
      )}

      {/* 1.5 Demographic KPIs */}
      {analytics && (analytics.boyAvg !== '-' || analytics.girlAvg !== '-') && (
        <div className="grid grid-cols-2 gap-4 no-print">
          <div className="glass-card p-3 flex items-center justify-between border-l-4 border-blue-500">
            <span className="text-xs font-bold uppercase tracking-wider text-zinc-500">
              {isKgMode ? 'Boys Mastery' : 'Boys Average'}
            </span>
            <span className="text-lg font-black text-blue-600 dark:text-blue-400">{analytics.boyAvg}%</span>
          </div>
          <div className="glass-card p-3 flex items-center justify-between border-l-4 border-pink-500">
            <span className="text-xs font-bold uppercase tracking-wider text-zinc-500">
              {isKgMode ? 'Girls Mastery' : 'Girls Average'}
            </span>
            <span className="text-lg font-black text-pink-600 dark:text-pink-400">{analytics.girlAvg}%</span>
          </div>
        </div>
      )}

      {/* 1.6 AI Narrative Summary */}
      {aiSummary && (
        <div className="glass-card border border-indigo-200 dark:border-indigo-900 overflow-hidden relative no-print animate-in fade-in slide-in-from-bottom-4 duration-500 shadow-lg shadow-indigo-500/10">
          <div className="bg-indigo-50 dark:bg-indigo-900/30 px-6 py-4 border-b border-indigo-100 dark:border-indigo-900/50 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
              <h3 className="text-sm font-bold uppercase tracking-wider text-indigo-900 dark:text-indigo-100">
                Diagnostic Performance Review
              </h3>
            </div>
            <div className="flex items-center gap-3">
              <button
                onClick={handlePrintSummary}
                className="flex items-center gap-1.5 text-xs font-semibold text-indigo-600 hover:text-indigo-800 dark:text-indigo-400 dark:hover:text-indigo-300 transition-colors bg-indigo-100 dark:bg-indigo-900/50 px-3 py-1.5 rounded-md"
              >
                <FileText className="w-3.5 h-3.5" />
                Print Report
              </button>
              <button
                onClick={() => setAiSummary('')}
                className="text-indigo-400 hover:text-indigo-600 dark:hover:text-indigo-200 transition-colors"
              >
                ✕
              </button>
            </div>
          </div>
          <div className="p-6 md:p-8 max-w-4xl mx-auto">
            <div id="ai-summary-content" className="text-sm text-zinc-700 dark:text-zinc-300 space-y-4 leading-relaxed">
              <ReactMarkdown
                components={{
                  h3: ({ node, ...props }) => (
                    <h3
                      className="text-lg font-bold text-zinc-900 dark:text-zinc-100 mt-6 mb-3 flex items-center gap-2 border-b border-zinc-200 dark:border-zinc-800 pb-2"
                      {...props}
                    />
                  ),
                  p: ({ node, ...props }) => <p className="mb-4" {...props} />,
                  ul: ({ node, ...props }) => (
                    <ul className="list-disc pl-5 mb-4 space-y-1 marker:text-indigo-400" {...props} />
                  ),
                  li: ({ node, ...props }) => <li {...props} />,
                  strong: ({ node, ...props }) => (
                    <strong className="font-semibold text-zinc-900 dark:text-zinc-100" {...props} />
                  ),
                }}
              >
                {aiSummary}
              </ReactMarkdown>
            </div>
          </div>
        </div>
      )}

      {/* 2. Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 no-print">
        <div className="glass-card p-4 flex flex-col h-[300px]">
          <div className="flex items-center gap-2 mb-4 text-zinc-500 dark:text-zinc-400 border-b border-zinc-200 dark:border-zinc-800 pb-2">
            <BarChart2 className="w-4 h-4 text-blue-500" />
            <h3 className="text-xs font-bold uppercase tracking-wider">
              {isKgMode ? 'Proficiency Rating Distribution' : 'Grade Distribution'}
            </h3>
          </div>
          <div className="flex-1 w-full">
            <GradeDistributionChart
              computedResults={computedResults}
              teacherSubjects={teacherSubjects}
              metadata={metadata}
            />
          </div>
        </div>

        <div className="glass-card p-4 flex flex-col h-[300px]">
          <div className="flex items-center gap-2 mb-4 text-zinc-500 dark:text-zinc-400 border-b border-zinc-200 dark:border-zinc-800 pb-2">
            <Award className="w-4 h-4 text-emerald-500" />
            <h3 className="text-xs font-bold uppercase tracking-wider">
              {isKgMode ? 'Learning Area Mastery Overview' : 'Subject Performance Overview'}
            </h3>
          </div>
          <div className="flex-1 w-full">
            <SubjectPerformanceChart computedResults={computedResults} teacherSubjects={teacherSubjects} />
          </div>
        </div>
      </div>

      {/* 2.5 Physical Termly Record Pack Banner (2–4 A4 Landscape Sheets) */}
      <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-gradient-to-br from-emerald-50/90 via-white to-teal-50/70 dark:from-emerald-950/30 dark:via-[#0c0c0f] dark:to-teal-950/20 p-4 shadow-sm no-print">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-emerald-700 text-white flex items-center justify-center shrink-0 shadow-sm">
              <Archive className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-extrabold text-zinc-900 dark:text-white">
                  Physical Termly Record Pack
                </h3>
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-black bg-emerald-900 text-white tracking-wide">
                  {termlyArchiveModel.header.academicYear} • {termlyArchiveModel.header.term}
                </span>
                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                  {termlyArchiveModel.estimatedPages} A4 Landscape {termlyArchiveModel.estimatedPages === 1 ? 'Sheet' : 'Sheets'}
                </span>
              </div>
              <p className="text-xs text-zinc-600 dark:text-zinc-300 mt-0.5 leading-snug">
                Complete physical school copy for every term: <strong>{isKgMode ? 'Learning Areas, Milestones & Notes' : 'SBA + Exam + Total + Grade'}</strong>, <strong>Attendance, Conduct &amp; Remarks</strong>, <strong>{isKgMode ? 'Proficiency Matrix' : 'Grade 1–9 Stats Matrix'}</strong> &amp; official <strong>Sign-Off</strong>.
              </p>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-1 flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 font-bold text-emerald-700 dark:text-emerald-400">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  Auto-updates live
                </span>
                <span>• Full class ({termlyArchiveModel.overview.registered} learners) • Tip: Use <strong>Grades Broadsheet</strong> below for a quick 1–2 sheet summary.</span>
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleOpenArchiveConfirm}
              disabled={isSavingArchive || termlyArchiveModel.rankedRows.length === 0}
              className="bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white rounded-xl px-4 py-2.5 text-xs font-extrabold flex items-center justify-center gap-2 transition-colors shadow-sm"
            >
              {isSavingArchive ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
              {isSavingArchive ? 'Generating PDF...' : 'Save Termly Record PDF'}
            </button>
            <button
              type="button"
              onClick={handlePrintTermlyArchive}
              disabled={isPrintingArchive || termlyArchiveModel.rankedRows.length === 0}
              className="border border-emerald-700/30 dark:border-emerald-700 bg-white dark:bg-zinc-900 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 disabled:opacity-50 text-emerald-900 dark:text-emerald-200 rounded-xl px-3.5 py-2.5 text-xs font-bold flex items-center justify-center gap-2 transition-colors"
            >
              {isPrintingArchive ? <Loader2 className="w-4 h-4 animate-spin" /> : <Printer className="w-4 h-4" />}
              Print Termly Record
            </button>
          </div>
        </div>
      </div>

      {/* 3. Controls & Save / Print Toolbar */}
      <div className="glass-card p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 no-print">
        <div className="flex flex-wrap gap-1 bg-zinc-100 dark:bg-zinc-900 p-1 rounded-lg border border-zinc-200 dark:border-zinc-800">
          <button
            type="button"
            onClick={() => setFilter('all')}
            className={`px-3 py-1 text-xs font-bold rounded-md transition-colors ${
              filter === 'all'
                ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white shadow-sm'
                : 'text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300'
            }`}
          >
            All ({fullBroadsheet.rankedRows.length})
          </button>
          {isKgMode ? (
            <>
              <button
                type="button"
                onClick={() => setFilter('ind')}
                className={`px-3 py-1 text-xs font-bold rounded-md transition-colors ${
                  filter === 'ind' ? 'bg-emerald-600 text-white shadow-sm' : 'text-zinc-500 hover:text-zinc-700'
                }`}
              >
                Consistent (IND)
              </button>
              <button
                type="button"
                onClick={() => setFilter('dev')}
                className={`px-3 py-1 text-xs font-bold rounded-md transition-colors ${
                  filter === 'dev' ? 'bg-blue-600 text-white shadow-sm' : 'text-zinc-500 hover:text-zinc-700'
                }`}
              >
                Developing (DEV)
              </button>
              <button
                type="button"
                onClick={() => setFilter('support')}
                className={`px-3 py-1 text-xs font-bold rounded-md transition-colors ${
                  filter === 'support' ? 'bg-rose-600 text-white shadow-sm' : 'text-zinc-500 hover:text-zinc-700'
                }`}
              >
                Needs Support
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setFilter('pass')}
                className={`px-3 py-1 text-xs font-bold rounded-md transition-colors ${
                  filter === 'pass' ? 'bg-emerald-600 text-white shadow-sm' : 'text-zinc-500 hover:text-zinc-700'
                }`}
              >
                Pass ({fullBroadsheet.overview.passCount})
              </button>
              <button
                type="button"
                onClick={() => setFilter('top5')}
                className={`px-3 py-1 text-xs font-bold rounded-md transition-colors ${
                  filter === 'top5' ? 'bg-indigo-600 text-white shadow-sm' : 'text-zinc-500 hover:text-zinc-700'
                }`}
              >
                Top 5
              </button>
              <button
                type="button"
                onClick={() => setFilter('bottom5')}
                className={`px-3 py-1 text-xs font-bold rounded-md transition-colors ${
                  filter === 'bottom5' ? 'bg-rose-600 text-white shadow-sm' : 'text-zinc-500 hover:text-zinc-700'
                }`}
              >
                Bottom 5
              </button>
              <button
                type="button"
                onClick={() => setFilter('atRisk')}
                className={`px-3 py-1 text-xs font-bold rounded-md transition-colors ${
                  filter === 'atRisk' ? 'bg-amber-600 text-white shadow-sm' : 'text-zinc-500 hover:text-zinc-700'
                }`}
              >
                Needs Intervention
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => setFilter('boys')}
            className={`px-3 py-1 text-xs font-bold rounded-md transition-colors ${
              filter === 'boys' ? 'bg-blue-600 text-white shadow-sm' : 'text-zinc-500 hover:text-zinc-700'
            }`}
          >
            Boys
          </button>
          <button
            type="button"
            onClick={() => setFilter('girls')}
            className={`px-3 py-1 text-xs font-bold rounded-md transition-colors ${
              filter === 'girls' ? 'bg-pink-600 text-white shadow-sm' : 'text-zinc-500 hover:text-zinc-700'
            }`}
          >
            Girls
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleGenerateSummary}
            disabled={isGeneratingSummary || rankedResults.length === 0}
            className="bg-violet-600 hover:bg-violet-700 disabled:opacity-50 text-white rounded-lg px-3 py-2 text-xs font-bold flex items-center gap-1.5 transition-colors shadow-sm"
          >
            {isGeneratingSummary ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            {isGeneratingSummary ? 'Generating...' : 'AI Summary'}
          </button>
          <button
            type="button"
            onClick={handleExportCSV}
            disabled={bs.rankedRows.length === 0}
            className="bg-zinc-700 hover:bg-zinc-800 disabled:opacity-50 text-white rounded-lg px-3 py-2 text-xs font-bold flex items-center gap-1.5 transition-colors shadow-sm"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => handleSaveBroadsheetPdf({ share: false })}
            disabled={isSavingPdf || bs.rankedRows.length === 0}
            className="bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-lg px-3.5 py-2 text-xs font-bold flex items-center gap-1.5 transition-colors shadow-sm"
          >
            {isSavingPdf ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
            {isSavingPdf ? 'Saving PDF...' : 'Save Broadsheet PDF'}
          </button>
          {supportsNativeShare && (
            <button
              type="button"
              onClick={() => handleSaveBroadsheetPdf({ share: true })}
              disabled={isSavingPdf || bs.rankedRows.length === 0}
              className="bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white rounded-lg px-3 py-2 text-xs font-bold flex items-center gap-1.5 transition-colors shadow-sm"
              title="Share Broadsheet PDF on WhatsApp or Drive"
            >
              <Share2 className="w-3.5 h-3.5" />
              Share
            </button>
          )}
          <button
            type="button"
            onClick={handlePrintBroadsheet}
            disabled={isPrinting || bs.rankedRows.length === 0}
            className="bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white rounded-lg px-3.5 py-2 text-xs font-bold flex items-center gap-1.5 transition-colors shadow-sm"
          >
            {isPrinting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Printer className="w-3.5 h-3.5" />}
            Print Broadsheet
          </button>
          {typeof onPrintAnalytics === 'function' && (
            <button
              type="button"
              onClick={() => onPrintAnalytics(aiSummary)}
              className="border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-200 rounded-lg px-3 py-2 text-xs font-bold flex items-center gap-1.5 transition-colors"
            >
              <FileText className="w-3.5 h-3.5" />
              Full Analytics
            </button>
          )}
        </div>
      </div>

      {/* 4. Official GES Landscape-Style Grades & Master Broadsheet Sheet (matches PDF 1-to-1) */}
      <div className="bg-white text-black rounded-xl border border-zinc-300 shadow-md p-4 sm:p-6 space-y-4">
        {/* Official GES School Header */}
        <div className="flex items-center justify-between gap-3 pb-2">
          <img
            src={GHANA_COA_DATA_URI}
            alt="Ghana Coat of Arms"
            className="w-12 h-12 sm:w-16 sm:h-16 object-contain shrink-0"
          />
          <div className="flex-1 text-center min-w-0">
            <div className="text-[11px] sm:text-sm font-bold uppercase tracking-wide text-black">
              {bs.header.district
                ? `GHANA EDUCATION SERVICE • ${bs.header.district}`
                : 'GHANA EDUCATION SERVICE'}
            </div>
            <div className="text-base sm:text-xl font-black uppercase tracking-wide text-black mt-0.5 truncate">
              {bs.header.schoolName}
            </div>
            <div className="text-xs sm:text-sm font-extrabold uppercase text-black mt-0.5">
              {bs.header.sheetTitle}
            </div>
            <div className="text-[11px] sm:text-xs text-zinc-700 mt-1">
              {bs.header.summaryLine}
            </div>
          </div>
          {bs.header.crestSrc ? (
            <SchoolCrestImage
              src={bs.header.crestSrc}
              alt="School Crest"
              className="w-12 h-12 sm:w-16 sm:h-16 object-contain shrink-0"
            />
          ) : (
            <div className="w-12 sm:w-16 shrink-0" />
          )}
        </div>

        {/* Grades-Only Master Broadsheet Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-[13px] border-collapse border-[1.5px] border-black">
            <thead className="bg-zinc-100 text-black font-bold">
              <tr>
                <th className="border border-black px-2 py-2.5 text-center w-12">S/N</th>
                <th className="border border-black px-3 py-2.5 text-left min-w-[200px]">
                  {bs.isKgMode ? 'Learner Name' : 'Candidate / Student Name'}
                </th>
                <th className="border border-black px-2 py-2.5 text-center w-12">Sex</th>
                {bs.subjects.map((sub) => (
                  <th key={sub.key} className="border border-black px-2 py-2 text-center whitespace-nowrap">
                    <div className="font-extrabold">{sub.short}</div>
                    <div className="text-[11px] font-normal text-zinc-600">{sub.subLabel}</div>
                  </th>
                ))}
                {!bs.isKgMode && (
                  <th className="border border-black px-2.5 py-2 text-center whitespace-nowrap">
                    <div className="font-extrabold">Total</div>
                    <div className="text-[11px] font-normal text-zinc-600">
                      ({bs.overview.maxPossibleTotal || bs.subjects.length * 100})
                    </div>
                  </th>
                )}
                <th className="border border-black px-2.5 py-2 text-center whitespace-nowrap">
                  <div className="font-extrabold">{summaryColHeading}</div>
                  <div className="text-[11px] font-normal text-zinc-600">{summaryColSub}</div>
                </th>
                <th className="border border-black px-3 py-2.5 text-left min-w-[140px]">Standing</th>
                <th className="border border-black px-2.5 py-2.5 text-center w-14">
                  {bs.isKgMode ? 'No.' : 'Pos'}
                </th>
              </tr>
            </thead>
            <tbody>
              {bs.rankedRows.map((row, idx) => (
                <tr key={row.sn} className={row.isPass ? 'bg-[#f6fdf8]' : 'bg-white'}>
                  <td className="border border-black px-2 py-1.5 text-center">{idx + 1}</td>
                  <td className="border border-black px-3 py-1.5 text-left font-bold whitespace-nowrap">
                    {row.name}
                  </td>
                  <td className="border border-black px-2 py-1.5 text-center">{row.gender}</td>
                  {bs.subjects.map((sub) => {
                    const c = row.cells[sub.key];
                    const isBold = Boolean(c?.isBestSix || (!bs.isJhsMode && c?.isRecorded));
                    return (
                      <td
                        key={sub.key}
                        className={`border border-black px-2 py-1.5 text-center tabular-nums ${
                          isBold ? 'font-bold text-black' : 'text-zinc-700'
                        }`}
                      >
                        {c?.display || '—'}
                      </td>
                    );
                  })}
                  {!bs.isKgMode && (
                    <td className="border border-black px-2.5 py-1.5 text-center font-bold tabular-nums">
                      {row.isSat ? row.overallTotal : '—'}
                    </td>
                  )}
                  <td className="border border-black px-2.5 py-1.5 text-center font-black tabular-nums">
                    {row.summaryVal}
                  </td>
                  <td
                    className={`border border-black px-3 py-1.5 text-left whitespace-nowrap ${
                      row.isPass ? 'font-bold text-black' : 'text-zinc-900'
                    }`}
                  >
                    {row.standing}
                  </td>
                  <td className="border border-black px-2.5 py-1.5 text-center font-bold">
                    {bs.isKgMode ? row.sn : row.position}
                  </td>
                </tr>
              ))}
              {bs.rankedRows.length === 0 && (
                <tr>
                  <td
                    colSpan={bs.subjects.length + (bs.isKgMode ? 6 : 7)}
                    className="border border-black px-4 py-10 text-center text-zinc-500"
                  >
                    No results available. Set up students and enter grades first.
                  </td>
                </tr>
              )}
            </tbody>
            {bs.rankedRows.length > 0 && (
              <tfoot className="bg-zinc-100 font-bold border-t-[1.5px] border-black">
                <tr>
                  <td colSpan={3} className="border border-black px-3 py-2 text-right uppercase">
                    {bs.isKgMode ? 'CLASS TYPICAL RATING:' : 'CLASS MEAN GRADE:'}
                  </td>
                  {bs.subjectMeans.map((sm) => (
                    <td key={sm.key} className="border border-black px-2 py-2 text-center tabular-nums">
                      {sm.display}
                    </td>
                  ))}
                  {!bs.isKgMode && (
                    <td className="border border-black px-2.5 py-2 text-center font-bold tabular-nums">
                      {bs.overview.meanTotal !== null ? bs.overview.meanTotal : '—'}
                    </td>
                  )}
                  <td className="border border-black px-2.5 py-2 text-center font-black tabular-nums">
                    {footerSummaryVal}
                  </td>
                  <td className="border border-black px-3 py-2 text-left">{footerSummaryLabel}</td>
                  <td className="border border-black px-2.5 py-2 text-center">—</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>

        {/* Official Form Master & Headmaster Signature Footer */}
        {bs.rankedRows.length > 0 && (
          <div className="grid grid-cols-2 gap-8 sm:gap-16 pt-8 pb-2 text-center uppercase font-bold text-xs">
            <div className="flex flex-col items-center">
              <div className="w-48 sm:w-64 border-t-[1.5px] border-black pt-1.5">
                FORM MASTER / CLASS TEACHER
              </div>
              {bs.header.classTeacherName && (
                <div className="text-[11px] sm:text-xs font-bold mt-0.5">{bs.header.classTeacherName}</div>
              )}
            </div>
            <div className="flex flex-col items-center">
              <div className="w-48 sm:w-64 border-t-[1.5px] border-black pt-1.5">
                HEADMASTER&apos;S SIGNATURE &amp; STAMP
              </div>
              {bs.header.headTeacherName && (
                <div className="text-[11px] sm:text-xs font-bold mt-0.5">{bs.header.headTeacherName}</div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Confirmation Modal for Saving Comprehensive Termly Record PDF */}
      {archiveConfirmOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4 no-print"
          role="dialog"
          aria-modal="true"
          aria-labelledby="archive-confirm-title"
        >
          <div className="bg-white dark:bg-[#121214] border border-zinc-200 dark:border-zinc-800 rounded-2xl shadow-2xl max-w-md w-full modal-max-h overflow-y-auto p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
                  <Archive className="w-5 h-5" />
                </div>
                <div>
                  <h4 id="archive-confirm-title" className="text-sm font-extrabold text-zinc-900 dark:text-white">
                    Download Termly Record PDF
                  </h4>
                  <p className="text-[11px] font-bold text-zinc-700 dark:text-zinc-300">
                    {termlyArchiveModel.header.classLevel} • {termlyArchiveModel.header.term} • <strong className="text-emerald-800 dark:text-emerald-300">{termlyArchiveModel.header.academicYear}</strong>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setArchiveConfirmOpen(false)}
                disabled={isSavingArchive}
                className="p-1 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-2.5">
                <div className="text-[10px] font-bold uppercase text-zinc-500">Learners</div>
                <div className="text-base font-black text-zinc-900 dark:text-white mt-0.5">
                  {termlyArchiveModel.overview.registered}
                </div>
              </div>
              <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 p-2.5">
                <div className="text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-300">Est. Sheets</div>
                <div className="text-base font-black text-emerald-900 dark:text-emerald-200 mt-0.5">
                  {termlyArchiveModel.estimatedPages} A4
                </div>
              </div>
              <div className="rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-2.5">
                <div className="text-[10px] font-bold uppercase text-zinc-500">Layout</div>
                <div className="text-xs font-extrabold text-zinc-900 dark:text-white mt-1">
                  Landscape
                </div>
              </div>
            </div>

            <ul className="space-y-1.5 text-xs text-zinc-600 dark:text-zinc-300 bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200 dark:border-zinc-800 rounded-xl p-3">
              <li className="flex items-start gap-2">
                <CheckCircle className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                <span><strong>Scores &amp; Grades:</strong> SBA (50%), Exam (50%), Total (100%) &amp; Grade 1–9</span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                <span><strong>Holistic Register:</strong> Attendance, Conduct, Interest, Remarks &amp; Standing</span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                <span><strong>Summary &amp; Filing:</strong> Subject/Grade Stats, Top 5, Signatures &amp; Stamp Box</span>
              </li>
            </ul>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setArchiveConfirmOpen(false)}
                disabled={isSavingArchive}
                className="px-3.5 py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 text-xs font-bold text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                Cancel
              </button>
              {supportsNativeShare && (
                <button
                  type="button"
                  onClick={() => handleConfirmSaveArchivePdf({ share: true })}
                  disabled={isSavingArchive}
                  className="px-3.5 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 disabled:opacity-60 text-white text-xs font-extrabold flex items-center gap-1.5 shadow-sm"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  Share PDF
                </button>
              )}
              <button
                type="button"
                onClick={() => handleConfirmSaveArchivePdf({ share: false })}
                disabled={isSavingArchive}
                className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-extrabold flex items-center gap-1.5 shadow-sm"
              >
                {isSavingArchive ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                {isSavingArchive ? 'Saving PDF...' : 'Confirm & Download'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
