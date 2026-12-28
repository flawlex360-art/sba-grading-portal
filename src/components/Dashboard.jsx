import React, { useState, useEffect } from 'react';
import { Save, School, Calendar, Users, Award, Percent, Check } from 'lucide-react';
import { resolveSchoolLevel, SCHOOL_LEVELS } from '../constants/curriculum';
import {
  resolveHeadTeacherName,
  isPlaceholderTeacherName,
  DEFAULT_TIMES_OPEN,
  sanitizeWholeNumberInput,
} from '../utils/schoolDataHandlers';

export default function Dashboard({ metadata, institution, onSave, onStartNewYear, onExportYearlyData, students, computedResults, teacherSubjects, isReadOnly, readOnlyReason = null, viewingTerm }) {
  const normalizeEditableMeta = (meta) => ({
    ...(meta || {}),
    teacherName: isPlaceholderTeacherName(meta?.teacherName) ? '' : (meta?.teacherName || ''),
    timesOpen:
      meta?.timesOpen !== undefined && meta?.timesOpen !== null && String(meta.timesOpen).trim() !== ''
        ? sanitizeWholeNumberInput(meta.timesOpen)
        : String(DEFAULT_TIMES_OPEN),
    rollNumber:
      meta?.rollNumber !== undefined && meta?.rollNumber !== null && Number(meta.rollNumber) > 0
        ? sanitizeWholeNumberInput(meta.rollNumber)
        : '',
  });
  const [formData, setFormData] = useState(() => normalizeEditableMeta(metadata));
  const [isSaving, setIsSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [resetInput, setResetInput] = useState('');
  const [newYearInput, setNewYearInput] = useState('');

  useEffect(() => {
    setFormData(normalizeEditableMeta(metadata));
  }, [metadata]);

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData(prev => ({
      ...prev,
      [name]: name === 'timesOpen' || name === 'rollNumber' ? sanitizeWholeNumberInput(value) : value
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const parsedTimesOpen = parseInt(String(formData.timesOpen ?? ''), 10);
    const safeTimesOpen = Number.isFinite(parsedTimesOpen) && parsedTimesOpen >= 1
      ? parsedTimesOpen
      : DEFAULT_TIMES_OPEN;
    const rawRoll = String(formData.rollNumber ?? '').trim();
    const parsedRoll = rawRoll === '' ? 0 : (parseInt(rawRoll, 10) || 0);
    setIsSaving(true);
    await onSave({
      ...formData,
      timesOpen: safeTimesOpen,
      rollNumber: parsedRoll,
    });
    setIsSaving(false);
    setSaveSuccess(true);
    setTimeout(() => setSaveSuccess(false), 2000);
  };

  const handleResetConfirm = async () => {
    if (resetInput === 'CONFIRM' && newYearInput) {
      await onStartNewYear(newYearInput);
      setShowResetConfirm(false);
      setResetInput('');
      setNewYearInput('');
    }
  };

  // Calculate statistics
  const schoolLevel = resolveSchoolLevel(metadata?.classLevel, metadata?.level);
  const isKgMode = schoolLevel === SCHOOL_LEVELS.KG || computedResults.some((s) => s?.isKgResult);
  const totalStudents = students.length;
  const subjectCount = teacherSubjects?.length || (isKgMode ? 4 : 10);
  const maxScore = subjectCount * 100;

  const assessedKgStudents = isKgMode
    ? computedResults.filter((s) => (s.assessedCount || 0) > 0 && typeof s.readinessScore === 'number')
    : [];

  const classAverage = isKgMode
    ? (assessedKgStudents.length > 0
        ? (assessedKgStudents.reduce((acc, s) => acc + s.readinessScore, 0) / assessedKgStudents.length).toFixed(1)
        : 0)
    : (totalStudents > 0
        ? (computedResults.reduce((acc, s) => acc + (s.overallTotal || 0), 0) / totalStudents).toFixed(2)
        : 0);

  const passingStudents = isKgMode
    ? computedResults.filter(
        (s) => (s.masteryCounts?.IND || 0) + (s.masteryCounts?.DEV || 0) > 0 && (s.masteryCounts?.NYS || 0) === 0
      ).length
    : computedResults.filter((s) => {
        const avg = (s.overallTotal || 0) / subjectCount;
        return avg >= 40;
      }).length;

  const passRate = totalStudents > 0
    ? ((passingStudents / totalStudents) * 100).toFixed(1)
    : 0;

  // Display Number on Roll (uses metadata custom value or falls back to roster count)
  const numericRoll = parseInt(String(formData.rollNumber ?? ''), 10);
  const rollNumberDisplay = Number.isFinite(numericRoll) && numericRoll > 0
    ? numericRoll
    : totalStudents;
  const adminHeadTeacherName = resolveHeadTeacherName(institution, formData);

  return (
    <div className="space-y-6">
      {/* Sleek KPI Row (2-per-row on mobile, 4-per-row on desktop) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
        <div className="glass-card p-3 sm:p-5 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4 min-w-0">
          <div className="w-8 h-8 sm:w-auto sm:h-auto p-1.5 sm:p-3 rounded-lg bg-blue-500/10 text-blue-500 flex items-center justify-center shrink-0">
            <School className="w-4 h-4 sm:w-6 sm:h-6" />
          </div>
          <div className="min-w-0">
            <div className="text-[11px] sm:text-xs text-zinc-500 dark:text-zinc-400 font-medium truncate">District &amp; School</div>
            <div className="text-xs sm:text-sm font-semibold tracking-tight line-clamp-2 sm:truncate sm:max-w-[200px] leading-snug" title={metadata.schoolName}>
              {metadata.schoolName}
            </div>
            <div className="text-[11px] sm:text-xs text-zinc-400 truncate">{metadata.district}</div>
          </div>
        </div>

        <div className="glass-card p-3 sm:p-5 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4 min-w-0">
          <div className="w-8 h-8 sm:w-auto sm:h-auto p-1.5 sm:p-3 rounded-lg bg-indigo-500/10 text-indigo-500 flex items-center justify-center shrink-0">
            <Users className="w-4 h-4 sm:w-6 sm:h-6" />
          </div>
          <div className="min-w-0">
            <div className="text-[11px] sm:text-xs text-zinc-500 dark:text-zinc-400 font-medium truncate">Number on Roll</div>
            <div className="text-xl sm:text-2xl font-bold tracking-tight leading-tight">{rollNumberDisplay}</div>
            <div className="text-[11px] sm:text-xs text-zinc-400 truncate">Class: {metadata.classLevel} (Roster: {totalStudents})</div>
          </div>
        </div>

        <div className="glass-card p-3 sm:p-5 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4 min-w-0">
          <div className="w-8 h-8 sm:w-auto sm:h-auto p-1.5 sm:p-3 rounded-lg bg-emerald-500/10 text-emerald-500 flex items-center justify-center shrink-0">
            <Award className="w-4 h-4 sm:w-6 sm:h-6" />
          </div>
          <div className="min-w-0">
            <div className="text-[11px] sm:text-xs text-zinc-500 dark:text-zinc-400 font-medium truncate">
              {isKgMode ? 'Mean Mastery Index' : 'Class Average Total'}
            </div>
            <div className="text-lg sm:text-2xl font-bold tracking-tight text-emerald-600 dark:text-emerald-400 leading-tight">
              {isKgMode ? (
                <>{classAverage}%</>
              ) : (
                <>
                  {classAverage} <span className="text-[11px] sm:text-xs font-normal text-zinc-400">/ {maxScore}</span>
                </>
              )}
            </div>
            <div className="text-[11px] sm:text-xs text-zinc-400 truncate">
              {isKgMode
                ? `${subjectCount} Core Learning Areas`
                : `Avg. per subject: ${totalStudents > 0 ? (classAverage / subjectCount).toFixed(1) : 0}%`}
            </div>
          </div>
        </div>

        <div className="glass-card p-3 sm:p-5 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4 min-w-0">
          <div className="w-8 h-8 sm:w-auto sm:h-auto p-1.5 sm:p-3 rounded-lg bg-amber-500/10 text-amber-500 flex items-center justify-center shrink-0">
            <Percent className="w-4 h-4 sm:w-6 sm:h-6" />
          </div>
          <div className="min-w-0">
            <div className="text-[11px] sm:text-xs text-zinc-500 dark:text-zinc-400 font-medium truncate">
              {isKgMode ? 'On-Track Learners' : 'Pass Rate'}
            </div>
            <div className="text-xl sm:text-2xl font-bold tracking-tight text-amber-600 dark:text-amber-400 leading-tight">
              {passRate}%
            </div>
            <div className="text-[11px] sm:text-xs text-zinc-400 truncate">
              {isKgMode ? 'Developing / Independent overall' : 'Scoring D (40%) or above'}
            </div>
          </div>
        </div>
      </div>

      {/* Main Settings Panel */}
      <div className="glass-card p-6 max-w-3xl mx-auto border border-zinc-200 dark:border-zinc-800">
        <div className="flex items-center gap-2 border-b border-zinc-200 dark:border-zinc-800 pb-4 mb-6 relative">
          {isReadOnly && (
            <div className="absolute top-0 right-0">
              <span className={`px-3 py-1 text-xs font-bold rounded-lg border ${
                readOnlyReason === 'locked'
                  ? 'bg-rose-100 dark:bg-rose-900/60 text-rose-800 dark:text-rose-200 border-rose-300 dark:border-rose-700'
                  : 'bg-amber-100 dark:bg-amber-900/80 text-amber-800 dark:text-amber-400 border-amber-300 dark:border-amber-700'
              }`}>
                {readOnlyReason === 'locked'
                  ? `${viewingTerm} Locked by Headteacher`
                  : `Archived Term: ${viewingTerm} (Read-Only)`}
              </span>
            </div>
          )}
          <Calendar className="w-5 h-5 text-blue-500" />
          <h2 className="text-lg font-bold tracking-tight">Class Metadata & Configuration</h2>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          
          {/* Read-Only Admin Controls */}
          <div className="bg-zinc-100/50 dark:bg-zinc-900/20 border border-zinc-200 dark:border-zinc-800/80 rounded-xl p-4 space-y-4">
            <div className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest border-b border-zinc-200 dark:border-zinc-800 pb-1.5 mb-2">
              Admin Provisioned Settings (Read-Only)
            </div>
            
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-[10px] font-bold text-zinc-500 dark:text-zinc-400 mb-1">SCHOOL NAME</label>
                <input
                  type="text"
                  disabled
                  value={formData.schoolName}
                  className="w-full bg-zinc-100 dark:bg-zinc-900/40 border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-xs text-zinc-500 dark:text-zinc-400 cursor-not-allowed font-medium"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-zinc-500 dark:text-zinc-400 mb-1">DISTRICT</label>
                <input
                  type="text"
                  disabled
                  value={formData.district}
                  className="w-full bg-zinc-100 dark:bg-zinc-900/40 border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-xs text-zinc-500 dark:text-zinc-400 cursor-not-allowed font-medium"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-zinc-500 dark:text-zinc-400 mb-1">HEADTEACHER'S NAME</label>
                <input
                  type="text"
                  disabled
                  readOnly
                  value={adminHeadTeacherName}
                  placeholder="Set by Headteacher / School Admin"
                  className="w-full bg-zinc-100 dark:bg-zinc-900/40 border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-xs text-zinc-500 dark:text-zinc-400 cursor-not-allowed font-medium"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-[10px] font-bold text-zinc-500 dark:text-zinc-400 mb-1">CLASS LEVEL</label>
                <input
                  type="text"
                  disabled
                  value={formData.classLevel}
                  className="w-full bg-zinc-100 dark:bg-zinc-900/40 border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-xs text-zinc-500 dark:text-zinc-400 cursor-not-allowed font-medium"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-zinc-500 dark:text-zinc-400 mb-1">TERM</label>
                <input
                  type="text"
                  disabled
                  value={
                    viewingTerm === "Term 1" ? "ONE" :
                    viewingTerm === "Term 2" ? "TWO" :
                    viewingTerm === "Term 3" ? "THREE" :
                    (viewingTerm || formData.term || "")
                  }
                  className="w-full bg-zinc-100 dark:bg-zinc-900/40 border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-xs text-zinc-500 dark:text-zinc-400 cursor-not-allowed font-medium"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-zinc-500 dark:text-zinc-400 mb-1">ACADEMIC YEAR</label>
                <input
                  type="text"
                  disabled
                  value={formData.academicYear}
                  className="w-full bg-zinc-100 dark:bg-zinc-900/40 border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-xs text-zinc-500 dark:text-zinc-400 cursor-not-allowed font-medium"
                />
              </div>
            </div>
          </div>

          {/* Editable Teacher Controls */}
          <div className="space-y-4 pt-2">
            <div className="text-[10px] font-bold text-indigo-650 dark:text-indigo-400 uppercase tracking-widest border-b border-zinc-200 dark:border-zinc-800 pb-1.5 mb-2">
              Class Administration (Editable by Teacher)
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-[10px] font-bold text-zinc-500 dark:text-zinc-400 mb-1">TEACHER'S NAME</label>
                <input
                  type="text"
                  name="teacherName"
                  value={formData.teacherName || ''}
                  onChange={handleChange}
                  placeholder="Enter your name"
                  disabled={isReadOnly}
                  required
                  className="w-full bg-white dark:bg-[#09090b] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 font-medium disabled:opacity-50"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-zinc-500 dark:text-zinc-400 mb-1">NUMBER ON ROLL</label>
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  name="rollNumber"
                  value={formData.rollNumber ?? ''}
                  onFocus={(e) => e.target.select()}
                  onChange={handleChange}
                  placeholder={`Auto (${totalStudents})`}
                  disabled={isReadOnly}
                  className="w-full bg-white dark:bg-[#09090b] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 font-medium disabled:opacity-50"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-[10px] font-bold text-zinc-500 dark:text-zinc-400 mb-1">TOTAL SCHOOL DAYS OPEN</label>
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  name="timesOpen"
                  value={formData.timesOpen ?? ''}
                  onFocus={(e) => e.target.select()}
                  onChange={handleChange}
                  placeholder={String(DEFAULT_TIMES_OPEN)}
                  required
                  disabled={isReadOnly}
                  className="w-full bg-white dark:bg-[#09090b] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 font-medium disabled:opacity-50"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-zinc-500 dark:text-zinc-400 mb-1">VACATION DATE</label>
                <input
                  type="date"
                  name="date"
                  value={formData.date}
                  onChange={handleChange}
                  required
                  disabled={isReadOnly}
                  className="w-full bg-white dark:bg-[#09090b] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 font-medium disabled:opacity-50"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-zinc-500 dark:text-zinc-400 mb-1">NEXT TERM BEGINS</label>
                <input
                  type="date"
                  name="nextTermBegins"
                  value={formData.nextTermBegins}
                  onChange={handleChange}
                  required
                  disabled={isReadOnly}
                  className="w-full bg-white dark:bg-[#09090b] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 font-medium disabled:opacity-50"
                />
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-zinc-200 dark:border-zinc-800 flex justify-end">
            <button
              type="submit"
              disabled={isSaving || saveSuccess || isReadOnly}
              className={`text-white rounded-lg px-6 py-2.5 text-sm font-semibold flex items-center gap-2 transition-all shadow-sm ${
                saveSuccess
                  ? 'bg-emerald-500 hover:bg-emerald-600'
                  : 'bg-blue-600 hover:bg-blue-700'
              } disabled:opacity-50`}
            >
              {saveSuccess ? (
                <>
                  <Check className="w-4 h-4" />
                  Saved!
                </>
              ) : (
                <>
                  <Save className="w-4 h-4" />
                  {isSaving ? "Saving..." : "Save Settings"}
                </>
              )}
            </button>
          </div>
        </form>



      </div>
    </div>
  );
}
