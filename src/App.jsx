import React, { useState, useEffect, useRef, Suspense } from 'react';
import { LayoutDashboard, Users, FileSpreadsheet, Award, FileCode, Settings, Sun, Moon, Bot, Key, LogOut, Shield, ChevronDown, TrendingUp, MessageSquare, GraduationCap, Lock } from 'lucide-react';
import { NetworkSyncBanner, PwaInstallButton } from './components/NetworkSyncBanner';
import MobileBottomNav from './components/MobileBottomNav';
import MobileHeaderMenu from './components/MobileHeaderMenu';
import SchoolCrestImage from './components/SchoolCrestImage';
import { BECE_MOCK_ROLE, isBasic9ClassName, isBeceMockEnabledForInstitution, isBeceMockProfile } from './utils/beceMockEngine';
import { lazyWithRetry } from './utils/lazyWithRetry';
import { appHistory, useAndroidBackButton } from './utils/mobileUxHelpers';
import { computeClassResults } from './utils/calculations';

// Code-split portals & heavy views so parents opening SMS links and teachers on slow mobile data
// download only the screen they actually need.
const Dashboard = lazyWithRetry(() => import('./components/Dashboard'));
const Roster = lazyWithRetry(() => import('./components/Roster'));
const ParentsSmsTab = lazyWithRetry(() => import('./components/ParentsSmsTab'));
const PublicParentReportView = lazyWithRetry(() => import('./components/PublicParentReportView'));
const Basic9MockPortal = lazyWithRetry(() => import('./components/Basic9MockPortal'));
const Gradebook = lazyWithRetry(() => import('./components/Gradebook'));
const KgAssessmentBook = lazyWithRetry(() => import('./components/KgAssessmentBook'));
const ConsolidatedView = lazyWithRetry(() => import('./components/ConsolidatedView'));
const ConsolidatedRecords = lazyWithRetry(() => import('./components/ConsolidatedRecords'));
const DropLists = lazyWithRetry(() => import('./components/DropLists'));
const ReportEditor = lazyWithRetry(() => import('./components/ReportEditor'));
const ChatPanel = lazyWithRetry(() => import('./components/ChatPanel'));
const ReportCard = lazyWithRetry(() => import('./components/ReportCard'));
const Login = lazyWithRetry(() => import('./components/Login'));
const AdminPanel = lazyWithRetry(() => import('./components/AdminPanel'));
const SeniorSuperUserPanel = lazyWithRetry(() => import('./components/SeniorSuperUserPanel'));
const TrendAnalysis = lazyWithRetry(() => import('./components/TrendAnalysis'));

function PortalLoadingFallback({ label = 'Loading...' }) {
  return (
    <div className="flex flex-col items-center justify-center min-h-[45vh] gap-3 p-6">
      <div className="w-7 h-7 rounded-full border-[3px] border-zinc-200 dark:border-zinc-800 border-t-emerald-600 animate-spin" />
      <span className="text-xs text-zinc-500 font-semibold tracking-wide">{label}</span>
    </div>
  );
}
import { SCHOOL_LEVELS, DEFAULT_KG_SUBJECT_MAP, filterActiveSubjectsForLevel, resolveSchoolLevel, isJhsClass } from './constants/curriculum';
import {
  DEFAULT_CONDUCT,
  DEFAULT_INTEREST,
  DEFAULT_REMARKS,
  KG_CONDUCT,
  KG_INTEREST,
  KG_REMARKS,
  KG_CLASSES_DROPLIST,
} from './constants/dropList';
import { DEFAULT_MNOTIFY_SENDER_ID, normalizeSmsSenderId } from './utils/mnotifyHelpers';
import {
  parseReportTokenFromPathname,
  partitionExpiredReportLinks,
} from './utils/parentReportHelpers';
import {
  isTermSelectable,
  isTermLocked,
  getOrderedTermOptions,
} from './utils/rolloverHelpers';
import {
  DEFAULT_JHS_SUBJECT_MAP,
  DEFAULT_PRIMARY_SUBJECT_MAP,
  buildAccessibleClasses,
  resolveActiveTeacherSubjects,
  resolveHeadTeacherName,
  isPlaceholderTeacherName,
  resolveSyncedTeacherName,
  DEFAULT_TERM_DATE,
  DEFAULT_NEXT_TERM_BEGINS,
  DEFAULT_TIMES_OPEN,
  resolveEffectiveTimesOpen,
  applyDefaultTermSettings,
  REPORT_PRINT_MODES,
  normalizeReportPrintMode,
  saveStudentReportTransaction,
  saveBatchStudentPromotionsTransaction,
  saveParentContactsTransaction,
  cleanupExpiredParentReportsInDoc,
  publishParentReportsInDoc,
  deleteParentReportsInDoc,
  appendSmsLogInDoc,
  recordInstitutionSmsUsageTransaction,
} from './utils/schoolDataHandlers';
import {
  ACTIVITY_THROTTLE_MS,
  INACTIVITY_CHECK_INTERVAL_MS,
  VALID_SUBJECT_TEACHER_TABS,
  VALID_TEACHER_TABS,
  buildInactivityLogoutMessage,
  clearInactivityNotice,
  clearLastActivity,
  clearNavState,
  getInactivityTimeoutMs,
  hasPendingOfflineGradeSaves,
  isSessionInactiveExpired,
  patchNavState,
  readLastActivity,
  readNavState,
  resolveValidTab,
  setInactivityNotice,
  touchLastActivity,
} from './utils/sessionPersistence';
import { auth, db, getFirebaseConfig, isConfigValid } from './utils/firebase';
import { doc, getDoc, getDocFromServer, setDoc, updateDoc, FieldPath, deleteField, runTransaction, query, where, collection, getDocs, onSnapshot } from 'firebase/firestore';
import { signOut, onAuthStateChanged } from 'firebase/auth';
import toast, { Toaster } from 'react-hot-toast';

const MAIN_TABS = [
  { id: 'dashboard', name: 'Home', icon: LayoutDashboard },
  { id: 'roster', name: 'Roster', icon: Users },
  { id: 'gradebook', name: 'Gradebook', icon: FileSpreadsheet },
  { id: 'positions', name: 'Class Overview', icon: Award },
  { id: 'open', name: 'Records (OPEN)', icon: FileCode },
  { id: 'reports', name: 'Report Cards', icon: FileCode },
  { id: 'trends', name: 'Progress & Trends', icon: TrendingUp },
  { id: 'parents', name: 'Parents & SMS', icon: MessageSquare }
];

export default function App() {
  const publicReportToken =
    typeof window !== 'undefined' ? parseReportTokenFromPathname(window.location.pathname) : null;

  const [activeTab, setActiveTab] = useState('dashboard');
  const [theme, setTheme] = useState('light');
  
  // Auth States
  const [currentUser, setCurrentUser] = useState(null);
  const [userProfile, setUserProfile] = useState(null);
  const [institution, setInstitution] = useState(null);
  
  // Multi-term states
  const [activeTerm, setActiveTerm] = useState('Term 1');
  const [viewingTerm, setViewingTerm] = useState('Term 1');
  const [termData, setTermData] = useState({});

  // Multi-class & Subject Teacher states
  const [accessibleClasses, setAccessibleClasses] = useState([]);
  const [activeClassEntry, setActiveClassEntry] = useState(null);
  const [classOwnerProfile, setClassOwnerProfile] = useState(null);
  const [rosterVersion, setRosterVersion] = useState(0);
  const rosterVersionRef = useRef(0);
  const [schoolMockDocUid, setSchoolMockDocUid] = useState(null);
  const [viewingMockPortal, setViewingMockPortal] = useState(false);
  const [teacherSubjectKey, setTeacherSubjectKey] = useState('');
  const navHydratedUidRef = useRef('');
  const inactivitySigningOutRef = useRef(false);
  const mockEntryReturnIdxRef = useRef(null);

  const navigateTeacherTab = (nextTab) => {
    if (!nextTab) return;
    if (nextTab !== activeTab || viewingMockPortal) {
      appHistory.pushRoute(
        { scope: 'teacher', tab: nextTab, mock: false },
        `#/sba/${nextTab}`
      );
      setViewingMockPortal(false);
      setActiveTab(nextTab);
    }
  };

  const openTeacherMockPortal = () => {
    mockEntryReturnIdxRef.current = appHistory.getCurrentIdx();
    const savedMockTab = readNavState(currentUser?.uid)?.mockNavByDoc?.[schoolMockDocUid]?.tab || 'home';
    appHistory.pushRoute(
      { scope: 'teacher', tab: activeTab, mock: true, mockTab: savedMockTab },
      `#/mock/${savedMockTab}`
    );
    setViewingMockPortal(true);
  };

  const closeTeacherMockPortal = () => {
    const returnIdx = mockEntryReturnIdxRef.current;
    mockEntryReturnIdxRef.current = null;
    if (returnIdx !== null && appHistory.rewindToIdx(returnIdx)) {
      return;
    }
    appHistory.pushRoute(
      { scope: 'teacher', tab: activeTab, mock: false },
      `#/sba/${activeTab}`
    );
    setViewingMockPortal(false);
  };

  // Database States
  const [metadata, setMetadata] = useState(null);
  const [students, setStudents] = useState([]);
  const studentsRef = useRef([]);
  const [grades, setGrades] = useState({});
  const [dropLists, setDropLists] = useState(null);
  const [smsGatewayConfig, setSmsGatewayConfig] = useState({
    provider: 'mnotify',
    senderId: DEFAULT_MNOTIFY_SENDER_ID,
    apiKey: '',
    dispatchSecret: ''
  });
  const [smsLogs, setSmsLogs] = useState([]);
  const smsLogsRef = useRef([]);
  const activeParentReportLinksRef = useRef([]);

  const isSubjectTeacherMode = Boolean(
    userProfile?.role === 'subject_teacher' ||
    (activeClassEntry && !activeClassEntry.isFormMaster)
  );
  const activeSchoolDocId = activeClassEntry?.classUid || currentUser?.uid;

  // Opportunistically batch-delete expired 30-day parent report snapshots without background crons
  const cleanupExpiredParentReports = async (targetDocId, rawLinks = activeParentReportLinksRef.current) => {
    if (!db || !(auth?.currentUser || currentUser) || !targetDocId) {
      const { activeLinks } = partitionExpiredReportLinks(rawLinks, Date.now());
      activeParentReportLinksRef.current = activeLinks;
      return activeLinks;
    }
    const activeLinks = await cleanupExpiredParentReportsInDoc({ db, targetDocId, rawLinks });
    activeParentReportLinksRef.current = activeLinks;
    return activeLinks;
  };

  // Get full class subjects (for Report Cards / Broadsheet) and Gradebook subjects
  // Class Teachers always get full subject access in their own class; Subject Teachers get their allocated subjects
  const {
    level: currentSchoolLevel,
    subjectMap,
    subjectsList,
    teacherSubjects,
    gradebookSubjects,
  } = resolveActiveTeacherSubjects({
    userProfile,
    classOwnerProfile,
    activeClassEntry,
    metadata,
    institution,
    isSubjectTeacherMode,
  });
  const isKgMode = currentSchoolLevel === SCHOOL_LEVELS.KG;
  const [isLoading, setIsLoading] = useState(true);

  // API Key & Chat states
  const apiKey = import.meta.env.VITE_GEMINI_API_KEY || '';
  const [isChatOpen, setIsChatOpen] = useState(false);
  useAndroidBackButton(isChatOpen, () => setIsChatOpen(false));

  const [printAll, setPrintAll] = useState(false);
  const [printSingleStudent, setPrintSingleStudent] = useState(null);
  const [printPageMode, setPrintPageMode] = useState(REPORT_PRINT_MODES.BOTH);
  const [printPromotionMap, setPrintPromotionMap] = useState({});

  const activeTermRef = useRef(activeTerm);
  activeTermRef.current = activeTerm;
  const viewingTermRef = useRef(viewingTerm);
  viewingTermRef.current = viewingTerm;
  const userProfileRef = useRef(userProfile);
  userProfileRef.current = userProfile;
  const institutionRef = useRef(institution);
  institutionRef.current = institution;
  const prevActiveTermLockedRef = useRef(false);

  // Offline-resilient batched grade save queue (reduces Firestore writes & auto-syncs on reconnect)
  const pendingGradeQueueRef = useRef(new Map());
  const gradeFlushPromiseRef = useRef(null);
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [syncStatus, setSyncStatus] = useState('idle'); // 'idle' | 'pending' | 'saving' | 'saved' | 'offline' | 'error'

  const persistPendingQueueToStorage = () => {
    try {
      if (typeof localStorage === 'undefined') return;
      const entries = Array.from(pendingGradeQueueRef.current.entries());
      if (entries.length === 0) {
        localStorage.removeItem('websba_pending_grades_v1');
      } else {
        localStorage.setItem('websba_pending_grades_v1', JSON.stringify(entries));
      }
    } catch {
      // Ignore storage quota errors
    }
  };

  // Notify open teacher tabs immediately if the Headteacher locks the active term live
  useEffect(() => {
    const lockedNow = isTermLocked(institution, activeTerm);
    if (lockedNow && !prevActiveTermLockedRef.current && currentUser && !userProfile?.isAdmin && !userProfile?.isSeniorSuperUser) {
      toast(`${activeTerm} has been locked by the Headteacher. Editing is paused until unlocked.`, {
        icon: '🔒',
        duration: 5000,
      });
    }
    prevActiveTermLockedRef.current = lockedNow;
  }, [institution, activeTerm, currentUser, userProfile?.isAdmin, userProfile?.isSeniorSuperUser]);
  const activeClassEntryRef = useRef(activeClassEntry);
  activeClassEntryRef.current = activeClassEntry;
  const currentUserRef = useRef(currentUser);
  currentUserRef.current = currentUser;

  const handlePrintAll = (mode = REPORT_PRINT_MODES.BOTH, promoMap = {}) => {
    setPrintPageMode(normalizeReportPrintMode(mode));
    setPrintPromotionMap(promoMap && typeof promoMap === 'object' ? promoMap : {});
    setPrintAll(true);
    setTimeout(() => {
      window.print();
      setPrintAll(false);
    }, 250);
  };

  const handlePrintSingle = (student, mode = REPORT_PRINT_MODES.BOTH, promoMap = {}) => {
    setPrintPageMode(normalizeReportPrintMode(mode));
    setPrintPromotionMap(promoMap && typeof promoMap === 'object' ? promoMap : {});
    setPrintSingleStudent(student);
    setTimeout(() => {
      window.print();
      setPrintSingleStudent(null);
    }, 500);
  };

  const handlePrintAnalytics = (aiSummaryText) => {
    const subjectCount = teacherSubjects?.length || (isKgMode ? 4 : 9);
    const totalStudents = computedResults.length;
    const classAvg = isKgMode
      ? (totalStudents > 0
          ? (computedResults.reduce((sum, s) => sum + (s.readinessScore ?? 0), 0) / totalStudents).toFixed(1)
          : '0')
      : (totalStudents > 0 
          ? (computedResults.reduce((sum, s) => sum + (s.overallTotal || 0), 0) / (totalStudents * subjectCount)).toFixed(1)
          : '0');
    const passCount = isKgMode
      ? computedResults.filter(s => (s.masteryCounts?.IND || 0) + (s.masteryCounts?.DEV || 0) > 0 && (s.masteryCounts?.NYS || 0) === 0).length
      : computedResults.filter(s => (s.overallTotal / subjectCount) >= 40).length;
    const passRate = totalStudents > 0 ? ((passCount / totalStudents) * 100).toFixed(1) : '0';

    const sorted = isKgMode ? [] : [...computedResults].sort((a, b) => b.overallTotal - a.overallTotal);
    const top5 = sorted.slice(0, 5);
    const bottom5 = sorted.slice(-5);

    const topRows = top5.map((s, i) => `<tr><td style="padding:8px;border:1px solid #ccc;font-weight:bold">${i+1}</td><td style="padding:8px;border:1px solid #ccc">${s.name}</td><td style="padding:8px;border:1px solid #ccc;text-align:right">${(s.overallTotal / subjectCount).toFixed(1)}%</td></tr>`).join('');
    const bottomRows = bottom5.map((s, i) => `<tr><td style="padding:8px;border:1px solid #ccc;font-weight:bold">${totalStudents - 4 + i}</td><td style="padding:8px;border:1px solid #ccc">${s.name}</td><td style="padding:8px;border:1px solid #ccc;text-align:right">${(s.overallTotal / subjectCount).toFixed(1)}%</td></tr>`).join('');

    const kgMasteryRows = isKgMode
      ? computedResults.map((s) => {
          const areaBadges = Object.entries(s.subjects || {})
            .map(([areaName, info]) => `${areaName}: <strong>${info.rating || '—'}</strong>`)
            .join(' • ');
          return `<tr><td style="padding:8px;border:1px solid #ccc">${s.name}</td><td style="padding:8px;border:1px solid #ccc;font-size:11px">${areaBadges}</td><td style="padding:8px;border:1px solid #ccc;text-align:right;font-weight:bold">${s.readinessStatus || 'In Progress'}</td></tr>`;
        }).join('')
      : '';

    // Convert AI summary markdown to simple HTML
    let summaryHtml = '<p style="color:#888;font-style:italic">AI Summary not generated. Please generate the AI summary on the dashboard before exporting.</p>';
    if (aiSummaryText) {
      summaryHtml = aiSummaryText
        .replace(/^### (.*$)/gm, '<h3 style="margin-top:20px;margin-bottom:8px;font-size:16px;color:#111">$1</h3>')
        .replace(/^## (.*$)/gm, '<h2 style="margin-top:24px;margin-bottom:12px;font-size:20px;color:#111">$1</h2>')
        .replace(/^# (.*$)/gm, '<h1 style="margin-top:20px;margin-bottom:16px;font-size:24px;border-bottom:2px solid #e4e4e7;padding-bottom:8px;color:#111">$1</h1>')
        .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
        .replace(/^- (.*$)/gm, '<li style="margin-left:16px;margin-bottom:4px">$1</li>')
        .replace(/\n\n/g, '</p><p style="margin-bottom:12px;font-size:14px;line-height:1.7">')
        .replace(/\n/g, '<br/>');
      summaryHtml = '<p style="margin-bottom:12px;font-size:14px;line-height:1.7">' + summaryHtml + '</p>';
    }

    const html = `<html>
      <head>
        <title>Analytics Report - ${metadata?.classLevel || 'Class'}</title>
        <style>
          * { margin: 0; padding: 0; box-sizing: border-box; }
          body { font-family: system-ui, -apple-system, sans-serif; color: #18181b; line-height: 1.6; }
          .page { padding: 40px; page-break-after: always; }
          .page:last-child { page-break-after: auto; }
          h1 { font-size: 24px; margin-bottom: 8px; }
          h2 { font-size: 20px; margin-bottom: 12px; padding-bottom: 4px; border-bottom: 1px solid #ccc; }
          table { width: 100%; border-collapse: collapse; font-size: 13px; }
          th { padding: 8px; border: 1px solid #ccc; background: #f4f4f5; text-align: left; font-size: 12px; }
          td { padding: 8px; border: 1px solid #ccc; }
          .kpi-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; margin: 24px 0; }
          .kpi-card { border: 1px solid #d4d4d8; border-radius: 8px; padding: 16px; text-align: center; }
          .kpi-label { font-size: 11px; text-transform: uppercase; letter-spacing: 1px; color: #71717a; margin-bottom: 4px; }
          .kpi-value { font-size: 28px; font-weight: 800; }
          .sig-row { display: flex; justify-content: space-between; margin-top: 80px; padding: 0 40px; }
          .sig-block { text-align: center; width: 240px; }
          .sig-line { border-bottom: 1px solid #000; height: 48px; margin-bottom: 4px; }
          .sig-title { font-weight: bold; text-transform: uppercase; font-size: 12px; letter-spacing: 1px; }
          .sig-sub { font-size: 11px; color: #71717a; }
          @media print { body { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
        </style>
      </head>
      <body>
        <div class="page">
          <div style="text-align:center;border-bottom:2px solid #000;padding-bottom:16px;margin-bottom:24px">
            <h1 style="font-size:28px;font-weight:900;text-transform:uppercase;letter-spacing:2px;margin-bottom:4px">${metadata?.schoolName || 'School Name'}</h1>
            <div style="font-size:16px;font-weight:600;color:#555;text-transform:uppercase">${metadata?.district || ''}</div>
            <div style="margin-top:12px;display:flex;justify-content:center;gap:32px;font-size:13px;font-weight:600">
              <span>CLASS: ${metadata?.classLevel || 'N/A'}</span>
              <span>TERM: ${metadata?.term || 'N/A'}</span>
              <span>ACADEMIC YEAR: ${metadata?.academicYear || 'N/A'}</span>
            </div>
          </div>

          <div style="text-align:center;background:#f4f4f5;padding:20px;border-radius:8px;border:1px solid #d4d4d8;margin-bottom:28px">
            <h2 style="font-size:22px;font-weight:700;border:none;margin-bottom:12px">Class Performance Analytics Report</h2>
            <div class="kpi-grid">
              <div class="kpi-card"><div class="kpi-label">${isKgMode ? 'Mastery Index' : 'Class Average'}</div><div class="kpi-value" style="color:#059669">${classAvg}%</div></div>
              <div class="kpi-card"><div class="kpi-label">${isKgMode ? 'On-Track Mastery' : 'Pass Rate'}</div><div class="kpi-value" style="color:#2563eb">${passRate}%</div></div>
              <div class="kpi-card"><div class="kpi-label">Enrolment</div><div class="kpi-value">${totalStudents}</div></div>
            </div>
          </div>

          <div style="margin-bottom:20px">${summaryHtml}</div>
        </div>

        <div class="page">
          ${isKgMode
            ? `<h2>Kindergarten Learning Area Developmental Overview</h2>
               <table style="margin-bottom:32px"><thead><tr><th>Learner</th><th>Learning Areas</th><th style="text-align:right">Readiness</th></tr></thead><tbody>${kgMasteryRows}</tbody></table>`
            : `<h2>Top 5 Students</h2>
               <table style="margin-bottom:32px"><thead><tr><th>Pos</th><th>Name</th><th style="text-align:right">Average</th></tr></thead><tbody>${topRows}</tbody></table>

               <h2>Bottom 5 Students</h2>
               <table style="margin-bottom:32px"><thead><tr><th>Pos</th><th>Name</th><th style="text-align:right">Average</th></tr></thead><tbody>${bottomRows}</tbody></table>`
          }

          <div class="sig-row">
            <div class="sig-block">
              <div class="sig-line"></div>
              <div class="sig-title">Class Teacher</div>
              <div class="sig-sub">${String(metadata?.teacherName || '').trim().toUpperCase()}</div>
              <div class="sig-sub">Signature & Date</div>
            </div>
            <div class="sig-block">
              <div class="sig-line"></div>
              <div class="sig-title">Headmaster</div>
              <div class="sig-sub">${resolveHeadTeacherName(institution, metadata).toUpperCase()}</div>
              <div class="sig-sub">Signature, Date & Stamp</div>
            </div>
          </div>
        </div>
      </body>
    </html>`;

    const win = window.open('', '', 'left=0,top=0,width=800,height=900,toolbar=0,scrollbars=1,status=0');
    win.document.write(html);
    win.document.close();
    win.focus();
    setTimeout(() => { win.print(); }, 300);
  };

  // Hide document title during printing so it doesn't show in the browser print header
  useEffect(() => {
    const originalTitle = document.title;
    const handleBeforePrint = () => {
      document.title = '\u200B'; // zero-width space
    };
    const handleAfterPrint = () => {
      document.title = originalTitle;
    };
    
    window.addEventListener('beforeprint', handleBeforePrint);
    window.addEventListener('afterprint', handleAfterPrint);
    
    return () => {
      window.removeEventListener('beforeprint', handleBeforePrint);
      window.removeEventListener('afterprint', handleAfterPrint);
    };
  }, []);

  // Auth Subscription Listener with Strict Multi-Tenant Isolation & Self-Healing
  useEffect(() => {
    if (publicReportToken) {
      setIsLoading(false);
      return;
    }
    if (!auth) {
      setIsLoading(false);
      return;
    }
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      // 1. Immediately purge all session state to prevent cross-session leakage
      setCurrentUser(user);
      setUserProfile(null);
      setInstitution(null);
      setMetadata(null);
      setStudents([]);
      studentsRef.current = [];
      setGrades({});
      setDropLists(null);
      setTermData({});
      setAccessibleClasses([]);
      setActiveClassEntry(null);
      setClassOwnerProfile(null);
      setRosterVersion(0);
      rosterVersionRef.current = 0;
      activeParentReportLinksRef.current = [];
      setSchoolMockDocUid(null);
      setViewingMockPortal(false);
      setTeacherSubjectKey('');
      navHydratedUidRef.current = '';

      if (user) {
        setIsLoading(true);
        try {
          let isFreshInteractiveLogin = false;
          try {
            if (sessionStorage.getItem('websba_fresh_login_pending') === '1') {
              isFreshInteractiveLogin = true;
              sessionStorage.removeItem('websba_fresh_login_pending');
            }
          } catch {}

          if (isFreshInteractiveLogin) {
            clearNavState(user.uid);
            touchLastActivity(user.uid);
            clearInactivityNotice();
          }

          const enforceColdStartInactivity = async (profileCandidate, emailCandidate) => {
            if (isFreshInteractiveLogin) {
              touchLastActivity(user.uid);
              return false;
            }
            const timeoutMs = getInactivityTimeoutMs({
              userProfile: profileCandidate,
              userEmail: emailCandidate,
            });
            const lastAct = readLastActivity(user.uid);
            if (lastAct && isSessionInactiveExpired({ lastActivityMs: lastAct, timeoutMs })) {
              if (pendingGradeQueueRef.current.size > 0 || hasPendingOfflineGradeSaves()) {
                // Keep session alive until queued offline marks finish syncing
                return false;
              }
              clearLastActivity(user.uid);
              clearNavState(user.uid);
              setInactivityNotice(buildInactivityLogoutMessage(timeoutMs));
              await signOut(auth).catch(() => {});
              setCurrentUser(null);
              setUserProfile(null);
              setInstitution(null);
              setIsLoading(false);
              return true;
            }
            touchLastActivity(user.uid);
            return false;
          };

          // 2. Fetch profile from 'teachers' collection — BYPASS IndexedDB cache to get fresh server data
          const profileDocRef = doc(db, "teachers", user.uid);
          let profileSnap;
          try {
            profileSnap = await getDocFromServer(profileDocRef);
          } catch (serverErr) {
            // Fallback to cache if offline
            console.warn("Server read failed, falling back to cache:", serverErr);
            profileSnap = await getDoc(profileDocRef);
          }
          let profileData = profileSnap.exists() ? profileSnap.data() : null;
          const userEmail = (user.email || '').toLowerCase().trim();

          // Check if Senior Super User
          if (userEmail === 'system@flawlex.com' || profileData?.isSeniorSuperUser) {
            const seniorProfile = {
              isSeniorSuperUser: true,
              name: "Senior Super User",
              email: user.email,
              ...profileData,
            };
            if (await enforceColdStartInactivity(seniorProfile, user.email)) return;
            setUserProfile(seniorProfile);
            setIsLoading(false);
            return;
          }

          // Determine if Admin User
          const isAdminUser = profileData?.isAdmin === true;

          // 3. Resolve Institution
          let userInstId = profileData?.institutionId;
          let instData = null;

          if (userInstId && userInstId !== 'unknown') {
            const instSnap = await getDoc(doc(db, "institutions", userInstId));
            if (instSnap.exists()) {
              instData = { id: instSnap.id, ...instSnap.data() };
            }
          }

          // If no institution loaded yet, query institutions by adminEmail
          if (!instData && userEmail) {
            const qInst = query(collection(db, "institutions"), where("adminEmail", "==", userEmail));
            const qSnap = await getDocs(qInst);
            if (!qSnap.empty) {
              const instDocs = qSnap.docs.map(d => ({ id: d.id, ...d.data() }));
              instDocs.sort((a,b) => (a.createdAt || a.id).localeCompare(b.createdAt || b.id));
              instData = instDocs[0];
              userInstId = instData.id;
            }
          }

          // ═══════════════════════════════════════════════════════
          // SECURITY GUARD: DELETED ACCOUNT DETECTION
          // If no profile doc exists on the SERVER and user is NOT a
          // registered institution admin, REJECT LOGIN immediately.
          // ═══════════════════════════════════════════════════════
          if (!profileSnap.exists() && !instData) {
            console.warn(`SECURITY: Deleted account login blocked for ${user.email} (${user.uid})`);
            sessionStorage.setItem(
              'auth_deleted_error',
              'Invalid login credentials. This account has been deleted by an administrator and can no longer be used.'
            );
            await signOut(auth);
            setCurrentUser(null);
            setUserProfile(null);
            setInstitution(null);
            setIsLoading(false);
            toast.error("This account has been deleted by an administrator and can no longer be used.");
            return;
          }

          if (instData) {
            setInstitution(instData);
          }

          // Self-heal teacher profile document if institutionId was missing or outdated
          if (profileSnap.exists() && userInstId && profileData?.institutionId !== userInstId) {
            await setDoc(profileDocRef, { institutionId: userInstId }, { merge: true });
            profileData = { ...profileData, institutionId: userInstId };
          }

          // 4. Handle Admin vs Teacher profile state
          if (isAdminUser) {
            const adminProfile = {
              isAdmin: true,
              name: profileData?.name || "Admin",
              email: user.email,
              institutionId: userInstId,
              ...profileData,
            };
            if (await enforceColdStartInactivity(adminProfile, user.email)) return;
            setUserProfile(adminProfile);

            // Unblock UI immediately so Admin dashboard renders with zero delay
            setIsLoading(false);
            return;
          } else if (isBeceMockProfile(profileData)) {
            // Dedicated Basic 9 BECE Mock Coordinator login
            const mockProfile = {
              ...profileData,
              role: BECE_MOCK_ROLE,
              email: user.email,
              institutionId: userInstId,
            };
            if (await enforceColdStartInactivity(mockProfile, user.email)) return;
            setUserProfile(mockProfile);
            setIsLoading(false);
            return;
          } else {
            // Teacher with valid profile
            const currentProf = profileData;
            if (await enforceColdStartInactivity(currentProf, user.email)) return;
            setUserProfile(currentProf);

            const savedNav = readNavState(user.uid);
            const isDedicatedSub = currentProf?.role === 'subject_teacher';
            const restoredTab = resolveValidTab(
              savedNav.teacherTab,
              isDedicatedSub ? VALID_SUBJECT_TEACHER_TABS : VALID_TEACHER_TABS,
              isDedicatedSub ? 'gradebook' : 'dashboard'
            );
            setActiveTab(restoredTab);

            // If this is a Basic 9 Class Teacher (Form Master), check if the Headmaster has activated the school's Basic 9 Mock Portal
            let discoveredMockDocUid = null;
            if (
              currentProf?.role !== 'subject_teacher' &&
              isBasic9ClassName(currentProf?.assignedClass) &&
              userInstId
            ) {
              try {
                const qMock = query(
                  collection(db, "teachers"),
                  where("institutionId", "==", userInstId),
                  where("role", "==", BECE_MOCK_ROLE)
                );
                const mSnap = await getDocs(qMock);
                if (!mSnap.empty) {
                  discoveredMockDocUid = mSnap.docs[0].id;
                  setSchoolMockDocUid(discoveredMockDocUid);
                }
              } catch (mockErr) {
                console.warn("Basic 9 Mock lookup skipped:", mockErr);
              }
            }

            if (discoveredMockDocUid && savedNav.teacherViewingMockPortal === true) {
              setViewingMockPortal(true);
            }

            const classesList = buildAccessibleClasses(currentProf, user.uid);
            setAccessibleClasses(classesList);

            const storedClassUid = sessionStorage.getItem('targetViewingClassUid');
            const preferredClassUid = storedClassUid || savedNav.teacherClassUid || '';
            const chosenClass = classesList.find(c => c.classUid === preferredClassUid) || classesList[0] || null;
            setActiveClassEntry(chosenClass);
            sessionStorage.removeItem('targetViewingClassUid');

            const restoredSubKey = chosenClass?.classUid
              ? savedNav.teacherSubjectByClass?.[chosenClass.classUid] || ''
              : '';
            setTeacherSubjectKey(restoredSubKey);

            navHydratedUidRef.current = user.uid;

            // If dedicated subject teacher has no classes allocated yet, do NOT auto-create a school doc
            if (currentProf?.role === 'subject_teacher' && !chosenClass) {
              setIsLoading(false);
              return;
            }

            const targetSchoolUid = chosenClass?.classUid || user.uid;
            await fetchTeacherData(targetSchoolUid, userInstId, currentProf, chosenClass, user.uid);
          }
        } catch (e) {
          console.error("Error loading user session:", e);
          setIsLoading(false);
        }
      } else {
        setIsLoading(false);
      }
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!institution?.id) return undefined;
    const unsub = onSnapshot(
      doc(db, "institutions", institution.id),
      (snap) => {
        if (snap.exists()) {
          const freshInst = { id: snap.id, ...snap.data() };
          setInstitution(freshInst);

          // If Senior Super Admin rolled the school to a new term while a teacher had this tab open,
          // automatically reload the fresh term & carried-forward roster so they never overwrite the old term!
          const prof = userProfileRef.current;
          const authUser = currentUserRef.current;
          if (
            freshInst.activeTerm &&
            activeTermRef.current &&
            freshInst.activeTerm !== activeTermRef.current &&
            prof &&
            !prof.isAdmin &&
            !prof.isSeniorSuperUser &&
            authUser?.uid
          ) {
            const chosenCls = activeClassEntryRef.current;
            const targetDocUid = chosenCls?.classUid || authUser.uid;
            toast.success(`Your school has moved to ${freshInst.activeTerm}. Loading ${freshInst.activeTerm} records...`, {
              id: 'term-rollover-sync',
              duration: 5000,
            });
            fetchTeacherData(targetDocUid, freshInst.id, prof, chosenCls, authUser.uid);
          }
        }
      },
      (err) => {
        console.warn("Institution live listener skipped:", err?.message || err);
      }
    );
    return () => unsub();
  }, [institution?.id]);

  // Real-time class document sync on read-only overview/archive/trends tabs so any updates
  // by subject teachers, other devices, or the Headteacher automatically refresh the Termly Record Pack.
  useEffect(() => {
    const isLiveViewTab = activeTab === 'positions' || activeTab === 'open' || activeTab === 'trends';
    if (!isLiveViewTab || !db || !activeSchoolDocId) return undefined;

    const unsub = onSnapshot(
      doc(db, 'schools', activeSchoolDocId),
      (snap) => {
        if (!snap.exists()) return;
        const fresh = snap.data();
        if (fresh.terms && typeof fresh.terms === 'object') {
          setTermData((prev) => {
            const next = { ...prev };
            ['Term 1', 'Term 2', 'Term 3'].forEach((tKey) => {
              if (fresh.terms[tKey]) {
                next[tKey] = {
                  ...(prev?.[tKey] || {}),
                  ...fresh.terms[tKey],
                  grades: fresh.terms[tKey].grades || {},
                  students: Array.isArray(fresh.terms[tKey].students) ? fresh.terms[tKey].students : [],
                };
              }
            });
            return next;
          });
          const curTermKey = viewingTermRef.current || activeTermRef.current || 'Term 1';
          const freshTerm = fresh.terms[curTermKey];
          if (freshTerm) {
            const nextStudents = Array.isArray(freshTerm.students) ? freshTerm.students : [];
            setStudents(nextStudents);
            studentsRef.current = nextStudents;
            setGrades(freshTerm.grades || {});
            const nextVer = freshTerm.rosterVersion || 0;
            setRosterVersion(nextVer);
            rosterVersionRef.current = nextVer;
          }
        }
        if (fresh.metadata && typeof fresh.metadata === 'object') {
          setMetadata((prev) => {
            if (!prev) return prev;
            const merged = applyDefaultTermSettings(fresh.metadata, institution);
            return {
              ...prev,
              ...merged,
              teacherName:
                !isPlaceholderTeacherName(fresh.metadata.teacherName)
                  ? String(fresh.metadata.teacherName).trim()
                  : prev.teacherName,
              headTeacherName: resolveHeadTeacherName(institution, fresh.metadata),
              schoolName: institution?.schoolName || fresh.metadata.schoolName || prev.schoolName,
              district: institution?.district || fresh.metadata.district || prev.district,
              schoolCrestUrl: institution?.schoolCrestUrl || fresh.metadata.schoolCrestUrl || prev.schoolCrestUrl || '',
            };
          });
        }
      },
      (err) => {
        console.warn('Class overview live listener skipped:', err?.message || err);
      }
    );

    return () => unsub();
  }, [activeTab, activeSchoolDocId, institution]);

  // Keep class metadata aligned live whenever School Admin updates Headteacher's Name or School Term Defaults
  useEffect(() => {
    if (!institution) return;
    const hasHeadName = Object.prototype.hasOwnProperty.call(institution, 'headTeacherName');
    const instHeadTeacherName = hasHeadName ? String(institution.headTeacherName || '').trim() : null;
    const hasInstTermDefaults = Boolean(
      String(institution.termDate || '').trim() ||
      String(institution.nextTermBegins || '').trim() ||
      (Number.isFinite(Number(institution.timesOpen)) && Number(institution.timesOpen) > 0)
    );
    const instTermUpdatedAt = String(
      institution.termSettingsUpdatedAt || institution.timesOpenUpdatedAt || ''
    ).trim();

    setMetadata((prev) => {
      if (!prev) return prev;
      let changed = false;
      const next = { ...prev };

      if (hasHeadName && prev.headTeacherName !== instHeadTeacherName) {
        next.headTeacherName = instHeadTeacherName;
        changed = true;
      }

      if (hasInstTermDefaults) {
        const synced = applyDefaultTermSettings(prev, institution);
        if (
          Number(prev.timesOpen) !== Number(synced.timesOpen) ||
          String(prev.date || '') !== String(synced.date || '') ||
          String(prev.nextTermBegins || '') !== String(synced.nextTermBegins || '')
        ) {
          next.timesOpen = synced.timesOpen;
          next.date = synced.date;
          next.nextTermBegins = synced.nextTermBegins;
          if (instTermUpdatedAt) {
            next.termSettingsUpdatedAt = instTermUpdatedAt;
            next.timesOpenUpdatedAt = instTermUpdatedAt;
          }
          changed = true;
        }
      }

      return changed ? next : prev;
    });
  }, [institution]);

  const fetchTeacherData = async (uid, instId, currentProf = null, chosenClass = null, authUid = null) => {
    setIsLoading(true);
    try {
      let activeInstTerm = null;
      let fetchedInstData = null;

      if (instId && instId !== 'unknown') {
        const instRef = doc(db, "institutions", instId);
        const instSnap = await getDoc(instRef);
        if (instSnap.exists()) {
           fetchedInstData = { id: instSnap.id, ...instSnap.data() };
           setInstitution(fetchedInstData);
           activeInstTerm = fetchedInstData.activeTerm;
        }
      }

      // If loading another Form Master's class as a Subject Teacher, fetch the class owner's profile for full subject list
      if (uid && authUid && uid !== authUid) {
        try {
          let ownerSnap;
          try {
            ownerSnap = await getDocFromServer(doc(db, "teachers", uid));
          } catch {
            ownerSnap = await getDoc(doc(db, "teachers", uid));
          }
          if (ownerSnap.exists()) {
            setClassOwnerProfile(ownerSnap.data());
          }
        } catch (ownerErr) {
          console.warn("Could not fetch class owner profile:", ownerErr);
        }
      } else {
        setClassOwnerProfile(currentProf);
      }

      const isSubTeacherForThisClass = Boolean(
        currentProf?.role === 'subject_teacher' ||
        (chosenClass && !chosenClass.isFormMaster)
      );

      const docRef = doc(db, "schools", uid);
      let docSnap;
      try {
        docSnap = await getDocFromServer(docRef);
      } catch {
        docSnap = await getDoc(docRef);
      }

      if (docSnap.exists()) {
        const data = docSnap.data();
        
        let loadedTerms = data.terms ? structuredClone(data.terms) : null;
        let loadedActiveTerm = activeInstTerm || data.activeTerm || "Term 1";
        let needsMigrationWrite = false;

        // Auto-migrate legacy structure
        if (!loadedTerms) {
          loadedTerms = {
            "Term 1": {
              grades: data.grades || {},
              students: data.students || []
            }
          };
          needsMigrationWrite = true;
        }
        
        // Ensure all 3 terms exist
        ['Term 1', 'Term 2', 'Term 3'].forEach(t => {
          if (!loadedTerms[t]) {
            loadedTerms[t] = { grades: {}, students: [] };
            needsMigrationWrite = true;
          }
        });

        // Self-heal any literal dotted top-level keys ("terms.Term X.students" / "terms.Term X.grades")
        const dottedKeys = Object.keys(data).filter(k => k.startsWith('terms.'));
        const deleteFieldArgs = [];
        if (dottedKeys.length > 0) {
          dottedKeys.forEach(dk => {
            const parts = dk.split('.');
            const tName = parts[1];
            const fType = parts[2];
            if (tName && (fType === 'students' || fType === 'grades')) {
              if (!loadedTerms[tName]) loadedTerms[tName] = { grades: {}, students: [] };
              if (fType === 'students' && Array.isArray(data[dk])) {
                loadedTerms[tName].students = data[dk];
              } else if (fType === 'grades' && data[dk] && typeof data[dk] === 'object') {
                loadedTerms[tName].grades = {
                  ...(loadedTerms[tName].grades || {}),
                  ...data[dk]
                };
              }
              deleteFieldArgs.push(new FieldPath(dk), deleteField());
            }
          });
          needsMigrationWrite = true;
        }

        // Only write to Firestore when a real migration or dotted-key recovery is needed
        if (needsMigrationWrite && !isSubTeacherForThisClass) {
          if (deleteFieldArgs.length > 0) {
            updateDoc(docRef, new FieldPath('terms'), loadedTerms, new FieldPath('activeTerm'), loadedActiveTerm, ...deleteFieldArgs).catch(console.error);
          } else {
            setDoc(docRef, { terms: loadedTerms, activeTerm: loadedActiveTerm }, { merge: true }).catch(console.error);
          }
        } else if (deleteFieldArgs.length > 0) {
          updateDoc(docRef, new FieldPath('terms'), loadedTerms, ...deleteFieldArgs).catch(console.error);
        }

        const rawReportLinks = Array.isArray(data.activeParentReportLinks) ? data.activeParentReportLinks : [];
        if (isSubTeacherForThisClass) {
          const { activeLinks } = partitionExpiredReportLinks(rawReportLinks, Date.now());
          activeParentReportLinksRef.current = activeLinks;
        } else {
          cleanupExpiredParentReports(uid, rawReportLinks).catch(console.warn);
        }

        const storedViewTerm = sessionStorage.getItem('targetViewingTerm');
        const savedNavTerm = readNavState(authUid || uid)?.teacherViewingTerm || '';
        const preferredViewTerm = storedViewTerm || savedNavTerm;
        const viewTerm =
          !isSubTeacherForThisClass &&
          preferredViewTerm &&
          loadedTerms[preferredViewTerm] &&
          isTermSelectable(preferredViewTerm, loadedActiveTerm)
            ? preferredViewTerm
            : loadedActiveTerm;

        setTermData(loadedTerms);
        setActiveTerm(loadedActiveTerm);
        setViewingTerm(viewTerm);
        sessionStorage.removeItem('targetViewingTerm');

        const activeTermData = loadedTerms[viewTerm] || { grades: {}, students: [] };
        const currentVer = activeTermData.rosterVersion || 0;
        setRosterVersion(currentVer);
        rosterVersionRef.current = currentVer;
        
        const effectiveInst = fetchedInstData || institution;
        const resolvedOwnTeacherName = !isSubTeacherForThisClass
          ? resolveSyncedTeacherName(currentProf?.name, data.metadata?.teacherName)
          : String(data.metadata?.teacherName || '').trim();
        const hydratedTermMeta = applyDefaultTermSettings(data.metadata || {}, effectiveInst);
        const mergedMetadata = {
          ...hydratedTermMeta,
          teacherName: !isPlaceholderTeacherName(resolvedOwnTeacherName)
            ? resolvedOwnTeacherName
            : (isPlaceholderTeacherName(data.metadata?.teacherName) ? '' : String(data.metadata?.teacherName || '').trim()),
          classLevel: chosenClass?.className || data.metadata?.classLevel || currentProf?.assignedClass || "BS. 7",
          schoolName: effectiveInst?.schoolName || data.metadata?.schoolName || "School Name",
          academicYear: effectiveInst?.academicYear || data.metadata?.academicYear || "2026/2027",
          headTeacherName: resolveHeadTeacherName(effectiveInst, data.metadata),
          level: resolveSchoolLevel(data.metadata?.classLevel || activeClassEntry?.className || currentProf?.assignedClass || '', currentProf?.level || data.metadata?.level)
        };
        setMetadata(mergedMetadata);

        // Self-heal teachers/{uid}.name if teacher previously saved their name in schools/{uid}.metadata
        if (
          !isSubTeacherForThisClass &&
          (!authUid || uid === authUid) &&
          !isPlaceholderTeacherName(resolvedOwnTeacherName) &&
          resolvedOwnTeacherName !== String(currentProf?.name || '').trim()
        ) {
          setUserProfile((prev) => (prev ? { ...prev, name: resolvedOwnTeacherName } : prev));
          updateDoc(doc(db, "teachers", uid), { name: resolvedOwnTeacherName }).catch(() => {});
        }
        setStudents(activeTermData.students || []);
        studentsRef.current = activeTermData.students || [];
        setGrades(activeTermData.grades || {});
        let loadedDropLists = data.dropLists;
        const isKgLoadedClass = mergedMetadata.level === SCHOOL_LEVELS.KG;
        if (!loadedDropLists) {
          loadedDropLists = isKgLoadedClass
            ? {
                conduct: [...KG_CONDUCT],
                interest: [...KG_INTEREST],
                remarks: [...KG_REMARKS],
                classes: [...KG_CLASSES_DROPLIST],
              }
            : {
                conduct: [...DEFAULT_CONDUCT],
                interest: [...DEFAULT_INTEREST],
                remarks: [...DEFAULT_REMARKS],
              };
          if (!isSubTeacherForThisClass) {
            setDoc(docRef, { dropLists: loadedDropLists }, { merge: true }).catch(console.error);
          }
        }
        // Migration: If the user has old compound activities, migrate them automatically
        if (loadedDropLists?.interest?.includes("Reading and research")) {
          loadedDropLists.interest = [
            "Reading novels", "Researching topics", "Sports", "Creative Arts", "Music", "Gardening",
            "Information Technology", "Drawing", "Painting", "Public speaking", "Debating", 
            "Science experiments", "Solving mathematics problems", "Cultural dancing", "Drama",
            "Handiwork", "Crafts", "Helping peers", "Teaching", "Writing", "Storytelling"
          ];
          if (!isSubTeacherForThisClass) {
            setDoc(docRef, { dropLists: loadedDropLists }, { merge: true }).catch(console.error);
          }
        }
        setDropLists(loadedDropLists);
        if (data.smsGatewayConfig && typeof data.smsGatewayConfig === 'object') {
          setSmsGatewayConfig({
            provider: data.smsGatewayConfig.provider || 'mnotify',
            senderId: normalizeSmsSenderId(data.smsGatewayConfig.senderId || DEFAULT_MNOTIFY_SENDER_ID),
            apiKey: data.smsGatewayConfig.apiKey || '',
            dispatchSecret: data.smsGatewayConfig.dispatchSecret || ''
          });
        } else {
          setSmsGatewayConfig({
            provider: 'mnotify',
            senderId: DEFAULT_MNOTIFY_SENDER_ID,
            apiKey: '',
            dispatchSecret: ''
          });
        }
        const loadedSmsLogs = Array.isArray(data.smsLogs) ? data.smsLogs : [];
        setSmsLogs(loadedSmsLogs);
        smsLogsRef.current = loadedSmsLogs;
      } else {
        // NEVER auto-create a dummy school document for a Subject Teacher!
        if (isSubTeacherForThisClass) {
          toast.error("The selected class record has not been initialized by its Form Master yet.");
          setIsLoading(false);
          return;
        }
        // Fallback default templates initialized for a Form Master / Class Teacher
        const initClassName = currentProf?.assignedClass || "BS. 7";
        const initLevel = resolveSchoolLevel(initClassName, currentProf?.level);
        const isKgInit = initLevel === SCHOOL_LEVELS.KG;
        const template = {
          institutionId: fetchedInstData?.id || currentProf?.institutionId || institution?.id || '',
          metadata: {
            schoolName: fetchedInstData?.schoolName || "My School Name",
            district: "My District",
            headTeacherName: resolveHeadTeacherName(fetchedInstData || institution, null),
            classLevel: initClassName,
            level: initLevel,
            term: "1st Term",
            academicYear: fetchedInstData?.academicYear || "2026/2027",
            date: DEFAULT_TERM_DATE,
            nextTermBegins: DEFAULT_NEXT_TERM_BEGINS,
            timesOpen: DEFAULT_TIMES_OPEN
          },
          students: [],
          grades: {},
          terms: {
            "Term 1": {
              grades: {},
              students: [],
              rosterVersion: 0
            },
            "Term 2": {
              grades: {},
              students: [],
              rosterVersion: 0
            },
            "Term 3": {
              grades: {},
              students: [],
              rosterVersion: 0
            }
          },
          activeTerm: activeInstTerm || "Term 1",
          dropLists: {
            conduct: isKgInit ? [...KG_CONDUCT] : [...DEFAULT_CONDUCT],
            interest: isKgInit ? [...KG_INTEREST] : [...DEFAULT_INTEREST],
            remarks: isKgInit ? [...KG_REMARKS] : [...DEFAULT_REMARKS],
            classes: isKgInit
              ? [...KG_CLASSES_DROPLIST]
              : [
                  "BS. 1", "BS. 1A", "BS. 1B",
                  "BS. 2", "BS. 2A", "BS. 2B",
                  "BS. 3", "BS. 3A", "BS. 3B",
                  "BS. 4", "BS. 4A", "BS. 4B",
                  "BS. 5", "BS. 5A", "BS. 5B",
                  "BS. 6", "BS. 6A", "BS. 6B",
                  "BS. 7", "BS. 7A", "BS. 7B",
                  "BS. 8", "BS. 8A", "BS. 8B",
                  "BS. 9", "BS. 9A", "BS. 9B"
                ]
          }
        };
        await setDoc(docRef, template);
        setMetadata(template.metadata);
        setStudents(template.students);
        studentsRef.current = template.students;
        setGrades(template.grades);
        setDropLists(template.dropLists);
        setSmsGatewayConfig({
          provider: 'mnotify',
          senderId: DEFAULT_MNOTIFY_SENDER_ID,
          apiKey: '',
          dispatchSecret: ''
        });
        setSmsLogs([]);
        smsLogsRef.current = [];
      }
    } catch (e) {
      console.error("Error loading school document:", e);
    } finally {
      setIsLoading(false);
    }
  };

  // Sync data when viewingTerm changes
  useEffect(() => {
    if (Object.keys(termData).length > 0) {
      const activeTermData = termData[viewingTerm] || { grades: {}, students: [] };
      setGrades(activeTermData.grades || {});
      setStudents(activeTermData.students || []);
      studentsRef.current = activeTermData.students || [];
      const ver = activeTermData.rosterVersion || 0;
      setRosterVersion(ver);
      rosterVersionRef.current = ver;
    }
  }, [viewingTerm, termData]);

  // Enforce allowed tabs, lock Subject Teachers to current term, and block switching to future inactive terms
  useEffect(() => {
    if (!isTermSelectable(viewingTerm, activeTerm)) {
      setViewingTerm(activeTerm);
      return;
    }
    if (isSubjectTeacherMode) {
      if (viewingTerm !== activeTerm) {
        setViewingTerm(activeTerm);
      }
      if (activeTab !== 'gradebook' && activeTab !== 'reports' && activeTab !== 'trends') {
        setActiveTab('gradebook');
      }
    }
  }, [isSubjectTeacherMode, activeTab, viewingTerm, activeTerm]);

  const handleSaveMetadata = async (newMeta) => {
    if (isSubjectTeacherMode) return;
    if (isTermLocked(institutionRef.current, activeTermRef.current)) {
      toast.error(`${activeTermRef.current} is locked by the Headteacher and cannot be edited.`);
      return;
    }
    const lockedHeadTeacherName = resolveHeadTeacherName(institution, metadata);
    const cleanTeacherName = String(newMeta?.teacherName || '').trim();
    const parsedTimesOpen = parseInt(String(newMeta?.timesOpen ?? ''), 10);
    const nextTimesOpen = Number.isFinite(parsedTimesOpen) && parsedTimesOpen >= 1
      ? parsedTimesOpen
      : (Number(metadata?.timesOpen) || DEFAULT_TIMES_OPEN);
    const nextDate = String(newMeta?.date ?? metadata?.date ?? '').trim();
    const nextReopen = String(newMeta?.nextTermBegins ?? metadata?.nextTermBegins ?? '').trim();
    const timesOpenChanged = nextTimesOpen !== Number(metadata?.timesOpen);
    const termDatesChanged =
      nextDate !== String(metadata?.date || '').trim() ||
      nextReopen !== String(metadata?.nextTermBegins || '').trim();
    const nowIso = new Date().toISOString();
    const sanitizedMeta = {
      ...(newMeta || {}),
      teacherName: cleanTeacherName,
      headTeacherName: lockedHeadTeacherName,
      timesOpen: nextTimesOpen,
      date: nextDate,
      nextTermBegins: nextReopen,
      ...(timesOpenChanged ? { timesOpenUpdatedAt: nowIso } : {}),
      ...(timesOpenChanged || termDatesChanged ? { termSettingsUpdatedAt: nowIso } : {}),
      termSettingsCustomized: true,
    };
    setMetadata(sanitizedMeta);
    const targetDocId = activeSchoolDocId || currentUser?.uid;
    if (currentUser && targetDocId) {
      try {
        await setDoc(doc(db, "schools", targetDocId), { metadata: sanitizedMeta }, { merge: true });
        if (
          targetDocId === currentUser.uid &&
          cleanTeacherName &&
          !isPlaceholderTeacherName(cleanTeacherName)
        ) {
          setUserProfile((prev) => (prev ? { ...prev, name: cleanTeacherName } : prev));
          await setDoc(doc(db, "teachers", currentUser.uid), { name: cleanTeacherName }, { merge: true });
        }
      } catch (e) {
        console.error("Metadata sync error:", e);
      }
    }
  };

  const handleSaveRoster = async (newRoster, snMap = null) => {
    if (isSubjectTeacherMode) {
      throw new Error("Subject teachers cannot modify the class student roster.");
    }
    if (isTermLocked(institutionRef.current, activeTermRef.current)) {
      toast.error(`${activeTermRef.current} is locked by the Headteacher. Unlock the term to edit the roster.`);
      throw new Error("TERM_LOCKED");
    }
    const targetDocId = activeSchoolDocId || currentUser?.uid;
    if (!currentUser || !targetDocId) return;

    const schoolRef = doc(db, "schools", targetDocId);
    let finalGrades = { ...grades };
    let nextVer = (rosterVersionRef.current || 0) + 1;

    try {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(schoolRef);
        const sData = snap.exists() ? snap.data() : {};
        const serverTermData = sData.terms?.[activeTerm] || {};
        const serverGrades = serverTermData.grades || grades || {};
        nextVer = (serverTermData.rosterVersion || 0) + 1;

        if (snMap) {
          const remapped = {};
          Object.keys(serverGrades).forEach(subject => {
            remapped[subject] = {};
            Object.keys(serverGrades[subject] || {}).forEach(oldSn => {
              const newSn = snMap[oldSn];
              if (newSn) {
                remapped[subject][newSn] = serverGrades[subject][oldSn];
              }
            });
          });
          finalGrades = remapped;
          tx.update(
            schoolRef,
            new FieldPath('terms', activeTerm, 'students'),
            newRoster,
            new FieldPath('terms', activeTerm, 'grades'),
            finalGrades,
            new FieldPath('terms', activeTerm, 'rosterVersion'),
            nextVer
          );
        } else {
          finalGrades = serverGrades;
          tx.update(
            schoolRef,
            new FieldPath('terms', activeTerm, 'students'),
            newRoster,
            new FieldPath('terms', activeTerm, 'rosterVersion'),
            nextVer
          );
        }
      });

      setStudents(newRoster);
      studentsRef.current = newRoster;
      setGrades(finalGrades);
      setRosterVersion(nextVer);
      rosterVersionRef.current = nextVer;

      setTermData(prev => ({
        ...prev,
        [activeTerm]: {
          ...(prev[activeTerm] || {}),
          students: newRoster,
          grades: finalGrades,
          rosterVersion: nextVer
        }
      }));
    } catch (e) {
      console.error("Roster sync error:", e);
      throw e;
    }
  };

  const handleSaveParentContacts = async (contactUpdatesBySn) => {
    if (isSubjectTeacherMode) {
      throw new Error("Subject teachers cannot modify parent contacts.");
    }
    const targetDocId = activeSchoolDocId || currentUser?.uid;
    if (!currentUser || !targetDocId) return;
    if (!contactUpdatesBySn || Object.keys(contactUpdatesBySn).length === 0) return;

    try {
      const updatedTermStudentsMap = await saveParentContactsTransaction({
        db,
        targetDocId,
        activeTerm,
        contactUpdatesBySn,
        fallbackStudents: studentsRef.current || [],
      });
      if (!updatedTermStudentsMap) return;

      const activeUpdated = updatedTermStudentsMap[activeTerm];
      if (activeUpdated) {
        setStudents(activeUpdated);
        studentsRef.current = activeUpdated;
      }
      setTermData((prev) => {
        const next = { ...prev };
        Object.entries(updatedTermStudentsMap).forEach(([tKey, tStudents]) => {
          next[tKey] = {
            ...(next[tKey] || {}),
            students: tStudents
          };
        });
        return next;
      });
    } catch (e) {
      console.error("Parent contacts sync error:", e);
      throw e;
    }
  };

  const handleSaveSmsGatewayConfig = async (nextConfig) => {
    setSmsGatewayConfig(nextConfig);
    const targetDocId = activeSchoolDocId || currentUser?.uid;
    if (currentUser && targetDocId) {
      try {
        await setDoc(doc(db, "schools", targetDocId), { smsGatewayConfig: nextConfig }, { merge: true });
      } catch (e) {
        console.error("SMS gateway sync error:", e);
      }
    }
  };

  const handleAddSmsLog = async (newLog) => {
    const prevLogs = smsLogsRef.current || [];
    const updatedLogs = [newLog, ...prevLogs].slice(0, 50);
    smsLogsRef.current = updatedLogs;
    setSmsLogs(updatedLogs);
    const targetDocId = activeSchoolDocId || currentUser?.uid;
    if (currentUser && targetDocId) {
      await appendSmsLogInDoc({ db, targetDocId, prevLogs, newLog });
    }
  };

  const handlePublishParentReports = async (targetLearners = []) => {
    const targetDocId = activeSchoolDocId || currentUser?.uid;
    if (!db || !currentUser || !targetDocId || !Array.isArray(targetLearners) || targetLearners.length === 0) {
      return { linksBySn: {}, createdTokens: [] };
    }

    const result = await publishParentReportsInDoc({
      db,
      targetDocId,
      targetLearners,
      activeLinks: activeParentReportLinksRef.current,
      metadata,
      institution,
      viewingTerm,
      teacherUid: currentUser.uid,
    });
    activeParentReportLinksRef.current = result.activeLinks;
    return { linksBySn: result.linksBySn, createdTokens: result.createdTokens };
  };

  const handleDeleteParentReports = async (tokens = []) => {
    const targetDocId = activeSchoolDocId || currentUser?.uid;
    if (!db || !currentUser || !targetDocId) return;
    const nextTracking = await deleteParentReportsInDoc({
      db,
      targetDocId,
      tokens,
      activeLinks: activeParentReportLinksRef.current,
    });
    activeParentReportLinksRef.current = nextTracking;
  };

  const handleRecordSmsUsage = async (creditsConsumed = 0, extra = {}) => {
    if (!institution?.id) return;
    const updatedPkg = await recordInstitutionSmsUsageTransaction({
      db,
      institutionId: institution.id,
      creditsConsumed,
      extra,
    });
    if (updatedPkg) {
      setInstitution((prev) =>
        prev && prev.id === institution.id ? { ...prev, smsPackage: updatedPkg } : prev
      );
    }
  };

  const flushPendingGradeSaves = async () => {
    if (gradeFlushPromiseRef.current) {
      return gradeFlushPromiseRef.current;
    }
    if (pendingGradeQueueRef.current.size === 0) {
      setPendingSyncCount(0);
      setSyncStatus('idle');
      return { ok: true, flushed: 0 };
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setSyncStatus('offline');
      return { ok: false, offline: true };
    }

    const runFlush = async () => {
      setSyncStatus('saving');
      // Group queued subjects by (targetDocId, termKey) so each group commits in ONE atomic transaction
      const snapshotEntries = Array.from(pendingGradeQueueRef.current.entries());
      const groups = new Map();
      for (const [queueKey, item] of snapshotEntries) {
        const gKey = `${item.targetDocId}::${item.termKey}`;
        if (!groups.has(gKey)) groups.set(gKey, []);
        groups.get(gKey).push({ queueKey, item });
      }

      let anyFailed = false;
      let anyOffline = false;
      let lastError = null;

      for (const batchItems of groups.values()) {
        const first = batchItems[0].item;
        const { targetDocId, termKey, rosterVerSnapshot, studentsSnapshot } = first;

        if (isTermLocked(institutionRef.current, termKey)) {
          // Drop queued items for a locked term so they do not keep retrying
          batchItems.forEach(({ queueKey }) => pendingGradeQueueRef.current.delete(queueKey));
          toast.error(`${termKey} is locked by the Headteacher. Marks were not saved.`);
          anyFailed = true;
          lastError = new Error('TERM_LOCKED');
          continue;
        }

        try {
          const schoolRef = doc(db, "schools", targetDocId);
          await runTransaction(db, async (tx) => {
            const snap = await tx.get(schoolRef);
            if (!snap.exists()) {
              throw new Error("Class record does not exist.");
            }
            const sData = snap.data();
            const serverTermData = sData.terms?.[termKey] || {};
            const serverVer = serverTermData.rosterVersion || 0;
            const serverStudents = serverTermData.students || [];

            // Protect against S/N reshuffling if Form Master edited the roster while Gradebook was open
            const snChanged = serverStudents.length !== studentsSnapshot.length ||
              serverStudents.some((st, idx) => st.sn !== studentsSnapshot[idx]?.sn || st.name !== studentsSnapshot[idx]?.name);

            if ((serverVer !== rosterVerSnapshot && serverVer > 0) || snChanged) {
              const err = new Error("ROSTER_VERSION_MISMATCH");
              err.code = "ROSTER_VERSION_MISMATCH";
              throw err;
            }

            const auditMeta = {
              updatedBy: currentUser?.uid || '',
              updatedByName: userProfileRef.current?.name || currentUser?.email || "Teacher",
              updatedAt: new Date().toISOString()
            };

            const fieldArgs = [];
            batchItems.forEach(({ item }) => {
              fieldArgs.push(
                new FieldPath('terms', termKey, 'grades', item.subjectKey),
                item.subjectGrades,
                new FieldPath('terms', termKey, 'gradeMeta', item.subjectKey),
                auditMeta
              );
            });

            tx.update(schoolRef, ...fieldArgs);
          });

          // Remove only entries whose queued timestamp wasn't superseded while transaction was in flight
          batchItems.forEach(({ queueKey, item }) => {
            const live = pendingGradeQueueRef.current.get(queueKey);
            if (live && live.queuedAt === item.queuedAt) {
              pendingGradeQueueRef.current.delete(queueKey);
            }
          });
        } catch (e) {
          if (e?.code === "ROSTER_VERSION_MISMATCH" || e?.message === "ROSTER_VERSION_MISMATCH") {
            batchItems.forEach(({ queueKey }) => pendingGradeQueueRef.current.delete(queueKey));
            persistPendingQueueToStorage();
            setPendingSyncCount(pendingGradeQueueRef.current.size);
            toast.error("The Form Master just updated the class student list! Reloading fresh student list to protect grade accuracy...", { duration: 4000 });
            sessionStorage.setItem('targetViewingClassUid', targetDocId);
            setTimeout(() => window.location.reload(), 1500);
            return { ok: false, code: 'ROSTER_VERSION_MISMATCH' };
          }
          const msg = String(e?.message || '').toLowerCase();
          const isOfflineErr =
            (typeof navigator !== 'undefined' && navigator.onLine === false) ||
            e?.code === 'unavailable' ||
            e?.code === 'failed-precondition' ||
            msg.includes('offline') ||
            msg.includes('network');
          if (isOfflineErr) {
            anyOffline = true;
          } else {
            console.error("Grades sync error:", e);
            toast.error("Failed to save marks to the server. Changes remain queued locally.");
          }
          anyFailed = true;
          lastError = e;
        }
      }

      persistPendingQueueToStorage();
      const remaining = pendingGradeQueueRef.current.size;
      setPendingSyncCount(remaining);

      if (anyOffline) {
        setSyncStatus('offline');
        return { ok: false, offline: true, remaining };
      }
      if (anyFailed) {
        setSyncStatus('error');
        return { ok: false, error: lastError, remaining };
      }
      if (remaining > 0) {
        // More edits arrived while flushing — flush them next
        setSyncStatus('pending');
        return { ok: true, remaining };
      }
      setSyncStatus('saved');
      return { ok: true, remaining: 0 };
    };

    gradeFlushPromiseRef.current = runFlush().finally(() => {
      gradeFlushPromiseRef.current = null;
    });
    return gradeFlushPromiseRef.current;
  };

  // Auto-flush queued offline gradebook edits when internet returns + warn before closing with pending writes
  useEffect(() => {
    const handleOnline = () => {
      if (pendingGradeQueueRef.current.size > 0) {
        flushPendingGradeSaves().then((res) => {
          if (res?.ok) {
            toast.success('Connection restored — queued gradebook changes synced!', { id: 'offline-resync' });
          }
        });
      } else {
        setSyncStatus((prev) => (prev === 'offline' ? 'idle' : prev));
      }
    };
    const handleOffline = () => {
      setSyncStatus('offline');
    };
    const handleBeforeUnload = (e) => {
      if (pendingGradeQueueRef.current.size > 0) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [currentUser]);

  const handleSaveMultipleSubjects = async (subjectGradesMap = {}) => {
    const entries = Object.entries(subjectGradesMap || {});
    if (entries.length === 0) return { ok: true };
    const targetDocId = activeSchoolDocId || currentUser?.uid;
    const termKey = activeTermRef.current;
    if (!currentUser || !targetDocId) return { ok: false, code: 'NO_USER' };

    if (isTermLocked(institutionRef.current, termKey)) {
      toast.error(`${termKey} is locked by the Headteacher and cannot be edited.`);
      return { ok: false, code: 'TERM_LOCKED' };
    }

    setGrades((prev) => ({ ...(prev || {}), ...subjectGradesMap }));
    setTermData((prev) => ({
      ...prev,
      [termKey]: {
        ...(prev?.[termKey] || {}),
        grades: {
          ...(prev?.[termKey]?.grades || {}),
          ...subjectGradesMap,
        },
      },
    }));

    const nowMs = Date.now();
    const rosterVerSnapshot = rosterVersionRef.current || 0;
    const studentsSnapshot = Array.isArray(studentsRef.current) ? studentsRef.current : [];

    entries.forEach(([subjectKey, subjectGrades]) => {
      const queueKey = `${targetDocId}::${termKey}::${subjectKey}`;
      pendingGradeQueueRef.current.set(queueKey, {
        targetDocId,
        termKey,
        subjectKey,
        subjectGrades,
        rosterVerSnapshot,
        studentsSnapshot,
        queuedAt: nowMs,
      });
    });

    persistPendingQueueToStorage();
    setPendingSyncCount(pendingGradeQueueRef.current.size);
    return flushPendingGradeSaves();
  };

  const handleSaveGrades = async (subjectKey, subjectGrades) => {
    const targetDocId = activeSchoolDocId || currentUser?.uid;
    const termKey = activeTermRef.current;
    if (!currentUser || !targetDocId) return { ok: false, code: 'NO_USER' };

    if (isTermLocked(institutionRef.current, termKey)) {
      toast.error(`${termKey} is locked by the Headteacher and cannot be edited.`);
      return { ok: false, code: 'TERM_LOCKED' };
    }

    // Functional optimistic state updates so rapid multi-subject flushes never overwrite each other
    setGrades((prev) => ({ ...(prev || {}), [subjectKey]: subjectGrades }));
    setTermData((prev) => ({
      ...prev,
      [termKey]: {
        ...(prev?.[termKey] || {}),
        grades: {
          ...(prev?.[termKey]?.grades || {}),
          [subjectKey]: subjectGrades,
        },
      },
    }));

    const queueKey = `${targetDocId}::${termKey}::${subjectKey}`;
    pendingGradeQueueRef.current.set(queueKey, {
      targetDocId,
      termKey,
      subjectKey,
      subjectGrades,
      rosterVerSnapshot: rosterVersionRef.current || 0,
      studentsSnapshot: Array.isArray(studentsRef.current) ? studentsRef.current : [],
      queuedAt: Date.now(),
    });
    persistPendingQueueToStorage();
    setPendingSyncCount(pendingGradeQueueRef.current.size);

    return flushPendingGradeSaves();
  };

  const handleSaveStudentReport = async (updatedStudent) => {
    if (isSubjectTeacherMode) return;
    if (isTermLocked(institutionRef.current, activeTermRef.current)) {
      toast.error(`${activeTermRef.current} is locked by the Headteacher. Unlock the term to edit report details.`);
      return;
    }
    // 1. Update the authoritative ref synchronously so concurrent calls see this change instantly
    const latestRoster = studentsRef.current.map(s => s.sn === updatedStudent.sn ? updatedStudent : s);
    studentsRef.current = latestRoster;
    
    // 2. Update React UI state
    setStudents(latestRoster);
    
    setTermData(prev => ({
      ...prev,
      [activeTerm]: {
        ...(prev[activeTerm] || {}),
        students: latestRoster
      }
    }));

    // 3. Send the authoritative update transactionally to Firebase
    const targetDocId = activeSchoolDocId || currentUser?.uid;
    if (currentUser && targetDocId) {
      try {
        await saveStudentReportTransaction({
          db,
          targetDocId,
          termKey: activeTerm,
          updatedStudent,
          fallbackStudents: latestRoster,
        });
      } catch (e) {
        console.error("Report comments sync error:", e);
      }
    }
  };

  const handleBatchSavePromotions = async (promotedToBySn) => {
    if (isSubjectTeacherMode) return false;
    if (isTermLocked(institutionRef.current, activeTermRef.current)) {
      toast.error(`${activeTermRef.current} is locked by the Headteacher. Unlock the term to edit promotion decisions.`);
      return false;
    }
    const targetDocId = activeSchoolDocId || currentUser?.uid;
    if (!currentUser || !targetDocId || !promotedToBySn) return false;

    try {
      const nextStudents = await saveBatchStudentPromotionsTransaction({
        db,
        targetDocId,
        termKey: activeTerm,
        promotedToBySn,
        fallbackStudents: studentsRef.current || [],
      });
      if (nextStudents) {
        studentsRef.current = nextStudents;
        setStudents(nextStudents);
        setTermData((prev) => ({
          ...prev,
          [activeTerm]: {
            ...(prev[activeTerm] || {}),
            students: nextStudents,
          },
        }));
      }
      toast.success('Promotion decisions saved for all learners');
      return true;
    } catch (e) {
      console.error('Batch promotion save error:', e);
      toast.error('Failed to save promotion decisions.');
      return false;
    }
  };

  const handleSaveDropLists = async (newDropLists) => {
    if (isSubjectTeacherMode) return;
    setDropLists(newDropLists);
    const targetDocId = activeSchoolDocId || currentUser?.uid;
    if (currentUser && targetDocId) {
      try {
        await setDoc(doc(db, "schools", targetDocId), { dropLists: newDropLists }, { merge: true });
      } catch (e) {
        console.error("Droplists sync error:", e);
      }
    }
  };

  // Theme Toggler
  const toggleTheme = () => {
    const nextTheme = theme === 'light' ? 'dark' : 'light';
    setTheme(nextTheme);
    if (nextTheme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  };

  const handleExportYearlyData = async () => {
    const { exportYearlyData } = await import('./utils/excelExport');
    exportYearlyData(termData, metadata, teacherSubjects);
  };

  const handleStartNewYear = async (newAcademicYear) => {
    if (!currentUser) return;
    
    // 1. Take a snapshot of everything (including institutionId for tenant-scoped archives)
    const snapshot = {
      institutionId: institution?.id || userProfile?.institutionId || '',
      metadata: metadata,
      termData: termData,
      timestamp: new Date().toISOString(),
      teacherId: currentUser.uid
    };

    try {
      // 2. Save to archives collection
      const archiveId = `${currentUser.uid}_${metadata.academicYear.replace(/[^a-z0-9]/gi, '_')}`;
      await setDoc(doc(db, "archives", archiveId), snapshot);

      // 3. Wipe current state (use updateDoc so top-level `terms` is replaced rather than deep-merged)
      const emptyTerms = {
        "Term 1": { grades: {}, students: [], rosterVersion: 0 },
        "Term 2": { grades: {}, students: [], rosterVersion: 0 },
        "Term 3": { grades: {}, students: [], rosterVersion: 0 }
      };

      const newMeta = { ...metadata, academicYear: newAcademicYear };
      const targetDocId = activeSchoolDocId || currentUser.uid;

      await updateDoc(doc(db, "schools", targetDocId), {
        terms: emptyTerms,
        metadata: newMeta,
        activeTerm: "Term 1"
      });

      // Update React State
      setTermData(emptyTerms);
      setMetadata(newMeta);
      setActiveTerm("Term 1");
      setViewingTerm("Term 1");
      setGrades({});
      setStudents([]);
      studentsRef.current = [];
      setRosterVersion(0);
      rosterVersionRef.current = 0;

      toast.success("Gradebook reset successfully. Previous year archived.");
    } catch (e) {
      console.error("Archive error:", e);
      toast.error("Failed to archive and reset.");
    }
  };



  // Persist Teacher / Subject Teacher working location in sessionStorage so refreshes return right where they were
  useEffect(() => {
    const uid = currentUser?.uid;
    if (!uid || navHydratedUidRef.current !== uid) return;
    if (userProfile?.isAdmin || userProfile?.isSeniorSuperUser || isBeceMockProfile(userProfile)) return;

    patchNavState(uid, {
      teacherTab: activeTab,
      teacherViewingTerm: viewingTerm,
      teacherClassUid: activeClassEntry?.classUid || '',
      teacherViewingMockPortal: Boolean(viewingMockPortal),
    });
  }, [currentUser?.uid, userProfile, activeTab, viewingTerm, activeClassEntry?.classUid, viewingMockPortal]);

  // Seed initial Teacher portal history entry & listen for Android/Samsung Back-Forward steps
  useEffect(() => {
    if (publicReportToken || !currentUser?.uid || !userProfile) return undefined;
    if (userProfile.isAdmin || userProfile.isSeniorSuperUser || isBeceMockProfile(userProfile)) return undefined;

    if (!window.history.state?.__websba) {
      if (viewingMockPortal) {
        const savedMockTab = readNavState(currentUser.uid)?.mockNavByDoc?.[schoolMockDocUid]?.tab || 'home';
        appHistory.replaceRoute(
          { scope: 'teacher', tab: activeTab, mock: true, mockTab: savedMockTab },
          `#/mock/${savedMockTab}`
        );
      } else {
        appHistory.replaceRoute(
          { scope: 'teacher', tab: activeTab, mock: false },
          `#/sba/${activeTab}`
        );
      }
    }

    return appHistory.subscribeRoute((route) => {
      if (route?.scope !== 'teacher') return;
      setViewingMockPortal(Boolean(route.mock));
      if (route.tab) {
        setActiveTab(route.tab);
      }
    });
  }, [publicReportToken, currentUser?.uid, userProfile]);

  // Role-based inactivity auto-logout watcher:
  // - Senior Super Admin & Headteachers: 6 hours of inactivity
  // - Class, Subject & Basic 9 Mock Teachers: 72 hours (3 days) of inactivity
  // Cross-tab activity syncs via localStorage; pauses automatically if offline marks are waiting to sync.
  useEffect(() => {
    if (publicReportToken || !currentUser?.uid || !userProfile || !auth) return undefined;

    const uid = currentUser.uid;
    const timeoutMs = getInactivityTimeoutMs({
      userProfile,
      userEmail: currentUser.email,
    });
    inactivitySigningOutRef.current = false;

    let lastLocalTouchMs = Date.now();
    if (!readLastActivity(uid)) {
      touchLastActivity(uid, lastLocalTouchMs);
    }

    const checkInactivityAndSignOutIfExpired = async () => {
      if (inactivitySigningOutRef.current) return false;
      const lastAct = readLastActivity(uid);
      if (!isSessionInactiveExpired({ lastActivityMs: lastAct, timeoutMs })) {
        return false;
      }

      // Protect unsynced offline marks: try to flush first if online; if still queued, defer sign-out
      if (pendingGradeQueueRef.current.size > 0 || hasPendingOfflineGradeSaves()) {
        if (typeof navigator !== 'undefined' && navigator.onLine) {
          await flushPendingGradeSaves().catch(() => {});
        }
        if (pendingGradeQueueRef.current.size > 0 || hasPendingOfflineGradeSaves()) {
          return false;
        }
      }

      inactivitySigningOutRef.current = true;
      const noticeMsg = buildInactivityLogoutMessage(timeoutMs);
      clearLastActivity(uid);
      clearNavState(uid);
      navHydratedUidRef.current = '';
      setInactivityNotice(noticeMsg);
      setViewingMockPortal(false);
      setActiveTab('dashboard');

      try {
        await signOut(auth);
      } catch (e) {
        console.error('Inactivity sign-out error:', e);
      }
      return true;
    };

    const recordUserActivity = () => {
      const now = Date.now();
      // If returning after an idle period that already exceeded the limit, enforce logout instead of resetting the clock
      const storedLast = readLastActivity(uid);
      if (storedLast && isSessionInactiveExpired({ lastActivityMs: storedLast, nowMs: now, timeoutMs })) {
        checkInactivityAndSignOutIfExpired();
        return;
      }
      if (now - lastLocalTouchMs >= ACTIVITY_THROTTLE_MS) {
        lastLocalTouchMs = now;
        touchLastActivity(uid, now);
      }
    };

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'hidden') return;
      checkInactivityAndSignOutIfExpired().then((signedOut) => {
        if (!signedOut) {
          const now = Date.now();
          lastLocalTouchMs = now;
          touchLastActivity(uid, now);
        }
      });
    };

    const activityEvents = ['pointerdown', 'keydown', 'touchstart', 'scroll', 'mousemove'];
    activityEvents.forEach((evt) => {
      window.addEventListener(evt, recordUserActivity, { passive: true });
    });
    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    const intervalId = window.setInterval(() => {
      checkInactivityAndSignOutIfExpired();
    }, INACTIVITY_CHECK_INTERVAL_MS);

    return () => {
      activityEvents.forEach((evt) => {
        window.removeEventListener(evt, recordUserActivity);
      });
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.clearInterval(intervalId);
    };
  }, [publicReportToken, currentUser?.uid, currentUser?.email, userProfile]);

  const handleLogout = async () => {
    if (pendingGradeQueueRef.current.size > 0) {
      await flushPendingGradeSaves().catch(() => {});
    }
    const uid = currentUser?.uid || auth?.currentUser?.uid || '';
    if (uid) {
      clearNavState(uid);
      clearLastActivity(uid);
    }
    navHydratedUidRef.current = '';
    try {
      localStorage.removeItem('school_active_tab');
    } catch {}
    setViewingMockPortal(false);
    setActiveTab('dashboard');
    if (auth) {
      try {
        await signOut(auth);
      } catch (e) {
        console.error("Logout error:", e);
      }
    }
  };

  // 0. Public mobile Parent Report route (/r/<token>) — bypasses teacher login
  if (publicReportToken) {
    return (
      <Suspense fallback={<PortalLoadingFallback label="Opening Official Report Card..." />}>
        <PublicParentReportView token={publicReportToken} />
      </Suspense>
    );
  }

  // 1. Loading screen
  if (isLoading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen gap-3 bg-zinc-50 dark:bg-[#09090b]">
        <div className="w-8 h-8 rounded-full border-4 border-zinc-200 border-t-emerald-ink animate-spin" />
        <span className="text-sm text-zinc-500 font-semibold uppercase tracking-widest animate-pulse">
          Loading Madifor Technologies SBA Portal...
        </span>
      </div>
    );
  }

  // 2. Authentication Gate: If no user is logged in, show Login Screen
  if (!currentUser) {
    return (
      <>
        <Suspense fallback={<PortalLoadingFallback label="Loading Sign In..." />}>
          <Login
            onLoginSuccess={(user) => {
              if (user?.uid) {
                clearNavState(user.uid);
                touchLastActivity(user.uid);
              }
              setViewingMockPortal(false);
              setActiveTab('dashboard');
              setCurrentUser(user);
            }}
          />
        </Suspense>
        <Toaster
          position="top-center"
          toastOptions={{
            style: {
              background: '#18181b',
              color: '#fff',
              fontSize: '14px',
              borderRadius: '12px',
              border: '1px solid #27272a'
            }
          }}
        />
      </>
    );
  }

  // 3. System Routing: If user is Senior Super User, show the System Dashboard
if (userProfile?.isSeniorSuperUser) {
  return (
    <>
      <Suspense fallback={<PortalLoadingFallback label="Loading System Dashboard..." />}>
        <SeniorSuperUserPanel currentUser={currentUser} onLogout={handleLogout} theme={theme} toggleTheme={toggleTheme} />
      </Suspense>
      <Toaster
        position="top-center"
        toastOptions={{
          style: {
            background: '#18181b',
            color: '#fff',
            fontSize: '14px',
            borderRadius: '12px',
            border: '1px solid #27272a'
          }
        }}
      />
    </>
  );
}

// 3. Admin Routing: If user is Admin, show the Admin Dashboard
  if (userProfile?.isAdmin) {
    return (
      <>
        <Suspense fallback={<PortalLoadingFallback label="Loading Administrator Panel..." />}>
          <AdminPanel adminUser={currentUser} institution={institution} onInstitutionUpdate={setInstitution} onLogout={handleLogout} theme={theme} toggleTheme={toggleTheme} />
        </Suspense>
        <Toaster 
          position="top-center" 
          toastOptions={{
            style: {
              background: '#18181b',
              color: '#fff',
              fontSize: '14px',
              borderRadius: '12px',
              border: '1px solid #27272a'
            }
          }} 
        />
      </>
    );
  }

  // 3a. Basic 9 BECE Mock Coordinator Routing (Gated by Senior Super Admin school grant)
  const isMockFeatureEnabled = isBeceMockEnabledForInstitution(institution);
  if (isBeceMockProfile(userProfile) && !isMockFeatureEnabled) {
    return (
      <div className="min-h-screen bg-zinc-50 dark:bg-[#09090b] flex flex-col items-center justify-center p-6 text-center">
        <div className="glass-card max-w-md w-full p-8 border border-zinc-200 dark:border-zinc-800 space-y-4">
          {institution?.schoolCrestUrl && (
            <SchoolCrestImage src={institution.schoolCrestUrl} className="w-16 h-16 object-contain mx-auto bg-white rounded p-1" alt="School Crest" />
          )}
          <h2 className="text-base font-black text-zinc-900 dark:text-white uppercase tracking-wide">
            Basic 9 Mock Portal Restricted
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
            The Basic 9 BECE Mock Analysis Portal is not currently enabled for{' '}
            <strong>{institution?.schoolName || 'this school'}</strong>.
          </p>
          <p className="text-[11px] text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 rounded-lg p-3 font-semibold">
            Please contact the Senior Super Admin to grant Basic 9 Mock Portal access to your school.
          </p>
          <button
            onClick={handleLogout}
            className="w-full bg-zinc-900 dark:bg-zinc-800 hover:bg-zinc-800 dark:hover:bg-zinc-700 text-white rounded-lg py-2.5 text-xs font-bold flex items-center justify-center gap-2 transition-colors"
          >
            <LogOut className="w-4 h-4" />
            Log Out
          </button>
        </div>
      </div>
    );
  }

  if (isMockFeatureEnabled && (isBeceMockProfile(userProfile) || (viewingMockPortal && schoolMockDocUid))) {
    const targetMockUid = isBeceMockProfile(userProfile) ? currentUser.uid : schoolMockDocUid;
    return (
      <>
        <Suspense fallback={<PortalLoadingFallback label="Loading Basic 9 Mock Portal..." />}>
          <Basic9MockPortal
            mockDocUid={targetMockUid}
            institution={institution}
            currentUser={currentUser}
            embedded={false}
            theme={theme}
            onToggleTheme={toggleTheme}
            onLogout={handleLogout}
            onBackToSba={!isBeceMockProfile(userProfile) ? closeTeacherMockPortal : undefined}
            onInstitutionUpdate={setInstitution}
          />
        </Suspense>
        <Toaster
          position="top-center"
          toastOptions={{
            style: {
              background: '#18181b',
              color: '#fff',
              fontSize: '14px',
              borderRadius: '12px',
              border: '1px solid #27272a'
            }
          }}
        />
      </>
    );
  }

  // 3b. Dedicated Subject Teacher with no classes allocated yet
  if (userProfile?.role === 'subject_teacher' && accessibleClasses.length === 0) {
    return (
      <div className="min-h-screen bg-zinc-50 dark:bg-[#09090b] flex flex-col items-center justify-center p-6 text-center">
        <div className="glass-card max-w-md w-full p-8 border border-zinc-200 dark:border-zinc-800 space-y-4">
          {institution?.schoolCrestUrl && (
            <SchoolCrestImage src={institution.schoolCrestUrl} className="w-16 h-16 object-contain mx-auto bg-white rounded p-1" alt="School Crest" />
          )}
          <h2 className="text-base font-black text-zinc-900 dark:text-white uppercase tracking-wide">
            Subject Teacher Account Active
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
            Welcome, <strong>{userProfile?.name || currentUser?.email}</strong>. Your JHS Subject Teacher login is active, but no classes or subjects have been assigned to your account yet.
          </p>
          <p className="text-[11px] text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 rounded-lg p-3 font-semibold">
            Please ask your School Administrator to assign your JHS classes and subjects under the &ldquo;Subject Management&rdquo; tab.
          </p>
          <button
            onClick={handleLogout}
            className="w-full bg-zinc-900 dark:bg-zinc-800 hover:bg-zinc-800 dark:hover:bg-zinc-700 text-white rounded-lg py-2.5 text-xs font-bold flex items-center justify-center gap-2 transition-colors"
          >
            <LogOut className="w-4 h-4" />
            Log Out
          </button>
        </div>
      </div>
    );
  }

  // 4. Default Database Guard for Teachers (prevents crashes before metadata loads)
  if (!metadata || !dropLists) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen gap-3 bg-zinc-50 dark:bg-[#09090b]">
        <div className="w-8 h-8 rounded-full border-4 border-zinc-200 border-t-emerald-ink animate-spin" />
        <span className="text-xs text-zinc-400 font-bold uppercase tracking-wider">
          Initializing Class Project...
        </span>
      </div>
    );
  }

  // Calculate ranks and totals class-wide in real-time
  const computedResults = computeClassResults(students, grades, subjectsList, subjectMap, {
    formula: institution?.gradingFormula || 'default',
    level: currentSchoolLevel,
    classLevel: activeClassEntry?.className || metadata?.classLevel || userProfile?.assignedClass || '',
  });

  const isPrinting = printAll || !!printSingleStudent;
  const isHistoricalTerm = viewingTerm !== activeTerm;
  const isTermLockedNow = isTermLocked(institution, viewingTerm);
  const isReadOnly = isHistoricalTerm || isTermLockedNow;
  const readOnlyReason = isHistoricalTerm ? 'archived' : isTermLockedNow ? 'locked' : null;
  const historicalTermMeta =
    isHistoricalTerm && termData?.[viewingTerm]?.meta && typeof termData[viewingTerm].meta === 'object'
      ? termData[viewingTerm].meta
      : null;
  const effectiveMetadata = historicalTermMeta
    ? {
        ...metadata,
        date: historicalTermMeta.date || metadata?.date,
        nextTermBegins: historicalTermMeta.nextTermBegins || metadata?.nextTermBegins,
        timesOpen: Number(historicalTermMeta.timesOpen) > 0 ? Number(historicalTermMeta.timesOpen) : metadata?.timesOpen,
        headTeacherName: historicalTermMeta.headTeacherName || metadata?.headTeacherName,
        academicYear: historicalTermMeta.academicYear || metadata?.academicYear,
      }
    : metadata;
  const resolvedTabs = isKgMode
    ? MAIN_TABS.map(t => (t.id === 'gradebook' ? { ...t, name: 'Progress Book', shortLabel: 'Progress' } : t))
    : MAIN_TABS;
  const visibleTabs = isSubjectTeacherMode
    ? resolvedTabs.filter(t => t.id === 'gradebook' || t.id === 'reports' || t.id === 'trends')
    : resolvedTabs;

  const showBeceMocksShortcut =
    !isSubjectTeacherMode &&
    isMockFeatureEnabled &&
    Boolean(schoolMockDocUid) &&
    isBasic9ClassName(activeClassEntry?.className || metadata?.classLevel || userProfile?.assignedClass);

  const teacherMobilePrimaryIds = isSubjectTeacherMode
    ? ['gradebook', 'reports', 'trends']
    : ['dashboard', 'roster', 'gradebook', 'reports'];
  const teacherShortLabels = {
    dashboard: 'Home',
    roster: 'Roster',
    gradebook: isKgMode ? 'Progress' : 'Gradebook',
    reports: 'Reports',
    trends: 'Trends',
  };
  const teacherMobilePrimaryTabs = teacherMobilePrimaryIds
    .map((id) => visibleTabs.find((t) => t.id === id))
    .filter(Boolean)
    .map((t) => ({ ...t, shortLabel: teacherShortLabels[t.id] || t.name }));
  const teacherMobileMoreTabs = isSubjectTeacherMode
    ? []
    : visibleTabs.filter((t) => !teacherMobilePrimaryIds.includes(t.id));

  return (
    <>
      <div className={`min-h-screen bg-zinc-50 dark:bg-[#09090b] transition-colors duration-300 flex flex-col ${isPrinting ? 'no-print hidden-for-print' : ''}`}>
      
      {/* 1. Header Bar — Desktop unchanged; Mobile stays compact with a ⋮ overflow menu */}
      <header className="glass-panel sticky top-0 z-40 px-3 md:px-6 py-2.5 md:py-4 flex items-center justify-between no-print shadow-sm gap-2">
        <div className="flex items-center gap-2 sm:gap-2.5 min-w-0 flex-1">
          {institution?.schoolCrestUrl && (
            <SchoolCrestImage src={institution.schoolCrestUrl} className="w-7 h-7 sm:w-8 sm:h-8 object-contain select-none bg-white rounded shadow-sm p-0.5 shrink-0" alt="School Crest" />
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 sm:gap-2">
              <h1 className="text-xs sm:text-sm md:text-md font-black tracking-wider text-zinc-900 dark:text-white truncate">
                <span className="md:hidden">{activeClassEntry?.className || metadata.classLevel || 'SBA Portal'}</span>
                <span className="hidden md:inline">SBA Portal</span>
              </h1>
              {isSubjectTeacherMode && (
                <span className="text-[9px] bg-blue-100 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300 border border-blue-300 dark:border-blue-800 px-1.5 sm:px-2 py-0.5 rounded-full font-extrabold uppercase tracking-wider shrink-0">
                  <span className="md:hidden">Subj</span>
                  <span className="hidden md:inline">Subject Teacher</span>
                </span>
              )}
            </div>
            <p className="text-[9px] sm:text-[10px] text-zinc-400 font-bold uppercase leading-tight truncate">
              <span className="md:hidden">{metadata.schoolName}</span>
              <span className="hidden md:inline">{metadata.schoolName} — {activeClassEntry?.className || metadata.classLevel}</span>
            </p>
          </div>
        </div>

        {/* Global Controls */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {/* Desktop-only BECE Mocks button (on mobile this lives inside ⋮ menu) */}
          {showBeceMocksShortcut && (
            <button
              type="button"
              onClick={openTeacherMockPortal}
              className="hidden md:inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-black bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm transition-all shrink-0"
              title="Open Basic 9 BECE Mock Portal"
            >
              <GraduationCap className="w-3.5 h-3.5 shrink-0" />
              <span>BECE Mocks</span>
            </button>
          )}

          {/* Desktop User Profile Info */}
          <div className="hidden md:flex flex-col text-right mr-2">
            <span className="text-xs font-bold text-zinc-750 dark:text-zinc-300">
              {userProfile?.name || "Teacher"}
            </span>
            <span className="text-[9px] text-zinc-400 uppercase font-bold tracking-wider">
              {isSubjectTeacherMode
                ? `${activeClassEntry?.className || metadata.classLevel} (${(activeClassEntry?.allocatedSubjects || []).map(s => s.key).join(', ')})`
                : (userProfile?.assignedClass || metadata.classLevel)}
            </span>
          </div>

          {/* Class Switcher (Shown when teacher has access to multiple classes or is a Subject Teacher) */}
          {(accessibleClasses.length > 1 || userProfile?.role === 'subject_teacher') && (
            <div className="relative group shrink-0 max-w-[116px] sm:max-w-[160px] md:max-w-none">
              <select
                value={activeClassEntry?.classUid || ''}
                onChange={async (e) => {
                  const nextUid = e.target.value;
                  if (pendingGradeQueueRef.current.size > 0) {
                    await flushPendingGradeSaves().catch(() => {});
                  }
                  sessionStorage.setItem('targetViewingClassUid', nextUid);
                  sessionStorage.setItem('targetViewingTerm', viewingTerm);
                  window.location.reload();
                }}
                title="Switch Assigned Class"
                className="w-full truncate appearance-none outline-none text-[10px] sm:text-xs font-black tracking-normal sm:tracking-wider pl-2 pr-5 sm:pl-3.5 sm:pr-8 py-1.5 sm:py-2 rounded-lg sm:rounded-xl transition-all cursor-pointer shadow-sm bg-gradient-to-br from-emerald-50 to-white dark:from-emerald-950/40 dark:to-zinc-900 text-emerald-900 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700/60 hover:shadow-md"
              >
                {accessibleClasses.map(cls => (
                  <option key={cls.classUid} value={cls.classUid} className="font-semibold text-zinc-900 dark:text-zinc-100 bg-white dark:bg-zinc-900">
                    {cls.className} {cls.isFormMaster ? '(Form Master)' : `(${(cls.allocatedSubjects || []).length} Subj)`}
                  </option>
                ))}
              </select>
              <div className="absolute right-1.5 sm:right-2.5 top-1/2 -translate-y-1/2 pointer-events-none text-emerald-700 dark:text-emerald-400">
                <ChevronDown className="w-3 h-3 sm:w-4 sm:h-4" />
              </div>
            </div>
          )}

          {/* Term Display (Subject Teachers locked to current term; Class Teachers can switch terms) */}
          {isSubjectTeacherMode ? (
            <div
              className="shrink-0 text-[10px] sm:text-xs font-black tracking-normal sm:tracking-wider px-2 sm:px-4 py-1.5 sm:py-2 rounded-lg sm:rounded-xl shadow-sm bg-gradient-to-br from-white to-zinc-50 dark:from-zinc-900 dark:to-zinc-950 text-zinc-700 dark:text-zinc-300 border border-zinc-200 dark:border-zinc-800 select-none"
              title="Current Active Term"
            >
              {activeTerm}
            </div>
          ) : (
            <div className="relative group shrink-0">
              <select 
                value={viewingTerm}
                onChange={async (e) => {
                  const chosenTerm = e.target.value;
                  if (!isTermSelectable(chosenTerm, activeTerm)) {
                    toast.error(`${chosenTerm} is not active yet.`);
                    return;
                  }
                  if (pendingGradeQueueRef.current.size > 0) {
                    await flushPendingGradeSaves().catch(() => {});
                  }
                  if (activeClassEntry?.classUid) {
                    sessionStorage.setItem('targetViewingClassUid', activeClassEntry.classUid);
                  }
                  sessionStorage.setItem('targetViewingTerm', chosenTerm);
                  window.location.reload();
                }}
                className={`appearance-none outline-none text-[10px] sm:text-xs font-black tracking-normal sm:tracking-wider pl-2 pr-5 sm:pl-4 sm:pr-10 py-1.5 sm:py-2 rounded-lg sm:rounded-xl transition-all cursor-pointer shadow-sm ${
                  isHistoricalTerm
                    ? 'bg-gradient-to-br from-amber-100 to-amber-50 dark:from-amber-900/40 dark:to-amber-950/40 text-amber-900 dark:text-amber-300 border border-amber-300 dark:border-amber-700/50 hover:shadow-amber-500/10'
                    : isTermLockedNow
                      ? 'bg-gradient-to-br from-rose-100 to-rose-50 dark:from-rose-900/40 dark:to-rose-950/40 text-rose-900 dark:text-rose-200 border border-rose-300 dark:border-rose-700/50'
                      : 'bg-gradient-to-br from-white to-zinc-50 dark:from-zinc-900 dark:to-zinc-950 text-zinc-700 dark:text-zinc-300 border border-zinc-200 dark:border-zinc-800 hover:shadow-lg focus:ring-2 focus:ring-emerald-500/20'
                }`}
                title="Switch between completed terms and the active term"
              >
                {getOrderedTermOptions(termData, activeTerm).map((opt) => (
                  <option
                    key={opt.key}
                    value={opt.key}
                    disabled={opt.disabled}
                    className={opt.disabled ? 'text-zinc-400 font-normal' : 'font-semibold'}
                  >
                    {opt.label}
                  </option>
                ))}
              </select>
              <div className={`absolute right-1.5 sm:right-3 top-1/2 -translate-y-1/2 pointer-events-none transition-transform duration-300 group-hover:translate-y-[-40%] ${
                isReadOnly ? 'text-amber-600 dark:text-amber-500' : 'text-zinc-400 dark:text-zinc-500'
              }`}>
                <ChevronDown className="w-3 h-3 sm:w-4 sm:h-4" />
              </div>
              {isReadOnly && (
                <span className="absolute -top-1 -right-1 flex h-2.5 w-2.5">
                  <span className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${isTermLockedNow && !isHistoricalTerm ? 'bg-rose-400' : 'bg-amber-400'}`}></span>
                  <span className={`relative inline-flex rounded-full h-2.5 w-2.5 ${isTermLockedNow && !isHistoricalTerm ? 'bg-rose-500' : 'bg-amber-500'}`}></span>
                </span>
              )}
            </div>
          )}

          {/* Desktop-only Secondary Actions (100% unchanged on md+) */}
          <div className="hidden md:flex items-center gap-2 shrink-0">
            <PwaInstallButton compact />

            {/* Theme Switcher */}
            <button
              onClick={toggleTheme}
              className="p-2 shrink-0 rounded-lg border border-zinc-200 dark:border-zinc-800 text-zinc-500 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
            >
              {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
            </button>

            {/* Logout Button */}
            <button
              onClick={handleLogout}
              className="p-2 shrink-0 rounded-lg border border-zinc-200 dark:border-zinc-800 text-zinc-550 hover:text-rose-500 dark:text-zinc-400 dark:hover:text-rose-455 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
              title="Log Out"
            >
              <LogOut className="w-4 h-4" />
            </button>

            {/* Floating Assistant Trigger (Hidden in Subject Teacher mode) */}
            {!isSubjectTeacherMode && (
              <button
                onClick={() => setIsChatOpen(!isChatOpen)}
                className="bg-emerald-ink hover:bg-emerald-900 shrink-0 text-white rounded-lg p-2 flex items-center gap-1.5 text-xs font-semibold shadow-sm transition-colors"
              >
                <Bot className="w-4 h-4" />
                <span>Ask AI</span>
              </button>
            )}
          </div>

          {/* Mobile Compact ⋮ Overflow Menu (hidden on desktop md+) */}
          <MobileHeaderMenu
            title={userProfile?.name || 'Teacher'}
            subtitle={
              isSubjectTeacherMode
                ? `${activeClassEntry?.className || metadata.classLevel} (${(activeClassEntry?.allocatedSubjects || []).map(s => s.key).join(', ')})`
                : `${activeClassEntry?.className || metadata.classLevel} • ${metadata.schoolName || ''}`
            }
            items={[
              {
                id: 'bece_mocks',
                label: 'Open Basic 9 BECE Mocks',
                icon: GraduationCap,
                tone: 'indigo',
                hidden: !showBeceMocksShortcut,
                onClick: openTeacherMockPortal,
              },
              {
                id: 'ask_ai',
                label: 'Ask AI Assistant',
                icon: Bot,
                tone: 'emerald',
                hidden: isSubjectTeacherMode,
                onClick: () => setIsChatOpen((prev) => !prev),
              },
              {
                id: 'theme',
                label: theme === 'light' ? 'Switch to Dark Mode' : 'Switch to Light Mode',
                icon: theme === 'light' ? Moon : Sun,
                onClick: toggleTheme,
              },
              {
                id: 'logout',
                label: 'Log Out',
                icon: LogOut,
                tone: 'danger',
                onClick: handleLogout,
              },
            ]}
            renderFooter={() => <PwaInstallButton compact />}
          />
        </div>
      </header>

      {/* Live Offline / Pending Sync Banner (hidden when online & synced) */}
      <NetworkSyncBanner
        pendingCount={pendingSyncCount}
        syncStatus={syncStatus}
        onRetrySync={() => flushPendingGradeSaves()}
      />

      {/* Headteacher Term Lock Banner */}
      {isTermLockedNow && !isHistoricalTerm && (
        <div className="no-print bg-rose-50 dark:bg-rose-950/50 border-b border-rose-200 dark:border-rose-900 px-3 sm:px-6 py-2 flex items-center gap-2 text-xs text-rose-900 dark:text-rose-200">
          <Lock className="w-3.5 h-3.5 shrink-0 text-rose-600 dark:text-rose-400" />
          <span className="font-semibold">
            {viewingTerm} marks are locked by the Headteacher. Gradebook, roster, and report edits are read-only; printing, PDFs, and parent SMS remain available.
          </span>
        </div>
      )}

      {/* 2. Desktop Top Tab Switcher (100% unchanged on md+; mobile uses MobileBottomNav) */}
      <nav className="hidden md:flex bg-white dark:bg-[#0c0c0f] border-b border-zinc-200 dark:border-zinc-800 px-3 md:px-6 py-2 items-center gap-1.5 overflow-x-auto no-scrollbar select-none no-print">
        {visibleTabs.map(tab => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => navigateTeacherTab(tab.id)}
              className={`flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-lg border transition-all whitespace-nowrap flex-shrink-0 ${
                isActive
                  ? 'border-emerald-500/30 bg-emerald-600 dark:bg-emerald-600 text-white font-bold shadow-sm shadow-emerald-600/20'
                  : 'border-transparent text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-850 hover:text-zinc-900 dark:hover:text-white'
              }`}
            >
              <Icon className="w-4 h-4 flex-shrink-0" />
              <span>{tab.name}</span>
            </button>
          );
        })}
      </nav>

      {/* 3. Main Scrollable Container */}
      <main className="flex-1 max-w-[1600px] w-full mx-auto p-2.5 sm:p-6 pb-24 md:pb-6 transition-all duration-300">
        <Suspense fallback={<PortalLoadingFallback label="Loading view..." />}>
        {!isSubjectTeacherMode && activeTab === 'dashboard' && (
          <Dashboard
            metadata={effectiveMetadata}
            institution={institution}
            students={students}
            computedResults={computedResults}
            onSave={handleSaveMetadata}
            onStartNewYear={handleStartNewYear}
            onExportYearlyData={handleExportYearlyData}
            teacherSubjects={teacherSubjects}
            isReadOnly={isReadOnly}
            readOnlyReason={readOnlyReason}
            viewingTerm={viewingTerm}
          />
        )}
        {!isSubjectTeacherMode && activeTab === 'roster' && (
          <Roster
            students={students}
            metadata={effectiveMetadata}
            onSave={handleSaveRoster}
            isReadOnly={isReadOnly}
            readOnlyReason={readOnlyReason}
          />
        )}
        {!isSubjectTeacherMode && activeTab === 'parents' && (
          <ParentsSmsTab
            students={students}
            computedResults={computedResults}
            teacherSubjects={teacherSubjects}
            metadata={effectiveMetadata}
            viewingTerm={viewingTerm}
            onSaveParentContacts={handleSaveParentContacts}
            gatewayConfig={smsGatewayConfig}
            onSaveGatewayConfig={handleSaveSmsGatewayConfig}
            institution={institution}
            onRecordSmsUsage={handleRecordSmsUsage}
            smsLogs={smsLogs}
            onAddSmsLog={handleAddSmsLog}
            onPublishParentReports={handlePublishParentReports}
            onDeleteParentReports={handleDeleteParentReports}
            onGoToRoster={() => navigateTeacherTab('roster')}
            isReadOnly={isHistoricalTerm}
          />
        )}
        {activeTab === 'gradebook' && (
          isKgMode ? (
            <KgAssessmentBook
              students={students}
              gradesStore={grades}
              onSave={handleSaveGrades}
              onSaveMultipleSubjects={handleSaveMultipleSubjects}
              teacherSubjects={gradebookSubjects}
              initialSubjectKey={teacherSubjectKey}
              onSubjectChange={(subKey) => {
                setTeacherSubjectKey(subKey);
                if (currentUser?.uid && activeSchoolDocId && subKey) {
                  const prevMap = readNavState(currentUser.uid)?.teacherSubjectByClass || {};
                  patchNavState(currentUser.uid, {
                    teacherSubjectByClass: { ...prevMap, [activeSchoolDocId]: subKey },
                  });
                }
              }}
              metadata={effectiveMetadata}
              isReadOnly={isReadOnly}
              readOnlyReason={readOnlyReason}
            />
          ) : (
            <Gradebook
              students={students}
              gradesStore={grades}
              onSave={handleSaveGrades}
              onSaveMultipleSubjects={handleSaveMultipleSubjects}
              isSubjectTeacherMode={isSubjectTeacherMode}
              teacherSubjects={gradebookSubjects}
              initialSubjectKey={teacherSubjectKey}
              onSubjectChange={(subKey) => {
                setTeacherSubjectKey(subKey);
                if (currentUser?.uid && activeSchoolDocId && subKey) {
                  const prevMap = readNavState(currentUser.uid)?.teacherSubjectByClass || {};
                  patchNavState(currentUser.uid, {
                    teacherSubjectByClass: { ...prevMap, [activeSchoolDocId]: subKey },
                  });
                }
              }}
              isReadOnly={isReadOnly}
              readOnlyReason={readOnlyReason}
            />
          )
        )}
        {!isSubjectTeacherMode && activeTab === 'positions' && (
          <ConsolidatedView
            computedResults={computedResults}
            teacherSubjects={teacherSubjects}
            onPrintAnalytics={handlePrintAnalytics}
            metadata={effectiveMetadata}
            institution={institution}
            viewingTerm={viewingTerm}
            termData={termData}
          />
        )}
        {activeTab === 'trends' && (
          <TrendAnalysis
            termData={termData}
            students={students}
            metadata={effectiveMetadata}
            teacherSubjects={isSubjectTeacherMode ? gradebookSubjects : teacherSubjects}
            allocatedSubjects={isSubjectTeacherMode ? gradebookSubjects : (activeClassEntry?.allocatedSubjects || null)}
            isSubjectTeacherMode={isSubjectTeacherMode}
          />
        )}
        {!isSubjectTeacherMode && activeTab === 'open' && (
          <ConsolidatedRecords
            students={students}
            gradesStore={grades}
            teacherSubjects={teacherSubjects}
            viewingTerm={viewingTerm}
            metadata={effectiveMetadata}
          />
        )}
        {activeTab === 'reports' && (
          <ReportEditor
            students={students}
            metadata={effectiveMetadata}
            computedResults={computedResults}
            dropLists={dropLists}
            onSave={handleSaveStudentReport}
            onBatchSavePromotions={handleBatchSavePromotions}
            onPrintAll={handlePrintAll}
            onPrintSingle={handlePrintSingle}
            teacherSubjects={teacherSubjects}
            viewingTerm={viewingTerm}
            isReadOnly={isReadOnly || isSubjectTeacherMode}
            readOnlyReason={readOnlyReason}
            isSubjectTeacherView={isSubjectTeacherMode}
            institution={institution}
            termData={termData}
          />
        )}
        {!isSubjectTeacherMode && activeTab === 'droplists' && (
          <DropLists
            dropLists={dropLists}
            onSave={handleSaveDropLists}
          />
        )}
        </Suspense>
      </main>

      <footer className="hidden md:block w-full text-center py-4 text-[10px] text-zinc-500 font-medium no-print">
        SBA portal by Madifor Technologies (0592664865)
      </footer>

      {/* Mobile-Only Bottom Navigation Bar (hidden on desktop md+) */}
      <MobileBottomNav
        primaryTabs={teacherMobilePrimaryTabs}
        moreTabs={teacherMobileMoreTabs}
        activeTab={activeTab}
        onSelectTab={navigateTeacherTab}
      />

      {/* 4. Floating Chat Panel (lazy-loaded only when opened) */}
      {!isSubjectTeacherMode && isChatOpen && (
        <Suspense fallback={null}>
          <ChatPanel
            isOpen={isChatOpen}
            onClose={() => setIsChatOpen(false)}
            apiKey={apiKey}
            contextData={{
              metadata: {
                ...metadata,
                schoolName: institution?.name || metadata?.schoolName || 'Unknown School'
              },
              students: students,
              grades: grades
            }}
          />
        </Suspense>
      )}



      </div>

      {/* Root-Level Print Layout (bypasses all outer margin/padding spacing) */}
      {isPrinting && (
        <Suspense fallback={null}>
        <div className="print-all-container">
          {printAll ? (
            students.map(student => (
              <ReportCard
                key={student.sn}
                student={student}
                metadata={effectiveMetadata}
                calculatedScores={computedResults}
                teacherSubjects={teacherSubjects}
                currentUser={currentUser}
                institution={institution}
                viewingTerm={viewingTerm}
                pageMode={printPageMode}
                autoPromotedTo={printPromotionMap?.[student.sn]?.autoPromotedTo || ''}
              />
            ))
          ) : (
            <ReportCard
              student={printSingleStudent}
              metadata={effectiveMetadata}
              calculatedScores={computedResults}
              teacherSubjects={teacherSubjects}
              currentUser={currentUser}
              institution={institution}
              viewingTerm={viewingTerm}
              pageMode={printPageMode}
              autoPromotedTo={printPromotionMap?.[printSingleStudent?.sn]?.autoPromotedTo || ''}
            />
          )}
        </div>
        </Suspense>
      )}
      <Toaster 
        position="top-center" 
        toastOptions={{
          style: {
            background: '#18181b',
            color: '#fff',
            fontSize: '14px',
            borderRadius: '12px',
            border: '1px solid #27272a'
          }
        }} 
      />
    </>
  );
}
