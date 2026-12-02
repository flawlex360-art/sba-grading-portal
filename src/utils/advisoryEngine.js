import {
  SCHOOL_LEVELS,
  KG_SOCIAL_HABITS,
  normalizeKgRatingCode,
  resolveSchoolLevel,
} from '../constants/curriculum.js';

const MAX_SBA_ADVISORY_CHARS = 600;
const MAX_KG_ADVISORY_CHARS = 560;

const SYSTEM_ADVISORY_PREFIXES = [
  'Special Academic Notice:',
  'Subject Focus Notice',
  'Core Academic Alert:',
  'Core Focus Notice',
  'Steady Progress Notice:',
  'Solid Academic Progress:',
  'Commendation:',
  'Academic Distinction:',
  'Assessment Update Pending:',
  'Academic Diagnostic Pending:',
  'Early Learning Home Support Note:',
  'Language & Literacy Support Note:',
  'Numeracy Support Note:',
  'Early Learning Progress Note:',
  'Early Years Commendation:',
  'Observation Update Pending:',
];

function titleCaseToken(token) {
  const str = String(token || '').trim();
  if (!str) return '';
  if (/^[A-Za-z]\.$/.test(str)) return str.toUpperCase();

  return str
    .split('-')
    .map((hyphenPart) =>
      hyphenPart
        .split("'")
        .map((aposPart) => {
          if (!aposPart) return '';
          return aposPart.charAt(0).toUpperCase() + aposPart.slice(1).toLowerCase();
        })
        .join("'")
    )
    .join('-');
}

/**
 * Formats ALL-CAPS GES roster names (often Surname-First, e.g. "ABDUL-RAHIMAN FAUZIA")
 * into natural Title Case up to the first 2 words ("Abdul-Rahiman Fauzia").
 * @param {string|null|undefined} rawName
 * @returns {string}
 */
export function formatLearnerAdvisoryName(rawName) {
  const words = String(rawName || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return 'Your Ward';
  return words.slice(0, 2).map(titleCaseToken).join(' ');
}

/**
 * Resolves natural English pronouns from learner gender metadata.
 * @param {string|null|undefined} gender
 */
export function resolveLearnerPronouns(gender) {
  const g = String(gender || '').trim().toLowerCase();
  if (g === 'm' || g === 'male' || g === 'boy') {
    return {
      subj: 'he',
      obj: 'him',
      poss: 'his',
      subjCap: 'He',
      possCap: 'His',
      has: 'has',
      is: 'is',
      needs: 'needs',
    };
  }
  if (g === 'f' || g === 'female' || g === 'girl') {
    return {
      subj: 'she',
      obj: 'her',
      poss: 'her',
      subjCap: 'She',
      possCap: 'Her',
      has: 'has',
      is: 'is',
      needs: 'needs',
    };
  }
  return {
    subj: 'they',
    obj: 'them',
    poss: 'their',
    subjCap: 'They',
    possCap: 'Their',
    has: 'have',
    is: 'are',
    needs: 'need',
  };
}

/**
 * Classifies basic school stage for age- and BECE-appropriate study recommendations.
 * @param {string} [classLevel]
 * @param {string} [explicitLevel]
 */
export function classifyBasicStage(classLevel = '', explicitLevel = '') {
  const level = resolveSchoolLevel(classLevel, explicitLevel);
  const cleanClass = String(classLevel || '').trim();
  const isBeceCandidate = /(?:BS\.?\s*9|Basic\s*9|JHS\s*3)/i.test(cleanClass);

  if (level === SCHOOL_LEVELS.KG) {
    return { level, stage: 'KG', isBeceCandidate: false };
  }
  if (level === SCHOOL_LEVELS.JHS) {
    return { level, stage: 'JHS', isBeceCandidate };
  }
  if (
    /(?:BS\.?\s*[1-3]|Basic\s*[1-3]|Primary\s*[1-3]|Class\s*[1-3]|P\.?\s*[1-3])(?:\b|[A-Z])/i.test(
      cleanClass
    )
  ) {
    return { level, stage: 'LOWER_PRIMARY', isBeceCandidate: false };
  }
  return { level, stage: 'UPPER_PRIMARY', isBeceCandidate: false };
}

/**
 * Identifies auto-generated advisory templates (including legacy pre-upgrade notes)
 * so stale 0.0% system notes never block live score diagnostics.
 * @param {string|null|undefined} noteText
 * @returns {boolean}
 */
export function looksLikeSystemGeneratedAdvisory(noteText) {
  const clean = String(noteText || '').trim();
  if (!clean) return true;

  if (SYSTEM_ADVISORY_PREFIXES.some((prefix) => clean.startsWith(prefix))) {
    return true;
  }
  if (
    /performance in Mathematics \(\d+(?:\.\d+)?%\) and (?:Integrated )?Science \(\d+(?:\.\d+)?%\) is satisfactory this term/i.test(
      clean
    )
  ) {
    return true;
  }
  if (/continues to participate warmly in Kindergarten learning experiences across play/i.test(clean)) {
    return true;
  }
  return false;
}

function normalizeSubjectsCollection(rawSubjects) {
  if (!rawSubjects) return [];
  if (Array.isArray(rawSubjects)) {
    return rawSubjects
      .filter((entry) => entry && typeof entry === 'object')
      .map((entry) => ({
        name: String(entry.name || entry.subject || '').trim(),
        ...entry,
      }))
      .filter((entry) => entry.name.length > 0);
  }
  if (typeof rawSubjects === 'object') {
    return Object.entries(rawSubjects)
      .filter(([, details]) => details && typeof details === 'object')
      .map(([name, details]) => ({
        name: String(name || '').trim(),
        ...details,
      }))
      .filter((entry) => entry.name.length > 0);
  }
  return [];
}

function isSbaEntryRecorded(entry) {
  if (!entry) return false;
  const total = Number(entry.total) || 0;
  const scaledSba = Number(entry.scaledSba) || 0;
  const scaledExam = Number(entry.scaledExam) || 0;
  return total > 0 || scaledSba > 0 || scaledExam > 0;
}

function findMatchedSubject(entries, teacherSubjects, matcherFn, fallbackLabel) {
  const fromEntries = entries.find((e) => matcherFn(e.name));
  if (fromEntries) {
    const total = Number(fromEntries.total) || 0;
    const scaledSba = Number(fromEntries.scaledSba) || 0;
    const scaledExam = Number(fromEntries.scaledExam) || 0;
    return {
      label: fallbackLabel || fromEntries.name,
      rawName: fromEntries.name,
      total,
      scaledSba,
      scaledExam,
      isRecorded: isSbaEntryRecorded(fromEntries),
    };
  }

  const fromTeacherList = Array.isArray(teacherSubjects)
    ? teacherSubjects.find((s) => matcherFn(s?.name || s))
    : null;
  if (fromTeacherList) {
    const rawName = String(fromTeacherList.name || fromTeacherList).trim();
    return {
      label: fallbackLabel || rawName,
      rawName,
      total: 0,
      scaledSba: 0,
      scaledExam: 0,
      isRecorded: false,
    };
  }
  return null;
}

function joinNaturalList(items) {
  if (!items || items.length === 0) return '';
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}

function fmtSubjectScore(entry) {
  return `${entry.label} (${entry.total.toFixed(1)}%)`;
}

function buildSbaExamInsight(recordedCore, pronouns) {
  const examDrop = recordedCore.find(
    (c) => c.scaledSba >= 28 && c.scaledExam > 0 && c.scaledSba - c.scaledExam >= 10
  );
  if (examDrop) {
    return `${pronouns.subjCap} shows solid classwork in ${examDrop.label} but dropped in final exams.`;
  }
  const sbaGap = recordedCore.find(
    (c) => c.scaledExam >= 28 && c.scaledSba > 0 && c.scaledSba < 20
  );
  if (sbaGap) {
    return `${pronouns.subjCap} tested well in ${sbaGap.label} but missed class SBA marks.`;
  }
  const examPending = recordedCore.find((c) => c.scaledSba > 0 && c.scaledExam === 0);
  if (examPending) {
    return `Note: ${examPending.label} currently reflects class SBA marks pending exam entry.`;
  }
  return '';
}

function pickStageSteps({ tier, weakKeys, stage, isBeceCandidate }) {
  const hasEng = weakKeys.includes('english');
  const hasMath = weakKeys.includes('math');
  const hasSci = weakKeys.includes('science');

  if (tier === 'alert') {
    if (stage === 'LOWER_PRIMARY') {
      return [
        'Read a short storybook aloud together for 15 minutes daily and sound out new words.',
        'Use counters (bottle tops or sticks) to practice daily addition, subtraction, and times tables.',
        'Check and sign class homework books daily to spot unfinished tasks early.',
      ];
    }
    if (stage === 'JHS') {
      return [
        isBeceCandidate
          ? 'Set a 45-minute daily BECE revision routine rotating core English, Maths, and Science.'
          : 'Set a 40-minute daily home study timetable focused on English, Maths, and Science.',
        'Rework corrected class exercises step-by-step and supervise all SBA take-home tasks.',
        'Arrange targeted extra tuition before next term to close core topic gaps.',
      ];
    }
    return [
      'Schedule a supervised 30-minute daily study block alternating Literacy, Maths, and Science.',
      'Check homework daily and ensure all SBA class exercises are completed on time.',
      'Arrange targeted remedial support before next term to rebuild core foundations.',
    ];
  }

  if (tier === 'single_focus') {
    if (hasEng) {
      if (stage === 'LOWER_PRIMARY') {
        return [
          'Read aloud together 15 minutes daily using short picture books and phonics cards.',
          'Practice spelling and writing 5 simple sentences daily from school readers.',
          'Discuss each story with questions to build comprehension confidence.',
        ];
      }
      if (stage === 'JHS') {
        return [
          'Read a short passage or article daily and summarize key ideas in writing.',
          'Write one short guided composition weekly and review grammar and punctuation rules.',
          isBeceCandidate
            ? 'Practice BECE comprehension and essay timing with past papers weekly.'
            : 'Keep a personal vocabulary notebook of 5 new words learned each day.',
        ];
      }
      return [
        'Read aloud 20 minutes daily and summarize the passage in 4-5 clear sentences.',
        'Practice 5 new spellings and grammar corrections each evening.',
        'Review class comprehension exercises together every weekend.',
      ];
    }

    if (hasMath) {
      if (stage === 'LOWER_PRIMARY') {
        return [
          'Drill basic addition, subtraction, and multiplication facts orally for 10 minutes daily.',
          'Solve 4 short number problems together after school using real objects.',
          'Review marked classwork errors before starting new homework.',
        ];
      }
      if (stage === 'JHS') {
        return [
          'Solve 5-8 core Maths questions daily, showing all working steps clearly.',
          'Rework marked class tests and SBA assignments to correct recurring mistakes.',
          isBeceCandidate
            ? 'Time weekly practice on past BECE Maths Section B problem-solving questions.'
            : 'Focus extra time on fractions, equations, and geometry word problems.',
        ];
      }
      return [
        'Drill multiplication tables and solve 5 practice Maths problems daily.',
        'Check worked examples in exercise books before attempting homework.',
        'Practice translating word problems into clear number steps.',
      ];
    }

    if (hasSci) {
      if (stage === 'LOWER_PRIMARY') {
        return [
          'Ask simple questions about plants, weather, and health using picture charts.',
          'Read short science topic notes together and explain key words aloud.',
          'Ensure all class drawings and practical activities are neat and complete.',
        ];
      }
      if (stage === 'JHS') {
        return [
          'Review Science topic notes 3 times weekly and write out key definitions and diagrams.',
          'Practice explaining experiment results and everyday science applications clearly.',
          isBeceCandidate
            ? 'Revise past BECE Integrated Science practicals and structured questions weekly.'
            : 'Ensure all SBA project work and laboratory exercises are submitted on time.',
        ];
      }
      return [
        'Review Science notes and labelled diagrams together 3 evenings a week.',
        'Practice explaining key science terms in simple sentences from memory.',
        'Monitor completion of all Science homework and SBA practical tasks.',
      ];
    }
  }

  if (tier === 'steady') {
    if (stage === 'JHS') {
      return [
        'Spend extra weekly study time on 50-59% core topics to cross into the 60%+ band.',
        'Keep full marks on SBA assignments and balance exam revision with past questions.',
        'Ask subject teachers for feedback on tricky classwork topics early.',
      ];
    }
    return [
      'Dedicate 25 minutes daily to practicing topics in the 50-59% range.',
      'Complete every classwork and SBA task carefully to boost term scores above 60%.',
      'Read daily for 15 minutes to strengthen comprehension across all subjects.',
    ];
  }

  if (tier === 'solid') {
    if (stage === 'JHS') {
      return [
        isBeceCandidate
          ? 'Practice timed BECE past questions weekly to turn solid 60% scores into Grade 1-3 passes.'
          : 'Practice challenging application questions in Core Maths, English, and Science.',
        'Maintain strong SBA coursework scores and revise topic notes weekly.',
      ];
    }
    return [
      'Review tricky classwork topics weekly to push 60-69% scores into the 70%+ band.',
      'Read widely and practice mental maths puzzles for steady upward growth.',
    ];
  }

  // commendation / distinction
  if (stage === 'JHS') {
    return [
      isBeceCandidate
        ? 'Keep tackling timed BECE past papers and peer study to sustain top-grade readiness.'
        : 'Challenge them with advanced problem sets, STEM projects, and wide reading.',
      'Maintain consistent SBA effort and humble leadership in class.',
    ];
  }
  return [
    'Nurture curiosity with storybooks, educational puzzles, and hands-on STEM activities.',
    'Keep encouraging neat classwork and steady daily study habits.',
  ];
}

function fitWithinCharBudget(headerAndBody, steps, maxChars) {
  const numbered = steps.map((s, i) => `${i + 1}. ${s}`);
  const headerLabel = 'Recommended Practical Steps:';
  const full = `${headerAndBody}\n\n${headerLabel}\n${numbered.join('\n')}`;
  if (full.length <= maxChars) return full;

  if (steps.length > 2) {
    const twoSteps = `${headerAndBody}\n\n${headerLabel}\n${numbered.slice(0, 2).join('\n')}`;
    if (twoSteps.length <= maxChars) return twoSteps;
  }

  const trimmedSteps = numbered.slice(0, 2).join('\n');
  const combined = `${headerAndBody}\n\n${headerLabel}\n${trimmedSteps}`;
  if (combined.length <= maxChars) return combined;
  return `${combined.slice(0, maxChars - 3).trimEnd()}...`;
}

/**
 * Generates a concise, print-safe Parent Academic Advisory note evaluating
 * Core Literacy (English), Mathematics, and Science alongside Class SBA vs. Exam trends.
 * Backward-compatible with legacy 3-arg calls `(studentName, mathScore, scienceScore)`.
 */
export function generateParentAdvisory(studentName, mathScore = 0, scienceScore = 0, options = {}) {
  const name = formatLearnerAdvisoryName(studentName);
  const pronouns = resolveLearnerPronouns(options?.student?.gender);
  const { stage, isBeceCandidate } = classifyBasicStage(
    options?.metadata?.classLevel,
    options?.metadata?.level
  );

  const rawEntries = normalizeSubjectsCollection(options?.result?.subjects);
  const teacherSubjects = options?.teacherSubjects;

  let english = null;
  let math = null;
  let science = null;
  let allEntries = rawEntries;

  if (rawEntries.length > 0) {
    english = findMatchedSubject(
      rawEntries,
      teacherSubjects,
      (n) => /\benglish\b/i.test(n),
      'English Language'
    );
    math = findMatchedSubject(
      rawEntries,
      teacherSubjects,
      (n) => /\bmath/i.test(n),
      'Mathematics'
    );
    science = findMatchedSubject(
      rawEntries,
      teacherSubjects,
      (n) => /science/i.test(n),
      rawEntries.find((e) => /integrated science/i.test(e.name))
        ? 'Integrated Science'
        : 'Science'
    );
  } else {
    const m = parseFloat(mathScore) || 0;
    const s = parseFloat(scienceScore) || 0;
    const hasSyntheticMarks = m > 0 || s > 0 || Boolean(options?.treatZeroAsGraded);
    if (hasSyntheticMarks) {
      math = {
        label: 'Mathematics',
        rawName: 'Mathematics',
        total: m,
        scaledSba: 0,
        scaledExam: 0,
        isRecorded: true,
      };
      science = {
        label: 'Science',
        rawName: 'Science',
        total: s,
        scaledSba: 0,
        scaledExam: 0,
        isRecorded: true,
      };
      allEntries = [
        { name: 'Mathematics', total: m, scaledSba: 0, scaledExam: 0 },
        { name: 'Science', total: s, scaledSba: 0, scaledExam: 0 },
      ];
    }
  }

  const hasAnyRecordedMarks = allEntries.some(isSbaEntryRecorded);
  if (!hasAnyRecordedMarks) {
    return `Assessment Update Pending: Terminal scores for ${name} have not yet been recorded for this term.\n\nOnce continuous assessment (SBA) and examination marks are entered, a personalized literacy, mathematics, and science home-study plan will appear here automatically.`;
  }

  const coreEntries = [
    english ? { key: 'english', ...english } : null,
    math ? { key: 'math', ...math } : null,
    science ? { key: 'science', ...science } : null,
  ].filter(Boolean);

  const recordedCore = coreEntries.filter((c) => c.isRecorded);
  const unrecordedCore = coreEntries.filter((c) => !c.isRecorded);

  if (recordedCore.length === 0) {
    const recordedOthers = allEntries
      .filter(isSbaEntryRecorded)
      .sort((a, b) => (Number(b.total) || 0) - (Number(a.total) || 0));
    const topOther = recordedOthers[0];
    const intro = `Academic Diagnostic Pending: ${name}'s strongest recorded subject so far is ${topOther.name} (${Number(topOther.total).toFixed(1)}%), while Core English, Mathematics, and Science marks are pending entry.`;
    const steps = pickStageSteps({ tier: 'solid', weakKeys: [], stage, isBeceCandidate });
    return fitWithinCharBudget(intro, steps, MAX_SBA_ADVISORY_CHARS);
  }

  const weakCore = recordedCore.filter((c) => c.total < 50);
  const lowMidCore = recordedCore.filter((c) => c.total >= 50 && c.total < 60);
  const upperMidCore = recordedCore.filter((c) => c.total >= 60 && c.total < 70);
  const strongCore = recordedCore.filter((c) => c.total >= 70);
  const passingCore = recordedCore.filter((c) => c.total >= 50);

  const strongestRecorded = allEntries
    .filter((e) => isSbaEntryRecorded(e) && (Number(e.total) || 0) >= 65)
    .sort((a, b) => (Number(b.total) || 0) - (Number(a.total) || 0))[0];

  const attendance = Number(options?.student?.attendance) || 0;
  const timesOpen = Number(options?.metadata?.timesOpen) || 0;
  const lowAttendance = attendance > 0 && timesOpen >= 20 && attendance / timesOpen < 0.75;

  const diagnosticDetail = buildSbaExamInsight(recordedCore, pronouns);
  const pendingNote =
    unrecordedCore.length > 0
      ? ` (${joinNaturalList(unrecordedCore.map((u) => u.label))} pending entry.)`
      : '';
  const attendanceNote = lowAttendance
    ? ` Regular attendance (${attendance}/${timesOpen} days) will also boost consistency.`
    : '';

  let intro = '';
  let steps = [];

  if (weakCore.length >= 2) {
    const weakList = joinNaturalList(weakCore.map(fmtSubjectScore));
    const brightSpot =
      strongestRecorded && !weakCore.some((w) => w.rawName === strongestRecorded.name)
        ? ` Although ${pronouns.subj} did well in ${strongestRecorded.name} (${Number(strongestRecorded.total).toFixed(1)}%),`
        : ` While ${name} has shown effort this term,`;
    intro = `Core Academic Alert:${brightSpot} ${name}'s scores in ${weakList} need urgent home support.${diagnosticDetail ? ` ${diagnosticDetail}` : ''}${pendingNote}${attendanceNote}`;
    steps = pickStageSteps({
      tier: 'alert',
      weakKeys: weakCore.map((w) => w.key),
      stage,
      isBeceCandidate,
    });
  } else if (weakCore.length === 1) {
    const target = weakCore[0];
    const praisePart =
      passingCore.length > 0
        ? ` ${pronouns.subjCap} performed steadily in ${joinNaturalList(passingCore.map(fmtSubjectScore))}, but`
        : '';
    intro = `Subject Focus Notice (${target.label}): ${name} needs focused support in ${fmtSubjectScore(target)}.${praisePart ? `${praisePart} needs daily reinforcement in ${target.label}.` : ''}${diagnosticDetail ? ` ${diagnosticDetail}` : ''}${pendingNote}${attendanceNote}`;
    steps = pickStageSteps({
      tier: 'single_focus',
      weakKeys: [target.key],
      stage,
      isBeceCandidate,
    });
  } else if (lowMidCore.length > 0) {
    const midList = joinNaturalList(lowMidCore.map(fmtSubjectScore));
    const strongPart =
      strongCore.length > 0
        ? ` ${pronouns.subjCap} scored strongly in ${joinNaturalList(strongCore.map(fmtSubjectScore))}, while`
        : '';
    intro = `Steady Progress Notice: ${name} passed core subjects.${strongPart} ${midList} can move above 60% with regular revision.${diagnosticDetail ? ` ${diagnosticDetail}` : ''}${pendingNote}${attendanceNote}`;
    steps = pickStageSteps({
      tier: 'steady',
      weakKeys: lowMidCore.map((c) => c.key),
      stage,
      isBeceCandidate,
    });
  } else if (upperMidCore.length > 0) {
    const coreList = joinNaturalList(recordedCore.map(fmtSubjectScore));
    intro = `Solid Academic Progress: ${name} achieved solid core scores in ${coreList} this term.${diagnosticDetail ? ` ${diagnosticDetail}` : ''}${pendingNote}${attendanceNote}`;
    steps = pickStageSteps({
      tier: 'solid',
      weakKeys: [],
      stage,
      isBeceCandidate,
    });
  } else {
    const avgCore =
      recordedCore.reduce((sum, item) => sum + item.total, 0) / recordedCore.length;
    const prefix = avgCore >= 80 ? 'Academic Distinction:' : 'Commendation:';
    const coreList = joinNaturalList(recordedCore.map(fmtSubjectScore));
    intro = `${prefix} ${name} demonstrated strong mastery across ${coreList} this term!${pendingNote}`;
    steps = pickStageSteps({
      tier: 'commend',
      weakKeys: [],
      stage,
      isBeceCandidate,
    });
  }

  return fitWithinCharBudget(intro, steps, MAX_SBA_ADVISORY_CHARS);
}

/**
 * Generates an age-appropriate NaCCA Kindergarten home-support advisory covering
 * all 4 KG learning areas and Personal & Social Habits (free of exam/psychomotor language).
 */
export function generateKgParentAdvisory(
  studentName,
  literacyRating = '',
  numeracyRating = '',
  options = {}
) {
  const name = formatLearnerAdvisoryName(studentName);
  const pronouns = resolveLearnerPronouns(options?.student?.gender);
  const cleanClass = String(options?.metadata?.classLevel || '').trim();
  const isKg2Transition = /(?:KG\.?\s*2|Kindergarten\s*2)/i.test(cleanClass);

  const subjectsObj = options?.result?.subjects || {};
  const lit =
    normalizeKgRatingCode(subjectsObj['Language & Literacy']?.rating) ||
    normalizeKgRatingCode(literacyRating);
  const num =
    normalizeKgRatingCode(subjectsObj['Numeracy']?.rating) ||
    normalizeKgRatingCode(numeracyRating);
  const owop = normalizeKgRatingCode(subjectsObj['Our World & Our People']?.rating);
  const crea = normalizeKgRatingCode(subjectsObj['Creativity']?.rating);

  const areaEntries = [
    { key: 'lit', label: 'Language & Literacy', code: lit },
    { key: 'num', label: 'Numeracy', code: num },
    { key: 'owop', label: 'Our World & Our People', code: owop },
    { key: 'crea', label: 'Creativity', code: crea },
  ];
  const assessedAreas = areaEntries.filter((a) => Boolean(a.code));
  const assessedCount =
    typeof options?.result?.assessedCount === 'number'
      ? Math.max(options.result.assessedCount, assessedAreas.length)
      : assessedAreas.length;

  if (assessedCount === 0) {
    return `Observation Update Pending: Developmental milestone observations for ${name} are still being recorded for this term.\n\nOnce classroom learning-area observations are entered, playful home-support activities tailored to ${pronouns.poss} milestones will appear here automatically.`;
  }

  const lowAreas = assessedAreas.filter((a) => a.code === 'EMG' || a.code === 'NYS');
  const habitsObj =
    options?.student?.socialHabits && typeof options.student.socialHabits === 'object'
      ? options.student.socialHabits
      : {};
  const emergingHabits = KG_SOCIAL_HABITS.filter((h) => {
    const c = normalizeKgRatingCode(habitsObj[h.id]);
    return c === 'EMG' || c === 'NYS';
  }).map((h) => h.label.toLowerCase());

  const litLow = lit === 'EMG' || lit === 'NYS';
  const numLow = num === 'EMG' || num === 'NYS';
  const habitTip =
    emergingHabits.length > 0
      ? ` Gentle encouragement with ${emergingHabits[0]} at home will also help.`
      : '';

  if (lowAreas.length >= 2 || (litLow && numLow)) {
    const focusNames = joinNaturalList(lowAreas.slice(0, 3).map((a) => a.label));
    const intro = `Early Learning Home Support Note: ${name} is growing steadily and benefits from playful daily practice in ${focusNames}.${habitTip}`;
    const steps = [
      `Spend 10-15 minutes reading picture stories together, asking ${name} to point and repeat words.`,
      'Count everyday household items (cups, fruits, spoons) aloud and sort them by colour or size.',
      'Encourage playful scribbling, crayon tracing, and singing action rhymes together.',
    ];
    return fitWithinCharBudget(intro, steps, MAX_KG_ADVISORY_CHARS);
  }

  if (litLow) {
    const intro = `Language & Literacy Support Note: ${name} is building early communication skills and needs gentle daily practice with letter sounds and pre-writing control.${habitTip}`;
    const steps = [
      'Share picture books and sing alphabet rhymes together for 10 minutes before bedtime.',
      `Give ${name} thick crayons to trace lines, curves, and simple letter shapes playfully.`,
    ];
    return fitWithinCharBudget(intro, steps, MAX_KG_ADVISORY_CHARS);
  }

  if (numLow) {
    const intro = `Numeracy Support Note: ${name} enjoys classroom play and benefits from extra hands-on counting and matching activities at home.${habitTip}`;
    const steps = [
      'Count real objects (1 to 10 or 20) together during meals, dressing, and play.',
      'Compare big/small sizes and spot circles, squares, and triangles around the house.',
    ];
    return fitWithinCharBudget(intro, steps, MAX_KG_ADVISORY_CHARS);
  }

  if (lowAreas.length === 1) {
    const other = lowAreas[0];
    const intro = `Early Learning Progress Note: ${name} is progressing well in core milestones, with gentle encouragement helpful in ${other.label}.${habitTip}`;
    const steps = [
      'Encourage drawing, clay moulding, cutting safe paper shapes, and singing action songs.',
      `Ask ${name} to talk about nature, family routines, and things observed during the day.`,
    ];
    return fitWithinCharBudget(intro, steps, MAX_KG_ADVISORY_CHARS);
  }

  if (assessedAreas.every((a) => a.code === 'IND' || a.code === 'DEV')) {
    const stageClosing = isKg2Transition
      ? 'Keep nurturing readiness for BS. 1 with picture stories, counting games, and curiosity.'
      : 'Keep nurturing curiosity with bedtime picture stories, drawing, and counting games.';
    return `Early Years Commendation: ${name} demonstrates joyful curiosity and steady mastery across ${pronouns.poss} learning milestones this term! ${stageClosing}${habitTip}`;
  }

  return `${name} continues to participate warmly in Kindergarten learning experiences across play, storytelling, counting, and creative activities. Continue encouraging curiosity, self-care routines, and daily conversation at home.${habitTip}`;
}

/**
 * Resolves the authoritative advisory text, edit status, and Page 2 subtitle for a learner.
 * Automatically self-heals stale 0.0% / uncustomized legacy system notes when live scores change,
 * while strictly preserving intentional teacher-written custom notes.
 */
export function resolveEffectiveParentAdvisory({
  student = {},
  result = null,
  metadata = {},
  teacherSubjects = [],
  viewingTerm = '',
  isKgMode = false,
} = {}) {
  const autoText = isKgMode
    ? generateKgParentAdvisory(student?.name, '', '', {
        student,
        result,
        metadata,
        teacherSubjects,
        viewingTerm,
      })
    : generateParentAdvisory(
        student?.name,
        result?.subjects?.Mathematics?.total ?? result?.subjects?.Maths?.total ?? 0,
        result?.subjects?.Science?.total ?? result?.subjects?.['Integrated Science']?.total ?? 0,
        {
          student,
          result,
          metadata,
          teacherSubjects,
          viewingTerm,
        }
      );

  const diagnosticSubtitle = isKgMode
    ? autoText.startsWith('Observation Update Pending:')
      ? 'Observation Update Pending'
      : 'Language & Literacy • Numeracy • Play-Based Support'
    : autoText.startsWith('Assessment Update Pending:')
      ? 'Academic Diagnostic Pending'
      : 'Core Literacy, Maths & Science Diagnostic';

  const saved = String(student?.parentAdvisoryNote || '').trim();

  if (student?.parentAdvisoryCustomized === true && saved) {
    return {
      text: saved,
      autoText,
      isCustomized: true,
      diagnosticSubtitle,
    };
  }

  if (student?.parentAdvisoryCustomized === false) {
    return {
      text: autoText,
      autoText,
      isCustomized: false,
      diagnosticSubtitle,
    };
  }

  // Legacy record without `parentAdvisoryCustomized` flag:
  // Preserve genuine custom teacher notes; self-heal stale system-generated text.
  if (saved && saved !== autoText.trim() && !looksLikeSystemGeneratedAdvisory(saved)) {
    return {
      text: saved,
      autoText,
      isCustomized: true,
      diagnosticSubtitle,
    };
  }

  return {
    text: autoText,
    autoText,
    isCustomized: false,
    diagnosticSubtitle,
  };
}
