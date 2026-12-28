import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Check, ChevronDown, ChevronRight, Lock, Save, Search, Sparkles, Loader2, CloudOff, AlertTriangle, UserX } from 'lucide-react';
import toast from 'react-hot-toast';
import ExamAbsenteesModal from './ExamAbsenteesModal';
import { useDisablePullToRefresh } from '../utils/mobileUxHelpers';
import {
  KG_LEARNING_AREAS,
  KG_PROFICIENCY_SCALE,
  getKgIndicatorsForArea,
  getKgProficiencyMeta,
  normalizeKgRatingCode,
  deriveKgAreaRatingFromIndicators,
} from '../constants/curriculum';
import { calculateAgeFromDob } from '../utils/rosterHelpers';
import { buildGradebookContextSignature, shouldSyncGradesFromStore } from '../utils/gradebookNavigation';

const TONE_BADGE_CLASSES = {
  emerald: {
    active: 'bg-emerald-600 text-white border-emerald-600 shadow-sm shadow-emerald-600/20',
    idle: 'border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:border-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300',
    pill: 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60',
  },
  blue: {
    active: 'bg-blue-600 text-white border-blue-600 shadow-sm shadow-blue-600/20',
    idle: 'border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:border-blue-400 hover:text-blue-700 dark:hover:text-blue-300',
    pill: 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800/60',
  },
  amber: {
    active: 'bg-amber-500 text-white border-amber-500 shadow-sm shadow-amber-500/20',
    idle: 'border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:border-amber-400 hover:text-amber-700 dark:hover:text-amber-300',
    pill: 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800/60',
  },
  rose: {
    active: 'bg-rose-600 text-white border-rose-600 shadow-sm shadow-rose-600/20',
    idle: 'border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:border-rose-400 hover:text-rose-700 dark:hover:text-rose-300',
    pill: 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800/60',
  },
  zinc: {
    active: 'bg-zinc-700 text-white border-zinc-700',
    idle: 'border-zinc-200 dark:border-zinc-800 text-zinc-500',
    pill: 'bg-zinc-100 dark:bg-zinc-900 text-zinc-500 dark:text-zinc-400 border-zinc-200 dark:border-zinc-800',
  },
};

export default function KgAssessmentBook({
  students = [],
  gradesStore = {},
  onSave,
  onSaveMultipleSubjects,
  teacherSubjects,
  initialSubjectKey = '',
  onSubjectChange = null,
  metadata = {},
  isReadOnly = false,
  readOnlyReason = null,
}) {
  const areaTabs = useMemo(
    () => (Array.isArray(teacherSubjects) && teacherSubjects.length > 0 ? teacherSubjects : KG_LEARNING_AREAS),
    [teacherSubjects]
  );

  const [activeTab, setActiveTab] = useState(
    () => (initialSubjectKey && areaTabs.find((t) => t.key === initialSubjectKey)) || areaTabs[0] || KG_LEARNING_AREAS[0]
  );
  const [localGrades, setLocalGrades] = useState({});
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedSnMap, setExpandedSnMap] = useState({});
  const [saveStatus, setSaveStatus] = useState('idle'); // 'idle' | 'pending' | 'saving' | 'saved' | 'offline' | 'error'
  const [absenteesModalOpen, setAbsenteesModalOpen] = useState(false);

  const localGradesRef = useRef({});
  const activeTabKeyRef = useRef(activeTab?.key || '');
  const isDirtyRef = useRef(false);
  const lastContextSigRef = useRef('');
  const editVersionRef = useRef(0);
  const pendingSavesCountRef = useRef(0);
  const autoSaveTimerRef = useRef(null);
  const latestPropsRef = useRef({ onSave, isReadOnly });

  activeTabKeyRef.current = activeTab?.key || '';
  latestPropsRef.current = { onSave, isReadOnly };

  useDisablePullToRefresh(!isReadOnly);

  // Report active learning area changes upward so page refreshes restore the exact area
  useEffect(() => {
    if (typeof onSubjectChange === 'function' && activeTab?.key) {
      onSubjectChange(activeTab.key);
    }
  }, [activeTab?.key]);

  const clearPendingAutoSave = () => {
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
  };

  useEffect(() => {
    if (!initialSubjectKey) return;
    const match = areaTabs.find((t) => t.key === initialSubjectKey);
    if (match && match.key !== activeTab?.key) {
      setActiveTab(match);
    }
  }, [initialSubjectKey, areaTabs]);

  useEffect(() => {
    if (areaTabs.length > 0 && !areaTabs.some((t) => t.key === activeTab?.key)) {
      setActiveTab(areaTabs[0]);
    }
  }, [areaTabs, activeTab]);

  useEffect(() => {
    const contextSig = buildGradebookContextSignature(activeTab?.key, students, isReadOnly);
    const contextChanged = contextSig !== lastContextSigRef.current;

    if (!shouldSyncGradesFromStore({
      contextChanged,
      isDirty: isDirtyRef.current,
      pendingSavesCount: pendingSavesCountRef.current,
    })) {
      return;
    }

    lastContextSigRef.current = contextSig;
    if (contextChanged) {
      clearPendingAutoSave();
      isDirtyRef.current = false;
      setSaveStatus('idle');
    }

    const rawArea = gradesStore?.[activeTab?.key] || {};
    const initialized = {};
    students.forEach((student) => {
      const entry = rawArea[student.sn] || {};
      const rating = normalizeKgRatingCode(entry.rating || entry.grade);
      const indicators = entry.indicators && typeof entry.indicators === 'object' ? { ...entry.indicators } : {};
      const note = typeof entry.note === 'string' ? entry.note : '';
      initialized[student.sn] = {
        mode: 'kg',
        rating: rating || deriveKgAreaRatingFromIndicators(indicators) || '',
        indicators,
        note,
        ...(entry.examAbsent || entry.isAbsent ? { examAbsent: true } : {}),
      };
    });
    localGradesRef.current = initialized;
    setLocalGrades(initialized);
  }, [activeTab?.key, gradesStore, students, isReadOnly]);

  // Flush any pending unsaved KG edits on unmount + warn before closing browser tab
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
      if (isDirtyRef.current && !latestPropsRef.current.isReadOnly && latestPropsRef.current.onSave && activeTabKeyRef.current) {
        isDirtyRef.current = false;
        latestPropsRef.current.onSave(activeTabKeyRef.current, localGradesRef.current);
      }
    };
  }, []);

  const classLevel = metadata?.classLevel || 'KG 1';
  const areaIndicators = useMemo(
    () => getKgIndicatorsForArea(activeTab?.key, classLevel),
    [activeTab?.key, classLevel]
  );

  const filteredStudents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return students;
    return students.filter((s) => String(s.name || '').toLowerCase().includes(q));
  }, [students, searchQuery]);

  const assessedCount = useMemo(() => {
    return students.filter(
      (s) => Boolean(normalizeKgRatingCode(localGrades[s.sn]?.rating) || localGrades[s.sn]?.examAbsent)
    ).length;
  }, [students, localGrades]);

  const currentAreaAbsentSns = useMemo(
    () => new Set(students.filter((s) => Boolean(localGrades[s.sn]?.examAbsent)).map((s) => s.sn)),
    [students, localGrades]
  );

  const allAreasAbsentSns = useMemo(
    () =>
      new Set(
        students
          .filter(
            (s) =>
              areaTabs.length > 0 &&
              areaTabs.every((tab) => {
                const map = tab.key === activeTab?.key ? localGrades : (gradesStore?.[tab.key] || {});
                return Boolean(map?.[s.sn]?.examAbsent || map?.[s.sn]?.isAbsent);
              })
          )
          .map((s) => s.sn)
      ),
    [students, areaTabs, activeTab?.key, localGrades, gradesStore]
  );

  const handleApplyKgAbsentees = async ({ scope, absentSns }) => {
    if (isReadOnly) return;
    const absentSet = new Set(absentSns);
    const nextLocal = { ...localGradesRef.current };
    students.forEach((s) => {
      const prev = nextLocal[s.sn] || { mode: 'kg', rating: '', indicators: {}, note: '' };
      if (absentSet.has(s.sn)) {
        nextLocal[s.sn] = { ...prev, mode: 'kg', rating: '', indicators: {}, examAbsent: true };
      } else if (prev.examAbsent) {
        const copy = { ...prev };
        delete copy.examAbsent;
        nextLocal[s.sn] = copy;
      }
    });
    localGradesRef.current = nextLocal;
    setLocalGrades(nextLocal);

    if (scope === 'all' && typeof onSaveMultipleSubjects === 'function') {
      const batch = {};
      areaTabs.forEach((tab) => {
        const src = tab.key === activeTab?.key ? nextLocal : (gradesStore?.[tab.key] || {});
        const updated = {};
        students.forEach((s) => {
          const prev = src[s.sn] || { mode: 'kg', rating: '', indicators: {}, note: '' };
          if (absentSet.has(s.sn)) {
            updated[s.sn] = { ...prev, mode: 'kg', rating: '', indicators: {}, examAbsent: true };
          } else if (prev.examAbsent || prev.isAbsent) {
            const copy = { ...prev };
            delete copy.examAbsent;
            delete copy.isAbsent;
            updated[s.sn] = copy;
          } else {
            updated[s.sn] = prev;
          }
        });
        batch[tab.key] = updated;
      });
      clearPendingAutoSave();
      isDirtyRef.current = false;
      setSaveStatus('saving');
      const res = await onSaveMultipleSubjects(batch);
      setSaveStatus(res?.ok ? 'saved' : res?.offline ? 'offline' : 'error');
      if (res?.ok) toast.success(`Updated absentees across all ${areaTabs.length} learning areas.`);
      return;
    }

    applyLocalUpdate(nextLocal, { immediate: true, showToast: true });
  };

  const persistAreaGrades = async (
    nextState = localGradesRef.current,
    showToast = false,
    targetTabKey = activeTabKeyRef.current,
    targetTabName = activeTab?.name || 'Observations'
  ) => {
    const { onSave: saveHandler, isReadOnly: readOnly } = latestPropsRef.current;
    if (readOnly || !saveHandler || !targetTabKey) return { ok: false };

    clearPendingAutoSave();
    const savedVersion = editVersionRef.current;
    pendingSavesCountRef.current += 1;
    setSaveStatus('saving');
    let res = { ok: true };
    try {
      const out = await saveHandler(targetTabKey, nextState);
      if (out && typeof out === 'object' && out.ok === false) {
        res = out;
      }
    } catch (err) {
      console.error('Failed to save KG progress:', err);
      res = { ok: false, error: err };
    } finally {
      pendingSavesCountRef.current = Math.max(0, pendingSavesCountRef.current - 1);
      if (!res.ok) {
        setSaveStatus(res.offline ? 'offline' : 'error');
        if (showToast) toast.error(res.offline ? 'Saved offline — will sync when online.' : 'Could not save observations. Check connection.');
      } else if (editVersionRef.current === savedVersion) {
        isDirtyRef.current = false;
        setSaveStatus('saved');
        if (showToast) toast.success(`${targetTabName} observations saved.`);
      } else if (isDirtyRef.current && targetTabKey === activeTabKeyRef.current && !latestPropsRef.current.isReadOnly) {
        setSaveStatus('pending');
        scheduleKgAutoSave();
      }
    }
    return res;
  };

  const scheduleKgAutoSave = () => {
    if (!isDirtyRef.current || latestPropsRef.current.isReadOnly || !latestPropsRef.current.onSave) return;
    clearPendingAutoSave();
    setSaveStatus('pending');
    autoSaveTimerRef.current = setTimeout(() => {
      autoSaveTimerRef.current = null;
      if (isDirtyRef.current && !latestPropsRef.current.isReadOnly) {
        persistAreaGrades(localGradesRef.current, false, activeTabKeyRef.current, activeTab?.name);
      }
    }, 1800);
  };

  const applyLocalUpdate = (nextState, { immediate = false, showToast = false } = {}) => {
    isDirtyRef.current = true;
    editVersionRef.current += 1;
    localGradesRef.current = nextState;
    setLocalGrades(nextState);
    if (immediate) {
      persistAreaGrades(nextState, showToast, activeTabKeyRef.current, activeTab?.name);
    } else {
      scheduleKgAutoSave();
    }
  };

  const handleSetRating = (sn, code) => {
    if (isReadOnly) return;
    const current = localGradesRef.current[sn] || { mode: 'kg', rating: '', indicators: {}, note: '' };
    const nextRating = current.rating === code ? '' : code;
    const nextEntry = {
      ...current,
      mode: 'kg',
      rating: nextRating,
      ...(nextRating ? { examAbsent: false } : {}),
    };
    if (nextRating) delete nextEntry.examAbsent;
    const nextState = { ...localGradesRef.current, [sn]: nextEntry };
    applyLocalUpdate(nextState);
  };

  const handleSetIndicatorRating = (sn, indicatorId, code) => {
    if (isReadOnly) return;
    const current = localGradesRef.current[sn] || { mode: 'kg', rating: '', indicators: {}, note: '' };
    const nextIndicators = { ...(current.indicators || {}) };
    if (nextIndicators[indicatorId] === code) {
      delete nextIndicators[indicatorId];
    } else {
      nextIndicators[indicatorId] = code;
    }
    const derivedRating = deriveKgAreaRatingFromIndicators(nextIndicators);
    const nextEntry = {
      ...current,
      mode: 'kg',
      indicators: nextIndicators,
      rating: derivedRating || current.rating || '',
    };
    const nextState = { ...localGradesRef.current, [sn]: nextEntry };
    applyLocalUpdate(nextState);
  };

  const handleClearIndicators = (sn) => {
    if (isReadOnly) return;
    const current = localGradesRef.current[sn] || { mode: 'kg', rating: '', indicators: {}, note: '' };
    const nextState = {
      ...localGradesRef.current,
      [sn]: { ...current, mode: 'kg', indicators: {} },
    };
    applyLocalUpdate(nextState);
  };

  const handleNoteChange = (sn, text) => {
    if (isReadOnly) return;
    const current = localGradesRef.current[sn] || { mode: 'kg', rating: '', indicators: {}, note: '' };
    const nextState = {
      ...localGradesRef.current,
      [sn]: { ...current, mode: 'kg', note: text },
    };
    applyLocalUpdate(nextState);
  };

  const handleNoteBlur = () => {
    if (isReadOnly || !isDirtyRef.current) return;
    persistAreaGrades(localGradesRef.current, false, activeTabKeyRef.current, activeTab?.name);
  };

  const handleBulkFillUnassessed = (targetCode) => {
    if (isReadOnly || !targetCode) return;
    const nextState = { ...localGradesRef.current };
    let changed = 0;
    students.forEach((student) => {
      const existing = nextState[student.sn] || { mode: 'kg', rating: '', indicators: {}, note: '' };
      if (!normalizeKgRatingCode(existing.rating)) {
        nextState[student.sn] = { ...existing, mode: 'kg', rating: targetCode };
        changed += 1;
      }
    });
    if (changed === 0) {
      toast('All learners already have an observation rating for this area.');
      return;
    }
    applyLocalUpdate(nextState, { immediate: true, showToast: true });
  };

  const handleSwitchAreaTab = (tab) => {
    if (tab.key === activeTab?.key) return;
    clearPendingAutoSave();
    if (isDirtyRef.current && !isReadOnly && onSave && activeTabKeyRef.current) {
      persistAreaGrades(localGradesRef.current, false, activeTabKeyRef.current, activeTab?.name);
    }
    setActiveTab(tab);
  };

  const toggleExpand = (sn) => {
    setExpandedSnMap((prev) => ({ ...prev, [sn]: !prev[sn] }));
  };

  return (
    <div className="space-y-4 animate-fade-in">
      {/* Learning Area Tab Bar */}
      <div className="glass-card p-2 border border-zinc-200 dark:border-zinc-800/80 rounded-xl flex items-center gap-1.5 overflow-x-auto no-scrollbar">
        {areaTabs.map((tab) => {
          const isActive = activeTab?.key === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => handleSwitchAreaTab(tab)}
              className={`px-3.5 py-2 rounded-lg text-xs font-bold whitespace-nowrap transition-all ${
                isActive
                  ? 'bg-emerald-600 text-white shadow-sm shadow-emerald-600/20'
                  : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 hover:text-zinc-900 dark:hover:text-white'
              }`}
            >
              {tab.name}
            </button>
          );
        })}
      </div>

      {/* Header & Controls */}
      <div className="glass-card p-4 sm:p-5 border border-zinc-200 dark:border-zinc-800/80 rounded-xl space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base sm:text-lg font-extrabold text-zinc-900 dark:text-white tracking-tight">
                {activeTab?.name}
              </h2>
              <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60">
                {classLevel} • NaCCA Observation
              </span>
              {isReadOnly && (
                <span className={`inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full ${
                  readOnlyReason === 'locked'
                    ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300'
                    : 'bg-amber-100 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
                }`}>
                  <Lock className="w-3 h-3" /> {readOnlyReason === 'locked' ? 'Locked by Headteacher' : 'Read-Only Term'}
                </span>
              )}
            </div>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
              {assessedCount} of {students.length} learners assessed • Tap proficiency or expand {classLevel} milestones
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {!isReadOnly && onSave && students.length > 0 && (
              <button
                type="button"
                onClick={() => setAbsenteesModalOpen(true)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                  currentAreaAbsentSns.size > 0
                    ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-800 hover:bg-amber-100'
                    : 'bg-zinc-50 dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 border-zinc-200 dark:border-zinc-800 hover:bg-zinc-100'
                }`}
                title="Mark absent learners"
              >
                <UserX className="w-3.5 h-3.5" />
                <span>Absentees{currentAreaAbsentSns.size > 0 ? ` (${currentAreaAbsentSns.size})` : ''}</span>
              </button>
            )}
            {!isReadOnly && (
              <div className="relative">
                <select
                  defaultValue=""
                  onChange={(e) => {
                    if (e.target.value) {
                      handleBulkFillUnassessed(e.target.value);
                      e.target.value = '';
                    }
                  }}
                  className="bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-1.5 text-xs font-semibold text-zinc-700 dark:text-zinc-300 outline-none focus:ring-1 focus:ring-emerald-500 cursor-pointer"
                >
                  <option value="" disabled>Mark Unassessed As...</option>
                  {KG_PROFICIENCY_SCALE.map((tier) => (
                    <option key={tier.code} value={tier.code}>
                      {tier.code} — {tier.label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {!isReadOnly && onSave && (
              <button
                type="button"
                onClick={() => persistAreaGrades(localGradesRef.current, true, activeTabKeyRef.current, activeTab?.name)}
                disabled={saveStatus === 'saving'}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-white text-xs font-bold shadow-sm transition-colors disabled:opacity-60 ${
                  saveStatus === 'error'
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : saveStatus === 'offline'
                      ? 'bg-amber-600 hover:bg-amber-700'
                      : 'bg-emerald-600 hover:bg-emerald-700'
                }`}
              >
                {saveStatus === 'saving' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : saveStatus === 'saved' ? (
                  <Check className="w-3.5 h-3.5" />
                ) : saveStatus === 'offline' ? (
                  <CloudOff className="w-3.5 h-3.5" />
                ) : saveStatus === 'error' ? (
                  <AlertTriangle className="w-3.5 h-3.5" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                <span>
                  {saveStatus === 'saving'
                    ? 'Saving...'
                    : saveStatus === 'saved'
                      ? 'Saved'
                      : saveStatus === 'pending'
                        ? 'Unsaved • Save Now'
                        : saveStatus === 'offline'
                          ? 'Saved Offline'
                          : saveStatus === 'error'
                            ? 'Retry Save'
                            : 'Save Progress'}
                </span>
              </button>
            )}
          </div>
        </div>

        {/* Scale Key + Search Row */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pt-2 border-t border-zinc-200/80 dark:border-zinc-800/80">
          <div className="flex flex-wrap items-center gap-1.5">
            {KG_PROFICIENCY_SCALE.map((tier) => {
              const cls = TONE_BADGE_CLASSES[tier.tone] || TONE_BADGE_CLASSES.zinc;
              return (
                <span
                  key={tier.code}
                  title={tier.description}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold border ${cls.pill}`}
                >
                  <span>{tier.code}</span>
                  <span className="font-medium opacity-85">= {tier.label}</span>
                </span>
              );
            })}
          </div>

          <div className="relative w-full lg:w-64">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search learner name..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-lg text-zinc-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-500"
            />
          </div>
        </div>
      </div>

      {/* Learner List */}
      {students.length === 0 ? (
        <div className="glass-card p-10 text-center border border-zinc-200 dark:border-zinc-800/80 rounded-xl text-sm text-zinc-500 dark:text-zinc-400">
          No learners on the class roster yet. Add Kindergarten learners in the <strong>Roster</strong> tab first.
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredStudents.map((student) => {
            const entry = localGrades[student.sn] || { mode: 'kg', rating: '', indicators: {}, note: '' };
            const activeMeta = getKgProficiencyMeta(entry.rating);
            const isExpanded = Boolean(expandedSnMap[student.sn]);
            const ratedIndicatorCount = areaIndicators.filter((ind) =>
              Boolean(normalizeKgRatingCode(entry.indicators?.[ind.id]))
            ).length;
            const learnerDob = student?.dateOfBirth || student?.dob || '';
            const ageYears = learnerDob ? calculateAgeFromDob(learnerDob) : null;

            return (
              <div
                key={student.sn}
                className="glass-card border border-zinc-200 dark:border-zinc-800/80 rounded-xl overflow-hidden transition-colors"
              >
                <div className="p-3.5 sm:px-4 sm:py-3 flex flex-col lg:flex-row lg:items-center gap-3 justify-between">
                  {/* Left: Learner Identity + Expand Trigger */}
                  <div className="flex items-start sm:items-center gap-2.5 min-w-0 lg:w-64 shrink-0">
                    <button
                      type="button"
                      onClick={() => toggleExpand(student.sn)}
                      className="mt-0.5 sm:mt-0 p-1 rounded-md text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors shrink-0"
                      title="Expand observable milestones"
                    >
                      {isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                    </button>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-mono font-bold text-zinc-400">
                          #{student.sn}
                        </span>
                        <span className="text-xs sm:text-sm font-bold text-zinc-900 dark:text-white truncate">
                          {student.name}
                        </span>
                        {entry.examAbsent && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                            ABS
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 mt-0.5 text-[10px] text-zinc-500 dark:text-zinc-400">
                        <span>{student.gender || 'Learner'}</span>
                        {ageYears !== null && <span>• {ageYears} yrs</span>}
                        <button
                          type="button"
                          onClick={() => toggleExpand(student.sn)}
                          className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-semibold hover:underline"
                        >
                          <Sparkles className="w-2.5 h-2.5" />
                          Milestones ({ratedIndicatorCount}/{areaIndicators.length})
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Middle: 4-Tier Proficiency Selector Pills */}
                  <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                    {KG_PROFICIENCY_SCALE.map((tier) => {
                      const selected = entry.rating === tier.code;
                      const toneCfg = TONE_BADGE_CLASSES[tier.tone] || TONE_BADGE_CLASSES.zinc;
                      return (
                        <button
                          key={tier.code}
                          type="button"
                          disabled={isReadOnly}
                          onClick={() => handleSetRating(student.sn, tier.code)}
                          title={`${tier.label}: ${tier.description}`}
                          className={`px-2.5 py-1.5 rounded-lg text-[11px] font-extrabold border transition-all disabled:opacity-60 ${
                            selected ? toneCfg.active : toneCfg.idle
                          }`}
                        >
                          {tier.code}
                        </button>
                      );
                    })}
                    <span
                      className={`ml-1 text-[10px] font-bold px-2 py-0.5 rounded-md border ${
                        (TONE_BADGE_CLASSES[activeMeta.tone] || TONE_BADGE_CLASSES.zinc).pill
                      }`}
                    >
                      {activeMeta.label}
                    </span>
                  </div>

                  {/* Right: Qualitative Teacher Observation Note */}
                  <div className="flex-1 min-w-[200px] lg:max-w-sm">
                    <input
                      type="text"
                      disabled={isReadOnly}
                      value={entry.note || ''}
                      onChange={(e) => handleNoteChange(student.sn, e.target.value)}
                      onBlur={handleNoteBlur}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.currentTarget.blur();
                        }
                      }}
                      placeholder={`Observation note for ${activeTab?.name}...`}
                      className="w-full px-3 py-1.5 text-xs bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200 dark:border-zinc-800 rounded-lg text-zinc-800 dark:text-zinc-200 placeholder:text-zinc-400 focus:outline-none focus:ring-1 focus:ring-emerald-500 disabled:opacity-60"
                    />
                  </div>
                </div>

                {/* Expandable Age-Specific Milestone Indicators */}
                {isExpanded && (
                  <div className="px-4 py-3 bg-zinc-50/90 dark:bg-zinc-950/60 border-t border-zinc-200/80 dark:border-zinc-800/80 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                        {classLevel} Observable Milestones — {activeTab?.name} (Rating updates automatically)
                      </span>
                      {!isReadOnly && ratedIndicatorCount > 0 && (
                        <button
                          type="button"
                          onClick={() => handleClearIndicators(student.sn)}
                          className="text-[10px] font-semibold text-zinc-500 hover:text-rose-600 dark:hover:text-rose-400"
                        >
                          Clear Milestones
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                      {areaIndicators.map((ind) => {
                        const indRating = normalizeKgRatingCode(entry.indicators?.[ind.id]);
                        return (
                          <div
                            key={ind.id}
                            className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-white dark:bg-zinc-900/80 border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2"
                          >
                            <span className="text-[11px] font-medium text-zinc-700 dark:text-zinc-300 leading-snug">
                              {ind.label}
                            </span>
                            <div className="flex items-center gap-1 shrink-0">
                              {KG_PROFICIENCY_SCALE.map((tier) => {
                                const picked = indRating === tier.code;
                                const toneCfg = TONE_BADGE_CLASSES[tier.tone] || TONE_BADGE_CLASSES.zinc;
                                return (
                                  <button
                                    key={tier.code}
                                    type="button"
                                    disabled={isReadOnly}
                                    onClick={() => handleSetIndicatorRating(student.sn, ind.id, tier.code)}
                                    title={tier.label}
                                    className={`px-2 py-1 rounded text-[10px] font-extrabold border transition-all disabled:opacity-60 ${
                                      picked ? toneCfg.active : toneCfg.idle
                                    }`}
                                  >
                                    {tier.code}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <ExamAbsenteesModal
        isOpen={absenteesModalOpen}
        onClose={() => setAbsenteesModalOpen(false)}
        students={students}
        activeSubjectName={activeTab?.name || 'Learning Area'}
        currentSubjectAbsentSns={currentAreaAbsentSns}
        allSubjectsAbsentSns={allAreasAbsentSns}
        canApplyAllSubjects={areaTabs.length > 1 && typeof onSaveMultipleSubjects === 'function'}
        subjectCount={areaTabs.length}
        onApply={handleApplyKgAbsentees}
        itemLabel="learning area"
      />
    </div>
  );
}
