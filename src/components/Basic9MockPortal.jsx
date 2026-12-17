import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  Award,
  BarChart3,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  FileText,
  GraduationCap,
  Hash,
  LayoutDashboard,
  Loader2,
  LogOut,
  MessageSquare,
  Moon,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Sun,
  Target,
  Trash2,
  TrendingDown,
  TrendingUp,
  UserPlus,
  Users,
  X,
  Archive,
  AlertTriangle,
  ArrowLeft,
} from 'lucide-react';
import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteField,
  collection,
  query,
  where,
  getDocs,
} from 'firebase/firestore';
import toast from 'react-hot-toast';
import { db } from '../utils/firebase';
import {
  BECE_ALL_SUBJECTS,
  BECE_DEFAULT_SUBJECTS,
  BECE_ENTRY_MODES,
  BECE_GRADING_PRESETS,
  buildBeceMockParentSnapshot,
  computeMockAnalysis,
  computeMockProgression,
  countMockEnteredScores,
  createInitialMockPortalData,
  createNewMockEntry,
  generateSequentialIndexNumbers,
  isBasic9ClassName,
  normalizeMockSubjects,
  removeMockFromPortalData,
  resolveMockScoreCell,
  syncCandidatesFromBs9Rosters,
} from '../utils/beceMockEngine';
import {
  generateMockAnalyticsSummaryPdf,
  generateMockBroadsheetPdf,
  generateMockReportCardsPdf,
} from '../utils/beceMockPdfGenerator';
import { exportMockAnalysisToExcel } from '../utils/beceMockExcelExport';
import {
  DEFAULT_CONDUCT,
  DEFAULT_INTEREST,
  DEFAULT_REMARKS,
} from '../constants/dropList';
import {
  DEFAULT_MNOTIFY_SENDER_ID,
  calculateSmsUnits,
  dispatchParentSmsBatch,
  formatSmsName,
  getSchoolSmsPackageSummary,
  interpolateSmsTemplate,
  isValidGhanaPhone,
  normalizeSmsSenderId,
} from '../utils/smsService';
import {
  DEFAULT_TIMES_OPEN,
  buildParentReportUrl,
  formatReportAttendanceValue,
  generateReportToken,
  getParentReportDocId,
  resolveHeadTeacherName,
} from '../utils/parentReportHelpers';
import {
  recordInstitutionSmsUsageTransaction,
} from '../utils/schoolDataHandlers';
import { GHANA_COA_DATA_URI } from '../utils/logoAsset';
import SchoolCrestImage from './SchoolCrestImage';

const MOCK_TABS = [
  { id: 'home', name: 'Mock Home', icon: LayoutDashboard },
  { id: 'candidates', name: 'Candidates', icon: Users },
  { id: 'scores', name: 'Mock Scores', icon: FileSpreadsheet },
  { id: 'broadsheet', name: 'Master Sheet', icon: BookOpen },
  { id: 'analytics', name: 'BECE Analytics', icon: BarChart3 },
  { id: 'reports', name: 'Report Cards', icon: FileText },
  { id: 'trends_sms', name: 'Trends & SMS', icon: TrendingUp },
];

const DEFAULT_MOCK_SMS_TEMPLATE =
  'Dear {parent_name}, {student_name} Basic 9 {term}: Agg {aggregate} ({standing}), Score {total_score}, Pos {position}. Report: {report_link} - {school_name}';

function formatUiDate(dateStr) {
  if (!dateStr) return '-';
  try {
    const clean = String(dateStr).trim();
    if (!clean) return '-';
    const isIso = /^\d{4}-\d{2}-\d{2}$/.test(clean);
    const d = new Date(clean);
    if (Number.isNaN(d.getTime())) return clean;
    return d.toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      ...(isIso ? { timeZone: 'UTC' } : {}),
    });
  } catch {
    return String(dateStr || '-');
  }
}

export default function Basic9MockPortal({
  mockDocUid,
  institution = null,
  currentUser = null,
  embedded = false,
  canDeleteMock = false,
  theme = 'light',
  onToggleTheme,
  onLogout,
  onBackToSba,
  onInstitutionUpdate,
}) {
  const [activeTab, setActiveTab] = useState('home');
  const [loading, setLoading] = useState(true);
  const [portalData, setPortalData] = useState(null);
  const [saveState, setSaveState] = useState('synced'); // 'synced' | 'saving' | 'error'

  // Candidates UI state
  const [syncingBs9, setSyncingBs9] = useState(false);
  const [indexPrefix, setIndexPrefix] = useState('');
  const [indexStart, setIndexStart] = useState('1');
  const [newCandName, setNewCandName] = useState('');
  const [newCandGender, setNewCandGender] = useState('M');
  const [newCandIndex, setNewCandIndex] = useState('');
  const [candSearch, setCandSearch] = useState('');

  // Score Entry UI state
  const [activeSubKey, setActiveSubKey] = useState('ENG. LANG.');
  const [activeRowSn, setActiveRowSn] = useState(null);
  const scoreInputRefs = useRef({});

  // Broadsheet UI state
  const [bsSearch, setBsSearch] = useState('');
  const [bsFilter, setBsFilter] = useState('ALL'); // 'ALL' | 'PASS' | 'NEAR' | 'INTERVENE'
  const [bsGender, setBsGender] = useState('ALL'); // 'ALL' | 'M' | 'F'

  // Report Card & PDF modal state
  const [selectedReportSn, setSelectedReportSn] = useState(null);
  const [pdfModalOpen, setPdfModalOpen] = useState(false);
  const [pdfScope, setPdfScope] = useState('all'); // 'all' | 'single'
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
  const pdfLockRef = useRef(false);
  const pdfCooldownRef = useRef(0);

  // SMS UI state
  const [smsTemplate, setSmsTemplate] = useState(DEFAULT_MOCK_SMS_TEMPLATE);
  const [smsSelectedSns, setSmsSelectedSns] = useState([]);
  const [smsPreviewSn, setSmsPreviewSn] = useState(null);
  const [isSendingSms, setIsSendingSms] = useState(false);

  // Archive modal state
  const [archiving, setArchiving] = useState(false);
  const [archiveModalOpen, setArchiveModalOpen] = useState(false);
  const [nextAcademicYear, setNextAcademicYear] = useState('2027/2028');

  // Headmaster-only Delete Mock modal state
  const [deleteMockTarget, setDeleteMockTarget] = useState(null);
  const [deletingMock, setDeletingMock] = useState(false);

  const saveTimerRef = useRef(null);
  const latestDataRef = useRef(null);

  // Load Basic 9 Mock Portal doc from Firestore
  useEffect(() => {
    let active = true;
    async function loadMockDoc() {
      if (!mockDocUid || !db) {
        if (active) setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const ref = doc(db, 'schools', mockDocUid);
        const snap = await getDoc(ref);
        if (!active) return;

        if (snap.exists() && snap.data()?.mocks) {
          const data = snap.data();
          const normSubjects = normalizeMockSubjects(data.metadata?.subjects);
          const hydrated = {
            ...data,
            metadata: {
              ...(data.metadata || {}),
              schoolName: institution?.schoolName || data.metadata?.schoolName || '',
              district: data.metadata?.district || institution?.district || '',
              headTeacherName: resolveHeadTeacherName(institution, data.metadata),
              subjects: normSubjects,
            },
            candidates: Array.isArray(data.candidates) ? data.candidates : [],
            mocks: data.mocks && Object.keys(data.mocks).length > 0 ? data.mocks : { mock_1: createNewMockEntry(1) },
            activeMockId: data.activeMockId && data.mocks?.[data.activeMockId] ? data.activeMockId : Object.keys(data.mocks || { mock_1: true })[0],
          };
          setPortalData(hydrated);
          latestDataRef.current = hydrated;
          if (normSubjects[0]) setActiveSubKey(normSubjects[0].key);
        } else {
          const initial = createInitialMockPortalData({
            coordinatorName: currentUser?.displayName || 'Basic 9 Coordinator',
            schoolName: institution?.schoolName || '',
            district: institution?.district || '',
            academicYear: institution?.academicYear || '2026/2027',
            institutionId: institution?.id || '',
            headTeacherName: institution?.headTeacherName || '',
          });
          await setDoc(ref, initial, { merge: true });
          if (!active) return;
          setPortalData(initial);
          latestDataRef.current = initial;
        }
      } catch (err) {
        console.error('Failed to load Basic 9 Mock Portal:', err);
        toast.error('Could not load Basic 9 Mock data.');
      } finally {
        if (active) setLoading(false);
      }
    }
    loadMockDoc();
    return () => {
      active = false;
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, [mockDocUid, institution?.id]);

  // Persist helper with debounce
  const commitPortalSave = useCallback(
    async (dataToSave, { immediate = false } = {}) => {
      latestDataRef.current = dataToSave;
      if (!mockDocUid || !db) return;

      const doWrite = async () => {
        setSaveState('saving');
        try {
          await setDoc(
            doc(db, 'schools', mockDocUid),
            {
              ...latestDataRef.current,
              updatedAt: new Date().toISOString(),
            },
            { merge: true }
          );
          setSaveState('synced');
        } catch (err) {
          console.error('Mock portal save failed:', err);
          setSaveState('error');
          toast.error('Failed to save mock changes to cloud.');
        }
      };

      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      if (immediate) {
        await doWrite();
      } else {
        setSaveState('saving');
        saveTimerRef.current = setTimeout(doWrite, 550);
      }
    },
    [mockDocUid]
  );

  const mutatePortal = useCallback(
    (updater, { immediate = false } = {}) => {
      setPortalData((prev) => {
        if (!prev) return prev;
        const next = typeof updater === 'function' ? updater(prev) : updater;
        commitPortalSave(next, { immediate });
        return next;
      });
    },
    [commitPortalSave]
  );

  const activeMock = useMemo(() => {
    if (!portalData?.mocks) return createNewMockEntry(1);
    return (
      portalData.mocks[portalData.activeMockId] ||
      Object.values(portalData.mocks)[0] ||
      createNewMockEntry(1)
    );
  }, [portalData]);

  const orderedMocks = useMemo(() => {
    if (!portalData?.mocks) return [];
    return Object.values(portalData.mocks).sort((a, b) => {
      const na = Number(a.number) || parseInt(String(a.id || '').replace(/\D/g, ''), 10) || 0;
      const nb = Number(b.number) || parseInt(String(b.id || '').replace(/\D/g, ''), 10) || 0;
      return na - nb;
    });
  }, [portalData?.mocks]);

  const activeSubjects = useMemo(
    () => normalizeMockSubjects(portalData?.metadata?.subjects || BECE_DEFAULT_SUBJECTS),
    [portalData?.metadata?.subjects]
  );

  const analysis = useMemo(
    () =>
      computeMockAnalysis({
        candidates: portalData?.candidates || [],
        mock: activeMock,
        subjects: activeSubjects,
      }),
    [portalData?.candidates, activeMock, activeSubjects]
  );

  const progression = useMemo(
    () =>
      computeMockProgression({
        candidates: portalData?.candidates || [],
        mocks: portalData?.mocks || {},
        subjects: activeSubjects,
      }),
    [portalData?.candidates, portalData?.mocks, activeSubjects]
  );

  // Keep selectedReportSn and smsSelectedSns valid
  useEffect(() => {
    if (analysis.rankedCandidates.length > 0) {
      setSelectedReportSn((prev) =>
        analysis.rankedCandidates.some((c) => c.sn === prev)
          ? prev
          : analysis.rankedCandidates[0].sn
      );
      const validPhoneSns = analysis.rankedCandidates
        .filter((c) => isValidGhanaPhone(c.parentPhone))
        .map((c) => c.sn);
      setSmsSelectedSns((prev) => (prev.length > 0 ? prev.filter((sn) => validPhoneSns.includes(sn)) : validPhoneSns));
      setSmsPreviewSn((prev) =>
        validPhoneSns.includes(prev) ? prev : validPhoneSns[0] ?? analysis.rankedCandidates[0].sn
      );
    }
  }, [analysis.rankedCandidates]);

  // Duplicate index number detector
  const duplicateIndexNumbers = useMemo(() => {
    const counts = new Map();
    (portalData?.candidates || []).forEach((c) => {
      const idx = String(c.indexNumber || '').trim();
      if (idx) counts.set(idx, (counts.get(idx) || 0) + 1);
    });
    const dupes = new Set();
    counts.forEach((cnt, key) => {
      if (cnt > 1) dupes.add(key);
    });
    return dupes;
  }, [portalData?.candidates]);

  // --- Handlers ---
  const handleAddNewMock = () => {
    const maxNum = orderedMocks.reduce((mx, m) => Math.max(mx, Number(m.number) || 0), 0);
    const nextNum = maxNum + 1;
    const newMock = createNewMockEntry(nextNum, {
      gradingPreset: activeMock?.gradingPreset || 'websba_90',
      entryMode: activeMock?.entryMode || BECE_ENTRY_MODES.TOTAL_100,
      timesOpen: activeMock?.timesOpen || DEFAULT_TIMES_OPEN,
    });
    mutatePortal(
      (prev) => ({
        ...prev,
        activeMockId: newMock.id,
        mocks: {
          ...(prev.mocks || {}),
          [newMock.id]: newMock,
        },
      }),
      { immediate: true }
    );
    toast.success(`Created ${newMock.title}!`);
  };

  const handleRequestDeleteMock = (mockObj) => {
    if (!canDeleteMock) return;
    if (orderedMocks.length <= 1) {
      toast.error('At least one mock is required and cannot be deleted.');
      return;
    }
    if (!mockObj?.id) return;
    setDeleteMockTarget(mockObj);
  };

  const handleConfirmDeleteMock = async () => {
    if (!canDeleteMock || !deleteMockTarget?.id || !mockDocUid || !db) return;
    const baseData = latestDataRef.current || portalData;
    const result = removeMockFromPortalData(baseData, deleteMockTarget.id);
    if (!result.ok) {
      toast.error(result.error || 'Could not delete mock.');
      setDeleteMockTarget(null);
      return;
    }

    setDeletingMock(true);
    setSaveState('saving');
    try {
      // Flush any pending debounced edits first so they don't race or revive the deleted mock
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
        await setDoc(
          doc(db, 'schools', mockDocUid),
          {
            ...baseData,
            updatedAt: new Date().toISOString(),
          },
          { merge: true }
        );
      }

      // Explicitly remove the mock map key in Firestore (setDoc merge:true cannot delete keys)
      await updateDoc(doc(db, 'schools', mockDocUid), {
        [`mocks.${deleteMockTarget.id}`]: deleteField(),
        activeMockId: result.nextActiveMockId,
        updatedAt: new Date().toISOString(),
      });

      latestDataRef.current = result.nextData;
      setPortalData(result.nextData);
      setSaveState('synced');
      setDeleteMockTarget(null);
      toast.success(`Deleted ${result.deletedMock?.title || 'mock'} permanently.`);
    } catch (err) {
      console.error('Failed to delete mock:', err);
      setSaveState('error');
      toast.error('Failed to delete mock from cloud. Please try again.');
    } finally {
      setDeletingMock(false);
    }
  };

  const handleUpdateActiveMockField = (field, value) => {
    mutatePortal((prev) => ({
      ...prev,
      mocks: {
        ...prev.mocks,
        [activeMock.id]: {
          ...prev.mocks[activeMock.id],
          [field]: value,
        },
      },
    }));
  };

  const handleUpdateMetaField = (field, value) => {
    mutatePortal((prev) => ({
      ...prev,
      metadata: {
        ...(prev.metadata || {}),
        [field]: value,
      },
    }));
  };

  const handleToggleSubject = (subObj) => {
    if (subObj.group === 'CORE') {
      toast.error('The 4 Core BECE subjects cannot be removed.');
      return;
    }
    const exists = activeSubjects.some((s) => s.key === subObj.key);
    if (exists && activeSubjects.filter((s) => s.group !== 'CORE').length <= 2) {
      toast.error('At least 2 elective subjects are required for BECE Aggregate.');
      return;
    }
    const nextSubs = exists
      ? activeSubjects.filter((s) => s.key !== subObj.key)
      : normalizeMockSubjects([...activeSubjects, subObj]);
    handleUpdateMetaField('subjects', nextSubs);
    if (exists && activeSubKey === subObj.key) {
      setActiveSubKey(nextSubs[0]?.key || 'ENG. LANG.');
    }
  };

  const handleSyncFromBasic9 = async () => {
    const instId = institution?.id || portalData?.institutionId;
    if (!instId || !db) {
      toast.error('No linked school institution found for Basic 9 sync.');
      return;
    }
    setSyncingBs9(true);
    try {
      const qTeachers = query(collection(db, 'teachers'), where('institutionId', '==', instId));
      const snap = await getDocs(qTeachers);
      const bs9Teachers = [];
      snap.forEach((d) => {
        const t = { uid: d.id, ...d.data() };
        if (
          !t.isAdmin &&
          !t.isSeniorSuperUser &&
          t.role !== 'subject_teacher' &&
          t.role !== 'bece_mock_coordinator' &&
          isBasic9ClassName(t.assignedClass)
        ) {
          bs9Teachers.push(t);
        }
      });

      if (bs9Teachers.length === 0) {
        toast.error('No Basic 9 (BS. 9) class found in your school yet.');
        setSyncingBs9(false);
        return;
      }

      const incomingStudents = [];
      for (const t of bs9Teachers) {
        const sSnap = await getDoc(doc(db, 'schools', t.uid));
        if (!sSnap.exists()) continue;
        const sData = sSnap.data();
        const termKey = sData.activeTerm || institution?.activeTerm || 'Term 1';
        const roster = sData.terms?.[termKey]?.students || sData.terms?.['Term 1']?.students || [];
        roster.forEach((stu) => {
          if (stu?.name && String(stu.name).trim()) {
            incomingStudents.push({
              ...stu,
              sourceClass: t.assignedClass,
            });
          }
        });
      }

      if (incomingStudents.length === 0) {
        toast.error('Basic 9 roster is currently empty.');
        setSyncingBs9(false);
        return;
      }

      const merged = syncCandidatesFromBs9Rosters(portalData?.candidates || [], incomingStudents);
      mutatePortal(
        (prev) => ({
          ...prev,
          candidates: merged.candidates,
        }),
        { immediate: true }
      );
      toast.success(
        `Synced from ${bs9Teachers.map((t) => t.assignedClass).join(' & ')}: ${merged.addedCount} added, ${merged.updatedCount} updated (${merged.candidates.length} total).`
      );
    } catch (err) {
      console.error('BS. 9 sync error:', err);
      toast.error('Failed to sync Basic 9 roster.');
    } finally {
      setSyncingBs9(false);
    }
  };

  const handleAutoFillIndexNumbers = (overwriteExisting = false) => {
    const cleanPrefix = String(indexPrefix || '').replace(/\D/g, '');
    if (cleanPrefix.length < 4) {
      toast.error('Enter at least the first 4–7 digits of your WAEC Centre Prefix (e.g., 0703070).');
      return;
    }
    const updated = generateSequentialIndexNumbers(
      portalData?.candidates || [],
      cleanPrefix,
      Number(indexStart) || 1,
      { overwriteExisting }
    );
    mutatePortal((prev) => ({ ...prev, candidates: updated }), { immediate: true });
    toast.success('WAEC BECE Index Numbers auto-filled!');
  };

  const handleAddCandidate = (e) => {
    e.preventDefault();
    const cleanName = newCandName.trim().toUpperCase();
    if (!cleanName) return;
    const maxSn = (portalData?.candidates || []).reduce((m, c) => Math.max(m, Number(c.sn) || 0), 0);
    const created = {
      sn: maxSn + 1,
      studentId: '',
      indexNumber: newCandIndex.trim(),
      name: cleanName,
      gender: newCandGender,
      parentName: '',
      parentPhone: '',
    };
    mutatePortal(
      (prev) => ({
        ...prev,
        candidates: [...(prev.candidates || []), created],
      }),
      { immediate: true }
    );
    setNewCandName('');
    setNewCandIndex('');
    toast.success(`Added ${cleanName}`);
  };

  const handleCandidateFieldEdit = (sn, field, value) => {
    mutatePortal((prev) => ({
      ...prev,
      candidates: (prev.candidates || []).map((c) => (c.sn === sn ? { ...c, [field]: value } : c)),
    }));
  };

  const handleDeleteCandidate = (sn, name) => {
    if (!window.confirm(`Remove ${name} from the Basic 9 Mock cohort?`)) return;
    mutatePortal(
      (prev) => ({
        ...prev,
        candidates: (prev.candidates || []).filter((c) => c.sn !== sn),
      }),
      { immediate: true }
    );
    toast.success(`Removed ${name}`);
  };

  const handleCandidateMockMetaChange = (sn, field, value) => {
    mutatePortal((prev) => {
      const m = prev.mocks[activeMock.id];
      return {
        ...prev,
        mocks: {
          ...prev.mocks,
          [activeMock.id]: {
            ...m,
            candidateMeta: {
              ...(m.candidateMeta || {}),
              [sn]: {
                ...((m.candidateMeta || {})[sn] || {}),
                [field]: value,
              },
            },
          },
        },
      };
    });
  };

  // --- Strict Numeric Score Entry with Keyboard Navigation ---
  const handleScoreCellChange = (sn, subKey, field, rawValue) => {
    const str = String(rawValue ?? '');
    if (str !== '' && !/^\d*\.?\d*$/.test(str)) {
      toast.error('Scores must be numbers only.', { id: 'mock-num-only' });
      return;
    }
    const maxVal = field === 'paper1' ? 40 : field === 'paper2' ? 60 : 100;
    if (str !== '') {
      const num = Number(str);
      if (num > maxVal) {
        toast.error(`Maximum allowed for this column is ${maxVal}.`, { id: 'mock-max-err' });
        return;
      }
    }

    mutatePortal((prev) => {
      const m = prev.mocks[activeMock.id];
      const prevSubScores = m.scores?.[subKey] || {};
      const prevCell =
        typeof prevSubScores[sn] === 'object' && prevSubScores[sn] !== null
          ? prevSubScores[sn]
          : prevSubScores[sn] !== undefined && prevSubScores[sn] !== ''
          ? { score: prevSubScores[sn] }
          : {};
      const nextCell = {
        ...prevCell,
        absent: false,
        [field]: str === '' ? '' : Number(str),
      };
      if (field === 'paper1' || field === 'paper2') {
        const p1 = nextCell.paper1 === '' || nextCell.paper1 === undefined ? null : Number(nextCell.paper1);
        const p2 = nextCell.paper2 === '' || nextCell.paper2 === undefined ? null : Number(nextCell.paper2);
        nextCell.score = p1 === null && p2 === null ? '' : Math.round(((p1 || 0) + (p2 || 0)) * 10) / 10;
      }
      return {
        ...prev,
        mocks: {
          ...prev.mocks,
          [activeMock.id]: {
            ...m,
            scores: {
              ...(m.scores || {}),
              [subKey]: {
                ...prevSubScores,
                [sn]: nextCell,
              },
            },
          },
        },
      };
    });
  };

  const handleToggleSubjectAbsent = (sn, subKey) => {
    mutatePortal((prev) => {
      const m = prev.mocks[activeMock.id];
      const prevSubScores = m.scores?.[subKey] || {};
      const current = resolveMockScoreCell(prevSubScores[sn], m.entryMode);
      const nextCell = current.isAbsent
        ? { score: '', paper1: '', paper2: '', absent: false }
        : { score: '', paper1: '', paper2: '', absent: true };
      return {
        ...prev,
        mocks: {
          ...prev.mocks,
          [activeMock.id]: {
            ...m,
            scores: {
              ...(m.scores || {}),
              [subKey]: {
                ...prevSubScores,
                [sn]: nextCell,
              },
            },
          },
        },
      };
    });
  };

  const handleScoreKeyDown = (e, rowIdx, colIdx, rowsList, colsList) => {
    if (e.key === 'Enter' || e.key === 'ArrowDown') {
      e.preventDefault();
      const nextRow = rowsList[rowIdx + 1];
      if (nextRow) {
        const el = scoreInputRefs.current[`${nextRow.sn}_${colsList[colIdx]}`];
        if (el) {
          el.focus();
          el.select?.();
        }
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prevRow = rowsList[rowIdx - 1];
      if (prevRow) {
        const el = scoreInputRefs.current[`${prevRow.sn}_${colsList[colIdx]}`];
        if (el) {
          el.focus();
          el.select?.();
        }
      }
    } else if (e.key === 'ArrowRight' && colIdx + 1 < colsList.length) {
      e.preventDefault();
      const el = scoreInputRefs.current[`${rowsList[rowIdx].sn}_${colsList[colIdx + 1]}`];
      if (el) {
        el.focus();
        el.select?.();
      }
    } else if (e.key === 'ArrowLeft' && colIdx - 1 >= 0) {
      e.preventDefault();
      const el = scoreInputRefs.current[`${rowsList[rowIdx].sn}_${colsList[colIdx - 1]}`];
      if (el) {
        el.focus();
        el.select?.();
      }
    }
  };

  // --- Anti-Duplicate Verified PDF Downloads ---
  const withPdfGuard = async (fn, successMsg) => {
    if (pdfLockRef.current) return;
    const now = Date.now();
    if (now < pdfCooldownRef.current) {
      toast('PDF already downloaded. Wait a moment before downloading again.');
      return;
    }
    pdfLockRef.current = true;
    setIsGeneratingPdf(true);
    try {
      const res = await fn();
      pdfCooldownRef.current = Date.now() + 3000;
      toast.success(successMsg || `Downloaded ${res?.filename || 'PDF'}!`);
    } catch (err) {
      console.error('Mock PDF generation failed:', err);
      toast.error(err?.message || 'Could not generate PDF.');
    } finally {
      pdfLockRef.current = false;
      setIsGeneratingPdf(false);
    }
  };

  const handleConfirmReportPdfDownload = async () => {
    await withPdfGuard(async () => {
      const res = await generateMockReportCardsPdf({
        candidates: portalData?.candidates || [],
        mock: activeMock,
        metadata: portalData?.metadata || {},
        institution,
        subjects: activeSubjects,
        analysis,
        singleCandidateSn: pdfScope === 'single' ? selectedReportSn : null,
        download: true,
      });
      setPdfModalOpen(false);
      return res;
    });
  };

  const handleDownloadBroadsheetPdf = () =>
    withPdfGuard(
      () =>
        generateMockBroadsheetPdf({
          candidates: portalData?.candidates || [],
          mock: activeMock,
          metadata: portalData?.metadata || {},
          institution,
          subjects: activeSubjects,
          analysis,
          download: true,
        }),
      `Downloaded ${activeMock.title} Master Aggregate Broadsheet PDF!`
    );

  const handleDownloadAnalyticsPdf = () =>
    withPdfGuard(
      () =>
        generateMockAnalyticsSummaryPdf({
          candidates: portalData?.candidates || [],
          mock: activeMock,
          metadata: portalData?.metadata || {},
          institution,
          subjects: activeSubjects,
          analysis,
          download: true,
        }),
      `Downloaded ${activeMock.title} GES Statistical Summary PDF!`
    );

  const handleExportExcel = async () => {
    try {
      const { fileName } = await exportMockAnalysisToExcel({
        candidates: portalData?.candidates || [],
        mock: activeMock,
        mocks: portalData?.mocks || {},
        metadata: portalData?.metadata || {},
        institution,
        subjects: activeSubjects,
        analysis,
      });
      toast.success(`Exported ${fileName}`);
    } catch (err) {
      console.error('Excel export failed:', err);
      toast.error('Failed to export Excel workbook.');
    }
  };

  // --- Parent Mock SMS Dispatch (reuses school's mNotify balance & 30-day mobile links) ---
  const schoolSmsSummary = useMemo(
    () => (institution?.id ? getSchoolSmsPackageSummary(institution) : null),
    [institution]
  );

  const renderMockSmsText = (cand, linkPlaceholder = '') => {
    if (!cand) return smsTemplate;
    const standingClean = cand.gesStanding === 'Needs Intervention' ? 'Needs Support' : cand.gesStanding;
    const base = smsTemplate
      .split('{standing}')
      .join(standingClean || '-')
      .split('{mock_name}')
      .join(activeMock?.title || 'Mock 1');
    return interpolateSmsTemplate(base, {
      parentName: cand.parentName,
      studentName: cand.name,
      className: 'Basic 9',
      term: activeMock?.title || 'Mock 1',
      totalScore: cand.isSat ? cand.totalScore : '-',
      average: cand.isSat ? cand.meanAverage : '-',
      aggregate: cand.aggregate !== null ? String(cand.aggregate) : '-',
      position: cand.position || '-',
      reportLink: linkPlaceholder || buildParentReportUrl('m8x4k2pqab'),
      schoolName: institution?.schoolName || portalData?.metadata?.schoolName || 'Our School',
    });
  };

  const handleSendMockSms = async () => {
    const targets = analysis.rankedCandidates.filter(
      (c) => smsSelectedSns.includes(c.sn) && isValidGhanaPhone(c.parentPhone)
    );
    if (targets.length === 0) {
      toast.error('Select at least one candidate with a valid Ghanaian parent phone number.');
      return;
    }
    if (!schoolSmsSummary?.isGatewayReady) {
      toast.error('SMS gateway is not activated for this school yet. Ask Senior Super User to activate SMS.');
      return;
    }
    if (schoolSmsSummary?.isExhausted) {
      toast.error('Your school has 0 SMS credits remaining.');
      return;
    }

    setIsSendingSms(true);
    try {
      const wantsLink = smsTemplate.includes('{report_link}');
      const enrichedTargets = [];

      for (const cand of targets) {
        let reportLink = '';
        let reportToken = '';
        if (wantsLink) {
          reportToken = generateReportToken(10);
          const snapDocId = getParentReportDocId(reportToken);
          const snapPayload = buildBeceMockParentSnapshot({
            candidateResult: cand,
            mock: activeMock,
            metadata: portalData?.metadata || {},
            institution,
            analysis,
            mockDocUid,
            token: reportToken,
          });
          await setDoc(doc(db, 'schools', snapDocId), snapPayload);
          reportLink = buildParentReportUrl(reportToken);
        }
        enrichedTargets.push({
          ...cand,
          overallTotal: cand.isSat ? cand.totalScore : '-',
          averageScore: cand.isSat ? cand.meanAverage : '-',
          aggregateSms: cand.aggregate !== null ? String(cand.aggregate) : '-',
          overallRank: cand.position || '-',
          reportToken,
          reportLink,
        });
      }

      // Replace mock-only placeholders per recipient before dispatch
      const senderId = normalizeSmsSenderId(schoolSmsSummary?.senderId || DEFAULT_MNOTIFY_SENDER_ID);
      let delivered = 0;
      let failed = 0;
      let totalCreditsUsed = 0;

      for (const rec of enrichedTargets) {
        const standingClean = rec.gesStanding === 'Needs Intervention' ? 'Needs Support' : rec.gesStanding;
        const perRecTpl = smsTemplate
          .split('{standing}')
          .join(standingClean || '-')
          .split('{mock_name}')
          .join(activeMock?.title || 'Mock 1');

        const batchRes = await dispatchParentSmsBatch({
          recipients: [rec],
          messageTemplate: perRecTpl,
          metadata: {
            ...(portalData?.metadata || {}),
            classLevel: 'Basic 9',
            schoolName: institution?.schoolName || portalData?.metadata?.schoolName,
          },
          viewingTerm: activeMock?.title || 'Mock 1',
          gatewayConfig: {
            provider: 'mnotify',
            senderId,
            institutionId: institution?.id || '',
          },
          smsPackage: schoolSmsSummary,
          institutionId: institution?.id || '',
        });
        delivered += batchRes.deliveredCount || 0;
        failed += batchRes.failedCount || 0;
        totalCreditsUsed += batchRes.creditsConsumed || 0;
      }

      if (totalCreditsUsed > 0 && institution?.id) {
        const updatedPkg = await recordInstitutionSmsUsageTransaction({
          db,
          institutionId: institution.id,
          creditsConsumed: totalCreditsUsed,
        });
        if (updatedPkg && typeof onInstitutionUpdate === 'function') {
          onInstitutionUpdate((prev) => (prev ? { ...prev, smsPackage: updatedPkg } : prev));
        }
      }

      if (failed > 0 && delivered === 0) {
        toast.error(`Failed sending Mock SMS (${failed} failed).`);
      } else {
        toast.success(`Sent ${delivered}/${targets.length} BECE Mock SMS alerts${totalCreditsUsed ? ` (${totalCreditsUsed} credits)` : ''}!`);
      }
    } catch (err) {
      console.error('Mock SMS error:', err);
      toast.error(err?.message || 'Failed to send BECE Mock SMS.');
    } finally {
      setIsSendingSms(false);
    }
  };

  // --- Archive Year-End BECE Mock Cohort ---
  const handleArchiveMockCohort = async () => {
    if (!portalData || !mockDocUid || !db) return;
    setArchiving(true);
    try {
      const yrTag = String(portalData.metadata?.academicYear || '2026_2027').replace(/[^a-z0-9]/gi, '_');
      const archiveId = `bece_mock_${mockDocUid}_${yrTag}_${Date.now()}`;
      await setDoc(doc(db, 'archives', archiveId), {
        archiveType: 'bece_mock_cohort',
        institutionId: institution?.id || portalData.institutionId || '',
        schoolName: institution?.schoolName || portalData.metadata?.schoolName || '',
        academicYear: portalData.metadata?.academicYear || '',
        archivedAt: new Date().toISOString(),
        mockSeriesSummary: progression.mockSeries,
        portalSnapshot: portalData,
      });

      const fresh = createInitialMockPortalData({
        coordinatorName: portalData.metadata?.coordinatorName || '',
        schoolName: institution?.schoolName || portalData.metadata?.schoolName || '',
        district: portalData.metadata?.district || institution?.district || '',
        academicYear: nextAcademicYear.trim() || '2027/2028',
        institutionId: institution?.id || portalData.institutionId || '',
        headTeacherName: resolveHeadTeacherName(institution, portalData.metadata),
        subjects: activeSubjects,
        candidates: [],
      });

      await setDoc(doc(db, 'schools', mockDocUid), fresh);
      setPortalData(fresh);
      latestDataRef.current = fresh;
      setArchiveModalOpen(false);
      toast.success(`Archived ${portalData.metadata?.academicYear} BECE Mock Cohort and started ${fresh.metadata.academicYear}!`);
    } catch (err) {
      console.error('Mock cohort archive failed:', err);
      toast.error('Failed to archive Basic 9 Mock cohort.');
    } finally {
      setArchiving(false);
    }
  };

  if (loading || !portalData) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[320px] gap-3 py-16">
        <Loader2 className="w-7 h-7 animate-spin text-emerald-600" />
        <p className="text-xs font-bold uppercase tracking-wider text-zinc-500">
          Loading Basic 9 BECE Mock Portal...
        </p>
      </div>
    );
  }

  const activeReportCandidate =
    analysis.rankedCandidates.find((c) => c.sn === selectedReportSn) ||
    analysis.rankedCandidates[0] ||
    null;
  const activeReportIndex = activeReportCandidate
    ? analysis.rankedCandidates.findIndex((c) => c.sn === activeReportCandidate.sn)
    : -1;

  const filteredBroadsheet = analysis.rankedCandidates.filter((c) => {
    if (bsSearch.trim()) {
      const q = bsSearch.trim().toLowerCase();
      if (
        !c.name.toLowerCase().includes(q) &&
        !String(c.indexNumber || '').toLowerCase().includes(q)
      ) {
        return false;
      }
    }
    if (bsFilter === 'PASS' && !c.isGesPass) return false;
    if (bsFilter === 'NEAR' && !c.isNearPass) return false;
    if (bsFilter === 'INTERVENE' && (c.isGesPass || !c.isSat)) return false;
    if (bsGender !== 'ALL' && c.gender !== bsGender) return false;
    return true;
  });

  const filteredCandidates = (portalData.candidates || []).filter((c) => {
    if (!candSearch.trim()) return true;
    const q = candSearch.trim().toLowerCase();
    return (
      String(c.name || '').toLowerCase().includes(q) ||
      String(c.indexNumber || '').toLowerCase().includes(q) ||
      String(c.parentName || '').toLowerCase().includes(q) ||
      String(c.parentPhone || '').toLowerCase().includes(q)
    );
  });

  const smsEligible = analysis.rankedCandidates.filter((c) => isValidGhanaPhone(c.parentPhone));
  const smsPreviewCandidate =
    analysis.rankedCandidates.find((c) => c.sn === smsPreviewSn) || smsEligible[0] || analysis.rankedCandidates[0];
  const smsPreviewRendered = renderMockSmsText(smsPreviewCandidate);

  const isSplitMode = activeMock.entryMode === BECE_ENTRY_MODES.SPLIT_40_60;
  const scoreGridCols = isSplitMode ? ['paper1', 'paper2'] : ['score'];
  const headTeacherDisplay = resolveHeadTeacherName(institution, portalData.metadata);

  return (
    <div className={embedded ? 'space-y-4' : 'min-h-screen bg-zinc-50 dark:bg-[#09090b] flex flex-col'}>
      {/* Standalone Header (hidden when embedded inside Headmaster AdminPanel) */}
      {!embedded && (
        <header className="glass-panel sticky top-0 z-40 px-3 md:px-6 py-3 flex flex-wrap items-center justify-between gap-2 shadow-sm">
          <div className="flex items-center gap-2.5 min-w-0">
            {institution?.schoolCrestUrl && (
              <SchoolCrestImage
                src={institution.schoolCrestUrl}
                className="w-8 h-8 object-contain bg-white rounded p-0.5 shadow-sm shrink-0"
                alt="School Crest"
              />
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-sm font-black tracking-wide text-zinc-900 dark:text-white truncate">
                  Basic 9 BECE Mock Portal
                </h1>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 font-bold uppercase shrink-0">
                  BECE Prep
                </span>
              </div>
              <p className="text-[10px] text-zinc-500 font-bold uppercase truncate">
                {institution?.schoolName || portalData.metadata?.schoolName} • {portalData.metadata?.academicYear}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {onBackToSba && (
              <button
                type="button"
                onClick={onBackToSba}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to BS. 9 SBA
              </button>
            )}
            {onToggleTheme && (
              <button
                type="button"
                onClick={onToggleTheme}
                className="p-2 rounded-lg border border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                aria-label="Toggle theme"
              >
                {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>
            )}
            {onLogout && (
              <button
                type="button"
                onClick={onLogout}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-zinc-600 dark:text-zinc-300 border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <LogOut className="w-3.5 h-3.5" />
                Log Out
              </button>
            )}
          </div>
        </header>
      )}

      {/* Mock Selector + Sync Status Strip */}
      <div className={embedded ? 'glass-card p-3.5 flex flex-wrap items-center justify-between gap-3' : 'bg-white dark:bg-[#0c0c0f] border-b border-zinc-200 dark:border-zinc-800 px-3 md:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2'}>
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {orderedMocks.map((m) => {
            const isSel = m.id === activeMock.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => mutatePortal((prev) => ({ ...prev, activeMockId: m.id }), { immediate: true })}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-all ${
                  isSel
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'bg-zinc-100 dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-800'
                }`}
              >
                {m.title}
              </button>
            );
          })}
          <button
            type="button"
            onClick={handleAddNewMock}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold border border-dashed border-indigo-400 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/30 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            New Mock
          </button>
          {canDeleteMock && orderedMocks.length > 1 && (
            <button
              type="button"
              onClick={() => handleRequestDeleteMock(activeMock)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold border border-rose-200 dark:border-rose-900/60 bg-rose-50/80 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/60 whitespace-nowrap transition-colors"
              title={`Delete ${activeMock.title} (Headmaster only)`}
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete {activeMock.title}
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 text-xs">
          <span className="px-2.5 py-1 rounded-md bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 font-bold tabular-nums">
            Pass (6–30): {analysis.overview.pass6to30Rate}% ({analysis.overview.pass6to30Count}/{analysis.overview.sat})
          </span>
          <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-zinc-100 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400 font-semibold">
            {saveState === 'saving' ? (
              <>
                <Loader2 className="w-3 h-3 animate-spin" />
                Saving
              </>
            ) : saveState === 'error' ? (
              <>
                <AlertTriangle className="w-3 h-3 text-rose-500" />
                Retry
              </>
            ) : (
              <>
                <Check className="w-3 h-3 text-emerald-600" />
                Synced
              </>
            )}
          </span>
        </div>
      </div>

      {/* Portal Navigation Tabs */}
      <nav className={embedded ? 'flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1' : 'bg-white dark:bg-[#0c0c0f] border-b border-zinc-200 dark:border-zinc-800 px-3 md:px-6 py-2 flex items-center gap-1.5 overflow-x-auto no-scrollbar'}>
        {MOCK_TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold whitespace-nowrap transition-all shrink-0 ${
                isActive
                  ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 shadow-sm'
                  : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800/80'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              {tab.name}
            </button>
          );
        })}
      </nav>

      {/* Main Content Area */}
      <div className={embedded ? 'space-y-5' : 'flex-1 max-w-7xl w-full mx-auto p-4 md:p-6 space-y-5'}>
        {/* =============================================================== */}
        {/* TAB 1: HOME (MOCK DASHBOARD & SETTINGS)                         */}
        {/* =============================================================== */}
        {activeTab === 'home' && (
          <div className="space-y-5">
            {/* 4 Executive KPI Cards */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
              <div className="glass-card p-4 border-l-4 border-l-emerald-600">
                <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                  GES Pass Rate (Agg 6–30)
                </p>
                <p className="text-2xl font-black text-emerald-700 dark:text-emerald-400 mt-1 tabular-nums">
                  {analysis.overview.pass6to30Rate}%
                </p>
                <p className="text-xs text-zinc-500 mt-0.5 tabular-nums">
                  {analysis.overview.pass6to30Count} passed of {analysis.overview.sat} sat
                </p>
              </div>

              <div className="glass-card p-4 border-l-4 border-l-indigo-600">
                <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                  Mean BECE Aggregate
                </p>
                <p className="text-2xl font-black text-zinc-900 dark:text-white mt-1 tabular-nums">
                  {analysis.overview.meanAggregate ?? '—'}
                </p>
                <p className="text-xs text-zinc-500 mt-0.5 tabular-nums">
                  Best: {analysis.overview.bestAggregate ?? '—'} • Worst: {analysis.overview.worstAggregate ?? '—'}
                </p>
              </div>

              <div className="glass-card p-4 border-l-4 border-l-amber-500">
                <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                  Near-Pass Rescue (31–36)
                </p>
                <p className="text-2xl font-black text-amber-600 dark:text-amber-400 mt-1 tabular-nums">
                  {analysis.nearPassRescue.length}
                </p>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Candidates 1–6 pts from Pass
                </p>
              </div>

              <div className="glass-card p-4 border-l-4 border-l-sky-600">
                <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                  Candidates Sat / Roll
                </p>
                <p className="text-2xl font-black text-zinc-900 dark:text-white mt-1 tabular-nums">
                  {analysis.overview.sat} / {analysis.overview.registered}
                </p>
                <p className="text-xs text-zinc-500 mt-0.5 tabular-nums">
                  Absent: {analysis.overview.absent} • Quality (6–24): {analysis.overview.quality6to24Rate}%
                </p>
              </div>
            </div>

            {/* Mock Settings & Grading Scale Card */}
            <div className="glass-card p-5 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 dark:border-zinc-800 pb-3">
                <div>
                  <h2 className="text-sm font-bold text-zinc-900 dark:text-white">
                    {activeMock.title} Settings &amp; Grading Configuration
                  </h2>
                  <p className="text-xs text-zinc-500 mt-0.5">
                    Configure exam dates, score entry mode (100% total vs Paper 1 + Paper 2 split), and BECE grading scale for this mock.
                  </p>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  {canDeleteMock && orderedMocks.length > 1 && (
                    <button
                      type="button"
                      onClick={() => handleRequestDeleteMock(activeMock)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/60 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete {activeMock.title}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setArchiveModalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                  >
                    <Archive className="w-3.5 h-3.5" />
                    Archive Year Cohort
                  </button>
                </div>
              </div>

              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-zinc-500 mb-1">
                    Mock Title
                  </label>
                  <input
                    type="text"
                    value={activeMock.title || ''}
                    onChange={(e) => handleUpdateActiveMockField('title', e.target.value)}
                    placeholder="MOCK 1"
                    className="w-full px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090b] text-sm font-semibold"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-zinc-500 mb-1">
                    Mock Exam Date
                  </label>
                  <input
                    type="date"
                    value={activeMock.examDate || ''}
                    onChange={(e) => handleUpdateActiveMockField('examDate', e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090b] text-sm font-semibold"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-zinc-500 mb-1">
                    Next Mock / Term Begins
                  </label>
                  <input
                    type="date"
                    value={activeMock.nextMockDate || ''}
                    onChange={(e) => handleUpdateActiveMockField('nextMockDate', e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090b] text-sm font-semibold"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase text-zinc-500 mb-1">
                    Municipal / District Directorate
                  </label>
                  <input
                    type="text"
                    value={portalData.metadata?.district || ''}
                    onChange={(e) => handleUpdateMetaField('district', e.target.value)}
                    placeholder="KPANDO MUNICIPAL EDUCATION DIRECTORATE"
                    className="w-full px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090b] text-sm font-semibold"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-zinc-500 mb-1">
                    Basic 9 Class Teacher / Coordinator
                  </label>
                  <input
                    type="text"
                    value={portalData.metadata?.coordinatorName || ''}
                    onChange={(e) => handleUpdateMetaField('coordinatorName', e.target.value)}
                    placeholder="Class Teacher's Full Name"
                    className="w-full px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090b] text-sm font-semibold"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-zinc-500 mb-1">
                    Days Open (For Report Attendance)
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="150"
                    value={activeMock.timesOpen || DEFAULT_TIMES_OPEN}
                    onChange={(e) => handleUpdateActiveMockField('timesOpen', Number(e.target.value) || DEFAULT_TIMES_OPEN)}
                    className="w-full px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090b] text-sm font-semibold"
                  />
                </div>
              </div>

              {/* Score Entry Mode & Grading Preset Toggles */}
              <div className="grid md:grid-cols-2 gap-4 pt-2 border-t border-zinc-200 dark:border-zinc-800">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-zinc-500 mb-2">
                    Score Entry Mode ({activeMock.title})
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => handleUpdateActiveMockField('entryMode', BECE_ENTRY_MODES.TOTAL_100)}
                      className={`px-3 py-2.5 rounded-lg border text-left transition-all ${
                        !isSplitMode
                          ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                          : 'bg-zinc-50 dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300'
                      }`}
                    >
                      <div className="text-xs font-bold">Single 100% Score</div>
                      <div className={`text-[10px] mt-0.5 ${!isSplitMode ? 'text-indigo-100' : 'text-zinc-500'}`}>
                        Fast direct 0–100 entry (Default)
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleUpdateActiveMockField('entryMode', BECE_ENTRY_MODES.SPLIT_40_60)}
                      className={`px-3 py-2.5 rounded-lg border text-left transition-all ${
                        isSplitMode
                          ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                          : 'bg-zinc-50 dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300'
                      }`}
                    >
                      <div className="text-xs font-bold">Paper 1 (40) + Paper 2 (60)</div>
                      <div className={`text-[10px] mt-0.5 ${isSplitMode ? 'text-indigo-100' : 'text-zinc-500'}`}>
                        Obj + Written diagnostic split
                      </div>
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase text-zinc-500 mb-2">
                    BECE Grading Scale Preset
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {Object.values(BECE_GRADING_PRESETS).map((preset) => {
                      const active = (activeMock.gradingPreset || 'websba_90') === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => handleUpdateActiveMockField('gradingPreset', preset.id)}
                          className={`px-3 py-2.5 rounded-lg border text-left transition-all ${
                            active
                              ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                              : 'bg-zinc-50 dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300'
                          }`}
                        >
                          <div className="text-xs font-bold">{preset.id === 'websba_90' ? 'WebSBA Scale (Default)' : 'Classic WAEC Mock'}</div>
                          <div className={`text-[10px] mt-0.5 ${active ? 'text-emerald-100' : 'text-zinc-500'}`}>
                            {preset.shortDesc}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Active Mock Subjects Picker */}
              <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800">
                <label className="block text-[11px] font-bold uppercase text-zinc-500 mb-2">
                  BECE Mock Subjects ({activeSubjects.length} Active — 4 Compulsory Core + {activeSubjects.length - 4} Electives)
                </label>
                <div className="flex flex-wrap gap-2">
                  {BECE_ALL_SUBJECTS.map((sub) => {
                    const isOn = activeSubjects.some((s) => s.key === sub.key);
                    const isCore = sub.group === 'CORE';
                    return (
                      <button
                        key={sub.key}
                        type="button"
                        onClick={() => handleToggleSubject(sub)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-all ${
                          isOn
                            ? isCore
                              ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 border-zinc-900'
                              : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 border-emerald-300 dark:border-emerald-700'
                            : 'bg-zinc-50 dark:bg-zinc-900 text-zinc-400 border-zinc-200 dark:border-zinc-800'
                        }`}
                      >
                        {sub.name} {isCore ? '(CORE)' : isOn ? '✓' : '+'}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* =============================================================== */}
        {/* TAB 2: CANDIDATES & WAEC INDEX NUMBERS                          */}
        {/* =============================================================== */}
        {activeTab === 'candidates' && (
          <div className="space-y-4">
            <div className="glass-card p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold text-zinc-900 dark:text-white">
                    Basic 9 Candidates &amp; WAEC Index Numbers ({portalData.candidates.length})
                  </h2>
                  <p className="text-xs text-zinc-500 mt-0.5">
                    Import directly from your school&apos;s Basic 9 class roster or add candidates manually.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleSyncFromBasic9}
                  disabled={syncingBs9}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm disabled:opacity-50"
                >
                  {syncingBs9 ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                  1-Click Sync from Basic 9 Roster
                </button>
              </div>

              {/* WAEC Sequential Index Number Auto-Filler */}
              <div className="p-3.5 rounded-xl bg-indigo-50/60 dark:bg-indigo-950/20 border border-indigo-200/80 dark:border-indigo-900/50 flex flex-wrap items-end gap-2.5">
                <div className="flex-1 min-w-[160px]">
                  <label className="block text-[10px] font-bold uppercase text-indigo-800 dark:text-indigo-300 mb-1">
                    WAEC Centre Prefix (e.g. 0703070)
                  </label>
                  <input
                    type="text"
                    value={indexPrefix}
                    onChange={(e) => setIndexPrefix(e.target.value.replace(/\D/g, '').slice(0, 8))}
                    placeholder="0703070"
                    className="w-full px-3 py-1.5 rounded-lg border border-indigo-200 dark:border-indigo-800 bg-white dark:bg-[#09090b] text-xs font-mono font-bold"
                  />
                </div>
                <div className="w-24">
                  <label className="block text-[10px] font-bold uppercase text-indigo-800 dark:text-indigo-300 mb-1">
                    Start No.
                  </label>
                  <input
                    type="number"
                    min="1"
                    value={indexStart}
                    onChange={(e) => setIndexStart(e.target.value)}
                    className="w-full px-3 py-1.5 rounded-lg border border-indigo-200 dark:border-indigo-800 bg-white dark:bg-[#09090b] text-xs font-mono font-bold"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => handleAutoFillIndexNumbers(false)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold"
                >
                  <Hash className="w-3.5 h-3.5" />
                  Fill Missing Index Nos
                </button>
                <button
                  type="button"
                  onClick={() => handleAutoFillIndexNumbers(true)}
                  className="px-3 py-1.5 rounded-lg border border-indigo-300 dark:border-indigo-700 text-indigo-800 dark:text-indigo-300 text-xs font-bold hover:bg-indigo-100 dark:hover:bg-indigo-950/50"
                >
                  Re-Number All
                </button>
              </div>

              {/* Quick Manual Add Candidate */}
              <form onSubmit={handleAddCandidate} className="grid grid-cols-1 sm:grid-cols-12 gap-2 pt-1">
                <input
                  type="text"
                  value={newCandIndex}
                  onChange={(e) => setNewCandIndex(e.target.value)}
                  placeholder="Index No. (optional)"
                  className="sm:col-span-3 px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090b] text-xs font-mono"
                />
                <input
                  type="text"
                  value={newCandName}
                  onChange={(e) => setNewCandName(e.target.value)}
                  placeholder="Candidate Full Name..."
                  className="sm:col-span-5 px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090b] text-xs font-semibold"
                />
                <select
                  value={newCandGender}
                  onChange={(e) => setNewCandGender(e.target.value)}
                  className="sm:col-span-2 px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090b] text-xs font-bold"
                >
                  <option value="M">Male (M)</option>
                  <option value="F">Female (F)</option>
                </select>
                <button
                  type="submit"
                  className="sm:col-span-2 inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-xs font-bold"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  Add
                </button>
              </form>
            </div>

            {/* Candidate Table */}
            <div className="glass-card overflow-hidden">
              <div className="p-3 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2">
                <div className="relative flex-1 max-w-xs">
                  <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={candSearch}
                    onChange={(e) => setCandSearch(e.target.value)}
                    placeholder="Search name or index no..."
                    className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090b] text-xs"
                  />
                </div>
                {duplicateIndexNumbers.size > 0 && (
                  <span className="text-xs font-bold text-rose-600">
                    Duplicate Index Numbers detected!
                  </span>
                )}
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-zinc-100 dark:bg-zinc-900 text-zinc-500 uppercase font-bold border-b border-zinc-200 dark:border-zinc-800">
                    <tr>
                      <th className="px-3 py-2.5 w-10">#</th>
                      <th className="px-3 py-2.5 w-32">WAEC Index No.</th>
                      <th className="px-3 py-2.5">Candidate Name</th>
                      <th className="px-3 py-2.5 w-20">Sex</th>
                      <th className="px-3 py-2.5 w-44">Parent / Guardian</th>
                      <th className="px-3 py-2.5 w-32">Parent Phone</th>
                      <th className="px-3 py-2.5 w-28 text-center">Absent ({activeMock.title})</th>
                      <th className="px-3 py-2.5 w-12 text-center">Del</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                    {filteredCandidates.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="p-8 text-center text-zinc-400">
                          No candidates yet. Tap <strong>1-Click Sync from Basic 9 Roster</strong> above to import your BS. 9 learners instantly.
                        </td>
                      </tr>
                    ) : (
                      filteredCandidates.map((cand) => {
                        const isDupe = cand.indexNumber && duplicateIndexNumbers.has(String(cand.indexNumber).trim());
                        const isAbsent = Boolean(activeMock.candidateMeta?.[cand.sn]?.absent);
                        return (
                          <tr key={cand.sn} className="hover:bg-zinc-50 dark:hover:bg-zinc-900/40">
                            <td className="px-3 py-2 font-mono text-zinc-400">{cand.sn}</td>
                            <td className="px-3 py-2">
                              <input
                                type="text"
                                value={cand.indexNumber || ''}
                                onChange={(e) => handleCandidateFieldEdit(cand.sn, 'indexNumber', e.target.value)}
                                placeholder="0703070001"
                                className={`w-full px-2 py-1 rounded border text-xs font-mono ${
                                  isDupe
                                    ? 'border-rose-500 bg-rose-50 text-rose-700'
                                    : 'border-zinc-200 dark:border-zinc-800 bg-transparent'
                                }`}
                              />
                            </td>
                            <td className="px-3 py-2">
                              <input
                                type="text"
                                value={cand.name || ''}
                                onChange={(e) => handleCandidateFieldEdit(cand.sn, 'name', e.target.value.toUpperCase())}
                                className="w-full px-2 py-1 rounded border border-transparent hover:border-zinc-200 focus:border-indigo-400 bg-transparent font-bold text-zinc-900 dark:text-zinc-100"
                              />
                            </td>
                            <td className="px-3 py-2">
                              <select
                                value={cand.gender || 'M'}
                                onChange={(e) => handleCandidateFieldEdit(cand.sn, 'gender', e.target.value)}
                                className="px-2 py-1 rounded border border-zinc-200 dark:border-zinc-800 bg-transparent font-bold"
                              >
                                <option value="M">M</option>
                                <option value="F">F</option>
                              </select>
                            </td>
                            <td className="px-3 py-2">
                              <input
                                type="text"
                                value={cand.parentName || ''}
                                onChange={(e) => handleCandidateFieldEdit(cand.sn, 'parentName', e.target.value)}
                                placeholder="Parent/Guardian Name"
                                className="w-full px-2 py-1 rounded border border-zinc-200 dark:border-zinc-800 bg-transparent text-xs"
                              />
                            </td>
                            <td className="px-3 py-2">
                              <input
                                type="tel"
                                value={cand.parentPhone || ''}
                                onChange={(e) => handleCandidateFieldEdit(cand.sn, 'parentPhone', e.target.value)}
                                placeholder="024XXXXXXX"
                                className="w-full px-2 py-1 rounded border border-zinc-200 dark:border-zinc-800 bg-transparent font-mono"
                              />
                            </td>
                            <td className="px-3 py-2 text-center">
                              <button
                                type="button"
                                onClick={() => handleCandidateMockMetaChange(cand.sn, 'absent', !isAbsent)}
                                className={`px-2.5 py-1 rounded text-[11px] font-bold border ${
                                  isAbsent
                                    ? 'bg-rose-100 text-rose-700 border-rose-300'
                                    : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-500 border-zinc-200 dark:border-zinc-700'
                                }`}
                              >
                                {isAbsent ? 'ABSENT' : 'Present'}
                              </button>
                            </td>
                            <td className="px-3 py-2 text-center">
                              <button
                                type="button"
                                onClick={() => handleDeleteCandidate(cand.sn, cand.name)}
                                className="p-1 text-zinc-400 hover:text-rose-600"
                                title="Remove candidate"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* =============================================================== */}
        {/* TAB 3: MOCK SCORE ENTRY (100% OR PAPER 1 + PAPER 2 SPLIT)       */}
        {/* =============================================================== */}
        {activeTab === 'scores' && (
          <div className="space-y-4">
            {/* Subject Picker Strip + Entry Mode Quick Toggle */}
            <div className="glass-card p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-bold text-zinc-700 dark:text-zinc-200">
                  Select Subject for {activeMock.title} Score Entry:
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      handleUpdateActiveMockField(
                        'entryMode',
                        isSplitMode ? BECE_ENTRY_MODES.TOTAL_100 : BECE_ENTRY_MODES.SPLIT_40_60
                      )
                    }
                    className="px-2.5 py-1 rounded-lg text-[11px] font-bold border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300"
                  >
                    Mode: {isSplitMode ? 'Paper 1 (40) + Paper 2 (60)' : 'Single 100% Score'} (Click to Toggle)
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {activeSubjects.map((sub) => {
                  const sa = analysis.subjectAnalytics.find((s) => s.key === sub.key);
                  const isSel = activeSubKey === sub.key;
                  return (
                    <button
                      key={sub.key}
                      type="button"
                      onClick={() => setActiveSubKey(sub.key)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-all flex items-center gap-1.5 ${
                        isSel
                          ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                          : 'bg-zinc-50 dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 border-zinc-200 dark:border-zinc-800 hover:border-indigo-300'
                      }`}
                    >
                      <span>{sub.name}</span>
                      <span
                        className={`px-1.5 py-0.2 rounded text-[10px] tabular-nums ${
                          isSel
                            ? 'bg-white/20 text-white'
                            : sa?.enteredCount > 0
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                            : 'bg-zinc-200 dark:bg-zinc-800 text-zinc-500'
                        }`}
                      >
                        {sa?.enteredCount || 0}/{portalData.candidates.length}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Keyboard-Navigable Score Sheet */}
            <div className="glass-card overflow-hidden">
              <div className="px-4 py-2.5 bg-zinc-50 dark:bg-zinc-900/80 border-b border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-bold text-zinc-800 dark:text-zinc-100">
                  {activeSubjects.find((s) => s.key === activeSubKey)?.name || activeSubKey} — {activeMock.title}
                </span>
                <span className="text-[11px] text-zinc-500">
                  Tip: Press <strong>Enter</strong> to move down • Arrow keys to navigate • Leave blank if paper not yet written
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="gradebook-table w-full text-xs border-collapse">
                  <thead className="bg-zinc-100 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400 uppercase font-bold">
                    <tr>
                      <th className="px-2.5 py-2.5 w-10 text-center">S/N</th>
                      <th className="px-2.5 py-2.5 w-28 text-center">Index No.</th>
                      <th className="px-3 py-2.5 text-left">Candidate Name</th>
                      {isSplitMode ? (
                        <>
                          <th className="px-2 py-2.5 w-24 text-center">Paper 1 (40)</th>
                          <th className="px-2 py-2.5 w-24 text-center">Paper 2 (60)</th>
                          <th className="px-2 py-2.5 w-24 text-center">Total (100)</th>
                        </>
                      ) : (
                        <th className="px-2 py-2.5 w-28 text-center">Mock Score (100)</th>
                      )}
                      <th className="px-2 py-2.5 w-16 text-center">Grade</th>
                      <th className="px-2 py-2.5 w-16 text-center">Rank</th>
                      <th className="px-2.5 py-2.5 w-28 text-left">Remark</th>
                      <th className="px-2 py-2.5 w-16 text-center">ABS</th>
                    </tr>
                  </thead>
                  <tbody>
                    {analysis.candidatesBySn.length === 0 ? (
                      <tr>
                        <td colSpan={isSplitMode ? 10 : 8} className="p-8 text-center text-zinc-400">
                          Add or sync Basic 9 candidates first in the <strong>Candidates</strong> tab.
                        </td>
                      </tr>
                    ) : (
                      analysis.candidatesBySn.map((cand, rowIdx) => {
                        const rawCell = activeMock.scores?.[activeSubKey]?.[cand.sn];
                        const sInfo = cand.subjects[activeSubKey] || {};
                        const isActive = activeRowSn === cand.sn;
                        const isDisabled = cand.isAbsent || sInfo.isAbsent;
                        const p1Val =
                          typeof rawCell === 'object' && rawCell?.paper1 !== undefined && rawCell?.paper1 !== ''
                            ? rawCell.paper1
                            : '';
                        const p2Val =
                          typeof rawCell === 'object' && rawCell?.paper2 !== undefined && rawCell?.paper2 !== ''
                            ? rawCell.paper2
                            : '';
                        const singleVal =
                          typeof rawCell === 'object' && rawCell !== null
                            ? rawCell.score ?? ''
                            : rawCell ?? '';

                        return (
                          <tr
                            key={cand.sn}
                            data-row-active={isActive ? 'true' : 'false'}
                            onClick={() => setActiveRowSn(cand.sn)}
                          >
                            <td className="px-2 py-1.5 text-center font-mono text-zinc-500">{cand.sn}</td>
                            <td className="px-2 py-1.5 text-center font-mono text-[11px] text-zinc-600 dark:text-zinc-400">
                              {cand.indexNumber || '—'}
                            </td>
                            <td className="px-3 py-1.5 font-bold text-zinc-900 dark:text-zinc-100">
                              {cand.name}
                              {cand.isAbsent && (
                                <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 font-bold">
                                  ABSENT (ALL)
                                </span>
                              )}
                            </td>

                            {isSplitMode ? (
                              <>
                                <td className="px-1.5 py-1 text-center">
                                  <input
                                    ref={(el) => {
                                      scoreInputRefs.current[`${cand.sn}_paper1`] = el;
                                    }}
                                    type="text"
                                    inputMode="decimal"
                                    disabled={isDisabled}
                                    value={isDisabled ? '' : p1Val}
                                    onFocus={() => setActiveRowSn(cand.sn)}
                                    onChange={(e) => handleScoreCellChange(cand.sn, activeSubKey, 'paper1', e.target.value)}
                                    onKeyDown={(e) =>
                                      handleScoreKeyDown(e, rowIdx, 0, analysis.candidatesBySn, scoreGridCols)
                                    }
                                    placeholder={isDisabled ? 'ABS' : '—'}
                                    className="w-16 mx-auto text-center py-1 rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#09090b] font-bold text-sm focus:border-blue-500 outline-none disabled:opacity-40"
                                  />
                                </td>
                                <td className="px-1.5 py-1 text-center">
                                  <input
                                    ref={(el) => {
                                      scoreInputRefs.current[`${cand.sn}_paper2`] = el;
                                    }}
                                    type="text"
                                    inputMode="decimal"
                                    disabled={isDisabled}
                                    value={isDisabled ? '' : p2Val}
                                    onFocus={() => setActiveRowSn(cand.sn)}
                                    onChange={(e) => handleScoreCellChange(cand.sn, activeSubKey, 'paper2', e.target.value)}
                                    onKeyDown={(e) =>
                                      handleScoreKeyDown(e, rowIdx, 1, analysis.candidatesBySn, scoreGridCols)
                                    }
                                    placeholder={isDisabled ? 'ABS' : '—'}
                                    className="w-16 mx-auto text-center py-1 rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#09090b] font-bold text-sm focus:border-blue-500 outline-none disabled:opacity-40"
                                  />
                                </td>
                                <td className="px-2 py-1.5 text-center font-black tabular-nums">
                                  {sInfo.isEntered ? sInfo.score : sInfo.isAbsent ? 'ABS' : '—'}
                                </td>
                              </>
                            ) : (
                              <td className="px-1.5 py-1 text-center">
                                <input
                                  ref={(el) => {
                                    scoreInputRefs.current[`${cand.sn}_score`] = el;
                                  }}
                                  type="text"
                                  inputMode="decimal"
                                  disabled={isDisabled}
                                  value={isDisabled ? '' : singleVal}
                                  onFocus={() => setActiveRowSn(cand.sn)}
                                  onChange={(e) => handleScoreCellChange(cand.sn, activeSubKey, 'score', e.target.value)}
                                  onKeyDown={(e) =>
                                    handleScoreKeyDown(e, rowIdx, 0, analysis.candidatesBySn, scoreGridCols)
                                  }
                                  placeholder={isDisabled ? 'ABS' : '—'}
                                  className="w-20 mx-auto text-center py-1 rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#09090b] font-bold text-sm focus:border-blue-500 outline-none disabled:opacity-40"
                                />
                              </td>
                            )}

                            <td className="px-2 py-1.5 text-center font-black tabular-nums">
                              {sInfo.isEntered ? sInfo.grade : sInfo.isAbsent ? 'ABS' : '—'}
                            </td>
                            <td className="px-2 py-1.5 text-center font-semibold text-zinc-600 dark:text-zinc-400">
                              {sInfo.isEntered ? sInfo.rank : '—'}
                            </td>
                            <td className="px-2.5 py-1.5 font-medium text-zinc-700 dark:text-zinc-300">
                              {sInfo.remark || '—'}
                            </td>
                            <td className="px-2 py-1 text-center">
                              <button
                                type="button"
                                disabled={cand.isAbsent}
                                onClick={() => handleToggleSubjectAbsent(cand.sn, activeSubKey)}
                                className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                                  sInfo.isAbsent
                                    ? 'bg-rose-100 text-rose-700 border-rose-300'
                                    : 'bg-zinc-50 dark:bg-zinc-900 text-zinc-500 border-zinc-200 dark:border-zinc-700'
                                }`}
                              >
                                {sInfo.isAbsent ? 'ABS' : '—'}
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* =============================================================== */}
        {/* TAB 4: MASTER AGGREGATE BROADSHEET (RANKED BEST TO WORST)       */}
        {/* =============================================================== */}
        {activeTab === 'broadsheet' && (
          <div className="space-y-4">
            <div className="glass-card p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={bsSearch}
                    onChange={(e) => setBsSearch(e.target.value)}
                    placeholder="Filter candidate or index..."
                    className="pl-8 pr-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090b] text-xs"
                  />
                </div>
                <select
                  value={bsFilter}
                  onChange={(e) => setBsFilter(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090b] text-xs font-bold"
                >
                  <option value="ALL">All Standings ({analysis.rankedCandidates.length})</option>
                  <option value="PASS">GES Pass 6–30 ({analysis.overview.pass6to30Count})</option>
                  <option value="NEAR">Near-Pass 31–36 ({analysis.nearPassRescue.length})</option>
                  <option value="INTERVENE">Needs Intervention 31+</option>
                </select>
                <select
                  value={bsGender}
                  onChange={(e) => setBsGender(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090b] text-xs font-bold"
                >
                  <option value="ALL">All Sexes</option>
                  <option value="M">Boys (M)</option>
                  <option value="F">Girls (F)</option>
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleExportExcel}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  Export Excel (.xlsx)
                </button>
                <button
                  type="button"
                  disabled={isGeneratingPdf}
                  onClick={handleDownloadBroadsheetPdf}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-sm disabled:opacity-50"
                >
                  {isGeneratingPdf ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                  Save Master Sheet PDF
                </button>
              </div>
            </div>

            <div className="glass-card overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-[11px] border-collapse">
                  <thead className="bg-zinc-100 dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 uppercase font-bold border-b border-zinc-300 dark:border-zinc-700">
                    <tr>
                      <th className="px-2 py-2 text-center">Pos</th>
                      <th className="px-2 py-2 text-center">Index No.</th>
                      <th className="px-2.5 py-2 text-left min-w-[160px]">Candidate Name</th>
                      <th className="px-1.5 py-2 text-center">Sex</th>
                      {activeSubjects.map((sub) => (
                        <th key={sub.key} className="px-1.5 py-2 text-center whitespace-nowrap">
                          <div>{sub.short}</div>
                          <div className="text-[9px] font-normal text-zinc-500">{sub.group === 'CORE' ? 'Core' : 'Elec'}</div>
                        </th>
                      ))}
                      <th className="px-2 py-2 text-center">Total</th>
                      <th className="px-2 py-2 text-center">Avg%</th>
                      <th className="px-2 py-2 text-center">Agg</th>
                      <th className="px-2.5 py-2 text-left">Standing</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
                    {filteredBroadsheet.map((cand) => (
                      <tr
                        key={cand.sn}
                        className={
                          cand.isGesPass
                            ? 'bg-emerald-50/40 dark:bg-emerald-950/15'
                            : cand.isNearPass
                            ? 'bg-amber-50/40 dark:bg-amber-950/15'
                            : ''
                        }
                      >
                        <td className="px-2 py-1.5 text-center font-bold">{cand.position}</td>
                        <td className="px-2 py-1.5 text-center font-mono text-zinc-500">{cand.indexNumber || '—'}</td>
                        <td className="px-2.5 py-1.5 font-bold text-zinc-900 dark:text-zinc-100">{cand.name}</td>
                        <td className="px-1.5 py-1.5 text-center">{cand.gender || '—'}</td>
                        {activeSubjects.map((sub) => {
                          const s = cand.subjects[sub.key];
                          return (
                            <td
                              key={sub.key}
                              className={`px-1.5 py-1.5 text-center font-mono ${
                                s?.isBestSix ? 'font-bold text-zinc-900 dark:text-white' : 'text-zinc-500'
                              }`}
                            >
                              {s?.isEntered ? `${Math.round(s.score)}(${s.grade})` : s?.isAbsent ? 'ABS' : '—'}
                            </td>
                          );
                        })}
                        <td className="px-2 py-1.5 text-center font-bold tabular-nums">{cand.isSat ? cand.totalScore : '—'}</td>
                        <td className="px-2 py-1.5 text-center tabular-nums">{cand.isSat ? `${cand.meanAverage}%` : '—'}</td>
                        <td className="px-2 py-1.5 text-center font-black tabular-nums">{cand.aggregate ?? '—'}</td>
                        <td className="px-2.5 py-1.5">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              cand.isGesPass
                                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                                : cand.isNearPass
                                ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                                : 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300'
                            }`}
                          >
                            {cand.gesStanding}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-zinc-100 dark:bg-zinc-900 font-bold border-t-2 border-zinc-400 dark:border-zinc-700">
                    <tr>
                      <td colSpan={4} className="px-3 py-2 text-right uppercase">
                        Class Mean / Averages:
                      </td>
                      {analysis.subjectAnalytics.map((sa) => (
                        <td key={sa.key} className="px-1.5 py-2 text-center font-mono">
                          {sa.isWritten ? `${sa.meanScore}%` : '—'}
                        </td>
                      ))}
                      <td className="px-2 py-2 text-center font-mono">{analysis.overview.sat > 0 ? analysis.overview.meanTotal : '—'}</td>
                      <td className="px-2 py-2 text-center">-</td>
                      <td className="px-2 py-2 text-center font-black">{analysis.overview.meanAggregate ?? '—'}</td>
                      <td className="px-2.5 py-2 text-left">Mean Agg</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* =============================================================== */}
        {/* TAB 5: BECE ANALYTICS & GES DIRECTORATE STATISTICAL REPORT      */}
        {/* =============================================================== */}
        {activeTab === 'analytics' && (
          <div className="space-y-5">
            <div className="glass-card p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-zinc-900 dark:text-white">
                  {activeMock.title} — GES / WAEC BECE Statistical Analysis
                </h2>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Aggregate 6–30 Pass Rate, Gender Disaggregation, Subject Grade 1–9 Matrix, and Actionable Rescue Lists.
                </p>
              </div>
              <button
                type="button"
                disabled={isGeneratingPdf}
                onClick={handleDownloadAnalyticsPdf}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-sm disabled:opacity-50"
              >
                {isGeneratingPdf ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                Save GES Directorate Summary PDF
              </button>
            </div>

            {/* 1. Gender Disaggregation Table */}
            <div className="glass-card overflow-hidden">
              <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 font-bold text-xs uppercase tracking-wider text-zinc-700 dark:text-zinc-200">
                1. Gender-Disaggregated Pass Rate (GES Benchmark: Aggregate 6–30)
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead className="bg-zinc-100 dark:bg-zinc-900 text-zinc-500 uppercase font-bold">
                    <tr>
                      <th className="px-4 py-2 text-left">Group</th>
                      <th className="px-3 py-2 text-center">Roll</th>
                      <th className="px-3 py-2 text-center">Sat</th>
                      <th className="px-3 py-2 text-center">Abs</th>
                      <th className="px-3 py-2 text-center">Pass (6–30)</th>
                      <th className="px-3 py-2 text-center">Pass Rate %</th>
                      <th className="px-3 py-2 text-center">Quality (6–24)</th>
                      <th className="px-3 py-2 text-center">Mean Agg</th>
                      <th className="px-3 py-2 text-center">Maths 1–6%</th>
                      <th className="px-3 py-2 text-center">Science 1–6%</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                    {[
                      { label: 'Boys (Male)', data: analysis.genderBreakdown.M },
                      { label: 'Girls (Female)', data: analysis.genderBreakdown.F },
                      { label: 'TOTAL COHORT', data: analysis.genderBreakdown.total, bold: true },
                    ].map((row) => (
                      <tr key={row.label} className={row.bold ? 'bg-zinc-50 dark:bg-zinc-900/60 font-bold' : ''}>
                        <td className="px-4 py-2.5 font-bold">{row.label}</td>
                        <td className="px-3 py-2.5 text-center tabular-nums">{row.data.registered}</td>
                        <td className="px-3 py-2.5 text-center tabular-nums">{row.data.sat}</td>
                        <td className="px-3 py-2.5 text-center tabular-nums">{row.data.absent}</td>
                        <td className="px-3 py-2.5 text-center tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
                          {row.data.pass6to30Count}
                        </td>
                        <td className="px-3 py-2.5 text-center tabular-nums font-black text-emerald-700 dark:text-emerald-400">
                          {row.data.pass6to30Rate}%
                        </td>
                        <td className="px-3 py-2.5 text-center tabular-nums">{row.data.quality6to24Rate}%</td>
                        <td className="px-3 py-2.5 text-center tabular-nums font-bold">{row.data.meanAggregate ?? '—'}</td>
                        <td className="px-3 py-2.5 text-center tabular-nums">
                          {row.data.mathsPassRate !== null ? `${row.data.mathsPassRate}%` : '—'}
                        </td>
                        <td className="px-3 py-2.5 text-center tabular-nums">
                          {row.data.sciencePassRate !== null ? `${row.data.sciencePassRate}%` : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* 2. 6-Tier BECE Aggregate Band Breakdown */}
            <div className="glass-card p-4 space-y-3">
              <div className="font-bold text-xs uppercase tracking-wider text-zinc-700 dark:text-zinc-200">
                2. Aggregate Band Distribution &amp; CSSPS Placement Readiness
              </div>
              <div className="space-y-2.5">
                {analysis.bandDistribution.map((band) => (
                  <div key={band.id} className="space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-bold text-zinc-800 dark:text-zinc-100">
                        {band.label}{' '}
                        <span className="font-normal text-zinc-500">— {band.csspsHint}</span>
                      </span>
                      <span className="font-mono font-bold tabular-nums text-zinc-700 dark:text-zinc-300">
                        {band.count} ({band.percent}%) · M:{band.boys} F:{band.girls}
                      </span>
                    </div>
                    <div className="w-full h-2.5 rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          band.min <= 15
                            ? 'bg-emerald-600'
                            : band.min <= 24
                            ? 'bg-blue-600'
                            : band.min <= 30
                            ? 'bg-sky-500'
                            : band.min <= 36
                            ? 'bg-amber-500'
                            : 'bg-rose-500'
                        }`}
                        style={{ width: `${Math.min(100, band.percent)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* 3. Subject Grade 1–9 Matrix */}
            <div className="glass-card overflow-hidden">
              <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 font-bold text-xs uppercase tracking-wider text-zinc-700 dark:text-zinc-200">
                3. Subject-by-Subject Grade (1–9) Distribution Matrix
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead className="bg-zinc-100 dark:bg-zinc-900 text-zinc-500 uppercase font-bold">
                    <tr>
                      <th className="px-3 py-2 text-left">Subject</th>
                      <th className="px-2 py-2 text-center">Sat</th>
                      {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((g) => (
                        <th key={g} className="px-1.5 py-2 text-center">Gr {g}</th>
                      ))}
                      {isSplitMode && (
                        <>
                          <th className="px-2 py-2 text-center">P1 Mean</th>
                          <th className="px-2 py-2 text-center">P2 Mean</th>
                        </>
                      )}
                      <th className="px-2 py-2 text-center">Mean %</th>
                      <th className="px-2 py-2 text-center text-emerald-700 dark:text-emerald-400">Pass (1–6)</th>
                      <th className="px-2 py-2 text-center text-rose-700 dark:text-rose-400">Fail (7–9)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                    {analysis.subjectAnalytics.map((sa) => (
                      <tr key={sa.key}>
                        <td className="px-3 py-2 font-bold">
                          {sa.name}{' '}
                          <span className="text-[10px] font-semibold text-zinc-400">({sa.group})</span>
                        </td>
                        <td className="px-2 py-2 text-center tabular-nums">{sa.enteredCount}</td>
                        {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((g) => (
                          <td
                            key={g}
                            className={`px-1.5 py-2 text-center tabular-nums ${
                              sa.gradeCounts[g] > 0 ? 'font-bold text-zinc-900 dark:text-zinc-100' : 'text-zinc-300 dark:text-zinc-700'
                            }`}
                          >
                            {sa.gradeCounts[g]}
                          </td>
                        ))}
                        {isSplitMode && (
                          <>
                            <td className="px-2 py-2 text-center tabular-nums">{sa.paper1Mean !== null ? `${sa.paper1Mean}/40` : '—'}</td>
                            <td className="px-2 py-2 text-center tabular-nums">{sa.paper2Mean !== null ? `${sa.paper2Mean}/60` : '—'}</td>
                          </>
                        )}
                        <td className="px-2 py-2 text-center font-bold tabular-nums">{sa.isWritten ? `${sa.meanScore}%` : '—'}</td>
                        <td className="px-2 py-2 text-center font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                          {sa.isWritten ? `${sa.passRate}%` : '—'}
                        </td>
                        <td className="px-2 py-2 text-center font-bold text-rose-600 dark:text-rose-400 tabular-nums">
                          {sa.isWritten ? `${sa.failRate}%` : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* 4. Priority Near-Pass Rescue Cohort & Core Drag Detector */}
            <div className="grid lg:grid-cols-2 gap-4">
              <div className="glass-card p-4 space-y-3">
                <div className="flex items-center gap-2 font-bold text-xs uppercase tracking-wider text-amber-700 dark:text-amber-400">
                  <Target className="w-4 h-4" />
                  Near-Pass Rescue Cohort (Agg 31–36) — {analysis.nearPassRescue.length} Candidates
                </div>
                {analysis.nearPassRescue.length === 0 ? (
                  <p className="text-xs text-zinc-500">No candidates currently sit in the 31–36 borderline zone.</p>
                ) : (
                  <div className="divide-y divide-zinc-100 dark:divide-zinc-800 max-h-72 overflow-y-auto">
                    {analysis.nearPassRescue.map((c) => (
                      <div key={c.sn} className="py-2 flex items-start justify-between gap-2 text-xs">
                        <div>
                          <div className="font-bold text-zinc-900 dark:text-white">
                            {c.name}{' '}
                            <span className="font-mono text-[10px] text-zinc-400">{c.indexNumber}</span>
                          </div>
                          <div className="text-[11px] text-zinc-600 dark:text-zinc-400 mt-0.5">{c.actionTip}</div>
                        </div>
                        <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-black shrink-0">
                          Agg {c.aggregate}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="glass-card p-4 space-y-3">
                <div className="flex items-center gap-2 font-bold text-xs uppercase tracking-wider text-rose-700 dark:text-rose-400">
                  <ShieldAlert className="w-4 h-4" />
                  Core Subject Drag Alert — {analysis.coreDragCandidates.length} Candidates
                </div>
                <p className="text-[11px] text-zinc-500">
                  Candidates scoring strong Electives (Gr 1–4) whose BECE Aggregate is being pulled down by weak Core subjects (Gr 7–9).
                </p>
                {analysis.coreDragCandidates.length === 0 ? (
                  <p className="text-xs text-zinc-500">No core-drag alerts triggered for this mock.</p>
                ) : (
                  <div className="divide-y divide-zinc-100 dark:divide-zinc-800 max-h-72 overflow-y-auto">
                    {analysis.coreDragCandidates.slice(0, 15).map((c) => (
                      <div key={c.sn} className="py-2 flex items-start justify-between gap-2 text-xs">
                        <div>
                          <div className="font-bold text-zinc-900 dark:text-white">{c.name}</div>
                          <div className="text-[11px] text-rose-600 dark:text-rose-400">
                            Weak Cores: {c.weakCores.join(', ')}
                          </div>
                          <div className="text-[10px] text-emerald-700 dark:text-emerald-400">
                            Strong Electives: {c.bestElectives.join(', ')}
                          </div>
                        </div>
                        <span className="px-2 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 font-black shrink-0">
                          Agg {c.aggregate}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* =============================================================== */}
        {/* TAB 6: CANDIDATE MOCK REPORT CARDS + VERIFIED SAVE AS PDF       */}
        {/* =============================================================== */}
        {activeTab === 'reports' && (
          <div className="space-y-4">
            <div className="glass-card p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  disabled={activeReportIndex <= 0}
                  onClick={() => setSelectedReportSn(analysis.rankedCandidates[activeReportIndex - 1]?.sn)}
                  className="p-2 rounded-lg border border-zinc-200 dark:border-zinc-700 disabled:opacity-35"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <select
                  value={activeReportCandidate?.sn || ''}
                  onChange={(e) => setSelectedReportSn(Number(e.target.value))}
                  className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-[#09090b] text-xs font-bold min-w-[230px]"
                >
                  {analysis.rankedCandidates.map((c) => (
                    <option key={c.sn} value={c.sn}>
                      {c.position} — {c.name} (Agg {c.aggregate ?? '—'})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={activeReportIndex < 0 || activeReportIndex >= analysis.rankedCandidates.length - 1}
                  onClick={() => setSelectedReportSn(analysis.rankedCandidates[activeReportIndex + 1]?.sn)}
                  className="p-2 rounded-lg border border-zinc-200 dark:border-zinc-700 disabled:opacity-35"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>

              <button
                type="button"
                disabled={analysis.rankedCandidates.length === 0 || isGeneratingPdf}
                onClick={() => setPdfModalOpen(true)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-sm disabled:opacity-50"
              >
                <Download className="w-4 h-4" />
                Save Mock Reports as PDF
              </button>
            </div>

            {activeReportCandidate && (
              <>
                {/* Quick Inline Remarks & Attendance Editor for Active Candidate */}
                <div className="glass-card p-4 grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-zinc-500 mb-1">
                      Attendance (out of {activeMock.timesOpen || DEFAULT_TIMES_OPEN})
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={activeReportCandidate.attendance || ''}
                      onChange={(e) =>
                        handleCandidateMockMetaChange(activeReportCandidate.sn, 'attendance', e.target.value.replace(/[^\d]/g, ''))
                      }
                      placeholder="Leave blank/0 for pen entry"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090b] text-xs font-semibold"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-zinc-500 mb-1">Conduct</label>
                    <select
                      value={activeReportCandidate.conduct || ''}
                      onChange={(e) => handleCandidateMockMetaChange(activeReportCandidate.sn, 'conduct', e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090b] text-xs font-semibold"
                    >
                      <option value="">Select conduct...</option>
                      {DEFAULT_CONDUCT.map((opt) => (
                        <option key={opt} value={opt}>{opt}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-zinc-500 mb-1">Interest</label>
                    <select
                      value={activeReportCandidate.interest || ''}
                      onChange={(e) => handleCandidateMockMetaChange(activeReportCandidate.sn, 'interest', e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090b] text-xs font-semibold"
                    >
                      <option value="">Select interest...</option>
                      {DEFAULT_INTEREST.map((opt) => (
                        <option key={opt} value={opt}>{opt}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-zinc-500 mb-1">Teacher&apos;s Remarks</label>
                    <select
                      value={activeReportCandidate.remarks || ''}
                      onChange={(e) => handleCandidateMockMetaChange(activeReportCandidate.sn, 'remarks', e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090b] text-xs font-semibold"
                    >
                      <option value="">Select remark...</option>
                      {DEFAULT_REMARKS.map((opt) => (
                        <option key={opt} value={opt}>{opt}</option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Live 1-Page Executive Mock Report Card Preview */}
                <div className="bg-white text-black max-w-[820px] mx-auto p-6 sm:p-8 border border-zinc-300 shadow-lg rounded-sm space-y-5">
                  <div className="relative text-center border-b-2 border-black pb-3 px-16 min-h-[72px] flex flex-col justify-center">
                    <img
                      src={GHANA_COA_DATA_URI}
                      alt="Ghana Coat of Arms"
                      className="absolute left-0 top-0 w-16 h-16 object-contain"
                    />
                    {(institution?.schoolCrestUrl || portalData.metadata?.schoolCrestUrl) && (
                      <SchoolCrestImage
                        src={institution?.schoolCrestUrl || portalData.metadata?.schoolCrestUrl}
                        alt="School Crest"
                        className="absolute right-0 top-0 w-16 h-16 object-contain"
                      />
                    )}
                    <div className="text-xs font-bold uppercase tracking-wider">GHANA EDUCATION SERVICE</div>
                    {portalData.metadata?.district && (
                      <div className="text-[11px] font-bold uppercase text-zinc-700">{portalData.metadata.district}</div>
                    )}
                    <div className="text-lg font-black uppercase tracking-wide">
                      {institution?.schoolName || portalData.metadata?.schoolName}
                    </div>
                    <div className="text-xs font-extrabold uppercase tracking-widest mt-1">
                      BASIC 9 MOCK EXAMINATION REPORT CARD — {activeMock.title}
                    </div>
                  </div>

                  {/* Bio Grid */}
                  <div className="grid sm:grid-cols-2 gap-x-8 gap-y-2 text-xs">
                    {[
                      ['LEARNER NAME:', activeReportCandidate.name, 'CLASS POSITION:', activeReportCandidate.position],
                      ['INDEX NUMBER:', activeReportCandidate.indexNumber || '—', 'NO. ON ROLL:', analysis.overview.registered],
                      ['CLASS / LEVEL:', 'Basic 9', 'ACADEMIC YEAR:', portalData.metadata?.academicYear || '2026/2027'],
                      ['MOCK DATE:', formatUiDate(activeMock.examDate), 'NEXT MOCK / TERM:', formatUiDate(activeMock.nextMockDate)],
                    ].map(([ll, lv, rl, rv], i) => (
                      <React.Fragment key={i}>
                        <div className="flex gap-2 items-baseline">
                          <span className="font-bold w-28 shrink-0">{ll}</span>
                          <span className="font-bold border-b border-zinc-400 flex-1 pb-0.5">{lv}</span>
                        </div>
                        <div className="flex gap-2 items-baseline">
                          <span className="font-bold w-32 shrink-0">{rl}</span>
                          <span className="font-bold border-b border-zinc-400 flex-1 pb-0.5">{rv}</span>
                        </div>
                      </React.Fragment>
                    ))}
                  </div>

                  {/* 3 Hero KPI Cards */}
                  <div className="grid sm:grid-cols-3 gap-3">
                    <div className="rounded-lg border-2 border-black bg-zinc-50 p-3 text-center">
                      <div className="text-[10px] font-bold uppercase text-zinc-600">BECE Aggregate (Best 6)</div>
                      <div className="text-2xl font-black mt-0.5">{activeReportCandidate.aggregate ?? '—'}</div>
                      <div className="text-[10px] text-zinc-600">
                        {activeReportCandidate.coreSum !== null
                          ? `4 Core (${activeReportCandidate.coreSum}) + Best 2 Elec (${activeReportCandidate.bestTwoSum})`
                          : 'Pending marks'}
                      </div>
                    </div>
                    <div className="rounded-lg border border-zinc-400 p-3 text-center">
                      <div className="text-[10px] font-bold uppercase text-zinc-600">Overall Mock Score</div>
                      <div className="text-xl font-black mt-0.5">
                        {activeReportCandidate.isSat ? activeReportCandidate.totalScore : '—'}{' '}
                        <span className="text-sm font-normal text-zinc-500">/ {activeReportCandidate.maxPossibleTotal}</span>
                      </div>
                      <div className="text-[10px] text-zinc-600">Mean Average: {activeReportCandidate.meanAverage}%</div>
                    </div>
                    <div className="rounded-lg border border-zinc-400 p-3 text-center">
                      <div className="text-[10px] font-bold uppercase text-zinc-600">BECE Standing</div>
                      <div className="text-lg font-black mt-1">{activeReportCandidate.gesStanding}</div>
                      <div className="text-[10px] text-zinc-600">
                        {isSplitMode ? 'Paper 1 (40%) + Paper 2 (60%)' : '100% Mock Assessment'}
                      </div>
                    </div>
                  </div>

                  {/* Subjects Table */}
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs border-collapse border-[1.5px] border-black">
                      <thead className="bg-zinc-100 font-bold uppercase text-[11px]">
                        <tr>
                          <th className="border border-black px-2 py-1.5 text-left">Subject</th>
                          <th className="border border-black px-2 py-1.5 text-center">Group</th>
                          <th className="border border-black px-2 py-1.5 text-center">Mock Score (100%)</th>
                          <th className="border border-black px-2 py-1.5 text-center">Grade</th>
                          <th className="border border-black px-2 py-1.5 text-center">Rank</th>
                          <th className="border border-black px-2 py-1.5 text-left">Remark</th>
                        </tr>
                      </thead>
                      <tbody>
                        {activeSubjects.map((sub) => {
                          const s = activeReportCandidate.subjects[sub.key] || {};
                          return (
                            <tr key={sub.key} className={s.isBestSix ? 'bg-zinc-50/70' : ''}>
                              <td className="border border-black px-2 py-1.5 font-bold">
                                {sub.name}{s.isBestSix ? ' *' : ''}
                              </td>
                              <td className="border border-black px-2 py-1.5 text-center text-[10px] font-semibold">
                                {s.displayGroup || sub.group}
                              </td>
                              <td className="border border-black px-2 py-1.5 text-center font-bold tabular-nums">
                                {s.isEntered ? s.score : s.isAbsent ? 'ABS' : '—'}
                              </td>
                              <td className="border border-black px-2 py-1.5 text-center font-black">
                                {s.isEntered ? s.grade : s.isAbsent ? 'ABS' : '—'}
                              </td>
                              <td className="border border-black px-2 py-1.5 text-center">
                                {s.isEntered ? s.rank : '—'}
                              </td>
                              <td className="border border-black px-2 py-1.5">
                                {s.isEntered ? s.remark : s.isAbsent ? 'Absent' : 'Not Sat'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    <p className="text-[10px] italic text-zinc-600 mt-1.5">
                      * Subjects marked with an asterisk (4 Core + Best 2 Electives) form the learner&apos;s BECE Aggregate ({activeReportCandidate.aggregate ?? '—'}). {analysis.gradingPreset.shortDesc}.
                    </p>
                  </div>

                  {/* Advisory Box */}
                  <div className="rounded border border-zinc-400 bg-zinc-50 p-3 text-xs space-y-1">
                    <div className="font-bold uppercase text-[11px]">BECE Readiness Advisory for Parent/Guardian:</div>
                    <p className="leading-relaxed text-zinc-800">{activeReportCandidate.advisoryText}</p>
                  </div>

                  {/* Signatures */}
                  <div className="grid grid-cols-2 gap-12 pt-8 text-center text-xs uppercase font-bold">
                    <div>
                      <div className="border-t border-black pt-1.5">Class Teacher&apos;s Signature</div>
                      {portalData.metadata?.coordinatorName && (
                        <div className="text-[11px] mt-0.5">{portalData.metadata.coordinatorName}</div>
                      )}
                    </div>
                    <div>
                      <div className="border-t border-black pt-1.5">Headmaster&apos;s Signature &amp; Stamp</div>
                      {headTeacherDisplay && <div className="text-[11px] mt-0.5">{headTeacherDisplay}</div>}
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {/* =============================================================== */}
        {/* TAB 7: MULTI-MOCK PROGRESSION TRENDS & PARENT MOCK SMS          */}
        {/* =============================================================== */}
        {activeTab === 'trends_sms' && (
          <div className="space-y-5">
            {/* Multi-Mock Progression */}
            <div className="glass-card p-5 space-y-4">
              <div>
                <h2 className="text-sm font-bold text-zinc-900 dark:text-white flex items-center gap-2">
                  <TrendingUp className="w-4 h-4 text-emerald-600" />
                  Mock-to-Mock Cohort Progression ({progression.mockSeries.length} Mock{progression.mockSeries.length === 1 ? '' : 's'})
                </h2>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Track how your Basic 9 cohort&apos;s Aggregate 6–30 Pass Rate and Mean Aggregate evolve across mocks.
                </p>
              </div>

              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {progression.mockSeries.map((ms) => (
                  <div key={ms.id} className="p-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-black text-indigo-700 dark:text-indigo-400">{ms.title}</span>
                      <span className="text-[10px] text-zinc-400">{formatUiDate(ms.examDate)}</span>
                    </div>
                    <div className="text-xl font-black text-emerald-700 dark:text-emerald-400 tabular-nums">
                      {ms.pass6to30Rate}% Pass
                    </div>
                    <div className="text-[11px] text-zinc-500 tabular-nums">
                      Mean Agg: <strong>{ms.meanAggregate ?? '—'}</strong> • Sat: {ms.sat}
                    </div>
                    <div className="text-[10px] text-zinc-500 tabular-nums">
                      Boys: {ms.boysPassRate}% • Girls: {ms.girlsPassRate}%
                    </div>
                  </div>
                ))}
              </div>

              {progression.orderedMocks.length >= 2 && (
                <div className="overflow-x-auto border border-zinc-200 dark:border-zinc-800 rounded-xl">
                  <table className="w-full text-xs border-collapse">
                    <thead className="bg-zinc-100 dark:bg-zinc-900 text-zinc-500 uppercase font-bold">
                      <tr>
                        <th className="px-3 py-2 text-left">Candidate</th>
                        {progression.orderedMocks.map((m) => (
                          <th key={m.id} className="px-2 py-2 text-center">{m.title}</th>
                        ))}
                        <th className="px-3 py-2 text-center">Change</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                      {progression.candidateTrajectories.map((t) => (
                        <tr key={t.sn}>
                          <td className="px-3 py-2 font-bold">{t.name}</td>
                          {t.history.map((h) => (
                            <td key={h.mockId} className="px-2 py-2 text-center font-mono">
                              {h.isSat && h.aggregate !== null ? h.aggregate : '—'}
                            </td>
                          ))}
                          <td className="px-3 py-2 text-center font-bold">
                            {t.deltaFromFirst === null ? (
                              '—'
                            ) : t.deltaFromFirst < 0 ? (
                              <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                                <TrendingUp className="w-3.5 h-3.5" /> {t.deltaFromFirst} Improved
                              </span>
                            ) : t.deltaFromFirst > 0 ? (
                              <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400">
                                <TrendingDown className="w-3.5 h-3.5" /> +{t.deltaFromFirst} Declined
                              </span>
                            ) : (
                              <span className="text-zinc-500">0 Steady</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Parent Mock SMS Center */}
            <div className="glass-card p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-zinc-900 dark:text-white flex items-center gap-2">
                    <MessageSquare className="w-4 h-4 text-emerald-600" />
                    Send {activeMock.title} BECE Results SMS to Parents
                  </h2>
                  <p className="text-xs text-zinc-500 mt-0.5">
                    Uses your school&apos;s active mNotify SMS package ({schoolSmsSummary?.creditsRemaining ?? 0} credits left).
                  </p>
                </div>
                <span className="text-xs font-bold text-zinc-600 dark:text-zinc-300">
                  {smsEligible.length} / {analysis.rankedCandidates.length} parents have valid phone numbers
                </span>
              </div>

              <div className="grid lg:grid-cols-12 gap-4">
                <div className="lg:col-span-7 space-y-3">
                  <textarea
                    rows={3}
                    value={smsTemplate}
                    onChange={(e) => setSmsTemplate(e.target.value)}
                    className="w-full p-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090b] text-xs font-medium"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {['{parent_name}', '{student_name}', '{term}', '{aggregate}', '{standing}', '{total_score}', '{position}', '{report_link}', '{school_name}'].map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        onClick={() => setSmsTemplate((prev) => `${prev} ${chip}`)}
                        className="px-2 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-[10px] font-mono text-zinc-600 dark:text-zinc-300"
                      >
                        +{chip}
                      </button>
                    ))}
                  </div>

                  <div className="p-3 rounded-lg bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200 dark:border-zinc-800 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-zinc-500 font-bold">
                      <span>LIVE PREVIEW ({formatSmsName(smsPreviewCandidate?.name || 'Candidate')})</span>
                      <span className="font-mono">
                        {smsPreviewRendered.length} chars ({Math.max(1, calculateSmsUnits(smsPreviewRendered))} SMS unit)
                      </span>
                    </div>
                    <p className="text-xs text-zinc-800 dark:text-zinc-200 leading-relaxed">{smsPreviewRendered}</p>
                  </div>

                  <button
                    type="button"
                    disabled={isSendingSms || smsSelectedSns.length === 0}
                    onClick={handleSendMockSms}
                    className="w-full py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-2"
                  >
                    {isSendingSms ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                    {isSendingSms ? 'Sending Mock Results SMS...' : `Send ${activeMock.title} Results SMS (${smsSelectedSns.length} Parents)`}
                  </button>
                </div>

                <div className="lg:col-span-5 border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-hidden max-h-72 flex flex-col">
                  <div className="px-3 py-2 bg-zinc-50 dark:bg-zinc-900 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between text-xs font-bold">
                    <span>Recipients ({smsSelectedSns.length}/{smsEligible.length})</span>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => setSmsSelectedSns(smsEligible.map((c) => c.sn))}
                        className="px-2 py-0.5 rounded bg-zinc-200 dark:bg-zinc-800 text-[10px]"
                      >
                        All
                      </button>
                      <button
                        type="button"
                        onClick={() => setSmsSelectedSns([])}
                        className="px-2 py-0.5 rounded bg-zinc-200 dark:bg-zinc-800 text-[10px]"
                      >
                        Clear
                      </button>
                    </div>
                  </div>
                  <div className="divide-y divide-zinc-100 dark:divide-zinc-800 overflow-y-auto">
                    {smsEligible.length === 0 ? (
                      <div className="p-4 text-center text-xs text-zinc-400">
                        Sync from Basic 9 or enter parent phone numbers in the Candidates tab.
                      </div>
                    ) : (
                      smsEligible.map((c) => {
                        const checked = smsSelectedSns.includes(c.sn);
                        return (
                          <div
                            key={c.sn}
                            onClick={() => {
                              setSmsPreviewSn(c.sn);
                              setSmsSelectedSns((prev) =>
                                prev.includes(c.sn) ? prev.filter((x) => x !== c.sn) : [...prev, c.sn]
                              );
                            }}
                            className={`px-3 py-2 flex items-center justify-between gap-2 text-xs cursor-pointer ${
                              checked ? 'bg-emerald-50/50 dark:bg-emerald-950/20' : ''
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="font-bold truncate">{c.name}</div>
                              <div className="text-[10px] text-zinc-500">
                                Agg {c.aggregate ?? '—'} ({c.gesStanding}) • {c.parentPhone}
                              </div>
                            </div>
                            <CheckCircle2
                              className={`w-4 h-4 shrink-0 ${checked ? 'text-emerald-600' : 'text-zinc-300'}`}
                            />
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Download Verification Modal for Candidate Report Cards PDF */}
      {pdfModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-zinc-950/50 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => !isGeneratingPdf && setPdfModalOpen(false)}
        >
          <div
            className="bg-white dark:bg-[#0c0c0f] w-full max-w-md rounded-2xl border border-zinc-200 dark:border-zinc-800 shadow-2xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-zinc-900 dark:text-white">
                  Save Basic 9 Mock Report Cards as PDF
                </h3>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Confirm your selection before downloading to avoid accidental duplicate downloads.
                </p>
              </div>
              <button
                type="button"
                disabled={isGeneratingPdf}
                onClick={() => setPdfModalOpen(false)}
                className="p-1 text-zinc-400 hover:text-zinc-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setPdfScope('all')}
                className={`p-3 rounded-xl border text-left ${
                  pdfScope === 'all'
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-zinc-50 dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800'
                }`}
              >
                <div className="text-xs font-bold">All Candidates</div>
                <div className={`text-[11px] mt-0.5 ${pdfScope === 'all' ? 'text-indigo-100' : 'text-zinc-500'}`}>
                  {analysis.rankedCandidates.length} A4 pages (1 per learner)
                </div>
              </button>
              <button
                type="button"
                onClick={() => setPdfScope('single')}
                className={`p-3 rounded-xl border text-left ${
                  pdfScope === 'single'
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-zinc-50 dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800'
                }`}
              >
                <div className="text-xs font-bold">Current Candidate</div>
                <div className={`text-[11px] mt-0.5 truncate ${pdfScope === 'single' ? 'text-indigo-100' : 'text-zinc-500'}`}>
                  {activeReportCandidate?.name || '1 page'}
                </div>
              </button>
            </div>

            <div className="rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-3 text-xs space-y-1">
              <div className="flex justify-between">
                <span className="text-zinc-500">Mock Exam:</span>
                <span className="font-bold">{activeMock.title}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-500">Total Pages:</span>
                <span className="font-bold">
                  {pdfScope === 'single' ? 1 : analysis.rankedCandidates.length} A4 Portrait page(s)
                </span>
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={isGeneratingPdf}
                onClick={() => setPdfModalOpen(false)}
                className="px-4 py-2 rounded-lg text-xs font-bold bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isGeneratingPdf}
                onClick={handleConfirmReportPdfDownload}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-50"
              >
                {isGeneratingPdf ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                {isGeneratingPdf ? 'Generating PDF...' : 'Confirm & Download PDF'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Headmaster-Only Delete Mock Confirmation Modal */}
      {canDeleteMock && deleteMockTarget && (() => {
        const stats = countMockEnteredScores(deleteMockTarget);
        const hasScores = stats.totalCells > 0;
        return (
          <div
            className="fixed inset-0 z-50 bg-zinc-950/50 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => !deletingMock && setDeleteMockTarget(null)}
          >
            <div
              className="bg-white dark:bg-[#0c0c0f] w-full max-w-md rounded-2xl border border-zinc-200 dark:border-zinc-800 shadow-2xl p-5 space-y-4"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                    <Trash2 className="w-4.5 h-4.5" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-zinc-900 dark:text-white">
                      Delete {deleteMockTarget.title || 'Mock'}?
                    </h3>
                    <p className="text-xs text-zinc-500 mt-0.5">
                      Headmaster action • Permanent cloud removal
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={deletingMock}
                  onClick={() => setDeleteMockTarget(null)}
                  className="p-1 text-zinc-400 hover:text-zinc-600"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {hasScores ? (
                <div className="rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/60 p-3 text-xs text-rose-800 dark:text-rose-200 space-y-1">
                  <div className="font-bold flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
                    Warning: Entered scores will be lost!
                  </div>
                  <p className="leading-relaxed">
                    <strong>{deleteMockTarget.title}</strong> currently has{' '}
                    <strong>{stats.totalCells} entered score(s)</strong> across{' '}
                    <strong>{stats.candidatesWithScores} candidate(s)</strong>. Deleting it will permanently remove all scores, attendance, and remarks recorded for this mock. Candidates on the roster will remain safe.
                  </p>
                </div>
              ) : (
                <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/60 p-3 text-xs text-emerald-800 dark:text-emerald-200 space-y-1">
                  <div className="font-bold flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                    Safe to delete (0 scores entered)
                  </div>
                  <p className="leading-relaxed">
                    <strong>{deleteMockTarget.title}</strong> has no scores entered yet. Deleting it will cleanly remove it from the mock list without affecting your other mocks or Basic 9 candidates.
                  </p>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={deletingMock}
                  onClick={() => setDeleteMockTarget(null)}
                  className="px-4 py-2 rounded-lg text-xs font-bold bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={deletingMock}
                  onClick={handleConfirmDeleteMock}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white disabled:opacity-50 shadow-sm"
                >
                  {deletingMock ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                  {deletingMock ? 'Deleting...' : 'Delete Permanently'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Year-End Archive Cohort Modal */}
      {archiveModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-zinc-950/50 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => !archiving && setArchiveModalOpen(false)}
        >
          <div
            className="bg-white dark:bg-[#0c0c0f] w-full max-w-md rounded-2xl border border-zinc-200 dark:border-zinc-800 shadow-2xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-bold text-zinc-900 dark:text-white">
              Archive {portalData.metadata?.academicYear} BECE Mock Cohort
            </h3>
            <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
              This safely archives all mocks ({orderedMocks.map((m) => m.title).join(', ')}) and pass statistics into Data Archives, then prepares a clean Basic 9 Mock workspace for the incoming academic year.
            </p>
            <div>
              <label className="block text-[11px] font-bold uppercase text-zinc-500 mb-1">
                New Academic Year
              </label>
              <input
                type="text"
                value={nextAcademicYear}
                onChange={(e) => setNextAcademicYear(e.target.value)}
                placeholder="2027/2028"
                className="w-full px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090b] text-sm font-bold"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={archiving}
                onClick={() => setArchiveModalOpen(false)}
                className="px-4 py-2 rounded-lg text-xs font-bold bg-zinc-100 dark:bg-zinc-800"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={archiving}
                onClick={handleArchiveMockCohort}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50"
              >
                {archiving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Archive className="w-3.5 h-3.5" />}
                Archive &amp; Start New Year
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
