import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ClipboardCheck,
  Loader2,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import {
  buildRepeatLabel,
  isFinalBeceClass,
  resolveNextClass,
} from '../constants/promotionMap';
import { useAndroidBackButton } from '../utils/mobileUxHelpers';

function isRepeatChoice(value = '') {
  const low = String(value || '').trim().toLowerCase();
  return low.startsWith('repeat') || low.startsWith('extended readiness');
}

function formatScoreChip(val) {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return '—';
  return `${Math.round(Number(val))}%`;
}

/**
 * One-Screen Term 3 Promotion Sheet Modal
 * Lets Class Teachers and Headteachers review all learners' T1/T2/T3/Annual scores at a glance
 * and toggle Promote/Graduate vs Repeat in one tap (GES Wholesale default) with a single atomic save.
 */
export default function Term3PromotionSheetModal({
  isOpen,
  onClose,
  students = [],
  promotionMap = {},
  classLevel = '',
  isKgMode = false,
  onSaveBatchPromotions,
}) {
  const [draftBySn, setDraftBySn] = useState({});
  const [filterMode, setFilterMode] = useState('all'); // 'all' | 'promoting' | 'repeating' | 'below50'
  const [searchQuery, setSearchQuery] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  useAndroidBackButton(isOpen, () => {
    if (!isSaving) onClose();
  });

  const isBeceClass = useMemo(() => isFinalBeceClass(classLevel), [classLevel]);
  const defaultNextLabel = useMemo(
    () => (isBeceClass ? 'Completed / BECE' : resolveNextClass(classLevel)),
    [classLevel, isBeceClass]
  );
  const repeatLabel = useMemo(
    () => buildRepeatLabel(classLevel, isKgMode),
    [classLevel, isKgMode]
  );

  // Hydrate draft decisions whenever modal opens
  useEffect(() => {
    if (!isOpen) return;
    const initial = {};
    students.forEach((stu) => {
      const saved = String(stu?.promotedTo || '').trim();
      const autoVal = promotionMap[stu.sn]?.autoPromotedTo || defaultNextLabel;
      initial[stu.sn] = saved || autoVal;
    });
    setDraftBySn(initial);
    setFilterMode('all');
    setSearchQuery('');
    setIsSaving(false);
  }, [isOpen, students, promotionMap, defaultNextLabel]);

  const rows = useMemo(() => {
    return students.map((stu) => {
      const info = promotionMap[stu.sn] || {};
      const currentVal = String(draftBySn[stu.sn] ?? stu.promotedTo ?? info.autoPromotedTo ?? defaultNextLabel).trim();
      const repeating = isRepeatChoice(currentVal);
      const savedVal = String(stu.promotedTo || '').trim();
      const autoVal = String(info.autoPromotedTo || defaultNextLabel).trim();
      const effectiveSaved = savedVal || autoVal;
      const isModified = currentVal !== effectiveSaved;
      const below50 = !isKgMode && info.annualScore !== null && info.annualScore !== undefined && Number(info.annualScore) < 50;
      return {
        stu,
        info,
        currentVal,
        repeating,
        isModified,
        below50,
      };
    });
  }, [students, promotionMap, draftBySn, defaultNextLabel, isKgMode]);

  const counts = useMemo(() => {
    let promoting = 0;
    let repeating = 0;
    let below50 = 0;
    let modified = 0;
    rows.forEach((r) => {
      if (r.repeating) repeating += 1;
      else promoting += 1;
      if (r.below50) below50 += 1;
      if (r.isModified) modified += 1;
    });
    return { total: rows.length, promoting, repeating, below50, modified };
  }, [rows]);

  const visibleRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rows.filter((r) => {
      if (q && !String(r.stu?.name || '').toLowerCase().includes(q)) return false;
      if (filterMode === 'promoting') return !r.repeating;
      if (filterMode === 'repeating') return r.repeating;
      if (filterMode === 'below50') return r.below50;
      return true;
    });
  }, [rows, searchQuery, filterMode]);

  const setLearnerDecision = (sn, value) => {
    setDraftBySn((prev) => ({ ...prev, [sn]: value }));
  };

  const handleResetAllDefault = () => {
    const reset = {};
    students.forEach((stu) => {
      reset[stu.sn] = promotionMap[stu.sn]?.autoPromotedTo || defaultNextLabel;
    });
    setDraftBySn(reset);
  };

  const handleSave = async () => {
    if (isSaving || typeof onSaveBatchPromotions !== 'function') return;
    setIsSaving(true);
    try {
      const payload = {};
      rows.forEach((r) => {
        payload[r.stu.sn] = r.currentVal;
      });
      const ok = await onSaveBatchPromotions(payload);
      if (ok !== false) {
        onClose();
      }
    } finally {
      setIsSaving(false);
    }
  };

  if (!isOpen) return null;

  const promoteActionText = isBeceClass
    ? 'BECE'
    : isKgMode
      ? `→ ${defaultNextLabel}`
      : `→ ${defaultNextLabel}`;

  return (
    <div
      className="fixed inset-0 z-50 bg-zinc-950/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 no-print"
      onClick={() => !isSaving && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="term3-promo-sheet-title"
        className="w-full sm:max-w-3xl modal-max-h-tall flex flex-col bg-white dark:bg-[#0c0c0f] rounded-t-2xl sm:rounded-2xl border border-zinc-200 dark:border-zinc-800 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-zinc-100 dark:border-zinc-800 space-y-3 shrink-0">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <div className="p-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 shrink-0">
                <ClipboardCheck className="w-4 h-4" />
              </div>
              <div>
                <h3
                  id="term3-promo-sheet-title"
                  className="text-sm sm:text-base font-bold text-zinc-900 dark:text-zinc-100"
                >
                  Term 3 Promotion Sheet — {classLevel || 'Class'}
                </h3>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                  {isBeceClass
                    ? 'Final Year (Basic 9): All learners default to Completed / BECE unless explicitly marked Repeat.'
                    : `GES Wholesale Default: All learners advance to ${defaultNextLabel} unless you mark specific learners to repeat.`}
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={isSaving}
              onClick={onClose}
              aria-label="Close promotion sheet"
              className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-40"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Filter Pills + Search + Reset */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setFilterMode('all')}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors ${
                  filterMode === 'all'
                    ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                    : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300'
                }`}
              >
                All <span className="opacity-75 tabular-nums">{counts.total}</span>
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('promoting')}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors ${
                  filterMode === 'promoting'
                    ? 'bg-emerald-600 text-white'
                    : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-800'
                }`}
              >
                {isBeceClass ? 'Graduating' : 'Promoting'}{' '}
                <span className="tabular-nums">{counts.promoting}</span>
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('repeating')}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors ${
                  filterMode === 'repeating'
                    ? 'bg-amber-600 text-white'
                    : 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800'
                }`}
              >
                Repeating <span className="tabular-nums">{counts.repeating}</span>
              </button>
              {!isKgMode && counts.below50 > 0 && (
                <button
                  type="button"
                  onClick={() => setFilterMode('below50')}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors ${
                    filterMode === 'below50'
                      ? 'bg-rose-600 text-white'
                      : 'bg-zinc-100 dark:bg-zinc-800/80 text-zinc-700 dark:text-zinc-300 border border-zinc-200 dark:border-zinc-700'
                  }`}
                >
                  Below 50% <span className="tabular-nums">{counts.below50}</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <div className="relative flex-1 sm:w-44">
                <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search learner..."
                  className="w-full pl-8 pr-2.5 py-1 bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-lg text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                />
              </div>
              <button
                type="button"
                disabled={isSaving}
                onClick={handleResetAllDefault}
                title="Reset everyone back to automatic default"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-700 shrink-0"
              >
                <RotateCcw className="w-3 h-3" />
                Reset
              </button>
            </div>
          </div>
        </div>

        {/* Scrollable Learner List */}
        <div className="flex-1 overflow-y-auto divide-y divide-zinc-100 dark:divide-zinc-800/80">
          {visibleRows.length === 0 ? (
            <div className="py-12 text-center text-xs text-zinc-400">
              No learners match this filter.
            </div>
          ) : (
            visibleRows.map(({ stu, info, currentVal, repeating, below50 }) => {
              const t1 = info.termScores?.['Term 1'];
              const t2 = info.termScores?.['Term 2'];
              const t3 = info.termScores?.['Term 3'];
              const annual = info.annualScore;
              const isCustomNonStandard =
                !repeating &&
                currentVal.toLowerCase() !== defaultNextLabel.toLowerCase();

              return (
                <div
                  key={stu.sn}
                  className={`px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 transition-colors ${
                    repeating
                      ? 'bg-amber-50/45 dark:bg-amber-950/15'
                      : 'hover:bg-zinc-50/70 dark:hover:bg-zinc-900/30'
                  }`}
                >
                  {/* Learner identity + Term score strip */}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-[11px] font-mono text-zinc-400 w-5 shrink-0">
                        {stu.sn}.
                      </span>
                      <span className="text-xs sm:text-sm font-semibold uppercase text-zinc-900 dark:text-zinc-100 truncate">
                        {stu.name}
                      </span>
                      {isCustomNonStandard && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 shrink-0">
                          {currentVal}
                        </span>
                      )}
                    </div>
                    {!isKgMode ? (
                      <div className="pl-7 mt-0.5 flex items-center flex-wrap gap-x-2.5 gap-y-0.5 text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums">
                        <span>T1: <strong className="text-zinc-700 dark:text-zinc-300">{formatScoreChip(t1)}</strong></span>
                        <span>T2: <strong className="text-zinc-700 dark:text-zinc-300">{formatScoreChip(t2)}</strong></span>
                        <span>T3: <strong className="text-zinc-700 dark:text-zinc-300">{formatScoreChip(t3)}</strong></span>
                        <span
                          className={`px-1.5 py-0.2 rounded font-bold ${
                            annual === null || annual === undefined
                              ? 'bg-zinc-100 dark:bg-zinc-800 text-zinc-500'
                              : below50
                                ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                                : 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                          }`}
                        >
                          Annual: {annual !== null && annual !== undefined ? `${annual}%` : 'N/A'}
                        </span>
                      </div>
                    ) : (
                      <div className="pl-7 mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                        {info.readinessStatus || 'Ready to Transition'}
                      </div>
                    )}
                  </div>

                  {/* 1-Tap Promote / Repeat Toggle */}
                  <div className="pl-7 sm:pl-0 inline-flex items-center rounded-lg bg-zinc-100 dark:bg-zinc-900 p-0.5 border border-zinc-200 dark:border-zinc-800 shrink-0 self-start sm:self-center">
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => setLearnerDecision(stu.sn, defaultNextLabel)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-all whitespace-nowrap ${
                        !repeating
                          ? 'bg-emerald-600 text-white shadow-sm'
                          : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
                      }`}
                    >
                      {promoteActionText}
                    </button>
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => setLearnerDecision(stu.sn, repeatLabel)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-all whitespace-nowrap ${
                        repeating
                          ? 'bg-amber-600 text-white shadow-sm'
                          : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
                      }`}
                    >
                      Repeat
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Sticky Footer */}
        <div className="p-3.5 sm:p-4 border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50/90 dark:bg-zinc-900/70 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="text-xs text-zinc-600 dark:text-zinc-300 font-medium tabular-nums">
            <strong className="text-emerald-700 dark:text-emerald-400">{counts.promoting}</strong>{' '}
            {isBeceClass ? 'Graduating' : 'Promoting'} ·{' '}
            <strong className="text-amber-700 dark:text-amber-400">{counts.repeating}</strong> Repeating
            {counts.modified > 0 && (
              <span className="text-zinc-400"> · {counts.modified} updated</span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isSaving}
              onClick={onClose}
              className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-700 disabled:opacity-40"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isSaving || students.length === 0}
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm disabled:opacity-45"
            >
              {isSaving ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Saving...
                </>
              ) : (
                <>
                  <Check className="w-3.5 h-3.5" />
                  Save Promotion Decisions
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
