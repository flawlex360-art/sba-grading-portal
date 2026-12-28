import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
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
  Printer,
  RefreshCw,
  Search,
  Share2,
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
import { isTermSelectable, getOrderedTermOptions } from '../utils/rolloverHelpers';
import {
  BECE_ALL_SUBJECTS,
  BECE_DEFAULT_SUBJECTS,
  BECE_ENTRY_MODES,
  BECE_GRADING_PRESETS,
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
  printMockBroadsheet,
  printMockReportCards,
} from '../utils/beceMockPdfGenerator';
import { exportMockAnalysisToExcel } from '../utils/beceMockExcelExport';
import {
  DEFAULT_CONDUCT,
  DEFAULT_INTEREST,
  DEFAULT_REMARKS,
} from '../constants/dropList';
import {
  DEFAULT_TIMES_OPEN,
  formatReportAttendanceValue,
  resolveHeadTeacherName,
} from '../utils/parentReportHelpers';
import { cleanupExpiredParentReportsInDoc } from '../utils/schoolDataHandlers';
import { GHANA_COA_DATA_URI } from '../utils/logoAsset';
import SchoolCrestImage from './SchoolCrestImage';
import Basic9ParentsSmsTab from './Basic9ParentsSmsTab';
import {
  VALID_MOCK_TABS,
  patchNavState,
  readNavState,
  resolveValidTab,
} from '../utils/sessionPersistence';
import { canSharePdfFiles, shareOrDownloadPdf } from '../utils/mobilePdfShare';
import { appHistory, useAndroidBackButton, useDisablePullToRefresh } from '../utils/mobileUxHelpers';
import { useStickyTableHeader } from '../utils/useStickyTableHeader';

const MOCK_TABS = [
  { id: 'home', name: 'Mock Home', icon: LayoutDashboard },
  { id: 'candidates', name: 'Candidates', icon: Users },
  { id: 'scores', name: 'Mock Scores', icon: FileSpreadsheet },
  { id: 'broadsheet', name: 'Master Sheet', icon: BookOpen },
  { id: 'analytics', name: 'BECE Analytics', icon: BarChart3 },
  { id: 'reports', name: 'Report Cards', icon: FileText },
  { id: 'parents_sms', name: 'Parents & SMS', icon: MessageSquare },
  { id: 'trends', name: 'Mock Trends', icon: TrendingUp },
];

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
  const savedMockNav = readNavState(currentUser?.uid)?.mockNavByDoc?.[mockDocUid] || {};
  const [activeTab, setActiveTab] = useState(() =>
    resolveValidTab(savedMockNav.tab, VALID_MOCK_TABS, 'home')
  );
  const [loading, setLoading] = useState(true);
  const [portalData, setPortalData] = useState(null);
  const [saveState, setSaveState] = useState('synced'); // 'synced' | 'saving' | 'error'

  // Candidates & WebSBA Basic 9 Import UI state
  const [syncingBs9, setSyncingBs9] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importClasses, setImportClasses] = useState([]); // [{ uid, className, teacherName, isBasic9, activeTerm, termsData }]
  const [importSelectedUids, setImportSelectedUids] = useState([]);
  const [importTerm, setImportTerm] = useState('Term 1');
  const [importOverwriteContacts, setImportOverwriteContacts] = useState(false);
  const [importCopyMeta, setImportCopyMeta] = useState(true);
  const [indexPrefix, setIndexPrefix] = useState('');
  const [indexStart, setIndexStart] = useState('1');
  const [newCandName, setNewCandName] = useState('');
  const [newCandGender, setNewCandGender] = useState('M');
  const [newCandIndex, setNewCandIndex] = useState('');
  const [candSearch, setCandSearch] = useState('');

  // Score Entry UI state
  const [activeSubKey, setActiveSubKey] = useState(() => savedMockNav.subKey || 'ENG. LANG.');
  const [activeRowSn, setActiveRowSn] = useState(null);
  const scoreInputRefs = useRef({});
  const mockScoreContainerRef = useRef(null);
  const mockScoreTableRef = useRef(null);
  const mockScoreTheadRef = useRef(null);

  // Persist active mock tab & subject so refreshes stay on the current view
  useEffect(() => {
    if (!currentUser?.uid || !mockDocUid) return;
    const prevAll = readNavState(currentUser.uid)?.mockNavByDoc || {};
    patchNavState(currentUser.uid, {
      mockNavByDoc: {
        ...prevAll,
        [mockDocUid]: {
          tab: activeTab,
          subKey: activeSubKey,
        },
      },
    });
  }, [currentUser?.uid, mockDocUid, activeTab, activeSubKey]);

  // Broadsheet UI state
  const [bsSearch, setBsSearch] = useState('');
  const [bsFilter, setBsFilter] = useState('ALL'); // 'ALL' | 'PASS' | 'NEAR' | 'INTERVENE'
  const [bsGender, setBsGender] = useState('ALL'); // 'ALL' | 'M' | 'F'
  const [isPrintingBroadsheet, setIsPrintingBroadsheet] = useState(false);

  // Report Card & Print / PDF modal state
  const [selectedReportSn, setSelectedReportSn] = useState(null);
  const [pdfModalOpen, setPdfModalOpen] = useState(false);
  const [reportOutputMode, setReportOutputMode] = useState('pdf'); // 'pdf' | 'print'
  const [pdfScope, setPdfScope] = useState('all'); // 'all' | 'single'
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
  const [isPrintingReports, setIsPrintingReports] = useState(false);
  const pdfLockRef = useRef(false);
  const pdfCooldownRef = useRef(0);

  // Archive modal state
  const [archiving, setArchiving] = useState(false);
  const [archiveModalOpen, setArchiveModalOpen] = useState(false);
  const [nextAcademicYear, setNextAcademicYear] = useState('2027/2028');

  // Headmaster-only Delete Mock modal state
  const [deleteMockTarget, setDeleteMockTarget] = useState(null);
  const [deletingMock, setDeletingMock] = useState(false);

  const supportsNativeShare = useMemo(() => canSharePdfFiles(), []);

  const navigateMockTab = (nextTab) => {
    if (!nextTab || nextTab === activeTab) return;
    if (embedded) {
      appHistory.pushRoute(
        { scope: 'admin', tab: 'bece_mocks', classUid: '', mockTab: nextTab },
        `#/admin/bece_mocks/${nextTab}`
      );
    } else if (onBackToSba) {
      const parentTab = window.history.state?.route?.tab || 'dashboard';
      appHistory.pushRoute(
        { scope: 'teacher', tab: parentTab, mock: true, mockTab: nextTab },
        `#/mock/${nextTab}`
      );
    } else {
      appHistory.pushRoute(
        { scope: 'mock', mockTab: nextTab },
        `#/mock/${nextTab}`
      );
    }
    setActiveTab(nextTab);
  };

  useEffect(() => {
    if (!embedded && !onBackToSba && !window.history.state?.__websba) {
      appHistory.replaceRoute({ scope: 'mock', mockTab: activeTab }, `#/mock/${activeTab}`);
    }
    return appHistory.subscribeRoute((route) => {
      if (!route?.mockTab) return;
      if (embedded && route.scope === 'admin' && route.tab === 'bece_mocks') {
        setActiveTab(route.mockTab);
      } else if (!embedded && onBackToSba && route.scope === 'teacher' && route.mock) {
        setActiveTab(route.mockTab);
      } else if (!embedded && !onBackToSba && route.scope === 'mock') {
        setActiveTab(route.mockTab);
      }
    });
  }, [embedded, Boolean(onBackToSba)]);

  useDisablePullToRefresh(activeTab === 'scores');
  const mockStickyHeader = useStickyTableHeader({
    containerRef: mockScoreContainerRef,
    tableRef: mockScoreTableRef,
    theadRef: mockScoreTheadRef,
    enabled: !loading && activeTab === 'scores' && (portalData?.candidates?.length || 0) > 0,
    deps: [
      loading,
      activeTab,
      activeSubKey,
      portalData?.activeMockId || '',
      portalData?.mocks?.[portalData?.activeMockId]?.entryMode || '',
      portalData?.candidates?.length || 0,
    ],
  });
  useAndroidBackButton(pdfModalOpen, () => {
    if (!isGeneratingPdf && !isPrintingReports) setPdfModalOpen(false);
  });
  useAndroidBackButton(importModalOpen, () => {
    if (!syncingBs9) setImportModalOpen(false);
  });
  useAndroidBackButton(archiveModalOpen, () => {
    if (!archiving) setArchiveModalOpen(false);
  });
  useAndroidBackButton(Boolean(deleteMockTarget), () => {
    if (!deletingMock) setDeleteMockTarget(null);
  });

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
          if (normSubjects.length > 0) {
            setActiveSubKey((prev) =>
              normSubjects.some((s) => s.key === prev) ? prev : normSubjects[0].key
            );
          }

          // Automatically purge any expired 30-day parent report links (free Spark-plan TTL cleanup)
          if (Array.isArray(data.activeParentReportLinks) && data.activeParentReportLinks.length > 0) {
            cleanupExpiredParentReportsInDoc({
              db,
              targetDocId: mockDocUid,
              rawLinks: data.activeParentReportLinks,
            })
              .then((cleanedLinks) => {
                if (!active || !Array.isArray(cleanedLinks)) return;
                if (cleanedLinks.length !== data.activeParentReportLinks.length) {
                  setPortalData((prev) => (prev ? { ...prev, activeParentReportLinks: cleanedLinks } : prev));
                  if (latestDataRef.current) {
                    latestDataRef.current = { ...latestDataRef.current, activeParentReportLinks: cleanedLinks };
                  }
                }
              })
              .catch(() => {});
          }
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
    const handleBeforeUnload = (e) => {
      if (saveTimerRef.current) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      active = false;
      window.removeEventListener('beforeunload', handleBeforeUnload);
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
        if (mockDocUid && db && latestDataRef.current) {
          setDoc(
            doc(db, 'schools', mockDocUid),
            {
              ...latestDataRef.current,
              updatedAt: new Date().toISOString(),
            },
            { merge: true }
          ).catch(() => {});
        }
      }
    };
  }, [mockDocUid, institution?.id]);

  // Persist helper with 1.8s batch debounce to keep Firestore writes low
  const commitPortalSave = useCallback(
    async (dataToSave, { immediate = false } = {}) => {
      latestDataRef.current = dataToSave;
      if (!mockDocUid || !db) return;

      const doWrite = async () => {
        saveTimerRef.current = null;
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
        setSaveState('pending');
        saveTimerRef.current = setTimeout(doWrite, 1800);
      }
    },
    [mockDocUid]
  );

  const mutatePortal = useCallback(
    (updater, { immediate = false } = {}) => {
      const base = latestDataRef.current;
      if (!base) return;
      const next = typeof updater === 'function' ? updater(base) : updater;
      if (!next) return;
      latestDataRef.current = next;
      setPortalData(next);
      commitPortalSave(next, { immediate });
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

  // Keep selectedReportSn valid
  useEffect(() => {
    if (analysis.rankedCandidates.length > 0) {
      setSelectedReportSn((prev) =>
        analysis.rankedCandidates.some((c) => c.sn === prev)
          ? prev
          : analysis.rankedCandidates[0].sn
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

  const handleOpenImportFromWebSba = async () => {
    const instId = institution?.id || portalData?.institutionId;
    if (!instId || !db) {
      toast.error('No linked school institution found for WebSBA import.');
      return;
    }
    setSyncingBs9(true);
    try {
      const qTeachers = query(collection(db, 'teachers'), where('institutionId', '==', instId));
      const snap = await getDocs(qTeachers);
      const classTeachers = [];
      snap.forEach((d) => {
        const t = { uid: d.id, ...d.data() };
        if (
          !t.isAdmin &&
          !t.isSeniorSuperUser &&
          t.role !== 'subject_teacher' &&
          t.role !== 'bece_mock_coordinator' &&
          t.portalType !== 'bece_mock' &&
          t.assignedClass &&
          t.assignedClass !== 'Subject Teacher'
        ) {
          classTeachers.push(t);
        }
      });

      if (classTeachers.length === 0) {
        toast.error('No WebSBA classes found in this school yet.');
        return;
      }

      const loaded = await Promise.all(
        classTeachers.map(async (t) => {
          const sSnap = await getDoc(doc(db, 'schools', t.uid));
          const sData = sSnap.exists() ? sSnap.data() : {};
          const termsObj = sData.terms && typeof sData.terms === 'object' ? sData.terms : {};
          const preferredTerm = sData.activeTerm || institution?.activeTerm || 'Term 1';
          const className = sData.metadata?.classLevel || t.assignedClass || 'Class';
          return {
            uid: t.uid,
            className,
            teacherName: sData.metadata?.teacherName || t.name || '',
            isBasic9: isBasic9ClassName(className),
            activeTerm: preferredTerm,
            termsData: termsObj,
          };
        })
      );

      // Sort Basic 9 classes to the very top, then natural class order
      loaded.sort((a, b) => {
        if (a.isBasic9 !== b.isBasic9) return a.isBasic9 ? -1 : 1;
        return String(a.className).localeCompare(String(b.className), undefined, { numeric: true });
      });

      const defaultSelected = loaded.filter((c) => c.isBasic9).map((c) => c.uid);
      const defaultTerm =
        loaded.find((c) => c.isBasic9)?.activeTerm ||
        institution?.activeTerm ||
        'Term 1';

      setImportClasses(loaded);
      setImportSelectedUids(defaultSelected);
      setImportTerm(defaultTerm);
      setImportModalOpen(true);
    } catch (err) {
      console.error('Failed to load WebSBA classes:', err);
      toast.error('Could not load WebSBA class rosters.');
    } finally {
      setSyncingBs9(false);
    }
  };

  const getRosterForClassTerm = (clsItem, termName) => {
    if (!clsItem?.termsData) return [];
    const direct = clsItem.termsData?.[termName]?.students;
    if (Array.isArray(direct) && direct.length > 0) {
      return direct.filter((s) => s?.name && String(s.name).trim());
    }
    const fallbackOrder = [clsItem.activeTerm, 'Term 3', 'Term 2', 'Term 1'].filter(Boolean);
    for (const tk of fallbackOrder) {
      const arr = clsItem.termsData?.[tk]?.students;
      if (Array.isArray(arr) && arr.length > 0) {
        return arr.filter((s) => s?.name && String(s.name).trim());
      }
    }
    return [];
  };

  const handleConfirmWebSbaImport = () => {
    const selectedItems = importClasses.filter((c) => importSelectedUids.includes(c.uid));
    if (selectedItems.length === 0) {
      toast.error('Select at least one WebSBA class to import from.');
      return;
    }

    const incomingStudents = [];
    selectedItems.forEach((clsItem) => {
      const roster = getRosterForClassTerm(clsItem, importTerm);
      roster.forEach((stu) => {
        incomingStudents.push({
          ...stu,
          sourceClass: clsItem.className,
        });
      });
    });

    if (incomingStudents.length === 0) {
      toast.error('Selected WebSBA class roster is currently empty.');
      return;
    }

    const merged = syncCandidatesFromBs9Rosters(portalData?.candidates || [], incomingStudents, {
      overwriteContacts: importOverwriteContacts,
    });

    mutatePortal(
      (prev) => {
        const nextMocks = { ...(prev.mocks || {}) };
        if (importCopyMeta && nextMocks[activeMock.id] && Object.keys(merged.importedMetaBySn || {}).length > 0) {
          const curMock = nextMocks[activeMock.id];
          const nextCandMeta = { ...(curMock.candidateMeta || {}) };
          for (const [snKey, patch] of Object.entries(merged.importedMetaBySn)) {
            const cur = nextCandMeta[snKey] || {};
            nextCandMeta[snKey] = {
              ...cur,
              attendance: cur.attendance || patch.attendance || '',
              conduct: cur.conduct || patch.conduct || '',
              interest: cur.interest || patch.interest || '',
            };
          }
          nextMocks[activeMock.id] = {
            ...curMock,
            candidateMeta: nextCandMeta,
          };
        }
        return {
          ...prev,
          candidates: merged.candidates,
          mocks: nextMocks,
        };
      },
      { immediate: true }
    );

    setImportModalOpen(false);
    toast.success(
      `Imported from ${selectedItems.map((c) => c.className).join(' & ')}: ${merged.addedCount} added, ${merged.updatedCount} updated (${merged.candidates.length} total).`
    );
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

  const handleBulkUpdateCandidates = (updatesBySn) => {
    if (!updatesBySn || typeof updatesBySn !== 'object') return;
    mutatePortal(
      (prev) => ({
        ...prev,
        candidates: (prev.candidates || []).map((c) =>
          updatesBySn[c.sn] ? { ...c, ...updatesBySn[c.sn] } : c
        ),
      }),
      { immediate: true }
    );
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

  const handleOpenReportOutputModal = (mode = 'pdf') => {
    setReportOutputMode(mode);
    setPdfModalOpen(true);
  };

  const handleConfirmReportPdfDownload = async ({ share = false } = {}) => {
    if (pdfLockRef.current) return;
    if (!share && Date.now() < pdfCooldownRef.current) {
      toast('PDF already downloaded. Wait a moment before downloading again.');
      return;
    }
    pdfLockRef.current = true;
    setIsGeneratingPdf(true);
    try {
      const res = await generateMockReportCardsPdf({
        candidates: portalData?.candidates || [],
        mock: activeMock,
        metadata: portalData?.metadata || {},
        institution,
        subjects: activeSubjects,
        analysis,
        singleCandidateSn: pdfScope === 'single' ? selectedReportSn : null,
        download: !share,
      });
      pdfCooldownRef.current = Date.now() + 3000;
      setPdfModalOpen(false);
      if (share) {
        const shareRes = await shareOrDownloadPdf({
          pdf: res.pdf,
          filename: res.filename,
          title: `Basic 9 ${activeMock.title} Report Cards`,
          text: `${institution?.schoolName || portalData?.metadata?.schoolName || ''} — Basic 9 ${activeMock.title} Report Cards`,
        });
        if (shareRes.outcome === 'shared') toast.success(`Shared ${res.filename}`);
        else if (shareRes.outcome === 'downloaded') toast.success(`Downloaded ${res.filename}`);
      } else {
        toast.success(`Downloaded ${res?.filename || 'PDF'}!`);
      }
    } catch (err) {
      console.error('Mock PDF generation failed:', err);
      toast.error(err?.message || 'Could not generate PDF.');
    } finally {
      pdfLockRef.current = false;
      setIsGeneratingPdf(false);
    }
  };

  const handleConfirmReportPrint = async () => {
    if (isPrintingReports) return;
    setIsPrintingReports(true);
    try {
      await printMockReportCards({
        candidates: portalData?.candidates || [],
        mock: activeMock,
        metadata: portalData?.metadata || {},
        institution,
        subjects: activeSubjects,
        analysis,
        singleCandidateSn: pdfScope === 'single' ? selectedReportSn : null,
      });
      setPdfModalOpen(false);
    } catch (err) {
      console.error('Mock report print failed:', err);
      toast.error(err?.message || 'Could not open print dialog.');
    } finally {
      setIsPrintingReports(false);
    }
  };

  const handleDownloadBroadsheetPdf = async ({ share = false } = {}) => {
    if (pdfLockRef.current) return;
    if (!share && Date.now() < pdfCooldownRef.current) {
      toast('PDF already downloaded. Wait a moment before downloading again.');
      return;
    }
    pdfLockRef.current = true;
    setIsGeneratingPdf(true);
    try {
      const res = await generateMockBroadsheetPdf({
        candidates: portalData?.candidates || [],
        mock: activeMock,
        metadata: portalData?.metadata || {},
        institution,
        subjects: activeSubjects,
        analysis,
        download: !share,
      });
      pdfCooldownRef.current = Date.now() + 3000;
      if (share) {
        const shareRes = await shareOrDownloadPdf({
          pdf: res.pdf,
          filename: res.filename,
          title: `Basic 9 ${activeMock.title} Master Aggregate Sheet`,
          text: `${institution?.schoolName || portalData?.metadata?.schoolName || ''} — Basic 9 ${activeMock.title} Master Sheet`,
        });
        if (shareRes.outcome === 'shared') toast.success(`Shared ${res.filename}`);
        else if (shareRes.outcome === 'downloaded') toast.success(`Downloaded ${activeMock.title} Master Aggregate Broadsheet PDF!`);
      } else {
        toast.success(`Downloaded ${activeMock.title} Master Aggregate Broadsheet PDF!`);
      }
    } catch (err) {
      console.error('Mock Broadsheet PDF failed:', err);
      toast.error(err?.message || 'Could not generate Broadsheet PDF.');
    } finally {
      pdfLockRef.current = false;
      setIsGeneratingPdf(false);
    }
  };

  const handlePrintBroadsheet = async () => {
    if (isPrintingBroadsheet || analysis.rankedCandidates.length === 0) return;
    setIsPrintingBroadsheet(true);
    try {
      await printMockBroadsheet({
        candidates: portalData?.candidates || [],
        mock: activeMock,
        metadata: portalData?.metadata || {},
        institution,
        subjects: activeSubjects,
        analysis,
      });
    } catch (err) {
      console.error('Mock broadsheet print failed:', err);
      toast.error(err?.message || 'Could not open print dialog.');
    } finally {
      setIsPrintingBroadsheet(false);
    }
  };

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
          {saveState === 'error' ? (
            <button
              type="button"
              onClick={() => latestDataRef.current && commitPortalSave(latestDataRef.current, { immediate: true })}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-300 dark:border-rose-800 font-bold hover:bg-rose-200 transition-colors"
              title="Click to retry saving changes"
            >
              <AlertTriangle className="w-3 h-3 text-rose-600" />
              Retry Save
            </button>
          ) : saveState === 'pending' ? (
            <button
              type="button"
              onClick={() => latestDataRef.current && commitPortalSave(latestDataRef.current, { immediate: true })}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800 font-semibold hover:bg-amber-100 transition-colors"
              title="Click to save immediately"
            >
              Pending • Save
            </button>
          ) : (
            <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-zinc-100 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400 font-semibold">
              {saveState === 'saving' ? (
                <>
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Saving
                </>
              ) : (
                <>
                  <Check className="w-3 h-3 text-emerald-600" />
                  Synced
                </>
              )}
            </span>
          )}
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
              onClick={() => navigateMockTab(tab.id)}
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

            {/* Quick Import Banner when Candidates list is empty */}
            {(portalData.candidates || []).length === 0 && (
              <div className="glass-card p-4 border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/20 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-black text-emerald-900 dark:text-emerald-200">
                    Start Fast: Import Learners From Your WebSBA Basic 9 Class
                  </div>
                  <p className="text-xs text-emerald-800/80 dark:text-emerald-300/80 mt-0.5">
                    Pull student names, gender, dates of birth, and parent contact details straight from your school&apos;s Basic 9 class roster.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleOpenImportFromWebSba}
                  disabled={syncingBs9}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm disabled:opacity-50"
                >
                  {syncingBs9 ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                  Import From WebSBA Basic 9
                </button>
              </div>
            )}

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
                  onClick={handleOpenImportFromWebSba}
                  disabled={syncingBs9}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm disabled:opacity-50"
                >
                  {syncingBs9 ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                  Import From WebSBA Basic 9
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

              <div ref={mockScoreContainerRef} className="overflow-x-auto">
                <table ref={mockScoreTableRef} className="gradebook-table w-full text-xs border-collapse">
                  <thead ref={mockScoreTheadRef} className="bg-zinc-100 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400 uppercase font-bold">
                    <tr>
                      <th className="hidden sm:table-cell px-2.5 py-2.5 w-10 text-center">S/N</th>
                      <th className="hidden md:table-cell px-2.5 py-2.5 w-28 text-center">Index No.</th>
                      <th className="sticky left-0 z-20 bg-zinc-100 dark:bg-zinc-900 sticky-name-col px-2.5 sm:px-3 py-2.5 text-left min-w-[132px] max-w-[156px] sm:min-w-[190px] sm:max-w-none">Candidate Name</th>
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
                            <td className="hidden sm:table-cell px-2 py-1.5 text-center font-mono text-zinc-500">{cand.sn}</td>
                            <td className="hidden md:table-cell px-2 py-1.5 text-center font-mono text-[11px] text-zinc-600 dark:text-zinc-400">
                              {cand.indexNumber || '—'}
                            </td>
                            <td className={`sticky left-0 z-10 sticky-name-col px-2.5 sm:px-3 py-1.5 font-bold min-w-[132px] max-w-[156px] sm:min-w-[190px] sm:max-w-[240px] ${
                              isActive
                                ? 'bg-blue-100 dark:bg-[#172554] text-blue-950 dark:text-blue-100'
                                : 'bg-white dark:bg-[#0c0c0f] text-zinc-900 dark:text-zinc-100'
                            }`}>
                              <div className="flex items-baseline gap-1 min-w-0">
                                <span className="sm:hidden text-[10px] font-mono text-zinc-400 shrink-0">{cand.sn}.</span>
                                <span className="truncate sm:whitespace-normal">{cand.name}</span>
                              </div>
                              {cand.isAbsent && (
                                <span className="ml-1 text-[10px] px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 font-bold">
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

              {mockStickyHeader.visible && typeof document !== 'undefined' && createPortal(
                <div
                  className="no-print fixed z-30 shadow-md border-b border-zinc-300 dark:border-zinc-700 bg-zinc-100 dark:bg-zinc-900"
                  style={{
                    top: `${mockStickyHeader.top}px`,
                    left: `${mockStickyHeader.left}px`,
                    width: `${mockStickyHeader.width}px`,
                  }}
                >
                  <div
                    ref={mockStickyHeader.floatingScrollRef}
                    onScroll={mockStickyHeader.handleFloatingScroll}
                    className="overflow-x-auto no-scrollbar"
                  >
                    <table
                      className="gradebook-table text-xs border-collapse"
                      style={{
                        tableLayout: 'fixed',
                        width: `${mockStickyHeader.tableWidth}px`,
                      }}
                    >
                      <colgroup>
                        {mockStickyHeader.colWidths.map((w, idx) => (
                          <col key={idx} style={{ width: `${w}px`, minWidth: `${w}px` }} />
                        ))}
                      </colgroup>
                      <thead className="bg-zinc-100 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 uppercase font-bold">
                        <tr>
                          <th className="hidden sm:table-cell px-2.5 py-2.5 text-center">S/N</th>
                          <th className="hidden md:table-cell px-2.5 py-2.5 text-center">Index No.</th>
                          <th className="sticky left-0 z-20 bg-zinc-100 dark:bg-zinc-900 sticky-name-col px-2.5 sm:px-3 py-2.5 text-left">Candidate Name</th>
                          {isSplitMode ? (
                            <>
                              <th className="px-2 py-2.5 text-center">Paper 1 (40)</th>
                              <th className="px-2 py-2.5 text-center">Paper 2 (60)</th>
                              <th className="px-2 py-2.5 text-center">Total (100)</th>
                            </>
                          ) : (
                            <th className="px-2 py-2.5 text-center">Mock Score (100)</th>
                          )}
                          <th className="px-2 py-2.5 text-center">Grade</th>
                          <th className="px-2 py-2.5 text-center">Rank</th>
                          <th className="px-2.5 py-2.5 text-left">Remark</th>
                          <th className="px-2 py-2.5 text-center">ABS</th>
                        </tr>
                      </thead>
                    </table>
                  </div>
                </div>,
                document.body
              )}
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
                  disabled={isPrintingBroadsheet || analysis.rankedCandidates.length === 0}
                  onClick={handlePrintBroadsheet}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-zinc-200 text-white dark:text-zinc-900 text-xs font-bold shadow-sm disabled:opacity-50"
                >
                  {isPrintingBroadsheet ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Printer className="w-3.5 h-3.5" />}
                  Print Master Sheet
                </button>
                <button
                  type="button"
                  disabled={isGeneratingPdf || analysis.rankedCandidates.length === 0}
                  onClick={handleDownloadBroadsheetPdf}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-sm disabled:opacity-50"
                >
                  {isGeneratingPdf ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                  Save Master Sheet PDF
                </button>
                {supportsNativeShare && (
                  <button
                    type="button"
                    disabled={isGeneratingPdf || analysis.rankedCandidates.length === 0}
                    onClick={() => handleDownloadBroadsheetPdf({ share: true })}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold bg-teal-600 hover:bg-teal-700 text-white disabled:opacity-50 shadow-sm"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    Share
                  </button>
                )}
              </div>
            </div>

            <div className="glass-card overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-[13px] border-collapse">
                  <thead className="bg-zinc-100 dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 uppercase font-bold border-b border-zinc-300 dark:border-zinc-700">
                    <tr>
                      <th className="px-2.5 py-2.5 text-center">Index No.</th>
                      <th className="px-3 py-2.5 text-left min-w-[180px]">Candidate Name</th>
                      <th className="px-2 py-2.5 text-center">Sex</th>
                      {activeSubjects.map((sub) => (
                        <th key={sub.key} className="px-2 py-2.5 text-center whitespace-nowrap">
                          <div>{sub.short}</div>
                          <div className="text-[11px] font-normal text-zinc-500">{sub.group === 'CORE' ? 'Core' : 'Elec'}</div>
                        </th>
                      ))}
                      <th className="px-2.5 py-2.5 text-center whitespace-nowrap">
                        <div>Total</div>
                        <div className="text-[11px] font-normal text-zinc-500">({analysis.overview.maxPossibleTotal})</div>
                      </th>
                      <th className="px-2.5 py-2.5 text-center">Agg</th>
                      <th className="px-3 py-2.5 text-left">Standing</th>
                      <th className="px-2.5 py-2.5 text-center">Pos</th>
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
                        <td className="px-2.5 py-2 text-center font-mono text-zinc-500">{cand.indexNumber || '—'}</td>
                        <td className="px-3 py-2 font-bold text-zinc-900 dark:text-zinc-100">{cand.name}</td>
                        <td className="px-2 py-2 text-center">{cand.gender || '—'}</td>
                        {activeSubjects.map((sub) => {
                          const s = cand.subjects[sub.key];
                          return (
                            <td
                              key={sub.key}
                              className={`px-2 py-2 text-center font-mono ${
                                s?.isBestSix ? 'font-bold text-zinc-900 dark:text-white' : 'text-zinc-500'
                              }`}
                            >
                              {s?.isEntered ? String(s.grade) : s?.isAbsent ? 'ABS' : '—'}
                            </td>
                          );
                        })}
                        <td className="px-2.5 py-2 text-center font-bold tabular-nums">{cand.isSat ? cand.totalScore : '—'}</td>
                        <td className="px-2.5 py-2 text-center font-black tabular-nums">{cand.aggregate ?? '—'}</td>
                        <td className="px-3 py-2">
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${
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
                        <td className="px-2.5 py-2 text-center font-bold">{cand.position}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-zinc-100 dark:bg-zinc-900 font-bold border-t-2 border-zinc-400 dark:border-zinc-700">
                    <tr>
                      <td colSpan={3} className="px-3 py-2.5 text-right uppercase">
                        Class Mean Grade:
                      </td>
                      {analysis.subjectAnalytics.map((sa) => (
                        <td key={sa.key} className="px-2 py-2.5 text-center font-mono">
                          {sa.isWritten && sa.meanGrade !== null ? sa.meanGrade : '—'}
                        </td>
                      ))}
                      <td className="px-2.5 py-2.5 text-center font-bold tabular-nums">
                        {analysis.overview.sat > 0 ? analysis.overview.meanTotal : '—'}
                      </td>
                      <td className="px-2.5 py-2.5 text-center font-black">{analysis.overview.meanAggregate ?? '—'}</td>
                      <td className="px-3 py-2.5 text-left">Mean Agg</td>
                      <td className="px-2.5 py-2.5 text-center">—</td>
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
            {/* Top Report Actions Bar */}
            <div className="glass-card p-3.5 flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-zinc-600 dark:text-zinc-300">
                {activeMock.title} Report Cards ({analysis.rankedCandidates.length} Candidates)
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setActiveTab('parents_sms')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  Send via SMS
                </button>
                <button
                  type="button"
                  disabled={analysis.rankedCandidates.length === 0 || isPrintingReports}
                  onClick={() => handleOpenReportOutputModal('print')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-zinc-200 text-white dark:text-zinc-900 text-xs font-bold shadow-sm disabled:opacity-50"
                >
                  <Printer className="w-4 h-4" />
                  Print Report Cards
                </button>
                <button
                  type="button"
                  disabled={analysis.rankedCandidates.length === 0 || isGeneratingPdf}
                  onClick={() => handleOpenReportOutputModal('pdf')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-sm disabled:opacity-50"
                >
                  <Download className="w-4 h-4" />
                  Save as PDF
                </button>
              </div>
            </div>

            {activeReportCandidate && (
              <>
                {/* Learner Name Selector (directly on top of Attendance) + Inline Remarks Editor */}
                <div className="glass-card p-4 space-y-3.5">
                  <div className="pb-3 border-b border-zinc-200 dark:border-zinc-800">
                    <label className="block text-[10px] font-bold uppercase text-zinc-500 mb-1.5">
                      Select Learner ({activeReportIndex + 1} of {analysis.rankedCandidates.length})
                    </label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={activeReportIndex <= 0}
                        onClick={() => setSelectedReportSn(analysis.rankedCandidates[activeReportIndex - 1]?.sn)}
                        className="p-2 rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-35 shrink-0"
                        title="Previous candidate"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <select
                        value={activeReportCandidate?.sn || ''}
                        onChange={(e) => setSelectedReportSn(Number(e.target.value))}
                        className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-[#09090b] text-xs font-bold truncate"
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
                        className="p-2 rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-35 shrink-0"
                        title="Next candidate"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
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
                        {activeReportCandidate.conduct && !DEFAULT_CONDUCT.includes(activeReportCandidate.conduct) && (
                          <option value={activeReportCandidate.conduct}>{activeReportCandidate.conduct}</option>
                        )}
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
                        {activeReportCandidate.interest && !DEFAULT_INTEREST.includes(activeReportCandidate.interest) && (
                          <option value={activeReportCandidate.interest}>{activeReportCandidate.interest}</option>
                        )}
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
                        {activeReportCandidate.remarks && !DEFAULT_REMARKS.includes(activeReportCandidate.remarks) && (
                          <option value={activeReportCandidate.remarks}>{activeReportCandidate.remarks}</option>
                        )}
                        {DEFAULT_REMARKS.map((opt) => (
                          <option key={opt} value={opt}>{opt}</option>
                        ))}
                      </select>
                    </div>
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

                  {/* Attendance, Conduct, Interest & Teacher's Remarks */}
                  {(() => {
                    const attDisplay = formatReportAttendanceValue(activeReportCandidate.attendance);
                    const daysOpen = activeMock.timesOpen || DEFAULT_TIMES_OPEN;
                    const fallbackRemark = activeReportCandidate.isGesPass
                      ? 'Good effort; keep preparing steadily for BECE.'
                      : 'Requires focused daily revision and remedial coaching before BECE.';
                    return (
                      <div className="space-y-2.5 text-xs pt-1">
                        <div className="grid sm:grid-cols-2 gap-x-8 gap-y-2">
                          <div className="flex gap-2 items-baseline">
                            <span className="font-bold uppercase shrink-0">ATTENDANCE:</span>
                            <span className="border-b border-zinc-400 flex-1 pb-0.5 font-medium">
                              {attDisplay ? (
                                `${attDisplay} out of ${daysOpen}`
                              ) : (
                                <>
                                  <span className="inline-block w-10 border-b border-black mr-1.5" />
                                  out of {daysOpen}
                                </>
                              )}
                            </span>
                          </div>
                          <div className="flex gap-2 items-baseline">
                            <span className="font-bold uppercase shrink-0">CONDUCT:</span>
                            <span className="border-b border-zinc-400 flex-1 pb-0.5 font-medium">
                              {activeReportCandidate.conduct || 'Respectful and attentive'}
                            </span>
                          </div>
                        </div>
                        <div className="flex gap-2 items-baseline">
                          <span className="font-bold uppercase shrink-0">INTEREST:</span>
                          <span className="border-b border-zinc-400 flex-1 pb-0.5 font-medium">
                            {activeReportCandidate.interest || '—'}
                          </span>
                        </div>
                        <div className="flex gap-2 items-baseline">
                          <span className="font-bold uppercase shrink-0">TEACHER&apos;S REMARKS:</span>
                          <span className="border-b border-zinc-400 flex-1 pb-0.5 font-medium">
                            {activeReportCandidate.remarks || fallbackRemark}
                          </span>
                        </div>
                      </div>
                    );
                  })()}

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
        {/* TAB 7: BASIC 9 PARENTS & SMS CENTER                             */}
        {/* =============================================================== */}
        {activeTab === 'parents_sms' && (
          <Basic9ParentsSmsTab
            mockDocUid={mockDocUid}
            portalData={portalData}
            activeMock={activeMock}
            analysis={analysis}
            institution={institution}
            onCandidateFieldEdit={handleCandidateFieldEdit}
            onBulkUpdateCandidates={handleBulkUpdateCandidates}
            onSmsLogsUpdate={(updatedLogs) => {
              setPortalData((prev) => {
                if (!prev) return prev;
                const next = { ...prev, smsLogs: updatedLogs };
                latestDataRef.current = next;
                return next;
              });
            }}
            onActiveLinksUpdate={(updatedLinks) => {
              setPortalData((prev) => {
                if (!prev) return prev;
                const next = { ...prev, activeParentReportLinks: updatedLinks };
                latestDataRef.current = next;
                return next;
              });
            }}
            onInstitutionUpdate={onInstitutionUpdate}
          />
        )}

        {/* =============================================================== */}
        {/* TAB 8: MULTI-MOCK PROGRESSION TRENDS                            */}
        {/* =============================================================== */}
        {activeTab === 'trends' && (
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
          </div>
        )}
      </div>

      {/* Print or Save as PDF Verification Modal for Candidate Report Cards */}
      {pdfModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-zinc-950/50 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => !isGeneratingPdf && !isPrintingReports && setPdfModalOpen(false)}
        >
          <div
            className="bg-white dark:bg-[#0c0c0f] w-full max-w-md modal-max-h overflow-y-auto rounded-2xl border border-zinc-200 dark:border-zinc-800 shadow-2xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-zinc-900 dark:text-white">
                  {reportOutputMode === 'print'
                    ? 'Print Basic 9 Mock Report Cards'
                    : 'Save Basic 9 Mock Report Cards as PDF'}
                </h3>
                <p className="text-xs text-zinc-500 mt-0.5">
                  {reportOutputMode === 'print'
                    ? 'Select whether to print all candidates or only the current candidate.'
                    : 'Confirm your selection before downloading to avoid accidental duplicate downloads.'}
                </p>
              </div>
              <button
                type="button"
                disabled={isGeneratingPdf || isPrintingReports}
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

            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                disabled={isGeneratingPdf || isPrintingReports}
                onClick={() => setPdfModalOpen(false)}
                className="px-3.5 py-2 rounded-lg text-xs font-bold bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isGeneratingPdf || isPrintingReports}
                onClick={handleConfirmReportPrint}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold disabled:opacity-50 ${
                  reportOutputMode === 'print'
                    ? 'bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-900 text-white'
                    : 'border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                }`}
              >
                {isPrintingReports ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Printer className="w-3.5 h-3.5" />}
                {isPrintingReports ? 'Opening Print...' : 'Print Directly'}
              </button>
              {supportsNativeShare && (
                <button
                  type="button"
                  disabled={isGeneratingPdf || isPrintingReports}
                  onClick={() => handleConfirmReportPdfDownload({ share: true })}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold bg-teal-600 hover:bg-teal-700 text-white disabled:opacity-50"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  Share PDF
                </button>
              )}
              <button
                type="button"
                disabled={isGeneratingPdf || isPrintingReports}
                onClick={() => handleConfirmReportPdfDownload({ share: false })}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold disabled:opacity-50 ${
                  reportOutputMode === 'pdf'
                    ? 'bg-indigo-600 hover:bg-indigo-700 text-white'
                    : 'border border-indigo-300 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/40'
                }`}
              >
                {isGeneratingPdf ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                {isGeneratingPdf ? 'Generating PDF...' : 'Save as PDF'}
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

      {/* Import Learners From WebSBA Basic 9 Class Modal */}
      {importModalOpen && (() => {
        const selectedCls = importClasses.filter((c) => importSelectedUids.includes(c.uid));
        const previewStudents = selectedCls.flatMap((c) => getRosterForClassTerm(c, importTerm));
        const withParents = previewStudents.filter((s) => s.parentName && String(s.parentName).trim()).length;
        const withPhones = previewStudents.filter((s) => s.parentPhone && String(s.parentPhone).trim()).length;
        const withDobs = previewStudents.filter((s) => (s.dateOfBirth || s.dob) && String(s.dateOfBirth || s.dob).trim()).length;

        return (
          <div
            className="fixed inset-0 z-50 bg-zinc-950/50 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => setImportModalOpen(false)}
          >
            <div
              className="bg-white dark:bg-[#0c0c0f] w-full max-w-lg rounded-2xl border border-zinc-200 dark:border-zinc-800 shadow-2xl p-5 space-y-4 modal-max-h overflow-y-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-base font-bold text-zinc-900 dark:text-white">
                    Import Learners From WebSBA Class
                  </h3>
                  <p className="text-xs text-zinc-500 mt-0.5">
                    Select your school&apos;s Basic 9 class(es) to import names, gender, DOB, and parent contacts without overwriting existing WAEC index numbers or mock scores.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setImportModalOpen(false)}
                  className="p-1 text-zinc-400 hover:text-zinc-600"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Term Picker */}
              <div className="flex items-center justify-between gap-3 bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl px-3 py-2">
                <span className="text-xs font-bold text-zinc-600 dark:text-zinc-300">Source WebSBA Term:</span>
                <select
                  value={importTerm}
                  onChange={(e) => {
                    const activeSchoolTerm = institution?.activeTerm || 'Term 1';
                    if (!isTermSelectable(e.target.value, activeSchoolTerm)) return;
                    setImportTerm(e.target.value);
                  }}
                  className="px-2.5 py-1 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#09090b] text-xs font-bold"
                >
                  {getOrderedTermOptions(null, institution?.activeTerm || 'Term 1').map((opt) => (
                    <option key={opt.key} value={opt.key} disabled={opt.disabled}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Class List */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-bold uppercase text-zinc-500">
                  Choose WebSBA Class(es) ({importSelectedUids.length} Selected)
                </div>
                <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl divide-y divide-zinc-100 dark:divide-zinc-800 max-h-48 overflow-y-auto">
                  {importClasses.map((cls) => {
                    const checked = importSelectedUids.includes(cls.uid);
                    const count = getRosterForClassTerm(cls, importTerm).length;
                    return (
                      <label
                        key={cls.uid}
                        className={`px-3 py-2.5 flex items-center justify-between gap-2 text-xs cursor-pointer hover:bg-zinc-50 dark:hover:bg-zinc-900/50 ${
                          checked ? 'bg-emerald-50/50 dark:bg-emerald-950/20' : ''
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setImportSelectedUids((prev) =>
                                prev.includes(cls.uid)
                                  ? prev.filter((id) => id !== cls.uid)
                                  : [...prev, cls.uid]
                              )
                            }
                            className="rounded border-zinc-300 text-emerald-600 focus:ring-emerald-500"
                          />
                          <div className="min-w-0">
                            <div className="font-bold text-zinc-900 dark:text-white flex items-center gap-1.5">
                              <span>{cls.className}</span>
                              {cls.isBasic9 && (
                                <span className="px-1.5 py-0.2 rounded-full text-[9px] font-bold bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300">
                                  Basic 9
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-zinc-500 truncate">
                              {cls.teacherName || 'Class Teacher'}
                            </div>
                          </div>
                        </div>
                        <span className="text-[11px] font-bold text-zinc-600 dark:text-zinc-300 shrink-0 tabular-nums">
                          {count} learner{count === 1 ? '' : 's'}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Live Preview Breakdown */}
              <div className="rounded-xl bg-indigo-50/60 dark:bg-indigo-950/25 border border-indigo-200/80 dark:border-indigo-900/50 p-3 text-xs space-y-1">
                <div className="font-bold text-indigo-900 dark:text-indigo-200">
                  Ready to Import: {previewStudents.length} Learner{previewStudents.length === 1 ? '' : 's'}
                </div>
                <div className="text-[11px] text-indigo-800/80 dark:text-indigo-300/80 flex flex-wrap gap-x-3 gap-y-0.5">
                  <span>Parent Names: <strong>{withParents}</strong></span>
                  <span>Parent Phones: <strong>{withPhones}</strong></span>
                  <span>Dates of Birth: <strong>{withDobs}</strong></span>
                </div>
              </div>

              {/* Options */}
              <div className="space-y-2 text-xs">
                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={importOverwriteContacts}
                    onChange={(e) => setImportOverwriteContacts(e.target.checked)}
                    className="mt-0.5 rounded border-zinc-300 text-emerald-600"
                  />
                  <span className="text-zinc-700 dark:text-zinc-300">
                    Overwrite existing parent names, phones &amp; DOBs with latest WebSBA details (WAEC Index Numbers &amp; Mock Scores are always kept safe)
                  </span>
                </label>
                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={importCopyMeta}
                    onChange={(e) => setImportCopyMeta(e.target.checked)}
                    className="mt-0.5 rounded border-zinc-300 text-emerald-600"
                  />
                  <span className="text-zinc-700 dark:text-zinc-300">
                    Also fill blank Attendance, Conduct &amp; Interest for <strong>{activeMock.title}</strong>
                  </span>
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setImportModalOpen(false)}
                  className="px-4 py-2 rounded-lg text-xs font-bold bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={previewStudents.length === 0}
                  onClick={handleConfirmWebSbaImport}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Import {previewStudents.length} Learner{previewStudents.length === 1 ? '' : 's'}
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
            className="bg-white dark:bg-[#0c0c0f] w-full max-w-md modal-max-h overflow-y-auto rounded-2xl border border-zinc-200 dark:border-zinc-800 shadow-2xl p-5 space-y-4"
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
