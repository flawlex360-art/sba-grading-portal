import React from 'react';
import { getOrdinalSuffix, resolveEffectiveParentAdvisory, computeJhsBeceAggregate } from '../utils/calculations';
import { resolveSchoolLevel, SCHOOL_LEVELS } from '../constants/curriculum';
import {
  resolveHeadTeacherName,
  DEFAULT_TIMES_OPEN,
  REPORT_PRINT_MODES,
  normalizeReportPrintMode,
} from '../utils/schoolDataHandlers';
import { formatPromotionRowDisplay } from '../utils/rolloverHelpers';
import KgReportCard from './KgReportCard';
import SchoolCrestImage from './SchoolCrestImage';
import { GHANA_COA_DATA_URI } from '../utils/logoAsset';
import {
  ReportContinuationHeader,
  ReportAttendanceDisplay,
  ReportConductRemarksSection,
  ReportSignaturesBlock,
  ReportPageFooter,
  ParentAcknowledgmentSlip,
} from './ReportCardPrimitives';

// Date formatter helper: "2026-12-17" -> "Dec 17, 2026"
function formatDate(dateStr) {
  if (!dateStr) return '';
  try {
    const clean = String(dateStr).trim();
    const isIsoDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(clean);
    const date = new Date(clean);
    if (isNaN(date.getTime())) return dateStr;
    const options = {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      ...(isIsoDateOnly ? { timeZone: 'UTC' } : {}),
    };
    return date.toLocaleDateString('en-US', options);
  } catch (e) {
    return dateStr;
  }
}

const DEFAULT_JHS_SUBJECTS = [
  { name: "English Language", key: "English Language" },
  { name: "Mathematics", key: "Mathematics" },
  { name: "Science", key: "Science" },
  { name: "Career Technology", key: "Career Technology" },
  { name: "Social Studies", key: "Social Studies" },
  { name: "Computing", key: "Computing" },
  { name: "Religious and Moral Education", key: "Religious and Moral Education" },
  { name: "Ghanaian Language", key: "Ghanaian Language" },
  { name: "Creative Arts & Design", key: "Creative Arts & Design" }
];

export default function ReportCard({
  student,
  metadata,
  calculatedScores,
  teacherSubjects,
  currentUser,
  viewingTerm,
  institution,
  pageMode = REPORT_PRINT_MODES.BOTH,
  autoPromotedTo = '',
}) {
  if (!student) return null;

  const normalizedPageMode = normalizeReportPrintMode(pageMode);
  const showPage2 = normalizedPageMode !== REPORT_PRINT_MODES.FIRST_ONLY;
  const totalPages = showPage2 ? 2 : 1;

  const matchedResult = Array.isArray(calculatedScores)
    ? calculatedScores.find(s => s.sn === student.sn)
    : null;
  const isKgReport =
    resolveSchoolLevel(metadata?.classLevel, metadata?.level) === SCHOOL_LEVELS.KG ||
    Boolean(matchedResult?.isKgResult);

  if (isKgReport) {
    return (
      <KgReportCard
        student={student}
        metadata={metadata}
        calculatedScores={calculatedScores}
        teacherSubjects={teacherSubjects}
        viewingTerm={viewingTerm}
        institution={institution}
        pageMode={normalizedPageMode}
        autoPromotedTo={autoPromotedTo}
      />
    );
  }

  const subjects = teacherSubjects && teacherSubjects.length > 0 
    ? teacherSubjects.map(sub => ({ name: sub.name, key: sub.name }))
    : DEFAULT_JHS_SUBJECTS;

  const rollCount = calculatedScores.length;
  
  // Find current student overall result
  const result = calculatedScores.find(s => s.sn === student.sn) || {
    overallTotal: 0,
    overallRank: 'E',
    subjects: {}
  };

  const overallMax = metadata.timesOpen || DEFAULT_TIMES_OPEN; // attendance max
  const maxScore = (teacherSubjects?.length || 10) * 100;

  // Check if current user is an anglican.com account
  const isAnglican = currentUser?.email?.toLowerCase().endsWith('@anglican.com') || false;
  
  const termDisplayMap = { "Term 1": "ONE", "Term 2": "TWO", "Term 3": "THREE" };
  const displayTerm = termDisplayMap[viewingTerm] || viewingTerm || metadata.term || "";

  // Resolve live diagnostic or teacher-customized Parent Advisory Note (Page 2)
  const advisoryInfo = resolveEffectiveParentAdvisory({
    student,
    result,
    metadata,
    teacherSubjects: subjects,
    viewingTerm,
    isKgMode: false,
  });
  const advisoryNote = advisoryInfo.text;

  const isJhsReport =
    resolveSchoolLevel(metadata?.classLevel, metadata?.level) === SCHOOL_LEVELS.JHS;
  const jhsAggregate = isJhsReport
    ? computeJhsBeceAggregate(
        result.subjects,
        subjects.map((s) => s.key)
      )
    : null;
  
  const isExtraCompact = subjects.length >= 12;
  const isCompactTable = subjects.length >= 11;
  const isMediumTable = subjects.length === 10;
  const resolvedPromotedTo =
    viewingTerm === 'Term 3'
      ? (String(student.promotedTo || '').trim() || String(autoPromotedTo || '').trim())
      : '';
  const promotionDisplay = formatPromotionRowDisplay(resolvedPromotedTo, false);
  const hasPromotionRow = Boolean(promotionDisplay.value);
  const compactFooterArea = isCompactTable || (isMediumTable && hasPromotionRow);
  const rowPadClass = isExtraCompact
    ? 'py-[3px]'
    : isCompactTable
      ? 'py-[3.5px]'
      : isMediumTable
        ? 'py-[4.5px]'
        : hasPromotionRow
          ? 'py-[5px]'
          : 'py-[6.5px]';
  const rowTextClass = isExtraCompact
    ? 'text-[12.5px]'
    : isCompactTable
      ? 'text-[13px]'
      : isMediumTable
        ? 'text-[13.5px]'
        : 'text-[14.5px]';
  const headTeacherName = resolveHeadTeacherName(institution, metadata);

  return (
    <div className="print-page report-card-sheet max-w-[820px] mx-auto space-y-6 print:space-y-0 text-black">
      {/* =================================================================== */}
      {/* PAGE 1: Header, Bio, Results Table, Totals, Conducts & Signatures   */}
      {/* =================================================================== */}
      <div className="report-page-section bg-white text-black pt-12 pl-9 pr-11 pb-7 border border-zinc-200 shadow-lg min-h-[940px] flex flex-col justify-between gap-2">
        {/* 1. Header block */}
        <div className="text-center border-b-2 border-black pb-2 relative px-20 min-h-[76px] flex flex-col justify-center">
          <img
            src={GHANA_COA_DATA_URI}
            alt="Ghana Coat of Arms"
            width="68"
            height="68"
            decoding="sync"
            loading="eager"
            className="absolute left-0 top-0.5 w-[68px] h-[68px] object-contain"
          />
          {(institution?.schoolCrestUrl || metadata?.schoolCrestUrl) && (
            <SchoolCrestImage
              src={institution?.schoolCrestUrl || metadata?.schoolCrestUrl}
              alt="School Crest"
              className="absolute right-0 top-0.5 w-[68px] h-[68px] object-contain"
            />
          )}
          <h1 className="text-[19.5px] font-bold uppercase tracking-wide leading-tight text-black">
            Ghana Education Service
          </h1>
          <h2 className="text-[12.5px] font-bold uppercase text-black tracking-wider mt-0.5">
            {metadata.district}
          </h2>
          <h3 className="text-[16.5px] font-bold uppercase text-black tracking-wide mt-0.5 leading-snug">
            {metadata.schoolName}
          </h3>
          <h4 className="text-[13.5px] font-bold text-black uppercase tracking-widest mt-1 border-t border-zinc-300 pt-1">
            Learner&apos;s Terminal Report Card
          </h4>
        </div>

        {/* 2. Metadata Grid (leaves ~2 lines of breathing room below the header divider) */}
        <div className="report-bio-grid pt-5 print:pt-0 grid grid-cols-2 gap-x-6 gap-y-1.5 text-[12.5px] font-semibold pb-2 border-b border-zinc-300">
          <div className="flex gap-2 items-end min-w-0">
            <span className="text-black font-bold uppercase w-[124px] shrink-0 whitespace-nowrap">Name:</span>
            <span className="font-bold text-[14px] border-b border-zinc-500 flex-1 min-w-0 pb-0.5 leading-tight">{student.name}</span>
          </div>
          <div className="flex gap-2 items-end min-w-0">
            <span className="text-black font-bold uppercase w-[148px] shrink-0 whitespace-nowrap">Class Position:</span>
            <span className="font-bold text-[14px] border-b border-zinc-500 flex-1 min-w-0 pb-0.5 leading-tight text-black">{result.overallRank}</span>
          </div>

          <div className="flex gap-2 items-end min-w-0">
            <span className="text-black font-bold uppercase w-[124px] shrink-0 whitespace-nowrap">Class:</span>
            <span className="font-bold text-[14px] border-b border-zinc-500 flex-1 min-w-0 pb-0.5 leading-tight">{metadata.classLevel}</span>
          </div>
          <div className="flex gap-2 items-end min-w-0">
            <span className="text-black font-bold uppercase w-[148px] shrink-0 whitespace-nowrap">No. On Roll:</span>
            <span className="font-bold text-[14px] border-b border-zinc-500 flex-1 min-w-0 pb-0.5 leading-tight">{rollCount}</span>
          </div>

          <div className="flex gap-2 items-end min-w-0">
            <span className="text-black font-bold uppercase w-[124px] shrink-0 whitespace-nowrap">Academic Year:</span>
            <span className="font-bold text-[14px] border-b border-zinc-500 flex-1 min-w-0 pb-0.5 leading-tight">{metadata.academicYear}</span>
          </div>
          <div className="flex gap-2 items-end min-w-0">
            <span className="text-black font-bold uppercase w-[148px] shrink-0 whitespace-nowrap">Term:</span>
            <span className="font-bold text-[14px] border-b border-zinc-500 flex-1 min-w-0 pb-0.5 leading-tight">{displayTerm}</span>
          </div>

          <div className="flex gap-2 items-end min-w-0">
            <span className="text-black font-bold uppercase w-[124px] shrink-0 whitespace-nowrap">Date:</span>
            <span className="font-bold text-[14px] border-b border-zinc-500 flex-1 min-w-0 pb-0.5 leading-tight">{formatDate(metadata.date)}</span>
          </div>
          <div className="flex gap-2 items-end min-w-0">
            <span className="text-black font-bold uppercase w-[148px] shrink-0 whitespace-nowrap">Next Term Begins:</span>
            <span className="font-bold text-[14px] border-b border-zinc-500 flex-1 min-w-0 pb-0.5 leading-tight">{formatDate(metadata.nextTermBegins)}</span>
          </div>
        </div>

        {/* 3 & 4. Enlarged Subjects Table + Totals Bar */}
        <div className="space-y-2">
          <div className="w-full px-[1px]">
            <table className={`report-card-table w-full table-fixed border-collapse border-[1.5px] border-black ${rowTextClass}`}>
              <thead>
                <tr className="bg-zinc-100 font-bold uppercase text-[11.5px] text-center border-b-[1.5px] border-black leading-tight text-black">
                  <th className="border border-black px-2 py-1.5 text-left w-[34%]">Subject</th>
                  <th className="border border-black px-1 py-1.5 w-[11%]">SBA Score (50%)</th>
                  <th className="border border-black px-1 py-1.5 w-[11%]">Exams Score (50%)</th>
                  <th className="border border-black px-1 py-1.5 w-[11.5%]">Total Score (100%)</th>
                  <th className="border border-black px-1 py-1.5 w-[8.5%]">Grade</th>
                  <th className="border border-black px-1 py-1.5 w-[8%]">Rank</th>
                  <th className="border border-black px-2 py-1.5 text-left w-[16%]">Remarks</th>
                </tr>
              </thead>
              <tbody>
                {subjects.map((sub, idx) => {
                  const subRes = result.subjects[sub.key] || {
                    scaledSba: 0,
                    scaledExam: 0,
                    total: 0,
                    grade: 'E',
                    rank: '1st',
                    remark: 'EMERGING'
                  };

                  return (
                    <tr key={idx} className="leading-snug">
                      <td className={`border border-black px-2 ${rowPadClass} text-left font-bold text-black`}>
                        {sub.name}
                      </td>
                      <td className={`border border-black px-1 ${rowPadClass} text-center font-semibold tabular-nums text-black`}>
                        {subRes.scaledSba.toFixed(1)}
                      </td>
                      <td className={`border border-black px-1 ${rowPadClass} text-center font-semibold tabular-nums text-black`}>
                        {subRes.examAbsent ? 'ABS' : subRes.scaledExam.toFixed(1)}
                      </td>
                      <td className={`border border-black px-1 ${rowPadClass} text-center font-bold tabular-nums text-black`}>
                        {subRes.total.toFixed(1)}
                      </td>
                      <td className={`border border-black px-1 ${rowPadClass} text-center font-bold tabular-nums text-black`}>
                        {subRes.grade}
                      </td>
                      <td className={`border border-black px-1 ${rowPadClass} text-center font-semibold tabular-nums text-black`}>
                        {subRes.rank}
                      </td>
                      <td className={`border border-black px-2 ${rowPadClass} text-left font-semibold text-black`}>
                        {subRes.remark}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* 4. Totals Summary Strip */}
          {isJhsReport ? (
            <div className="flex items-center justify-between gap-4 text-[13.5px] font-semibold border-[1.5px] border-black rounded bg-zinc-50 px-3.5 py-1.5">
              <div className="flex gap-1.5 items-baseline whitespace-nowrap">
                <span className="text-black font-bold uppercase shrink-0">Overall Score:</span>
                <span className="font-bold text-[15px] text-black tabular-nums">
                  {result.overallTotal.toFixed(1)}{' '}
                  <span className="font-normal text-[13px] text-black">OUT OF {maxScore}</span>
                </span>
              </div>
              <div className="flex gap-1.5 items-baseline whitespace-nowrap border-x border-zinc-400 px-4">
                <span className="text-black font-bold uppercase shrink-0">Aggregate:</span>
                <span className="font-bold text-[15px] text-black tabular-nums">
                  {jhsAggregate.formatted}
                </span>
              </div>
              <div className="flex gap-1.5 items-baseline whitespace-nowrap">
                <span className="text-black font-bold uppercase shrink-0">Attendance:</span>
                <ReportAttendanceDisplay
                  attendance={student.attendance}
                  overallMax={overallMax}
                  valueTextClass="text-[15px]"
                  outOfTextClass="text-[13px]"
                />
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-6 text-[14px] font-semibold border-[1.5px] border-black rounded bg-zinc-50 px-3.5 py-1.5">
              <div className="flex gap-2 items-baseline">
                <span className="text-black font-bold uppercase whitespace-nowrap shrink-0">Overall Score:</span>
                <span className="font-bold text-[15px] text-black">
                  {result.overallTotal.toFixed(1)}{' '}
                  <span className="font-normal text-[13.5px] text-black">OUT OF {maxScore}</span>
                </span>
              </div>
              <div className="flex gap-2 items-baseline">
                <span className="text-black font-bold uppercase whitespace-nowrap shrink-0">Attendance:</span>
                <ReportAttendanceDisplay
                  attendance={student.attendance}
                  overallMax={overallMax}
                  valueTextClass="text-[15px]"
                  outOfTextClass="text-[13.5px]"
                />
              </div>
            </div>
          )}
        </div>

        {/* 5. Conduct, Interest & Class Teacher's Remarks (Large & Parent-Readable on Page 1) */}
        <ReportConductRemarksSection
          conduct={student.conduct}
          interest={student.interest}
          remarks={student.remarks}
          remarksLabel="Class Teacher's Remarks:"
          promotedTo={hasPromotionRow ? promotionDisplay.value : ''}
          promotedLabel={promotionDisplay.label || "Promoted to:"}
          compact={compactFooterArea}
        />

        {/* 6. Signatures, Printed Names & Page 1 Footer (Locked on Page 1) */}
        <div className="break-inside-avoid">
          <ReportSignaturesBlock
            teacherLabel="Class Teacher's Signature"
            teacherName={metadata.teacherName}
            headTeacherName={headTeacherName}
            compact={compactFooterArea}
          />
          <ReportPageFooter pageNum={1} totalPages={totalPages} />
        </div>
      </div>

      {/* =================================================================== */}
      {/* PAGE 2: Grading Interpretation, Academic Advisory & Acknowledgment  */}
      {/* =================================================================== */}
      {showPage2 && (
      <div className="print-page-break">
        <div className="report-page-section report-page-2 bg-white text-black p-5 border border-zinc-200 shadow-lg min-h-[940px] flex flex-col justify-between gap-2 text-[9pt] leading-snug">
          <div className="space-y-2.5">
            <ReportContinuationHeader
              schoolName={metadata.schoolName}
              district={metadata.district}
              sectionTitle="Grading Interpretation & Parent Academic Advisory"
              studentName={student.name}
              classLevel={metadata.classLevel}
              displayTerm={displayTerm}
            />

            {/* 7. Grading Interpretation Table (Starts Page 2 cleanly) */}
            <div className="break-inside-avoid space-y-1">
              <span className="text-[9pt] font-bold uppercase text-black block tracking-wide">
                Grading Interpretation
              </span>
              <div className="w-full px-[1px]">
                <table className="report-card-table grading-key-table w-full table-fixed text-left text-[9pt] leading-tight border-collapse border-[1.5px] border-black">
                  <thead className="bg-zinc-100 text-black font-bold uppercase text-[9pt]">
                    <tr>
                      <th className="border border-black px-2 py-0.5 w-[32%]">Score Range</th>
                      <th className="border border-black px-2 py-0.5 text-center w-[20%]">Grade</th>
                      <th className="border border-black px-2 py-0.5 w-[48%]">Interpretation</th>
                    </tr>
                  </thead>
                  <tbody className="text-black font-medium">
                    <tr>
                      <td className="border border-black px-2 py-[2.5px]">90 - 100</td>
                      <td className="border border-black px-2 py-[2.5px] text-center font-bold">1</td>
                      <td className="border border-black px-2 py-[2.5px] font-semibold">Highest</td>
                    </tr>
                    <tr>
                      <td className="border border-black px-2 py-[2.5px]">80 - 89</td>
                      <td className="border border-black px-2 py-[2.5px] text-center font-bold">2</td>
                      <td className="border border-black px-2 py-[2.5px] font-semibold">Higher</td>
                    </tr>
                    <tr>
                      <td className="border border-black px-2 py-[2.5px]">70 - 79</td>
                      <td className="border border-black px-2 py-[2.5px] text-center font-bold">3</td>
                      <td className="border border-black px-2 py-[2.5px] font-semibold">High</td>
                    </tr>
                    <tr>
                      <td className="border border-black px-2 py-[2.5px]">60 - 69</td>
                      <td className="border border-black px-2 py-[2.5px] text-center font-bold">4</td>
                      <td className="border border-black px-2 py-[2.5px] font-semibold">High Average</td>
                    </tr>
                    <tr>
                      <td className="border border-black px-2 py-[2.5px]">55 - 59</td>
                      <td className="border border-black px-2 py-[2.5px] text-center font-bold">5</td>
                      <td className="border border-black px-2 py-[2.5px] font-semibold">Average</td>
                    </tr>
                    <tr>
                      <td className="border border-black px-2 py-[2.5px]">50 - 54</td>
                      <td className="border border-black px-2 py-[2.5px] text-center font-bold">6</td>
                      <td className="border border-black px-2 py-[2.5px] font-semibold">Low Average</td>
                    </tr>
                    <tr>
                      <td className="border border-black px-2 py-[2.5px]">40 - 49</td>
                      <td className="border border-black px-2 py-[2.5px] text-center font-bold">7</td>
                      <td className="border border-black px-2 py-[2.5px] font-semibold">Low</td>
                    </tr>
                    <tr>
                      <td className="border border-black px-2 py-[2.5px]">35 - 39</td>
                      <td className="border border-black px-2 py-[2.5px] text-center font-bold">8</td>
                      <td className="border border-black px-2 py-[2.5px] font-semibold">Lower</td>
                    </tr>
                    <tr>
                      <td className="border border-black px-2 py-[2.5px]">0 - 34</td>
                      <td className="border border-black px-2 py-[2.5px] text-center font-bold">9</td>
                      <td className="border border-black px-2 py-[2.5px] font-semibold">Lowest</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            {/* 8. PARENT / GUARDIAN ACADEMIC ADVISORY */}
            <div className="break-inside-avoid space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-black pb-0.5">
                <span className="text-[9pt] font-bold uppercase text-black tracking-wide">
                  Parent / Guardian Academic Advisory
                </span>
                <span className="text-[8.5pt] font-bold text-zinc-700 uppercase">
                  {advisoryInfo.diagnosticSubtitle}
                </span>
              </div>

              <div className="bg-zinc-50 border border-zinc-500 rounded p-2.5 text-[9pt] leading-[1.35] text-black">
                <div className="whitespace-pre-line font-normal">{advisoryNote}</div>
              </div>
            </div>

            <ParentAcknowledgmentSlip
              statementText={'"I have reviewed my ward\'s terminal performance, conduct, and recommendations above."'}
              returnToLabel="class teacher"
            />
          </div>

          <ReportPageFooter pageNum={2} totalPages={2} />
        </div>
      </div>
      )}
    </div>
  );
}
