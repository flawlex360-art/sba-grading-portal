import React, { useEffect, useMemo, useState } from 'react';
import { doc, getDoc, getDocFromServer } from 'firebase/firestore';
import {
  AlertCircle,
  Award,
  BookOpen,
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  GraduationCap,
  HelpCircle,
  LayoutGrid,
  Loader2,
  Printer,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Star,
  Table2,
  TrendingUp,
  UserCheck,
} from 'lucide-react';
import { db } from '../utils/firebase';
import {
  BECE_AGGREGATE_BANDS,
  GES_GRADING_SCALE,
  LEGACY_PARENT_REPORTS_COLLECTION,
  PARENT_REPORTS_COLLECTION,
  PARENT_REPORT_TTL_DAYS,
  deriveParentReportInsights,
  getParentReportDocId,
  isParentReportExpired,
} from '../utils/parentReportHelpers';
import { generateParentSnapshotPdf } from '../utils/parentReportPdfAdapter';
import { canSharePdfFiles, shareOrDownloadPdf } from '../utils/mobilePdfShare';
import { GHANA_COA_DATA_URI } from '../utils/logoAsset';
import SchoolCrestImage from './SchoolCrestImage';
import {
  KG_PROFICIENCY_SCALE,
  getKgProficiencyMeta,
} from '../constants/curriculum';

const TERM_ROMAN_MAP = {
  'Term 1': 'Term 1 (ONE)',
  'Term 2': 'Term 2 (TWO)',
  'Term 3': 'Term 3 (THREE)',
};

function formatReadableDate(rawValue) {
  if (!rawValue) return '';
  const str = String(rawValue).trim();
  if (!str) return '';
  const isIsoDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(str);
  const parsed = new Date(str);
  if (Number.isNaN(parsed.getTime())) return str;
  return parsed.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    ...(isIsoDateOnly ? { timeZone: 'UTC' } : {}),
  });
}

function formatScoreValue(val) {
  if (val === null || val === undefined || val === '') return '—';
  const num = Number(val);
  if (Number.isNaN(num)) return String(val);
  return Number.isInteger(num) ? String(num) : num.toFixed(1);
}

function getTierStyles(tier) {
  switch (tier) {
    case 'emerald':
      return {
        badge: 'bg-emerald-100 text-emerald-900 border-emerald-300',
        soft: 'bg-emerald-50 border-emerald-200 text-emerald-900',
        bar: 'bg-emerald-500',
        accentText: 'text-emerald-800',
      };
    case 'sky':
      return {
        badge: 'bg-sky-100 text-sky-900 border-sky-300',
        soft: 'bg-sky-50 border-sky-200 text-sky-900',
        bar: 'bg-sky-500',
        accentText: 'text-sky-800',
      };
    case 'amber':
      return {
        badge: 'bg-amber-100 text-amber-900 border-amber-300',
        soft: 'bg-amber-50 border-amber-200 text-amber-900',
        bar: 'bg-amber-500',
        accentText: 'text-amber-800',
      };
    case 'rose':
      return {
        badge: 'bg-rose-100 text-rose-900 border-rose-300',
        soft: 'bg-rose-50 border-rose-200 text-rose-900',
        bar: 'bg-rose-500',
        accentText: 'text-rose-800',
      };
    default:
      return {
        badge: 'bg-slate-100 text-slate-700 border-slate-300',
        soft: 'bg-slate-50 border-slate-200 text-slate-800',
        bar: 'bg-slate-400',
        accentText: 'text-slate-700',
      };
  }
}

function getGradeTier(grade, totalNum = null) {
  const g = String(grade || '').trim().toUpperCase();
  if (g === 'IND') return 'emerald';
  if (g === 'DEV') return 'sky';
  if (g === 'EMG') return 'amber';
  if (g === 'NYS' || g === 'ABS') return 'rose';
  const num = Number(g);
  if (!Number.isNaN(num) && num >= 1 && num <= 9) {
    if (num <= 2) return 'emerald';
    if (num <= 4) return 'sky';
    if (num <= 6) return 'amber';
    return 'rose';
  }
  if (totalNum !== null && totalNum !== undefined && !Number.isNaN(Number(totalNum))) {
    const score = Number(totalNum);
    if (score >= 80) return 'emerald';
    if (score >= 60) return 'sky';
    if (score >= 50) return 'amber';
    return 'rose';
  }
  if (['A1', 'A', 'HP', 'P'].includes(g)) return 'emerald';
  if (['B2', 'B3', 'B', 'AP'].includes(g)) return 'sky';
  if (['C4', 'C5', 'C6', 'C', 'D'].includes(g)) return 'amber';
  if (g && g !== '-') return 'rose';
  return 'slate';
}

export default function PublicParentReportView({ token }) {
  const [status, setStatus] = useState('loading'); // 'loading' | 'ready' | 'expired' | 'error'
  const [report, setReport] = useState(null);
  const [expiredDateStr, setExpiredDateStr] = useState('');
  const [subjectViewMode, setSubjectViewMode] = useState('cards'); // 'cards' | 'table'
  const [isDownloadingPdf, setIsDownloadingPdf] = useState(false);
  const [pdfFeedback, setPdfFeedback] = useState('');

  useEffect(() => {
    let active = true;
    setStatus('loading');
    setReport(null);
    setExpiredDateStr('');
    setPdfFeedback('');

    async function loadSnapshot() {
      const docId = getParentReportDocId(token);
      if (!docId || !db) {
        if (active) setStatus('expired');
        return;
      }

      try {
        // Check dedicated `parentReports` collection first, then fall back to legacy `schools/pr_*` links
        const readSnapshotFrom = async (colName) => {
          const ref = doc(db, colName, docId);
          try {
            return await getDocFromServer(ref);
          } catch {
            return await getDoc(ref);
          }
        };

        let snap = await readSnapshotFrom(PARENT_REPORTS_COLLECTION).catch(() => null);
        if (!snap || !snap.exists()) {
          snap = await readSnapshotFrom(LEGACY_PARENT_REPORTS_COLLECTION);
        }

        if (!active) return;

        if (!snap || !snap.exists()) {
          setStatus('expired');
          return;
        }

        const data = snap.data();
        if (isParentReportExpired(data, Date.now())) {
          if (data?.expiresAt) {
            setExpiredDateStr(formatReadableDate(data.expiresAt));
          }
          setStatus('expired');
          return;
        }

        setReport(data);
        setStatus('ready');
      } catch (err) {
        console.error('Failed to load parent report snapshot:', err);
        if (active) setStatus('error');
      }
    }

    loadSnapshot();
    return () => {
      active = false;
    };
  }, [token]);

  const insights = useMemo(() => deriveParentReportInsights(report), [report]);

  const learnerGradeSet = useMemo(() => {
    const set = new Set();
    for (const s of insights.enrichedSubjects) {
      if (s.numericGrade !== null) set.add(String(s.numericGrade));
    }
    return set;
  }, [insights.enrichedSubjects]);

  const supportsNativeShare = useMemo(() => canSharePdfFiles(), []);

  const handleDownloadPdf = async ({ share = false } = {}) => {
    if (!report || isDownloadingPdf) return;
    setIsDownloadingPdf(true);
    setPdfFeedback('');
    try {
      const result = await generateParentSnapshotPdf(report, { download: !share });
      if (share && result?.pdf) {
        const shareRes = await shareOrDownloadPdf({
          pdf: result.pdf,
          filename: result.filename || 'Report_Card.pdf',
          title: `${report.studentName || 'Learner'} Report Card`,
          text: `${report.schoolName || ''} — ${report.studentName || ''} (${report.className || ''})`,
        });
        if (shareRes.outcome === 'shared') {
          setPdfFeedback('Official PDF report shared.');
        } else if (shareRes.outcome === 'downloaded') {
          setPdfFeedback('Official PDF report downloaded to your device.');
        }
      } else {
        setPdfFeedback('Official PDF report downloaded to your device.');
      }
      setTimeout(() => setPdfFeedback(''), 5000);
    } catch (err) {
      console.error('Parent PDF download error:', err);
      setPdfFeedback('Could not generate PDF directly. Tap Print to save as PDF.');
    } finally {
      setIsDownloadingPdf(false);
    }
  };

  if (status === 'loading') {
    return (
      <div className="min-h-screen bg-slate-100 text-slate-800 flex flex-col items-center justify-center p-6">
        <div className="w-14 h-14 rounded-2xl bg-emerald-600/10 border border-emerald-200 flex items-center justify-center mb-4 animate-pulse">
          <GraduationCap className="w-7 h-7 text-emerald-700" />
        </div>
        <p className="text-base font-bold text-slate-900">Opening Official Report Card...</p>
        <p className="text-xs text-slate-500 mt-1">Loading all subjects, grades &amp; remarks</p>
      </div>
    );
  }

  if (status === 'expired' || !report) {
    return (
      <div className="min-h-screen bg-slate-100 text-slate-900 flex flex-col items-center justify-center p-4">
        <div className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-sm p-6 text-center">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-center mb-4">
            <ShieldAlert className="w-7 h-7 text-amber-600" />
          </div>
          <h1 className="text-lg font-bold text-slate-900">
            {status === 'error' ? 'Unable to Open Report' : 'Report Link Expired or Unavailable'}
          </h1>
          <p className="text-sm text-slate-600 mt-2 leading-relaxed">
            {status === 'error'
              ? 'We could not reach the school server right now. Please check your internet connection and tap the SMS link again.'
              : `For learner privacy, SMS report links stay active for ${PARENT_REPORT_TTL_DAYS} days after sending and then expire automatically.`}
          </p>
          {expiredDateStr && (
            <p className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-full px-3 py-1">
              <Clock className="w-3.5 h-3.5" />
              Expired on {expiredDateStr}
            </p>
          )}
          <div className="mt-5 pt-4 border-t border-slate-100 text-xs text-slate-500">
            Please contact your ward&apos;s school or class teacher if you need a fresh copy of this report.
          </div>
        </div>
      </div>
    );
  }

  const {
    isBeceMockReport,
    isKgReport,
    isJhsReport,
    maxPossibleTotal,
    effectiveAggregate,
    effectiveAggregateFormatted,
    coreSum,
    bestTwoSum,
    hasSplitMockPapers,
    standing,
    enrichedSubjects,
    scoredSubjectsCount,
    passingSubjectsCount,
    strongestSubject,
    focusSubject,
    hasAttendance,
    attendancePercent,
    attendanceLabel,
    displayAttendance,
    timesOpen,
  } = insights;

  const kgSocialHabits = Array.isArray(report.socialHabits) ? report.socialHabits : [];
  const kgAssessedCount = isKgReport
    ? enrichedSubjects.filter((s) => Boolean(s.rating || (s.grade && s.grade !== '-'))).length
    : 0;

  const validUntil = formatReadableDate(report.expiresAt);
  const reportDateDisplay = formatReadableDate(report.examDate || report.termDate);
  const reopeningDisplay = formatReadableDate(report.reopeningDate);
  const displayTermLabel = isBeceMockReport
    ? report.mockTitle || report.term || 'MOCK'
    : TERM_ROMAN_MAP[report.term] || report.term || '';
  const standingStyle = standing ? getTierStyles(standing.tier) : null;
  const hasSignatories = Boolean(
    String(report.teacherName || '').trim() || String(report.headTeacherName || '').trim()
  );

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 pb-10 print:bg-white print:pb-0">
      {/* Sticky Top Action Bar (hidden when printing) */}
      <div className="sticky top-0 z-20 bg-white/95 backdrop-blur-md border-b border-slate-200 shadow-xs print:hidden">
        <div className="max-w-2xl mx-auto px-3 py-2.5 flex items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1.5 min-w-0">
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
            <span className="text-xs font-bold text-slate-800 truncate">Official Parent Report</span>
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {supportsNativeShare && (
              <button
                type="button"
                onClick={() => handleDownloadPdf({ share: true })}
                disabled={isDownloadingPdf}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-700 active:scale-[0.98] disabled:opacity-60 text-white text-xs font-bold transition shadow-xs"
                title="Share report PDF on WhatsApp or Drive"
              >
                <Share2 className="w-3.5 h-3.5" />
                <span>Share</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => handleDownloadPdf({ share: false })}
              disabled={isDownloadingPdf}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 active:scale-[0.98] disabled:opacity-60 text-white text-xs font-bold transition shadow-xs"
            >
              {isDownloadingPdf ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>{isDownloadingPdf ? 'Saving...' : 'Save PDF'}</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-50 active:scale-[0.98] transition"
              title="Print this report"
            >
              <Printer className="w-3.5 h-3.5 text-slate-600" />
              <span className="hidden sm:inline">Print</span>
            </button>
          </div>
        </div>
        {pdfFeedback && (
          <div className="bg-emerald-50 border-t border-emerald-200 px-3 py-1.5 text-center text-xs font-semibold text-emerald-900">
            {pdfFeedback}
          </div>
        )}
      </div>

      {/* Main Mobile-First Report Container */}
      <div className="max-w-2xl mx-auto px-3 pt-3.5 sm:px-5 sm:pt-5 space-y-4 print:max-w-none print:px-0 print:pt-0 print:space-y-3">
        {/* =============================================================== */}
        {/* 1. OFFICIAL GES + SCHOOL HEADER & LEARNER PARTICULARS           */}
        {/* =============================================================== */}
        <section className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden print:shadow-none print:border-slate-300">
          {/* Top Official Crest Banner */}
          <div className="bg-gradient-to-br from-emerald-800 via-emerald-700 to-teal-800 text-white px-3.5 py-4 sm:px-5">
            <div className="flex items-center justify-between gap-2 sm:gap-3">
              <div className="w-10 h-10 sm:w-14 sm:h-14 rounded-xl bg-white p-1 shrink-0 shadow-xs flex items-center justify-center">
                <img
                  src={GHANA_COA_DATA_URI}
                  alt="Ghana Coat of Arms"
                  className="w-full h-full object-contain"
                />
              </div>
              <div className="flex-1 min-w-0 text-center">
                <p className="text-[10px] sm:text-xs font-bold uppercase tracking-wide sm:tracking-widest text-emerald-100 leading-tight">
                  Ghana Education Service
                </p>
                {report.district && (
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-emerald-100/90 mt-0.5 leading-tight">
                    {report.district}
                  </p>
                )}
                <h1 className="text-sm sm:text-base font-extrabold uppercase tracking-wide leading-snug mt-1 text-white">
                  {report.schoolName}
                </h1>
              </div>
              <div className="w-10 h-10 sm:w-14 sm:h-14 shrink-0">
                <SchoolCrestImage
                  src={report.schoolCrestUrl}
                  alt={report.schoolName}
                  className="w-full h-full rounded-xl object-contain bg-white p-1 shadow-xs"
                  fallback={
                    <div className="w-full h-full rounded-xl bg-white/15 border border-white/25 flex items-center justify-center">
                      <GraduationCap className="w-5 h-5 sm:w-6 sm:h-6 text-white" />
                    </div>
                  }
                />
              </div>
            </div>

            {/* Report Title Pill */}
            <div className="mt-3 pt-2.5 border-t border-white/20 text-center">
              <p className="text-xs font-extrabold uppercase tracking-wider text-white">
                {isBeceMockReport
                  ? `Basic 9 BECE Mock Report Card — ${report.mockTitle || report.term || 'MOCK'}`
                  : isKgReport
                    ? 'Kindergarten Developmental Progress Report'
                    : "Learner's Terminal Report Card"}
              </p>
              <div className="mt-1.5 flex flex-wrap items-center justify-center gap-1.5 text-[11px] font-semibold text-emerald-50">
                {report.academicYear && (
                  <span className="px-2 py-0.5 rounded-full bg-white/15">
                    {report.academicYear}
                  </span>
                )}
                {displayTermLabel && (
                  <span className="px-2 py-0.5 rounded-full bg-white/20 text-white font-bold">
                    {displayTermLabel}
                  </span>
                )}
                {report.className && (
                  <span className="px-2 py-0.5 rounded-full bg-white/15">
                    {report.className}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Learner Identity & Full Particulars */}
          <div className="p-4 space-y-3">
            <div className="flex flex-col gap-1.5 border-b border-slate-100 pb-3">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Learner&apos;s Full Name
              </span>
              <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 uppercase leading-tight break-words">
                {report.studentName}
              </h2>
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                {isBeceMockReport && report.indexNumber && (
                  <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-mono font-bold bg-indigo-50 text-indigo-900 border border-indigo-200">
                    WAEC Index: {report.indexNumber}
                  </span>
                )}
                {report.gender && (
                  <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                    {report.gender === 'M' ? 'Male' : report.gender === 'F' ? 'Female' : report.gender}
                  </span>
                )}
                {report.learnerAge !== null && report.learnerAge !== undefined && (
                  <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                    Age: {report.learnerAge} yrs
                  </span>
                )}
              </div>
            </div>

            {/* Particulars Grid (matches top of printed report card) */}
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3 py-2">
                <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Class &amp; Roll</p>
                <p className="font-bold text-slate-900 mt-0.5">
                  {report.className || '—'}
                  {report.classSize ? ` (${report.classSize} learners)` : ''}
                </p>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3 py-2">
                <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                  Parent / Guardian
                </p>
                <p className="font-bold text-slate-900 mt-0.5 break-words">
                  {report.parentName || 'Parent / Guardian'}
                </p>
              </div>
              {reportDateDisplay && (
                <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3 py-2">
                  <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                    {isBeceMockReport ? 'Mock Exam Date' : 'Vacation / Report Date'}
                  </p>
                  <p className="font-bold text-slate-900 mt-0.5">{reportDateDisplay}</p>
                </div>
              )}
              {reopeningDisplay && (
                <div className="rounded-xl bg-emerald-50/70 border border-emerald-200/80 px-3 py-2">
                  <p className="text-[10px] font-bold uppercase tracking-wide text-emerald-800">
                    {isBeceMockReport ? 'Next Mock Date' : 'Next Term Reopens'}
                  </p>
                  <p className="font-bold text-emerald-950 mt-0.5">{reopeningDisplay}</p>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* =============================================================== */}
        {/* 2. PERFORMANCE SUMMARY — PLAIN-ENGLISH AT-A-GLANCE OVERVIEW     */}
        {/* =============================================================== */}
        <section className="bg-white rounded-2xl border border-slate-200 shadow-xs p-4 space-y-3.5 print:shadow-none print:border-slate-300">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
              <TrendingUp className="w-4 h-4 text-emerald-700" />
              Performance Summary
            </h3>
            {!isKgReport && scoredSubjectsCount > 0 && (
              <span className="text-[11px] font-bold text-slate-600 bg-slate-100 border border-slate-200 rounded-full px-2.5 py-0.5">
                {passingSubjectsCount} of {scoredSubjectsCount} passed
              </span>
            )}
          </div>

          {isKgReport ? (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3.5">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-emerald-800">
                    Developmental Readiness
                  </p>
                  <p className="text-base font-extrabold text-emerald-950 mt-1 leading-snug">
                    {report.readinessStatus || 'Pending Observation'}
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-center">
                    <p className="text-[11px] font-bold text-slate-500">Learning Areas</p>
                    <p className="text-lg font-extrabold text-slate-900 mt-0.5 tabular-nums">
                      {kgAssessedCount} / {enrichedSubjects.length || 4}
                    </p>
                  </div>
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-center">
                    <p className="text-[11px] font-bold text-slate-500">Attendance</p>
                    <p className="text-lg font-extrabold text-slate-900 mt-0.5 tabular-nums">
                      {hasAttendance ? (timesOpen ? `${displayAttendance}/${timesOpen}` : displayAttendance) : '—'}
                    </p>
                    <p className="text-[10px] text-slate-500">
                      {attendancePercent !== null ? `${attendancePercent}% present` : 'Not recorded'}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <>
              {/* Plain-English Overall Standing Callout */}
              {standing && standingStyle && (
                <div className={`rounded-xl border px-3.5 py-2.5 flex items-start gap-2.5 ${standingStyle.soft}`}>
                  {standing.tier === 'rose' ? (
                    <AlertCircle className="w-5 h-5 shrink-0 mt-0.5 text-rose-700" />
                  ) : (
                    <Award className={`w-5 h-5 shrink-0 mt-0.5 ${standingStyle.accentText}`} />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-extrabold uppercase tracking-wide">
                      {isJhsReport ? `BECE Standing: ${standing.label}` : `Overall Standing: ${standing.label}`}
                    </p>
                    <p className="text-xs mt-0.5 opacity-90 leading-snug">{standing.hint}</p>
                  </div>
                </div>
              )}

              {/* 2x2 Big Clear KPI Grid (Never Squeezed on 360px Phones!) */}
              <div className="grid grid-cols-2 gap-2.5">
                {/* 1. Overall Score with Denominator */}
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                  <p className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wide text-slate-500">
                    Overall Score
                  </p>
                  <p className="text-lg sm:text-xl font-extrabold text-slate-900 mt-1 tabular-nums leading-tight">
                    {formatScoreValue(report.overallTotal)}
                    {maxPossibleTotal && (
                      <span className="text-[11px] font-semibold text-slate-500 ml-1 whitespace-nowrap">
                        / {maxPossibleTotal}
                      </span>
                    )}
                  </p>
                  <p className="text-[11px] font-semibold text-slate-600 mt-1">
                    Average:{' '}
                    <span className="font-bold text-slate-900">
                      {report.average !== null && report.average !== undefined
                        ? `${formatScoreValue(report.average)}%`
                        : '—'}
                    </span>
                  </p>
                </div>

                {/* 2. Class Position */}
                <div className="rounded-xl bg-amber-50/80 border border-amber-200 p-3">
                  <p className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wide text-amber-800">
                    Class Position
                  </p>
                  <p className="text-lg sm:text-xl font-extrabold text-amber-950 mt-1 leading-tight">
                    {report.overallRank || '—'}
                  </p>
                  <p className="text-[11px] font-semibold text-amber-900/80 mt-1">
                    {report.classSize ? `Out of ${report.classSize} learners` : 'Class ranking'}
                  </p>
                </div>

                {/* 3. JHS / BECE Aggregate OR Primary Mean Percentage */}
                {isJhsReport && effectiveAggregateFormatted ? (
                  <div className="rounded-xl bg-indigo-50/80 border border-indigo-200 p-3">
                    <p className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wide text-indigo-800">
                      BECE Aggregate
                    </p>
                    <p className="text-lg sm:text-xl font-extrabold text-indigo-950 mt-1 tabular-nums leading-tight">
                      {effectiveAggregateFormatted}
                      <span className="text-[10px] sm:text-[11px] font-semibold text-indigo-700 ml-1 whitespace-nowrap">
                        (Best 6)
                      </span>
                    </p>
                    <p className="text-[11px] font-semibold text-indigo-800/90 mt-1">
                      Lower is better (6–54)
                    </p>
                  </div>
                ) : (
                  <div className="rounded-xl bg-emerald-50/80 border border-emerald-200 p-3">
                    <p className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wide text-emerald-800">
                      Mean Average
                    </p>
                    <p className="text-lg sm:text-xl font-extrabold text-emerald-950 mt-1 tabular-nums leading-tight">
                      {report.average !== null && report.average !== undefined
                        ? `${formatScoreValue(report.average)}%`
                        : '—'}
                    </p>
                    <p className="text-[11px] font-semibold text-emerald-900/80 mt-1">
                      Across {enrichedSubjects.length} subjects
                    </p>
                  </div>
                )}

                {/* 4. Attendance */}
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                  <p className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wide text-slate-500">
                    Attendance
                  </p>
                  <p className="text-lg sm:text-xl font-extrabold text-slate-900 mt-1 tabular-nums leading-tight">
                    {hasAttendance ? (
                      <>
                        {displayAttendance}
                        {timesOpen && (
                          <span className="text-[11px] font-semibold text-slate-500 ml-1 whitespace-nowrap">
                            / {timesOpen}
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="text-sm font-bold text-slate-500">Not recorded</span>
                    )}
                  </p>
                  <p className="text-[11px] font-semibold text-slate-600 mt-1">
                    {attendancePercent !== null
                      ? `${attendancePercent}% of school days`
                      : 'School attendance'}
                  </p>
                </div>
              </div>

              {/* Plain-English JHS / BECE Aggregate Formula Banner */}
              {isJhsReport && effectiveAggregate !== null && (
                <div className="rounded-xl bg-indigo-50/60 border border-indigo-200/80 px-3.5 py-2.5 text-xs text-indigo-950 space-y-1">
                  <p className="font-bold">
                    How Aggregate {effectiveAggregateFormatted} was calculated:
                  </p>
                  <p className="text-indigo-900/90 leading-snug">
                    {coreSum !== null && bestTwoSum !== null ? (
                      <>
                        <strong>4 Core Subjects ({coreSum})</strong> +{' '}
                        <strong>Best 2 Electives ({bestTwoSum})</strong> ={' '}
                        <strong>Aggregate {effectiveAggregateFormatted}</strong>.
                      </>
                    ) : (
                      <>
                        Sum of grades in the <strong>4 Core Subjects</strong> plus your child&apos;s{' '}
                        <strong>Best 2 Electives</strong>.
                      </>
                    )}{' '}
                    GES BECE Pass target is <strong>Aggregate 6 – 30</strong>.
                  </p>
                </div>
              )}

              {/* Quick Parent Highlights: Strongest Subject & Focus Subject */}
              {(strongestSubject || focusSubject) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-0.5">
                  {strongestSubject && (
                    <div className="rounded-xl bg-emerald-50/70 border border-emerald-200/80 px-3 py-2.5 flex items-start gap-2">
                      <Star className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <p className="text-[10px] font-extrabold uppercase tracking-wide text-emerald-800">
                          Strongest Subject
                        </p>
                        <p className="text-xs font-bold text-slate-900 mt-0.5 break-words">
                          {strongestSubject.name}
                        </p>
                        <p className="text-[11px] font-semibold text-emerald-900 mt-0.5">
                          {formatScoreValue(strongestSubject.totalNum)} / 100 &bull; Grade{' '}
                          {strongestSubject.grade}
                          {strongestSubject.gradeRemark ? ` (${strongestSubject.gradeRemark})` : ''}
                        </p>
                      </div>
                    </div>
                  )}
                  {focusSubject && (
                    <div className="rounded-xl bg-amber-50/80 border border-amber-200/90 px-3 py-2.5 flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <p className="text-[10px] font-extrabold uppercase tracking-wide text-amber-900">
                          Needs Extra Support at Home
                        </p>
                        <p className="text-xs font-bold text-slate-900 mt-0.5 break-words">
                          {focusSubject.name}
                        </p>
                        <p className="text-[11px] font-semibold text-amber-950 mt-0.5">
                          {formatScoreValue(focusSubject.totalNum)} / 100 &bull; Grade{' '}
                          {focusSubject.grade}
                          {focusSubject.gradeRemark ? ` (${focusSubject.gradeRemark})` : ''}
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </section>

        {/* =============================================================== */}
        {/* 3. ALL SUBJECTS / LEARNING AREAS — ZERO TRUNCATION!             */}
        {/* =============================================================== */}
        <section className="bg-white rounded-2xl border border-slate-200 shadow-xs p-4 space-y-3 print:shadow-none print:border-slate-300">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
                <BookOpen className="w-4 h-4 text-emerald-700" />
                {isKgReport
                  ? `All Learning Areas (${enrichedSubjects.length})`
                  : `All Subject Results (${enrichedSubjects.length})`}
              </h3>
            </div>

            {!isKgReport && enrichedSubjects.length > 0 && (
              <div className="inline-flex rounded-xl bg-slate-100 p-0.5 border border-slate-200 print:hidden">
                <button
                  type="button"
                  onClick={() => setSubjectViewMode('cards')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold transition ${
                    subjectViewMode === 'cards'
                      ? 'bg-white text-emerald-800 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  Easy View
                </button>
                <button
                  type="button"
                  onClick={() => setSubjectViewMode('table')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold transition ${
                    subjectViewMode === 'table'
                      ? 'bg-white text-emerald-800 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Table2 className="w-3.5 h-3.5" />
                  Table View
                </button>
              </div>
            )}
          </div>

          {/* Plain-English Score Explanation Banner */}
          <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2 leading-relaxed">
            {isBeceMockReport ? (
              <>
                Scores are graded out of <strong>100%</strong>. Subjects marked{' '}
                <strong className="text-indigo-800">★ Best 6</strong> (4 Core + Best 2 Electives) are used to calculate the{' '}
                <strong>BECE Aggregate</strong>.
              </>
            ) : isKgReport ? (
              <>
                Evaluated on the <strong>Ghana NaCCA Kindergarten Developmental Scale</strong>. See the full guide below.
              </>
            ) : (
              <>
                Each subject total (<strong>100%</strong>) adds <strong>Class Work / SBA (50 marks)</strong> +{' '}
                <strong>End-of-Term Exam (50 marks)</strong>.{' '}
                {isJhsReport && (
                  <>
                    Subjects marked <strong className="text-indigo-800">★ Aggregate</strong> count toward the Best-6 BECE Aggregate.
                  </>
                )}
              </>
            )}
          </p>

          {enrichedSubjects.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 p-5 text-center text-xs text-slate-600">
              {isKgReport
                ? 'No kindergarten learning area observations recorded yet.'
                : 'No subject scores have been recorded for this term yet.'}
            </div>
          ) : isKgReport ? (
            <div className="space-y-3">
              {enrichedSubjects.map((subj) => {
                const code = subj.rating || (subj.grade !== '-' ? subj.grade : '');
                const profMeta = getKgProficiencyMeta(code);
                const tierStyle = getTierStyles(getGradeTier(code));
                const pct =
                  subj.indicatorCount > 0
                    ? Math.round(((subj.indMasteredCount || 0) / subj.indicatorCount) * 100)
                    : null;

                return (
                  <div
                    key={subj.name}
                    className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
                  >
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="min-w-0 flex-1">
                        <h4 className="text-sm font-extrabold text-slate-900 leading-snug break-words">
                          {subj.name}
                        </h4>
                        <p className="text-xs font-semibold text-slate-600 mt-0.5">
                          {code ? `${profMeta.label} (${code})` : 'Observation Pending'}
                        </p>
                      </div>
                      <span
                        className={`inline-flex items-center px-2.5 py-1 rounded-lg border text-xs font-extrabold shrink-0 ${tierStyle.badge}`}
                      >
                        {code || 'Pending'}
                      </span>
                    </div>

                    {pct !== null && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[11px] font-semibold text-slate-600">
                          <span>Milestones Mastered</span>
                          <span className="font-bold text-slate-800">
                            {subj.indMasteredCount || 0} of {subj.indicatorCount} ({pct}%)
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                          <div className={`h-full rounded-full ${tierStyle.bar}`} style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    )}

                    <p className="text-xs text-slate-700 bg-slate-50 rounded-lg px-3 py-2 border border-slate-200/70 leading-relaxed">
                      {subj.note || (code ? profMeta.description : 'Observation pending for this term.')}
                    </p>
                  </div>
                );
              })}

              {/* Personal & Social Habits Checklist */}
              {kgSocialHabits.length > 0 && (
                <div className="pt-2 space-y-2">
                  <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-700">
                    Personal &amp; Social Habits Checklist
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {kgSocialHabits.map((habit) => {
                      const hStyle = getTierStyles(getGradeTier(habit.rating));
                      const hMeta = getKgProficiencyMeta(habit.rating);
                      return (
                        <div
                          key={habit.id}
                          className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2"
                        >
                          <span className="text-xs font-semibold text-slate-800 leading-snug">
                            {habit.label}
                          </span>
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-bold shrink-0 ${hStyle.badge}`}
                          >
                            {habit.rating} &bull; {hMeta.shortLabel}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          ) : subjectViewMode === 'table' ? (
            /* Classic Report Card Table View (Full Unclipped Columns) */
            <div className="space-y-2">
              <p className="text-[11px] font-semibold text-slate-500 sm:hidden">
                &larr; Swipe sideways to view all report card columns &rarr;
              </p>
              <div className="overflow-x-auto rounded-xl border border-slate-300">
                <table className="w-full min-w-[540px] border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-100 text-slate-900 font-extrabold uppercase text-[11px] border-b border-slate-300">
                      <th className="px-2.5 py-2 text-left border-r border-slate-200">Subject</th>
                      {isBeceMockReport ? (
                        <>
                          <th className="px-2 py-2 text-center border-r border-slate-200">Group</th>
                          {hasSplitMockPapers && (
                            <th className="px-2 py-2 text-center border-r border-slate-200">P1 / P2</th>
                          )}
                          <th className="px-2 py-2 text-center border-r border-slate-200">Score (100)</th>
                        </>
                      ) : (
                        <>
                          <th className="px-2 py-2 text-center border-r border-slate-200">Class Work (50)</th>
                          <th className="px-2 py-2 text-center border-r border-slate-200">Exam (50)</th>
                          <th className="px-2 py-2 text-center border-r border-slate-200">Total (100)</th>
                        </>
                      )}
                      <th className="px-2 py-2 text-center border-r border-slate-200">Grade</th>
                      <th className="px-2 py-2 text-center border-r border-slate-200">Rank</th>
                      <th className="px-2.5 py-2 text-left">Remark</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {enrichedSubjects.map((subj) => {
                      const tierStyle = getTierStyles(getGradeTier(subj.grade, subj.totalNum));
                      return (
                        <tr
                          key={subj.name}
                          className={subj.isBestSix ? 'bg-indigo-50/30' : 'bg-white'}
                        >
                          <td className="px-2.5 py-2 font-bold text-slate-900 border-r border-slate-200">
                            {subj.name}
                            {subj.isBestSix && (
                              <span className="ml-1 text-indigo-700 font-extrabold" title="Counted in BECE Aggregate">
                                ★
                              </span>
                            )}
                          </td>
                          {isBeceMockReport ? (
                            <>
                              <td className="px-2 py-2 text-center font-semibold text-slate-600 border-r border-slate-200">
                                {subj.isCore ? 'Core' : 'Elective'}
                              </td>
                              {hasSplitMockPapers && (
                                <td className="px-2 py-2 text-center tabular-nums text-slate-700 border-r border-slate-200">
                                  {subj.paper1 ?? '—'} / {subj.paper2 ?? '—'}
                                </td>
                              )}
                              <td className="px-2 py-2 text-center font-extrabold text-slate-900 tabular-nums border-r border-slate-200">
                                {subj.isAbsent ? 'ABS' : formatScoreValue(subj.totalNum)}
                              </td>
                            </>
                          ) : (
                            <>
                              <td className="px-2 py-2 text-center tabular-nums text-slate-700 border-r border-slate-200">
                                {formatScoreValue(subj.scaledSba)}
                              </td>
                              <td className="px-2 py-2 text-center tabular-nums text-slate-700 border-r border-slate-200">
                                {subj.examAbsent || subj.isAbsent ? (
                                  <span className="font-bold text-amber-700">ABS</span>
                                ) : (
                                  formatScoreValue(subj.scaledExam)
                                )}
                              </td>
                              <td className="px-2 py-2 text-center font-extrabold text-slate-900 tabular-nums border-r border-slate-200">
                                {formatScoreValue(subj.totalNum)}
                              </td>
                            </>
                          )}
                          <td className="px-2 py-2 text-center border-r border-slate-200">
                            <span
                              className={`inline-flex items-center justify-center min-w-[26px] px-1.5 py-0.5 rounded-md border font-extrabold ${tierStyle.badge}`}
                            >
                              {subj.grade || '—'}
                            </span>
                          </td>
                          <td className="px-2 py-2 text-center font-semibold text-slate-700 border-r border-slate-200">
                            {subj.rank || '—'}
                          </td>
                          <td className="px-2.5 py-2 font-semibold text-slate-700">
                            {subj.isAbsent ? 'Absent' : subj.isPending ? 'Not entered' : subj.gradeRemark || '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            /* Mobile-First Easy Cards View — ZERO Truncation, Clear Labels for Every Number */
            <div className="space-y-2.5">
              {enrichedSubjects.map((subj) => {
                const tier = getGradeTier(subj.grade, subj.totalNum);
                const tierStyle = getTierStyles(tier);

                return (
                  <div
                    key={subj.name}
                    className={`rounded-xl border p-3.5 space-y-2.5 ${
                      subj.isBestSix
                        ? 'border-indigo-200/90 bg-gradient-to-b from-white to-indigo-50/25'
                        : 'border-slate-200 bg-white'
                    }`}
                  >
                    {/* Top Row: Full Subject Name + Role Pill + Explicit Grade & Full Remark */}
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="min-w-0 flex-1 space-y-1">
                        <h4 className="text-sm font-extrabold text-slate-900 leading-snug break-words">
                          {subj.name}
                        </h4>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {isJhsReport && subj.isCore && (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-100 text-indigo-900">
                              ★ Core Subject
                            </span>
                          )}
                          {isJhsReport && subj.isBestTwoElective && (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-900">
                              ★ Best 2 Elective
                            </span>
                          )}
                          {isJhsReport && !subj.isCore && !subj.isBestSix && (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-600">
                              Elective
                            </span>
                          )}
                          {subj.gradeRemark && !subj.isAbsent && !subj.isPending && (
                            <span className={`text-xs font-bold ${tierStyle.accentText}`}>
                              {subj.gradeRemark}
                            </span>
                          )}
                          {subj.isAbsent && (
                            <span className="text-xs font-bold text-rose-700">Absent for Paper</span>
                          )}
                          {subj.isPending && (
                            <span className="text-xs font-semibold text-slate-500">Score not entered yet</span>
                          )}
                        </div>
                      </div>

                      {/* Explicit Grade Pill */}
                      <div className="shrink-0 text-right">
                        <span
                          className={`inline-flex items-center justify-center px-2.5 py-1 rounded-xl border text-xs font-extrabold whitespace-nowrap ${tierStyle.badge}`}
                        >
                          {subj.isAbsent
                            ? 'ABS'
                            : subj.grade && subj.grade !== '-'
                              ? `Grade ${subj.grade}`
                              : 'Grade —'}
                        </span>
                      </div>
                    </div>

                    {/* Visual Score Progress Bar (0–100%) */}
                    {!subj.isAbsent && !subj.isPending && subj.totalNum !== null && (
                      <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${tierStyle.bar}`}
                          style={{ width: `${subj.percentWidth}%` }}
                        />
                      </div>
                    )}

                    {/* Explicitly Labeled Score Cells — No Mystery Numbers! */}
                    {isBeceMockReport ? (
                      <div
                        className={`grid gap-2 pt-0.5 ${
                          hasSplitMockPapers ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-2'
                        }`}
                      >
                        {hasSplitMockPapers && (
                          <>
                            <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-2.5 py-1.5">
                              <p className="text-[10px] font-bold text-slate-500">Paper 1 (Obj)</p>
                              <p className="text-xs font-extrabold text-slate-900 tabular-nums mt-0.5">
                                {formatScoreValue(subj.paper1)}
                              </p>
                            </div>
                            <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-2.5 py-1.5">
                              <p className="text-[10px] font-bold text-slate-500">Paper 2 (Written)</p>
                              <p className="text-xs font-extrabold text-slate-900 tabular-nums mt-0.5">
                                {formatScoreValue(subj.paper2)}
                              </p>
                            </div>
                          </>
                        )}
                        <div className="rounded-lg bg-emerald-50/60 border border-emerald-200/80 px-2.5 py-1.5">
                          <p className="text-[10px] font-bold text-emerald-800">Mock Score</p>
                          <p className="text-xs font-extrabold text-emerald-950 tabular-nums mt-0.5">
                            {subj.isAbsent
                              ? 'Absent'
                              : subj.totalNum !== null
                                ? `${formatScoreValue(subj.totalNum)} / 100`
                                : '—'}
                          </p>
                        </div>
                        <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-2.5 py-1.5">
                          <p className="text-[10px] font-bold text-slate-500">Subject Rank</p>
                          <p className="text-xs font-extrabold text-slate-900 mt-0.5">
                            {subj.rank && subj.rank !== '-' ? `${subj.rank} in class` : '—'}
                          </p>
                        </div>
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-0.5">
                        <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-2.5 py-1.5">
                          <p className="text-[10px] font-bold text-slate-500">Class Work (SBA)</p>
                          <p className="text-xs font-extrabold text-slate-900 tabular-nums mt-0.5">
                            {formatScoreValue(subj.scaledSba)}
                            <span className="text-[10px] font-semibold text-slate-500"> / 50</span>
                          </p>
                        </div>
                        <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-2.5 py-1.5">
                          <p className="text-[10px] font-bold text-slate-500">End-of-Term Exam</p>
                          <p className="text-xs font-extrabold text-slate-900 tabular-nums mt-0.5">
                            {subj.examAbsent || subj.isAbsent ? (
                              <span className="text-amber-700">ABS (Absent)</span>
                            ) : (
                              <>
                                {formatScoreValue(subj.scaledExam)}
                                <span className="text-[10px] font-semibold text-slate-500"> / 50</span>
                              </>
                            )}
                          </p>
                        </div>
                        <div className="rounded-lg bg-emerald-50/60 border border-emerald-200/80 px-2.5 py-1.5">
                          <p className="text-[10px] font-bold text-emerald-800">Total Score</p>
                          <p className="text-xs font-extrabold text-emerald-950 tabular-nums mt-0.5">
                            {formatScoreValue(subj.totalNum)}
                            <span className="text-[10px] font-semibold text-emerald-700"> / 100</span>
                          </p>
                        </div>
                        <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-2.5 py-1.5">
                          <p className="text-[10px] font-bold text-slate-500">Subject Rank</p>
                          <p className="text-xs font-extrabold text-slate-900 mt-0.5">
                            {subj.rank && subj.rank !== '-' ? subj.rank : '—'}
                          </p>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Subject Section Footer Totals */}
          {!isKgReport && enrichedSubjects.length > 0 && (
            <div className="rounded-xl bg-slate-900 text-white px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold uppercase tracking-wide text-slate-200">
                Overall Total:
                <strong className="text-white ml-1.5 tabular-nums">
                  {formatScoreValue(report.overallTotal)}
                  {maxPossibleTotal ? ` / ${maxPossibleTotal}` : ''}
                </strong>
              </span>
              <span className="font-bold text-emerald-300 tabular-nums">
                Average: {report.average !== null && report.average !== undefined ? `${formatScoreValue(report.average)}%` : '—'}
              </span>
            </div>
          )}
        </section>

        {/* =============================================================== */}
        {/* 4. ATTENDANCE, CONDUCT, INTEREST, PROMOTION & TEACHER REMARKS   */}
        {/* =============================================================== */}
        <section className="bg-white rounded-2xl border border-slate-200 shadow-xs p-4 space-y-3 print:shadow-none print:border-slate-300">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
            <UserCheck className="w-4 h-4 text-emerald-700" />
            Attendance, Conduct &amp; Teacher&apos;s Feedback
          </h3>

          {/* Attendance Bar Card */}
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-bold text-slate-600">School Attendance</span>
              <span className="font-extrabold text-slate-900">
                {attendanceLabel}
                {attendancePercent !== null ? ` (${attendancePercent}%)` : ''}
              </span>
            </div>
            {attendancePercent !== null && (
              <div className="h-2 rounded-full bg-slate-200 overflow-hidden">
                <div
                  className={`h-full rounded-full ${
                    attendancePercent >= 85
                      ? 'bg-emerald-500'
                      : attendancePercent >= 70
                        ? 'bg-amber-500'
                        : 'bg-rose-500'
                  }`}
                  style={{ width: `${attendancePercent}%` }}
                />
              </div>
            )}
          </div>

          {/* Conduct & Interest */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5">
              <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-amber-600" />
                Conduct &amp; Attitude
              </p>
              <p className="text-xs font-bold text-slate-900 mt-1 leading-snug">
                {report.conduct || 'Not recorded'}
              </p>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5">
              <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
                Interest / Talent
              </p>
              <p className="text-xs font-bold text-slate-900 mt-1 leading-snug">
                {report.interest || 'Not recorded'}
              </p>
            </div>
          </div>

          {/* Class Teacher's / Facilitator's Remark */}
          {report.remarks && (
            <div className="rounded-xl bg-emerald-50/80 border border-emerald-200 px-3.5 py-3">
              <p className="text-[11px] font-extrabold uppercase tracking-wide text-emerald-900 flex items-center gap-1.5">
                <Award className="w-4 h-4 text-emerald-700" />
                {isKgReport ? "Facilitator's Remark" : "Class Teacher's Remark"}
              </p>
              <p className="text-sm font-semibold text-slate-900 mt-1 leading-relaxed">
                {report.remarks}
              </p>
            </div>
          )}

          {/* Term 3 Promotion / Transition Banner */}
          {report.promotedTo && (
            <div className="rounded-xl bg-sky-50 border border-sky-300 px-3.5 py-3 flex items-center gap-2.5">
              <CheckCircle2 className="w-5 h-5 text-sky-700 shrink-0" />
              <div className="text-xs">
                <span className="font-bold uppercase tracking-wide text-sky-800 block">
                  {isKgReport ? 'Transition Status' : 'Promotion Status'}
                </span>
                <span className="text-sm font-extrabold text-sky-950">{report.promotedTo}</span>
              </div>
            </div>
          )}

          {/* Reopening / Next Mock Date Reminder */}
          {reopeningDisplay && (
            <div className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 font-bold text-slate-600">
                <Calendar className="w-4 h-4 text-emerald-700" />
                {isBeceMockReport ? 'Next Mock Scheduled' : 'Next Term Begins'}
              </span>
              <span className="font-extrabold text-slate-900">{reopeningDisplay}</span>
            </div>
          )}
        </section>

        {/* =============================================================== */}
        {/* 5. PARENT / GUARDIAN ACADEMIC ADVISORY                          */}
        {/* =============================================================== */}
        {report.parentAdvisoryNote && (
          <section className="bg-white rounded-2xl border border-indigo-200 shadow-xs overflow-hidden print:shadow-none print:border-slate-300">
            <div className="bg-indigo-50/90 border-b border-indigo-200/80 px-4 py-3 flex flex-wrap items-center justify-between gap-1.5">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-indigo-950 flex items-center gap-1.5">
                <BookOpen className="w-4 h-4 text-indigo-700" />
                {isKgReport ? 'Early Learning Home Advisory' : 'Parent / Guardian Academic Advisory'}
              </h3>
              {report.advisorySubtitle && (
                <span className="text-[10px] font-bold uppercase tracking-wide text-indigo-800 bg-white/80 border border-indigo-200 rounded-full px-2 py-0.5">
                  {report.advisorySubtitle}
                </span>
              )}
            </div>
            <div className="p-4 text-xs sm:text-sm text-slate-800 leading-relaxed whitespace-pre-line">
              {report.parentAdvisoryNote}
            </div>
          </section>
        )}

        {/* =============================================================== */}
        {/* 6. HOW TO READ THIS REPORT — GRADING KEY & AGGREGATE GUIDE      */}
        {/* =============================================================== */}
        <section className="bg-white rounded-2xl border border-slate-200 shadow-xs p-4 space-y-3 print:shadow-none print:border-slate-300">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
            <HelpCircle className="w-4 h-4 text-emerald-700" />
            {isKgReport ? 'Kindergarten Proficiency Key' : 'How to Read These Grades (Grading Key)'}
          </h3>

          {isKgReport ? (
            <div className="space-y-2">
              {KG_PROFICIENCY_SCALE.map((tier) => {
                const tStyle = getTierStyles(getGradeTier(tier.code));
                return (
                  <div
                    key={tier.code}
                    className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 flex items-start gap-2.5"
                  >
                    <span
                      className={`inline-flex items-center justify-center min-w-[44px] px-2 py-0.5 rounded-lg border text-xs font-extrabold shrink-0 ${tStyle.badge}`}
                    >
                      {tier.code}
                    </span>
                    <div className="min-w-0 text-xs">
                      <p className="font-extrabold text-slate-900">{tier.label}</p>
                      <p className="text-slate-600 mt-0.5 leading-snug">{tier.description}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <>
              <div className="overflow-hidden rounded-xl border border-slate-200">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-100 text-slate-700 font-extrabold uppercase text-[10px] border-b border-slate-200">
                      <th className="px-2.5 py-2 text-left">Score (%)</th>
                      <th className="px-2 py-2 text-center">Grade</th>
                      <th className="px-2.5 py-2 text-left">Official Remark</th>
                      <th className="px-2.5 py-2 text-left hidden sm:table-cell">Meaning</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {GES_GRADING_SCALE.map((row) => {
                      const tStyle = getTierStyles(row.tier);
                      const earned = learnerGradeSet.has(row.grade);
                      return (
                        <tr
                          key={row.grade}
                          className={earned ? 'bg-emerald-50/40' : 'bg-white'}
                        >
                          <td className="px-2.5 py-1.5 font-bold text-slate-800 tabular-nums whitespace-nowrap">
                            {row.range}
                          </td>
                          <td className="px-2 py-1.5 text-center">
                            <span
                              className={`inline-flex items-center justify-center min-w-[26px] px-1.5 py-0.5 rounded-md border text-[11px] font-extrabold ${tStyle.badge}`}
                            >
                              {row.grade}
                            </span>
                          </td>
                          <td className="px-2.5 py-1.5 font-bold text-slate-900">
                            {row.remark}
                            {earned && (
                              <span className="ml-1.5 text-[10px] font-bold text-emerald-700">
                                &bull; Your child
                              </span>
                            )}
                          </td>
                          <td className="px-2.5 py-1.5 text-slate-600 hidden sm:table-cell">
                            {row.summary}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* BECE Aggregate Bands Guide for JHS & Basic 9 Mock */}
              {isJhsReport && (
                <div className="pt-1 space-y-2">
                  <p className="text-xs font-extrabold text-slate-800">
                    Understanding BECE Aggregate (Best 6 Subjects — Lower is Better):
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    {BECE_AGGREGATE_BANDS.map((band) => {
                      const bStyle = getTierStyles(band.tier);
                      return (
                        <div
                          key={band.range}
                          className={`rounded-xl border px-3 py-2 text-xs ${bStyle.soft}`}
                        >
                          <p className="text-[10px] font-bold uppercase tracking-wide opacity-80">
                            Aggregate {band.range}
                          </p>
                          <p className="font-extrabold mt-0.5">{band.label}</p>
                          <p className="text-[11px] opacity-90 mt-0.5 leading-snug">{band.desc}</p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}
        </section>

        {/* =============================================================== */}
        {/* 7. OFFICIAL SIGNATORIES & PRIVACY FOOTER                        */}
        {/* =============================================================== */}
        <section className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden print:shadow-none print:border-slate-300">
          {hasSignatories && (
            <div className="p-4 grid grid-cols-1 sm:grid-cols-2 gap-3 border-b border-slate-100">
              {String(report.teacherName || '').trim() && (
                <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3.5 py-2.5">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    {isKgReport ? 'Facilitator' : isBeceMockReport ? 'Basic 9 Coordinator / Class Teacher' : 'Class Teacher'}
                  </p>
                  <p className="text-xs font-extrabold text-slate-900 uppercase mt-0.5">
                    {String(report.teacherName).trim().toUpperCase()}
                  </p>
                </div>
              )}
              {String(report.headTeacherName || '').trim() && (
                <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3.5 py-2.5">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    Headteacher
                  </p>
                  <p className="text-xs font-extrabold text-slate-900 uppercase mt-0.5">
                    {String(report.headTeacherName).trim().toUpperCase()}
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Bottom Save PDF Prompt for Parents Reaching the End */}
          <div className="px-4 py-3 bg-emerald-50/50 border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-2 print:hidden">
            <p className="text-xs font-semibold text-slate-700">
              Want to keep a permanent copy on your phone?
            </p>
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={isDownloadingPdf}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-bold transition"
            >
              {isDownloadingPdf ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>{isDownloadingPdf ? 'Generating PDF...' : 'Download Official PDF'}</span>
            </button>
          </div>

          <div className="px-4 py-3 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
            <span className="inline-flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              {validUntil
                ? `Verified mobile link valid until ${validUntil}`
                : `Active for ${PARENT_REPORT_TTL_DAYS} days`}
            </span>
            <span className="font-semibold text-slate-600">Madifor Technologies SBA Portal</span>
          </div>
        </section>
      </div>
    </div>
  );
}
