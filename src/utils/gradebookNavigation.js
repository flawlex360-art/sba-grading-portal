/**
 * Pure navigation and state-synchronization helpers for Gradebook.jsx.
 *
 * Designed so vertical keyboard entry (Enter / Shift+Enter / ArrowDown / ArrowUp)
 * moves cleanly down/up the same score column (especially EXAMS and SBA inputs)
 * without losing rapid keystrokes during background Firestore saves.
 */

export const GRADEBOOK_INPUT_FIELDS = ['gw1', 'test', 'gw2', 'proj', 'exams'];

export const GRADEBOOK_FIELD_LIMITS = {
  gw1: { label: 'TEST 1', max: 20 },
  test: { label: 'GW', max: 30 },
  gw2: { label: 'TEST 2', max: 20 },
  proj: { label: 'PROJ', max: 30 },
  exams: { label: 'EXAMS', max: 100 },
};

const STRICT_SCORE_PATTERN = /^\d*\.?\d*$/;
const EXAM_ABSENT_PATTERN = /^(a|ab|abs)$/i;

/**
 * Returns true when a raw exam input value represents an Absent (`A` / `AB` / `ABS`) shortcut.
 */
export function isExamAbsentValue(rawVal) {
  if (typeof rawVal !== 'string') return false;
  return EXAM_ABSENT_PATTERN.test(rawVal.trim());
}

/**
 * Strictly validates a raw Gradebook score input string.
 * Accepts only empty string or non-negative numeric values (digits 0-9 and at most
 * one decimal point) within the column's maximum score.
 * For the `exams` column only, also accepts `A` / `ABS` as the zero-clutter Absent shortcut.
 *
 * @param {string} field - 'gw1' | 'test' | 'gw2' | 'proj' | 'exams'
 * @param {string} rawVal - Incoming text value
 * @returns {{ valid: true, isAbsent?: boolean, normalizedValue?: string } | { valid: false, reason: 'non-numeric' | 'out-of-range', message: string }}
 */
export function validateGradebookScoreInput(field, rawVal) {
  const val = rawVal === undefined || rawVal === null ? '' : String(rawVal);

  if (val === '') {
    return { valid: true };
  }

  if (field === 'exams' && isExamAbsentValue(val)) {
    return { valid: true, isAbsent: true, normalizedValue: 'ABS' };
  }

  if (!STRICT_SCORE_PATTERN.test(val)) {
    return {
      valid: false,
      reason: 'non-numeric',
      message:
        field === 'exams'
          ? 'Enter a number (0–100) or type A for Absent.'
          : 'Numbers only! Letters, spaces, and symbols are not allowed in the Gradebook.',
    };
  }

  if (val === '.') {
    return { valid: true };
  }

  const parsedVal = Number(val);
  if (!Number.isFinite(parsedVal)) {
    return {
      valid: false,
      reason: 'non-numeric',
      message: 'Numbers only! Please enter a valid numeric score.',
    };
  }

  const limit = GRADEBOOK_FIELD_LIMITS[field];
  if (limit && (parsedVal < 0 || parsedVal > limit.max)) {
    return {
      valid: false,
      reason: 'out-of-range',
      message: `Invalid ${limit.label} score: enter a number between 0 and ${limit.max}.`,
    };
  }

  return { valid: true };
}

/**
 * Computes the navigation action for a keyboard event inside a Gradebook score input.
 *
 * @param {object} params
 * @param {string} params.key - KeyboardEvent.key
 * @param {number} [params.keyCode] - Optional KeyboardEvent.keyCode fallback (mobile soft keyboards)
 * @param {boolean} [params.shiftKey=false] - KeyboardEvent.shiftKey
 * @param {number} params.rowIndex - 0-based index of the active learner row
 * @param {number} params.rowCount - Total number of learner rows
 * @param {string} params.field - Column key ('gw1' | 'test' | 'gw2' | 'proj' | 'exams')
 * @returns {{ action: 'focus' | 'complete-column' | 'blur' | 'none', targetRowIndex?: number, targetField?: string }}
 */
export function getNextCellOnKeyDown({
  key,
  keyCode,
  shiftKey = false,
  rowIndex,
  rowCount,
  field,
}) {
  if (typeof rowIndex !== 'number' || typeof rowCount !== 'number' || rowCount <= 0) {
    return { action: 'none' };
  }

  const isEnter = key === 'Enter' || keyCode === 13;

  if (isEnter && !shiftKey) {
    if (rowIndex < rowCount - 1) {
      return {
        action: 'focus',
        targetRowIndex: rowIndex + 1,
        targetField: field,
      };
    }
    return {
      action: 'complete-column',
      targetRowIndex: rowIndex,
      targetField: field,
    };
  }

  if ((isEnter && shiftKey) || key === 'ArrowUp') {
    if (rowIndex > 0) {
      return {
        action: 'focus',
        targetRowIndex: rowIndex - 1,
        targetField: field,
      };
    }
    return { action: 'none' };
  }

  if (key === 'ArrowDown') {
    if (rowIndex < rowCount - 1) {
      return {
        action: 'focus',
        targetRowIndex: rowIndex + 1,
        targetField: field,
      };
    }
    return { action: 'none' };
  }

  if (key === 'ArrowRight') {
    const colIndex = GRADEBOOK_INPUT_FIELDS.indexOf(field);
    if (colIndex !== -1 && colIndex < GRADEBOOK_INPUT_FIELDS.length - 1) {
      return {
        action: 'focus',
        targetRowIndex: rowIndex,
        targetField: GRADEBOOK_INPUT_FIELDS[colIndex + 1],
      };
    }
    return { action: 'none' };
  }

  if (key === 'ArrowLeft') {
    const colIndex = GRADEBOOK_INPUT_FIELDS.indexOf(field);
    if (colIndex > 0) {
      return {
        action: 'focus',
        targetRowIndex: rowIndex,
        targetField: GRADEBOOK_INPUT_FIELDS[colIndex - 1],
      };
    }
    return { action: 'none' };
  }

  if (key === 'Escape') {
    return { action: 'blur' };
  }

  return { action: 'none' };
}

/**
 * Builds a stable lookup key for an input cell ref in Gradebook.
 *
 * @param {string|number} sn - Learner serial number
 * @param {string} field - Column field name
 * @returns {string}
 */
export function getCellInputKey(sn, field) {
  return `${sn}-${field}`;
}

/**
 * Builds a context signature for determining when Gradebook switched subjects,
 * read-only mode, or student roster.
 *
 * @param {string} tabKey
 * @param {Array<{sn: string|number, name?: string}>} students
 * @param {boolean} isReadOnly
 * @returns {string}
 */
export function buildGradebookContextSignature(tabKey, students = [], isReadOnly = false) {
  const rosterSig = (students || []).map((s) => `${s.sn}:${s.name || ''}`).join('|');
  return `${tabKey || ''}::${isReadOnly ? 'ro' : 'rw'}::${rosterSig}`;
}

/**
 * Determines whether incoming `gradesStore` props should overwrite `localGrades`.
 *
 * When a teacher rapidly enters scores with Enter, debounced auto-saves update
 * `gradesStore` asynchronously. Skipping store hydration while local edits are
 * dirty or a save is still in flight on the SAME subject & roster prevents
 * earlier snapshots from clobbering newly typed marks.
 *
 * @param {object} params
 * @param {string} params.previousContextSig
 * @param {string} params.nextContextSig
 * @param {boolean} params.isDirty
 * @param {number} params.pendingSavesCount
 * @returns {boolean}
 */
export function shouldSyncGradesFromStore({
  previousContextSig,
  nextContextSig,
  isDirty,
  pendingSavesCount,
}) {
  if (previousContextSig !== nextContextSig) {
    return true;
  }
  return !isDirty && (!pendingSavesCount || pendingSavesCount <= 0);
}

/**
 * Formats raw string grade cells into numeric Firestore payloads.
 *
 * @param {Record<string, {gw1?: any, test?: any, gw2?: any, proj?: any, exams?: any}>} currentGrades
 * @returns {Record<string, {gw1: number, test: number, gw2: number, proj: number, exams: number}>}
 */
export function formatGradesForSave(currentGrades = {}) {
  const formattedGrades = {};
  Object.keys(currentGrades).forEach((sn) => {
    const g = currentGrades[sn] || {};
    const toNum = (val) => {
      if (val === '' || val === undefined || val === null) return 0;
      const n = parseFloat(val);
      return Number.isNaN(n) ? 0 : n;
    };
    const isAbsent = Boolean(g.examAbsent || g.isAbsent || isExamAbsentValue(g.exams));
    const entry = {
      gw1: toNum(g.gw1),
      test: toNum(g.test),
      gw2: toNum(g.gw2),
      proj: toNum(g.proj),
      exams: isAbsent ? 0 : toNum(g.exams),
    };
    if (isAbsent) {
      entry.examAbsent = true;
    }
    formattedGrades[sn] = entry;
  });
  return formattedGrades;
}
