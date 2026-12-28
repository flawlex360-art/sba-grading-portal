import React, { useMemo, useState } from 'react';
import { Search, UserX, X, Check } from 'lucide-react';
import { useAndroidBackButton } from '../utils/mobileUxHelpers';

/**
 * Clean, zero-clutter modal for marking exam absentees without adding per-row checkboxes
 * to the Gradebook or Roster tables. Supports marking a learner absent for the current
 * subject only or across all subjects (Class Teachers / Form Masters).
 */
export default function ExamAbsenteesModal({
  isOpen,
  onClose,
  students = [],
  activeSubjectName = '',
  currentSubjectAbsentSns = new Set(),
  allSubjectsAbsentSns = new Set(),
  canApplyAllSubjects = false,
  subjectCount = 1,
  onApply,
  itemLabel = 'subject', // 'subject' | 'learning area'
}) {
  const [scope, setScope] = useState('single'); // 'single' | 'all'
  const [search, setSearch] = useState('');
  const [selectedSns, setSelectedSns] = useState(() => new Set(currentSubjectAbsentSns));
  const [isApplying, setIsApplying] = useState(false);

  useAndroidBackButton(Boolean(isOpen), onClose);

  React.useEffect(() => {
    if (!isOpen) return;
    setSearch('');
    setScope('single');
    setSelectedSns(new Set(currentSubjectAbsentSns));
  }, [isOpen, currentSubjectAbsentSns]);

  const handleScopeSwitch = (nextScope) => {
    setScope(nextScope);
    if (nextScope === 'all') {
      setSelectedSns(new Set(allSubjectsAbsentSns));
    } else {
      setSelectedSns(new Set(currentSubjectAbsentSns));
    }
  };

  const filteredStudents = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return students;
    return students.filter(
      (s) =>
        String(s.name || '').toLowerCase().includes(q) ||
        String(s.sn || '').includes(q)
    );
  }, [students, search]);

  if (!isOpen) return null;

  const toggleStudent = (sn) => {
    setSelectedSns((prev) => {
      const next = new Set(prev);
      if (next.has(sn)) next.delete(sn);
      else next.add(sn);
      return next;
    });
  };

  const handleSaveAbsentees = async () => {
    if (isApplying || typeof onApply !== 'function') return;
    setIsApplying(true);
    try {
      await onApply({
        scope: canApplyAllSubjects ? scope : 'single',
        absentSns: Array.from(selectedSns),
      });
      onClose();
    } finally {
      setIsApplying(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-zinc-950/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="glass-card bg-white dark:bg-[#0c0c0f] w-full sm:max-w-md modal-max-h flex flex-col rounded-t-2xl sm:rounded-xl shadow-2xl border border-zinc-200 dark:border-zinc-800 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <UserX className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-zinc-900 dark:text-white truncate">
                Exam Absentees
              </h3>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                {scope === 'all'
                  ? `Applies across all ${subjectCount} ${itemLabel}s`
                  : activeSubjectName}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            aria-label="Close absentees dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scope Selector + Search */}
        <div className="p-3.5 space-y-2.5 border-b border-zinc-200 dark:border-zinc-800/80">
          {canApplyAllSubjects && (
            <div className="flex items-center gap-1 bg-zinc-100 dark:bg-zinc-900 p-1 rounded-lg">
              <button
                type="button"
                onClick={() => handleScopeSwitch('single')}
                className={`flex-1 py-1.5 px-2.5 rounded-md text-xs font-bold transition-colors truncate ${
                  scope === 'single'
                    ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white shadow-sm'
                    : 'text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200'
                }`}
              >
                This {itemLabel === 'subject' ? 'Subject' : 'Area'} Only
              </button>
              <button
                type="button"
                onClick={() => handleScopeSwitch('all')}
                className={`flex-1 py-1.5 px-2.5 rounded-md text-xs font-bold transition-colors truncate ${
                  scope === 'all'
                    ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white shadow-sm'
                    : 'text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200'
                }`}
              >
                All {subjectCount} {itemLabel === 'subject' ? 'Subjects' : 'Areas'}
              </button>
            </div>
          )}

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search learner name..."
              className="w-full pl-8 pr-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 outline-none focus:ring-1 focus:ring-amber-500"
            />
          </div>
        </div>

        {/* Learner List */}
        <div className="flex-1 overflow-y-auto divide-y divide-zinc-100 dark:divide-zinc-800/70">
          {filteredStudents.map((s) => {
            const isMarked = selectedSns.has(s.sn);
            return (
              <button
                key={s.sn}
                type="button"
                onClick={() => toggleStudent(s.sn)}
                className={`w-full px-4 py-2.5 flex items-center justify-between gap-3 text-left transition-colors ${
                  isMarked
                    ? 'bg-amber-50/80 dark:bg-amber-950/30'
                    : 'hover:bg-zinc-50 dark:hover:bg-zinc-900/50'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="text-[11px] font-mono text-zinc-400 w-5 text-right shrink-0">
                    {s.sn}.
                  </span>
                  <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200 truncate">
                    {s.name}
                  </span>
                </div>
                <span
                  className={`shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-bold border transition-colors ${
                    isMarked
                      ? 'bg-amber-500 text-white border-amber-600'
                      : 'bg-white dark:bg-zinc-900 text-zinc-500 dark:text-zinc-400 border-zinc-200 dark:border-zinc-700'
                  }`}
                >
                  {isMarked ? (
                    <>
                      <Check className="w-3 h-3" /> ABS
                    </>
                  ) : (
                    'Present'
                  )}
                </span>
              </button>
            );
          })}
          {filteredStudents.length === 0 && (
            <div className="p-8 text-center text-xs text-zinc-400">
              No matching learners found.
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2 bg-zinc-50/70 dark:bg-zinc-900/40">
          <span className="text-xs font-semibold text-zinc-600 dark:text-zinc-400">
            {selectedSns.size} marked ABS
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold text-zinc-600 dark:text-zinc-300 bg-zinc-200/70 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isApplying}
              onClick={handleSaveAbsentees}
              className="px-4 py-1.5 rounded-lg text-xs font-bold bg-emerald-ink hover:bg-emerald-900 text-white shadow-sm disabled:opacity-50"
            >
              {isApplying ? 'Applying...' : 'Apply'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
