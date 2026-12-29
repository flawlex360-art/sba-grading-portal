import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Award,
  ChevronDown,
  FileCode,
  FileSpreadsheet,
  LayoutDashboard,
  Lock,
  MessageSquare,
  ShieldCheck,
  TrendingUp,
  Users,
} from 'lucide-react';
import {
  doc,
  FieldPath,
  runTransaction,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import toast from 'react-hot-toast';
import { db } from '../utils/firebase';
import Dashboard from './Dashboard';
import Roster from './Roster';
import Gradebook from './Gradebook';
import KgAssessmentBook from './KgAssessmentBook';
import ConsolidatedView from './ConsolidatedView';
import ConsolidatedRecords from './ConsolidatedRecords';
import ReportEditor from './ReportEditor';
import TrendAnalysis from './TrendAnalysis';
import ParentsSmsTab from './ParentsSmsTab';
import { computeClassResults } from '../utils/calculations';
import { SCHOOL_LEVELS } from '../constants/curriculum';
import {
  DEFAULT_CONDUCT,
  DEFAULT_INTEREST,
  DEFAULT_REMARKS,
  KG_CLASSES_DROPLIST,
  KG_CONDUCT,
  KG_INTEREST,
  KG_REMARKS,
} from '../constants/dropList';
import {
  getOrderedTermOptions,
  isTermLocked,
  isTermSelectable,
  normalizeTermKey,
  termKeyToMetadataWord,
} from '../utils/rolloverHelpers';
import {
  DEFAULT_NEXT_TERM_BEGINS,
  DEFAULT_TERM_DATE,
  DEFAULT_TIMES_OPEN,
  REPORT_PRINT_MODES,
  appendSmsLogInDoc,
  buildClassTermMetadata,
  buildTeacherSubjectInfo,
  deleteParentReportsInDoc,
  executeAtomicLearnerTransfer,
  isPlaceholderTeacherName,
  normalizeGatewayConfig,
  normalizeReportPrintMode,
  publishParentReportsInDoc,
  recordInstitutionSmsUsageTransaction,
  resolveHeadTeacherName,
  resolveSchoolLevel,
  saveBatchStudentPromotionsTransaction,
  saveParentContactsTransaction,
  saveStudentReportTransaction,
} from '../utils/schoolDataHandlers';
import { patchNavState } from '../utils/sessionPersistence';
import { appHistory } from '../utils/mobileUxHelpers';

const WORKSPACE_TABS = [
  { id: 'dashboard', name: 'Home', icon: LayoutDashboard },
  { id: 'roster', name: 'Roster', icon: Users },
  { id: 'gradebook', name: 'Gradebook', icon: FileSpreadsheet },
  { id: 'positions', name: 'Class Overview', icon: Award },
  { id: 'open', name: 'Records', icon: FileCode },
  { id: 'reports', name: 'Report Cards', icon: FileCode },
  { id: 'trends', name: 'Progress & Trends', icon: TrendingUp },
  { id: 'parents', name: 'Parents & SMS', icon: MessageSquare },
];

/**
 * Full 8-tab Class Workspace embedded directly inside the Headteacher's Classes Overview drill-down.
 * Grants the Headteacher immediate read/write access to every tab of the selected class
 * (even when the term is locked for teachers) without leaving the Headteacher portal or
 * disrupting the Term Readiness Tracker.
 */
export default function AdminClassWorkspace({
  selectedClass,
  allClasses = [],
  onSelectClass,
  onBack,
  initialTab = 'positions',
  initialSubjectKey = '',
  initialTerm = '',
  institution,
  adminUser,
  onPackageSaved,
  onSmsPackageUpdated,
  setPrintAll,
  setPrintSingleStudent,
  setPrintData,
  onClassDataLocalPatch,
}) {
  const activeSchoolTerm = institution?.activeTerm || selectedClass?.schoolData?.activeTerm || 'Term 1';
  const [activeTab, setActiveTab] = useState(initialTab || 'positions');
  const [selectedTerm, setSelectedTerm] = useState(initialTerm || activeSchoolTerm);
  const [jumpSubjectKey, setJumpSubjectKey] = useState(initialSubjectKey || '');

  // Keep local state in sync when parent changes selectedClass or jump target
  const prevClassUidRef = useRef(selectedClass?.uid || '');
  useEffect(() => {
    if (selectedClass?.uid !== prevClassUidRef.current) {
      prevClassUidRef.current = selectedClass?.uid || '';
      setSelectedTerm(initialTerm || institution?.activeTerm || selectedClass?.schoolData?.activeTerm || 'Term 1');
    }
  }, [selectedClass?.uid, initialTerm, institution?.activeTerm, selectedClass?.schoolData?.activeTerm]);

  useEffect(() => {
    if (initialTab) setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    setJumpSubjectKey(initialSubjectKey || '');
  }, [initialSubjectKey, selectedClass?.uid]);

  // Persist Headteacher's active workspace tab & term so page refresh lands right back here
  useEffect(() => {
    if (!adminUser?.uid || !selectedClass?.uid) return;
    patchNavState(adminUser.uid, {
      adminSelectedClassUid: selectedClass.uid,
      adminWorkspaceTab: activeTab,
      adminWorkspaceTerm: selectedTerm,
    });
  }, [adminUser?.uid, selectedClass?.uid, activeTab, selectedTerm]);

  // Subscribe to browser/Android Back-Forward route changes while inside Class Workspace
  useEffect(() => {
    return appHistory.subscribeRoute((route) => {
      if (route?.scope !== 'admin' || route.tab !== 'overview') return;
      if (route.classUid && route.classUid === selectedClass?.uid && route.wsTab) {
        setActiveTab(route.wsTab);
      }
    });
  }, [selectedClass?.uid]);

  const navigateWorkspaceTab = (nextTab) => {
    if (!nextTab || nextTab === activeTab) return;
    if (selectedClass?.uid) {
      appHistory.pushRoute(
        {
          scope: 'admin',
          tab: 'overview',
          classUid: selectedClass.uid,
          wsTab: nextTab,
          subjectKey: nextTab === 'gradebook' ? jumpSubjectKey : '',
        },
        `#/admin/overview/class/${selectedClass.uid}/${nextTab}`
      );
    }
    setActiveTab(nextTab);
  };

  // Always start at the top of the page when entering the class workspace, switching classes, or changing class tabs
  // (keyed strictly on selectedClass?.uid and activeTab so live saves/snapshots never disrupt scroll position)
  useLayoutEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const scrollToTop = () => {
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
      if (document.documentElement) document.documentElement.scrollTop = 0;
      if (document.body) document.body.scrollTop = 0;
    };
    scrollToTop();
    const rafId = window.requestAnimationFrame(scrollToTop);
    return () => window.cancelAnimationFrame(rafId);
  }, [selectedClass?.uid, activeTab]);

  const classUid = selectedClass?.uid || '';
  const schoolData = selectedClass?.schoolData || null;
  const schoolDataRef = useRef(schoolData);
  schoolDataRef.current = schoolData;

  const { level: classLevelType, subjectMap, subjectsList, teacherSubjects } = useMemo(
    () => buildTeacherSubjectInfo(selectedClass, schoolData?.metadata, institution),
    [selectedClass, schoolData?.metadata, institution]
  );
  const isKgMode = classLevelType === SCHOOL_LEVELS.KG;

  const termData = schoolData?.terms || {};
  const currentTermBucket = termData?.[selectedTerm] || { students: [], grades: {}, rosterVersion: 0 };
  const currentStudents = Array.isArray(currentTermBucket.students) ? currentTermBucket.students : [];
  const currentGrades = currentTermBucket.grades && typeof currentTermBucket.grades === 'object' ? currentTermBucket.grades : {};
  const currentRosterVersion = Number(currentTermBucket.rosterVersion || 0);

  const currentStudentsRef = useRef(currentStudents);
  currentStudentsRef.current = currentStudents;
  const rosterVersionRef = useRef(currentRosterVersion);
  rosterVersionRef.current = currentRosterVersion;

  const mergedMetadata = useMemo(
    () =>
      buildClassTermMetadata({
        classData: schoolData,
        selectedTeacher: selectedClass,
        institution,
        selectedTerm,
      }),
    [schoolData, selectedClass, institution, selectedTerm]
  );

  const defaultDropLists = useMemo(() => {
    if (schoolData?.dropLists) return schoolData.dropLists;
    return {
      conduct: isKgMode ? [...KG_CONDUCT] : [...DEFAULT_CONDUCT],
      interest: isKgMode ? [...KG_INTEREST] : [...DEFAULT_INTEREST],
      remarks: isKgMode ? [...KG_REMARKS] : [...DEFAULT_REMARKS],
      classes: isKgMode
        ? [...KG_CLASSES_DROPLIST]
        : classLevelType === SCHOOL_LEVELS.PRIMARY
          ? ['BS. 1', 'BS. 2', 'BS. 3', 'BS. 4', 'BS. 5', 'BS. 6']
          : ['BS. 7', 'BS. 8', 'BS. 9'],
    };
  }, [schoolData?.dropLists, isKgMode, classLevelType]);

  const computedResults = useMemo(() => {
    if (currentStudents.length === 0) return [];
    return computeClassResults(currentStudents, currentGrades, subjectsList, subjectMap, {
      formula: institution?.gradingFormula || 'default',
      level: classLevelType,
      classLevel: mergedMetadata.classLevel,
    });
  }, [currentStudents, currentGrades, subjectsList, subjectMap, institution?.gradingFormula, classLevelType, mergedMetadata.classLevel]);

  const smsGatewayConfig = useMemo(
    () => normalizeGatewayConfig(schoolData?.smsGatewayConfig),
    [schoolData?.smsGatewayConfig]
  );
  const smsLogs = Array.isArray(schoolData?.smsLogs) ? schoolData.smsLogs : [];

  const isLockedForTeachers = isTermLocked(institution, selectedTerm);
  const isHistoricalTerm = normalizeTermKey(selectedTerm) !== normalizeTermKey(activeSchoolTerm);
  const headActorName =
    resolveHeadTeacherName(institution, mergedMetadata) || adminUser?.email || 'Headteacher';
  const adminEmail = adminUser?.email || 'admin@school.com';

  // Ensure a brand-new teacher without a schools/{uid} doc yet gets a clean doc before transactional updates
  const ensureSchoolDocExists = async () => {
    if (!classUid || schoolDataRef.current) return;
    const mappedTerm = normalizeTermKey(activeSchoolTerm);
    const seed = {
      institutionId: institution?.id || '',
      metadata: {
        ...mergedMetadata,
        term: termKeyToMetadataWord(mappedTerm),
        level: classLevelType,
      },
      students: [],
      grades: {},
      activeTerm: mappedTerm,
      terms: {
        'Term 1': { grades: {}, students: [], rosterVersion: 0 },
        'Term 2': { grades: {}, students: [], rosterVersion: 0 },
        'Term 3': { grades: {}, students: [], rosterVersion: 0 },
      },
      dropLists: defaultDropLists,
    };
    await setDoc(doc(db, 'schools', classUid), seed, { merge: true });
    if (typeof onClassDataLocalPatch === 'function') {
      onClassDataLocalPatch(classUid, () => seed);
    }
  };

  const patchLocalSchoolData = (updater) => {
    if (typeof onClassDataLocalPatch === 'function' && classUid) {
      onClassDataLocalPatch(classUid, updater);
    }
  };

  // 1. Home / Metadata save
  const handleSaveMetadata = async (newMeta) => {
    if (!classUid) return;
    await ensureSchoolDocExists();
    const lockedHeadName = resolveHeadTeacherName(institution, mergedMetadata);
    const cleanTeacherName = String(newMeta?.teacherName || '').trim();
    const parsedTimesOpen = parseInt(String(newMeta?.timesOpen ?? ''), 10);
    const nextTimesOpen =
      Number.isFinite(parsedTimesOpen) && parsedTimesOpen >= 1
        ? parsedTimesOpen
        : Number(mergedMetadata?.timesOpen) || DEFAULT_TIMES_OPEN;
    const nextDate = String(newMeta?.date ?? mergedMetadata?.date ?? DEFAULT_TERM_DATE).trim();
    const nextReopen = String(newMeta?.nextTermBegins ?? mergedMetadata?.nextTermBegins ?? DEFAULT_NEXT_TERM_BEGINS).trim();
    const nowIso = new Date().toISOString();

    const sanitizedMeta = {
      ...(schoolDataRef.current?.metadata || {}),
      ...(newMeta || {}),
      teacherName: cleanTeacherName,
      headTeacherName: lockedHeadName,
      timesOpen: nextTimesOpen,
      date: nextDate,
      nextTermBegins: nextReopen,
      timesOpenUpdatedAt: nowIso,
      termSettingsUpdatedAt: nowIso,
      termSettingsCustomized: true,
    };

    try {
      await setDoc(doc(db, 'schools', classUid), { metadata: sanitizedMeta }, { merge: true });
      if (cleanTeacherName && !isPlaceholderTeacherName(cleanTeacherName)) {
        await updateDoc(doc(db, 'teachers', classUid), { name: cleanTeacherName }).catch(() => {});
      }
      patchLocalSchoolData((prev) => ({ ...(prev || {}), metadata: sanitizedMeta }));
    } catch (err) {
      console.error('Headteacher class metadata save failed:', err);
      toast.error('Failed to save class settings.');
    }
  };

  // 2. Roster save (atomic transaction with rosterVersion + snMap grade remapping)
  const handleSaveRoster = async (newRoster, snMap = null) => {
    if (!classUid) return;
    await ensureSchoolDocExists();
    const schoolRef = doc(db, 'schools', classUid);
    let finalGrades = { ...currentGrades };
    let nextVer = (rosterVersionRef.current || 0) + 1;

    await runTransaction(db, async (tx) => {
      const snap = await tx.get(schoolRef);
      const sData = snap.exists() ? snap.data() : {};
      const serverTermData = sData.terms?.[selectedTerm] || {};
      const serverGrades = serverTermData.grades || currentGrades || {};
      nextVer = (serverTermData.rosterVersion || 0) + 1;

      if (snMap) {
        const remapped = {};
        Object.keys(serverGrades).forEach((subject) => {
          remapped[subject] = {};
          Object.keys(serverGrades[subject] || {}).forEach((oldSn) => {
            const newSn = snMap[oldSn];
            if (newSn) {
              remapped[subject][newSn] = serverGrades[subject][oldSn];
            }
          });
        });
        finalGrades = remapped;
        tx.update(
          schoolRef,
          new FieldPath('terms', selectedTerm, 'students'),
          newRoster,
          new FieldPath('terms', selectedTerm, 'grades'),
          finalGrades,
          new FieldPath('terms', selectedTerm, 'rosterVersion'),
          nextVer
        );
      } else {
        finalGrades = serverGrades;
        tx.update(
          schoolRef,
          new FieldPath('terms', selectedTerm, 'students'),
          newRoster,
          new FieldPath('terms', selectedTerm, 'rosterVersion'),
          nextVer
        );
      }
    });

    rosterVersionRef.current = nextVer;
    currentStudentsRef.current = newRoster;
    patchLocalSchoolData((prev) => ({
      ...(prev || {}),
      terms: {
        ...(prev?.terms || {}),
        [selectedTerm]: {
          ...(prev?.terms?.[selectedTerm] || {}),
          students: newRoster,
          grades: finalGrades,
          rosterVersion: nextVer,
        },
      },
    }));
  };

  const availableTransferClasses = useMemo(
    () => (Array.isArray(allClasses) ? allClasses.filter((c) => c?.uid && c.uid !== classUid) : []),
    [allClasses, classUid]
  );

  // 2b. Atomic Inter-Class Learner Transfer / Late Promotion
  const handleMoveLearners = async ({ selectedSns, targetClass, carryOverGrades }) => {
    if (!classUid || !targetClass?.uid || !Array.isArray(selectedSns) || selectedSns.length === 0) {
      return false;
    }
    try {
      await ensureSchoolDocExists();

      // Prepare clean fallback seed in case destination teacher has never logged in yet
      const destLevel = resolveSchoolLevel(targetClass.assignedClass, targetClass.level);
      const destIsKg = destLevel === SCHOOL_LEVELS.KG;
      const destMeta = buildClassTermMetadata({
        classData: targetClass.schoolData || null,
        selectedTeacher: targetClass,
        institution,
        selectedTerm,
      });
      const destClassSeed = {
        institutionId: institution?.id || '',
        metadata: {
          ...destMeta,
          term: termKeyToMetadataWord(normalizeTermKey(activeSchoolTerm)),
          level: destLevel,
        },
        students: [],
        grades: {},
        activeTerm: normalizeTermKey(activeSchoolTerm),
        terms: {
          'Term 1': { grades: {}, students: [], rosterVersion: 0 },
          'Term 2': { grades: {}, students: [], rosterVersion: 0 },
          'Term 3': { grades: {}, students: [], rosterVersion: 0 },
        },
        dropLists: {
          conduct: destIsKg ? [...KG_CONDUCT] : [...DEFAULT_CONDUCT],
          interest: destIsKg ? [...KG_INTEREST] : [...DEFAULT_INTEREST],
          remarks: destIsKg ? [...KG_REMARKS] : [...DEFAULT_REMARKS],
          classes: destIsKg
            ? [...KG_CLASSES_DROPLIST]
            : destLevel === SCHOOL_LEVELS.PRIMARY
              ? ['BS. 1', 'BS. 2', 'BS. 3', 'BS. 4', 'BS. 5', 'BS. 6']
              : ['BS. 7', 'BS. 8', 'BS. 9'],
        },
      };

      const result = await executeAtomicLearnerTransfer({
        db,
        sourceUid: classUid,
        destUid: targetClass.uid,
        destClassSeed,
        termKey: selectedTerm,
        selectedSns,
        sourceClassLevel: mergedMetadata.classLevel || selectedClass?.assignedClass || '',
        destClassLevel: targetClass.assignedClass || '',
        carryOverGrades: Boolean(carryOverGrades),
      });

      rosterVersionRef.current = result.nextSourceRosterVersion;
      currentStudentsRef.current = result.nextSourceStudents;

      // Immediately update BOTH source and destination classes in local Headteacher portal state
      patchLocalSchoolData((prev) => ({
        ...(prev || {}),
        terms: {
          ...(prev?.terms || {}),
          [selectedTerm]: {
            ...(prev?.terms?.[selectedTerm] || {}),
            students: result.nextSourceStudents,
            grades: result.nextSourceGrades,
            rosterVersion: result.nextSourceRosterVersion,
          },
        },
      }));

      if (typeof onClassDataLocalPatch === 'function') {
        onClassDataLocalPatch(targetClass.uid, (prevDest) => {
          if (!prevDest && result.seededDestDoc) {
            return result.seededDestDoc;
          }
          return {
            ...(prevDest || destClassSeed),
            terms: {
              ...(prevDest?.terms || destClassSeed.terms),
              [selectedTerm]: {
                ...(prevDest?.terms?.[selectedTerm] || {}),
                students: result.nextDestStudents,
                grades: result.nextDestGrades,
                rosterVersion: result.nextDestRosterVersion,
              },
            },
          };
        });
      }

      const label = result.movedCount === 1 ? '1 learner' : `${result.movedCount} learners`;
      const dedupNote =
        result.deduplicatedNames?.length > 0
          ? ` (${result.deduplicatedNames.length} already in ${targetClass.assignedClass} merged cleanly)`
          : '';
      toast.success(`Moved ${label} to ${targetClass.assignedClass}${dedupNote}`);
      return true;
    } catch (err) {
      console.error('Atomic learner transfer failed:', err);
      toast.error(err?.message || 'Failed to move learners. Please try again.');
      return false;
    }
  };

  // 3. Gradebook / KG single & multi-subject save (atomic transaction with rosterVersion guard)
  const commitSubjectGradesBatch = async (subjectGradesMap = {}) => {
    const entries = Object.entries(subjectGradesMap || {});
    if (!classUid || entries.length === 0) return { ok: true };

    try {
      await ensureSchoolDocExists();
      const schoolRef = doc(db, 'schools', classUid);
      const localStudentsSnap = Array.isArray(currentStudentsRef.current) ? currentStudentsRef.current : [];
      const localRosterVer = rosterVersionRef.current || 0;

      await runTransaction(db, async (tx) => {
        const snap = await tx.get(schoolRef);
        if (!snap.exists()) {
          throw new Error('Class record does not exist.');
        }
        const sData = snap.data();
        const serverTermData = sData.terms?.[selectedTerm] || {};
        const serverVer = serverTermData.rosterVersion || 0;
        const serverStudents = serverTermData.students || [];

        const snChanged =
          serverStudents.length !== localStudentsSnap.length ||
          serverStudents.some(
            (st, idx) => st.sn !== localStudentsSnap[idx]?.sn || st.name !== localStudentsSnap[idx]?.name
          );

        if ((serverVer !== localRosterVer && serverVer > 0) || snChanged) {
          const err = new Error('ROSTER_VERSION_MISMATCH');
          err.code = 'ROSTER_VERSION_MISMATCH';
          throw err;
        }

        const auditMeta = {
          updatedBy: adminUser?.uid || 'headteacher',
          updatedByName: `${headActorName} (Headteacher)`,
          updatedAt: new Date().toISOString(),
        };

        const fieldArgs = [];
        entries.forEach(([subjectKey, subjectGrades]) => {
          fieldArgs.push(
            new FieldPath('terms', selectedTerm, 'grades', subjectKey),
            subjectGrades,
            new FieldPath('terms', selectedTerm, 'gradeMeta', subjectKey),
            auditMeta
          );
        });
        tx.update(schoolRef, ...fieldArgs);
      });

      patchLocalSchoolData((prev) => ({
        ...(prev || {}),
        terms: {
          ...(prev?.terms || {}),
          [selectedTerm]: {
            ...(prev?.terms?.[selectedTerm] || {}),
            grades: {
              ...(prev?.terms?.[selectedTerm]?.grades || {}),
              ...subjectGradesMap,
            },
          },
        },
      }));
      return { ok: true };
    } catch (err) {
      if (err?.code === 'ROSTER_VERSION_MISMATCH' || err?.message === 'ROSTER_VERSION_MISMATCH') {
        toast.error('The class roster was just updated by someone else. Refreshing live data...', {
          duration: 4000,
        });
        return { ok: false, code: 'ROSTER_VERSION_MISMATCH' };
      }
      const isOffline =
        (typeof navigator !== 'undefined' && navigator.onLine === false) ||
        err?.code === 'unavailable';
      if (!isOffline) {
        console.error('Headteacher gradebook save failed:', err);
        toast.error('Failed to save marks. Please check your connection.');
      }
      return { ok: false, offline: isOffline, error: err };
    }
  };

  const handleSaveGrades = (subjectKey, subjectGrades) =>
    commitSubjectGradesBatch({ [subjectKey]: subjectGrades });

  const handleSaveMultipleSubjects = (subjectGradesMap) =>
    commitSubjectGradesBatch(subjectGradesMap);

  // 4. Report Editor save
  const handleSaveStudentReport = async (updatedStudent) => {
    if (!classUid || !updatedStudent) return;
    try {
      const nextStudents = await saveStudentReportTransaction({
        db,
        targetDocId: classUid,
        termKey: selectedTerm,
        updatedStudent,
        fallbackStudents: currentStudentsRef.current,
      });
      if (nextStudents) {
        patchLocalSchoolData((prev) => ({
          ...(prev || {}),
          terms: {
            ...(prev?.terms || {}),
            [selectedTerm]: {
              ...(prev?.terms?.[selectedTerm] || {}),
              students: nextStudents,
            },
          },
        }));
      }
    } catch (err) {
      console.error('Headteacher report card save error:', err);
      toast.error('Failed to save report card changes.');
    }
  };

  // 4b. Term 3 Batch Promotion Sheet save
  const handleBatchSavePromotions = async (promotedToBySn) => {
    if (!classUid || !promotedToBySn) return false;
    try {
      const nextStudents = await saveBatchStudentPromotionsTransaction({
        db,
        targetDocId: classUid,
        termKey: selectedTerm,
        promotedToBySn,
        fallbackStudents: currentStudentsRef.current,
      });
      if (nextStudents) {
        currentStudentsRef.current = nextStudents;
        patchLocalSchoolData((prev) => ({
          ...(prev || {}),
          terms: {
            ...(prev?.terms || {}),
            [selectedTerm]: {
              ...(prev?.terms?.[selectedTerm] || {}),
              students: nextStudents,
            },
          },
        }));
      }
      toast.success('Promotion decisions saved for all learners');
      return true;
    } catch (err) {
      console.error('Headteacher batch promotion save error:', err);
      toast.error('Failed to save promotion decisions.');
      return false;
    }
  };

  // 5. Parents & SMS handlers
  const handleSaveParentContacts = async (contactUpdatesBySn) => {
    if (!classUid || !contactUpdatesBySn || Object.keys(contactUpdatesBySn).length === 0) return;
    const updatedTermStudentsMap = await saveParentContactsTransaction({
      db,
      targetDocId: classUid,
      activeTerm: selectedTerm,
      contactUpdatesBySn,
      fallbackStudents: currentStudentsRef.current,
    });
    if (!updatedTermStudentsMap) return;
    patchLocalSchoolData((prev) => {
      const nextTerms = { ...(prev?.terms || {}) };
      Object.entries(updatedTermStudentsMap).forEach(([tKey, tStudents]) => {
        nextTerms[tKey] = {
          ...(nextTerms[tKey] || {}),
          students: tStudents,
        };
      });
      return { ...(prev || {}), terms: nextTerms };
    });
  };

  const handleSaveGatewayConfig = async (nextConfig) => {
    if (!classUid) return;
    patchLocalSchoolData((prev) => ({ ...(prev || {}), smsGatewayConfig: nextConfig }));
    await setDoc(doc(db, 'schools', classUid), { smsGatewayConfig: nextConfig }, { merge: true }).catch((e) =>
      console.error('Gateway config sync error:', e)
    );
  };

  const handleAddSmsLog = async (newLog) => {
    if (!classUid) return;
    const prevLogs = schoolDataRef.current?.smsLogs || [];
    const updatedLogs = [newLog, ...prevLogs].slice(0, 50);
    patchLocalSchoolData((prev) => ({ ...(prev || {}), smsLogs: updatedLogs }));
    await appendSmsLogInDoc({ db, targetDocId: classUid, prevLogs, newLog });
  };

  const handlePublishParentReports = async (targetLearners = []) => {
    if (!classUid || !Array.isArray(targetLearners) || targetLearners.length === 0) {
      return { linksBySn: {}, createdTokens: [] };
    }
    const activeLinks = schoolDataRef.current?.activeParentReportLinks || [];
    const result = await publishParentReportsInDoc({
      db,
      targetDocId: classUid,
      targetLearners,
      activeLinks,
      metadata: mergedMetadata,
      institution,
      viewingTerm: selectedTerm,
      teacherUid: classUid,
    });
    patchLocalSchoolData((prev) => ({ ...(prev || {}), activeParentReportLinks: result.activeLinks }));
    return { linksBySn: result.linksBySn, createdTokens: result.createdTokens };
  };

  const handleDeleteParentReports = async (tokens = []) => {
    if (!classUid) return;
    const activeLinks = schoolDataRef.current?.activeParentReportLinks || [];
    const nextTracking = await deleteParentReportsInDoc({
      db,
      targetDocId: classUid,
      tokens,
      activeLinks,
    });
    patchLocalSchoolData((prev) => ({ ...(prev || {}), activeParentReportLinks: nextTracking }));
  };

  const handleRecordSmsUsage = async (creditsConsumed = 0, extra = {}) => {
    if (!institution?.id) return;
    const updatedPkg = await recordInstitutionSmsUsageTransaction({
      db,
      institutionId: institution.id,
      creditsConsumed,
      extra,
    });
    if (updatedPkg && typeof onSmsPackageUpdated === 'function') {
      onSmsPackageUpdated(updatedPkg);
    }
  };

  const termOptions = getOrderedTermOptions(Object.keys(termData), activeSchoolTerm);
  const resolvedTabs = isKgMode
    ? WORKSPACE_TABS.map((t) => (t.id === 'gradebook' ? { ...t, name: 'Progress Book' } : t))
    : WORKSPACE_TABS;

  return (
    <div className="space-y-4 animate-fade-in">
      {/* Persistent Headteacher Class Workspace Header Bar */}
      <div className="glass-card p-3.5 sm:p-4 border border-emerald-200/80 dark:border-emerald-900/60 bg-gradient-to-r from-emerald-50/80 via-white to-white dark:from-emerald-950/30 dark:via-zinc-950 dark:to-zinc-950 rounded-xl no-print space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 flex-wrap min-w-0">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-zinc-700 dark:text-zinc-200 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors shrink-0 shadow-sm"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Readiness Tracker
            </button>

            {/* Quick Class Switcher Dropdown */}
            <div className="relative min-w-[170px] max-w-full">
              <select
                value={classUid}
                onChange={(e) => {
                  const nextCls = allClasses.find((c) => c.uid === e.target.value);
                  if (nextCls && typeof onSelectClass === 'function') {
                    appHistory.pushRoute(
                      {
                        scope: 'admin',
                        tab: 'overview',
                        classUid: nextCls.uid,
                        wsTab: activeTab,
                        subjectKey: '',
                      },
                      `#/admin/overview/class/${nextCls.uid}/${activeTab}`
                    );
                    setJumpSubjectKey('');
                    onSelectClass(nextCls);
                  }
                }}
                aria-label="Switch active class"
                className="w-full appearance-none pl-3 pr-8 py-1.5 rounded-lg text-xs sm:text-sm font-extrabold bg-white dark:bg-zinc-900 text-zinc-900 dark:text-white border border-emerald-300 dark:border-emerald-800 outline-none focus:ring-2 focus:ring-emerald-500/30 cursor-pointer shadow-sm"
              >
                {allClasses.map((cls) => (
                  <option key={cls.uid} value={cls.uid}>
                    {cls.assignedClass} — {cls.name || 'Teacher'}
                  </option>
                ))}
              </select>
              <ChevronDown className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            </div>

            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-300/70 dark:border-emerald-800">
              <ShieldCheck className="w-3 h-3" />
              Headteacher Full Access
            </span>

            {isLockedForTeachers && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800">
                <Lock className="w-3 h-3" />
                Locked for Teachers • Head Can Edit
              </span>
            )}
          </div>

          {/* Term Selector */}
          <div className="flex items-center gap-2 shrink-0">
            <span className="text-[10px] text-zinc-500 uppercase tracking-wider font-bold">Term:</span>
            <select
              value={selectedTerm}
              onChange={(e) => {
                if (!isTermSelectable(e.target.value, activeSchoolTerm)) return;
                setSelectedTerm(e.target.value);
              }}
              className={`appearance-none bg-white dark:bg-zinc-900 border text-xs font-bold rounded-lg px-3 py-1.5 outline-none focus:ring-2 focus:ring-emerald-500/20 ${
                isHistoricalTerm
                  ? 'border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300'
                  : 'border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-200'
              }`}
            >
              {termOptions.map((opt) => (
                <option key={opt.key} value={opt.key} disabled={opt.disabled}>
                  {opt.label} — {mergedMetadata.academicYear || ''}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Full 8-Tab Class Navigation Bar */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-1 border-t border-zinc-200/70 dark:border-zinc-800/80">
          {resolvedTabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => navigateWorkspaceTab(tab.id)}
                className={`flex items-center gap-1.5 px-3 py-2 text-xs font-bold rounded-lg border transition-all whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'border-emerald-500/30 bg-emerald-600 text-white shadow-sm shadow-emerald-600/20'
                    : 'border-transparent text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 hover:text-zinc-900 dark:hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{tab.name}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Subtle Reminder When Editing a Completed Past Term */}
      {isHistoricalTerm && (
        <div className="no-print px-3.5 py-2 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs font-semibold text-amber-800 dark:text-amber-300">
          Viewing completed term ({selectedTerm}). Headteacher edits are enabled — changes will update {selectedTerm} records directly.
        </div>
      )}

      {/* Active Class Tab Content */}
      <div>
        {activeTab === 'dashboard' && (
          <Dashboard
            key={`dash-${classUid}-${selectedTerm}`}
            metadata={mergedMetadata}
            institution={institution}
            onSave={handleSaveMetadata}
            onExportYearlyData={async () => {
              const { exportYearlyData } = await import('../utils/excelExport');
              exportYearlyData(termData, mergedMetadata, teacherSubjects);
            }}
            students={currentStudents}
            computedResults={computedResults}
            teacherSubjects={teacherSubjects}
            isReadOnly={false}
            viewingTerm={selectedTerm}
          />
        )}

        {activeTab === 'roster' && (
          <Roster
            key={`roster-${classUid}-${selectedTerm}`}
            students={currentStudents}
            metadata={mergedMetadata}
            onSave={handleSaveRoster}
            isReadOnly={false}
            canMoveLearners={availableTransferClasses.length > 0}
            availableTransferClasses={availableTransferClasses}
            onMoveLearners={handleMoveLearners}
            viewingTerm={selectedTerm}
          />
        )}

        {activeTab === 'gradebook' && (
          isKgMode ? (
            <KgAssessmentBook
              key={`kg-${classUid}-${selectedTerm}`}
              students={currentStudents}
              gradesStore={currentGrades}
              onSave={handleSaveGrades}
              onSaveMultipleSubjects={handleSaveMultipleSubjects}
              teacherSubjects={teacherSubjects}
              initialSubjectKey={jumpSubjectKey}
              onSubjectChange={(subKey) => {
                if (adminUser?.uid && subKey) {
                  patchNavState(adminUser.uid, { adminWorkspaceSubjectKey: subKey });
                }
              }}
              metadata={mergedMetadata}
              isReadOnly={false}
            />
          ) : (
            <Gradebook
              key={`gb-${classUid}-${selectedTerm}`}
              students={currentStudents}
              gradesStore={currentGrades}
              onSave={handleSaveGrades}
              onSaveMultipleSubjects={handleSaveMultipleSubjects}
              isSubjectTeacherMode={false}
              teacherSubjects={teacherSubjects}
              initialSubjectKey={jumpSubjectKey}
              onSubjectChange={(subKey) => {
                if (adminUser?.uid && subKey) {
                  patchNavState(adminUser.uid, { adminWorkspaceSubjectKey: subKey });
                }
              }}
              isReadOnly={false}
            />
          )
        )}

        {activeTab === 'positions' && (
          currentStudents.length > 0 ? (
            <ConsolidatedView
              computedResults={computedResults}
              teacherSubjects={teacherSubjects}
              metadata={mergedMetadata}
              institution={institution}
              viewingTerm={selectedTerm}
              termData={termData}
            />
          ) : (
            <div className="glass-card p-10 text-center text-zinc-500 text-sm space-y-3">
              <p>
                No learners enrolled in <strong>{selectedClass.assignedClass}</strong> for{' '}
                <strong>{selectedTerm}</strong> yet.
              </p>
              <button
                type="button"
                onClick={() => navigateWorkspaceTab('roster')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm"
              >
                <Users className="w-3.5 h-3.5" />
                Open Roster to Add Learners
              </button>
            </div>
          )
        )}

        {activeTab === 'open' && (
          <ConsolidatedRecords
            students={currentStudents}
            gradesStore={currentGrades}
            teacherSubjects={teacherSubjects}
            viewingTerm={selectedTerm}
            metadata={mergedMetadata}
          />
        )}

        {activeTab === 'reports' && (
          <ReportEditor
            key={`rep-${classUid}-${selectedTerm}`}
            students={currentStudents}
            metadata={mergedMetadata}
            computedResults={computedResults}
            dropLists={defaultDropLists}
            institution={institution}
            onSave={handleSaveStudentReport}
            onBatchSavePromotions={handleBatchSavePromotions}
            onPrintAll={(mode = REPORT_PRINT_MODES.BOTH, promoMap = {}) => {
              if (typeof setPrintData !== 'function' || typeof setPrintAll !== 'function') return;
              setPrintData({
                students: currentStudents,
                metadata: mergedMetadata,
                computedResults,
                teacherSubjects,
                currentUser: { email: adminEmail, uid: classUid },
                printMode: normalizeReportPrintMode(mode),
                promotionMap: promoMap && typeof promoMap === 'object' ? promoMap : {},
              });
              setPrintAll(true);
              setTimeout(() => window.print(), 300);
            }}
            onPrintSingle={(s, mode = REPORT_PRINT_MODES.BOTH, promoMap = {}) => {
              if (typeof setPrintData !== 'function' || typeof setPrintSingleStudent !== 'function') return;
              setPrintData({
                students: [s],
                metadata: mergedMetadata,
                computedResults,
                teacherSubjects,
                currentUser: { email: adminEmail, uid: classUid },
                printMode: normalizeReportPrintMode(mode),
                promotionMap: promoMap && typeof promoMap === 'object' ? promoMap : {},
              });
              setPrintSingleStudent(s);
              setTimeout(() => window.print(), 300);
            }}
            teacherSubjects={teacherSubjects}
            viewingTerm={selectedTerm}
            isReadOnly={false}
            termData={termData}
          />
        )}

        {activeTab === 'trends' && (
          <TrendAnalysis
            termData={termData}
            students={currentStudents}
            metadata={mergedMetadata}
            teacherSubjects={teacherSubjects}
          />
        )}

        {activeTab === 'parents' && (
          <ParentsSmsTab
            key={`sms-${classUid}-${selectedTerm}`}
            students={currentStudents}
            computedResults={computedResults}
            teacherSubjects={teacherSubjects}
            metadata={mergedMetadata}
            viewingTerm={selectedTerm}
            onSaveParentContacts={handleSaveParentContacts}
            gatewayConfig={smsGatewayConfig}
            onSaveGatewayConfig={handleSaveGatewayConfig}
            institution={institution}
            onRecordSmsUsage={handleRecordSmsUsage}
            smsLogs={smsLogs}
            onAddSmsLog={handleAddSmsLog}
            onPublishParentReports={handlePublishParentReports}
            onDeleteParentReports={handleDeleteParentReports}
            onGoToRoster={() => navigateWorkspaceTab('roster')}
            isReadOnly={false}
          />
        )}
      </div>
    </div>
  );
}
