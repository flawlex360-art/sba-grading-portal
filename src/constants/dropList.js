export const DEFAULT_CLASSES = [
  "KG 1", "KG 2", "BS. 1", "BS. 2", "BS. 3", "BS. 4", "BS. 5", "BS. 6", "BS. 7", "BS. 8", "BS. 9"
];

export const DEFAULT_TERMS = [
  "ONE", "TWO", "THREE"
];

export const DEFAULT_CONDUCT = [
  "Respectful and cooperative",
  "Disciplined and focused",
  "Regular and punctual",
  "Shows leadership potential",
  "Polite, honest, and trustworthy",
  "Exemplary conduct; a role model to peers",
  "Hardworking and completes assignments on time",
  "Attentive and participates actively in class",
  "Calm, humble, and obedient",
  "Friendly, sociable, and works well in groups",
  "Helpful and supportive of classmates",
  "Quiet, reserved, and observant in class",
  "Responds positively to correction and guidance",
  "Playful but intelligent; needs better focus",
  "Needs to improve focus",
  "Easily distracted; needs closer supervision",
  "Talkative and occasionally disturbs in class",
  "Needs to improve punctuality and regular attendance",
  "Must be more respectful and obedient to school rules",
  "Shy and reluctant to participate; needs encouragement"
];

export const DEFAULT_INTEREST = [
  "Reading novels",
  "Researching topics",
  "Sports",
  "Creative Arts",
  "Music",
  "Gardening",
  "Information Technology",
  "Drawing",
  "Painting",
  "Public speaking",
  "Debating",
  "Science experiments",
  "Solving mathematics problems",
  "Cultural dancing",
  "Drama",
  "Handiwork",
  "Crafts",
  "Helping peers",
  "Teaching",
  "Writing",
  "Storytelling"
];

export const DEFAULT_REMARKS = [
  "Outstanding academic performance. Keep soaring!",
  "Excellent performance. Keep it up!",
  "A brilliant and consistent learner. Well done!",
  "A very good student. Well done.",
  "Good performance with commendable effort.",
  "Good progress made. Work harder.",
  "Hardworking and committed learner. Keep it up.",
  "Shows great potential for higher achievement.",
  "Satisfactory performance, but capable of much more.",
  "Fair performance. Needs more effort.",
  "Can do better with regular study.",
  "Encouraging effort; spend more time revising at home.",
  "Needs to improve reading, writing, and comprehension skills.",
  "Needs extra practice in Mathematics and core subjects.",
  "Must pay closer attention in class and complete homework.",
  "Frequent absenteeism is affecting academic performance.",
  "Below average performance; must take studies seriously.",
  "Weak performance; requires urgent academic support and remedial help."
];

export const KG_CLASSES_DROPLIST = ["KG 1", "KG 2", "BS. 1"];

export const KG_CONDUCT = [
  "Cheerful, curious, and eager to learn",
  "Shares toys and learning materials willingly with peers",
  "Follows classroom routines and listens attentively",
  "Plays cooperatively and shows kindness to others",
  "Respectful, polite, and responds warmly to guidance",
  "Growing in independence and confidence during daily activities",
  "Neat, orderly, and takes good care of personal belongings",
  "Quiet and observant; warms up steadily with encouragement",
  "Energetic and enthusiastic during group play and songs",
  "Needs gentle reminders to take turns and listen quietly",
  "Easily distracted during tasks; benefits from close guidance",
  "Needs support in settling down and improving attendance"
];

export const KG_INTEREST = [
  "Storytelling and picture books",
  "Action rhymes, singing, and dancing",
  "Drawing, colouring, and craft work",
  "Building blocks and sorting games",
  "Role-play and dramatic activities",
  "Outdoor play and nature exploration",
  "Tracing letters and counting objects",
  "Puzzles and shape-matching games",
  "Sand and water play exploration",
  "Helping tidy up and classroom errands"
];

export const KG_REMARKS = [
  "A joyful and inquisitive learner making excellent all-round progress.",
  "Communicates confidently and expresses ideas clearly during class.",
  "Shows strong mastery in early literacy, letter sounds, and counting.",
  "Participates enthusiastically in rhymes, storytelling, and creative arts.",
  "Progressing steadily; continue reading picture books together at home.",
  "Developing fine motor skills well; encourage regular tracing and colouring.",
  "Demonstrates good curiosity and problem-solving in hands-on play.",
  "Building social confidence and enjoying collaborative learning with peers.",
  "Making fair progress; regular home practice with letters and numbers will help.",
  "Requires gentle guided practice in letter sounds and number recognition.",
  "Needs extra encouragement to focus and complete classroom activities.",
  "Irregular attendance is slowing progress; regular school attendance is encouraged."
];

/**
 * Merges canonical preloaded dropdown options with any saved or custom school options
 * (including legacy singular keys such as `dropLists.remark`), deduplicating case-insensitively
 * so existing schools immediately gain the full preloaded set without losing custom entries.
 */
export function mergeDropListOptions(savedList = [], defaultList = [], legacyAliasList = []) {
  const seen = new Set();
  const merged = [];

  const addItem = (raw) => {
    const clean = String(raw || '').trim();
    if (!clean) return;
    const norm = clean.toLowerCase().replace(/\s+/g, ' ');
    if (seen.has(norm)) return;
    seen.add(norm);
    merged.push(clean);
  };

  (Array.isArray(defaultList) ? defaultList : []).forEach(addItem);
  (Array.isArray(savedList) ? savedList : []).forEach(addItem);
  (Array.isArray(legacyAliasList) ? legacyAliasList : []).forEach(addItem);

  return merged;
}
