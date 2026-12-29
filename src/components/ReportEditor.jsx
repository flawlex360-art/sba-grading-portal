import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Save, Printer, User, Search, ChevronRight, FileCheck, Check, FileText, BookOpen, Download, Share2, X, ShieldCheck, ClipboardCheck } from 'lucide-react';
import toast from 'react-hot-toast';
import ReportCard from './ReportCard';
import ReportPaperPreview from './ReportPaperPreview';
import Term3PromotionSheetModal from './Term3PromotionSheetModal';
import { computeCumulativePromotion, resolveEffectiveParentAdvisory } from '../utils/calculations';
import { DEFAULT_PROMOTION_POLICY, buildTerm3PromotionOptions } from '../constants/promotionMap';
import {
  generateReportCardsPdf,
  buildReportPdfSummary,
} from '../utils/reportCardPdfGenerator';
import { canSharePdfFiles, shareOrDownloadPdf } from '../utils/mobilePdfShare';
import { useAndroidBackButton } from '../utils/mobileUxHelpers';
import {
  SCHOOL_LEVELS,
  KG_PROFICIENCY_SCALE,
  KG_SOCIAL_HABITS,
  getDefaultSubjectsListForLevel,
  resolveSchoolLevel,
} from '../constants/curriculum';
import {
  DEFAULT_CONDUCT,
  DEFAULT_INTEREST,
  DEFAULT_REMARKS,
  KG_CONDUCT,
  KG_INTEREST,
  KG_REMARKS,
  KG_CLASSES_DROPLIST,
  mergeDropListOptions,
} from '../constants/dropList';
import {
  DEFAULT_TIMES_OPEN,
  REPORT_PRINT_MODES,
  normalizeReportPrintMode,
  sanitizeWholeNumberInput,
} from '../utils/schoolDataHandlers';

const PRINT_MODE_STORAGE_KEY = 'reportCardPrintMode';

function loadSavedPrintMode() {
  try {
    return normalizeReportPrintMode(window?.localStorage?.getItem(PRINT_MODE_STORAGE_KEY));
  } catch {
    return REPORT_PRINT_MODES.BOTH;
  }
}

export default function ReportEditor({ 
  students, 
  metadata, 
  computedResults, 
  dropLists, 
  onSave, 
  onBatchSavePromotions = null,
  onPrintAll, 
  onPrintSingle, 
  teacherSubjects, 
  viewingTerm, 
  isReadOnly,
  readOnlyReason = null,
  isSubjectTeacherView = false,
  institution,
  termData
}) {
  const schoolLevel = resolveSchoolLevel(metadata?.classLevel, metadata?.level);
  const isKgMode = schoolLevel === SCHOOL_LEVELS.KG || computedResults.some((r) => r?.isKgResult);

  const [selectedStudent, setSelectedStudent] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [printPageMode, setPrintPageMode] = useState(loadSavedPrintMode);
  const [promoSheetOpen, setPromoSheetOpen] = useState(false);
  const [pdfModalOpen, setPdfModalOpen] = useState(false);
  const [pdfScope, setPdfScope] = useState('all'); // 'all' | 'single'
  const [pdfPageMode, setPdfPageMode] = useState(loadSavedPrintMode);
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
  const pdfLockRef = useRef(false);
  const pdfCooldownUntilRef = useRef(0);
  
  // Local form state
  const [attendance, setAttendance] = useState(0);
  const [conduct, setConduct] = useState('');
  const [interest, setInterest] = useState('');
  const [remarks, setRemarks] = useState('');
  const [promotedTo, setPromotedTo] = useState('');
  const [parentAdvisoryNote, setParentAdvisoryNote] = useState('');
  const [isAdvisoryCustomized, setIsAdvisoryCustomized] = useState(false);
  const [socialHabits, setSocialHabits] = useState({});
  const [isSaving, setIsSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);

  const getStudentAdvisoryInfo = (stu) => {
    if (!stu) {
      return {
        text: '',
        autoText: '',
        isCustomized: false,
        diagnosticSubtitle: '',
      };
    }
    const studentResult = computedResults.find((r) => r.sn === stu.sn);
    return resolveEffectiveParentAdvisory({
      student: stu,
      result: studentResult,
      metadata,
      teacherSubjects,
      viewingTerm,
      isKgMode,
    });
  };

  // Compute cumulative promotion / readiness transition map when viewing Term 3
  const promotionMap = useMemo(() => {
    if (viewingTerm !== 'Term 3' || !termData) return {};
    let activeSubjects = [];
    let subMap = {};
    if (teacherSubjects && teacherSubjects.length > 0) {
      activeSubjects = teacherSubjects.map(s => s.name);
      subMap = teacherSubjects.reduce((acc, sub) => { acc[sub.name] = sub.key || sub.name; return acc; }, {});
    } else {
      const defaults = getDefaultSubjectsListForLevel(schoolLevel, metadata?.classLevel);
      activeSubjects = defaults.map(s => s.name);
      subMap = defaults.reduce((acc, sub) => {
        acc[sub.name] = sub.key;
        return acc;
      }, {});
    }
    const list = computeCumulativePromotion(termData, students, activeSubjects, subMap, metadata.classLevel, {
      level: schoolLevel,
      policy: institution?.promotionPolicy || DEFAULT_PROMOTION_POLICY,
    });
    return list.reduce((acc, item) => {
      acc[item.sn] = item;
      return acc;
    }, {});
  }, [termData, students, teacherSubjects, metadata.classLevel, viewingTerm, schoolLevel, institution?.promotionPolicy]);

  // Set first student as default if none selected or if students list changed to another class/term
  useEffect(() => {
    if (students.length === 0) {
      setSelectedStudent(null);
      return;
    }
    const matching = selectedStudent
      ? students.find(s => s.sn === selectedStudent.sn && s.name === selectedStudent.name)
      : null;
    if (!matching) {
      handleSelectStudent(students[0]);
    }
  }, [students]);

  // Load student values into form
  const handleSelectStudent = (student) => {
    setSelectedStudent(student);
    setAttendance(student.attendance || 0);
    setConduct(student.conduct || '');
    setInterest(student.interest || '');
    setRemarks(student.remarks || '');

    // Auto-fill promotion on Term 3 if not already manually set
    if (viewingTerm === 'Term 3') {
      if (student.promotedTo && student.promotedTo.trim() !== '') {
        setPromotedTo(student.promotedTo);
      } else {
        const promo = promotionMap[student.sn];
        setPromotedTo(promo ? promo.autoPromotedTo : '');
      }
    } else {
      setPromotedTo(student.promotedTo || '');
    }

    setSocialHabits(
      student.socialHabits && typeof student.socialHabits === 'object'
        ? { ...student.socialHabits }
        : {}
    );

    // Auto-generate or load Parent Advisory Note without locking auto-generated notes as custom
    const advisoryInfo = getStudentAdvisoryInfo(student);
    setParentAdvisoryNote(advisoryInfo.text);
    setIsAdvisoryCustomized(advisoryInfo.isCustomized);
  };

  // Keep auto-suggested advisory note synced live whenever grades or class metadata update
  useEffect(() => {
    if (!selectedStudent || isAdvisoryCustomized) return;
    const info = getStudentAdvisoryInfo(selectedStudent);
    setParentAdvisoryNote((prev) => (prev === info.autoText ? prev : info.autoText));
  }, [computedResults, viewingTerm, isKgMode, selectedStudent, isAdvisoryCustomized]);

  const handleFormSubmit = (e) => {
    e.preventDefault();
  };

  const saveFormDirect = async (updatedFields = {}) => {
    if (!selectedStudent || isReadOnly) return;
    
    const maxAttendance = metadata.timesOpen || DEFAULT_TIMES_OPEN;
    
    // Always read attendance from the live local state — this is the source of truth.
    // If caller passes attendance explicitly (e.g. from onBlur), use that instead.
    const attendanceVal = updatedFields.hasOwnProperty('attendance')
      ? updatedFields.attendance
      : attendance;
    
    // Clamp attendance instead of blocking the whole save
    let parsedAttendance = parseInt(attendanceVal, 10);
    if (isNaN(parsedAttendance) || parsedAttendance < 0) parsedAttendance = 0;
    if (parsedAttendance > maxAttendance) parsedAttendance = maxAttendance;

    const currentAutoText = getStudentAdvisoryInfo(selectedStudent).autoText;
    const candidateNote = updatedFields.hasOwnProperty('parentAdvisoryNote')
      ? updatedFields.parentAdvisoryNote
      : parentAdvisoryNote;
    const trimmedCandidate = String(candidateNote || '').trim();
    const customFlag = updatedFields.hasOwnProperty('parentAdvisoryCustomized')
      ? Boolean(updatedFields.parentAdvisoryCustomized)
      : Boolean(
          isAdvisoryCustomized &&
            trimmedCandidate &&
            trimmedCandidate !== String(currentAutoText || '').trim()
        );

    const updatedStudent = {
      ...selectedStudent,
      attendance: parsedAttendance,
      conduct: updatedFields.hasOwnProperty('conduct') ? updatedFields.conduct : conduct,
      interest: updatedFields.hasOwnProperty('interest') ? updatedFields.interest : interest,
      remarks: updatedFields.hasOwnProperty('remarks') ? updatedFields.remarks : remarks,
      promotedTo: updatedFields.hasOwnProperty('promotedTo') ? updatedFields.promotedTo : promotedTo,
      parentAdvisoryNote: customFlag ? candidateNote : '',
      parentAdvisoryCustomized: customFlag,
      ...(isKgMode || updatedFields.hasOwnProperty('socialHabits')
        ? { socialHabits: updatedFields.hasOwnProperty('socialHabits') ? updatedFields.socialHabits : socialHabits }
        : {}),
    };
    
    await onSave(updatedStudent);
    setSelectedStudent(prev => prev?.sn === updatedStudent.sn ? updatedStudent : prev);
    // Sync local attendance state so next save also has the clamped value
    setAttendance(parsedAttendance);
    
    // Only show success toast when explicitly triggered (Save button)
    if (Object.keys(updatedFields).length === 0) {
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 2000);
    }
  };

  const handlePrevStudent = () => {
    if (!selectedStudent) return;
    const curIdx = students.findIndex(s => s.sn === selectedStudent.sn);
    if (curIdx > 0) {
      handleSelectStudent(students[curIdx - 1]);
    }
  };

  const handleNextStudent = () => {
    if (!selectedStudent) return;
    const curIdx = students.findIndex(s => s.sn === selectedStudent.sn);
    if (curIdx < students.length - 1) {
      handleSelectStudent(students[curIdx + 1]);
    }
  };

  const handleSelectPrintMode = (mode) => {
    const normalized = normalizeReportPrintMode(mode);
    setPrintPageMode(normalized);
    try {
      window?.localStorage?.setItem(PRINT_MODE_STORAGE_KEY, normalized);
    } catch {
      // Ignore storage quota / private-mode restrictions
    }
  };

  const handlePrintSingle = () => {
    if (selectedStudent) {
      onPrintSingle(selectedStudent, printPageMode, promotionMap);
    }
  };

  const handlePrintAll = () => {
    onPrintAll(printPageMode, promotionMap);
  };

  const handleOpenPdfModal = () => {
    if (isGeneratingPdf || pdfLockRef.current) return;
    if (!students || students.length === 0) {
      toast.error('No learners found to save as PDF.');
      return;
    }
    const now = Date.now();
    if (now < pdfCooldownUntilRef.current) {
      toast('PDF was just downloaded. Please wait a moment before downloading again.', {
        id: 'pdf-cooldown',
        duration: 2500,
      });
      return;
    }
    setPdfPageMode(printPageMode);
    setPdfScope(students.length === 1 && selectedStudent ? 'single' : 'all');
    setPdfModalOpen(true);
  };

  const handleConfirmPdfDownload = async ({ share = false } = {}) => {
    if (pdfLockRef.current || isGeneratingPdf) return;
    const now = Date.now();
    if (!share && now < pdfCooldownUntilRef.current) {
      toast('PDF already downloaded. Wait a moment before downloading again.', {
        id: 'pdf-cooldown',
        duration: 2500,
      });
      return;
    }

    // Merge live form edits for the currently selected learner so the PDF matches the preview 100%
    const liveMergedStudents = (students || []).map((s) =>
      previewStudent && s.sn === previewStudent.sn ? previewStudent : s
    );
    const summary = buildReportPdfSummary({
      students: liveMergedStudents,
      scope: pdfScope,
      selectedStudent: previewStudent || selectedStudent,
      pageMode: pdfPageMode,
      schoolName: institution?.schoolName || metadata?.schoolName || 'School',
      classLevel: metadata?.classLevel || 'Class',
      viewingTerm,
    });

    if (summary.learnerCount === 0) {
      toast.error('No learners selected for PDF download.');
      return;
    }

    pdfLockRef.current = true;
    setIsGeneratingPdf(true);
    const toastId = toast.loading(
      `Preparing PDF (${summary.learnerCount} ${summary.learnerCount === 1 ? 'learner' : 'learners'}, ${summary.totalPages} ${summary.totalPages === 1 ? 'page' : 'pages'})...`
    );

    try {
      handleSelectPrintMode(pdfPageMode);
      const result = await generateReportCardsPdf({
        students: summary.targetStudents,
        metadata,
        calculatedScores: computedResults,
        teacherSubjects,
        viewingTerm,
        institution,
        pageMode: summary.pageMode,
        promotionMap,
        download: !share,
        filename: summary.filename,
      });

      pdfCooldownUntilRef.current = Date.now() + 3000;
      setPdfModalOpen(false);

      if (share) {
        toast.dismiss(toastId);
        const shareRes = await shareOrDownloadPdf({
          pdf: result.pdf,
          filename: result.filename,
          title: `${metadata?.classLevel || 'Class'} Report Cards (${viewingTerm})`,
          text: `${institution?.schoolName || metadata?.schoolName || ''} — ${metadata?.classLevel || 'Class'} ${viewingTerm} Report Cards`,
        });
        if (shareRes.outcome === 'shared') {
          toast.success(`Shared ${result.filename}`);
        } else if (shareRes.outcome === 'downloaded') {
          toast.success(`Saved ${result.filename} (${result.pageCount} pages)`);
        }
      } else {
        toast.success(`Saved ${result.filename} (${result.pageCount} pages)`, {
          id: toastId,
          duration: 5000,
        });
      }
    } catch (err) {
      console.error('PDF generation failed:', err);
      toast.error(err?.message || 'Failed to generate PDF. Please try again.', { id: toastId });
    } finally {
      pdfLockRef.current = false;
      setIsGeneratingPdf(false);
    }
  };

  useAndroidBackButton(pdfModalOpen, () => {
    if (!isGeneratingPdf) setPdfModalOpen(false);
  });
  const supportsNativeShare = useMemo(() => canSharePdfFiles(), []);

  // Filter students based on search query
  const filteredStudents = students.filter(s =>
    s.name.toLowerCase().includes(searchQuery.toLowerCase())
  );

  // Live preview student state
  const previewStudent = selectedStudent ? {
    ...selectedStudent,
    attendance: parseInt(attendance, 10) || 0,
    conduct,
    interest,
    remarks: remarks,
    promotedTo,
    parentAdvisoryNote: isAdvisoryCustomized ? parentAdvisoryNote : '',
    parentAdvisoryCustomized: isAdvisoryCustomized,
    ...(isKgMode ? { socialHabits } : {}),
  } : null;

  const effectiveConductList = mergeDropListOptions(
    dropLists?.conduct,
    isKgMode ? KG_CONDUCT : DEFAULT_CONDUCT
  );
  const effectiveInterestList = mergeDropListOptions(
    dropLists?.interest,
    isKgMode ? KG_INTEREST : DEFAULT_INTEREST
  );
  const effectiveRemarksList = mergeDropListOptions(
    dropLists?.remarks,
    isKgMode ? KG_REMARKS : DEFAULT_REMARKS,
    dropLists?.remark
  );
  const effectiveClassOptions = useMemo(
    () =>
      buildTerm3PromotionOptions(
        metadata?.classLevel,
        Array.isArray(dropLists?.classes) && dropLists.classes.length > 0
          ? dropLists.classes
          : isKgMode
            ? KG_CLASSES_DROPLIST
            : ['BS. 1', 'BS. 2', 'BS. 3', 'BS. 4', 'BS. 5', 'BS. 6', 'BS. 7', 'BS. 8', 'BS. 9'],
        isKgMode
      ),
    [metadata?.classLevel, dropLists?.classes, isKgMode]
  );

  const handleBatchPromotionsConfirm = async (promotedToBySn) => {
    if (typeof onBatchSavePromotions !== 'function') return false;
    const ok = await onBatchSavePromotions(promotedToBySn);
    if (ok !== false && selectedStudent && Object.prototype.hasOwnProperty.call(promotedToBySn, selectedStudent.sn)) {
      const nextVal = promotedToBySn[selectedStudent.sn];
      setPromotedTo(nextVal);
      setSelectedStudent((prev) => (prev ? { ...prev, promotedTo: nextVal } : prev));
    }
    return ok;
  };

  const handleToggleSocialHabit = (habitId, code) => {
    const nextHabits = { ...socialHabits };
    if (nextHabits[habitId] === code) {
      delete nextHabits[habitId];
    } else {
      nextHabits[habitId] = code;
    }
    setSocialHabits(nextHabits);
    saveFormDirect({ socialHabits: nextHabits, attendance });
  };

  return (
    <div className="space-y-6">
      
      {/* Top Action Bar: Print Mode Toggle + Print All or Subject Teacher Read-Only Banner */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 p-4 glass-card no-print">
        <div>
          <h2 className="text-xs font-bold uppercase tracking-wider text-zinc-500">
            {isSubjectTeacherView ? "Learner Report Card Preview (Read-Only)" : "Report Card Batch Manager"}
          </h2>
          <p className="text-[10px] text-zinc-400">
            {isSubjectTeacherView
              ? "Subject Teacher View — You can browse learners and preview their full report cards here. Remarks and attendance are managed by the Form Master."
              : printPageMode === REPORT_PRINT_MODES.FIRST_ONLY
                ? "Page 1 Only (1 sheet per learner) — prints results, attendance, conduct, remarks & signatures without Page 2."
                : "Front & Back (2 pages per learner) — select 'Print on both sides (Flip on long edge)' in the print dialog for duplex printing."}
          </p>
        </div>
        {isSubjectTeacherView ? (
          <div className="flex items-center gap-2">
            <span className="bg-amber-100 dark:bg-amber-900/30 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700/60 px-3 py-1.5 rounded-lg text-[11px] font-bold">
              View-Only Mode
            </span>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2.5">
            {/* Print Layout Switch: Front & Back vs Page 1 Only */}
            <div
              role="group"
              aria-label="Report card print pages"
              className="inline-flex items-center rounded-lg bg-zinc-100 dark:bg-zinc-900 p-0.5 border border-zinc-200 dark:border-zinc-800"
            >
              <button
                type="button"
                aria-pressed={printPageMode === REPORT_PRINT_MODES.BOTH}
                onClick={() => handleSelectPrintMode(REPORT_PRINT_MODES.BOTH)}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-all ${
                  printPageMode === REPORT_PRINT_MODES.BOTH
                    ? 'bg-white dark:bg-zinc-800 text-emerald-ink dark:text-emerald-400 shadow-sm'
                    : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
                }`}
                title="Include Page 1 and Page 2 (ready for Front & Back / two-sided printing)"
              >
                <BookOpen className="w-3.5 h-3.5" />
                Front &amp; Back
              </button>
              <button
                type="button"
                aria-pressed={printPageMode === REPORT_PRINT_MODES.FIRST_ONLY}
                onClick={() => handleSelectPrintMode(REPORT_PRINT_MODES.FIRST_ONLY)}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-all ${
                  printPageMode === REPORT_PRINT_MODES.FIRST_ONLY
                    ? 'bg-white dark:bg-zinc-800 text-blue-600 dark:text-blue-400 shadow-sm'
                    : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
                }`}
                title="Print only Page 1 (1 sheet per learner, omitting Page 2)"
              >
                <FileText className="w-3.5 h-3.5" />
                Page 1 Only
              </button>
            </div>

            {viewingTerm === 'Term 3' && !isReadOnly && typeof onBatchSavePromotions === 'function' && students.length > 0 && (
              <button
                type="button"
                onClick={() => setPromoSheetOpen(true)}
                className="bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-300/80 dark:border-amber-800 rounded-lg px-3.5 py-2 text-xs font-bold flex items-center gap-1.5 transition-colors shadow-sm"
                title="Review all learners and mark any repeats on one screen"
              >
                <ClipboardCheck className="w-3.5 h-3.5" />
                Promotion Sheet
              </button>
            )}
            <button
              type="button"
              onClick={handleOpenPdfModal}
              disabled={isGeneratingPdf || !students || students.length === 0}
              className="bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-lg px-4 py-2 text-xs font-semibold flex items-center gap-1.5 transition-colors shadow-sm"
              title="Download crisp PDF directly onto your phone or computer (Front & Back or Page 1 Only)"
            >
              <Download className="w-3.5 h-3.5" />
              {isGeneratingPdf ? 'Saving PDF...' : 'Save as PDF'}
            </button>
            {selectedStudent && (
              <button
                type="button"
                onClick={handlePrintSingle}
                className="bg-blue-600 hover:bg-blue-700 text-white rounded-lg px-4 py-2 text-xs font-semibold flex items-center gap-1.5 transition-colors shadow-sm"
              >
                <Printer className="w-3.5 h-3.5" />
                Print Current Report
              </button>
            )}
            <button
              type="button"
              onClick={handlePrintAll}
              className="bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg px-4 py-2 text-xs font-semibold flex items-center gap-1.5 transition-colors shadow-sm"
            >
              <Printer className="w-3.5 h-3.5" />
              Print All Report Cards
            </button>
          </div>
        )}
      </div>
      
      {/* 2-Column Split Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        
        {/* Left 5 Columns: Roster selection & direct editor form */}
        <div className="lg:col-span-5 space-y-4 no-print min-w-0 w-full">
          
          {/* Student Selector Card */}
          <div className="glass-card p-4">
            <div className="flex items-center gap-2 mb-3">
              <Search className="w-4 h-4 text-zinc-400" />
              <input
                type="text"
                placeholder="Search students..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full bg-white dark:bg-[#09090b] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>
            
            <div className={`${isReadOnly ? 'max-h-[calc(100vh-250px)]' : 'max-h-[160px]'} overflow-y-auto custom-scrollbar divide-y divide-zinc-100 dark:divide-zinc-800/40 border border-zinc-200 dark:border-zinc-800 rounded-lg`}>
              {filteredStudents.map(s => {
                const isCurrent = selectedStudent && selectedStudent.sn === s.sn;
                return (
                  <button
                    key={s.sn}
                    onClick={() => handleSelectStudent(s)}
                    className={`w-full flex items-center justify-between p-2.5 text-left text-xs font-semibold transition-colors ${
                      isCurrent 
                        ? 'bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400' 
                        : 'hover:bg-zinc-50 dark:hover:bg-zinc-900/30 text-zinc-700 dark:text-zinc-300'
                    }`}
                  >
                    <div className="flex items-center gap-2 truncate">
                      <User className={`w-3.5 h-3.5 ${isCurrent ? 'text-blue-500' : 'text-zinc-400'}`} />
                      <span className="truncate">{s.name}</span>
                    </div>
                    <ChevronRight className="w-3.5 h-3.5 flex-shrink-0 opacity-50" />
                  </button>
                );
              })}
              {filteredStudents.length === 0 && (
                <div className="text-center py-6 text-zinc-400 text-xs">
                  No students match your search.
                </div>
              )}
            </div>
          </div>
        
          {/* Locked / Archived notice when editing is disabled */}
          {selectedStudent && isReadOnly && !isSubjectTeacherView && (
            <div className={`glass-card p-4 border text-xs font-semibold ${
              readOnlyReason === 'locked'
                ? 'bg-rose-50/80 dark:bg-rose-950/30 border-rose-200 dark:border-rose-900 text-rose-800 dark:text-rose-200'
                : 'bg-amber-50/80 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-200'
            }`}>
              {readOnlyReason === 'locked'
                ? 'This term is locked by the Headteacher. You can still preview, print, and download official report cards.'
                : 'This is a completed/archived term (read-only). You can still preview, print, and download official report cards.'}
            </div>
          )}

          {/* Direct Input Card */}
          {selectedStudent && !isReadOnly && (
            <div className="glass-card p-6 space-y-4">
              <div className="flex items-center gap-2 border-b border-zinc-200 dark:border-zinc-800 pb-3 mb-4">
                <FileCheck className="w-5 h-5 text-indigo-500" />
                <div>
                  <h3 className="text-sm font-bold" title={selectedStudent.name}>
                    Edit Report: {selectedStudent.name}
                  </h3>
                  <p className="text-[10px] text-zinc-400">S/N: {selectedStudent.sn}</p>
                </div>
              </div>

              <form onSubmit={handleFormSubmit} className="space-y-4 text-xs font-semibold">
                <fieldset disabled={isReadOnly} className="space-y-4 text-xs font-semibold">
                  <div className={viewingTerm === 'Term 3' ? "grid grid-cols-2 gap-4" : "grid grid-cols-1 gap-4"}>
                    <div>
                      <label className="block text-[10px] text-zinc-500 dark:text-zinc-400 mb-1.5">
                        ATTENDANCE (Max: {metadata.timesOpen || DEFAULT_TIMES_OPEN})
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        value={attendance}
                        onFocus={(e) => e.target.select()}
                        onChange={(e) => {
                          const clean = sanitizeWholeNumberInput(e.target.value);
                          const maxDays = Number(metadata.timesOpen) || DEFAULT_TIMES_OPEN;
                          if (clean !== '' && parseInt(clean, 10) > maxDays) return;
                          setAttendance(clean);
                        }}
                        onBlur={(e) => saveFormDirect({ attendance: sanitizeWholeNumberInput(e.target.value) })}
                        placeholder="0"
                        className="w-full bg-white dark:bg-[#09090b] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-blue-500 font-mono"
                      />
                    </div>
                    {viewingTerm === 'Term 3' && (
                      <div>
                        <div className="flex items-center justify-between mb-1.5">
                          <label className="block text-[10px] text-zinc-500 dark:text-zinc-400">
                            {isKgMode ? 'TRANSITION TO' : 'PROMOTED TO'}
                          </label>
                          {promotionMap[selectedStudent?.sn] && (isKgMode || promotionMap[selectedStudent?.sn].annualScore !== null) && (
                            <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${
                              (isKgMode ? promotionMap[selectedStudent?.sn].passed : promotionMap[selectedStudent?.sn].meetsPassMark !== false)
                                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300' 
                                : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                            }`}>
                              {isKgMode
                                ? (promotionMap[selectedStudent?.sn].readinessStatus || 'Ready to Transition')
                                : `Avg: ${promotionMap[selectedStudent?.sn].annualScore}%${promotionMap[selectedStudent?.sn].weightLabel ? ` (${promotionMap[selectedStudent?.sn].weightLabel})` : ''}`}
                            </span>
                          )}
                        </div>
                        <select
                          value={promotedTo}
                          onChange={(e) => {
                            const val = e.target.value;
                            setPromotedTo(val);
                            saveFormDirect({ promotedTo: val, attendance });
                          }}
                          className="w-full bg-white dark:bg-[#09090b] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-xs focus:outline-none focus:ring-1 focus:ring-blue-500"
                        >
                          <option value="">-- None --</option>
                          {promotionMap[selectedStudent?.sn]?.autoPromotedTo && (
                            <option value={promotionMap[selectedStudent?.sn].autoPromotedTo}>
                              ★ {promotionMap[selectedStudent?.sn].autoPromotedTo} (Recommended)
                            </option>
                          )}
                          {effectiveClassOptions
                            .filter((opt) => opt !== promotionMap[selectedStudent?.sn]?.autoPromotedTo)
                            .map((opt, idx) => (
                              <option key={idx} value={opt}>{opt}</option>
                            ))}
                        </select>
                      </div>
                    )}
                  </div>

                  {isKgMode && (
                    <div className="bg-zinc-50 dark:bg-zinc-900/40 border border-zinc-200 dark:border-zinc-800 rounded-xl p-3 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                          Personal &amp; Social Habits Checklist
                        </span>
                        <span className="text-[9px] text-zinc-400">IND / DEV / EMG / NYS</span>
                      </div>
                      <div className="space-y-1.5">
                        {KG_SOCIAL_HABITS.map((habit) => (
                          <div
                            key={habit.id}
                            className="flex items-center justify-between gap-2 bg-white dark:bg-[#09090b] border border-zinc-200 dark:border-zinc-800/80 rounded-lg px-2.5 py-1.5"
                          >
                            <span className="text-[11px] font-medium text-zinc-700 dark:text-zinc-300 leading-tight">
                              {habit.label}
                            </span>
                            <div className="flex items-center gap-1 shrink-0">
                              {KG_PROFICIENCY_SCALE.map((tier) => {
                                const active = socialHabits?.[habit.id] === tier.code;
                                return (
                                  <button
                                    key={tier.code}
                                    type="button"
                                    onClick={() => handleToggleSocialHabit(habit.id, tier.code)}
                                    title={tier.label}
                                    className={`px-1.5 py-0.5 rounded text-[9px] font-extrabold border transition-colors ${
                                      active
                                        ? 'bg-emerald-600 text-white border-emerald-600'
                                        : 'border-zinc-200 dark:border-zinc-800 text-zinc-500 hover:border-emerald-400'
                                    }`}
                                  >
                                    {tier.code}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-[10px] text-zinc-500 dark:text-zinc-400 mb-1.5">CONDUCT REMARKS</label>
                      <select
                        value={conduct}
                        onChange={(e) => {
                          const val = e.target.value;
                          setConduct(val);
                          saveFormDirect({ conduct: val, attendance });
                        }}
                        className="w-full bg-white dark:bg-[#09090b] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-xs focus:outline-none focus:ring-1 focus:ring-blue-500"
                      >
                        <option value="">-- Select Conduct --</option>
                        {effectiveConductList.map((opt, idx) => (
                          <option key={idx} value={opt}>{opt}</option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={conduct}
                        onChange={(e) => setConduct(e.target.value)}
                        onBlur={(e) => saveFormDirect({ conduct: e.target.value, attendance })}
                        placeholder="Or type custom conduct..."
                        className="w-full mt-1.5 bg-white dark:bg-[#09090b] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-xs focus:outline-none focus:ring-1 focus:ring-blue-500"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] text-zinc-500 dark:text-zinc-400 mb-1.5">INTEREST ACTIVITIES</label>
                      <select
                        value={interest}
                        onChange={(e) => {
                          const val = e.target.value;
                          setInterest(val);
                          saveFormDirect({ interest: val, attendance });
                        }}
                        className="w-full bg-white dark:bg-[#09090b] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-xs focus:outline-none focus:ring-1 focus:ring-blue-500"
                      >
                        <option value="">-- Select Interest --</option>
                        {effectiveInterestList.map((opt, idx) => (
                          <option key={idx} value={opt}>{opt}</option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={interest}
                        onChange={(e) => setInterest(e.target.value)}
                        onBlur={(e) => saveFormDirect({ interest: e.target.value, attendance })}
                        placeholder="Or type custom interest..."
                        className="w-full mt-1.5 bg-white dark:bg-[#09090b] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-xs focus:outline-none focus:ring-1 focus:ring-blue-500"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[10px] text-zinc-500 dark:text-zinc-400 mb-1.5">
                      {isKgMode ? "FACILITATOR'S REMARKS" : "CLASS TEACHER'S REMARKS"}
                    </label>
                    <select
                      value={remarks}
                      onChange={(e) => {
                        const val = e.target.value;
                        setRemarks(val);
                        saveFormDirect({ remarks: val, attendance });
                      }}
                      className="w-full bg-white dark:bg-[#09090b] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-xs focus:outline-none focus:ring-1 focus:ring-blue-500"
                    >
                      <option value="">-- Select Remarks --</option>
                      {effectiveRemarksList.map((opt, idx) => (
                        <option key={idx} value={opt}>{opt}</option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={remarks}
                      onChange={(e) => setRemarks(e.target.value)}
                      onBlur={(e) => saveFormDirect({ remarks: e.target.value, attendance })}
                      placeholder="Or type custom remarks..."
                      className="w-full mt-1.5 bg-white dark:bg-[#09090b] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-xs focus:outline-none focus:ring-1 focus:ring-blue-500"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1.5 flex-wrap">
                      <div className="flex items-center gap-1.5">
                        <label className="block text-[10px] text-zinc-500 dark:text-zinc-400">
                          {isKgMode ? 'EARLY LEARNING HOME ADVISORY (PAGE 2)' : 'PARENT ADVISORY NOTE (PAGE 2)'}
                        </label>
                        {isAdvisoryCustomized ? (
                          <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                            Custom Edited
                          </span>
                        ) : (
                          <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800">
                            Auto-Synced
                          </span>
                        )}
                      </div>
                      {(isAdvisoryCustomized ||
                        parentAdvisoryNote.trim() !== getStudentAdvisoryInfo(selectedStudent).autoText.trim()) && (
                        <button
                          type="button"
                          onClick={() => {
                            const autoNow = getStudentAdvisoryInfo(selectedStudent).autoText;
                            setParentAdvisoryNote(autoNow);
                            setIsAdvisoryCustomized(false);
                            saveFormDirect({
                              parentAdvisoryNote: '',
                              parentAdvisoryCustomized: false,
                              attendance,
                            });
                          }}
                          className="text-[9px] text-blue-500 hover:text-blue-600 font-semibold"
                        >
                          Reset to Auto-Suggested Note
                        </button>
                      )}
                    </div>
                    <textarea
                      rows={4}
                      value={parentAdvisoryNote}
                      onChange={(e) => {
                        const val = e.target.value;
                        const autoNow = getStudentAdvisoryInfo(selectedStudent).autoText;
                        const nextCustom = Boolean(val.trim() && val.trim() !== autoNow.trim());
                        setParentAdvisoryNote(val);
                        setIsAdvisoryCustomized(nextCustom);
                      }}
                      onBlur={(e) => {
                        const val = e.target.value;
                        const autoNow = getStudentAdvisoryInfo(selectedStudent).autoText;
                        const nextCustom = Boolean(val.trim() && val.trim() !== autoNow.trim());
                        if (!val.trim()) {
                          setParentAdvisoryNote(autoNow);
                          setIsAdvisoryCustomized(false);
                          saveFormDirect({
                            parentAdvisoryNote: '',
                            parentAdvisoryCustomized: false,
                            attendance,
                          });
                        } else {
                          setIsAdvisoryCustomized(nextCustom);
                          saveFormDirect({
                            parentAdvisoryNote: nextCustom ? val : '',
                            parentAdvisoryCustomized: nextCustom,
                            attendance,
                          });
                        }
                      }}
                      placeholder={
                        isKgMode
                          ? "Auto-generated early learning home play advice will appear here..."
                          : "Auto-generated parent advisory note for English, Maths, and Science will appear here..."
                      }
                      className="w-full bg-white dark:bg-[#09090b] border border-zinc-200 dark:border-zinc-800 rounded-lg p-2.5 text-xs focus:outline-none focus:ring-1 focus:ring-blue-500 font-sans leading-relaxed"
                    />
                    <p className="text-[9px] text-zinc-400 mt-1">
                      {isKgMode
                        ? "Auto-updates from recorded KG learning milestones and social habits unless custom-edited."
                        : "Automatically diagnoses English Language, Mathematics, and Science (including SBA vs. Exam trends) from live marks unless custom-edited."}
                    </p>
                  </div>

                  <div className="flex gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => saveFormDirect()}
                      disabled={saveSuccess}
                      className={`flex-1 text-white rounded-lg px-3 py-2 text-xs font-semibold flex items-center justify-center gap-1.5 transition-all shadow-sm ${
                        saveSuccess
                          ? 'bg-emerald-500 hover:bg-emerald-600'
                          : 'bg-emerald-ink hover:bg-emerald-900'
                      } disabled:opacity-50`}
                    >
                      {saveSuccess ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          Saved!
                        </>
                      ) : (
                        <>
                          <Save className="w-3.5 h-3.5" />
                          Save Report
                        </>
                      )}
                    </button>
                  </div>
                </fieldset>

                <div className="flex justify-between items-center pt-3 border-t border-zinc-100 dark:border-zinc-800 mt-2 select-none">
                  <button
                    type="button"
                    onClick={handlePrevStudent}
                    disabled={students.findIndex(s => s.sn === selectedStudent.sn) <= 0}
                    className="bg-transparent hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 rounded-lg px-3 py-1.5 text-xs font-semibold border border-zinc-200 dark:border-zinc-800 disabled:opacity-30 transition-colors flex items-center gap-1"
                  >
                    ← Prev Student
                  </button>
                  <span className="text-[10px] text-zinc-400 font-bold font-mono">
                    {students.findIndex(s => s.sn === selectedStudent.sn) + 1} / {students.length}
                  </span>
                  <button
                    type="button"
                    onClick={handleNextStudent}
                    disabled={students.findIndex(s => s.sn === selectedStudent.sn) >= students.length - 1}
                    className="bg-transparent hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 rounded-lg px-3 py-1.5 text-xs font-semibold border border-zinc-200 dark:border-zinc-800 disabled:opacity-30 transition-colors flex items-center gap-1"
                  >
                    Next Student →
                  </button>
                </div>
              </form>
            </div>
          )}
</div>

        {/* Right 7 Columns: Direct Input Card & Live HTML Report Card Preview */}
        <div className="lg:col-span-7 flex flex-col justify-start gap-6 no-print min-w-0 w-full">
          {previewStudent ? (
            <ReportPaperPreview>
              <ReportCard
                student={previewStudent}
                metadata={metadata}
                calculatedScores={computedResults}
                teacherSubjects={teacherSubjects}
                viewingTerm={viewingTerm}
                institution={institution}
                pageMode={isSubjectTeacherView ? REPORT_PRINT_MODES.BOTH : printPageMode}
                autoPromotedTo={promotionMap[previewStudent?.sn]?.autoPromotedTo || ''}
              />
            </ReportPaperPreview>
          ) : (
            <div className="glass-card p-12 text-center text-zinc-400 no-print">
              Select a student to edit and preview report card.
            </div>
          )}
        </div>

      </div>

      {/* Save as PDF Verification Modal (prevents accidental or repeated downloads) */}
      {pdfModalOpen && (() => {
        const modalSummary = buildReportPdfSummary({
          students,
          scope: pdfScope,
          selectedStudent: previewStudent || selectedStudent,
          pageMode: pdfPageMode,
          schoolName: institution?.schoolName || metadata?.schoolName || 'School',
          classLevel: metadata?.classLevel || 'Class',
          viewingTerm,
        });
        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 no-print"
            onClick={() => !isGeneratingPdf && setPdfModalOpen(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="save-pdf-modal-title"
              className="w-full max-w-md modal-max-h overflow-y-auto bg-white dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800 shadow-2xl p-5 sm:p-6 space-y-5"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header */}
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <div className="p-2 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 shrink-0">
                    <Download className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 id="save-pdf-modal-title" className="text-sm font-bold text-zinc-900 dark:text-white">
                      Save Report Cards as PDF
                    </h3>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                      Confirm your layout below to download a crisp, properly paginated PDF directly to your device.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={isGeneratingPdf}
                  onClick={() => setPdfModalOpen(false)}
                  className="p-1 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-40"
                  aria-label="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Step 1: Scope */}
              <div className="space-y-2">
                <span className="block text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  1. Select learners
                </span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={isGeneratingPdf}
                    onClick={() => setPdfScope('all')}
                    className={`p-3 rounded-xl border text-left transition-all ${
                      pdfScope === 'all'
                        ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/40 text-indigo-900 dark:text-indigo-200'
                        : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950/40 text-zinc-700 dark:text-zinc-300 hover:border-zinc-400'
                    }`}
                  >
                    <div className="text-xs font-bold">All Learners</div>
                    <div className="text-[11px] opacity-75 mt-0.5">
                      {students.length} {students.length === 1 ? 'learner' : 'learners'}
                    </div>
                  </button>
                  <button
                    type="button"
                    disabled={isGeneratingPdf || !selectedStudent}
                    onClick={() => setPdfScope('single')}
                    className={`p-3 rounded-xl border text-left transition-all disabled:opacity-40 ${
                      pdfScope === 'single'
                        ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/40 text-indigo-900 dark:text-indigo-200'
                        : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950/40 text-zinc-700 dark:text-zinc-300 hover:border-zinc-400'
                    }`}
                  >
                    <div className="text-xs font-bold">Current Learner</div>
                    <div className="text-[11px] opacity-75 mt-0.5 truncate">
                      {selectedStudent?.name || 'None selected'}
                    </div>
                  </button>
                </div>
              </div>

              {/* Step 2: Page Layout */}
              <div className="space-y-2">
                <span className="block text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  2. Select page layout
                </span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={isGeneratingPdf}
                    onClick={() => setPdfPageMode(REPORT_PRINT_MODES.BOTH)}
                    className={`p-3 rounded-xl border text-left transition-all ${
                      pdfPageMode === REPORT_PRINT_MODES.BOTH
                        ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200'
                        : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950/40 text-zinc-700 dark:text-zinc-300 hover:border-zinc-400'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-xs font-bold">
                      <BookOpen className="w-3.5 h-3.5 shrink-0" />
                      Front &amp; Back
                    </div>
                    <div className="text-[11px] opacity-75 mt-0.5">2 pages per learner</div>
                  </button>
                  <button
                    type="button"
                    disabled={isGeneratingPdf}
                    onClick={() => setPdfPageMode(REPORT_PRINT_MODES.FIRST_ONLY)}
                    className={`p-3 rounded-xl border text-left transition-all ${
                      pdfPageMode === REPORT_PRINT_MODES.FIRST_ONLY
                        ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/40 text-blue-900 dark:text-blue-200'
                        : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950/40 text-zinc-700 dark:text-zinc-300 hover:border-zinc-400'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-xs font-bold">
                      <FileText className="w-3.5 h-3.5 shrink-0" />
                      Page 1 Only
                    </div>
                    <div className="text-[11px] opacity-75 mt-0.5">1 page per learner</div>
                  </button>
                </div>
              </div>

              {/* Verification Summary */}
              <div className="rounded-xl bg-zinc-50 dark:bg-zinc-950/70 border border-zinc-200 dark:border-zinc-800 p-3.5 space-y-1.5 text-xs">
                <div className="flex items-center gap-1.5 font-semibold text-zinc-800 dark:text-zinc-200">
                  <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>Download Verification</span>
                </div>
                <div className="text-[11px] text-zinc-600 dark:text-zinc-400 space-y-0.5">
                  <div>
                    <strong>{metadata?.classLevel || 'Class'}</strong> · {viewingTerm} ·{' '}
                    <strong>{modalSummary.learnerCount}</strong>{' '}
                    {modalSummary.learnerCount === 1 ? 'learner' : 'learners'} ·{' '}
                    <strong>{modalSummary.totalPages}</strong>{' '}
                    {modalSummary.totalPages === 1 ? 'page' : 'pages'} (A4)
                  </div>
                  <div className="font-mono text-[10px] text-zinc-500 dark:text-zinc-400 truncate" title={modalSummary.filename}>
                    File: {modalSummary.filename}
                  </div>
                </div>
              </div>

              {/* Actions */}
              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={isGeneratingPdf}
                  onClick={() => setPdfModalOpen(false)}
                  className="px-3.5 py-2 rounded-lg text-xs font-semibold border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-50"
                >
                  Cancel
                </button>
                {supportsNativeShare && (
                  <button
                    type="button"
                    disabled={isGeneratingPdf || modalSummary.learnerCount === 0}
                    onClick={() => handleConfirmPdfDownload({ share: true })}
                    className="px-3.5 py-2 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    Share PDF
                  </button>
                )}
                <button
                  type="button"
                  disabled={isGeneratingPdf || modalSummary.learnerCount === 0}
                  onClick={() => handleConfirmPdfDownload({ share: false })}
                  className="px-4 py-2 rounded-lg text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm flex items-center gap-1.5 disabled:opacity-50"
                >
                  {isGeneratingPdf ? (
                    <>
                      <span className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                      Generating PDF...
                    </>
                  ) : (
                    <>
                      <Download className="w-3.5 h-3.5" />
                      Download PDF
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
      {/* Term 3 One-Screen Promotion Sheet Modal */}
      {viewingTerm === 'Term 3' && !isReadOnly && typeof onBatchSavePromotions === 'function' && (
        <Term3PromotionSheetModal
          isOpen={promoSheetOpen}
          onClose={() => setPromoSheetOpen(false)}
          students={students}
          promotionMap={promotionMap}
          classLevel={metadata?.classLevel || ''}
          isKgMode={isKgMode}
          onSaveBatchPromotions={handleBatchPromotionsConfirm}
        />
      )}
    </div>
  );
}
