import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Save, FileSpreadsheet, Check, Lock, AlertTriangle, CloudOff, Loader2, UserX } from 'lucide-react';
import toast from 'react-hot-toast';
import { getOrdinalSuffix, calculateStudentSubjectScores } from '../utils/calculations';
import ExamAbsenteesModal from './ExamAbsenteesModal';
import { useDisablePullToRefresh } from '../utils/mobileUxHelpers';
import { useStickyTableHeader } from '../utils/useStickyTableHeader';
import {
  getNextCellOnKeyDown,
  getCellInputKey,
  buildGradebookContextSignature,
  shouldSyncGradesFromStore,
  formatGradesForSave,
  validateGradebookScoreInput,
  isExamAbsentValue,
} from '../utils/gradebookNavigation';

const EMPTY_GRADES_STORE = {};

const DEFAULT_JHS_TABS = [
  { name: "English Language", key: "ENG. LANG." },
  { name: "Mathematics", key: "MATHS" },
  { name: "Science", key: "SCIENCE" },
  { name: "Career Technology", key: "C. TECH" },
  { name: "Social Studies", key: "SOCIAL" },
  { name: "Computing", key: "COMPUTING" },
  { name: "Religious and Moral Education", key: "RME" },
  { name: "Ghanaian Language", key: "GH. LANG." },
  { name: "Creative Arts & Design", key: "C. ARTS" }
];

export default function Gradebook({
  students,
  gradesStore,
  initialGrades,
  onSave,
  onSaveMultipleSubjects,
  isSubjectTeacherMode = false,
  teacherSubjects,
  initialSubjectKey = '',
  onSubjectChange = null,
  isReadOnly,
  readOnlyReason = null,
}) {
  const SUBJECT_TABS = teacherSubjects && teacherSubjects.length > 0 ? teacherSubjects : DEFAULT_JHS_TABS;
  const resolvedGradesStore = gradesStore ?? initialGrades ?? EMPTY_GRADES_STORE;
  const [activeTab, setActiveTab] = useState(
    () => (initialSubjectKey && SUBJECT_TABS.find((t) => t.key === initialSubjectKey)) || SUBJECT_TABS[0]
  );
  const [localGrades, setLocalGrades] = useState({});
  const [isSaving, setIsSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [syncIndicator, setSyncIndicator] = useState('idle'); // 'idle' | 'pending' | 'saving' | 'saved' | 'offline' | 'error'
  const [activeRow, setActiveRow] = useState(null);
  const [absenteesModalOpen, setAbsenteesModalOpen] = useState(false);
  
  const isDirtyRef = useRef(false);
  const localGradesRef = useRef({});
  const activeTabKeyRef = useRef(activeTab.key);
  const lastContextSigRef = useRef('');
  const editVersionRef = useRef(0);
  const pendingSavesCountRef = useRef(0);
  const autoSaveTimerRef = useRef(null);
  const latestPropsRef = useRef({ onSave, isReadOnly });
  const inputRefs = useRef({});
  const tableContainerRef = useRef(null);
  const tableRef = useRef(null);
  const theadRef = useRef(null);
  const justFocusedCellRef = useRef(null);
  const examLongPressTimerRef = useRef(null);
  const examLongPressOriginRef = useRef({ x: 0, y: 0 });

  useDisablePullToRefresh(!isReadOnly);

  const stickyHeader = useStickyTableHeader({
    containerRef: tableContainerRef,
    tableRef,
    theadRef,
    enabled: students.length > 0,
    deps: [students.length, activeTab.key],
  });

  const clearExamLongPress = () => {
    if (examLongPressTimerRef.current) {
      clearTimeout(examLongPressTimerRef.current);
      examLongPressTimerRef.current = null;
    }
  };

  useEffect(() => () => clearExamLongPress(), []);

  const handleExamTouchStart = (e, row) => {
    if (isReadOnly) return;
    clearExamLongPress();
    const touch = e.touches?.[0];
    if (!touch) return;
    examLongPressOriginRef.current = { x: touch.clientX, y: touch.clientY };
    examLongPressTimerRef.current = setTimeout(() => {
      examLongPressTimerRef.current = null;
      try {
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          navigator.vibrate(35);
        }
      } catch {}
      const nextVal = row.examAbsent ? '' : 'A';
      handleInputChange(row.sn, 'exams', nextVal);
      if (document.activeElement && typeof document.activeElement.blur === 'function') {
        document.activeElement.blur();
      }
      toast(
        row.examAbsent
          ? `Cleared ABS for ${row.name}`
          : `${row.name} marked ABS (Exam Absent)`,
        { id: `abs-toggle-${row.sn}`, duration: 2200 }
      );
    }, 550);
  };

  const handleExamTouchMove = (e) => {
    if (!examLongPressTimerRef.current) return;
    const touch = e.touches?.[0];
    if (!touch) return;
    const dx = Math.abs(touch.clientX - examLongPressOriginRef.current.x);
    const dy = Math.abs(touch.clientY - examLongPressOriginRef.current.y);
    if (dx > 10 || dy > 10) {
      clearExamLongPress();
    }
  };

  activeTabKeyRef.current = activeTab.key;
  latestPropsRef.current = { onSave, isReadOnly };

  // Report active subject changes upward so page refreshes restore the exact subject
  useEffect(() => {
    if (typeof onSubjectChange === 'function' && activeTab?.key) {
      onSubjectChange(activeTab.key);
    }
  }, [activeTab?.key]);

  // Sync activeTab if parent explicitly requests jumping to a specific subject (e.g. Headteacher Readiness jump)
  useEffect(() => {
    if (!initialSubjectKey) return;
    const match = SUBJECT_TABS.find((t) => t.key === initialSubjectKey);
    if (match && match.key !== activeTab.key) {
      setActiveTab(match);
    }
  }, [initialSubjectKey]);

  // Ensure activeTab matches any updates in teacherSubjects
  useEffect(() => {
    if (teacherSubjects && teacherSubjects.length > 0) {
      const exists = teacherSubjects.find(t => t.key === activeTab.key);
      if (!exists) {
        setActiveTab(teacherSubjects[0]);
      }
    }
  }, [teacherSubjects]);

  const clearPendingAutoSave = () => {
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
  };

  // Load grades when active subject tab changes or gradesStore changes,
  // while protecting active rapid-entry edits from being overwritten by in-flight auto-save echoes.
  useEffect(() => {
    const nextContextSig = buildGradebookContextSignature(activeTab.key, students, isReadOnly);
    const contextChanged = lastContextSigRef.current !== nextContextSig;

    if (
      !shouldSyncGradesFromStore({
        previousContextSig: lastContextSigRef.current,
        nextContextSig,
        isDirty: isDirtyRef.current,
        pendingSavesCount: pendingSavesCountRef.current,
      })
    ) {
      return;
    }

    lastContextSigRef.current = nextContextSig;

    if (contextChanged) {
      isDirtyRef.current = false;
      clearPendingAutoSave();
    }

    const currentSubGrades = resolvedGradesStore[activeTab.key] || {};
    // Pre-populate grades for all students
    const hydratedGrades = {};
    students.forEach(s => {
      const g = currentSubGrades[s.sn] || { gw1: '', test: '', gw2: '', proj: '', exams: '' };
      const isAbs = Boolean(g.examAbsent || g.isAbsent || isExamAbsentValue(g.exams));
      hydratedGrades[s.sn] = {
        gw1: g.gw1 !== undefined ? g.gw1 : '',
        test: g.test !== undefined ? g.test : '',
        gw2: g.gw2 !== undefined ? g.gw2 : '',
        proj: g.proj !== undefined ? g.proj : '',
        exams: isAbs ? 'ABS' : (g.exams !== undefined ? g.exams : ''),
        examAbsent: isAbs,
      };
    });
    localGradesRef.current = hydratedGrades;
    setLocalGrades(hydratedGrades);
    setActiveRow(prev => (prev !== null && students.some(s => s.sn === prev) ? prev : null));
  }, [activeTab, resolvedGradesStore, students, isReadOnly]);

  // Flush any pending unsaved edits cleanly if the component unmounts, and warn before browser close
  useEffect(() => {
    const handleBeforeUnload = (e) => {
      if ((isDirtyRef.current || pendingSavesCountRef.current > 0) && !latestPropsRef.current.isReadOnly) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      clearPendingAutoSave();
      if (isDirtyRef.current && !latestPropsRef.current.isReadOnly && latestPropsRef.current.onSave) {
        const formattedGrades = formatGradesForSave(localGradesRef.current);
        isDirtyRef.current = false;
        latestPropsRef.current.onSave(activeTabKeyRef.current, formattedGrades);
      }
    };
  }, []);

  const handleInputChange = (sn, field, val) => {
    // Allow seamless backspacing off 'ABS' -> '' or typing a digit directly while 'ABS' is displayed
    let candidateVal = val;
    if (field === 'exams') {
      const prevVal = String(localGradesRef.current?.[sn]?.exams ?? '');
      if (prevVal === 'ABS') {
        if (val === 'AB' || val === 'A' || val === '') {
          candidateVal = '';
        } else if (/^ABS\d+$/.test(val)) {
          candidateVal = val.slice(3);
        }
      }
    }

    const validation = validateGradebookScoreInput(field, candidateVal);
    if (!validation.valid) {
      toast.error(validation.message, {
        id: validation.reason === 'non-numeric' ? 'gradebook-non-numeric' : 'gradebook-out-of-range',
        duration: 2500,
      });
      return;
    }

    const finalVal = validation.normalizedValue ?? candidateVal;
    const isAbs = field === 'exams' ? Boolean(validation.isAbsent) : undefined;

    isDirtyRef.current = true;
    editVersionRef.current += 1;
    setSaveSuccess(false);
    setSyncIndicator('pending');
    setLocalGrades(prev => {
      const prevRow = prev[sn] || {};
      const next = {
        ...prev,
        [sn]: {
          ...prevRow,
          [field]: finalVal,
          ...(field === 'exams' ? { examAbsent: isAbs } : {}),
        }
      };
      localGradesRef.current = next;
      return next;
    });
    scheduleAutoSave();
  };

  const scheduleAutoSave = () => {
    if (!isDirtyRef.current || latestPropsRef.current.isReadOnly || !latestPropsRef.current.onSave) return;
    clearPendingAutoSave();
    // Batch rapid cell edits over 2.2s into a single Firestore transaction (cuts daily writes by ~60-75%)
    autoSaveTimerRef.current = setTimeout(() => {
      autoSaveTimerRef.current = null;
      if (isDirtyRef.current && !latestPropsRef.current.isReadOnly) {
        saveCurrentGrades(activeTabKeyRef.current, localGradesRef.current);
      }
    }, 2200);
  };

  const saveCurrentGrades = async (
    currentTabKey = activeTabKeyRef.current,
    currentGrades = localGradesRef.current
  ) => {
    const { onSave: saveHandler, isReadOnly: readOnly } = latestPropsRef.current;
    if (!saveHandler || readOnly) return { ok: false };

    clearPendingAutoSave();
    const savedVersion = editVersionRef.current;
    const formattedGrades = formatGradesForSave(currentGrades);

    pendingSavesCountRef.current += 1;
    setSyncIndicator('saving');
    let result = { ok: true };
    try {
      const res = await saveHandler(currentTabKey, formattedGrades);
      if (res && typeof res === 'object' && res.ok === false) {
        result = res;
      }
    } catch (err) {
      result = { ok: false, error: err };
    } finally {
      pendingSavesCountRef.current = Math.max(0, pendingSavesCountRef.current - 1);
      if (!result.ok) {
        if (result.offline) {
          setSyncIndicator('offline');
        } else {
          setSyncIndicator('error');
        }
      } else if (editVersionRef.current === savedVersion) {
        isDirtyRef.current = false;
        setSyncIndicator('saved');
      } else if (
        isDirtyRef.current &&
        currentTabKey === activeTabKeyRef.current &&
        !latestPropsRef.current.isReadOnly
      ) {
        setSyncIndicator('pending');
        scheduleAutoSave();
      }
    }
    return result;
  };

  const flushAutoSave = () => {
    clearPendingAutoSave();
    if (isDirtyRef.current && !latestPropsRef.current.isReadOnly && latestPropsRef.current.onSave) {
      saveCurrentGrades(activeTabKeyRef.current, localGradesRef.current);
    }
  };

  const handleTabSwitch = (tab) => {
    if (tab.key === activeTab.key) return;
    flushAutoSave();
    setActiveRow(null);
    setActiveTab(tab);
  };

  const handleSave = async () => {
    setIsSaving(true);
    const res = await saveCurrentGrades(activeTab.key, localGradesRef.current);
    setIsSaving(false);
    if (res?.ok) {
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 2000);
    }
  };

  const handleBlur = (e) => {
    if (!isDirtyRef.current || isReadOnly) return;
    const nextFocused = e?.relatedTarget;
    if (nextFocused && tableContainerRef.current?.contains(nextFocused)) {
      scheduleAutoSave();
    } else {
      flushAutoSave();
    }
  };

  const registerInputRef = (sn, field) => (el) => {
    const key = getCellInputKey(sn, field);
    if (el) {
      inputRefs.current[key] = el;
    } else {
      delete inputRefs.current[key];
    }
  };

  const handleCellMouseDown = (e, sn, field) => {
    justFocusedCellRef.current =
      document.activeElement !== e.currentTarget ? getCellInputKey(sn, field) : null;
  };

  const handleCellFocus = (e, sn) => {
    setActiveRow(sn);
    e.target.select();
  };

  const handleCellMouseUp = (e, sn, field) => {
    const key = getCellInputKey(sn, field);
    if (justFocusedCellRef.current === key) {
      e.preventDefault();
      justFocusedCellRef.current = null;
    }
  };

  // Perform client-side calculations for real-time presentation
  const calculatedRows = students.map(s => {
    const g = localGrades[s.sn] || { gw1: '', test: '', gw2: '', proj: '', exams: '' };
    const examAbsent = Boolean(g.examAbsent || isExamAbsentValue(g.exams));
    const scores = calculateStudentSubjectScores(g.gw1, g.test, g.gw2, g.proj, g.exams, { examAbsent });

    return {
      sn: s.sn,
      name: s.name,
      gw1: g.gw1,
      test: g.test,
      gw2: g.gw2,
      proj: g.proj,
      exams: examAbsent ? 'ABS' : g.exams,
      examAbsent,
      sbaTotal: scores.sbaTotal,
      scaledSba: scores.scaledSba,
      scaledExam: scores.scaledExam,
      overallTotal: scores.overallTotal,
      grade: scores.grade,
      remark: scores.remark,
    };
  });

  const currentSubjectAbsentSns = new Set(
    calculatedRows.filter((r) => r.examAbsent).map((r) => r.sn)
  );

  const allSubjectsAbsentSns = new Set(
    students
      .filter((s) =>
        SUBJECT_TABS.length > 0 &&
        SUBJECT_TABS.every((tab) => {
          const map = tab.key === activeTab.key ? localGrades : (resolvedGradesStore[tab.key] || {});
          const entry = map?.[s.sn];
          return Boolean(entry?.examAbsent || entry?.isAbsent || isExamAbsentValue(entry?.exams));
        })
      )
      .map((s) => s.sn)
  );

  const handleApplyAbsentees = async ({ scope, absentSns }) => {
    if (isReadOnly) return;
    const absentSet = new Set(absentSns);

    const nextLocal = { ...localGradesRef.current };
    students.forEach((s) => {
      const prevRow = nextLocal[s.sn] || { gw1: '', test: '', gw2: '', proj: '', exams: '' };
      if (absentSet.has(s.sn)) {
        nextLocal[s.sn] = { ...prevRow, exams: 'ABS', examAbsent: true };
      } else if (prevRow.examAbsent || isExamAbsentValue(prevRow.exams)) {
        nextLocal[s.sn] = { ...prevRow, exams: '', examAbsent: false };
      }
    });
    localGradesRef.current = nextLocal;
    setLocalGrades(nextLocal);

    if (scope === 'all' && !isSubjectTeacherMode && typeof onSaveMultipleSubjects === 'function') {
      const batchPayload = {};
      SUBJECT_TABS.forEach((tab) => {
        const sourceMap = tab.key === activeTab.key ? nextLocal : (resolvedGradesStore[tab.key] || {});
        const updatedMap = {};
        students.forEach((s) => {
          const prevRow = sourceMap[s.sn] || { gw1: 0, test: 0, gw2: 0, proj: 0, exams: 0 };
          if (absentSet.has(s.sn)) {
            updatedMap[s.sn] = { ...prevRow, exams: 'ABS', examAbsent: true };
          } else if (prevRow.examAbsent || prevRow.isAbsent || isExamAbsentValue(prevRow.exams)) {
            updatedMap[s.sn] = { ...prevRow, exams: 0, examAbsent: false };
          } else {
            updatedMap[s.sn] = prevRow;
          }
        });
        batchPayload[tab.key] = formatGradesForSave(updatedMap);
      });

      clearPendingAutoSave();
      isDirtyRef.current = false;
      setSyncIndicator('saving');
      const res = await onSaveMultipleSubjects(batchPayload);
      setSyncIndicator(res?.ok ? 'saved' : res?.offline ? 'offline' : 'error');
      if (res?.ok) {
        toast.success(`Updated exam absentees across all ${SUBJECT_TABS.length} subjects.`);
      }
      return;
    }

    isDirtyRef.current = true;
    editVersionRef.current += 1;
    const res = await saveCurrentGrades(activeTab.key, nextLocal);
    if (res?.ok) {
      toast.success(`Updated exam absentees for ${activeTab.name}.`);
    }
  };

  // Calculate ranks in real-time
  const sortedByScore = [...calculatedRows].sort((a, b) => b.overallTotal - a.overallTotal);
  const ranksMap = {};
  sortedByScore.forEach((item, idx) => {
    if (idx > 0 && item.overallTotal === sortedByScore[idx - 1].overallTotal) {
      ranksMap[item.sn] = ranksMap[sortedByScore[idx - 1].sn];
    } else {
      ranksMap[item.sn] = idx + 1;
    }
  });

  const handleCellKeyDown = (e, rowIdx, field) => {
    const nav = getNextCellOnKeyDown({
      key: e.key,
      keyCode: e.keyCode,
      shiftKey: e.shiftKey,
      rowIndex: rowIdx,
      rowCount: calculatedRows.length,
      field,
    });

    if (nav.action === 'focus') {
      e.preventDefault();
      const targetRow = calculatedRows[nav.targetRowIndex];
      if (!targetRow) return;
      const targetInput = inputRefs.current[getCellInputKey(targetRow.sn, nav.targetField)];
      setActiveRow(targetRow.sn);
      if (targetInput) {
        targetInput.focus();
        targetInput.select();
        targetInput.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    } else if (nav.action === 'complete-column') {
      e.preventDefault();
      flushAutoSave();
      e.currentTarget.blur();
    } else if (nav.action === 'blur') {
      e.preventDefault();
      e.currentTarget.blur();
    }
  };

  return (
    <div className="space-y-4">
      {/* Excel Sheet Tabs at the top */}
      <div className="flex items-center gap-1.5 border-b border-zinc-200 dark:border-zinc-800 pb-2 mb-4 overflow-x-auto select-none no-print hide-scrollbar">
        <FileSpreadsheet className="w-5 h-5 text-emerald-500 flex-shrink-0" />
        <div className="flex bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-lg p-0.5 overflow-hidden min-w-max">
          {SUBJECT_TABS.map(tab => (
            <button
              key={tab.key}
              onClick={() => handleTabSwitch(tab)}
              className={`flex-shrink-0 px-4 py-3 md:px-3 md:py-1.5 text-sm md:text-xs font-semibold rounded-md transition-all truncate max-w-[130px] ${
                activeTab.key === tab.key
                  ? "bg-white dark:bg-zinc-800 text-blue-600 dark:text-blue-400 shadow-sm"
                  : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
              }`}
            >
              {tab.name}
            </button>
          ))}
        </div>
      </div>

      {/* Grade Table Card */}
      <div className="glass-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 p-4 border-b border-zinc-200 dark:border-zinc-800">
          <div>
            <h3 className="text-sm font-bold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5 flex-wrap">
              <span>Gradebook — {activeTab.name}</span>
              {isReadOnly && (
                <span className={`inline-flex items-center gap-1 text-xs normal-case px-2 py-0.5 rounded-full font-bold ${
                  readOnlyReason === 'locked'
                    ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800'
                    : 'text-amber-600 dark:text-amber-400'
                }`}>
                  {readOnlyReason === 'locked' ? <><Lock className="w-3 h-3" /> Locked by Headteacher</> : '(Read-Only: Archived Term)'}
                </span>
              )}
              {!isReadOnly && onSave && syncIndicator !== 'idle' && (
                <span className={`inline-flex items-center gap-1 text-[10px] normal-case px-2 py-0.5 rounded-full font-bold border ${
                  syncIndicator === 'saving'
                    ? 'bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800'
                    : syncIndicator === 'saved'
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                      : syncIndicator === 'offline'
                        ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                        : syncIndicator === 'error'
                          ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
                          : 'bg-amber-50/80 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                }`}>
                  {syncIndicator === 'saving' && <><Loader2 className="w-2.5 h-2.5 animate-spin" /> Saving...</>}
                  {syncIndicator === 'saved' && <><Check className="w-2.5 h-2.5" /> Saved</>}
                  {syncIndicator === 'pending' && 'Unsaved — auto-saving...'}
                  {syncIndicator === 'offline' && <><CloudOff className="w-2.5 h-2.5" /> Saved Offline</>}
                  {syncIndicator === 'error' && <><AlertTriangle className="w-2.5 h-2.5" /> Save Failed</>}
                </span>
              )}
            </h3>
            <p className="text-[10px] text-zinc-400">
              {isReadOnly
                ? (readOnlyReason === 'locked'
                    ? "Marks for this term are locked by the Headteacher. Ask your Headteacher to unlock if a correction is needed."
                    : "This term is archived and cannot be edited. Click a learner to highlight their row.")
                : "Calculations update in real time and batch-save automatically. Type 'A' (or hold Exam cell on mobile) / tap Absentees to mark exam absentees."}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {!isReadOnly && onSave && students.length > 0 && (
              <button
                type="button"
                onClick={() => setAbsenteesModalOpen(true)}
                className={`rounded-lg px-3 py-2 text-xs font-semibold flex items-center gap-1.5 border transition-colors ${
                  currentSubjectAbsentSns.size > 0
                    ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-800 hover:bg-amber-100'
                    : 'bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-900 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-300 border-zinc-200 dark:border-zinc-800'
                }`}
                title="Mark learners absent for this exam (or all subjects)"
              >
                <UserX className="w-3.5 h-3.5" />
                <span>Absentees{currentSubjectAbsentSns.size > 0 ? ` (${currentSubjectAbsentSns.size})` : ''}</span>
              </button>
            )}
            <button
              onClick={handleSave}
              disabled={isSaving || students.length === 0 || saveSuccess || isReadOnly}
              className={`text-white rounded-lg px-4 py-2 text-xs font-semibold flex items-center gap-1.5 transition-all shadow-sm animate-none ${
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
                  {isSaving ? "Saving..." : "Save Changes"}
                </>
              )}
            </button>
          </div>
        </div>

        <div ref={tableContainerRef} className="overflow-x-auto">
          <table ref={tableRef} className="w-full text-left text-xs border-collapse gradebook-table">
            <thead ref={theadRef} className="bg-zinc-100 dark:bg-zinc-900 border-b border-zinc-200 dark:border-zinc-800 text-zinc-500 dark:text-zinc-400 font-semibold select-none text-center">
              <tr>
                <th className="hidden sm:table-cell px-3 py-2 w-12 text-center" rowSpan={2}>S/N</th>
                <th className="sticky left-0 z-20 bg-zinc-100 dark:bg-zinc-900 sticky-name-col px-2.5 sm:px-3 py-2 text-left min-w-[132px] max-w-[152px] sm:min-w-[200px] sm:max-w-none" rowSpan={2}>NAMES OF LEARNERS</th>
                <th className="px-2 py-1.5 border-b border-zinc-200 dark:border-zinc-800" colSpan={4}>SCHOOL BASED ASSESSMENT (SBA)</th>
                <th className="px-3 py-2 w-20" rowSpan={2}>SBA TOTAL<br/>(100)</th>
                <th className="px-3 py-2 w-20" rowSpan={2}>SBA SCALED<br/>(50)</th>
                <th className="px-3 py-2 w-20" rowSpan={2}>EXAMS<br/>(100)</th>
                <th className="px-3 py-2 w-20" rowSpan={2}>EXAM SCALED<br/>(50)</th>
                <th className="px-3 py-2 w-20" rowSpan={2}>OVERALL TOTAL<br/>(100)</th>
                <th className="px-3 py-2 w-16" rowSpan={2}>GRADE</th>
                <th className="px-3 py-2 w-16" rowSpan={2}>POSITION</th>
                <th className="px-3 py-2 min-w-[120px] text-left" rowSpan={2}>REMARKS</th>
              </tr>
              <tr className="bg-zinc-50 dark:bg-zinc-900/60 text-[10px]">
                <th className="px-2 py-1 w-16 border-r border-zinc-200 dark:border-zinc-800">TEST 1 (20)</th>
                <th className="px-2 py-1 w-16 border-r border-zinc-200 dark:border-zinc-800">GW (30)</th>
                <th className="px-2 py-1 w-16 border-r border-zinc-200 dark:border-zinc-800">TEST 2 (20)</th>
                <th className="px-2 py-1 w-16">PROJ (30)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/50">
              {calculatedRows.map((row, rowIdx) => {
                const grade = row.grade;
                const remark = row.remark;
                const rank = ranksMap[row.sn];
                const isSelected = activeRow === row.sn;
                const enterHint = rowIdx === calculatedRows.length - 1 ? 'done' : 'next';

                return (
                  <tr
                    key={row.sn}
                    data-row-active={isSelected ? 'true' : 'false'}
                    onClick={() => setActiveRow(row.sn)}
                    className={`transition-colors text-center scroll-mt-36 scroll-mb-4 ${
                      isSelected
                        ? 'bg-blue-100 dark:bg-blue-900/40'
                        : 'hover:bg-zinc-50/70 dark:hover:bg-zinc-900/40'
                    }`}
                  >
                    <td
                      className={`hidden sm:table-cell px-3 py-2 text-center font-mono cursor-pointer select-none transition-colors ${
                        isSelected
                          ? 'font-bold text-blue-700 dark:text-blue-200'
                          : 'font-medium text-zinc-500'
                      }`}
                    >
                      {row.sn}
                    </td>
                    <td
                      className={`sticky left-0 z-10 sticky-name-col px-2.5 sm:px-3 py-2 text-left font-semibold min-w-[132px] max-w-[152px] sm:min-w-[200px] sm:max-w-[240px] cursor-pointer transition-colors ${
                        isSelected
                          ? 'bg-blue-100 dark:bg-[#172554] text-blue-950 dark:text-blue-100'
                          : 'bg-white dark:bg-[#0c0c0f] text-zinc-900 dark:text-zinc-100'
                      }`}
                      title={row.name}
                    >
                      <div className="flex items-baseline gap-1 min-w-0">
                        <span className={`sm:hidden text-[10px] font-mono shrink-0 ${isSelected ? 'font-bold text-blue-700 dark:text-blue-300' : 'text-zinc-400'}`}>
                          {row.sn}.
                        </span>
                        <span className="truncate sm:whitespace-normal leading-snug">{row.name}</span>
                      </div>
                    </td>
                    <td className="px-1 py-1 border-r border-zinc-100 dark:border-zinc-800/30">
                      <input
                        ref={registerInputRef(row.sn, 'gw1')}
                        type="text"
                        inputMode="decimal"
                        enterKeyHint={enterHint}
                        value={row.gw1}
                        onMouseDown={(e) => handleCellMouseDown(e, row.sn, 'gw1')}
                        onFocus={(e) => handleCellFocus(e, row.sn)}
                        onMouseUp={(e) => handleCellMouseUp(e, row.sn, 'gw1')}
                        onKeyDown={(e) => handleCellKeyDown(e, rowIdx, 'gw1')}
                        onChange={(e) => handleInputChange(row.sn, 'gw1', e.target.value)}
                        onBlur={handleBlur}
                        disabled={isReadOnly}
                        className="w-12 text-center bg-transparent border-0 focus:bg-white dark:focus:bg-zinc-900 focus:ring-2 focus:ring-blue-500/80 rounded p-1 font-mono disabled:opacity-50"
                      />
                    </td>
                    <td className="px-1 py-1 border-r border-zinc-100 dark:border-zinc-800/30">
                      <input
                        ref={registerInputRef(row.sn, 'test')}
                        type="text"
                        inputMode="decimal"
                        enterKeyHint={enterHint}
                        value={row.test}
                        onMouseDown={(e) => handleCellMouseDown(e, row.sn, 'test')}
                        onFocus={(e) => handleCellFocus(e, row.sn)}
                        onMouseUp={(e) => handleCellMouseUp(e, row.sn, 'test')}
                        onKeyDown={(e) => handleCellKeyDown(e, rowIdx, 'test')}
                        onChange={(e) => handleInputChange(row.sn, 'test', e.target.value)}
                        onBlur={handleBlur}
                        disabled={isReadOnly}
                        className="w-12 text-center bg-transparent border-0 focus:bg-white dark:focus:bg-zinc-900 focus:ring-2 focus:ring-blue-500/80 rounded p-1 font-mono disabled:opacity-50"
                      />
                    </td>
                    <td className="px-1 py-1 border-r border-zinc-100 dark:border-zinc-800/30">
                      <input
                        ref={registerInputRef(row.sn, 'gw2')}
                        type="text"
                        inputMode="decimal"
                        enterKeyHint={enterHint}
                        value={row.gw2}
                        onMouseDown={(e) => handleCellMouseDown(e, row.sn, 'gw2')}
                        onFocus={(e) => handleCellFocus(e, row.sn)}
                        onMouseUp={(e) => handleCellMouseUp(e, row.sn, 'gw2')}
                        onKeyDown={(e) => handleCellKeyDown(e, rowIdx, 'gw2')}
                        onChange={(e) => handleInputChange(row.sn, 'gw2', e.target.value)}
                        onBlur={handleBlur}
                        disabled={isReadOnly}
                        className="w-12 text-center bg-transparent border-0 focus:bg-white dark:focus:bg-zinc-900 focus:ring-2 focus:ring-blue-500/80 rounded p-1 font-mono disabled:opacity-50"
                      />
                    </td>
                    <td className="px-1 py-1">
                      <input
                        ref={registerInputRef(row.sn, 'proj')}
                        type="text"
                        inputMode="decimal"
                        enterKeyHint={enterHint}
                        value={row.proj}
                        onMouseDown={(e) => handleCellMouseDown(e, row.sn, 'proj')}
                        onFocus={(e) => handleCellFocus(e, row.sn)}
                        onMouseUp={(e) => handleCellMouseUp(e, row.sn, 'proj')}
                        onKeyDown={(e) => handleCellKeyDown(e, rowIdx, 'proj')}
                        onChange={(e) => handleInputChange(row.sn, 'proj', e.target.value)}
                        onBlur={handleBlur}
                        disabled={isReadOnly}
                        className="w-12 text-center bg-transparent border-0 focus:bg-white dark:focus:bg-zinc-900 focus:ring-2 focus:ring-blue-500/80 rounded p-1 font-mono disabled:opacity-50"
                      />
                    </td>
                    
                    {/* Computed cells */}
                    <td className="px-3 py-2 font-mono text-zinc-500 font-medium">
                      {Math.round(row.sbaTotal * 10) / 10}
                    </td>
                    <td className="px-3 py-2 font-mono text-zinc-600 dark:text-zinc-400">
                      {Math.round(row.scaledSba * 10) / 10}
                    </td>
                    <td className="px-1 py-1">
                      <input
                        ref={registerInputRef(row.sn, 'exams')}
                        type="text"
                        inputMode="decimal"
                        enterKeyHint={enterHint}
                        value={row.exams}
                        onMouseDown={(e) => handleCellMouseDown(e, row.sn, 'exams')}
                        onFocus={(e) => handleCellFocus(e, row.sn)}
                        onMouseUp={(e) => handleCellMouseUp(e, row.sn, 'exams')}
                        onTouchStart={(e) => handleExamTouchStart(e, row)}
                        onTouchMove={handleExamTouchMove}
                        onTouchEnd={clearExamLongPress}
                        onTouchCancel={clearExamLongPress}
                        onKeyDown={(e) => handleCellKeyDown(e, rowIdx, 'exams')}
                        onChange={(e) => handleInputChange(row.sn, 'exams', e.target.value)}
                        onBlur={handleBlur}
                        disabled={isReadOnly}
                        className={`w-14 text-center bg-transparent border-0 focus:bg-white dark:focus:bg-zinc-900 focus:ring-2 focus:ring-blue-500/80 rounded p-1 font-mono font-bold disabled:opacity-50 ${
                          row.examAbsent
                            ? 'text-amber-700 dark:text-amber-400 bg-amber-50/70 dark:bg-amber-950/30'
                            : 'text-blue-600 dark:text-blue-400'
                        }`}
                      />
                    </td>
                    <td className="px-3 py-2 font-mono text-zinc-600 dark:text-zinc-400">
                      {row.examAbsent ? (
                        <span className="text-[11px] font-bold text-amber-700 dark:text-amber-400">ABS</span>
                      ) : (
                        Math.round(row.scaledExam * 10) / 10
                      )}
                    </td>
                    <td className="px-3 py-2 font-mono font-bold text-zinc-950 dark:text-zinc-50">
                      {Math.round(row.overallTotal * 10) / 10}
                    </td>
                    <td className={`px-3 py-2 font-bold ${
                      grade === 'ABS' ? 'text-amber-700 dark:text-amber-400' :
                      ['1', '2', '3'].includes(grade) ? 'text-emerald-600 dark:text-emerald-400' :
                      ['4', '5'].includes(grade) ? 'text-blue-500' :
                      grade === '6' ? 'text-yellow-600 dark:text-yellow-400' :
                      ['7', '8'].includes(grade) ? 'text-orange-500' : 'text-rose-500'
                    }`}>
                      {grade}
                    </td>
                    <td className="px-3 py-2 font-mono font-medium text-zinc-500">
                      {getOrdinalSuffix(rank)}
                    </td>
                    <td className="px-3 py-2 text-left font-medium text-zinc-500 truncate max-w-[150px]" title={remark}>
                      {remark}
                    </td>
                  </tr>
                );
              })}
              {students.length === 0 && (
                <tr>
                  <td colSpan={14} className="px-4 py-12 text-center text-zinc-400">
                    Roster is empty. Set up students on the Student Roster tab first.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Pinned Column Titles Overlay (tracks whole-page vertical scroll + syncs horizontal scroll) */}
      {stickyHeader.visible && typeof document !== 'undefined' && createPortal(
        <div
          className="no-print fixed z-30 shadow-md border-b border-zinc-300 dark:border-zinc-700 bg-zinc-100 dark:bg-zinc-900"
          style={{
            top: `${stickyHeader.top}px`,
            left: `${stickyHeader.left}px`,
            width: `${stickyHeader.width}px`,
          }}
        >
          <div
            ref={stickyHeader.floatingScrollRef}
            onScroll={stickyHeader.handleFloatingScroll}
            className="overflow-x-auto no-scrollbar"
          >
            <table
              className="text-left text-xs border-collapse gradebook-table"
              style={{
                tableLayout: 'fixed',
                width: `${stickyHeader.tableWidth}px`,
              }}
            >
              <colgroup>
                {stickyHeader.colWidths.map((w, idx) => (
                  <col key={idx} style={{ width: `${w}px`, minWidth: `${w}px` }} />
                ))}
              </colgroup>
              <thead className="bg-zinc-100 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 font-semibold select-none text-center">
                <tr>
                  <th className="hidden sm:table-cell px-3 py-2 text-center" rowSpan={2}>S/N</th>
                  <th className="sticky left-0 z-20 bg-zinc-100 dark:bg-zinc-900 sticky-name-col px-2.5 sm:px-3 py-2 text-left" rowSpan={2}>NAMES OF LEARNERS</th>
                  <th className="px-2 py-1.5 border-b border-zinc-200 dark:border-zinc-800" colSpan={4}>SCHOOL BASED ASSESSMENT (SBA)</th>
                  <th className="px-3 py-2" rowSpan={2}>SBA TOTAL<br/>(100)</th>
                  <th className="px-3 py-2" rowSpan={2}>SBA SCALED<br/>(50)</th>
                  <th className="px-3 py-2" rowSpan={2}>EXAMS<br/>(100)</th>
                  <th className="px-3 py-2" rowSpan={2}>EXAM SCALED<br/>(50)</th>
                  <th className="px-3 py-2" rowSpan={2}>OVERALL TOTAL<br/>(100)</th>
                  <th className="px-3 py-2" rowSpan={2}>GRADE</th>
                  <th className="px-3 py-2" rowSpan={2}>POSITION</th>
                  <th className="px-3 py-2 text-left" rowSpan={2}>REMARKS</th>
                </tr>
                <tr className="bg-zinc-50 dark:bg-zinc-900/90 text-[10px]">
                  <th className="px-2 py-1 border-r border-zinc-200 dark:border-zinc-800">TEST 1 (20)</th>
                  <th className="px-2 py-1 border-r border-zinc-200 dark:border-zinc-800">GW (30)</th>
                  <th className="px-2 py-1 border-r border-zinc-200 dark:border-zinc-800">TEST 2 (20)</th>
                  <th className="px-2 py-1">PROJ (30)</th>
                </tr>
              </thead>
            </table>
          </div>
        </div>,
        document.body
      )}

      <ExamAbsenteesModal
        isOpen={absenteesModalOpen}
        onClose={() => setAbsenteesModalOpen(false)}
        students={students}
        activeSubjectName={activeTab.name}
        currentSubjectAbsentSns={currentSubjectAbsentSns}
        allSubjectsAbsentSns={allSubjectsAbsentSns}
        canApplyAllSubjects={!isSubjectTeacherMode && SUBJECT_TABS.length > 1 && typeof onSaveMultipleSubjects === 'function'}
        subjectCount={SUBJECT_TABS.length}
        onApply={handleApplyAbsentees}
        itemLabel="subject"
      />
    </div>
  );
}
