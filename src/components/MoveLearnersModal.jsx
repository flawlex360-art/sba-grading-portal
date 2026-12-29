import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  Check,
  CheckSquare,
  Loader2,
  Search,
  Square,
  X,
  AlertTriangle,
} from 'lucide-react';
import {
  isSameLevelStreamTransfer,
  suggestDefaultDestinationClassUid,
} from '../utils/learnerTransferHelpers';
import { useAndroidBackButton } from '../utils/mobileUxHelpers';

/**
 * Headteacher modal for promoting repeated learners late (e.g. after probation in Week 1-2)
 * or transferring learners between streams/classes atomically without scrambling marks.
 */
export default function MoveLearnersModal({
  isOpen,
  onClose,
  students = [],
  sourceClassLevel = '',
  availableClasses = [],
  viewingTerm = 'Term 1',
  onConfirmTransfer,
}) {
  const [selectedSns, setSelectedSns] = useState(() => new Set());
  const [searchQuery, setSearchQuery] = useState('');
  const [onlyRepeated, setOnlyRepeated] = useState(false);
  const [targetClassUid, setTargetClassUid] = useState('');
  const [carryOverGrades, setCarryOverGrades] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useAndroidBackButton(isOpen, () => {
    if (!isSubmitting) onClose();
  });

  const repeatedCount = useMemo(
    () => students.filter((s) => s?.rolloverStatus === 'repeated').length,
    [students]
  );

  // Initialize sensible defaults whenever the modal opens
  useEffect(() => {
    if (!isOpen) return;
    setSearchQuery('');
    setOnlyRepeated(false);
    setIsSubmitting(false);

    const defaultTargetUid = suggestDefaultDestinationClassUid(sourceClassLevel, availableClasses);
    setTargetClassUid(defaultTargetUid);

    const defaultTarget = availableClasses.find((c) => c.uid === defaultTargetUid);
    setCarryOverGrades(
      defaultTarget
        ? isSameLevelStreamTransfer(sourceClassLevel, defaultTarget.assignedClass)
        : false
    );

    // Pre-select nothing by default so headteacher explicitly picks learners
    setSelectedSns(new Set());
  }, [isOpen, sourceClassLevel, availableClasses]);

  const targetClassObj = useMemo(
    () => availableClasses.find((c) => c.uid === targetClassUid) || null,
    [availableClasses, targetClassUid]
  );

  const isSameLevelStream = useMemo(
    () =>
      targetClassObj
        ? isSameLevelStreamTransfer(sourceClassLevel, targetClassObj.assignedClass)
        : false,
    [sourceClassLevel, targetClassObj]
  );

  const handleTargetClassChange = (nextUid) => {
    setTargetClassUid(nextUid);
    const nextCls = availableClasses.find((c) => c.uid === nextUid);
    setCarryOverGrades(
      nextCls ? isSameLevelStreamTransfer(sourceClassLevel, nextCls.assignedClass) : false
    );
  };

  const filteredStudents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return students.filter((stu) => {
      if (onlyRepeated && stu?.rolloverStatus !== 'repeated') return false;
      if (q && !String(stu?.name || '').toLowerCase().includes(q)) return false;
      return true;
    });
  }, [students, searchQuery, onlyRepeated]);

  const toggleSn = (sn) => {
    setSelectedSns((prev) => {
      const next = new Set(prev);
      if (next.has(sn)) next.delete(sn);
      else next.add(sn);
      return next;
    });
  };

  const handleSelectRepeatedOnly = () => {
    const repSns = students
      .filter((s) => s?.rolloverStatus === 'repeated')
      .map((s) => s.sn);
    setSelectedSns(new Set(repSns));
    setOnlyRepeated(true);
  };

  const handleSelectVisibleToggle = () => {
    const visibleSns = filteredStudents.map((s) => s.sn);
    const allSelected = visibleSns.length > 0 && visibleSns.every((sn) => selectedSns.has(sn));
    setSelectedSns((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        visibleSns.forEach((sn) => next.delete(sn));
      } else {
        visibleSns.forEach((sn) => next.add(sn));
      }
      return next;
    });
  };

  const handleSubmit = async () => {
    if (isSubmitting || selectedSns.size === 0 || !targetClassObj) return;
    setIsSubmitting(true);
    try {
      const ok = await onConfirmTransfer({
        selectedSns: Array.from(selectedSns),
        targetClass: targetClassObj,
        carryOverGrades,
      });
      if (ok !== false) {
        onClose();
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

  const selectedCount = selectedSns.size;

  return (
    <div
      className="fixed inset-0 z-50 bg-zinc-950/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={() => !isSubmitting && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="move-learners-modal-title"
        className="w-full sm:max-w-lg modal-max-h-tall overflow-y-auto bg-white dark:bg-[#0c0c0f] rounded-t-2xl sm:rounded-2xl border border-zinc-200 dark:border-zinc-800 shadow-2xl p-4 sm:p-5 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <div className="p-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 shrink-0">
              <ArrowRightLeft className="w-4 h-4" />
            </div>
            <div>
              <h3
                id="move-learners-modal-title"
                className="text-sm sm:text-base font-bold text-zinc-900 dark:text-zinc-100"
              >
                Move / Late-Promote Learners
              </h3>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                Move learners out of <strong>{sourceClassLevel || 'this class'}</strong> ({viewingTerm}) into another class. All remaining learners&apos; marks stay safely aligned.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Step 1: Destination Class */}
        <div className="space-y-1.5">
          <label className="block text-[11px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
            1. Destination Class
          </label>
          {availableClasses.length === 0 ? (
            <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              No other classes exist in this school yet.
            </div>
          ) : (
            <select
              value={targetClassUid}
              disabled={isSubmitting}
              onChange={(e) => handleTargetClassChange(e.target.value)}
              className="w-full bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-xl px-3 py-2 text-xs sm:text-sm font-semibold text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
            >
              {availableClasses.map((cls) => (
                <option key={cls.uid} value={cls.uid}>
                  {cls.assignedClass} — {cls.name || 'Class Teacher'}
                </option>
              ))}
            </select>
          )}
        </div>

        {/* Step 2: Select Learners */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <label className="block text-[11px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              2. Select Learners ({selectedCount} selected)
            </label>
            <div className="flex items-center gap-1.5">
              {repeatedCount > 0 && (
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={handleSelectRepeatedOnly}
                  className={`px-2 py-1 rounded-md text-[11px] font-semibold border transition-colors ${
                    onlyRepeated
                      ? 'bg-amber-600 text-white border-amber-600'
                      : 'bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800 hover:bg-amber-100'
                  }`}
                >
                  Select Repeated ({repeatedCount})
                </button>
              )}
              {onlyRepeated && (
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => setOnlyRepeated(false)}
                  className="px-2 py-1 rounded-md text-[11px] font-semibold bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300"
                >
                  Show All
                </button>
              )}
              <button
                type="button"
                disabled={isSubmitting || filteredStudents.length === 0}
                onClick={handleSelectVisibleToggle}
                className="px-2 py-1 rounded-md text-[11px] font-semibold bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-zinc-700 disabled:opacity-40"
              >
                {filteredStudents.length > 0 && filteredStudents.every((s) => selectedSns.has(s.sn))
                  ? 'Clear Visible'
                  : 'Select Visible'}
              </button>
            </div>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search learner name..."
              className="w-full pl-8 pr-3 py-1.5 bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-lg text-sm sm:text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-1 focus:ring-emerald-500"
            />
          </div>

          <div className="max-h-56 overflow-y-auto border border-zinc-200 dark:border-zinc-800 rounded-xl divide-y divide-zinc-100 dark:divide-zinc-800/70">
            {filteredStudents.length === 0 ? (
              <div className="py-6 text-center text-xs text-zinc-400">
                No learners match this filter.
              </div>
            ) : (
              filteredStudents.map((stu) => {
                const checked = selectedSns.has(stu.sn);
                const isRepeated = stu?.rolloverStatus === 'repeated';
                return (
                  <button
                    key={stu.sn}
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => toggleSn(stu.sn)}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-left transition-colors ${
                      checked
                        ? 'bg-emerald-50/80 dark:bg-emerald-950/30 text-emerald-950 dark:text-emerald-100'
                        : 'hover:bg-zinc-50 dark:hover:bg-zinc-900/50 text-zinc-800 dark:text-zinc-200'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {checked ? (
                        <CheckSquare className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      ) : (
                        <Square className="w-4 h-4 text-zinc-300 dark:text-zinc-600 shrink-0" />
                      )}
                      <span className="text-[11px] font-mono text-zinc-400 w-5 shrink-0">
                        {stu.sn}.
                      </span>
                      <span className="text-xs font-semibold uppercase truncate">
                        {stu.name}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {isRepeated && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                          Repeated
                        </span>
                      )}
                      {stu.gender && stu.gender !== 'U' && (
                        <span className="text-[10px] font-bold text-zinc-400">
                          {stu.gender}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Step 3: Optional Marks Carry-Over */}
        {targetClassObj && (
          <label className="flex items-start gap-2.5 p-3 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200 dark:border-zinc-800 cursor-pointer">
            <input
              type="checkbox"
              checked={carryOverGrades}
              disabled={isSubmitting}
              onChange={(e) => setCarryOverGrades(e.target.checked)}
              className="mt-0.5 rounded border-zinc-300 text-emerald-600 focus:ring-emerald-500"
            />
            <div className="text-xs leading-relaxed">
              <div className="font-semibold text-zinc-800 dark:text-zinc-200">
                Carry over entered {viewingTerm} marks &amp; remarks
              </div>
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                {isSameLevelStream
                  ? `Recommended ON for same-level stream switches (${sourceClassLevel} → ${targetClassObj.assignedClass}).`
                  : `Recommended OFF when promoting to a higher class (${sourceClassLevel} → ${targetClassObj.assignedClass}) so old-class marks stay cleanly separate.`}
              </div>
            </div>
          </label>
        )}

        {/* Footer Actions */}
        <div className="flex items-center justify-end gap-2 pt-1 border-t border-zinc-100 dark:border-zinc-800">
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-700 disabled:opacity-40"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={isSubmitting || selectedCount === 0 || !targetClassObj}
            onClick={handleSubmit}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm disabled:opacity-45 disabled:cursor-not-allowed"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Moving...
              </>
            ) : (
              <>
                <Check className="w-3.5 h-3.5" />
                Move {selectedCount > 0 ? `${selectedCount} ` : ''}to {targetClassObj?.assignedClass || 'Class'}
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
