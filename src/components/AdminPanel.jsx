import React, { useState, useEffect, useRef, Suspense } from 'react';
import { db, createTeacherUser, updateTeacherPassword, deleteTeacherAccount, resetTeacherPassword } from '../utils/firebase';
import { collection, doc, setDoc, updateDoc, getDocs, getDoc, deleteDoc, writeBatch, query, where, onSnapshot } from 'firebase/firestore';
import { 
  UserPlus, Users, LogOut, Shield, CheckCircle, AlertCircle, Sparkles, 
  Sun, Moon, Pencil, Check, X, Trash2, Server, CloudUpload, RefreshCw, Eye, EyeOff, FastForward,
  LayoutDashboard, FileSpreadsheet, Archive, Printer, Settings, BookOpen, MessageSquare, Package, Calendar, GraduationCap,
  Lock, Unlock, CheckCircle2, ClipboardCheck
} from 'lucide-react';
import toast from 'react-hot-toast';
import { NetworkSyncBanner, PwaInstallButton } from './NetworkSyncBanner';
import SchoolSmsConfigPanel from './SchoolSmsConfigPanel';
import MobileBottomNav from './MobileBottomNav';
import MobileHeaderMenu from './MobileHeaderMenu';
import SchoolCrestImage from './SchoolCrestImage';
import { BECE_MOCK_ROLE, isBeceMockEnabledForInstitution, isBeceMockProfile } from '../utils/beceMockEngine';
import { lazyWithRetry } from '../utils/lazyWithRetry';
import { appHistory, useAndroidBackButton } from '../utils/mobileUxHelpers';
import { computeClassResults } from '../utils/calculations';

const ReportEditor = lazyWithRetry(() => import('./ReportEditor'));
const ReportCard = lazyWithRetry(() => import('./ReportCard'));
const ParentsSmsTab = lazyWithRetry(() => import('./ParentsSmsTab'));
const AdminBasic9MocksTab = lazyWithRetry(() => import('./AdminBasic9MocksTab'));
const AdminClassWorkspace = lazyWithRetry(() => import('./AdminClassWorkspace'));
import {
  SCHOOL_LEVELS,
  ALL_CLASSES_LIST,
  KG_LEARNING_AREAS,
  PRIMARY_SUBJECTS_LIST,
  JHS_SUBJECTS_LIST,
  isJhsClass,
  resolveSchoolLevel,
  getInstitutionDisabledSubjectKeys,
  filterActiveSubjectsForLevel,
  getDefaultSubjectsListForLevel,
  getInitialSelectedSubjectKeysForLevel,
} from '../constants/curriculum';
import {
  DEFAULT_CONDUCT,
  DEFAULT_INTEREST,
  DEFAULT_REMARKS,
  KG_CONDUCT,
  KG_INTEREST,
  KG_REMARKS,
  KG_CLASSES_DROPLIST,
} from '../constants/dropList';
import {
  normalizeTermKey,
  termKeyToMetadataWord,
  isTermSelectable,
  isTermLocked,
  getOrderedTermOptions,
} from '../utils/rolloverHelpers';
import { computeSchoolTermReadiness } from '../utils/readinessHelpers';
import {
  buildTeacherSubjectInfo,
  buildClassTermMetadata,
  groupAndSortClassesByLevel,
  getClassSubjectStatus,
  computeClassSubjectTogglePlan,
  buildSchoolSettingsDiffPatch,
  resolveHeadTeacherName,
  isPlaceholderTeacherName,
  resolveSyncedTeacherName,
  DEFAULT_TERM_DATE,
  DEFAULT_NEXT_TERM_BEGINS,
  DEFAULT_TIMES_OPEN,
  sanitizeWholeNumberInput,
  REPORT_PRINT_MODES,
  normalizeReportPrintMode,
  normalizeGatewayConfig,
  saveStudentReportTransaction,
  saveBatchStudentPromotionsTransaction,
  saveParentContactsTransaction,
  publishParentReportsInDoc,
  deleteParentReportsInDoc,
  appendSmsLogInDoc,
  recordInstitutionSmsUsageTransaction,
} from '../utils/schoolDataHandlers';
import {
  VALID_ADMIN_TABS,
  VALID_WORKSPACE_TABS,
  patchNavState,
  readNavState,
  resolveValidTab,
} from '../utils/sessionPersistence';

export default function AdminPanel({ adminUser, onLogout, theme, toggleTheme, institution: propInstitution, onInstitutionUpdate }) {
  const [adminTab, setAdminTab] = useState(() => {
    const saved = readNavState(adminUser?.uid);
    return resolveValidTab(saved.adminTab, VALID_ADMIN_TABS, 'accounts');
  });
  const [teachers, setTeachers] = useState([]);
  const [teachersLoading, setTeachersLoading] = useState(true);
  const [institution, setInstitution] = useState(propInstitution);
  const [editingSubjectTeacherId, setEditingSubjectTeacherId] = useState('');

  useEffect(() => {
    if (adminUser?.uid && adminTab) {
      patchNavState(adminUser.uid, { adminTab });
    }
  }, [adminUser?.uid, adminTab]);

  const navigateAdminTab = (nextTab) => {
    if (!nextTab) return;
    if (nextTab === adminTab) {
      // Tapping "Overview" while inside a Class Workspace steps cleanly back to Readiness Tracker
      if (nextTab === 'overview' && window.history.state?.route?.classUid) {
        appHistory.pushRoute({ scope: 'admin', tab: 'overview', classUid: '' }, '#/admin/overview');
        window.dispatchEvent(new CustomEvent('websba:admin-overview-home'));
      }
      return;
    }
    appHistory.pushRoute(
      { scope: 'admin', tab: nextTab, classUid: '' },
      `#/admin/${nextTab}`
    );
    setAdminTab(nextTab);
  };

  useEffect(() => {
    if (!window.history.state?.__websba) {
      const savedNav = readNavState(adminUser?.uid);
      if (adminTab === 'overview' && savedNav.adminSelectedClassUid) {
        const wsTab = resolveValidTab(savedNav.adminWorkspaceTab, VALID_WORKSPACE_TABS, 'positions');
        appHistory.replaceRoute(
          {
            scope: 'admin',
            tab: 'overview',
            classUid: savedNav.adminSelectedClassUid,
            wsTab,
            subjectKey: savedNav.adminWorkspaceSubjectKey || '',
          },
          `#/admin/overview/class/${savedNav.adminSelectedClassUid}/${wsTab}`
        );
      } else {
        appHistory.replaceRoute(
          { scope: 'admin', tab: adminTab, classUid: '' },
          `#/admin/${adminTab}`
        );
      }
    }

    return appHistory.subscribeRoute((route) => {
      if (route?.scope !== 'admin') return;
      if (route.tab) {
        setAdminTab(route.tab);
      }
    });
  }, [adminUser?.uid]);

  const handlePackageSaved = (updated) => {
    const next = institution ? { ...institution, ...updated } : updated;
    setInstitution(next);
    if (typeof onInstitutionUpdate === 'function' && next) {
      onInstitutionUpdate(next);
    }
  };

  const handleSmsPackageUpdated = (updatedPkg) => {
    if (!updatedPkg) return;
    setInstitution((prev) => (prev ? { ...prev, smsPackage: updatedPkg } : prev));
    if (typeof onInstitutionUpdate === 'function') {
      onInstitutionUpdate((prev) => (prev ? { ...prev, smsPackage: updatedPkg } : prev));
    }
  };

  const handleToggleTermLock = async (termKey) => {
    if (!institution?.id) return false;
    const normalized = normalizeTermKey(termKey || institution?.activeTerm || 'Term 1');
    const currentlyLocked = isTermLocked(institution, normalized);
    const nextLocked = !currentlyLocked;
    const nextLockedTerms = {
      ...(institution.lockedTerms && typeof institution.lockedTerms === 'object' ? institution.lockedTerms : {}),
      [normalized]: nextLocked,
    };

    try {
      await setDoc(
        doc(db, "institutions", institution.id),
        { lockedTerms: nextLockedTerms },
        { merge: true }
      );
      handlePackageSaved({ lockedTerms: nextLockedTerms });
      toast.success(
        nextLocked
          ? `${normalized} locked — teachers can no longer alter marks, rosters, or reports until unlocked.`
          : `${normalized} unlocked — teachers can now make edits again.`,
        { duration: 4000 }
      );
      return true;
    } catch (err) {
      console.error("Failed to toggle term lock:", err);
      toast.error("Could not update term lock status. Please check your connection.");
      return false;
    }
  };

  const handleSaveSchoolTermDefaults = async ({ nextValues, prevValues }) => {
    if (!institution?.id) {
      return { ok: false, skipped: true };
    }

    const nowIso = new Date().toISOString();
    const diff = buildSchoolSettingsDiffPatch({ nextValues, prevValues, nowIso });
    if (!diff.hasChanges) {
      return { ok: true, skipped: true, committedSnapshot: diff.committedSnapshot };
    }

    try {
      await setDoc(doc(db, "institutions", institution.id), diff.instPatch, { merge: true });

      // Surgically update ONLY changed default leaf fields on each Form Master's class doc
      // without touching grades, rosters, attendance, conduct, remarks, teacher names, or roll numbers
      const classTeacherDocs = teachers.filter(
        (t) =>
          t.uid &&
          t.role !== 'subject_teacher' &&
          t.assignedClass !== 'Subject Teacher' &&
          !isBeceMockProfile(t)
      );
      if (classTeacherDocs.length > 0 && Object.keys(diff.classDocPatch).length > 0) {
        await Promise.allSettled(
          classTeacherDocs.map((t) => updateDoc(doc(db, "schools", t.uid), diff.classDocPatch))
        );
      }

      handlePackageSaved(diff.instPatch);
      return { ok: true, skipped: false, committedSnapshot: diff.committedSnapshot };
    } catch (err) {
      console.error("Failed to auto-save school settings:", err);
      toast.error("Failed to auto-save school settings. Please check your connection.");
      return { ok: false, skipped: false };
    }
  };

  const handleToggleClassSubject = async (targetClass, subjectObj, shouldRemove) => {
    if (!institution?.id || !targetClass?.uid || !subjectObj?.key) {
      toast.error("Please select a class and subject first.");
      return false;
    }

    const plan = computeClassSubjectTogglePlan({
      targetClass,
      subjectObj,
      shouldRemove,
      teachers,
      institution,
    });
    if (plan.error) {
      toast.error(plan.error);
      return false;
    }

    const targetName = String(subjectObj.name || subjectObj.key).trim();
    const className = targetClass.assignedClass || 'Selected Class';

    try {
      const batch = writeBatch(db);
      batch.update(doc(db, "teachers", plan.targetUid), plan.targetPatch);

      if (Array.isArray(plan.institutionNextDisabled)) {
        batch.set(
          doc(db, "institutions", institution.id),
          { disabledSubjects: plan.institutionNextDisabled },
          { merge: true }
        );
      }

      (plan.otherTeacherPatches || []).forEach(({ uid, patch }) => {
        if (uid && patch && Object.keys(patch).length > 0) {
          batch.update(doc(db, "teachers", uid), patch);
        }
      });

      await batch.commit();

      if (Array.isArray(plan.institutionNextDisabled)) {
        handlePackageSaved({ disabledSubjects: plan.institutionNextDisabled });
      }
      await fetchTeachersList();

      toast.success(
        shouldRemove
          ? `"${targetName}" removed from ${className}. Hidden from teacher portals and report cards.`
          : `"${targetName}" is now active in ${className}.`
      );
      return true;
    } catch (err) {
      console.error("Failed updating class subject:", err);
      toast.error(`Failed to ${shouldRemove ? 'remove' : 'restore'} "${targetName}" for ${className}.`);
      return false;
    }
  };

  useEffect(() => {
    if (propInstitution) {
      setInstitution(propInstitution);
    } else if (adminUser?.email) {
      const fetchInstitution = async () => {
        try {
          const q = query(collection(db, "institutions"), where("adminEmail", "==", adminUser.email.toLowerCase().trim()));
          const snap = await getDocs(q);
          if (!snap.empty) {
            const instDocs = snap.docs.map(d => ({ id: d.id, ...d.data() }));
            instDocs.sort((a,b) => (a.createdAt || a.id).localeCompare(b.createdAt || b.id));
            setInstitution(instDocs[0]);
          }
        } catch(e) {
          console.error(e);
        }
      };
      fetchInstitution();
    }
  }, [propInstitution, adminUser]);
  
  // Print State
  const [printAll, setPrintAll] = useState(false);
  const [printSingleStudent, setPrintSingleStudent] = useState(null);
  const [printData, setPrintData] = useState(null);

  const fetchTeachersList = async () => {
    if (!institution || !institution.id) {
      setTeachers([]);
      setTeachersLoading(false);
      return;
    }
    setTeachersLoading(true);
    try {
      const q = query(collection(db, "teachers"), where("institutionId", "==", institution.id));
      const snap = await getDocs(q);
      const list = [];
      snap.forEach(teacherDoc => {
        const data = teacherDoc.data();

        // Incomplete / Corrupted Record Guard
        if (!data.email) return;

        // Strict Tenant Boundary Guard: Document institutionId MUST match institution.id
        if (data.institutionId !== institution.id) return;

        // Admin & System User Exclusion Guard
        const isNotTeacher = data.isAdmin || 
                             data.isSeniorSuperUser || 
                             data.email === 'admin@school.com' || 
                             data.email === 'system@flawlex.com' || 
                             data.email === institution?.adminEmail || 
                             data.assignedClass === 'System';

        if (!isNotTeacher) {
          list.push({ uid: teacherDoc.id, ...data, name: data.name || 'New Teacher' });
        }
      });

      // Hydrate & self-heal teacher names from schools/{uid}.metadata.teacherName so names
      // entered by teachers on their Home tab always show on the Headteacher's portal
      const classTeachers = list.filter(
        (t) =>
          t.role !== 'subject_teacher' &&
          t.assignedClass !== 'Subject Teacher' &&
          !isBeceMockProfile(t)
      );
      if (classTeachers.length > 0) {
        const schoolSnaps = await Promise.allSettled(
          classTeachers.map((t) => getDoc(doc(db, "schools", t.uid)))
        );
        const backfillWrites = [];
        classTeachers.forEach((t, idx) => {
          const res = schoolSnaps[idx];
          if (res?.status !== 'fulfilled' || !res.value?.exists()) return;
          const schoolData = res.value.data();
          const resolvedName = resolveSyncedTeacherName(t.name, schoolData?.metadata?.teacherName);
          if (resolvedName !== String(t.name || '').trim()) {
            t.name = resolvedName;
            if (!isPlaceholderTeacherName(resolvedName)) {
              backfillWrites.push(
                updateDoc(doc(db, "teachers", t.uid), { name: resolvedName }).catch(() => {})
              );
            }
          }
        });
        if (backfillWrites.length > 0) {
          Promise.allSettled(backfillWrites);
        }
      }

      list.sort((a,b) => new Date(b.createdDate) - new Date(a.createdDate));
      setTeachers(list);
    } catch (err) {
      console.error("Failed to load teachers", err);
    } finally {
      setTeachersLoading(false);
    }
  };

  useEffect(() => {
    if (institution?.id) fetchTeachersList();
  }, [institution?.id]);

  useEffect(() => {
    const handleAfterPrint = () => {
      setPrintAll(false);
      setPrintSingleStudent(null);
    };
    window.addEventListener('afterprint', handleAfterPrint);
    return () => window.removeEventListener('afterprint', handleAfterPrint);
  }, []);

  const isPrinting = printAll || !!printSingleStudent;


  return (
    <>
      <div className={`min-h-screen bg-zinc-50 dark:bg-[#09090b] text-zinc-900 dark:text-zinc-100 font-sans select-none flex flex-col transition-colors duration-300 ${isPrinting ? 'no-print hidden-for-print' : ''}`}>
        
        {/* Top Navbar — Desktop unchanged; Mobile gets compact single-row header with ⋮ menu */}
        <header className="border-b border-zinc-200 dark:border-zinc-800/80 bg-white/80 dark:bg-zinc-950/80 backdrop-blur px-3 sm:px-6 py-2.5 md:py-4 flex items-center justify-between gap-2 md:gap-4 shadow-sm no-print">
          <div className="flex items-center gap-2.5 md:gap-3 min-w-0">
            {institution?.schoolCrestUrl && (
              <SchoolCrestImage src={institution.schoolCrestUrl} className="w-8 h-8 object-contain bg-white rounded p-0.5 shadow-sm shrink-0" alt="Crest" />
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 md:gap-2">
                <span className="font-black tracking-tight text-xs md:text-sm text-zinc-900 dark:text-zinc-100 uppercase truncate">Administrator Panel</span>
                <span className="text-[9px] md:text-[10px] bg-emerald-100 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 px-1.5 md:px-2 py-0.5 rounded-full font-bold border border-emerald-300 dark:border-emerald-700 shrink-0">ADMIN</span>
              </div>
              {institution?.schoolName && (
                <p className="text-[11px] md:text-xs font-bold text-emerald-ink dark:text-emerald-400 tracking-wide truncate mt-0.5">
                  {institution.schoolName}
                </p>
              )}
            </div>
          </div>

          {/* Desktop Controls (unchanged) */}
          <div className="hidden md:flex flex-wrap items-center justify-end gap-2.5 shrink-0">
            <PwaInstallButton compact />
            <button
              onClick={toggleTheme}
              className="p-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-900 transition-colors"
              title="Toggle Light/Dark Mode"
            >
              {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
            </button>
            <button
              onClick={onLogout}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white border border-zinc-200 dark:border-zinc-850 hover:bg-zinc-100 dark:hover:bg-zinc-900 transition-all"
            >
              <LogOut className="w-3.5 h-3.5" />
              Log Out
            </button>
          </div>

          {/* Mobile Compact ⋮ Overflow Menu */}
          <MobileHeaderMenu
            title={institution?.schoolName || 'Administrator'}
            subtitle={adminUser?.email || 'Headteacher Portal'}
            items={[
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
                onClick: onLogout,
              },
            ]}
            renderFooter={() => <PwaInstallButton compact />}
          />
        </header>

        <NetworkSyncBanner />

        {/* Admin Tabs */}
        {(() => {
          const canUseBeceMocks = isBeceMockEnabledForInstitution(institution);
          const effectiveAdminTab = !canUseBeceMocks && adminTab === 'bece_mocks' ? 'accounts' : adminTab;
          const navTabs = [
            { id: 'accounts', name: 'Class Management', shortLabel: 'Classes', icon: Users },
            { id: 'subjects', name: 'Subject Management', shortLabel: 'Subjects', icon: BookOpen },
            { id: 'overview', name: 'Classes Overview', shortLabel: 'Overview', icon: LayoutDashboard },
            { id: 'reports', name: 'Report Cards', shortLabel: 'Reports', icon: FileSpreadsheet },
            ...(canUseBeceMocks ? [{ id: 'bece_mocks', name: 'Basic 9 Mocks', shortLabel: 'Mocks', icon: GraduationCap }] : []),
            { id: 'archives', name: 'Data Archives', shortLabel: 'Archives', icon: Archive },
            { id: 'parents', name: 'Parents & SMS', shortLabel: 'Parents', icon: MessageSquare },
          ];
          const mobilePrimaryIds = ['accounts', 'overview', 'reports', 'parents'];
          const mobilePrimaryTabs = mobilePrimaryIds
            .map((id) => navTabs.find((t) => t.id === id))
            .filter(Boolean);
          const mobileMoreTabs = navTabs.filter((t) => !mobilePrimaryIds.includes(t.id));
          const sbaTeachers = teachers.filter((t) => !isBeceMockProfile(t));
          const sbaFormMasters = sbaTeachers.filter(
            (t) => t.role !== 'subject_teacher' && t.assignedClass !== 'Subject Teacher'
          );
          const mockAccount = teachers.find((t) => isBeceMockProfile(t)) || null;
          return (
            <>
        {/* Desktop Top Navigation Strip (100% unchanged on md+) */}
        <nav className="hidden md:flex bg-white dark:bg-[#0c0c0f] border-b border-zinc-200 dark:border-zinc-800 px-3 md:px-6 py-2 items-center gap-1.5 overflow-x-auto no-scrollbar select-none no-print shadow-sm z-10">
          {navTabs.map(tab => {
            const Icon = tab.icon;
            const isActive = effectiveAdminTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => navigateAdminTab(tab.id)}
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
  
        {/* Main Container */}
        <main className="flex-1 max-w-7xl w-full mx-auto p-3.5 sm:p-6 pb-24 md:pb-6 transition-all duration-300">
          <Suspense fallback={<div className="p-10 text-center text-xs font-semibold text-zinc-500">Loading section...</div>}>
          {effectiveAdminTab === 'accounts' && (
            <AdminAccountsTab
              teachers={sbaTeachers}
              fetchTeachersList={fetchTeachersList}
              fetching={teachersLoading}
              institution={institution}
              onSaveTermDefaults={handleSaveSchoolTermDefaults}
              onOpenSubjectManagement={(teacher) => {
                setEditingSubjectTeacherId(teacher.uid);
                navigateAdminTab('subjects');
              }}
            />
          )}
          {effectiveAdminTab === 'subjects' && (
            <AdminSubjectManagementTab
              teachers={sbaTeachers}
              fetchTeachersList={fetchTeachersList}
              fetching={teachersLoading}
              institution={institution}
              onToggleClassSubject={handleToggleClassSubject}
              initialTeacherId={editingSubjectTeacherId}
              clearInitialTeacherId={() => setEditingSubjectTeacherId('')}
            />
          )}
          {effectiveAdminTab === 'overview' && (
            <AdminOverviewTab
              teachers={sbaFormMasters}
              allTeachers={sbaTeachers}
              institution={institution}
              adminUser={adminUser}
              onToggleTermLock={handleToggleTermLock}
              onPackageSaved={handlePackageSaved}
              onSmsPackageUpdated={handleSmsPackageUpdated}
              setPrintAll={setPrintAll}
              setPrintSingleStudent={setPrintSingleStudent}
              setPrintData={setPrintData}
            />
          )}
          {effectiveAdminTab === 'reports' && (
            <AdminReportsTab 
              teachers={sbaFormMasters} 
              setPrintAll={setPrintAll} 
              setPrintSingleStudent={setPrintSingleStudent} 
              setPrintData={setPrintData}
              institution={institution}
              adminUser={adminUser}
            />
          )}
          {effectiveAdminTab === 'bece_mocks' && canUseBeceMocks && (
            <AdminBasic9MocksTab
              mockAccount={mockAccount}
              teachers={sbaTeachers}
              institution={institution}
              adminUser={adminUser}
              fetchTeachersList={fetchTeachersList}
              onInstitutionUpdate={onInstitutionUpdate}
            />
          )}
          {effectiveAdminTab === 'archives' && <AdminArchivesTab institution={institution} />}
          {effectiveAdminTab === 'parents' && (
            <AdminParentsSmsTab
              teachers={sbaFormMasters}
              institution={institution}
              adminUser={adminUser}
              onSmsPackageUpdated={handleSmsPackageUpdated}
              onPackageSaved={handlePackageSaved}
            />
          )}
          </Suspense>
        </main>

        {/* Mobile-Only Bottom Navigation Bar (hidden on desktop md+) */}
        <MobileBottomNav
          primaryTabs={mobilePrimaryTabs}
          moreTabs={mobileMoreTabs}
          activeTab={effectiveAdminTab}
          onSelectTab={navigateAdminTab}
        />
            </>
          );
        })()}
      </div>

      {/* Root-Level Print Layout (bypasses all outer margin/padding spacing) */}
      {isPrinting && printData && (
        <Suspense fallback={null}>
        <div className="print-all-container">
          {printAll ? (
            printData.students.map(student => (
              <ReportCard
                key={student.sn}
                student={student}
                metadata={printData.metadata}
                calculatedScores={printData.computedResults}
                teacherSubjects={printData.teacherSubjects}
                currentUser={printData.currentUser}
                institution={institution}
                viewingTerm={printData.metadata?.term}
                pageMode={printData.printMode || REPORT_PRINT_MODES.BOTH}
                autoPromotedTo={printData.promotionMap?.[student.sn]?.autoPromotedTo || ''}
              />
            ))
          ) : (
            <ReportCard
              student={printSingleStudent}
              metadata={printData.metadata}
              calculatedScores={printData.computedResults}
              teacherSubjects={printData.teacherSubjects}
              currentUser={printData.currentUser}
              institution={institution}
              viewingTerm={printData.metadata?.term}
              pageMode={printData.printMode || REPORT_PRINT_MODES.BOTH}
              autoPromotedTo={printData.promotionMap?.[printSingleStudent?.sn]?.autoPromotedTo || ''}
            />
          )}
        </div>
        </Suspense>
      )}
    </>
  );
}


function AdminAccountsTab({ teachers, fetchTeachersList, fetching, institution, onSaveTermDefaults, onOpenSubjectManagement }) {
  const disabledSubjectKeys = getInstitutionDisabledSubjectKeys(institution);
  const buildSnapshotFromInstitution = (inst) => {
    const instDays = Number(inst?.timesOpen);
    return {
      headTeacherName: String(inst?.headTeacherName || '').trim(),
      timesOpen: String(Number.isFinite(instDays) && instDays > 0 ? Math.round(instDays) : DEFAULT_TIMES_OPEN),
      termDate: inst?.termDate || DEFAULT_TERM_DATE,
      nextTermBegins: inst?.nextTermBegins || DEFAULT_NEXT_TERM_BEGINS,
    };
  };

  const initialSettingsSnapshot = buildSnapshotFromInstitution(institution);
  const [headTeacherNameInput, setHeadTeacherNameInput] = useState(initialSettingsSnapshot.headTeacherName);
  const [termDaysOpen, setTermDaysOpen] = useState(initialSettingsSnapshot.timesOpen);
  const [termCloseDate, setTermCloseDate] = useState(initialSettingsSnapshot.termDate);
  const [termNextBegins, setTermNextBegins] = useState(initialSettingsSnapshot.nextTermBegins);
  const [autoSaveStatus, setAutoSaveStatus] = useState('idle'); // 'idle' | 'pending' | 'saving' | 'saved' | 'invalid' | 'error'
  const [autoSaveMessage, setAutoSaveMessage] = useState('');

  const latestValuesRef = useRef(initialSettingsSnapshot);
  const savedSnapshotRef = useRef(initialSettingsSnapshot);
  const initializedInstIdRef = useRef(institution?.id || '');
  const debounceTimerRef = useRef(null);
  const saveSeqRef = useRef(0);
  const inFlightKeyRef = useRef('');
  const onSaveDefaultsRef = useRef(onSaveTermDefaults);
  onSaveDefaultsRef.current = onSaveTermDefaults;

  useEffect(() => {
    const nextInstId = institution?.id || '';
    const hydrated = buildSnapshotFromInstitution(institution);
    if (nextInstId !== initializedInstIdRef.current) {
      initializedInstIdRef.current = nextInstId;
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      setHeadTeacherNameInput(hydrated.headTeacherName);
      setTermDaysOpen(hydrated.timesOpen);
      setTermCloseDate(hydrated.termDate);
      setTermNextBegins(hydrated.nextTermBegins);
      latestValuesRef.current = hydrated;
      savedSnapshotRef.current = hydrated;
      inFlightKeyRef.current = '';
      setAutoSaveStatus('idle');
      setAutoSaveMessage('');
    }
  }, [institution?.id, institution?.headTeacherName, institution?.timesOpen, institution?.termDate, institution?.nextTermBegins]);

  const executeSettingsAutoSave = async (overrideValues = null) => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    const candidate = overrideValues || latestValuesRef.current;
    const prev = savedSnapshotRef.current;
    const preview = buildSchoolSettingsDiffPatch({ nextValues: candidate, prevValues: prev });

    if (!preview.hasChanges) {
      if (preview.invalidReason) {
        setAutoSaveStatus('invalid');
        setAutoSaveMessage(preview.invalidReason);
      } else {
        setAutoSaveStatus((curr) => (curr === 'pending' || curr === 'invalid' ? 'idle' : curr));
        setAutoSaveMessage('');
      }
      return;
    }

    const patchSignature = JSON.stringify(preview.instPatch);
    if (inFlightKeyRef.current === patchSignature) return;
    inFlightKeyRef.current = patchSignature;

    const seq = ++saveSeqRef.current;
    setAutoSaveStatus('saving');
    setAutoSaveMessage('');

    const result = await onSaveDefaultsRef.current?.({
      nextValues: candidate,
      prevValues: prev,
    });

    if (inFlightKeyRef.current === patchSignature) {
      inFlightKeyRef.current = '';
    }

    if (result?.ok) {
      savedSnapshotRef.current = result.committedSnapshot || preview.committedSnapshot;
      if (seq === saveSeqRef.current) {
        const latestCheck = buildSchoolSettingsDiffPatch({
          nextValues: latestValuesRef.current,
          prevValues: savedSnapshotRef.current,
        });
        if (latestCheck.hasChanges) {
          scheduleSettingsAutoSave(latestValuesRef.current, 450);
        } else if (latestCheck.invalidReason) {
          setAutoSaveStatus('invalid');
          setAutoSaveMessage(latestCheck.invalidReason);
        } else {
          setAutoSaveStatus('saved');
          setAutoSaveMessage('');
        }
      }
    } else if (seq === saveSeqRef.current) {
      setAutoSaveStatus('error');
      setAutoSaveMessage('Auto-save failed');
    }
  };

  const scheduleSettingsAutoSave = (nextValues, delayMs = 650) => {
    latestValuesRef.current = nextValues;
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }
    const preview = buildSchoolSettingsDiffPatch({
      nextValues,
      prevValues: savedSnapshotRef.current,
    });
    if (!preview.hasChanges) {
      if (preview.invalidReason) {
        setAutoSaveStatus('invalid');
        setAutoSaveMessage(preview.invalidReason);
      } else {
        setAutoSaveStatus('idle');
        setAutoSaveMessage('');
      }
      return;
    }
    setAutoSaveStatus('pending');
    setAutoSaveMessage('');
    debounceTimerRef.current = setTimeout(() => {
      executeSettingsAutoSave(latestValuesRef.current);
    }, delayMs);
  };

  const updateSettingsField = (field, value, immediate = false) => {
    const nextValues = {
      ...latestValuesRef.current,
      [field]: value,
    };
    if (field === 'headTeacherName') setHeadTeacherNameInput(value);
    if (field === 'timesOpen') setTermDaysOpen(value);
    if (field === 'termDate') setTermCloseDate(value);
    if (field === 'nextTermBegins') setTermNextBegins(value);
    scheduleSettingsAutoSave(nextValues, immediate ? 250 : 650);
  };

  // Flush any pending unsaved settings cleanly if the head switches tabs before the debounce fires
  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
        const preview = buildSchoolSettingsDiffPatch({
          nextValues: latestValuesRef.current,
          prevValues: savedSnapshotRef.current,
        });
        if (preview.hasChanges) {
          onSaveDefaultsRef.current?.({
            nextValues: latestValuesRef.current,
            prevValues: savedSnapshotRef.current,
          });
        }
      }
    };
  }, []);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [assignedClass, setAssignedClass] = useState('BS. 7');
  const [level, setLevel] = useState(SCHOOL_LEVELS.JHS);
  const [selectedSubjects, setSelectedSubjects] = useState(
    getInitialSelectedSubjectKeysForLevel(SCHOOL_LEVELS.JHS)
  );
  
  // Custom metadata fields entered by the Admin for new accounts
  const [schoolName, setSchoolName] = useState(institution?.schoolName || '');
  const [district, setDistrict] = useState('');
  const [academicYear, setAcademicYear] = useState('2025/2026');

  const [loading, setLoading] = useState(false);
    const [successMsg, setSuccessMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Editing state variables
  const [selectedTeacher, setSelectedTeacher] = useState(null);
  useAndroidBackButton(Boolean(selectedTeacher), () => setSelectedTeacher(null));
  const [showSupaKey, setShowSupaKey] = useState(false);
  const [editName, setEditName] = useState('');
  const [editClass, setEditClass] = useState('BS. 7');
  const [editSchoolName, setEditSchoolName] = useState('');
  const [editDistrict, setEditDistrict] = useState('');
  const [editTerm, setEditTerm] = useState('ONE');
  const [editAcademicYear, setEditAcademicYear] = useState('');
  const [editLevel, setEditLevel] = useState('JHS');
  const [editSelectedSubjects, setEditSelectedSubjects] = useState([]);
  const [editNewPassword, setEditNewPassword] = useState('');
  
  const [editLoading, setEditLoading] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState('');
  const [editSuccess, setEditSuccess] = useState('');



  // Default initial school template for newly registered teachers
  const getInitialSchoolData = (tName, cName, sName, dist, trm, acadYr, headTchName = '') => {
    const mappedActiveTerm = normalizeTermKey(trm);
    const mappedTermWord = termKeyToMetadataWord(mappedActiveTerm);
    const resolvedLevel = resolveSchoolLevel(cName);
    const isKg = resolvedLevel === SCHOOL_LEVELS.KG;
    const isPrimary = resolvedLevel === SCHOOL_LEVELS.PRIMARY;

    return {
      institutionId: institution?.id || '',
      metadata: {
        schoolName: sName,
        district: dist,
        classLevel: cName,
        level: resolvedLevel,
        term: mappedTermWord,
        academicYear: acadYr,
        teacherName: tName,
        headTeacherName: headTchName || resolveHeadTeacherName(institution, null),
        date: institution?.termDate || DEFAULT_TERM_DATE,
        nextTermBegins: institution?.nextTermBegins || DEFAULT_NEXT_TERM_BEGINS,
        timesOpen: Number(institution?.timesOpen) > 0 ? Math.round(Number(institution.timesOpen)) : DEFAULT_TIMES_OPEN
      },
      students: [],
      grades: {},
      activeTerm: mappedActiveTerm,
      terms: {
        "Term 1": { grades: {}, students: [], rosterVersion: 0 },
        "Term 2": { grades: {}, students: [], rosterVersion: 0 },
        "Term 3": { grades: {}, students: [], rosterVersion: 0 },
      },
      dropLists: {
        conduct: isKg ? [...KG_CONDUCT] : [...DEFAULT_CONDUCT],
        interest: isKg ? [...KG_INTEREST] : [...DEFAULT_INTEREST],
        remarks: isKg ? [...KG_REMARKS] : [...DEFAULT_REMARKS],
        classes: isKg
          ? [...KG_CLASSES_DROPLIST]
          : isPrimary
            ? ["BS. 1", "BS. 2", "BS. 3", "BS. 4", "BS. 5", "BS. 6"]
            : ["BS. 7", "BS. 8", "BS. 9"]
      }
    };
  };


  const handleEditClick = async (teacher) => {
    // Route dedicated subject teachers directly to the Subject Management tab so they don't accidentally get a dummy class doc created
    if (teacher.role === 'subject_teacher' && onOpenSubjectManagement) {
      onOpenSubjectManagement(teacher);
      return;
    }
    const teacherClass = teacher.assignedClass || 'BS. 7';
    const resolvedEditLevel = resolveSchoolLevel(teacherClass, teacher.level);
    setSelectedTeacher(teacher);
    setEditName(isPlaceholderTeacherName(teacher.name) ? '' : (teacher.name || ''));
    setEditClass(teacherClass);
    setEditLevel(resolvedEditLevel);
    const defaultSubs = getDefaultSubjectsListForLevel(resolvedEditLevel, teacherClass, disabledSubjectKeys);
    const cleanedExistingSubs = filterActiveSubjectsForLevel(teacher.subjects, resolvedEditLevel, teacherClass, disabledSubjectKeys);
    const activeSubjects = cleanedExistingSubs.length > 0 ? cleanedExistingSubs : (
      resolvedEditLevel === SCHOOL_LEVELS.JHS
        ? defaultSubs.filter(s => s.key !== 'FRENCH' && s.key !== 'ARABIC')
        : defaultSubs
    );
    setEditSelectedSubjects(activeSubjects.map(s => s.key));
    setEditLoading(true);
    setEditNewPassword('');
    setEditError('');
    setEditSuccess('');

    try {
      const schoolDocRef = doc(db, "schools", teacher.uid);
      const schoolDocSnap = await getDoc(schoolDocRef);
      if (schoolDocSnap.exists()) {
        const data = schoolDocSnap.data();
        const meta = data.metadata || {};
        setEditSchoolName(meta.schoolName || institution?.schoolName || '');
        setEditDistrict(meta.district || '');
        setEditTerm(meta.term || 'ONE');
        setEditAcademicYear(meta.academicYear || '2025/2026');
      } else {
        setEditSchoolName(institution?.schoolName || '');
        setEditDistrict('');
        setEditTerm('ONE');
        setEditAcademicYear('2025/2026');
      }
    } catch (e) {
      console.error(e);
      setEditError("Failed loading school metadata.");
    } finally {
      setEditLoading(false);
    }
  };


  const handleSaveEdit = async (e) => {
    e.preventDefault();
    if (!editDistrict) {
      setEditError("All fields except Teacher's Name are required.");
      return;
    }

    setSavingEdit(true);
    setEditError('');
    setEditSuccess('');

    try {
      const finalEditName = editName.trim() || 'New Teacher';
      const trimmedNewPass = editNewPassword.trim();

      if (trimmedNewPass) {
        if (trimmedNewPass.length < 6) {
          setEditError("New password must be at least 6 characters long.");
          setSavingEdit(false);
          return;
        }
        await resetTeacherPassword(
          selectedTeacher.uid,
          trimmedNewPass,
          institution?.id || '',
          {
            email: selectedTeacher.email || '',
            oldPassword: selectedTeacher.authPass || '',
          }
        );
      }

      // 2. Update teachers/{uid} doc (and track explicitly unticked subjects so stale allocations cannot re-inject them)
      const resolvedEditLevel = resolveSchoolLevel(editClass, editLevel);
      const availableForClass = getDefaultSubjectsListForLevel(resolvedEditLevel, editClass, disabledSubjectKeys);
      const finalEditSubjects = availableForClass.filter(s => editSelectedSubjects.includes(s.key));
      const excludedForClass = availableForClass
        .filter(s => !editSelectedSubjects.includes(s.key))
        .map(s => String(s.key || '').trim().toUpperCase())
        .filter(Boolean);

      const teacherDocRef = doc(db, "teachers", selectedTeacher.uid);
      await setDoc(teacherDocRef, {
        name: finalEditName,
        assignedClass: editClass,
        level: resolvedEditLevel,
        subjects: finalEditSubjects,
        excludedSubjects: excludedForClass,
        ...(trimmedNewPass ? { authPass: trimmedNewPass } : {})
      }, { merge: true });

      // 3. Update schools/{uid} metadata doc without overwriting nested terms/grades
      const schoolDocRef = doc(db, "schools", selectedTeacher.uid);
      const schoolDocSnap = await getDoc(schoolDocRef);
      
      if (schoolDocSnap.exists()) {
        const currentData = schoolDocSnap.data();
        const newActiveTerm = institution?.activeTerm || currentData.activeTerm || "Term 1";

        await setDoc(schoolDocRef, {
          activeTerm: newActiveTerm,
          metadata: {
            ...(currentData.metadata || {}),
            schoolName: institution?.schoolName || editSchoolName.trim(),
            district: editDistrict.trim(),
            classLevel: editClass,
            term: institution?.activeTerm === 'Term 3' ? 'THREE' : (institution?.activeTerm === 'Term 2' ? 'TWO' : 'ONE'),
            academicYear: institution?.academicYear || editAcademicYear.trim(),
            teacherName: finalEditName,
            headTeacherName: resolveHeadTeacherName(institution, currentData.metadata),
          }
        }, { merge: true });
      } else {
        const updatedSchoolData = getInitialSchoolData(
          finalEditName,
          editClass,
          institution?.schoolName || editSchoolName.trim(),
          editDistrict.trim(),
          institution?.activeTerm || 'Term 1',
          institution?.academicYear || editAcademicYear.trim()
        );
        await setDoc(schoolDocRef, updatedSchoolData);
      }

      // 4. Sync class name changes AND remove any unticked subjects from Subject Teachers' classAllocations pointing to this class
      const keptSubjectKeySet = new Set(finalEditSubjects.map((s) => String(s.key || '').trim().toUpperCase()));
      const holders = teachers.filter((other) => other.classAllocations?.[selectedTeacher.uid]);
      for (const holder of holders) {
        const nextAlloc = structuredClone(holder.classAllocations || {});
        const nextAllocKeys = structuredClone(holder.allocationKeys || {});
        const entry = nextAlloc[selectedTeacher.uid];
        if (!entry) continue;

        let changed = false;
        if (entry.className !== editClass) {
          entry.className = editClass;
          changed = true;
        }
        if (Array.isArray(entry.subjects)) {
          const filteredSubs = entry.subjects.filter((s) =>
            keptSubjectKeySet.has(String(s?.key || '').trim().toUpperCase())
          );
          if (filteredSubs.length !== entry.subjects.length) {
            changed = true;
            if (filteredSubs.length === 0) {
              delete nextAlloc[selectedTeacher.uid];
              delete nextAllocKeys[selectedTeacher.uid];
            } else {
              entry.subjects = filteredSubs;
              nextAllocKeys[selectedTeacher.uid] = filteredSubs.map((s) => s.key);
            }
          }
        }
        if (changed) {
          await updateDoc(doc(db, "teachers", holder.uid), {
            classAllocations: nextAlloc,
            allocationKeys: nextAllocKeys,
          }).catch(() => {});
        }
      }

      setEditSuccess("Teacher configuration updated successfully!");
      
      // Refresh teacher list
      fetchTeachersList();
      
      // Dismiss after timeout
      setTimeout(() => {
        setSelectedTeacher(null);
      }, 1200);

    } catch (err) {
      console.error(err);
      setEditError(err.message || "Failed to update settings. Please verify the credentials.");
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteTeacher = (teacher) => {
    const targetUid = teacher.uid || teacher.id || teacher.docId;
    if (!targetUid) {
      toast.error("Invalid teacher record.");
      return;
    }

    toast.custom((t) => (
      <div className={`${t.visible ? 'animate-enter' : 'animate-leave'} max-w-sm w-full bg-white dark:bg-zinc-900 shadow-2xl rounded-xl pointer-events-auto flex flex-col p-5 border border-zinc-200 dark:border-zinc-800`}>
        <p className="text-sm font-bold text-zinc-900 dark:text-white mb-1">Delete Teacher Account?</p>
        <p className="text-xs text-zinc-500 dark:text-zinc-400">Are you sure you want to permanently delete "{teacher.name}"? This erases their account and all student data.</p>
        <div className="flex justify-end gap-2 mt-4">
          <button 
            className="px-4 py-2 bg-zinc-100 dark:bg-zinc-800 text-zinc-900 dark:text-white rounded-lg text-xs font-semibold hover:bg-zinc-200 dark:hover:bg-zinc-700 transition-colors"
            onClick={() => toast.dismiss(t.id)}
          >
            Cancel
          </button>
          <button 
            className="px-4 py-2 bg-rose-600 text-white rounded-lg text-xs font-semibold hover:bg-rose-700 transition-colors"
            onClick={async () => {
              toast.dismiss(t.id);
              const loadingId = toast.loading(`Deleting "${teacher.name}"...`);
              try {
                // Step 1: Delete Firebase Auth login FIRST (while teachers/{targetUid} exists so server verifies institution ownership)
                try {
                  await deleteTeacherAccount(teacher.email || '', teacher.authPass || '', {
                    targetUid,
                    institutionId: institution?.id || '',
                  });
                } catch (authErr) {
                  console.warn(`Auth cleanup for ${teacher.email}:`, authErr.message);
                  if (authErr?.code && !String(authErr.code).startsWith('auth/')) {
                    throw authErr;
                  }
                }

                // Step 2: Delete Firestore school grade sheet BEFORE deleting teacher profile
                // so tenant security rules can verify institution ownership cleanly
                await deleteDoc(doc(db, "schools", targetUid)).catch(() => {});

                // Step 3: Delete Firestore teacher profile (MUST succeed)
                await deleteDoc(doc(db, "teachers", targetUid));

                // Step 4: Clean up any subject allocations on other teachers pointing to this deleted classUid
                const affectedTeachers = teachers.filter(other => other.uid !== targetUid && other.classAllocations?.[targetUid]);
                for (const other of affectedTeachers) {
                  const nextAlloc = { ...(other.classAllocations || {}) };
                  const nextKeys = { ...(other.allocationKeys || {}) };
                  delete nextAlloc[targetUid];
                  delete nextKeys[targetUid];
                  await updateDoc(doc(db, "teachers", other.uid), {
                    classAllocations: nextAlloc,
                    allocationKeys: nextKeys
                  }).catch(() => {});
                }

                // Step 5: ONLY update UI after server confirms deletion
                await fetchTeachersList();
                toast.dismiss(loadingId);
                toast.success(`"${teacher.name}" permanently deleted from system and authentication!`);
              } catch (err) {
                console.error("Delete failed:", err);
                toast.dismiss(loadingId);
                toast.error(`Failed to delete "${teacher.name}": ${err.message}`);
              }
            }}
          >
            Delete Permanently
          </button>
        </div>
      </div>
    ), { duration: Infinity });
  };

  const handleGenerateAccount = async (e) => {
    e.preventDefault();
    if (!email || !password || !district) {
      setErrorMsg("All fields except Teacher's Name are required.");
      return;
    }

    setLoading(true);
    setErrorMsg('');
    setSuccessMsg('');

    try {
      const finalName = name.trim() || 'New Teacher';

      if (!institution || !institution.id) {
        toast.error("Security Error: No active institution linked to your administrator session. Please log in again.");
        setLoading(false);
        return;
      }

      // 1. Create Login credentials in Firebase Authentication (via Admin SDK endpoint when configured)
      const teacherUid = await createTeacherUser(email.trim(), password, {
        displayName: finalName,
        institutionId: institution.id,
      });
      
      // 2. Create the teacher profile document in Firestore 'teachers'
      const resolvedLevel = resolveSchoolLevel(assignedClass, level);
      const finalSubjects = getDefaultSubjectsListForLevel(resolvedLevel, assignedClass, disabledSubjectKeys)
        .filter(s => selectedSubjects.includes(s.key));

      const teacherDocRef = doc(db, "teachers", teacherUid);
      const teacherInfo = {
        name: finalName,
        email: email.trim().toLowerCase(),
        authPass: password,
        assignedClass: assignedClass,
        createdDate: new Date().toISOString(),
        level: resolvedLevel,
        subjects: finalSubjects,
        institutionId: institution.id
      };
      await setDoc(teacherDocRef, teacherInfo);

      // 3. Initialize default school database template in Firestore 'schools'
      const schoolDocRef = doc(db, "schools", teacherUid);
      await setDoc(schoolDocRef, getInitialSchoolData(
        name.trim(),
        assignedClass,
        institution ? institution.schoolName : schoolName.trim(),
        district.trim(),
        institution ? institution.activeTerm : 'Term 1',
        institution ? (institution.academicYear || "2026/2027") : academicYear.trim()
      ));

      setSuccessMsg(`Account generated successfully!`);
      setName('');
      setEmail('');
      setPassword('');
      setAssignedClass('BS. 7');
      setLevel(SCHOOL_LEVELS.JHS);
      setSelectedSubjects(getInitialSelectedSubjectKeysForLevel(SCHOOL_LEVELS.JHS));
      
      // Refresh teacher list
      fetchTeachersList();
    } catch (err) {
      console.error(err);
      let msg = "Failed to create teacher account.";
      if (err.code === 'auth/email-already-in-use') {
        msg = "This email address is already registered.";
      } else if (err.code === 'auth/weak-password') {
        msg = "Password must be at least 6 characters long.";
      } else if (err.message) {
        msg = err.message;
      }
      setErrorMsg(msg);
    } finally {
      setLoading(false);
    }
  };


  return (
    <>
      {/* School-Wide Headteacher Name, Term Dates & Days Open Defaults (Auto-saves) */}
      {institution?.id && (
        <div className="glass-card p-5 mb-6 border border-zinc-200 dark:border-zinc-800/80">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-zinc-200 dark:border-zinc-800/80 pb-3 mb-4">
            <div className="flex items-center gap-2">
              <Calendar className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
              <h3 className="text-sm font-bold text-zinc-900 dark:text-white">
                School Settings &amp; Term Dates
              </h3>
            </div>

            {/* Live Auto-Save Status Indicator */}
            <div className="flex items-center gap-2 shrink-0 text-[11px] font-semibold">
              {autoSaveStatus === 'saving' && (
                <span className="inline-flex items-center gap-1.5 text-blue-600 dark:text-blue-400">
                  <span className="w-3 h-3 border-2 border-blue-500/30 border-t-blue-600 rounded-full animate-spin" />
                  Saving...
                </span>
              )}
              {autoSaveStatus === 'pending' && (
                <span className="inline-flex items-center gap-1.5 text-zinc-500 dark:text-zinc-400">
                  <span className="w-1.5 h-1.5 rounded-full bg-zinc-400 animate-pulse" />
                  Auto-saving...
                </span>
              )}
              {autoSaveStatus === 'saved' && (
                <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                  <Check className="w-3.5 h-3.5" />
                  Saved
                </span>
              )}
              {autoSaveStatus === 'invalid' && (
                <span className="text-amber-600 dark:text-amber-400">
                  {autoSaveMessage || 'Check input'}
                </span>
              )}
              {autoSaveStatus === 'error' && (
                <span className="inline-flex items-center gap-1.5 text-rose-600 dark:text-rose-400">
                  <span>Save failed</span>
                  <button
                    type="button"
                    onClick={() => executeSettingsAutoSave(latestValuesRef.current)}
                    className="underline hover:text-rose-700 dark:hover:text-rose-300"
                  >
                    Retry
                  </button>
                </span>
              )}
              {autoSaveStatus === 'idle' && (
                <span className="text-zinc-400 dark:text-zinc-500 font-medium">
                  Auto-save on
                </span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-[10px] font-bold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-1">
                HEADTEACHER&apos;S NAME
              </label>
              <input
                type="text"
                value={headTeacherNameInput}
                onChange={(e) => updateSettingsField('headTeacherName', e.target.value)}
                onBlur={() => executeSettingsAutoSave(latestValuesRef.current)}
                placeholder="Enter headteacher's full name"
                className="select-text w-full bg-white dark:bg-[#09090b] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-xs text-zinc-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 font-medium"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-1">
                TOTAL SCHOOL DAYS OPEN
              </label>
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                value={termDaysOpen}
                onFocus={(e) => e.target.select()}
                onChange={(e) => updateSettingsField('timesOpen', sanitizeWholeNumberInput(e.target.value))}
                onBlur={() => executeSettingsAutoSave(latestValuesRef.current)}
                placeholder={String(DEFAULT_TIMES_OPEN)}
                className="select-text w-full bg-white dark:bg-[#09090b] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-xs text-zinc-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 font-medium"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-1">
                VACATION DATE
              </label>
              <input
                type="date"
                value={termCloseDate}
                onChange={(e) => updateSettingsField('termDate', e.target.value, true)}
                onBlur={() => executeSettingsAutoSave(latestValuesRef.current)}
                className="select-text w-full bg-white dark:bg-[#09090b] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-xs text-zinc-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 font-medium"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-1">
                NEXT TERM BEGINS
              </label>
              <input
                type="date"
                value={termNextBegins}
                onChange={(e) => updateSettingsField('nextTermBegins', e.target.value, true)}
                onBlur={() => executeSettingsAutoSave(latestValuesRef.current)}
                className="select-text w-full bg-white dark:bg-[#09090b] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-xs text-zinc-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 font-medium"
              />
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        
        {/* Left 5 Columns: Creator Form */}
        <div className="lg:col-span-5 space-y-4">
          
          {/* Main Creator Card */}
          <div className="glass-card p-6 border border-zinc-200 dark:border-zinc-800/80 backdrop-blur-xl relative overflow-hidden">
            <div className="absolute top-0 right-0 w-24 h-24 bg-emerald-ink/5 rounded-full blur-2xl pointer-events-none" />
            
            <div className="flex items-center gap-2 border-b border-zinc-200 dark:border-zinc-800/80 pb-3 mb-5">
              <UserPlus className="w-5 h-5 text-emerald-ink dark:text-emerald-400" />
              <div>
                <h3 className="text-sm font-bold text-zinc-900 dark:text-white">Generate Teacher Account</h3>
                <p className="text-[10px] text-zinc-500 dark:text-zinc-400 mt-0.5">Register login credential, school details and class</p>
              </div>
            </div>

            {successMsg && (
              <div className="bg-emerald-ink border border-emerald-900 text-white rounded-lg p-3 text-xs flex gap-2 mb-4 animate-fade-in shadow-md">
                <CheckCircle className="w-4 h-4 flex-shrink-0 mt-0.5 text-emerald-400" />
                <p className="font-medium">{successMsg}</p>
              </div>
            )}

            {errorMsg && (
              <div className="bg-zinc-900 border border-zinc-800 text-white rounded-lg p-3 text-xs flex gap-2 mb-4 shadow-md">
                <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5 text-rose-500" />
                <p className="font-medium">{errorMsg}</p>
              </div>
            )}

            <form onSubmit={handleGenerateAccount} className="space-y-4 text-xs font-semibold text-zinc-650 dark:text-zinc-300">
              
              {/* Row 1: Teacher Name & Class */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-1">Teacher's Name (Optional)</label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Kofi Mensah (or blank)"
                    className="w-full bg-white dark:bg-[#121214] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-zinc-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-ink"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-1">Assigned Class</label>
                  <select
                    value={assignedClass}
                    onChange={(e) => {
                      const newClass = e.target.value;
                      setAssignedClass(newClass);
                      const calculatedLevel = resolveSchoolLevel(newClass);
                      setLevel(calculatedLevel);
                      setSelectedSubjects(getInitialSelectedSubjectKeysForLevel(calculatedLevel, newClass, disabledSubjectKeys));
                    }}
                    className="w-full bg-white dark:bg-[#121214] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-zinc-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-ink"
                  >
                    {ALL_CLASSES_LIST.map(cls => (
                      <option key={cls} value={cls}>{cls}</option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Row 2: District */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-1">District</label>
                  <input
                    type="text"
                    required
                    value={district}
                    onChange={(e) => setDistrict(e.target.value)}
                    placeholder="Enter district"
                    className="w-full bg-white dark:bg-[#121214] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-zinc-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-ink"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-1">Academic Year</label>
                  <input
                    type="text"
                    disabled
                    value={institution?.academicYear || "2026/2027"}
                    className="w-full bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-zinc-500 cursor-not-allowed"
                    title="Managed by Senior Super Admin"
                  />
                </div>
              </div>


              {/* Row 3: Email & Password */}
              <div className="grid grid-cols-2 gap-3 border-t border-zinc-200 dark:border-zinc-800/80 pt-3">
                <div>
                  <label className="block text-[10px] text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-1">Login Email</label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="teacher@school.com"
                    className="w-full bg-white dark:bg-[#121214] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-zinc-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-ink"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-1">Login Password</label>
                  <input
                    type="text"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Min 6 characters"
                    className="w-full bg-white dark:bg-[#121214] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-zinc-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-ink font-mono"
                  />
                </div>
              </div>

              {/* Level / Category Selector */}
              <div className="grid grid-cols-2 gap-3 border-t border-zinc-200 dark:border-zinc-800/80 pt-3">
                <div>
                  <label className="block text-[10px] text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-1">Level / Category</label>
                  <select
                    value={level}
                    disabled
                    onChange={(e) => {
                      setLevel(e.target.value);
                      setSelectedSubjects(getInitialSelectedSubjectKeysForLevel(e.target.value, assignedClass));
                    }}
                    className="w-full bg-white dark:bg-[#121214] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-zinc-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-ink appearance-none"
                  >
                    <option value={SCHOOL_LEVELS.KG}>Kindergarten (KG 1 &amp; KG 2)</option>
                    <option value={SCHOOL_LEVELS.JHS}>Junior High School (JHS)</option>
                    <option value={SCHOOL_LEVELS.PRIMARY}>Primary School</option>
                  </select>
                </div>
              </div>

              {/* Subject Selection Checkboxes */}
              <div className="border-t border-zinc-200 dark:border-zinc-800/80 pt-3">
                <div className="flex justify-between items-center mb-2">
                  <label className="block text-[10px] text-zinc-500 dark:text-zinc-400 uppercase tracking-wider">
                    {level === SCHOOL_LEVELS.KG ? 'Assigned Learning Areas (KG)' : `Assigned Subjects (${level})`}
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const activeList = getDefaultSubjectsListForLevel(level, assignedClass, disabledSubjectKeys);
                      if (selectedSubjects.length === activeList.length) {
                        setSelectedSubjects([]);
                      } else {
                        setSelectedSubjects(activeList.map(s => s.key));
                      }
                    }}
                    className="text-[10px] text-emerald-ink dark:text-emerald-400 hover:underline"
                  >
                    {selectedSubjects.length === getDefaultSubjectsListForLevel(level, assignedClass, disabledSubjectKeys).length ? 'Deselect All' : 'Select All'}
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2 bg-zinc-50 dark:bg-[#121214]/50 border border-zinc-200 dark:border-zinc-800/50 rounded-lg p-2.5 max-h-40 overflow-y-auto">
                  {getDefaultSubjectsListForLevel(level, assignedClass, disabledSubjectKeys).map(s => {
                    const checked = selectedSubjects.includes(s.key);
                    return (
                      <label key={s.key} className="flex items-center gap-2 cursor-pointer text-[11px] text-zinc-700 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white font-medium select-none">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            if (checked) {
                              setSelectedSubjects(selectedSubjects.filter(k => k !== s.key));
                            } else {
                              setSelectedSubjects([...selectedSubjects, s.key]);
                            }
                          }}
                          className="rounded border-zinc-300 dark:border-zinc-800 text-emerald-ink focus:ring-emerald-ink w-3.5 h-3.5"
                        />
                        <span>{s.name} ({s.key})</span>
                      </label>
                    );
                  })}
                </div>
              </div>


              <button
                type="submit"
                disabled={loading}
                className="w-full bg-emerald-ink hover:bg-emerald-900 disabled:opacity-50 text-white rounded-lg py-2 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors shadow"
              >
                {loading ? (
                  <>
                    <span className="w-3 h-3 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    Generating Account...
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5" />
                    Generate & Initialize
                  </>
                )}
              </button>
            </form>
          </div>

        </div>

        {/* Right 7 Columns: Active accounts log */}
        <div className="lg:col-span-7 space-y-4 flex flex-col h-full">
          <div className="glass-card p-6 border border-zinc-200 dark:border-zinc-800/80 flex flex-col h-full">
            <div className="flex items-center justify-between border-b border-zinc-200 dark:border-zinc-800/80 pb-3 mb-5">
              <div className="flex items-center gap-2">
                <Users className="w-5 h-5 text-emerald-ink dark:text-emerald-400" />
                <div>
                  <h3 className="text-sm font-bold text-zinc-900 dark:text-white">Active Teacher Accounts</h3>
                  <p className="text-[10px] text-zinc-550 dark:text-zinc-400 mt-0.5">Manage credentials for the Madifor Technologies SBA Portal ({teachers.length} active)</p>
                </div>
              </div>
            </div>

            {fetching ? (
              <div className="flex-1 flex flex-col items-center justify-center py-12 text-zinc-500 dark:text-zinc-400 text-xs">
                <span className="w-6 h-6 border-2 border-zinc-200 dark:border-zinc-700 border-t-emerald-ink dark:border-t-emerald-ink rounded-full animate-spin mb-2" />
                Retrieving active roster...
              </div>
            ) : teachers.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center py-12 text-zinc-500 text-xs border border-dashed border-zinc-250 dark:border-zinc-800 rounded-xl">
                No teacher accounts found. Use the creator form to register a new teacher.
              </div>
            ) : (
              <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 overflow-x-auto no-scrollbar">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-zinc-100 dark:bg-zinc-900 border-b border-zinc-200 dark:border-zinc-800 text-zinc-500 dark:text-zinc-400 font-semibold select-none text-center">
                      <th className="px-2 py-3 text-left">Teacher Name</th>
                      <th className="px-2 py-3 text-left">Email Address</th>
                      <th className="px-2 py-3 w-20">Class</th>
                      <th className="px-2 py-3 w-20">Level</th>
                      <th className="px-2 py-3 w-20">Term</th>
                                            <th className="px-2 py-3 w-24">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800/60 font-medium">
                    {teachers.map((teacher) => (
                      <tr key={teacher.uid} className="hover:bg-zinc-50 dark:hover:bg-zinc-900/35 transition-colors text-center text-zinc-750 dark:text-zinc-300">
                        <td className="px-2 py-2.5 text-left font-bold text-zinc-900 dark:text-white">{teacher.name}</td>
                        <td className="px-2 py-2.5 text-left text-zinc-500 dark:text-zinc-400 font-mono text-[11px]">{teacher.email}</td>
                        <td className="px-2 py-2.5 font-mono text-[11px]">
                          {teacher.role === 'subject_teacher' ? (
                            <span className="bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20 px-2 py-0.5 rounded text-[10px] font-bold">
                              Subject Teacher
                            </span>
                          ) : (
                            <span className="bg-emerald-ink/10 text-emerald-ink dark:text-emerald-400 border border-emerald-ink/20 dark:border-emerald-ink/25 px-2 py-0.5 rounded text-[10px] font-bold">
                              {teacher.assignedClass}
                            </span>
                          )}
                        </td>
                        <td className="px-2 py-2.5 text-zinc-550 dark:text-zinc-400 font-semibold text-[10px]">
                          {resolveSchoolLevel(teacher.assignedClass, teacher.level)}
                        </td>
                        <td className="px-2 py-2.5 text-zinc-550 dark:text-zinc-400 font-semibold text-[10px]">
                          <span className="bg-amber-100 dark:bg-amber-900/30 text-amber-800 dark:text-amber-400 border border-amber-200 dark:border-amber-800 px-2 py-0.5 rounded">
                            {institution?.activeTerm || teacher.activeTerm || 'Term 1'}
                          </span>
                        </td>
                                                <td className="px-2 py-2.5 flex justify-center gap-1.5">
                          <button
                            onClick={() => handleEditClick(teacher)}
                            className="p-1 rounded bg-emerald-ink/10 hover:bg-emerald-ink/25 text-emerald-ink dark:text-emerald-400 border border-emerald-ink/20 transition-colors"
                            title="Edit Teacher Profile"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => handleDeleteTeacher(teacher)}
                            className="p-1 rounded bg-rose-500/10 hover:bg-rose-500/25 text-rose-650 dark:text-rose-455 border border-rose-500/20 transition-colors"
                            title="Delete Teacher Account & Data"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

      </div>

      {/* Edit Teacher Modal Backdrop Overlay */}
      {selectedTeacher && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 max-w-md w-full modal-max-h-tall rounded-2xl p-6 shadow-2xl relative overflow-y-auto custom-scrollbar animate-scale-in">
            <button
              onClick={() => setSelectedTeacher(null)}
              className="absolute top-4 right-4 p-1 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-900 text-zinc-450 hover:text-zinc-800 dark:hover:text-white transition-colors"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-2 border-b border-zinc-200 dark:border-zinc-800 pb-3 mb-5">
              <Pencil className="w-5 h-5 text-emerald-ink dark:text-emerald-400" />
              <div>
                <h3 className="text-sm font-bold text-zinc-900 dark:text-white">Edit Teacher Profile</h3>
                <p className="text-[10px] text-zinc-500 dark:text-zinc-400 mt-0.5">Modify class assignment, school name and settings</p>
              </div>
            </div>

            {editLoading ? (
              <div className="py-12 flex flex-col items-center justify-center text-xs text-zinc-500">
                <span className="w-6 h-6 border-2 border-zinc-250 border-t-emerald-ink rounded-full animate-spin mb-2" />
                Loading teacher metadata...
              </div>
            ) : (
              <form onSubmit={handleSaveEdit} className="space-y-4 text-xs font-semibold text-zinc-650 dark:text-zinc-300">
                {editSuccess && (
                  <div className="bg-emerald-ink border border-emerald-900 text-white rounded-lg p-2.5 text-[11px] flex gap-2 shadow-sm">
                    <CheckCircle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5 text-emerald-400" />
                    <p className="font-medium">{editSuccess}</p>
                  </div>
                )}
                {editError && (
                  <div className="bg-zinc-900 border border-zinc-800 text-white rounded-lg p-2.5 text-[11px] flex gap-2 shadow-sm">
                    <AlertCircle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5 text-rose-500" />
                    <p className="font-medium">{editError}</p>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-1">Teacher Name (Optional)</label>
                    <input
                      type="text"
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      placeholder="e.g. Kofi Mensah"
                      className="w-full bg-white dark:bg-[#121214] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-zinc-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-ink"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-1">Assigned Class</label>
                    <select
                      value={editClass}
                      onChange={(e) => {
                        const newClass = e.target.value;
                        setEditClass(newClass);
                        const calculatedLevel = resolveSchoolLevel(newClass);
                        setEditLevel(calculatedLevel);
                        setEditSelectedSubjects(getInitialSelectedSubjectKeysForLevel(calculatedLevel, newClass, disabledSubjectKeys));
                      }}
                      className="w-full bg-white dark:bg-[#121214] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-zinc-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-ink"
                    >
                      {ALL_CLASSES_LIST.map(cls => (
                        <option key={cls} value={cls}>{cls}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-1">Term</label>
                    <input
                      type="text"
                      disabled
                      value={institution?.activeTerm || "Term 1"}
                      className="w-full bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-zinc-500 cursor-not-allowed uppercase"
                      title="Managed by Senior Super Admin"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-1">District</label>
                    <input
                      type="text"
                      required
                      value={editDistrict}
                      onChange={(e) => setEditDistrict(e.target.value)}
                      placeholder="Enter district"
                      className="w-full bg-white dark:bg-[#121214] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-zinc-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-ink"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-1">Academic Year</label>
                    <input
                      type="text"
                      disabled
                      value={institution?.academicYear || "2026/2027"}
                      className="w-full bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-zinc-500 cursor-not-allowed"
                      title="Managed by Senior Super Admin"
                    />
                  </div>
                </div>

                {/* Edit Level Selector */}
                <div className="grid grid-cols-2 gap-3 border-t border-zinc-200 dark:border-zinc-800/80 pt-3">
                  <div>
                    <label className="block text-[10px] text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-1">Level / Category</label>
                    <select
                      value={editLevel}
                      disabled
                      onChange={(e) => {
                        const selectedVal = e.target.value;
                        setEditLevel(selectedVal);
                        setEditSelectedSubjects(getInitialSelectedSubjectKeysForLevel(selectedVal, editClass));
                      }}
                      className="w-full bg-white dark:bg-[#121214] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-zinc-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-ink appearance-none"
                    >
                      <option value={SCHOOL_LEVELS.KG}>Kindergarten (KG 1 &amp; KG 2)</option>
                      <option value={SCHOOL_LEVELS.JHS}>Junior High School (JHS)</option>
                      <option value={SCHOOL_LEVELS.PRIMARY}>Primary School</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-1">Reset Password (Optional)</label>
                    <input
                      type="text"
                      value={editNewPassword}
                      onChange={(e) => setEditNewPassword(e.target.value)}
                      placeholder="Leave blank to keep current"
                      minLength={6}
                      className="w-full bg-white dark:bg-[#121214] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-zinc-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-ink font-mono text-xs"
                    />
                  </div>
                </div>

                {/* Edit Subject Selection Checkboxes */}
                <div className="border-t border-zinc-200 dark:border-zinc-800/80 pt-3">
                  <div className="flex justify-between items-center mb-2">
                    <label className="block text-[10px] text-zinc-500 dark:text-zinc-400 uppercase tracking-wider">
                      {editLevel === SCHOOL_LEVELS.KG ? 'Assigned Learning Areas (KG)' : `Assigned Subjects (${editLevel})`}
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        const activeList = getDefaultSubjectsListForLevel(editLevel, editClass, disabledSubjectKeys);
                        if (editSelectedSubjects.length === activeList.length) {
                          setEditSelectedSubjects([]);
                        } else {
                          setEditSelectedSubjects(activeList.map(s => s.key));
                        }
                      }}
                      className="text-[10px] text-emerald-ink dark:text-emerald-400 hover:underline"
                    >
                      {editSelectedSubjects.length === getDefaultSubjectsListForLevel(editLevel, editClass, disabledSubjectKeys).length ? 'Deselect All' : 'Select All'}
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 bg-zinc-50 dark:bg-[#121214]/50 border border-zinc-200 dark:border-zinc-800/50 rounded-lg p-2 max-h-32 overflow-y-auto">
                    {getDefaultSubjectsListForLevel(editLevel, editClass, disabledSubjectKeys).map(s => {
                      const checked = editSelectedSubjects.includes(s.key);
                      return (
                        <label key={s.key} className="flex items-center gap-2 cursor-pointer text-[10px] text-zinc-700 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white font-medium select-none">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {
                              if (checked) {
                                setEditSelectedSubjects(editSelectedSubjects.filter(k => k !== s.key));
                              } else {
                                setEditSelectedSubjects([...editSelectedSubjects, s.key]);
                              }
                            }}
                            className="rounded border-zinc-300 dark:border-zinc-800 text-emerald-ink focus:ring-emerald-ink w-3 h-3"
                          />
                          <span>{s.name} ({s.key})</span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                <div className="flex gap-2 pt-4">
                  <button
                    type="button"
                    onClick={() => setSelectedTeacher(null)}
                    className="flex-1 bg-transparent hover:bg-zinc-100 dark:hover:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-500 dark:text-zinc-400 rounded-lg py-2 text-xs font-semibold transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingEdit}
                    className="flex-1 bg-emerald-ink hover:bg-emerald-900 disabled:opacity-50 text-white rounded-lg py-2 text-xs font-semibold flex items-center justify-center gap-1 transition-colors shadow"
                  >
                    {savingEdit ? (
                      <>
                        <span className="w-3 h-3 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                        Saving...
                      </>
                    ) : (
                      "Save Changes"
                    )}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      <footer className="w-full text-center py-4 text-[10px] text-zinc-500 font-medium mt-auto">
        SBA portal by Madifor Technologies (0592664865)
      </footer>
    </>
  );
}




// -------------------------------------------------------------
// Sub-components for Admin Tabs
// -------------------------------------------------------------

function AdminSubjectManagementTab({ teachers, fetchTeachersList, fetching, institution, onToggleClassSubject, initialTeacherId, clearInitialTeacherId }) {
  const [mode, setMode] = useState('existing'); // 'existing' | 'new'
  const [subjectLevelTab, setSubjectLevelTab] = useState(SCHOOL_LEVELS.PRIMARY);
  const [selectedSubjectClassUid, setSelectedSubjectClassUid] = useState('');
  const [confirmRemoveKey, setConfirmRemoveKey] = useState('');
  const [updatingSubjectKey, setUpdatingSubjectKey] = useState('');
  const disabledSubjectKeys = getInstitutionDisabledSubjectKeys(institution);
  const disabledKeySet = new Set(disabledSubjectKeys);
  const activeJhsSubjects = JHS_SUBJECTS_LIST.filter((s) => !disabledKeySet.has(s.key.toUpperCase()));

  // Group and naturally sort Primary and JHS classes for class-by-class subject removal
  const { primaryClasses, jhsClasses } = groupAndSortClassesByLevel(teachers);
  const hasPrimaryClasses = primaryClasses.length > 0;
  const hasJhsClasses = jhsClasses.length > 0;
  const hasBothLevels = hasPrimaryClasses && hasJhsClasses;
  const effectiveSubjectLevel = hasBothLevels
    ? subjectLevelTab
    : (hasPrimaryClasses ? SCHOOL_LEVELS.PRIMARY : SCHOOL_LEVELS.JHS);
  const visibleLevelClasses =
    effectiveSubjectLevel === SCHOOL_LEVELS.PRIMARY ? primaryClasses : jhsClasses;
  const selectedSubjectClass =
    visibleLevelClasses.find((c) => c.uid === selectedSubjectClassUid) || visibleLevelClasses[0] || null;
  const selectedClassSubjectStatus = getClassSubjectStatus(selectedSubjectClass, institution);
  const classNameCounts = visibleLevelClasses.reduce((acc, cls) => {
    const label = String(cls.assignedClass || '').trim().toUpperCase();
    acc[label] = (acc[label] || 0) + 1;
    return acc;
  }, {});
  const [selectedTeacherUid, setSelectedTeacherUid] = useState('');
  const [teacherRoleType, setTeacherRoleType] = useState('subject_teacher'); // 'subject_teacher' | 'class_teacher'
  const [homeClass, setHomeClass] = useState('BS. 7');

  // New Subject Teacher account fields
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');

  // Matrix state: { [classOwnerUid]: ['MATHS', 'SCIENCE'] }
  const [matrixSelection, setMatrixSelection] = useState({});
  const [saving, setSaving] = useState(false);
  const [pendingConflicts, setPendingConflicts] = useState(null);

  // Live class data for coverage & grading tracker
  const [jhsSchoolsMap, setJhsSchoolsMap] = useState({});
  const [coverageClassUid, setCoverageClassUid] = useState('');

  // Strictly JHS teachers & dedicated subject teachers eligible in this school (KG 1–2 and BS. 1–6 are Class Teaching only)
  const jhsTeachers = teachers.filter(
    t => t.role === 'subject_teacher' || t.assignedClass === 'Subject Teacher' || isJhsClass(t.assignedClass)
  );

  // Official JHS Form Master classes (strictly BS. 7, BS. 8, BS. 9 and their streams; excludes KG & Primary class teaching)
  const jhsFormClasses = teachers.filter(t => {
    if (t.role === 'subject_teacher' || t.assignedClass === 'Subject Teacher') return false;
    if (!isJhsClass(t.assignedClass)) return false;
    if (mode === 'existing' && teacherRoleType === 'subject_teacher' && t.uid === selectedTeacherUid) {
      return false;
    }
    return true;
  }).sort((a, b) => (a.assignedClass || '').localeCompare(b.assignedClass || ''));

  // Load school documents for JHS classes to power the live grading completion tracker
  useEffect(() => {
    let active = true;
    async function loadJhsSchoolDocs() {
      const formClasses = teachers.filter(
        t => t.role !== 'subject_teacher' && t.assignedClass !== 'Subject Teacher' && isJhsClass(t.assignedClass)
      );
      const map = {};
      await Promise.all(formClasses.map(async (fc) => {
        try {
          const snap = await getDoc(doc(db, "schools", fc.uid));
          if (snap.exists()) {
            map[fc.uid] = snap.data();
          }
        } catch (e) {
          console.error(e);
        }
      }));
      if (active) {
        setJhsSchoolsMap(map);
        if (!coverageClassUid && formClasses.length > 0) {
          setCoverageClassUid(formClasses[0].uid);
        }
      }
    }
    if (teachers.length > 0) loadJhsSchoolDocs();
    return () => { active = false; };
  }, [teachers]);

  // Select teacher helper
  const handleSelectExistingTeacher = (uid) => {
    setSelectedTeacherUid(uid);
    setPendingConflicts(null);
    const found = teachers.find(t => t.uid === uid);
    if (!found) {
      setMatrixSelection({});
      return;
    }

    // Determine default role type: only dedicated subject_teacher accounts default to 'subject_teacher';
    // JHS Class Teachers (Form Masters) stay 'class_teacher' so they retain full access to their home class
    const existingAlloc = found.classAllocations || {};
    const hasExistingAlloc = Object.keys(existingAlloc).length > 0;
    const isDedicatedSubjectOnly =
      found.role === 'subject_teacher' || found.assignedClass === 'Subject Teacher';

    setTeacherRoleType(isDedicatedSubjectOnly ? 'subject_teacher' : 'class_teacher');
    setHomeClass(isJhsClass(found.assignedClass) ? found.assignedClass : 'BS. 7');

    if (hasExistingAlloc) {
      const nextMatrix = {};
      Object.entries(existingAlloc).forEach(([cUid, entry]) => {
        const targetUid = entry?.classUid || cUid;
        nextMatrix[targetUid] = (entry?.subjects || []).map(s => s.key);
      });
      setMatrixSelection(nextMatrix);
    } else {
      setMatrixSelection({});
    }
  };

  // Handle deep-link from User Management tab
  useEffect(() => {
    if (initialTeacherId && teachers.some(t => t.uid === initialTeacherId)) {
      setMode('existing');
      handleSelectExistingTeacher(initialTeacherId);
      if (clearInitialTeacherId) clearInitialTeacherId();
    } else if (!selectedTeacherUid && jhsTeachers.length > 0 && mode === 'existing') {
      handleSelectExistingTeacher(jhsTeachers[0].uid);
    }
  }, [initialTeacherId, teachers]);

  // Find who currently holds (classUid, subjectKey) among OTHER teachers
  const getSlotHolder = (classUid, subjectKey) => {
    const currentEditingUid = mode === 'existing' ? selectedTeacherUid : null;
    for (const t of teachers) {
      if (t.uid === currentEditingUid) continue;
      const alloc = t.classAllocations?.[classUid];
      if (alloc && Array.isArray(alloc.subjects) && alloc.subjects.some(s => s.key === subjectKey)) {
        return t;
      }
    }
    return null;
  };

  const toggleMatrixCell = (classUid, subjectKey) => {
    setPendingConflicts(null);
    setMatrixSelection(prev => {
      const currentList = prev[classUid] || [];
      const exists = currentList.includes(subjectKey);
      const nextList = exists
        ? currentList.filter(k => k !== subjectKey)
        : [...currentList, subjectKey];
      return {
        ...prev,
        [classUid]: nextList
      };
    });
  };

  const computeConflicts = () => {
    const conflicts = [];
    Object.entries(matrixSelection).forEach(([classUid, subKeys]) => {
      const clsObj = jhsFormClasses.find(c => c.uid === classUid);
      if (!clsObj) return;
      (subKeys || []).forEach(subKey => {
        const holder = getSlotHolder(classUid, subKey);
        if (holder) {
          const subObj = JHS_SUBJECTS_LIST.find(s => s.key === subKey);
          conflicts.push({
            classUid,
            className: clsObj.assignedClass,
            subjectKey: subKey,
            subjectName: subObj?.name || subKey,
            holderUid: holder.uid,
            holderName: holder.name
          });
        }
      });
    });
    return conflicts;
  };

  const handleSaveAllocations = async (e, forceConfirmTransfer = false) => {
    if (e && e.preventDefault) e.preventDefault();

    if (!institution?.id) {
      toast.error("No active institution found.");
      return;
    }

    // Build clean classAllocations & allocationKeys maps for active JHS classes
    const builtAllocations = {};
    const builtKeys = {};
    let totalSubjectsSelected = 0;

    jhsFormClasses.forEach(cls => {
      const chosenKeys = matrixSelection[cls.uid] || [];
      if (chosenKeys.length > 0) {
        const subObjects = JHS_SUBJECTS_LIST.filter(s => chosenKeys.includes(s.key));
        if (subObjects.length > 0) {
          builtAllocations[cls.uid] = {
            classUid: cls.uid,
            className: cls.assignedClass,
            subjects: subObjects
          };
          builtKeys[cls.uid] = subObjects.map(s => s.key);
          totalSubjectsSelected += subObjects.length;
        }
      }
    });

    if (mode === 'new') {
      if (!newName.trim() || !newEmail.trim() || !newPassword) {
        toast.error("Please enter Teacher Name, Login Email, and Password.");
        return;
      }
      if (totalSubjectsSelected === 0) {
        toast.error("Please tick at least one JHS Class & Subject in the grid below.");
        return;
      }
    } else {
      if (!selectedTeacherUid) {
        toast.error("Please select a teacher first.");
        return;
      }
    }

    // Check for conflicts with other teachers
    const conflicts = computeConflicts();
    if (conflicts.length > 0 && !forceConfirmTransfer) {
      setPendingConflicts(conflicts);
      return;
    }

    setSaving(true);
    try {
      let targetUid = selectedTeacherUid;
      let targetName = newName.trim();

      if (mode === 'new') {
        targetUid = await createTeacherUser(newEmail.trim(), newPassword, {
          displayName: newName.trim(),
          institutionId: institution.id,
        });
      } else {
        const existingT = teachers.find(t => t.uid === selectedTeacherUid);
        targetName = existingT?.name || 'Teacher';

        // Safety check: if converting an existing teacher to 'Dedicated Subject Teacher', verify their schools/{uid} doc has 0 students
        if (teacherRoleType === 'subject_teacher' && existingT?.role !== 'subject_teacher') {
          const checkSnap = await getDoc(doc(db, "schools", targetUid));
          if (checkSnap.exists()) {
            const sData = checkSnap.data();
            const totalLearners = ['Term 1', 'Term 2', 'Term 3'].reduce((sum, tName) => {
              return sum + (sData.terms?.[tName]?.students?.length || 0);
            }, 0) + (sData.students?.length || 0);
            if (totalLearners > 0) {
              toast.error(
                `Cannot convert "${targetName}" to a Dedicated Subject Teacher because their class (${existingT?.assignedClass || 'Form Class'}) already has enrolled learners! Please select "JHS Form Master + Extra Classes" instead.`,
                { duration: 6000 }
              );
              setSaving(false);
              return;
            }
          }
        }
      }

      const batch = writeBatch(db);

      // 1. If there were conflicts confirmed for transfer, remove those slots from previous holders using batch.update so deleted keys are removed
      if (conflicts.length > 0) {
        const holdersToUpdate = {};
        conflicts.forEach(c => {
          if (!holdersToUpdate[c.holderUid]) {
            const holderDoc = teachers.find(t => t.uid === c.holderUid);
            holdersToUpdate[c.holderUid] = {
              classAllocations: structuredClone(holderDoc?.classAllocations || {}),
              allocationKeys: structuredClone(holderDoc?.allocationKeys || {})
            };
          }
          const hAlloc = holdersToUpdate[c.holderUid].classAllocations[c.classUid];
          if (hAlloc && Array.isArray(hAlloc.subjects)) {
            hAlloc.subjects = hAlloc.subjects.filter(s => s.key !== c.subjectKey);
            if (hAlloc.subjects.length === 0) {
              delete holdersToUpdate[c.holderUid].classAllocations[c.classUid];
              delete holdersToUpdate[c.holderUid].allocationKeys[c.classUid];
            } else {
              holdersToUpdate[c.holderUid].allocationKeys[c.classUid] = hAlloc.subjects.map(s => s.key);
            }
          }
        });

        Object.entries(holdersToUpdate).forEach(([hUid, updatedMaps]) => {
          batch.update(doc(db, "teachers", hUid), updatedMaps);
        });
      }

      // 2. Ensure any assigned subject (e.g. FRENCH or ARABIC) is also enabled on the target Form Master's class subject list
      Object.entries(builtAllocations).forEach(([cUid, allocEntry]) => {
        const formMaster = teachers.find(t => t.uid === cUid);
        if (formMaster) {
          const currentSubs = Array.isArray(formMaster.subjects) && formMaster.subjects.length > 0
            ? [...formMaster.subjects]
            : JHS_SUBJECTS_LIST.filter(s => s.key !== 'FRENCH' && s.key !== 'ARABIC');
          const currentExcluded = Array.isArray(formMaster.excludedSubjects)
            ? formMaster.excludedSubjects.map((k) => String(k || '').trim().toUpperCase())
            : [];
          let nextExcluded = [...currentExcluded];
          let changed = false;
          allocEntry.subjects.forEach(sub => {
            const upperKey = String(sub.key || '').trim().toUpperCase();
            if (!currentSubs.some(cs => cs.key === sub.key)) {
              currentSubs.push(sub);
              changed = true;
            }
            if (nextExcluded.includes(upperKey)) {
              nextExcluded = nextExcluded.filter((k) => k !== upperKey);
              changed = true;
            }
          });
          if (changed) {
            batch.update(doc(db, "teachers", cUid), {
              subjects: currentSubs,
              excludedSubjects: nextExcluded,
            });
          }
        }
      });

      // 3. Save target teacher document (use batch.update for existing teachers so unticked classAllocations keys are cleanly replaced)
      if (mode === 'new') {
        const existingSchoolSnap = await getDoc(doc(db, "schools", targetUid)).catch(() => null);
        batch.set(doc(db, "teachers", targetUid), {
          name: targetName,
          email: newEmail.trim().toLowerCase(),
          authPass: newPassword,
          role: 'subject_teacher',
          assignedClass: 'Subject Teacher',
          level: 'JHS',
          institutionId: institution.id,
          createdDate: new Date().toISOString(),
          classAllocations: builtAllocations,
          allocationKeys: builtKeys
        });
        // Only remove leftover blank school doc if one actually exists (e.g. reclaimed deleted Class Teacher UID)
        if (existingSchoolSnap?.exists()) {
          batch.delete(doc(db, "schools", targetUid));
        }
      } else {
        const existingT = teachers.find(t => t.uid === selectedTeacherUid);
        const isDedicated = teacherRoleType === 'subject_teacher';
        const updatePayload = {
          role: isDedicated ? 'subject_teacher' : 'class_teacher',
          assignedClass: isDedicated ? 'Subject Teacher' : homeClass,
          level: 'JHS',
          classAllocations: builtAllocations,
          allocationKeys: builtKeys
        };
        if (!isDedicated && (!Array.isArray(existingT?.subjects) || existingT.subjects.length === 0)) {
          const baseJhsSubs = JHS_SUBJECTS_LIST.filter(s => s.key !== 'FRENCH' && s.key !== 'ARABIC');
          const ownExtraSubs = builtAllocations[targetUid]?.subjects || [];
          ownExtraSubs.forEach(sub => {
            if (!baseJhsSubs.some(cs => cs.key === sub.key)) {
              baseJhsSubs.push(sub);
            }
          });
          updatePayload.subjects = baseJhsSubs;
        }
        batch.update(doc(db, "teachers", targetUid), updatePayload);

        // If converted to Dedicated Subject Teacher, clean up any orphaned blank duplicate schools/{uid} document
        if (isDedicated) {
          batch.delete(doc(db, "schools", targetUid));
        }
      }

      await batch.commit();
      setPendingConflicts(null);

      if (mode === 'new') {
        toast.success(`Subject Teacher "${targetName}" created and allocated!`);
        setNewName('');
        setNewEmail('');
        setNewPassword('');
        setMatrixSelection({});
      } else {
        toast.success(`Subject allocations updated for "${targetName}"!`);
      }

      await fetchTeachersList();
    } catch (err) {
      console.error("Failed saving subject allocations:", err);
      toast.error(err.message || "Failed to save subject allocations.");
    } finally {
      setSaving(false);
    }
  };

  const allocatedTeachersList = teachers.filter(t => {
    const isJhsOrSubject =
      t.role === 'subject_teacher' ||
      t.assignedClass === 'Subject Teacher' ||
      isJhsClass(t.assignedClass);
    if (!isJhsOrSubject) return false;
    if (t.role === 'subject_teacher') return true;
    const jhsEntries = Object.values(t.classAllocations || {}).filter(
      entry => entry && (!entry.className || isJhsClass(entry.className))
    );
    return jhsEntries.length > 0;
  });

  const selectedCoverageClass = jhsFormClasses.find(c => c.uid === coverageClassUid) || jhsFormClasses[0] || null;
  const selectedCoverageSchoolDoc = selectedCoverageClass ? jhsSchoolsMap[selectedCoverageClass.uid] : null;
  const activeCoverageTerm = institution?.activeTerm || selectedCoverageSchoolDoc?.activeTerm || 'Term 1';
  const activeCoverageTermData = selectedCoverageSchoolDoc?.terms?.[activeCoverageTerm] || { students: [], grades: {}, gradeMeta: {} };

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      {/* Left 6 Columns: Creator & Matrix Allocation Editor */}
      <div className="lg:col-span-6 space-y-4">
        <div className="glass-card p-6 border border-zinc-200 dark:border-zinc-800/80 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 dark:border-zinc-800 pb-3">
            <div className="flex items-center gap-2">
              <BookOpen className="w-5 h-5 text-emerald-ink dark:text-emerald-400" />
              <div>
                <h3 className="text-sm font-bold text-zinc-900 dark:text-white">JHS Subject Allocation Matrix</h3>
                <p className="text-[10px] text-zinc-500 dark:text-zinc-400">
                  Assign multiple subjects across JHS classes (BS. 7, BS. 8, BS. 9) to a single login
                </p>
              </div>
            </div>
          </div>

          {/* Mode Toggle */}
          <div className="grid grid-cols-2 gap-2 p-1 bg-zinc-100 dark:bg-zinc-900 rounded-xl border border-zinc-200 dark:border-zinc-800">
            <button
              type="button"
              onClick={() => {
                setMode('existing');
                setPendingConflicts(null);
                if (jhsTeachers.length > 0 && !selectedTeacherUid) {
                  handleSelectExistingTeacher(jhsTeachers[0].uid);
                }
              }}
              className={`py-2 px-3 rounded-lg text-xs font-bold transition-all ${
                mode === 'existing'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
              }`}
            >
              Assign / Convert Existing Teacher
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('new');
                setPendingConflicts(null);
                setMatrixSelection({});
              }}
              className={`py-2 px-3 rounded-lg text-xs font-bold transition-all ${
                mode === 'new'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
              }`}
            >
              + New Subject Teacher Login
            </button>
          </div>

          <form onSubmit={(e) => handleSaveAllocations(e, false)} className="space-y-4 text-xs font-semibold">
            {mode === 'existing' ? (
              <div className="space-y-3 bg-zinc-50 dark:bg-zinc-900/40 p-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800">
                <div>
                  <label className="block text-[10px] text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-1">
                    Select JHS Teacher Account
                  </label>
                  <select
                    value={selectedTeacherUid}
                    onChange={(e) => handleSelectExistingTeacher(e.target.value)}
                    className="w-full bg-white dark:bg-[#121214] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-zinc-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-ink"
                  >
                    <option value="">-- Select Teacher --</option>
                    {jhsTeachers.map(t => (
                      <option key={t.uid} value={t.uid}>
                        {t.name} ({t.email}) — {t.role === 'subject_teacher' ? 'Subject Teacher' : t.assignedClass}
                      </option>
                    ))}
                  </select>
                </div>

                {selectedTeacherUid && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div>
                      <label className="block text-[10px] text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-1">
                        Account Role Type
                      </label>
                      <select
                        value={teacherRoleType}
                        onChange={(e) => setTeacherRoleType(e.target.value)}
                        className="w-full bg-white dark:bg-[#121214] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-zinc-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-ink"
                      >
                        <option value="subject_teacher">Dedicated Subject Teacher (No Form Class)</option>
                        <option value="class_teacher">Form Master + Subject Teacher</option>
                      </select>
                    </div>
                    {teacherRoleType === 'class_teacher' && (
                      <div>
                        <label className="block text-[10px] text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-1">
                          Form Master Home Class
                        </label>
                        <select
                          value={homeClass}
                          onChange={(e) => setHomeClass(e.target.value)}
                          className="w-full bg-white dark:bg-[#121214] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-zinc-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-ink"
                        >
                          {ALL_CLASSES_LIST.filter(c => isJhsClass(c)).map(cls => (
                            <option key={cls} value={cls}>{cls}</option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                )}
                {teacherRoleType === 'subject_teacher' && selectedTeacherUid && (
                  <p className="text-[10px] text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 rounded-lg p-2">
                    Saving as <strong>Dedicated Subject Teacher</strong> will link this login directly to the ticked JHS classes below and automatically remove any duplicate blank class record for this teacher.
                  </p>
                )}
                {teacherRoleType === 'class_teacher' && selectedTeacherUid && (
                  <p className="text-[10px] text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800/60 rounded-lg p-2">
                    As Class Teacher of <strong>{homeClass}</strong>, this account automatically retains <strong>full Gradebook access to all subjects</strong> in <strong>{homeClass}</strong>, plus subject-specific access to any other JHS classes ticked below.
                  </p>
                )}
              </div>
            ) : (
              <div className="space-y-3 bg-zinc-50 dark:bg-zinc-900/40 p-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800">
                <div>
                  <label className="block text-[10px] text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-1">
                    Subject Teacher Full Name
                  </label>
                  <input
                    type="text"
                    required
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="e.g. Amlado Seyram"
                    className="w-full bg-white dark:bg-[#121214] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-zinc-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-ink"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-1">
                      Login Email
                    </label>
                    <input
                      type="email"
                      required
                      value={newEmail}
                      onChange={(e) => setNewEmail(e.target.value)}
                      placeholder="maths@school.com"
                      className="w-full bg-white dark:bg-[#121214] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-zinc-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-ink"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-1">
                      Login Password
                    </label>
                    <input
                      type="text"
                      required
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="Min 6 characters"
                      className="w-full bg-white dark:bg-[#121214] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-zinc-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-ink font-mono"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Class x Subject Allocation Checkbox Table */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="block text-[10px] text-zinc-500 dark:text-zinc-400 uppercase tracking-wider font-bold">
                  Tick Assigned JHS Classes & Subjects
                </label>
                <button
                  type="button"
                  onClick={() => setMatrixSelection({})}
                  className="text-[10px] text-zinc-500 hover:text-rose-500 underline"
                >
                  Clear All Ticks
                </button>
              </div>

              {jhsFormClasses.length === 0 ? (
                <div className="p-6 text-center text-xs text-zinc-500 border border-dashed border-zinc-300 dark:border-zinc-800 rounded-xl">
                  No JHS Form Master classes (BS. 7, BS. 8, BS. 9) found yet. Create the main class accounts in User Management first.
                </div>
              ) : (
                <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="bg-zinc-100 dark:bg-zinc-900 border-b border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-300">
                        <th className="p-2.5 font-bold">JHS Subject</th>
                        {jhsFormClasses.map(cls => (
                          <th key={cls.uid} className="p-2 text-center min-w-[92px] border-l border-zinc-200 dark:border-zinc-800">
                            <div className="font-black text-emerald-ink dark:text-emerald-400 text-[11px]">{cls.assignedClass}</div>
                            <div className="text-[9px] font-medium text-zinc-400 truncate max-w-[90px] mx-auto" title={cls.name}>
                              {cls.name}
                            </div>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800/60">
                      {activeJhsSubjects.map(sub => (
                        <tr key={sub.key} className="hover:bg-zinc-50 dark:hover:bg-zinc-900/30 transition-colors">
                          <td className="p-2.5 font-semibold text-zinc-800 dark:text-zinc-200">
                            <div>{sub.name}</div>
                            <div className="text-[9px] text-zinc-400 font-mono">{sub.key}</div>
                          </td>
                          {jhsFormClasses.map(cls => {
                            const isChecked = (matrixSelection[cls.uid] || []).includes(sub.key);
                            const holder = getSlotHolder(cls.uid, sub.key);
                            return (
                              <td
                                key={cls.uid}
                                onClick={() => toggleMatrixCell(cls.uid, sub.key)}
                                className={`p-2 text-center border-l border-zinc-200 dark:border-zinc-800 cursor-pointer select-none transition-colors ${
                                  isChecked
                                    ? 'bg-emerald-50/80 dark:bg-emerald-950/30'
                                    : holder
                                      ? 'bg-amber-50/40 dark:bg-amber-950/15'
                                      : ''
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={() => {}}
                                  className="rounded border-zinc-300 dark:border-zinc-700 text-emerald-600 focus:ring-emerald-500 w-4 h-4 cursor-pointer"
                                />
                                {holder && (
                                  <div
                                    className="text-[9px] mt-0.5 px-1 py-0.5 rounded bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 font-bold truncate max-w-[85px] mx-auto"
                                    title={`Currently assigned to ${holder.name || 'Teacher'}`}
                                  >
                                    {(holder.name || 'Teacher').split(' ')[0]}
                                  </div>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Conflict Warning & Confirmation Card */}
            {pendingConflicts && pendingConflicts.length > 0 && (
              <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 rounded-xl p-4 space-y-3">
                <div className="flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <div className="text-xs text-amber-900 dark:text-amber-200">
                    <p className="font-bold">Subject Reassignment Confirmation</p>
                    <p className="text-[11px] mt-0.5">
                      The following class subject(s) are currently assigned to another teacher. Confirming will automatically transfer them to this teacher:
                    </p>
                    <ul className="list-disc list-inside mt-1.5 space-y-0.5 text-[11px] font-semibold">
                      {pendingConflicts.map((c, idx) => (
                        <li key={idx}>
                          {c.className} — {c.subjectName} (from <strong>{c.holderName}</strong>)
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setPendingConflicts(null)}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={(e) => handleSaveAllocations(e, true)}
                    className="px-3.5 py-1.5 rounded-lg text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white shadow-sm"
                  >
                    {saving ? "Transferring..." : "Confirm & Transfer Subjects"}
                  </button>
                </div>
              </div>
            )}

            {!pendingConflicts && (
              <button
                type="submit"
                disabled={saving || jhsFormClasses.length === 0}
                className="w-full bg-emerald-ink hover:bg-emerald-900 disabled:opacity-50 text-white rounded-lg py-2.5 text-xs font-bold flex items-center justify-center gap-2 transition-colors shadow"
              >
                {saving ? (
                  <>
                    <span className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    Saving Subject Allocations...
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4" />
                    {mode === 'new' ? 'Create Subject Teacher & Allocate' : 'Save Subject Allocations'}
                  </>
                )}
              </button>
            )}
          </form>
        </div>
      </div>

      {/* Right 6 Columns: Allocated Subject Teachers Directory & Live Coverage Tracker */}
      <div className="lg:col-span-6 space-y-6">
        {/* Card 1: Active Subject Teachers & Multi-Class Teachers */}
        <div className="glass-card p-6 border border-zinc-200 dark:border-zinc-800/80 space-y-4">
          <div className="flex items-center justify-between border-b border-zinc-200 dark:border-zinc-800 pb-3">
            <div>
              <h3 className="text-sm font-bold text-zinc-900 dark:text-white">
                Allocated JHS Subject Teachers ({allocatedTeachersList.length})
              </h3>
              <p className="text-[10px] text-zinc-500 dark:text-zinc-400">
                Teachers with multi-class or subject-specific login access
              </p>
            </div>
          </div>

          {allocatedTeachersList.length === 0 ? (
            <div className="p-8 text-center text-xs text-zinc-500 border border-dashed border-zinc-200 dark:border-zinc-800 rounded-xl">
              No subject allocations configured yet. Use the matrix on the left to assign subjects across BS. 7, BS. 8, and BS. 9.
            </div>
          ) : (
            <div className="space-y-3 max-h-[360px] overflow-y-auto custom-scrollbar pr-1">
              {allocatedTeachersList.map(t => {
                const allocEntries = Object.values(t.classAllocations || {}).filter(
                  entry => entry && (!entry.className || isJhsClass(entry.className))
                );
                return (
                  <div
                    key={t.uid}
                    className="p-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/60 dark:bg-zinc-900/40 flex flex-col gap-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-bold text-zinc-900 dark:text-white">{t.name}</span>
                          {t.role === 'subject_teacher' ? (
                            <span className="text-[9px] px-2 py-0.5 rounded-full bg-blue-100 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300 border border-blue-300 dark:border-blue-800 font-bold uppercase">
                              Subject Teacher
                            </span>
                          ) : (
                            <span className="text-[9px] px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800 font-bold uppercase">
                              Form Master ({t.assignedClass}) + Subject
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400">{t.email}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setMode('existing');
                          handleSelectExistingTeacher(t.uid);
                        }}
                        className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-emerald-ink/10 hover:bg-emerald-ink/20 text-emerald-ink dark:text-emerald-400 border border-emerald-ink/20 flex items-center gap-1 transition-colors shrink-0"
                      >
                        <Pencil className="w-3 h-3" />
                        Edit Matrix
                      </button>
                    </div>

                    {allocEntries.length === 0 ? (
                      <p className="text-[11px] text-amber-600 dark:text-amber-400 italic">
                        No classes assigned yet — click Edit Matrix to allocate subjects.
                      </p>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {allocEntries.map(entry => (
                          <div
                            key={entry.classUid}
                            className="text-[10px] bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-lg px-2.5 py-1 font-semibold"
                          >
                            <span className="font-black text-emerald-ink dark:text-emerald-400 mr-1.5">{entry.className}:</span>
                            <span className="text-zinc-700 dark:text-zinc-300">
                              {(entry.subjects || []).map(s => s.key).join(', ')}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Card 2: Live JHS Class Subject Coverage & Grading Tracker */}
        <div className="glass-card p-6 border border-zinc-200 dark:border-zinc-800/80 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 dark:border-zinc-800 pb-3">
            <div>
              <h3 className="text-sm font-bold text-zinc-900 dark:text-white">
                Live JHS Subject Coverage & Grading Status
              </h3>
              <p className="text-[10px] text-zinc-500 dark:text-zinc-400">
                Track which teacher holds each subject and whether marks have been entered ({activeCoverageTerm})
              </p>
            </div>
            {jhsFormClasses.length > 0 && (
              <select
                value={selectedCoverageClass?.uid || ''}
                onChange={(e) => setCoverageClassUid(e.target.value)}
                className="bg-white dark:bg-[#121214] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-1.5 text-xs font-bold text-emerald-ink dark:text-emerald-400"
              >
                {jhsFormClasses.map(cls => (
                  <option key={cls.uid} value={cls.uid}>
                    {cls.assignedClass} ({cls.name})
                  </option>
                ))}
              </select>
            )}
          </div>

          {selectedCoverageClass ? (
            <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-zinc-100 dark:bg-zinc-900 border-b border-zinc-200 dark:border-zinc-800 text-zinc-500 dark:text-zinc-400">
                    <th className="p-2.5">Subject</th>
                    <th className="p-2.5">Assigned Teacher</th>
                    <th className="p-2.5 text-center">Grading Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800/60">
                  {buildTeacherSubjectInfo(selectedCoverageClass, null, institution).teacherSubjects.map(sub => {
                    // Find subject teacher assigned to (selectedCoverageClass.uid, sub.key)
                    const assignedSubTeacher = teachers.find(t =>
                      t.classAllocations?.[selectedCoverageClass.uid]?.subjects?.some(s => s.key === sub.key)
                    );
                    const totalLearners = (activeCoverageTermData.students || []).length;
                    const subGradesMap = activeCoverageTermData.grades?.[sub.key] || {};
                    const gradedLearners = (activeCoverageTermData.students || []).filter(st => {
                      const g = subGradesMap[st.sn];
                      if (!g) return false;
                      if (g.mode === 'kg' || resolveSchoolLevel(selectedCoverageClass.assignedClass, selectedCoverageClass.level) === SCHOOL_LEVELS.KG) {
                        return Boolean(g.rating || (g.indicators && Object.values(g.indicators).some(Boolean)));
                      }
                      return Boolean(g.gw1 || g.test || g.gw2 || g.proj || g.exams);
                    }).length;
                    const meta = activeCoverageTermData.gradeMeta?.[sub.key];

                    return (
                      <tr key={sub.key} className="hover:bg-zinc-50 dark:hover:bg-zinc-900/30">
                        <td className="p-2.5 font-semibold text-zinc-800 dark:text-zinc-200">
                          {sub.name} <span className="text-[10px] text-zinc-400 font-mono">({sub.key})</span>
                        </td>
                        <td className="p-2.5">
                          {assignedSubTeacher ? (
                            <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
                              {assignedSubTeacher.name}
                            </span>
                          ) : (
                            <span className="text-[11px] text-zinc-500">
                              {selectedCoverageClass.name} <span className="text-[9px] text-zinc-400">(Form Master)</span>
                            </span>
                          )}
                        </td>
                        <td className="p-2.5 text-center">
                          {totalLearners === 0 ? (
                            <span className="text-[10px] text-zinc-400">No Roster Yet</span>
                          ) : gradedLearners >= totalLearners ? (
                            <span
                              className="inline-block bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800 px-2 py-0.5 rounded text-[10px] font-bold"
                              title={meta?.updatedByName ? `Last saved by ${meta.updatedByName}` : ''}
                            >
                              {gradedLearners}/{totalLearners} Graded ✓
                            </span>
                          ) : gradedLearners > 0 ? (
                            <span
                              className="inline-block bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-800 px-2 py-0.5 rounded text-[10px] font-bold"
                              title={meta?.updatedByName ? `Last saved by ${meta.updatedByName}` : ''}
                            >
                              {gradedLearners}/{totalLearners} In Progress
                            </span>
                          ) : (
                            <span className="inline-block bg-zinc-100 dark:bg-zinc-800 text-zinc-500 px-2 py-0.5 rounded text-[10px] font-semibold">
                              0/{totalLearners} Pending
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="p-6 text-center text-xs text-zinc-500">
              No JHS classes available to inspect.
            </div>
          )}
        </div>
      </div>
      </div>

      {/* Minimalist Class-by-Class Subject Removal & Restore Card (Sorted into Primary & JHS) */}
      {institution?.id && (
        <section
          aria-label="Remove or Restore Subjects by Class"
          style={{ fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" }}
          className="bg-white dark:bg-[#0e0e11] rounded-2xl border border-zinc-200/90 dark:border-zinc-800/90 p-5 sm:p-7 space-y-6 shadow-sm"
        >
          {/* Minimalist Header */}
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-zinc-100 dark:border-zinc-800/80 pb-4">
            <div className="space-y-1">
              <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-zinc-900 dark:text-zinc-100">
                Remove or Restore Subjects by Class
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed max-w-2xl">
                Choose a class to hide or restore subjects. Removed subjects disappear from teacher portals and report cards, even if marks were already entered.
              </p>
            </div>
            {!hasBothLevels && (hasPrimaryClasses || hasJhsClasses) && (
              <span className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400 px-2.5 py-1 rounded-full bg-zinc-100 dark:bg-zinc-900 border border-zinc-200/70 dark:border-zinc-800">
                {hasPrimaryClasses ? 'Primary' : 'JHS'}
              </span>
            )}
          </div>

          {!hasPrimaryClasses && !hasJhsClasses ? (
            <div className="py-8 text-center text-xs text-zinc-500 dark:text-zinc-400 rounded-xl border border-dashed border-zinc-200 dark:border-zinc-800">
              No Primary or JHS classes found yet. Add classes under Class Management first.
            </div>
          ) : (
            <div className="space-y-5">
              {/* Step 1: Primary / JHS Section Switcher (only shown when school runs both levels) */}
              {hasBothLevels && (
                <div className="space-y-2">
                  <span className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                    1. Select level
                  </span>
                  <div className="inline-flex p-1 rounded-xl bg-zinc-100/90 dark:bg-zinc-900 border border-zinc-200/70 dark:border-zinc-800">
                    {[
                      { id: SCHOOL_LEVELS.PRIMARY, label: 'Primary', count: primaryClasses.length },
                      { id: SCHOOL_LEVELS.JHS, label: 'JHS', count: jhsClasses.length },
                    ].map((lvl) => {
                      const isActive = effectiveSubjectLevel === lvl.id;
                      return (
                        <button
                          key={lvl.id}
                          type="button"
                          onClick={() => {
                            setSubjectLevelTab(lvl.id);
                            setSelectedSubjectClassUid('');
                            setConfirmRemoveKey('');
                          }}
                          className={`px-4 py-1.5 rounded-lg text-xs font-medium transition-all flex items-center gap-1.5 ${
                            isActive
                              ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-50 shadow-sm'
                              : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
                          }`}
                        >
                          <span>{lvl.label}</span>
                          <span className={`text-[11px] ${isActive ? 'text-zinc-500 dark:text-zinc-400' : 'text-zinc-400 dark:text-zinc-500'}`}>
                            {lvl.count}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Step 2: Class Picker */}
              <div className="space-y-2">
                <span className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                  {hasBothLevels ? '2. Select class' : 'Select class'}
                </span>
                <div className="flex flex-wrap gap-2">
                  {visibleLevelClasses.map((cls) => {
                    const isSelected = selectedSubjectClass?.uid === cls.uid;
                    const clsStatus = getClassSubjectStatus(cls, institution);
                    const dupCount = classNameCounts[String(cls.assignedClass || '').trim().toUpperCase()] || 1;
                    const firstName = String(cls.name || '').trim().split(/\s+/)[0];
                    return (
                      <button
                        key={cls.uid}
                        type="button"
                        onClick={() => {
                          setSelectedSubjectClassUid(cls.uid);
                          setConfirmRemoveKey('');
                        }}
                        className={`px-3.5 py-2 rounded-xl border text-xs font-medium transition-all flex items-center gap-2 ${
                          isSelected
                            ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 border-zinc-900 dark:border-zinc-100 shadow-sm'
                            : 'bg-white dark:bg-zinc-900/50 text-zinc-700 dark:text-zinc-300 border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 dark:hover:border-zinc-600'
                        }`}
                      >
                        <span>
                          {cls.assignedClass}
                          {dupCount > 1 && firstName ? ` · ${firstName}` : ''}
                        </span>
                        {clsStatus.removedCount > 0 && (
                          <span
                            className={`text-[10px] font-normal ${
                              isSelected
                                ? 'text-zinc-300 dark:text-zinc-600'
                                : 'text-zinc-400 dark:text-zinc-500'
                            }`}
                          >
                            {clsStatus.removedCount} hidden
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Selected Class Subject Workspace */}
              {selectedSubjectClass && (
                <div className="rounded-xl border border-zinc-200/80 dark:border-zinc-800/80 bg-zinc-50/60 dark:bg-zinc-950/30 p-4 sm:p-5 space-y-5">
                  {/* Quiet Class Context Header */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3.5 border-b border-zinc-200/70 dark:border-zinc-800/70">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                        {selectedSubjectClass.assignedClass}
                      </span>
                      <span className="text-zinc-300 dark:text-zinc-700">·</span>
                      <span className="text-zinc-500 dark:text-zinc-400">
                        {selectedClassSubjectStatus.level}
                      </span>
                      {selectedSubjectClass.name && !isPlaceholderTeacherName(selectedSubjectClass.name) && (
                        <>
                          <span className="text-zinc-300 dark:text-zinc-700">·</span>
                          <span className="text-zinc-500 dark:text-zinc-400">
                            {selectedSubjectClass.name}
                          </span>
                        </>
                      )}
                    </div>
                    <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                      {selectedClassSubjectStatus.activeSubjects.length} active
                      {selectedClassSubjectStatus.removedCount > 0
                        ? ` · ${selectedClassSubjectStatus.removedCount} removed`
                        : ''}
                    </div>
                  </div>

                  {/* Active Subjects for Selected Class */}
                  <div className="space-y-2.5">
                    <span className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                      Active subjects in {selectedSubjectClass.assignedClass}
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {selectedClassSubjectStatus.activeSubjects.map((sub) => {
                        const subKeyUpper = String(sub.key || '').trim().toUpperCase();
                        const isConfirming = confirmRemoveKey === subKeyUpper;
                        const isBusy = updatingSubjectKey === subKeyUpper;
                        const isLastSubject = selectedClassSubjectStatus.activeSubjects.length <= 1;
                        return (
                          <div
                            key={sub.key}
                            className={`rounded-lg border px-3.5 py-2.5 flex items-center justify-between gap-3 transition-colors ${
                              isConfirming
                                ? 'bg-rose-50/70 dark:bg-rose-950/25 border-rose-300/90 dark:border-rose-800/80'
                                : 'bg-white dark:bg-zinc-900/70 border-zinc-200/90 dark:border-zinc-800'
                            }`}
                          >
                            <div className="min-w-0">
                              <p className="text-[13px] font-medium text-zinc-800 dark:text-zinc-100 truncate">
                                {sub.name}
                              </p>
                              {isConfirming && (
                                <p className="text-[11px] text-rose-700 dark:text-rose-300 mt-0.5">
                                  Remove from {selectedSubjectClass.assignedClass}?
                                </p>
                              )}
                            </div>

                            {isConfirming ? (
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={async () => {
                                    setUpdatingSubjectKey(subKeyUpper);
                                    const ok = await onToggleClassSubject?.(selectedSubjectClass, sub, true);
                                    if (ok) {
                                      setMatrixSelection((prev) => {
                                        const currentList = prev[selectedSubjectClass.uid];
                                        if (!Array.isArray(currentList)) return prev;
                                        return {
                                          ...prev,
                                          [selectedSubjectClass.uid]: currentList.filter(
                                            (k) => String(k || '').trim().toUpperCase() !== subKeyUpper
                                          ),
                                        };
                                      });
                                    }
                                    setUpdatingSubjectKey('');
                                    setConfirmRemoveKey('');
                                  }}
                                  className="px-2.5 py-1 rounded-md bg-rose-600 hover:bg-rose-700 text-white text-xs font-medium transition-colors disabled:opacity-50"
                                >
                                  {isBusy ? 'Removing...' : 'Confirm'}
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => setConfirmRemoveKey('')}
                                  className="px-2 py-1 rounded-md text-xs font-medium text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200 transition-colors"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                disabled={Boolean(updatingSubjectKey) || isLastSubject}
                                onClick={() => setConfirmRemoveKey(subKeyUpper)}
                                title={
                                  isLastSubject
                                    ? 'At least one subject must remain active'
                                    : `Remove ${sub.name} from ${selectedSubjectClass.assignedClass}`
                                }
                                className="shrink-0 px-2.5 py-1 rounded-md text-xs font-medium text-zinc-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50/70 dark:hover:bg-rose-950/30 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
                              >
                                Remove
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Removed / Not Offered Subjects for Selected Class */}
                  {selectedClassSubjectStatus.inactiveSubjects.length > 0 && (
                    <div className="pt-4 border-t border-zinc-200/70 dark:border-zinc-800/70 space-y-2.5">
                      <span className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                        Removed or not offered in {selectedSubjectClass.assignedClass}
                      </span>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {selectedClassSubjectStatus.inactiveSubjects.map((sub) => {
                          const subKeyUpper = String(sub.key || '').trim().toUpperCase();
                          const isBusy = updatingSubjectKey === subKeyUpper;
                          return (
                            <div
                              key={sub.key}
                              className="rounded-lg border border-dashed border-zinc-200 dark:border-zinc-800 bg-white/50 dark:bg-zinc-900/20 px-3.5 py-2.5 flex items-center justify-between gap-3"
                            >
                              <div className="min-w-0 flex items-center gap-2">
                                <span
                                  className={`text-[13px] truncate ${
                                    sub.isRemoved
                                      ? 'text-zinc-400 dark:text-zinc-500 line-through'
                                      : 'text-zinc-500 dark:text-zinc-400'
                                  }`}
                                >
                                  {sub.name}
                                </span>
                                <span className="shrink-0 text-[10px] text-zinc-400 dark:text-zinc-500">
                                  {sub.isRemoved ? 'Removed' : 'Optional'}
                                </span>
                              </div>
                              <button
                                type="button"
                                disabled={Boolean(updatingSubjectKey)}
                                onClick={async () => {
                                  setUpdatingSubjectKey(subKeyUpper);
                                  await onToggleClassSubject?.(selectedSubjectClass, sub, false);
                                  setUpdatingSubjectKey('');
                                }}
                                className="shrink-0 px-2.5 py-1 rounded-md border border-zinc-300 dark:border-zinc-700 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-900 hover:text-white hover:border-zinc-900 dark:hover:bg-zinc-100 dark:hover:text-zinc-900 dark:hover:border-zinc-100 transition-colors disabled:opacity-40"
                              >
                                {isBusy ? 'Saving...' : (sub.isRemoved ? 'Restore' : 'Add')}
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}

function AdminOverviewTab({
  teachers,
  allTeachers = [],
  institution,
  adminUser,
  onToggleTermLock,
  onPackageSaved,
  onSmsPackageUpdated,
  setPrintAll,
  setPrintSingleStudent,
  setPrintData,
}) {
  const savedOverviewNav = readNavState(adminUser?.uid);
  const defaultSchoolTerm = institution?.activeTerm || 'Term 1';
  const restoredReadinessTerm =
    savedOverviewNav.adminReadinessTerm && isTermSelectable(savedOverviewNav.adminReadinessTerm, defaultSchoolTerm)
      ? savedOverviewNav.adminReadinessTerm
      : defaultSchoolTerm;
  const restoredWorkspaceTerm =
    savedOverviewNav.adminWorkspaceTerm && isTermSelectable(savedOverviewNav.adminWorkspaceTerm, defaultSchoolTerm)
      ? savedOverviewNav.adminWorkspaceTerm
      : defaultSchoolTerm;

  const [classData, setClassData] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshTick, setRefreshTick] = useState(0);
  const [selectedClass, setSelectedClass] = useState(null);
  const [workspaceInitialTab, setWorkspaceInitialTab] = useState(() =>
    resolveValidTab(savedOverviewNav.adminWorkspaceTab, VALID_WORKSPACE_TABS, 'positions')
  );
  const [workspaceInitialSubjectKey, setWorkspaceInitialSubjectKey] = useState(
    () => savedOverviewNav.adminWorkspaceSubjectKey || ''
  );
  const [selectedTerm, setSelectedTerm] = useState(restoredWorkspaceTerm);
  const [readinessTerm, setReadinessTerm] = useState(restoredReadinessTerm);
  const hasRestoredWorkspaceRef = useRef(false);
  const overviewReturnIdxRef = useRef(null);
  const classDataRef = useRef(classData);
  classDataRef.current = classData;

  useEffect(() => {
    const unsubRoute = appHistory.subscribeRoute((route) => {
      if (route?.scope !== 'admin' || route.tab !== 'overview') return;
      if (!route.classUid) {
        setSelectedClass(null);
        setWorkspaceInitialTab('positions');
        setWorkspaceInitialSubjectKey('');
        if (adminUser?.uid) {
          patchNavState(adminUser.uid, {
            adminSelectedClassUid: '',
            adminWorkspaceTab: 'positions',
            adminWorkspaceSubjectKey: '',
          });
        }
        return;
      }
      const match = classDataRef.current.find((c) => c.uid === route.classUid);
      if (match) {
        setWorkspaceInitialTab(route.wsTab || 'positions');
        setWorkspaceInitialSubjectKey(route.subjectKey || '');
        setSelectedClass(match);
      }
    });
    const handleOverviewHome = () => {
      setSelectedClass(null);
      setWorkspaceInitialTab('positions');
      setWorkspaceInitialSubjectKey('');
      if (adminUser?.uid) {
        patchNavState(adminUser.uid, {
          adminSelectedClassUid: '',
          adminWorkspaceTab: 'positions',
          adminWorkspaceSubjectKey: '',
        });
      }
    };
    window.addEventListener('websba:admin-overview-home', handleOverviewHome);
    return () => {
      unsubRoute();
      window.removeEventListener('websba:admin-overview-home', handleOverviewHome);
    };
  }, [adminUser?.uid]);

  useEffect(() => {
    const nextActive = institution?.activeTerm || 'Term 1';
    setReadinessTerm((curr) => (isTermSelectable(curr, nextActive) ? curr : nextActive));
  }, [institution?.activeTerm]);

  useEffect(() => {
    if (adminUser?.uid && readinessTerm) {
      patchNavState(adminUser.uid, { adminReadinessTerm: readinessTerm });
    }
  }, [adminUser?.uid, readinessTerm]);

  useEffect(() => {
    async function loadData() {
      setLoading(true);
      try {
        const enriched = await Promise.all(teachers.map(async (t) => {
          const docRef = doc(db, "schools", t.uid);
          const docSnap = await getDoc(docRef);
          const sData = docSnap.exists() ? docSnap.data() : null;
          const activeTerm = institution?.activeTerm || sData?.activeTerm || "Term 1";
          const activeTermData = sData?.terms?.[activeTerm] || { students: [], grades: {} };
          return {
            ...t,
            schoolData: sData,
            students: activeTermData.students || [],
            grades: activeTermData.grades || {}
          };
        }));
        setClassData(enriched);
        if (!hasRestoredWorkspaceRef.current) {
          hasRestoredWorkspaceRef.current = true;
          const savedClassUid = readNavState(adminUser?.uid).adminSelectedClassUid;
          if (savedClassUid) {
            const match = enriched.find((c) => c.uid === savedClassUid);
            if (match) {
              setSelectedClass(match);
            } else if (adminUser?.uid) {
              patchNavState(adminUser.uid, { adminSelectedClassUid: '' });
            }
          }
        }
      } catch (e) {
        console.error(e);
      } finally {
        setLoading(false);
      }
    }
    if (teachers.length > 0) loadData();
    else setLoading(false);
  }, [teachers, institution?.activeTerm, refreshTick]);

  // Real-time listener on the currently opened class so updates by teachers automatically
  // refresh the Headteacher's Class Overview and Termly Record Pack PDF/Print.
  useEffect(() => {
    const classUid = selectedClass?.uid;
    if (!classUid || !db) return undefined;

    const unsub = onSnapshot(
      doc(db, "schools", classUid),
      (snap) => {
        if (!snap.exists()) return;
        const freshData = snap.data();
        const actTerm = institution?.activeTerm || freshData?.activeTerm || "Term 1";
        const actTermData = freshData?.terms?.[actTerm] || { students: [], grades: {} };
        setSelectedClass((prev) => {
          if (!prev || prev.uid !== classUid) return prev;
          return {
            ...prev,
            schoolData: freshData,
            students: actTermData.students || [],
            grades: actTermData.grades || {},
          };
        });
        setClassData((prev) =>
          prev.map((c) =>
            c.uid === classUid
              ? {
                  ...c,
                  schoolData: freshData,
                  students: actTermData.students || [],
                  grades: actTermData.grades || {},
                }
              : c
          )
        );
      },
      (err) => {
        console.warn("Admin class overview live listener skipped:", err?.message || err);
      }
    );

    return () => unsub();
  }, [selectedClass?.uid, institution?.activeTerm]);

  const handlePatchClassDataLocal = (classUid, updater) => {
    if (!classUid || typeof updater !== 'function') return;
    const applyPatch = (entry) => {
      const nextSchoolData = updater(entry.schoolData);
      const actTerm = institution?.activeTerm || nextSchoolData?.activeTerm || 'Term 1';
      const actTermData = nextSchoolData?.terms?.[actTerm] || { students: [], grades: {} };
      return {
        ...entry,
        schoolData: nextSchoolData,
        students: actTermData.students || [],
        grades: actTermData.grades || {},
      };
    };
    setSelectedClass((prev) => (prev && prev.uid === classUid ? applyPatch(prev) : prev));
    setClassData((prev) => prev.map((c) => (c.uid === classUid ? applyPatch(c) : c)));
  };

  const readiness = computeSchoolTermReadiness({
    classesData: classData,
    allTeachers,
    institution,
    termKey: readinessTerm,
  });

  if (loading) return <div className="p-8 text-center text-zinc-500">Loading class overviews...</div>;

  if (selectedClass) {
    return (
      <AdminClassWorkspace
        selectedClass={selectedClass}
        allClasses={readiness.classes.map((rc) => rc.rawClass)}
        onSelectClass={(nextCls) => {
          setWorkspaceInitialSubjectKey('');
          setSelectedClass(nextCls);
          if (adminUser?.uid && nextCls?.uid) {
            patchNavState(adminUser.uid, {
              adminSelectedClassUid: nextCls.uid,
              adminWorkspaceSubjectKey: '',
            });
          }
        }}
        onBack={() => {
          if (adminUser?.uid) {
            patchNavState(adminUser.uid, {
              adminSelectedClassUid: '',
              adminWorkspaceTab: 'positions',
              adminWorkspaceSubjectKey: '',
            });
          }
          if (typeof window !== 'undefined') {
            window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
            if (document.documentElement) document.documentElement.scrollTop = 0;
            if (document.body) document.body.scrollTop = 0;
          }
          const returnIdx = overviewReturnIdxRef.current;
          overviewReturnIdxRef.current = null;
          if (returnIdx !== null && appHistory.rewindToIdx(returnIdx)) {
            return;
          }
          appHistory.pushRoute({ scope: 'admin', tab: 'overview', classUid: '' }, '#/admin/overview');
          setSelectedClass(null);
          setWorkspaceInitialTab('positions');
          setWorkspaceInitialSubjectKey('');
        }}
        initialTab={workspaceInitialTab}
        initialSubjectKey={workspaceInitialSubjectKey}
        initialTerm={selectedTerm}
        institution={institution}
        adminUser={adminUser}
        onPackageSaved={onPackageSaved}
        onSmsPackageUpdated={onSmsPackageUpdated}
        setPrintAll={setPrintAll}
        setPrintSingleStudent={setPrintSingleStudent}
        setPrintData={setPrintData}
        onClassDataLocalPatch={handlePatchClassDataLocal}
      />
    );
  }

  const activeSchoolTerm = institution?.activeTerm || 'Term 1';
  const isReadinessTermLocked = isTermLocked(institution, readiness.termKey);
  const readinessTermOptions = getOrderedTermOptions(null, activeSchoolTerm);

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Term Readiness & Lock Control Center */}
      <div className="glass-card p-5 border border-zinc-200 dark:border-zinc-800/80 rounded-xl space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/70 flex items-center justify-center shrink-0">
              <ClipboardCheck className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm sm:text-base font-extrabold text-zinc-900 dark:text-white tracking-tight">
                  Term Readiness &amp; Subject Completion Tracker
                </h2>
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                  readiness.overallSubjectPct === 100 && readiness.totalClasses > 0 && readiness.noRosterClasses === 0
                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                    : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                }`}>
                  {readiness.overallSubjectPct}% Subjects Entered
                </span>
                {isReadinessTermLocked && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300">
                    <Lock className="w-3 h-3" /> {readiness.termKey} Locked
                  </span>
                )}
              </div>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                {readiness.readyClasses}/{readiness.totalClasses} classes fully complete • {readiness.totalSubjectsEntered}/{readiness.totalSubjectsExpected} class-subjects entered for <strong>{readiness.termKey}</strong>. Click any class card for full class access (all tabs).
              </p>
            </div>
          </div>

          <div className="flex items-center flex-wrap gap-2">
            <select
              value={readinessTerm}
              onChange={(e) => {
                if (!isTermSelectable(e.target.value, activeSchoolTerm)) return;
                setReadinessTerm(e.target.value);
              }}
              className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 text-xs font-bold rounded-lg px-2.5 py-2 outline-none"
            >
              {readinessTermOptions.map((opt) => (
                <option key={opt.key} value={opt.key} disabled={opt.disabled}>
                  {opt.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setRefreshTick((n) => n + 1)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold bg-zinc-100 dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-800 transition-colors"
              title="Refresh live mark completion counts"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </button>

            {typeof onToggleTermLock === 'function' && (
              <button
                type="button"
                onClick={() => onToggleTermLock(readiness.termKey)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold text-white shadow-sm transition-colors ${
                  isReadinessTermLocked
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : 'bg-rose-600 hover:bg-rose-700'
                }`}
              >
                {isReadinessTermLocked ? (
                  <>
                    <Unlock className="w-3.5 h-3.5" />
                    Unlock {readiness.termKey}
                  </>
                ) : (
                  <>
                    <Lock className="w-3.5 h-3.5" />
                    Lock {readiness.termKey} Marks
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        {/* School-wide Progress Bar */}
        <div className="space-y-1.5">
          <div className="w-full h-2.5 bg-zinc-100 dark:bg-zinc-900 rounded-full overflow-hidden border border-zinc-200/70 dark:border-zinc-800">
            <div
              className={`h-full transition-all duration-500 rounded-full ${
                readiness.overallSubjectPct === 100
                  ? 'bg-emerald-500'
                  : readiness.overallSubjectPct >= 60
                    ? 'bg-sky-500'
                    : 'bg-amber-500'
              }`}
              style={{ width: `${Math.min(100, Math.max(0, readiness.overallSubjectPct))}%` }}
            />
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[11px] font-semibold text-zinc-500 dark:text-zinc-400">
            <span className="text-emerald-700 dark:text-emerald-400">● {readiness.readyClasses} Ready</span>
            <span className="text-amber-700 dark:text-amber-400">● {readiness.inProgressClasses} In Progress</span>
            {readiness.notStartedClasses > 0 && (
              <span className="text-rose-700 dark:text-rose-400">● {readiness.notStartedClasses} Not Started</span>
            )}
            {readiness.noRosterClasses > 0 && (
              <span className="text-zinc-500">● {readiness.noRosterClasses} No Roster Yet</span>
            )}
          </div>
        </div>
      </div>

      {/* Per-Class Readiness & Overview Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
        {readiness.classes.map((rc) => {
          const c = rc.rawClass;
          const badgeStyles =
            rc.status === 'ready'
              ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
              : rc.status === 'no_roster'
                ? 'bg-zinc-100 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400 border-zinc-200 dark:border-zinc-800'
                : rc.status === 'not_started'
                  ? 'bg-rose-100 dark:bg-rose-950/50 text-rose-800 dark:text-rose-300 border-rose-200 dark:border-rose-800'
                  : 'bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800';
          const badgeLabel =
            rc.status === 'ready'
              ? `${rc.enteredSubjectsCount}/${rc.totalSubjectsCount} Ready`
              : rc.status === 'no_roster'
                ? 'No Roster'
                : `${rc.enteredSubjectsCount}/${rc.totalSubjectsCount} Entered`;

          return (
            <div
              key={rc.uid}
              onClick={() => {
                overviewReturnIdxRef.current = appHistory.getCurrentIdx();
                appHistory.pushRoute(
                  { scope: 'admin', tab: 'overview', classUid: c.uid, wsTab: 'positions', subjectKey: '' },
                  `#/admin/overview/class/${c.uid}/positions`
                );
                setSelectedTerm(readiness.termKey);
                setWorkspaceInitialTab('positions');
                setWorkspaceInitialSubjectKey('');
                setSelectedClass(c);
              }}
              className="glass-card p-5 border border-zinc-200 dark:border-zinc-800/80 rounded-xl hover:border-emerald-ink/40 cursor-pointer transition-all hover:shadow-lg dark:hover:shadow-emerald-ink/5 group flex flex-col justify-between gap-3"
            >
              <div className="space-y-3">
                <div className="flex justify-between items-start gap-2">
                  <div className="min-w-0">
                    <h3 className="text-sm font-extrabold text-zinc-900 dark:text-white group-hover:text-emerald-ink dark:group-hover:text-emerald-400 transition-colors truncate">
                      {rc.assignedClass}
                    </h3>
                    <p className="text-[11px] text-zinc-500 font-medium truncate">
                      {rc.teacherName} • {rc.level}
                    </p>
                  </div>
                  <span className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-bold border ${badgeStyles}`}>
                    {badgeLabel}
                  </span>
                </div>

                {/* Progress bar */}
                {rc.status !== 'no_roster' && (
                  <div className="w-full h-1.5 bg-zinc-100 dark:bg-zinc-900 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        rc.status === 'ready'
                          ? 'bg-emerald-500'
                          : rc.status === 'not_started'
                            ? 'bg-rose-400'
                            : 'bg-amber-500'
                      }`}
                      style={{ width: `${rc.completionPct}%` }}
                    />
                  </div>
                )}

                {/* Missing or Partial subjects breakdown */}
                {rc.status === 'no_roster' ? (
                  <p className="text-[11px] text-zinc-400 italic">
                    No learners added for {readiness.termKey} yet.
                  </p>
                ) : rc.missingSubjects.length === 0 && rc.partialSubjects.length === 0 ? (
                  <p className="text-[11px] text-emerald-700 dark:text-emerald-400 font-semibold flex items-center gap-1 flex-wrap">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      All {rc.totalSubjectsCount} subjects entered for all {rc.studentCount} learners
                      {rc.absentLearnersCount > 0 ? ` (${rc.absentLearnersCount} exam absent)` : ''}.
                    </span>
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {rc.missingSubjects.length > 0 && (
                      <div className="text-[11px] text-rose-700 dark:text-rose-300 leading-snug flex flex-wrap items-center gap-1">
                        <span className="font-bold">Missing ({rc.missingSubjects.length}):</span>
                        {rc.missingSubjects.slice(0, 4).map((s) => (
                          <button
                            key={s.key}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              overviewReturnIdxRef.current = appHistory.getCurrentIdx();
                              appHistory.pushRoute(
                                { scope: 'admin', tab: 'overview', classUid: c.uid, wsTab: 'gradebook', subjectKey: s.key },
                                `#/admin/overview/class/${c.uid}/gradebook`
                              );
                              setSelectedTerm(readiness.termKey);
                              setWorkspaceInitialTab('gradebook');
                              setWorkspaceInitialSubjectKey(s.key);
                              setSelectedClass(c);
                            }}
                            className="px-1.5 py-0.5 rounded bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900/70 hover:bg-rose-100 dark:hover:bg-rose-900/60 font-semibold transition-colors"
                            title={`Jump straight to ${rc.assignedClass} Gradebook (${s.name})`}
                          >
                            {s.subjectTeacherName ? `${s.name} (${s.subjectTeacherName})` : s.name}
                          </button>
                        ))}
                        {rc.missingSubjects.length > 4 && (
                          <span className="font-semibold">+{rc.missingSubjects.length - 4} more</span>
                        )}
                      </div>
                    )}
                    {rc.partialSubjects.length > 0 && (
                      <div className="text-[11px] text-amber-700 dark:text-amber-300 leading-snug">
                        <span className="font-bold">Partial ({rc.partialSubjects.length}): </span>
                        {rc.partialSubjects
                          .slice(0, 3)
                          .map((s) => `${s.name} (${s.learnersEntered}/${s.studentCount})`)
                          .join(', ')}
                        {rc.partialSubjects.length > 3 ? ` +${rc.partialSubjects.length - 3} more` : ''}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="pt-2 border-t border-zinc-100 dark:border-zinc-800/80 flex items-center justify-between text-[11px] text-zinc-500">
                <span className="font-semibold">{rc.studentCount} Learner{rc.studentCount === 1 ? '' : 's'}</span>
                <span className="font-bold text-emerald-700 dark:text-emerald-400 group-hover:translate-x-0.5 transition-transform">
                  Open Class Workspace →
                </span>
              </div>
            </div>
          );
        })}
        {readiness.classes.length === 0 && !loading && (
          <div className="col-span-full text-center p-8 text-zinc-500">No classes available.</div>
        )}
      </div>
    </div>
  );
}

function useAdminClassRecords(institution = null, adminUid = '', storageKey = '') {
  const initialSaved = adminUid && storageKey ? readNavState(adminUid)?.[storageKey] || {} : {};
  const [selectedTeacherId, setSelectedTeacherId] = useState(() => initialSaved.classUid || '');
  const [classData, setClassData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [selectedTerm, setSelectedTerm] = useState(() => {
    const active = institution?.activeTerm || 'Term 1';
    return initialSaved.term && isTermSelectable(initialSaved.term, active) ? initialSaved.term : active;
  });
  const classDataRef = useRef(null);
  const savedTermRef = useRef(initialSaved.term || '');

  useEffect(() => {
    if (!adminUid || !storageKey) return;
    patchNavState(adminUid, {
      [storageKey]: {
        classUid: selectedTeacherId || '',
        term: selectedTerm || '',
      },
    });
  }, [adminUid, storageKey, selectedTeacherId, selectedTerm]);

  const updateClassData = (updater) => {
    setClassData((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater;
      classDataRef.current = next;
      return next;
    });
  };

  useEffect(() => {
    if (!selectedTeacherId) {
      classDataRef.current = null;
      setClassData(null);
      return;
    }
    let active = true;
    async function loadData() {
      setLoading(true);
      try {
        const docRef = doc(db, "schools", selectedTeacherId);
        const docSnap = await getDoc(docRef);
        if (!active) return;
        if (docSnap.exists()) {
          const sData = docSnap.data();
          const activeTermVal = institution?.activeTerm || sData.activeTerm || 'Term 1';
          const preservedTerm =
            savedTermRef.current && isTermSelectable(savedTermRef.current, activeTermVal)
              ? savedTermRef.current
              : activeTermVal;
          savedTermRef.current = '';
          setSelectedTerm(preservedTerm);
          classDataRef.current = sData;
          setClassData(sData);
        } else {
          classDataRef.current = null;
          setClassData(null);
        }
      } catch (e) {
        console.error(e);
        if (active) {
          toast.error('Failed to load class records.');
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    loadData();
    return () => {
      active = false;
    };
  }, [selectedTeacherId, institution?.activeTerm]);

  return {
    selectedTeacherId,
    setSelectedTeacherId,
    classData,
    setClassData: updateClassData,
    classDataRef,
    loading,
    selectedTerm,
    setSelectedTerm,
  };
}

function AdminClassTermSelector({
  label,
  teachers,
  selectedTeacherId,
  onSelectTeacher,
  classData,
  selectedTerm,
  onSelectTerm,
  activeTerm = 'Term 1',
}) {
  const effectiveActiveTerm = activeTerm || classData?.activeTerm || 'Term 1';
  const termOptions = getOrderedTermOptions(classData?.terms, effectiveActiveTerm);

  return (
    <div className="glass-card p-6 border border-zinc-200 dark:border-zinc-800/80 rounded-xl flex flex-col sm:flex-row sm:items-end gap-4 max-w-xl">
      <div className="flex-1">
        <label className="block text-[10px] text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-2 font-semibold">
          {label}
        </label>
        <select
          value={selectedTeacherId}
          onChange={(e) => onSelectTeacher(e.target.value)}
          className="w-full bg-white dark:bg-[#121214] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-sm text-zinc-900 dark:text-white focus:outline-none focus:border-emerald-ink"
        >
          <option value="">-- Choose a Class --</option>
          {teachers.map(t => (
            <option key={t.uid} value={t.uid}>{t.assignedClass} ({t.name})</option>
          ))}
        </select>
      </div>

      {classData && termOptions.length > 0 && (
        <div className="flex-1">
          <label className="block text-[10px] text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-2 font-semibold">
            Select Term
          </label>
          <select
            value={selectedTerm}
            onChange={(e) => {
              if (!isTermSelectable(e.target.value, effectiveActiveTerm)) return;
              onSelectTerm(e.target.value);
            }}
            className="w-full bg-white dark:bg-[#121214] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-sm text-zinc-900 dark:text-white focus:outline-none focus:border-emerald-ink"
          >
            {termOptions.map((opt) => (
              <option key={opt.key} value={opt.key} disabled={opt.disabled}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
}

function AdminReportsTab({ teachers, setPrintAll, setPrintSingleStudent, setPrintData, institution, adminUser }) {
  const {
    selectedTeacherId,
    setSelectedTeacherId,
    classData,
    setClassData,
    loading,
    selectedTerm,
    setSelectedTerm,
  } = useAdminClassRecords(institution, adminUser?.uid, 'adminReportsSelection');

  const selectedTeacher = teachers.find(t => t.uid === selectedTeacherId);
  const { level: reportLevel, subjectMap, subjectsList, teacherSubjects: tSubjects } = buildTeacherSubjectInfo(selectedTeacher, classData?.metadata, institution);

  const currentTermData = classData?.terms?.[selectedTerm] || { students: [], grades: {} };
  const currentStudents = currentTermData.students || [];
  const currentGrades = currentTermData.grades || {};
  const mergedMetadata = buildClassTermMetadata({
    classData,
    selectedTeacher,
    institution,
    selectedTerm,
  });

  const computedResults = currentStudents.length > 0 && classData
    ? computeClassResults(currentStudents, currentGrades, subjectsList, subjectMap, {
        level: reportLevel,
        classLevel: mergedMetadata.classLevel,
      })
    : [];

  const handleSaveStudentReport = async (updatedStudent) => {
    if (!selectedTeacherId || !updatedStudent) return;
    try {
      const nextStudents = await saveStudentReportTransaction({
        db,
        targetDocId: selectedTeacherId,
        termKey: selectedTerm,
        updatedStudent,
        fallbackStudents: currentStudents,
      });
      if (nextStudents) {
        setClassData((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            terms: {
              ...(prev.terms || {}),
              [selectedTerm]: {
                ...(prev.terms?.[selectedTerm] || {}),
                students: nextStudents,
              },
            },
          };
        });
      }
    } catch (e) {
      console.error("Admin report edit sync error:", e);
      toast.error("Failed to save report card changes. Please check your connection.");
    }
  };

  const handleBatchSavePromotions = async (promotedToBySn) => {
    if (!selectedTeacherId || !promotedToBySn) return false;
    try {
      const nextStudents = await saveBatchStudentPromotionsTransaction({
        db,
        targetDocId: selectedTeacherId,
        termKey: selectedTerm,
        promotedToBySn,
        fallbackStudents: currentStudents,
      });
      if (nextStudents) {
        setClassData((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            terms: {
              ...(prev.terms || {}),
              [selectedTerm]: {
                ...(prev.terms?.[selectedTerm] || {}),
                students: nextStudents,
              },
            },
          };
        });
      }
      toast.success('Promotion decisions saved for all learners');
      return true;
    } catch (e) {
      console.error('Admin batch promotion save error:', e);
      toast.error('Failed to save promotion decisions.');
      return false;
    }
  };

  const adminEmail = adminUser?.email || 'admin@school.com';

  return (
    <div className="space-y-6 animate-fade-in">
      <AdminClassTermSelector
        label="Select Class for Report Cards"
        teachers={teachers}
        selectedTeacherId={selectedTeacherId}
        onSelectTeacher={setSelectedTeacherId}
        classData={classData}
        selectedTerm={selectedTerm}
        onSelectTerm={setSelectedTerm}
        activeTerm={institution?.activeTerm || classData?.activeTerm || 'Term 1'}
      />

      {loading && <div className="p-8 text-center text-zinc-500">Loading records...</div>}

      {classData && !loading && (
        <div className="mt-6">
           <ReportEditor
              key={selectedTeacherId}
              students={currentStudents}
              metadata={mergedMetadata}
              computedResults={computedResults}
              dropLists={classData.dropLists}
              institution={institution}
              onSave={handleSaveStudentReport}
              onBatchSavePromotions={handleBatchSavePromotions}
              onPrintAll={(mode = REPORT_PRINT_MODES.BOTH, promoMap = {}) => {
                setPrintData({ 
                  students: currentStudents, 
                  metadata: mergedMetadata, 
                  computedResults, 
                  teacherSubjects: tSubjects, 
                  currentUser: { email: adminEmail, uid: selectedTeacherId },
                  printMode: normalizeReportPrintMode(mode),
                  promotionMap: promoMap && typeof promoMap === 'object' ? promoMap : {},
                });
                setPrintAll(true);
                setTimeout(() => window.print(), 300);
              }}
              onPrintSingle={(s, mode = REPORT_PRINT_MODES.BOTH, promoMap = {}) => {
                setPrintData({ 
                  students: [s], 
                  metadata: mergedMetadata, 
                  computedResults, 
                  teacherSubjects: tSubjects, 
                  currentUser: { email: adminEmail, uid: selectedTeacherId },
                  printMode: normalizeReportPrintMode(mode),
                  promotionMap: promoMap && typeof promoMap === 'object' ? promoMap : {},
                });
                setPrintSingleStudent(s);
                setTimeout(() => window.print(), 300);
              }}
              teacherSubjects={tSubjects}
              viewingTerm={selectedTerm}
              isReadOnly={false}
              termData={classData.terms}
           />
        </div>
      )}
    </div>
  );
}

function AdminParentsSmsTab({ teachers, institution, adminUser, onSmsPackageUpdated, onPackageSaved }) {
  const {
    selectedTeacherId,
    setSelectedTeacherId,
    classData,
    setClassData,
    classDataRef,
    loading,
    selectedTerm,
    setSelectedTerm,
  } = useAdminClassRecords(institution, adminUser?.uid, 'adminParentsSelection');

  const selectedTeacher = teachers.find(t => t.uid === selectedTeacherId);
  const { level: reportLevel, subjectMap, subjectsList, teacherSubjects: tSubjects } = buildTeacherSubjectInfo(selectedTeacher, classData?.metadata, institution);

  const currentTermData = classData?.terms?.[selectedTerm] || { students: [], grades: {} };
  const currentStudents = currentTermData.students || [];
  const currentGrades = currentTermData.grades || {};
  const mergedMetadata = buildClassTermMetadata({
    classData,
    selectedTeacher,
    institution,
    selectedTerm,
  });

  const computedResults = currentStudents.length > 0 && classData
    ? computeClassResults(currentStudents, currentGrades, subjectsList, subjectMap, {
        level: reportLevel,
        classLevel: mergedMetadata.classLevel,
      })
    : [];

  const handleSaveParentContacts = async (contactUpdatesBySn) => {
    if (!selectedTeacherId || !contactUpdatesBySn || Object.keys(contactUpdatesBySn).length === 0) {
      return;
    }
    const updatedTermStudentsMap = await saveParentContactsTransaction({
      db,
      targetDocId: selectedTeacherId,
      activeTerm: selectedTerm,
      contactUpdatesBySn,
      fallbackStudents: currentStudents,
    });
    if (!updatedTermStudentsMap) return;

    setClassData((prev) => {
      if (!prev) return prev;
      const nextTerms = { ...(prev.terms || {}) };
      Object.entries(updatedTermStudentsMap).forEach(([tKey, tStudents]) => {
        nextTerms[tKey] = {
          ...(nextTerms[tKey] || {}),
          students: tStudents,
        };
      });
      return { ...prev, terms: nextTerms };
    });
  };

  const handleSaveGatewayConfig = async (nextConfig) => {
    if (!selectedTeacherId) return;
    setClassData((prev) => (prev ? { ...prev, smsGatewayConfig: nextConfig } : prev));
    try {
      await setDoc(doc(db, "schools", selectedTeacherId), { smsGatewayConfig: nextConfig }, { merge: true });
    } catch (e) {
      console.error("Admin SMS gateway sync error:", e);
    }
  };

  const handleAddSmsLog = async (newLog) => {
    if (!selectedTeacherId) return;
    const prevLogs = classDataRef.current?.smsLogs || [];
    const updatedLogs = [newLog, ...prevLogs].slice(0, 50);
    setClassData((prev) => (prev ? { ...prev, smsLogs: updatedLogs } : prev));
    await appendSmsLogInDoc({
      db,
      targetDocId: selectedTeacherId,
      prevLogs,
      newLog,
    });
  };

  const handlePublishParentReports = async (targetLearners = []) => {
    if (!selectedTeacherId || !Array.isArray(targetLearners) || targetLearners.length === 0) {
      return { linksBySn: {}, createdTokens: [] };
    }
    const activeLinks = classDataRef.current?.activeParentReportLinks || [];
    const result = await publishParentReportsInDoc({
      db,
      targetDocId: selectedTeacherId,
      targetLearners,
      activeLinks,
      metadata: mergedMetadata,
      institution,
      viewingTerm: selectedTerm,
      teacherUid: selectedTeacherId || adminUser?.uid || '',
    });
    setClassData((prev) => (prev ? { ...prev, activeParentReportLinks: result.activeLinks } : prev));
    return { linksBySn: result.linksBySn, createdTokens: result.createdTokens };
  };

  const handleDeleteParentReports = async (tokens = []) => {
    if (!selectedTeacherId) return;
    const activeLinks = classDataRef.current?.activeParentReportLinks || [];
    const nextTracking = await deleteParentReportsInDoc({
      db,
      targetDocId: selectedTeacherId,
      tokens,
      activeLinks,
    });
    setClassData((prev) => (prev ? { ...prev, activeParentReportLinks: nextTracking } : prev));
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

  return (
    <div className="space-y-4 animate-fade-in">
      {institution?.id && (
        <SchoolSmsConfigPanel
          institution={institution}
          canManagePackage={false}
          onSaved={onPackageSaved}
        />
      )}

      <AdminClassTermSelector
        label="Select Class for Parents & SMS"
        teachers={teachers}
        selectedTeacherId={selectedTeacherId}
        onSelectTeacher={setSelectedTeacherId}
        classData={classData}
        selectedTerm={selectedTerm}
        onSelectTerm={setSelectedTerm}
        activeTerm={institution?.activeTerm || classData?.activeTerm || 'Term 1'}
      />

      {!selectedTeacherId && (
        <div className="glass-card p-10 text-center text-sm text-zinc-500 dark:text-zinc-400 border border-zinc-200 dark:border-zinc-800/80 rounded-xl">
          Choose a class above to manage parent contacts and dispatch SMS alerts.
        </div>
      )}

      {loading && <div className="p-8 text-center text-zinc-500">Loading class parent & SMS records...</div>}

      {classData && !loading && (
        <ParentsSmsTab
          key={selectedTeacherId}
          students={currentStudents}
          computedResults={computedResults}
          teacherSubjects={tSubjects}
          metadata={mergedMetadata}
          viewingTerm={selectedTerm}
          onSaveParentContacts={handleSaveParentContacts}
          gatewayConfig={normalizeGatewayConfig(classData.smsGatewayConfig)}
          onSaveGatewayConfig={handleSaveGatewayConfig}
          institution={institution}
          onRecordSmsUsage={handleRecordSmsUsage}
          smsLogs={Array.isArray(classData.smsLogs) ? classData.smsLogs : []}
          onAddSmsLog={handleAddSmsLog}
          onPublishParentReports={handlePublishParentReports}
          onDeleteParentReports={handleDeleteParentReports}
          isReadOnly={false}
        />
      )}
    </div>
  );
}

function AdminArchivesTab({ institution }) {
  const [archives, setArchives] = useState([]);
  const [loading, setLoading] = useState(true);
  
  const [selectedYear, setSelectedYear] = useState('');
  const [selectedTerm, setSelectedTerm] = useState('');
  const [selectedTeacherId, setSelectedTeacherId] = useState('');

  useEffect(() => {
    async function loadArchives() {
      if (!institution?.id) return;
      try {
        const qArch = query(collection(db, "archives"), where("institutionId", "==", institution.id));
        const snap = await getDocs(qArch);
        const list = [];
        snap.forEach(docSnap => {
          list.push({ id: docSnap.id, ...docSnap.data() });
        });
        
        list.sort((a,b) => new Date(b.archivedAt) - new Date(a.archivedAt));
        setArchives(list);
        
        if (list.length > 0) {
           setSelectedYear(list[0].academicYear);
           setSelectedTerm(list[0].term);
        }
      } catch (e) {
        console.error(e);
      } finally {
        setLoading(false);
      }
    }
    loadArchives();
  }, [institution]);

  const uniqueYears = [...new Set(archives.map(a => a.academicYear))];
  const availableArchiveTerms = [
    "Term 1",
    "Term 2",
    "Term 3",
    ...(archives.some((a) => a.academicYear === selectedYear && a.term === 'Graduated') ? ['Graduated'] : []),
  ];
  
  const teachersForSelection = archives.filter(a => 
    a.academicYear === selectedYear && a.term === selectedTerm
  );

  const selectedArchive = archives.find(a => 
    a.academicYear === selectedYear && 
    a.term === selectedTerm && 
    a.teacherId === selectedTeacherId
  );
  
  // Auto-select first teacher if available and none selected
  useEffect(() => {
     if (teachersForSelection.length > 0 && (!selectedTeacherId || !teachersForSelection.find(t => t.teacherId === selectedTeacherId))) {
         setSelectedTeacherId(teachersForSelection[0].teacherId);
     }
  }, [teachersForSelection, selectedTeacherId]);

  const handleDownloadExcel = async () => {
    if (!selectedArchive) return;
    const termData = {
      [selectedArchive.term]: {
        grades: selectedArchive.grades || {},
        students: selectedArchive.students || []
      }
    };
    
    const archiveClassName = selectedArchive.assignedClass || '';
    const archiveSubjects = filterActiveSubjectsForLevel(
      selectedArchive.subList || [],
      resolveSchoolLevel(archiveClassName),
      archiveClassName
    );
    const { exportYearlyData } = await import('../utils/excelExport');
    exportYearlyData(
      termData,
      {
         schoolName: institution?.schoolName || 'School',
         academicYear: selectedArchive.academicYear || 'Year',
         classAssigned: selectedArchive.teacherName || 'Class',
         classLevel: archiveClassName
      },
      archiveSubjects
    );
    toast.success("Downloading archived Excel data...");
  };

  if (loading) {
     return <div className="p-8 text-center text-zinc-500 text-sm">Loading archives...</div>;
  }

  if (archives.length === 0) {
     return (
        <div className="glass-card p-12 text-center border border-zinc-200 dark:border-zinc-800/80 rounded-xl">
          <Archive className="w-10 h-10 text-zinc-300 dark:text-zinc-700 mx-auto mb-4" />
          <h3 className="text-zinc-500 font-semibold">No archives found</h3>
          <p className="text-xs text-zinc-400 mt-2 max-w-md mx-auto">
            When the academic year ends and data is wiped to start a new year, the archived records will appear here.
          </p>
        </div>
     );
  }

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex items-center gap-3 mb-6">
        <Archive className="w-6 h-6 text-emerald-ink dark:text-emerald-400" />
        <h2 className="text-xl font-bold text-zinc-900 dark:text-white tracking-tight">Yearly Data Archives</h2>
      </div>

      <div className="glass-card p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 flex flex-wrap gap-4 items-end">
         <div className="flex-1 min-w-[150px]">
           <label className="block text-xs font-semibold text-zinc-500 uppercase tracking-wider mb-2">Academic Year</label>
           <select 
             value={selectedYear}
             onChange={(e) => setSelectedYear(e.target.value)}
             className="w-full bg-white dark:bg-[#121214] border border-zinc-300 dark:border-zinc-700 rounded-lg px-3 py-2 text-sm font-medium"
           >
             {uniqueYears.map(y => (
               <option key={y} value={y}>{y}</option>
             ))}
           </select>
         </div>
         <div className="flex-1 min-w-[150px]">
           <label className="block text-xs font-semibold text-zinc-500 uppercase tracking-wider mb-2">Term</label>
           <select 
             value={selectedTerm}
             onChange={(e) => setSelectedTerm(e.target.value)}
             className="w-full bg-white dark:bg-[#121214] border border-zinc-300 dark:border-zinc-700 rounded-lg px-3 py-2 text-sm font-medium"
           >
             {availableArchiveTerms.map(t => (
               <option key={t} value={t}>{t}</option>
             ))}
           </select>
         </div>
         <div className="flex-1 min-w-[200px]">
           <label className="block text-xs font-semibold text-zinc-500 uppercase tracking-wider mb-2">Class / Teacher</label>
           <select 
             value={selectedTeacherId}
             onChange={(e) => setSelectedTeacherId(e.target.value)}
             className="w-full bg-white dark:bg-[#121214] border border-zinc-300 dark:border-zinc-700 rounded-lg px-3 py-2 text-sm font-medium text-emerald-ink dark:text-emerald-400"
           >
             {teachersForSelection.length === 0 && <option value="">No classes found</option>}
             {teachersForSelection.map(t => (
               <option key={t.teacherId} value={t.teacherId}>
                 {t.assignedClass ? `${t.assignedClass} — ${t.teacherName || 'Teacher'}` : (t.teacherName || t.teacherId)}
               </option>
             ))}
           </select>
         </div>
         <div>
           <button
             onClick={handleDownloadExcel}
             disabled={!selectedArchive || selectedArchive.term === 'Graduated'}
             className="px-4 py-2 bg-emerald-ink hover:bg-emerald-ink/90 text-white rounded-lg text-sm font-bold disabled:opacity-50 transition-colors flex items-center gap-2"
           >
             <FileSpreadsheet className="w-4 h-4" />
             Export Excel
           </button>
         </div>
      </div>
      
      {selectedArchive ? (
         selectedArchive.term === 'Graduated' ? (
           <div className="glass-card border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-x-auto">
             <table className="w-full text-left text-xs border-collapse">
               <thead>
                 <tr className="bg-zinc-100 dark:bg-zinc-900 border-b border-zinc-200 dark:border-zinc-800 text-zinc-500 uppercase text-[10px]">
                   <th className="p-3">S/N</th>
                   <th className="p-3">Learner Name</th>
                   <th className="p-3">Previous Class</th>
                   <th className="p-3">Outcome</th>
                   <th className="p-3">Annual Avg</th>
                   <th className="p-3">Parent Contact</th>
                 </tr>
               </thead>
               <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800/60">
                 {(selectedArchive.students || []).map((st, i) => (
                   <tr key={st.studentId || i} className="hover:bg-zinc-50 dark:hover:bg-zinc-900/30">
                     <td className="p-3 font-mono text-zinc-500">{st.sn || i + 1}</td>
                     <td className="p-3 font-semibold text-zinc-900 dark:text-zinc-100">{st.name}</td>
                     <td className="p-3 text-zinc-600 dark:text-zinc-400">{st.fromClass || '—'}</td>
                     <td className="p-3 font-medium text-emerald-700 dark:text-emerald-400">{st.outcome || 'Completed / BECE'}</td>
                     <td className="p-3 font-mono">{st.annualScore != null ? `${st.annualScore}%` : '—'}</td>
                     <td className="p-3 text-zinc-500">{[st.parentName, st.parentPhone].filter(Boolean).join(' • ') || '—'}</td>
                   </tr>
                 ))}
               </tbody>
             </table>
           </div>
         ) : resolveSchoolLevel(selectedArchive.assignedClass || '', selectedArchive.level) === SCHOOL_LEVELS.KG ? (
           <div className="mt-8">
             <KgAssessmentBook
               key={selectedArchive.id}
               students={selectedArchive.students || []}
               gradesStore={selectedArchive.grades || {}}
               metadata={{
                 ...(selectedArchive.metadata || {}),
                 classLevel: selectedArchive.assignedClass || 'KG 1',
                 level: SCHOOL_LEVELS.KG,
                 schoolName: institution?.schoolName || '',
                 academicYear: selectedArchive.academicYear || '',
               }}
               teacherSubjects={
                 Array.isArray(selectedArchive.subList) && selectedArchive.subList.length > 0
                   ? selectedArchive.subList
                   : KG_LEARNING_AREAS
               }
               isReadOnly={true}
             />
           </div>
         ) : (
           <div className="mt-8">
             <Gradebook 
               key={selectedArchive.id}
               students={selectedArchive.students || []}
               initialGrades={selectedArchive.grades || {}}
               viewingTerm={selectedArchive.term}
               isReadOnly={true}
               teacherSubjects={filterActiveSubjectsForLevel(
                 selectedArchive.subList || [],
                 resolveSchoolLevel(selectedArchive.assignedClass || '', selectedArchive.level),
                 selectedArchive.assignedClass || ''
               )}
             />
           </div>
         )
      ) : (
         <div className="py-12 text-center text-zinc-500 text-sm">
            No archive data available for this selection.
         </div>
      )}
    </div>
  );
}
