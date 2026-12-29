import React, { useState, useEffect, useMemo, useRef } from 'react';
import { collection, getDocs, getDoc, doc, setDoc, updateDoc, deleteDoc, addDoc, writeBatch, query, where } from 'firebase/firestore';
import { db, createTeacherUser, deleteTeacherAccount } from '../utils/firebase';
import { Building2, Plus, LogOut, CheckCircle, AlertCircle, Edit, Trash2, Database, ChevronDown, ChevronUp, Key, X, Save, Archive, MessageSquare, Upload, GraduationCap, Lock, Loader2, Download } from 'lucide-react';
import { saveAs } from 'file-saver';
import toast from 'react-hot-toast';
import SchoolSmsConfigPanel from './SchoolSmsConfigPanel';
import SchoolCrestImage from './SchoolCrestImage';
import { MADIFOR_LOGO_DATA_URI } from '../utils/madiforLogoAsset';
import { compressCrestImageFile, isEmbeddedCrestDataUrl } from '../utils/crestHelpers';
import { SMS_PACKAGE_PRESETS, getSchoolSmsPackageSummary, normalizeSmsSenderId } from '../utils/mnotifyHelpers';
import {
  SCHOOL_LEVELS,
  KG_LEARNING_AREAS,
  PRIMARY_SUBJECTS_LIST,
  JHS_SUBJECTS_LIST,
  resolveSchoolLevel,
  filterActiveSubjectsForLevel,
  getInstitutionDisabledSubjectKeys,
  getKgIndicatorsForArea,
  deriveKgAreaRatingFromIndicators,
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
  buildTeacherSubjectInfo,
  applyDefaultTermSettings,
  compareClassNames,
  isPlaceholderTeacherName,
  resolveSyncedTeacherName,
  DEFAULT_TERM_DATE,
  DEFAULT_NEXT_TERM_BEGINS,
  DEFAULT_TIMES_OPEN,
} from '../utils/schoolDataHandlers';
import { computeCumulativePromotion } from '../utils/calculations';
import { DEFAULT_PROMOTION_POLICY, PROMOTION_POLICIES } from '../constants/promotionMap';
import { useAndroidBackButton } from '../utils/mobileUxHelpers';
import { isBeceMockEnabledForInstitution } from '../utils/beceMockEngine';
import { isParentReportExpired, PARENT_REPORTS_COLLECTION } from '../utils/parentReportHelpers';
import {
  TERM_KEYS,
  computeNextAcademicYear,
  buildClassTermTransitionPlan,
  buildTermMetaSnapshot,
  archiveHasData,
  buildEndOfYearPromotionPlan,
} from '../utils/rolloverHelpers';
import { patchNavState, readNavState } from '../utils/sessionPersistence';

function CrestUploadInput({ value, onChange, compact = false }) {
  const [processing, setProcessing] = useState(false);
  const isEmbedded = isEmbeddedCrestDataUrl(value);

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setProcessing(true);
    try {
      const dataUrl = await compressCrestImageFile(file);
      onChange(dataUrl);
      toast.success('Crest processed and ready to save permanently.');
    } catch (err) {
      toast.error(err?.message || 'Could not process crest image.');
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2 flex-wrap">
        {value ? (
          <SchoolCrestImage
            src={value}
            alt="Crest preview"
            className={`${compact ? 'w-7 h-7' : 'w-8 h-8'} object-contain rounded bg-white p-0.5 border border-zinc-200 dark:border-zinc-700 shrink-0`}
            fallback={
              <span className="text-[10px] text-amber-600 dark:text-amber-400 font-semibold px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800">
                Link Error
              </span>
            }
          />
        ) : null}
        <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-violet-600/10 hover:bg-violet-600/20 text-violet-700 dark:text-violet-300 border border-violet-500/25 text-[11px] font-bold cursor-pointer transition-colors shrink-0">
          <Upload className="w-3 h-3" />
          <span>{processing ? 'Processing...' : value ? 'Replace File' : 'Upload Crest'}</span>
          <input
            type="file"
            accept="image/*"
            disabled={processing}
            onChange={handleFileChange}
            className="hidden"
          />
        </label>
        {isEmbedded && (
          <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 px-1.5 py-0.5 rounded">
            Stored in DB
          </span>
        )}
        {value && (
          <button
            type="button"
            onClick={() => onChange('')}
            className="text-[10px] font-semibold text-rose-600 dark:text-rose-400 hover:underline"
          >
            Clear
          </button>
        )}
      </div>
      {!isEmbedded && (
        <input
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="Or paste https://... image URL"
          className={`w-full bg-white dark:bg-[#121214] border border-zinc-200 dark:border-zinc-800 rounded-lg text-xs ${
            compact ? 'px-2 py-1' : 'px-3 py-1.5'
          }`}
        />
      )}
    </div>
  );
}

export default function SeniorSuperUserPanel({ currentUser, onLogout, theme, toggleTheme }) {
  const [institutions, setInstitutions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showAddForm, setShowAddForm] = useState(false);
  const [expandedInstId, setExpandedInstId] = useState(() => readNavState(currentUser?.uid).seniorExpandedInstId || null);

  useEffect(() => {
    if (!currentUser?.uid) return;
    patchNavState(currentUser.uid, { seniorExpandedInstId: expandedInstId || '' });
  }, [currentUser?.uid, expandedInstId]);
  const [editingInstId, setEditingInstId] = useState(null);
  const [editSchoolName, setEditSchoolName] = useState('');
  const [editCrestUrl, setEditCrestUrl] = useState('');
  const [editAcademicYear, setEditAcademicYear] = useState('');
  const [smsModalInst, setSmsModalInst] = useState(null);
  const [pendingTermSwitch, setPendingTermSwitch] = useState(null); // { inst, oldTerm, newTerm }
  const [switchingTerm, setSwitchingTerm] = useState(false);
  const [pendingYearRollover, setPendingYearRollover] = useState(null); // { inst, nextAcademicYear, promoteLearners, confirmText, acknowledgeNonTerm3 }
  const [rollingOverYear, setRollingOverYear] = useState(false);
  const [togglingMockInstId, setTogglingMockInstId] = useState(null);
  const [backingUpInstId, setBackingUpInstId] = useState(null);
  const [backingUpAll, setBackingUpAll] = useState(false);
  const [purgingExpiredLinks, setPurgingExpiredLinks] = useState(false);

  const handlePurgeExpiredParentLinks = async () => {
    if (purgingExpiredLinks) return;
    setPurgingExpiredLinks(true);
    const toastId = toast.loading('Scanning for expired 30-day parent report links...');
    try {
      const nowMs = Date.now();
      const [newSnap, legacySnap] = await Promise.all([
        getDocs(collection(db, PARENT_REPORTS_COLLECTION)).catch(() => ({ docs: [] })),
        getDocs(collection(db, 'schools')),
      ]);

      const toDelete = [];
      newSnap.docs.forEach((d) => {
        if (isParentReportExpired(d.data(), nowMs)) {
          toDelete.push(doc(db, PARENT_REPORTS_COLLECTION, d.id));
        }
      });
      legacySnap.docs.forEach((d) => {
        const data = d.data();
        if ((d.id.startsWith('pr_') || data?.isParentReportSnapshot) && isParentReportExpired(data, nowMs)) {
          toDelete.push(doc(db, 'schools', d.id));
        }
      });

      if (toDelete.length === 0) {
        toast.success('All stored parent report links are still within their 30-day window (0 expired).', { id: toastId });
        return;
      }

      for (let i = 0; i < toDelete.length; i += 200) {
        const batch = writeBatch(db);
        toDelete.slice(i, i + 200).forEach((ref) => batch.delete(ref));
        await batch.commit();
      }

      toast.success(`Purged ${toDelete.length} expired parent report snapshot${toDelete.length === 1 ? '' : 's'}!`, {
        id: toastId,
        duration: 5000,
      });
    } catch (err) {
      console.error('Purge expired parent links failed:', err);
      toast.error(err?.message || 'Failed to purge expired parent links.', { id: toastId });
    } finally {
      setPurgingExpiredLinks(false);
    }
  };

  const normalizeFirestoreForJson = (value) => {
    if (value === null || value === undefined) return value;
    if (typeof value?.toDate === 'function') {
      try {
        return value.toDate().toISOString();
      } catch {
        return null;
      }
    }
    if (Array.isArray(value)) {
      return value.map(normalizeFirestoreForJson);
    }
    if (typeof value === 'object') {
      const out = {};
      Object.entries(value).forEach(([k, v]) => {
        out[k] = normalizeFirestoreForJson(v);
      });
      return out;
    }
    return value;
  };

  const handleDownloadSchoolBackup = async (inst) => {
    if (!inst?.id || backingUpInstId) return;
    setBackingUpInstId(inst.id);
    const toastId = toast.loading(`Preparing full JSON backup for ${inst.schoolName || inst.id}...`);
    try {
      const [instSnap, teachersSnap, archivesSnap] = await Promise.all([
        getDoc(doc(db, 'institutions', inst.id)),
        getDocs(query(collection(db, 'teachers'), where('institutionId', '==', inst.id))),
        getDocs(query(collection(db, 'archives'), where('institutionId', '==', inst.id))),
      ]);

      const freshInst = instSnap.exists()
        ? { id: instSnap.id, ...normalizeFirestoreForJson(instSnap.data()) }
        : { id: inst.id, schoolName: inst.schoolName };

      const teachersList = teachersSnap.docs.map((d) => ({
        uid: d.id,
        ...normalizeFirestoreForJson(d.data()),
      }));

      // Include all Form Master class docs AND Basic 9 BECE Mock Coordinator docs
      const schoolDocCandidates = teachersList.filter(
        (t) =>
          t.uid &&
          !t.isAdmin &&
          !t.isSeniorSuperUser &&
          t.role !== 'subject_teacher' &&
          t.assignedClass !== 'Subject Teacher'
      );

      const schoolResults = await Promise.allSettled(
        schoolDocCandidates.map(async (t) => {
          const sSnap = await getDoc(doc(db, 'schools', t.uid));
          return sSnap.exists()
            ? { id: sSnap.id, ...normalizeFirestoreForJson(sSnap.data()) }
            : null;
        })
      );

      const schoolsList = [];
      const failedSchoolIds = [];
      schoolResults.forEach((res, idx) => {
        if (res.status === 'fulfilled' && res.value) {
          schoolsList.push(res.value);
        } else if (res.status === 'rejected') {
          failedSchoolIds.push(schoolDocCandidates[idx]?.uid);
        }
      });

      const archivesList = archivesSnap.docs.map((d) => ({
        id: d.id,
        ...normalizeFirestoreForJson(d.data()),
      }));

      const exportedAt = new Date().toISOString();
      const payload = {
        schemaVersion: 2,
        backupScope: 'single_institution',
        exportedAt,
        institutionId: inst.id,
        schoolName: freshInst.schoolName || inst.schoolName || inst.id,
        counts: {
          institutions: 1,
          teachers: teachersList.length,
          schools: schoolsList.length,
          archives: archivesList.length,
        },
        ...(failedSchoolIds.length > 0 ? { failedSchoolIds } : {}),
        institutions: [freshInst],
        teachers: teachersList,
        schools: schoolsList,
        archives: archivesList,
      };

      const safeSlug = String(freshInst.schoolName || inst.id)
        .replace(/[^a-z0-9]+/gi, '_')
        .replace(/^_|_$/g, '')
        .slice(0, 48);
      const stamp = exportedAt.slice(0, 10);
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json;charset=utf-8',
      });
      saveAs(blob, `WebSBA_Backup_${safeSlug}_${stamp}.json`);

      toast.success(
        `Backup downloaded (${teachersList.length} staff, ${schoolsList.length} class/mock records, ${archivesList.length} archives). Store securely!`,
        { id: toastId, duration: 6000 }
      );
    } catch (err) {
      console.error('Full school JSON backup failed:', err);
      toast.error(err?.message || 'Failed to export school JSON backup.', { id: toastId });
    } finally {
      setBackingUpInstId(null);
    }
  };

  const handleDownloadAllSchoolsBackup = async () => {
    if (backingUpAll) return;
    setBackingUpAll(true);
    const toastId = toast.loading('Exporting complete multi-school database JSON backup...');
    try {
      const [instSnap, teachSnap, schoolSnap, archSnap] = await Promise.all([
        getDocs(collection(db, 'institutions')),
        getDocs(collection(db, 'teachers')),
        getDocs(collection(db, 'schools')),
        getDocs(collection(db, 'archives')),
      ]);

      const institutionsList = instSnap.docs.map((d) => ({ id: d.id, ...normalizeFirestoreForJson(d.data()) }));
      const teachersList = teachSnap.docs.map((d) => ({ uid: d.id, ...normalizeFirestoreForJson(d.data()) }));
      // Exclude ephemeral 30-day pr_* snapshots so the disaster-recovery backup stays clean
      const schoolsList = schoolSnap.docs
        .filter((d) => !d.id.startsWith('pr_') && !d.data()?.isParentReportSnapshot)
        .map((d) => ({ id: d.id, ...normalizeFirestoreForJson(d.data()) }));
      const archivesList = archSnap.docs.map((d) => ({ id: d.id, ...normalizeFirestoreForJson(d.data()) }));

      const exportedAt = new Date().toISOString();
      const payload = {
        schemaVersion: 2,
        backupScope: 'all_institutions',
        exportedAt,
        counts: {
          institutions: institutionsList.length,
          teachers: teachersList.length,
          schools: schoolsList.length,
          archives: archivesList.length,
        },
        institutions: institutionsList,
        teachers: teachersList,
        schools: schoolsList,
        archives: archivesList,
      };

      const stamp = exportedAt.slice(0, 10);
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json;charset=utf-8',
      });
      saveAs(blob, `WebSBA_ALL_SCHOOLS_Backup_${stamp}.json`);
      toast.success(
        `Full backup downloaded (${institutionsList.length} schools, ${teachersList.length} staff, ${schoolsList.length} class/mock docs, ${archivesList.length} archives). Store securely!`,
        { id: toastId, duration: 6000 }
      );
    } catch (err) {
      console.error('All-schools JSON backup failed:', err);
      toast.error(err?.message || 'Failed to export all-schools JSON backup.', { id: toastId });
    } finally {
      setBackingUpAll(false);
    }
  };
  // Form State
  const [schoolName, setSchoolName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [activeTerm, setActiveTerm] = useState('Term 1');
  const [academicYear, setAcademicYear] = useState('2026/2027');
  const [schoolCrestUrl, setSchoolCrestUrl] = useState('');
  const [initialSmsApiKey, setInitialSmsApiKey] = useState('');
  const [initialSmsSenderId, setInitialSmsSenderId] = useState('');
  const [initialSmsPackageId, setInitialSmsPackageId] = useState('standard_500');
  const [initialSmsCredits, setInitialSmsCredits] = useState('500');
  
  const fetchInstitutions = async () => {
    setLoading(true);
    try {
      const snap = await getDocs(collection(db, "institutions"));
      const list = [];
      
      const teacherSnap = await getDocs(collection(db, "teachers"));
      const allTeachers = [];
      teacherSnap.forEach(d => allTeachers.push({ uid: d.id, ...d.data() }));

      // Backfill placeholder teacher names from their class metadata so Senior Super User sees entered names too
      const placeholderTeachers = allTeachers.filter(
        (t) =>
          !t.isAdmin &&
          !t.isSeniorSuperUser &&
          t.role !== 'subject_teacher' &&
          t.role !== 'bece_mock_coordinator' &&
          t.portalType !== 'bece_mock' &&
          t.assignedClass !== 'Subject Teacher' &&
          isPlaceholderTeacherName(t.name)
      );
      if (placeholderTeachers.length > 0) {
        const sSnaps = await Promise.allSettled(
          placeholderTeachers.map((t) => getDoc(doc(db, "schools", t.uid)))
        );
        placeholderTeachers.forEach((t, idx) => {
          const res = sSnaps[idx];
          if (res?.status !== 'fulfilled' || !res.value?.exists()) return;
          const resolvedName = resolveSyncedTeacherName(t.name, res.value.data()?.metadata?.teacherName);
          if (!isPlaceholderTeacherName(resolvedName) && resolvedName !== t.name) {
            t.name = resolvedName;
            updateDoc(doc(db, "teachers", t.uid), { name: resolvedName }).catch(() => {});
          }
        });
      }

      snap.forEach(d => {
        const instData = { id: d.id, ...d.data() };
        instData.academicYear = instData.academicYear || "2026/2027";
        instData.teachers = allTeachers.filter(t => t.institutionId === d.id && !t.isAdmin && !t.isSeniorSuperUser);
        instData.adminProfile = allTeachers.find(t => t.institutionId === d.id && t.isAdmin);
        list.push(instData);
      });
      list.sort((a,b) => a.schoolName.localeCompare(b.schoolName));
      setInstitutions(list);
    } catch (e) {
      console.error("Failed to load institutions", e);
      toast.error("Failed to load schools.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchInstitutions();
  }, []);



  const handleGenerateVoltaDemo = async () => {
    if (!window.confirm("WARNING: This will generate a massive Demo School (Volta Region) with 6 teachers and over 200 students. Proceed?")) return;
    toast.loading("Generating Demo Data...", { id: "demo" });

    try {
      const firstNames = ["Kofi", "Abla", "Kwame", "Enyonam", "Koku", "Selasie", "Makafui", "Yayra", "Sedem", "Senanu", "Fofo", "Mawuli", "Dzifa", "Edem", "Sena", "Elikem", "Dzidzor", "Eyram", "Kafui", "Nutifafa"];
      const lastNames = ["Mensah", "Dzifa", "Agbeko", "Gbedema", "Anyidoho", "Kpodo", "Kojo", "Adzaho", "Kudjoe", "Tetteh", "Amegashie", "Goka", "Attoh", "Avle", "Gbeho", "Ahiagba", "Agbenyega", "Klu", "Dotse"];

      const getRandomName = () => {
        return firstNames[Math.floor(Math.random() * firstNames.length)] + " " + lastNames[Math.floor(Math.random() * lastNames.length)];
      };

      const randInt = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;

      const JHS_SUBJECTS = JHS_SUBJECTS_LIST.filter(
        (s) => s.key !== 'FRENCH' && s.key !== 'ARABIC'
      );
      const PRIMARY_SUBJECTS = PRIMARY_SUBJECTS_LIST;
      const KG_SUBJECTS = KG_LEARNING_AREAS;

      // 1. Create Admin
      const adminEmail = "demo@volta.edu";
      const adminPassword = "Password123!";
      const schoolName = "Volta Demonstration School";
      const id = "volta-demo-" + Date.now();
      
      const adminUid = await createTeacherUser(adminEmail, adminPassword, {
        displayName: "Admin",
        institutionId: id,
      });
      await setDoc(doc(db, "institutions", id), {
        schoolName,
        adminEmail,
        activeTerm: "Term 1",
        academicYear: "2026/2027",
        schoolCrestUrl: "",
        gradingFormula: 'default',
        createdAt: new Date().toISOString()
      });
      await setDoc(doc(db, "teachers", adminUid), {
        isAdmin: true,
        name: "Admin",
        email: adminEmail,
        authPass: adminPassword,
        institutionId: id,
        createdDate: new Date().toISOString()
      });

      // 2. Create Teachers
      const classes = [
        { email: "kg1@volta.edu", level: SCHOOL_LEVELS.KG, className: "KG 1", subList: KG_SUBJECTS },
        { email: "kg2@volta.edu", level: SCHOOL_LEVELS.KG, className: "KG 2", subList: KG_SUBJECTS },
        { email: "p4@volta.edu", level: SCHOOL_LEVELS.PRIMARY, className: "BS. 4", subList: PRIMARY_SUBJECTS },
        { email: "p5@volta.edu", level: SCHOOL_LEVELS.PRIMARY, className: "BS. 5", subList: PRIMARY_SUBJECTS },
        { email: "p6@volta.edu", level: SCHOOL_LEVELS.PRIMARY, className: "BS. 6", subList: PRIMARY_SUBJECTS },
        { email: "jhs1@volta.edu", level: SCHOOL_LEVELS.JHS, className: "BS. 7", subList: JHS_SUBJECTS },
        { email: "jhs2@volta.edu", level: SCHOOL_LEVELS.JHS, className: "BS. 8", subList: JHS_SUBJECTS },
        { email: "jhs3@volta.edu", level: SCHOOL_LEVELS.JHS, className: "BS. 9", subList: JHS_SUBJECTS },
      ];

      const kgRatingPool = ['IND', 'DEV', 'EMG', 'NYS'];

      for (const cls of classes) {
        toast.loading(`Creating ${cls.className}...`, { id: "demo" });
        const teacherUid = await createTeacherUser(cls.email, adminPassword, {
          displayName: `${cls.className} Teacher`,
          institutionId: id,
        });
        const isKg = cls.level === SCHOOL_LEVELS.KG;

        await setDoc(doc(db, "teachers", teacherUid), {
          name: `${cls.className} Teacher`,
          email: cls.email,
          authPass: adminPassword,
          assignedClass: cls.className,
          level: cls.level,
          subjects: cls.subList,
          institutionId: id,
          createdDate: new Date().toISOString()
        });

        // Generate Students with sn field (sequential number) as the app expects
        const numStudents = isKg ? randInt(24, 28) : randInt(38, 39);
        const students = [];
        
        for (let i = 1; i <= numStudents; i++) {
          students.push({
            sn: i,
            name: getRandomName(),
            gender: Math.random() > 0.5 ? "Male" : "Female"
          });
        }

        const grades = {};
        cls.subList.forEach(sub => {
          grades[sub.key] = {};
          if (isKg) {
            const areaIndicators = getKgIndicatorsForArea(sub.key, cls.className);
            students.forEach(s => {
              const indicators = {};
              areaIndicators.forEach((ind) => {
                // Realistic skewed developmental distribution (mostly IND & DEV)
                const roll = Math.random();
                indicators[ind.id] = roll < 0.45 ? 'IND' : roll < 0.8 ? 'DEV' : roll < 0.94 ? 'EMG' : 'NYS';
              });
              const rating = deriveKgAreaRatingFromIndicators(indicators) || kgRatingPool[randInt(0, 1)];
              grades[sub.key][s.sn] = {
                mode: 'kg',
                rating,
                indicators,
                note: ''
              };
            });
          } else {
            students.forEach(s => {
              const gw1 = randInt(12, 20);   // TEST 1 (out of 20)
              const test = randInt(15, 30);   // GW (out of 30)
              const gw2 = randInt(12, 20);   // TEST 2 (out of 20)
              const proj = randInt(15, 30);   // PROJ (out of 30)
              const exams = randInt(40, 95);  // End of Term Exam (out of 100)
              grades[sub.key][s.sn] = {
                gw1: gw1.toString(),
                test: test.toString(),
                gw2: gw2.toString(),
                proj: proj.toString(),
                exams: exams.toString()
              };
            });
          }
        });

        const schoolData = {
          institutionId: instId,
          metadata: {
            schoolName,
            district: "Volta",
            teacherName: `${cls.className} Teacher`,
            academicYear: "2023/2024",
            classLevel: cls.className,
            level: cls.level,
            date: DEFAULT_TERM_DATE,
            nextTermBegins: DEFAULT_NEXT_TERM_BEGINS,
            timesOpen: DEFAULT_TIMES_OPEN,
            vacationDate: "",
            reopeningDate: "",
            attendance: "45",
            outOf: "45"
          },
          students: students,
          terms: {
            "Term 1": { students: students, grades: grades },
            "Term 2": { students: [], grades: {} },
            "Term 3": { students: [], grades: {} }
          },
          activeTerm: "Term 1",
          dropLists: isKg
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
                classes: ["BS. 1", "BS. 2", "BS. 3", "BS. 4", "BS. 5", "BS. 6", "BS. 7", "BS. 8", "BS. 9"]
              }
        };

        await setDoc(doc(db, "schools", teacherUid), schoolData);
      }
      
      toast.success("Demo Data Generation Complete! Login with demo@volta.edu", { id: "demo", duration: 10000 });
      fetchInstitutions();

    } catch (e) {
      console.error(e);
      toast.error(e.message || "Failed to generate demo data", { id: "demo" });
    }
  };

  const handleAddInstitution = async (e) => {
    e.preventDefault();
    if (!schoolName || !adminEmail || !adminPassword) {
      toast.error("School Name, Admin Email, and Admin Password are required.");
      return;
    }

    const id = schoolName.toLowerCase().replace(/[^a-z0-9]/g, '-') + '-' + Date.now();

    try {
      toast.loading("Creating Super User account...", { id: "create-school" });
      
      // 1. Create the Firebase Auth User for the Admin
      const adminUid = await createTeacherUser(adminEmail.trim().toLowerCase(), adminPassword.trim(), {
        displayName: "Admin",
        institutionId: id,
      });

      const presetObj = SMS_PACKAGE_PRESETS.find((p) => p.id === initialSmsPackageId) || SMS_PACKAGE_PRESETS[1];
      const allocatedCredits = Math.max(0, Math.round(Number(initialSmsCredits) || 0));
      const nowIso = new Date().toISOString();

      // 2. Create the Institution Document
      await setDoc(doc(db, "institutions", id), {
        schoolName: schoolName.trim(),
        adminEmail: adminEmail.toLowerCase().trim(),
        activeTerm,
        academicYear: academicYear.trim() || "2026/2027",
        schoolCrestUrl: schoolCrestUrl.trim(),
        gradingFormula: 'default',
        beceMockEnabled: false,
        smsConfig: {
          provider: 'mnotify',
          apiKey: initialSmsApiKey.trim(),
          senderId: normalizeSmsSenderId(initialSmsSenderId),
          updatedAt: nowIso,
        },
        smsPackage: {
          packageId: presetObj.id,
          packageName: presetObj.label,
          creditsAllocated: allocatedCredits,
          creditsUsed: 0,
          enforceQuota: true,
          lastTopUpAt: nowIso,
          updatedAt: nowIso,
        },
        createdAt: nowIso
      });
      
      // 3. Save the Super User profile in the 'teachers' collection
      await setDoc(doc(db, "teachers", adminUid), {
        isAdmin: true,
        name: "Admin",
        email: adminEmail.trim().toLowerCase(),
        authPass: adminPassword.trim(),
        institutionId: id,
        createdDate: nowIso
      });
      
      toast.success("School and Super User created successfully!", { id: "create-school" });
      setShowAddForm(false);
      setSchoolName('');
      setAdminEmail('');
      setAdminPassword('');
      setSchoolCrestUrl('');
      setActiveTerm('Term 1');
      setInitialSmsApiKey('');
      setInitialSmsSenderId('');
      setInitialSmsPackageId('standard_500');
      setInitialSmsCredits('500');
      fetchInstitutions();
    } catch (err) {
      console.error(err);
      toast.error(err.message || "Failed to register school.", { id: "create-school" });
    }
  };

  const archiveTermData = async (instId, academicYear, termToArchive) => {
    try {
      const freshInstSnap = await getDoc(doc(db, "institutions", instId));
      const targetInst = freshInstSnap.exists()
        ? { id: freshInstSnap.id, ...freshInstSnap.data() }
        : (institutions.find((item) => item.id === instId) || null);
      const qTeachers = query(collection(db, "teachers"), where("institutionId", "==", instId));
      const snapTeachers = await getDocs(qTeachers);

      let archivedCount = 0;
      let skippedEmptyCount = 0;

      for (const tDoc of snapTeachers.docs) {
        const tData = { uid: tDoc.id, ...tDoc.data() };
        if (tData.isAdmin || tData.isSeniorSuperUser || tData.role === 'subject_teacher' || tData.role === 'bece_mock_coordinator' || tData.portalType === 'bece_mock' || tData.assignedClass === 'Subject Teacher') continue;

        const teacherUid = tDoc.id;
        const sDoc = await getDoc(doc(db, "schools", teacherUid));
        if (!sDoc.exists()) continue;

        const sData = sDoc.data();
        const termData = sData.terms?.[termToArchive];
        if (!termData) continue;

        const archiveId = `${instId}_${academicYear.replace(/\//g, '-')}_${termToArchive.replace(/\s+/g, '')}_${teacherUid}`;
        const archivedClassName = tData.assignedClass || sData.metadata?.classLevel || '';
        const { level: archivedLevel, teacherSubjects: activeSubList } = buildTeacherSubjectInfo(
          tData,
          sData.metadata,
          targetInst
        );
        const hydratedMeta = applyDefaultTermSettings(sData.metadata || {}, targetInst);
        const archivePayload = {
          institutionId: instId,
          academicYear,
          term: termToArchive,
          teacherId: teacherUid,
          assignedClass: archivedClassName,
          level: archivedLevel,
          teacherName: resolveSyncedTeacherName(tData.name, sData.metadata?.teacherName),
          subList: activeSubList,
          grades: termData.grades || {},
          gradeMeta: termData.gradeMeta || {},
          students: termData.students || [],
          metadata: termData.meta || buildTermMetaSnapshot(hydratedMeta, targetInst, termToArchive),
          archivedAt: new Date().toISOString(),
        };

        // Safety guard: NEVER overwrite an existing populated archive with an empty snapshot
        if (!archiveHasData(archivePayload)) {
          const existingSnap = await getDoc(doc(db, "archives", archiveId));
          if (existingSnap.exists() && archiveHasData(existingSnap.data())) {
            skippedEmptyCount += 1;
            continue;
          }
        }

        await setDoc(doc(db, "archives", archiveId), archivePayload);
        archivedCount += 1;
      }

      return { archivedCount, skippedEmptyCount };
    } catch (e) {
      console.error("Error archiving term data:", e);
      throw e;
    }
  };

  const requestInstitutionTermSwitch = (inst, newTerm) => {
    const oldTerm = inst.activeTerm || 'Term 1';
    if (oldTerm === newTerm) return;
    setPendingTermSwitch({ inst, oldTerm, newTerm });
  };

  const executeInstitutionTermSwitch = async () => {
    if (!pendingTermSwitch || switchingTerm) return;
    const { inst, oldTerm, newTerm } = pendingTermSwitch;
    const id = inst.id;
    const academicYear = inst.academicYear || "2026/2027";

    setSwitchingTerm(true);
    const toastId = toast.loading(`Archiving ${oldTerm}, carrying forward rosters, and switching to ${newTerm}...`);
    try {
      // 1. Archive outgoing term safely (never overwrites non-empty archive with empty data)
      await archiveTermData(id, academicYear, oldTerm);

      // 2. Fetch fresh institution doc for accurate term metadata snapshots
      const freshInstSnap = await getDoc(doc(db, "institutions", id));
      const freshInst = freshInstSnap.exists() ? { id: freshInstSnap.id, ...freshInstSnap.data() } : inst;

      // 3. Carry forward rosters (only when destination term is empty), stamp permanent studentIds,
      //    snapshot outgoing term metadata, and update activeTerm on every class document
      const qTeachers = query(collection(db, "teachers"), where("institutionId", "==", id));
      const snapTeachers = await getDocs(qTeachers);

      let totalCarriedLearners = 0;
      let classesUpdated = 0;
      let classesAlreadyPopulated = 0;
      const failedClasses = [];

      for (const tDoc of snapTeachers.docs) {
        const tData = tDoc.data();
        if (tData.isAdmin || tData.isSeniorSuperUser || tData.role === 'subject_teacher' || tData.role === 'bece_mock_coordinator' || tData.portalType === 'bece_mock' || tData.assignedClass === 'Subject Teacher') continue;

        const teacherUid = tDoc.id;
        const schoolRef = doc(db, "schools", teacherUid);
        const sSnap = await getDoc(schoolRef);
        if (!sSnap.exists()) continue;

        const sData = sSnap.data();
        const plan = buildClassTermTransitionPlan({
          schoolData: sData,
          oldTerm,
          newTerm,
          institution: freshInst,
        });

        try {
          await updateDoc(schoolRef, {
            terms: plan.terms,
            activeTerm: plan.activeTerm,
            'metadata.term': plan.metadataTermWord,
          });
          classesUpdated += 1;
          totalCarriedLearners += plan.carriedForwardCount;
          if (plan.skippedCarryoverBecausePopulated) {
            classesAlreadyPopulated += 1;
          }
        } catch (clsErr) {
          console.error(`Failed transitioning class ${tData.assignedClass || teacherUid}:`, clsErr);
          failedClasses.push(tData.assignedClass || tData.name || teacherUid);
        }
      }

      if (failedClasses.length > 0) {
        toast.error(
          `Term transition partially failed for: ${failedClasses.join(', ')}. Active term was NOT switched to avoid inconsistency.`,
          { id: toastId, duration: 7000 }
        );
        return;
      }

      // 4. Update institution activeTerm only after all class docs succeeded
      await setDoc(doc(db, "institutions", id), { activeTerm: newTerm }, { merge: true });
      setInstitutions(prev => prev.map(i => i.id === id ? { ...i, activeTerm: newTerm } : i));
      setPendingTermSwitch(null);

      const summaryNote = totalCarriedLearners > 0
        ? `Carried forward ${totalCarriedLearners} learners across ${classesUpdated} classes.`
        : classesAlreadyPopulated > 0
          ? `Preserved existing ${newTerm} rosters across ${classesAlreadyPopulated} classes.`
          : `Updated ${classesUpdated} classes.`;
      toast.success(`${oldTerm} archived & switched to ${newTerm}! ${summaryNote}`, { id: toastId, duration: 6000 });
    } catch (e) {
      console.error(e);
      toast.error("Failed to switch term. No data was lost.", { id: toastId });
    } finally {
      setSwitchingTerm(false);
    }
  };

  const rolloverLoadSeqRef = useRef(0);

  useAndroidBackButton(Boolean(pendingTermSwitch), () => {
    if (!switchingTerm) setPendingTermSwitch(null);
  });
  useAndroidBackButton(Boolean(pendingYearRollover), () => {
    if (!rollingOverYear) setPendingYearRollover(null);
  });

  const loadSchoolRolloverClassRecords = async (inst) => {
    const freshInstSnap = await getDoc(doc(db, "institutions", inst.id));
    const freshInst = freshInstSnap.exists() ? { id: freshInstSnap.id, ...freshInstSnap.data() } : inst;
    const qTeachers = query(collection(db, "teachers"), where("institutionId", "==", inst.id));
    const snapTeachers = await getDocs(qTeachers);

    const eligibleTeachers = snapTeachers.docs
      .map((tDoc) => ({ uid: tDoc.id, ...tDoc.data() }))
      .filter(
        (tData) =>
          !tData.isAdmin &&
          !tData.isSeniorSuperUser &&
          tData.role !== 'subject_teacher' &&
          tData.role !== 'bece_mock_coordinator' &&
          tData.portalType !== 'bece_mock' &&
          tData.assignedClass !== 'Subject Teacher'
      );

    const loaded = await Promise.all(
      eligibleTeachers.map(async (tData) => {
        const sSnap = await getDoc(doc(db, "schools", tData.uid));
        if (!sSnap.exists()) return null;
        const sData = sSnap.data();
        const assignedClass = tData.assignedClass || sData.metadata?.classLevel || '';
        const { level, subjectMap, subjectsList } = buildTeacherSubjectInfo(tData, sData.metadata, freshInst);
        return {
          uid: tData.uid,
          assignedClass,
          level,
          subjectMap,
          subjectsList,
          teacherName: resolveSyncedTeacherName(tData.name, sData.metadata?.teacherName),
          schoolData: sData,
        };
      })
    );

    const rawClassRecords = loaded
      .filter(Boolean)
      .sort((a, b) => compareClassNames(a.assignedClass, b.assignedClass));

    return { freshInst, rawClassRecords };
  };

  const openEndOfYearRolloverModal = (inst) => {
    const reqId = rolloverLoadSeqRef.current + 1;
    rolloverLoadSeqRef.current = reqId;
    const initialPolicy = inst.promotionPolicy || DEFAULT_PROMOTION_POLICY;

    setPendingYearRollover({
      inst,
      nextAcademicYear: computeNextAcademicYear(inst.academicYear || "2026/2027"),
      promoteLearners: true,
      policy: initialPolicy,
      threshold: 50,
      customDestinationByUid: {},
      rawClassRecords: [],
      previewLoading: true,
      previewError: '',
      confirmText: '',
      acknowledgeNonTerm3: inst.activeTerm === 'Term 3',
    });

    loadSchoolRolloverClassRecords(inst)
      .then(({ rawClassRecords }) => {
        if (rolloverLoadSeqRef.current !== reqId) return;
        setPendingYearRollover((prev) =>
          prev && prev.inst.id === inst.id
            ? { ...prev, rawClassRecords, previewLoading: false, previewError: '' }
            : prev
        );
      })
      .catch((err) => {
        if (rolloverLoadSeqRef.current !== reqId) return;
        console.error('Pre-rollover preview load error:', err);
        setPendingYearRollover((prev) =>
          prev && prev.inst.id === inst.id
            ? {
                ...prev,
                previewLoading: false,
                previewError: 'Could not load class preview. Check your connection and reopen.',
              }
            : prev
        );
      });
  };

  // Live in-memory Pre-Rollover Preview (0 extra Firestore reads when toggling policy, cutoff, or stream overrides)
  const rolloverPreviewPlan = useMemo(() => {
    if (!pendingYearRollover || pendingYearRollover.previewLoading) return null;
    const { inst, promoteLearners, policy, threshold, customDestinationByUid, rawClassRecords } =
      pendingYearRollover;
    if (!Array.isArray(rawClassRecords) || rawClassRecords.length === 0) return null;

    const classEntries = rawClassRecords.map((rec) => {
      const t3Students = Array.isArray(rec.schoolData?.terms?.['Term 3']?.students)
        ? rec.schoolData.terms['Term 3'].students
        : [];
      const promoList = computeCumulativePromotion(
        rec.schoolData?.terms || {},
        t3Students,
        rec.subjectsList,
        rec.subjectMap,
        rec.assignedClass,
        { level: rec.level, policy, threshold }
      );
      const promotionMap = promoList.reduce((acc, item) => {
        acc[item.sn] = item;
        return acc;
      }, {});
      return {
        uid: rec.uid,
        assignedClass: rec.assignedClass,
        level: rec.level,
        teacherName: rec.teacherName,
        schoolData: rec.schoolData,
        promotionMap,
      };
    });

    return buildEndOfYearPromotionPlan({
      classEntries,
      promoteLearners,
      policy,
      academicYear: inst.academicYear || '2026/2027',
      customDestinationByUid,
    });
  }, [pendingYearRollover]);

  const executeEndOfYearRollover = async () => {
    if (!pendingYearRollover || rollingOverYear) return;
    const {
      inst,
      nextAcademicYear,
      promoteLearners,
      policy = DEFAULT_PROMOTION_POLICY,
      threshold = 50,
      customDestinationByUid = {},
      confirmText,
      acknowledgeNonTerm3,
    } = pendingYearRollover;
    const cleanNextYear = String(nextAcademicYear || '').trim();
    if (confirmText !== 'CONFIRM') {
      toast.error('Type CONFIRM in uppercase to proceed.');
      return;
    }
    if (!cleanNextYear) {
      toast.error('Please enter the new academic year (e.g. 2027/2028).');
      return;
    }
    if (inst.activeTerm !== 'Term 3' && !acknowledgeNonTerm3) {
      toast.error('Please acknowledge that this school is not currently on Term 3 before proceeding.');
      return;
    }

    setRollingOverYear(true);
    const toastId = toast.loading(`Archiving all terms and rolling over ${inst.schoolName} to ${cleanNextYear}...`);
    try {
      const academicYear = inst.academicYear || "2026/2027";

      // 1. Archive ALL 3 terms safely before touching any live class data
      for (const tKey of TERM_KEYS) {
        await archiveTermData(inst.id, academicYear, tKey);
      }

      // 2. Load fresh class docs and compute final Term 3 promotion recommendations
      const { freshInst, rawClassRecords } = await loadSchoolRolloverClassRecords(inst);

      const classEntries = rawClassRecords.map((rec) => {
        const t3Students = Array.isArray(rec.schoolData?.terms?.['Term 3']?.students)
          ? rec.schoolData.terms['Term 3'].students
          : [];
        const promoList = computeCumulativePromotion(
          rec.schoolData?.terms || {},
          t3Students,
          rec.subjectsList,
          rec.subjectMap,
          rec.assignedClass,
          { level: rec.level, policy, threshold }
        );
        const promotionMap = promoList.reduce((acc, item) => {
          acc[item.sn] = item;
          return acc;
        }, {});

        return {
          uid: rec.uid,
          assignedClass: rec.assignedClass,
          level: rec.level,
          teacherName: rec.teacherName,
          schoolData: rec.schoolData,
          promotionMap,
        };
      });

      // 3. Build school-wide promotion / clean-start rosters with policy & stream routing overrides
      const { nextRostersByUid, graduatedLearners, summary } = buildEndOfYearPromotionPlan({
        classEntries,
        promoteLearners,
        policy,
        academicYear,
        customDestinationByUid,
      });

      // 4. Archive graduating (BS. 9 / Completed) and externally transitioning learners so zero records are lost
      if (graduatedLearners.length > 0) {
        const gradArchiveId = `${inst.id}_${academicYear.replace(/\//g, '-')}_GRADUATED`;
        await setDoc(doc(db, "archives", gradArchiveId), {
          institutionId: inst.id,
          academicYear,
          term: 'Graduated',
          teacherId: 'GRADUATED',
          assignedClass: 'Graduated / Transitioned',
          teacherName: 'Completed / Transitioned Learners',
          students: graduatedLearners,
          grades: {},
          subList: [],
          archivedAt: new Date().toISOString(),
        });
      }

      // 5. Write next academic year's Term 1 rosters & reset Term 2/3 cleanly (surface any errors!)
      const failedClasses = [];
      for (const entry of classEntries) {
        const nextTerm1Students = nextRostersByUid[entry.uid] || [];
        try {
          await updateDoc(doc(db, "schools", entry.uid), {
            terms: {
              "Term 1": { students: nextTerm1Students, grades: {}, rosterVersion: 0 },
              "Term 2": { students: [], grades: {}, rosterVersion: 0 },
              "Term 3": { students: [], grades: {}, rosterVersion: 0 },
            },
            activeTerm: "Term 1",
            'metadata.academicYear': cleanNextYear,
            'metadata.term': 'ONE',
            activeParentReportLinks: [],
          });
        } catch (clsErr) {
          console.error(`Rollover failed for ${entry.assignedClass || entry.uid}:`, clsErr);
          failedClasses.push(entry.assignedClass || entry.teacherName || entry.uid);
        }
      }

      if (failedClasses.length > 0) {
        toast.error(
          `Rollover archived all terms, but failed updating: ${failedClasses.join(', ')}. Please retry.`,
          { id: toastId, duration: 8000 }
        );
        return;
      }

      // 6. Update institution to new academic year, reset to Term 1, clear term locks, and save policy preference
      await setDoc(doc(db, "institutions", inst.id), {
        activeTerm: "Term 1",
        academicYear: cleanNextYear,
        lockedTerms: {},
        promotionPolicy: promoteLearners ? policy : (freshInst.promotionPolicy || DEFAULT_PROMOTION_POLICY),
      }, { merge: true });

      setPendingYearRollover(null);
      const promoSummary = promoteLearners
        ? `Promoted: ${summary.promotedCount}, Repeated: ${summary.repeatedCount}, Graduated/Transitioned: ${summary.graduatedCount + summary.unmatchedTransitionCount}.`
        : 'All classes reset cleanly with empty Term 1 rosters.';
      toast.success(`Rollover to ${cleanNextYear} complete! All 3 terms archived. ${promoSummary}`, { id: toastId, duration: 7000 });
      fetchInstitutions();
    } catch (e) {
      console.error(e);
      toast.error("Failed to perform end of year rollover.", { id: toastId });
    } finally {
      setRollingOverYear(false);
    }
  };

  const saveSchoolChanges = async (id) => {
    if (!editSchoolName.trim()) {
      toast.error("School Name cannot be empty");
      return;
    }
    const toastId = toast.loading("Saving changes...");
    try {
      await setDoc(doc(db, "institutions", id), { 
        schoolName: editSchoolName.trim(), 
        schoolCrestUrl: editCrestUrl.trim(),
        academicYear: editAcademicYear.trim() || "2026/2027"
      }, { merge: true });
      
      setInstitutions(prev => prev.map(inst => 
        inst.id === id ? { ...inst, schoolName: editSchoolName.trim(), schoolCrestUrl: editCrestUrl.trim(), academicYear: editAcademicYear.trim() || "2026/2027" } : inst
      ));
      toast.success("Changes saved successfully", { id: toastId });
      setEditingInstId(null);
    } catch (err) {
      console.error(err);
      toast.error("Failed to save changes", { id: toastId });
    }
  };

  const handleToggleBeceMockAccess = async (inst) => {
    if (!inst?.id || togglingMockInstId) return;
    const currentlyEnabled = isBeceMockEnabledForInstitution(inst);
    const nextEnabled = !currentlyEnabled;

    if (currentlyEnabled) {
      const ok = window.confirm(
        `Revoke Basic 9 Mock Portal access for "${inst.schoolName}"?\n\nTheir Headmaster will no longer see the Basic 9 Mocks tab (existing mock records remain safely preserved if you re-enable it later).`
      );
      if (!ok) return;
    }

    setTogglingMockInstId(inst.id);
    const toastId = toast.loading(
      nextEnabled
        ? `Granting Basic 9 Mock access to ${inst.schoolName}...`
        : `Revoking Basic 9 Mock access for ${inst.schoolName}...`
    );
    try {
      const nowIso = new Date().toISOString();
      await setDoc(
        doc(db, 'institutions', inst.id),
        {
          beceMockEnabled: nextEnabled,
          beceMockUpdatedAt: nowIso,
          ...(nextEnabled ? { beceMockGrantedAt: nowIso } : {}),
        },
        { merge: true }
      );
      setInstitutions((prev) =>
        prev.map((item) =>
          item.id === inst.id
            ? {
                ...item,
                beceMockEnabled: nextEnabled,
                beceMockUpdatedAt: nowIso,
                ...(nextEnabled ? { beceMockGrantedAt: nowIso } : {}),
              }
            : item
        )
      );
      toast.success(
        nextEnabled
          ? `Granted Basic 9 Mock Portal to ${inst.schoolName}! Their Headmaster will now see the Basic 9 Mocks tab.`
          : `Revoked Basic 9 Mock Portal for ${inst.schoolName}.`,
        { id: toastId }
      );
    } catch (err) {
      console.error('Toggle BECE Mock access error:', err);
      toast.error('Failed to update Basic 9 Mock Portal permission.', { id: toastId });
    } finally {
      setTogglingMockInstId(null);
    }
  };

  const deleteInstitution = (inst) => {
    const id = inst.id;
    const name = inst.schoolName;
    toast.custom((t) => (
      <div className={`${t.visible ? 'animate-enter' : 'animate-leave'} max-w-md w-full bg-white dark:bg-zinc-900 shadow-2xl rounded-xl pointer-events-auto flex flex-col p-5 border border-zinc-200 dark:border-zinc-800`}>
        <div className="flex items-center gap-2 text-rose-600 mb-1">
          <Trash2 className="w-5 h-5" />
          <p className="text-sm font-bold text-zinc-900 dark:text-white">Permanently Delete School?</p>
        </div>
        <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
          Are you sure you want to delete <strong className="text-zinc-800 dark:text-zinc-200">"{name}"</strong>? This will permanently delete the school, its administrator account, all teacher accounts, and all student grades.
        </p>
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
              // 1. Instantly dismiss modal
              toast.dismiss(t.id);

              // 2. Instantly update React state so school vanishes immediately from UI
              setInstitutions(prev => prev.filter(inst => inst.id !== id));

              // 3. Show instant success toast
              toast.success(`School "${name}" deleted!`);

              // 4. Perform Firestore deletions in background with timeout safety
              try {
                const timeoutPromise = new Promise((_, reject) => 
                  setTimeout(() => reject(new Error("Timeout")), 60000)
                );

                const performDelete = async () => {
                  const qTeachers = query(collection(db, "teachers"), where("institutionId", "==", id));
                  const snapTeachers = await getDocs(qTeachers);
                  for (const tDoc of snapTeachers.docs) {
                    const teacherUid = tDoc.id;
                    const teacherData = tDoc.data();
                    
                    // Delete Firebase Auth account FIRST while Firestore record verifies institution ownership
                    await deleteTeacherAccount(
                      teacherData.email || '',
                      teacherData.authPass || teacherData.password || '',
                      { targetUid: teacherUid, institutionId: id }
                    ).catch(() => {});
                    
                    await deleteDoc(doc(db, "schools", teacherUid)).catch(() => {});
                    await deleteDoc(doc(db, "teachers", teacherUid)).catch(() => {});
                  }
                  
                  if (inst.adminProfile?.email || inst.adminEmail) {
                    await deleteTeacherAccount(
                      inst.adminProfile?.email || inst.adminEmail,
                      inst.adminProfile?.authPass || inst.adminProfile?.password || '',
                      { targetUid: inst.adminProfile?.uid || '', institutionId: id }
                    ).catch(() => {});
                  }
                  
                  await deleteDoc(doc(db, "institutions", id));
                };

                await Promise.race([performDelete(), timeoutPromise]).catch(e => console.warn("Delete timeout warning:", e));
              } catch (e) {
                console.warn("Background institution delete warning:", e);
              }
            }}
          >
            Delete Permanently
          </button>
        </div>
      </div>
    ), { duration: Infinity });
  };

  return (
    <div className={`min-h-screen ${theme === 'dark' ? 'bg-[#09090b] text-zinc-100' : 'bg-zinc-50 text-zinc-900'} font-sans select-none flex flex-col transition-colors duration-300`}>
      {/* Top Navbar */}
      <header className="border-b border-zinc-200 dark:border-zinc-800/80 bg-white/60 dark:bg-zinc-950/60 backdrop-blur px-6 py-4 flex flex-col sm:flex-row items-center justify-between flex-wrap gap-4 shadow-sm">
        <div className="flex items-center gap-2">
          <img
            src={MADIFOR_LOGO_DATA_URI}
            width="40"
            height="40"
            decoding="sync"
            loading="eager"
            className="w-10 h-10 object-contain"
            alt="logo"
          />
          <span className="font-bold tracking-tight text-sm uppercase text-violet-600 dark:text-violet-400">Senior Super User Portal</span>
        </div>
        <div className="flex flex-wrap justify-center sm:justify-end items-center gap-3">
          <button onClick={toggleTheme} className="p-2 rounded-lg bg-zinc-200 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-300 dark:hover:bg-zinc-700 transition-colors">
            {theme === 'dark' ? '☀️' : '🌙'}
          </button>
          <button
            type="button"
            disabled={purgingExpiredLinks}
            onClick={handlePurgeExpiredParentLinks}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/25 rounded-lg text-xs font-bold transition-colors disabled:opacity-50"
            title="Delete all expired 30-day parent report links across all schools (free Spark-plan cleanup)"
          >
            {purgingExpiredLinks ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
            Clean Expired Links
          </button>
          <button
            type="button"
            disabled={backingUpAll}
            onClick={handleDownloadAllSchoolsBackup}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-sky-500/10 hover:bg-sky-500/20 text-sky-700 dark:text-sky-300 border border-sky-500/25 rounded-lg text-xs font-bold transition-colors disabled:opacity-50"
            title="Download complete JSON backup of all schools, classes, mocks, and archives"
          >
            {backingUpAll ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
            Backup All (.json)
          </button>
          <button onClick={handleGenerateVoltaDemo} className="flex items-center gap-2 px-3 py-1.5 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 rounded-lg text-xs font-semibold transition-colors">
            <Database className="w-4 h-4" /> Generate Demo School
          </button>
          <button onClick={onLogout} className="flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold bg-rose-500 hover:bg-rose-600 text-white transition-all shadow-sm">
            <LogOut className="w-3.5 h-3.5" /> Logout
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto p-6 transition-all duration-300">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-6">
          <div>
            <h1 className="text-2xl font-black tracking-tight text-zinc-900 dark:text-white">Registered Institutions</h1>
            <p className="text-xs text-zinc-500 mt-1">Manage school tenants and their active terms</p>
          </div>
          <button 
            onClick={() => setShowAddForm(!showAddForm)}
            className="w-full sm:w-auto flex justify-center items-center gap-1.5 px-4 py-2 bg-violet-600 hover:bg-violet-700 text-white rounded-lg text-xs font-bold shadow-sm transition-colors"
          >
            <Plus className="w-4 h-4" /> {showAddForm ? 'Cancel' : 'Register New School'}
          </button>
        </div>

        {showAddForm && (
          <div className="mb-8 glass-card p-6 border border-zinc-200 dark:border-zinc-800/80 rounded-xl relative overflow-hidden animate-fade-in">
             <form onSubmit={handleAddInstitution} className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[10px] uppercase font-bold text-zinc-500 mb-1">School Name</label>
                  <input required value={schoolName} onChange={e => setSchoolName(e.target.value)} placeholder="e.g. Anglican JHS" className="w-full bg-white dark:bg-[#121214] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-xs" />
                </div>
                <div>
                  <label className="block text-[10px] uppercase font-bold text-zinc-500 mb-1">Super User Email (Admin)</label>
                  <input type="email" required value={adminEmail} onChange={e => setAdminEmail(e.target.value)} placeholder="admin@school.com" className="w-full bg-white dark:bg-[#121214] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-xs" />
                </div>
                <div>
                  <label className="block text-[10px] uppercase font-bold text-zinc-500 mb-1">Super User Password</label>
                  <input type="text" required value={adminPassword} onChange={e => setAdminPassword(e.target.value)} placeholder="StrongPassword123!" className="w-full bg-white dark:bg-[#121214] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-xs" />
                </div>
                <div>
                  <label className="block text-[10px] uppercase font-bold text-zinc-500 mb-1">School Crest Image (Optional — Stored Permanently)</label>
                  <CrestUploadInput value={schoolCrestUrl} onChange={setSchoolCrestUrl} />
                </div>
                <div>
                  <label className="block text-[10px] uppercase font-bold text-zinc-500 mb-1">Academic Year</label>
                  <input value={academicYear} onChange={e => setAcademicYear(e.target.value)} placeholder="e.g. 2026/2027" className="w-full bg-white dark:bg-[#121214] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-xs" />
                </div>
                <div>
                  <label className="block text-[10px] uppercase font-bold text-zinc-500 mb-1">Initial Active Term</label>
                  <select value={activeTerm} onChange={e => setActiveTerm(e.target.value)} className="w-full bg-white dark:bg-[#121214] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-xs">
                    <option value="Term 1">Term 1</option>
                    <option value="Term 2">Term 2</option>
                    <option value="Term 3">Term 3</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] uppercase font-bold text-zinc-500 mb-1">mNotify API Key (Optional)</label>
                  <input value={initialSmsApiKey} onChange={e => setInitialSmsApiKey(e.target.value)} placeholder="Per-school mNotify API key" className="w-full bg-white dark:bg-[#121214] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-xs font-mono" />
                </div>
                <div>
                  <label className="block text-[10px] uppercase font-bold text-zinc-500 mb-1">Approved Sender ID (Max 11 chars)</label>
                  <input maxLength={11} value={initialSmsSenderId} onChange={e => setInitialSmsSenderId(e.target.value.slice(0, 11))} placeholder="e.g. Ve-KuatiRC" className="w-full bg-white dark:bg-[#121214] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-xs font-mono" />
                </div>
                <div>
                  <label className="block text-[10px] uppercase font-bold text-zinc-500 mb-1">SMS Package Tier</label>
                  <select
                    value={initialSmsPackageId}
                    onChange={e => {
                      const nextId = e.target.value;
                      setInitialSmsPackageId(nextId);
                      const found = SMS_PACKAGE_PRESETS.find((p) => p.id === nextId);
                      if (found && typeof found.credits === 'number') {
                        setInitialSmsCredits(String(found.credits));
                      }
                    }}
                    className="w-full bg-white dark:bg-[#121214] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-xs"
                  >
                    {SMS_PACKAGE_PRESETS.map((p) => (
                      <option key={p.id} value={p.id}>{p.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] uppercase font-bold text-zinc-500 mb-1">Allocated SMS Credits</label>
                  <input type="number" min={0} value={initialSmsCredits} onChange={e => { setInitialSmsPackageId('custom'); setInitialSmsCredits(e.target.value); }} className="w-full bg-white dark:bg-[#121214] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-xs font-mono" />
                </div>
                <div className="md:col-span-2 flex justify-end mt-2">
                  <button type="submit" className="px-6 py-2 bg-violet-600 hover:bg-violet-700 text-white font-bold text-xs rounded-lg shadow transition-colors">
                    Save School
                  </button>
                </div>
             </form>
          </div>
        )}

        <div className="glass-card rounded-xl border border-zinc-200 dark:border-zinc-800/80 overflow-x-auto w-full">
          <table className="w-full text-left text-xs border-collapse min-w-[960px]">
            <thead>
              <tr className="bg-zinc-100 dark:bg-zinc-900/50 border-b border-zinc-200 dark:border-zinc-800 text-zinc-500 font-semibold">
                <th className="px-4 py-3">School Name</th>
                <th className="px-4 py-3">Super User Email</th>
                <th className="px-4 py-3">Crest</th>
                <th className="px-4 py-3 text-left text-xs font-medium text-zinc-500 uppercase tracking-wider">Academic Year</th>
                <th className="px-4 py-3 text-left text-xs font-medium text-zinc-500 uppercase tracking-wider">Active Term</th>
                <th className="px-4 py-3 text-left text-xs font-medium text-zinc-500 uppercase tracking-wider">SMS &amp; Package</th>
                <th className="px-4 py-3 text-left text-xs font-medium text-zinc-500 uppercase tracking-wider">Basic 9 Mocks</th>
                <th className="px-4 py-3 text-left text-xs font-medium text-zinc-500 uppercase tracking-wider">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800/60 font-medium">
              {loading ? (
                <tr>
                  <td colSpan="8" className="text-center py-12 text-zinc-500">Loading schools...</td>
                </tr>
              ) : institutions.length === 0 ? (
                <tr>
                  <td colSpan="8" className="text-center py-12 text-zinc-500">No schools registered yet.</td>
                </tr>
              ) : (
                institutions.map(inst => (
                  <React.Fragment key={inst.id}>
                    <tr className="hover:bg-zinc-50 dark:hover:bg-zinc-900/35 transition-colors cursor-pointer group" onClick={() => setExpandedInstId(expandedInstId === inst.id ? null : inst.id)}>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <button 
                            className="p-1 text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-300 transition-colors"
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpandedInstId(expandedInstId === inst.id ? null : inst.id);
                            }}
                          >
                            {expandedInstId === inst.id ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                          </button>
                          {editingInstId === inst.id ? (
                            <input 
                              type="text" 
                              value={editSchoolName} 
                              onChange={(e) => setEditSchoolName(e.target.value)}
                              onClick={(e) => e.stopPropagation()}
                              className="bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-xs px-2 py-1 rounded w-full font-bold focus:ring-violet-500 focus:border-violet-500"
                            />
                          ) : (
                            <div>
                              <div className="font-bold text-zinc-900 dark:text-white flex items-center gap-2">
                                {inst.schoolName}
                              </div>
                              <div className="text-[9px] font-mono text-zinc-400 font-normal mt-0.5">ID: {inst.id}</div>
                            </div>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                        <div className="text-zinc-600 dark:text-zinc-400 font-semibold">{inst.adminEmail}</div>
                        {inst.adminProfile && (
                          <div className="text-[10px] text-zinc-500 mt-0.5 flex items-center gap-1">
                            <span className="font-semibold">Super Admin Account</span>
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                        {editingInstId === inst.id ? (
                          <CrestUploadInput compact value={editCrestUrl} onChange={setEditCrestUrl} />
                        ) : (
                          inst.schoolCrestUrl ? (
                            <SchoolCrestImage
                              src={inst.schoolCrestUrl}
                              alt="crest"
                              className="w-7 h-7 object-contain rounded bg-white p-0.5 shadow-sm"
                              fallback={
                                <span
                                  className="text-[10px] font-semibold text-amber-600 dark:text-amber-400"
                                  title="External crest link failed to load — click Edit to upload the image permanently"
                                >
                                  Broken Link
                                </span>
                              }
                            />
                          ) : (
                            <span className="text-[10px] text-zinc-500">None</span>
                          )
                        )}
                      </td>
                      <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                        {editingInstId === inst.id ? (
                          <input 
                            type="text" 
                            value={editAcademicYear} 
                            onChange={(e) => setEditAcademicYear(e.target.value)}
                            placeholder="e.g. 2026/2027"
                            className="bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-xs px-2 py-1 rounded w-full focus:ring-violet-500 focus:border-violet-500"
                          />
                        ) : (
                          <span className="text-sm text-zinc-600 dark:text-zinc-400 font-medium">{inst.academicYear}</span>
                        )}
                      </td>
                      <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                        <select 
                          value={inst.activeTerm}
                          onChange={(e) => requestInstitutionTermSwitch(inst, e.target.value)}
                          className="bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-xs px-2 py-1 rounded focus:ring-violet-500 focus:border-violet-500 w-full font-bold text-violet-700 dark:text-violet-400"
                        >
                          <option value="Term 1">Term 1</option>
                          <option value="Term 2">Term 2</option>
                          <option value="Term 3">Term 3</option>
                        </select>
                      </td>
                      <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                        {(() => {
                          const smsInfo = getSchoolSmsPackageSummary(inst);
                          return (
                            <button
                              type="button"
                              onClick={() => setSmsModalInst(inst)}
                              className={`text-left px-2.5 py-1.5 rounded-lg border text-[11px] transition-colors w-full max-w-[200px] ${
                                !smsInfo.isGatewayReady
                                  ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800/60 text-amber-800 dark:text-amber-300 hover:bg-amber-100'
                                  : smsInfo.isExhausted
                                    ? 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800/60 text-rose-700 dark:text-rose-300 hover:bg-rose-100'
                                    : 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100'
                              }`}
                            >
                              <div className="font-bold flex items-center justify-between gap-1.5">
                                <span className="truncate font-mono">
                                  {smsInfo.senderId || 'Setup SMS'}
                                </span>
                                <span className="text-[10px] shrink-0">
                                  {smsInfo.hasApiKey ? 'Key ✓' : 'No Key'}
                                </span>
                              </div>
                              <div className="text-[10px] opacity-80 truncate mt-0.5">
                                {smsInfo.enforceQuota
                                  ? `${smsInfo.creditsRemaining.toLocaleString()} / ${smsInfo.creditsAllocated.toLocaleString()} SMS left`
                                  : 'Unlimited quota'}
                              </div>
                            </button>
                          );
                        })()}
                      </td>
                      <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                        {(() => {
                          const mockGranted = isBeceMockEnabledForInstitution(inst);
                          const isBusy = togglingMockInstId === inst.id;
                          return (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleToggleBeceMockAccess(inst)}
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-bold transition-colors whitespace-nowrap disabled:opacity-60 ${
                                mockGranted
                                  ? 'bg-emerald-50 dark:bg-emerald-950/35 border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100'
                                  : 'bg-zinc-100 dark:bg-zinc-900 border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-400 hover:border-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300'
                              }`}
                              title={
                                mockGranted
                                  ? 'Basic 9 Mock Portal is ENABLED for this Headmaster. Click to revoke.'
                                  : 'Basic 9 Mock Portal is LOCKED. Click to grant access to this Headmaster.'
                              }
                            >
                              {isBusy ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : mockGranted ? (
                                <GraduationCap className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                              ) : (
                                <Lock className="w-3.5 h-3.5" />
                              )}
                              <span>{mockGranted ? 'Granted ✓' : 'Grant Access'}</span>
                            </button>
                          );
                        })()}
                      </td>
                      <td className="px-4 py-3 text-center" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-center gap-1">
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setSmsModalInst(inst);
                            }}
                            className="p-1.5 text-indigo-500 hover:bg-indigo-100 dark:hover:bg-indigo-900/30 rounded-lg transition-colors"
                            title="Configure School SMS API Key & Package"
                          >
                            <MessageSquare className="w-4 h-4" />
                          </button>
                          {editingInstId === inst.id ? (
                            <>
                              <button 
                                onClick={() => saveSchoolChanges(inst.id)}
                                className="p-1.5 text-emerald-600 hover:bg-emerald-100 dark:hover:bg-emerald-900/30 rounded transition-colors"
                                title="Save Changes"
                              >
                                <Save className="w-4 h-4" />
                              </button>
                              <button 
                                onClick={() => setEditingInstId(null)}
                                className="p-1.5 text-zinc-500 hover:bg-zinc-200 dark:hover:bg-zinc-800 rounded transition-colors"
                                title="Cancel"
                              >
                                <X className="w-4 h-4" />
                              </button>
                            </>
                          ) : (
                            <button 
                              onClick={() => {
                                setEditSchoolName(inst.schoolName);
                                setEditCrestUrl(inst.schoolCrestUrl || '');
                                setEditAcademicYear(inst.academicYear || '2026/2027');
                                setEditingInstId(inst.id);
                              }}
                              className="p-1.5 text-blue-500 hover:bg-blue-100 dark:hover:bg-blue-900/30 rounded transition-colors opacity-0 group-hover:opacity-100"
                              title="Edit School"
                            >
                              <Edit className="w-4 h-4" />
                            </button>
                          )}
                        <button
                          type="button"
                          disabled={backingUpInstId === inst.id}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDownloadSchoolBackup(inst);
                          }}
                          className="p-1.5 text-sky-600 dark:text-sky-400 hover:bg-sky-50 dark:hover:bg-sky-900/30 rounded-lg transition-colors disabled:opacity-50"
                          title="Download Full School Backup (.json)"
                        >
                          {backingUpInstId === inst.id ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <Download className="w-4 h-4" />
                          )}
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            openEndOfYearRolloverModal(inst);
                          }}
                          className="p-1.5 text-zinc-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10 rounded-lg transition-colors"
                          title="End of Year Rollover (Archive All Terms & Promote)"
                        >
                          <Archive className="w-4 h-4" />
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            deleteInstitution(inst);
                          }}
                          className="p-1.5 text-zinc-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10 rounded-lg transition-colors"
                          title="Delete School Permanently"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                        </div>
                      </td>
                    </tr>
                    
                    {/* Expanded Content: Teacher Accounts */}
                    {expandedInstId === inst.id && (
                      <tr className="bg-zinc-50/50 dark:bg-zinc-900/20 border-b border-zinc-200 dark:border-zinc-800/50">
                        <td colSpan="8" className="p-0">
                          <div className="px-10 py-4">
                            <h4 className="text-[11px] uppercase tracking-wider font-bold text-zinc-500 mb-3 flex items-center gap-2">
                              Enrolled Teachers / Admins ({inst.teachers?.length || 0})
                            </h4>
                            {inst.teachers && inst.teachers.length > 0 ? (
                              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                                {inst.teachers.map(t => (
                                  <div key={t.uid} className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-3 rounded-lg shadow-sm flex flex-col">
                                    <div className="font-bold text-zinc-900 dark:text-white text-xs">{t.name}</div>
                                    <div className="text-[10px] text-zinc-500">{t.email}</div>
                                    <div className="mt-2 flex items-center justify-between text-[10px]">
                                      <span className="bg-violet-100 dark:bg-violet-900/30 text-violet-700 dark:text-violet-400 px-2 py-0.5 rounded font-semibold">
                                        {t.assignedClass}
                                      </span>
                                      <div className="flex items-center gap-1 text-zinc-500">
                                        <span className="text-zinc-400">Hidden for Security</span>
                                      </div>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <div className="text-xs text-zinc-500 italic">No teachers enrolled in this school yet.</div>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                ))
              )}
            </tbody>
          </table>
        </div>
      </main>

      {/* Safe Term Switch Confirmation Modal */}
      {pendingTermSwitch && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
          onClick={() => !switchingTerm && setPendingTermSwitch(null)}
        >
          <div
            className="w-full max-w-md bg-white dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800 shadow-2xl p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-xl bg-violet-100 dark:bg-violet-950/60 text-violet-600 dark:text-violet-400 shrink-0">
                <Archive className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-zinc-900 dark:text-white">
                  Switch {pendingTermSwitch.inst.schoolName} to {pendingTermSwitch.newTerm}?
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                  Academic Year: <strong>{pendingTermSwitch.inst.academicYear || '2026/2027'}</strong> ({pendingTermSwitch.oldTerm} → {pendingTermSwitch.newTerm})
                </p>
              </div>
            </div>

            <div className="rounded-xl bg-zinc-50 dark:bg-zinc-950/60 border border-zinc-200 dark:border-zinc-800 p-3.5 text-xs text-zinc-600 dark:text-zinc-300 space-y-1.5">
              <p className="font-semibold text-zinc-800 dark:text-zinc-100">What happens automatically (Zero Data Loss):</p>
              <ul className="list-disc list-inside space-y-1 text-[11px] leading-relaxed">
                <li><strong>{pendingTermSwitch.oldTerm}</strong> marks, rosters, dates &amp; active subjects are archived safely (never overwriting populated archives with empty data).</li>
                <li>Class rosters (learner names, permanent IDs, DOB &amp; parent phone numbers) are carried forward into <strong>{pendingTermSwitch.newTerm}</strong> for any class whose {pendingTermSwitch.newTerm} roster is empty, with fresh empty gradebooks &amp; attendance.</li>
                <li>If a class already has <strong>{pendingTermSwitch.newTerm}</strong> records, they are kept untouched.</li>
                <li>Headteacher &amp; Teacher portals switch immediately to <strong>{pendingTermSwitch.newTerm}</strong>.</li>
              </ul>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={switchingTerm}
                onClick={() => setPendingTermSwitch(null)}
                className="px-4 py-2 rounded-lg text-xs font-semibold border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={switchingTerm}
                onClick={executeInstitutionTermSwitch}
                className="px-4 py-2 rounded-lg text-xs font-bold bg-violet-600 hover:bg-violet-700 text-white shadow-sm disabled:opacity-50"
              >
                {switchingTerm ? 'Switching Term...' : `Confirm Switch to ${pendingTermSwitch.newTerm}`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Safe End-of-Year Rollover & Live Auto-Promotion Preview Modal */}
      {pendingYearRollover && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => !rollingOverYear && setPendingYearRollover(null)}
        >
          <div
            className="w-full sm:max-w-2xl modal-max-h-tall overflow-y-auto bg-white dark:bg-zinc-900 rounded-t-2xl sm:rounded-2xl border border-zinc-200 dark:border-zinc-800 shadow-2xl p-5 sm:p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="p-2 rounded-xl bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 shrink-0">
                  <Archive className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-bold text-zinc-900 dark:text-white">
                    End-of-Year Rollover — {pendingYearRollover.inst.schoolName}
                  </h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                    Current Year: <strong>{pendingYearRollover.inst.academicYear || '2026/2027'}</strong> · Active Term: <strong>{pendingYearRollover.inst.activeTerm || 'Term 1'}</strong>
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={rollingOverYear}
                onClick={() => setPendingYearRollover(null)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-40"
                aria-label="Close rollover modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {pendingYearRollover.inst.activeTerm !== 'Term 3' && (
              <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700/70 p-3 text-xs text-amber-900 dark:text-amber-200 space-y-2">
                <div className="flex items-center gap-1.5 font-bold">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>Warning: This school is currently in {pendingYearRollover.inst.activeTerm}, not Term 3!</span>
                </div>
                <p className="text-[11px]">
                  End-of-Year Rollover resets Term 1–3 for a new academic year (all existing terms will be archived first). Only proceed if you intentionally want to close this academic year early.
                </p>
                <label className="flex items-center gap-2 text-[11px] font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pendingYearRollover.acknowledgeNonTerm3}
                    onChange={(e) =>
                      setPendingYearRollover((prev) => (prev ? { ...prev, acknowledgeNonTerm3: e.target.checked } : null))
                    }
                    className="rounded border-amber-400 text-amber-600"
                  />
                  <span>I understand this school is not in Term 3 and still want to roll over the academic year.</span>
                </label>
              </div>
            )}

            <div className="space-y-3.5">
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mb-1">
                  New Academic Year
                </label>
                <input
                  type="text"
                  value={pendingYearRollover.nextAcademicYear}
                  onChange={(e) =>
                    setPendingYearRollover((prev) => (prev ? { ...prev, nextAcademicYear: e.target.value } : null))
                  }
                  placeholder="e.g. 2027/2028"
                  className="select-text w-full bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 rounded-lg px-3 py-2 text-xs font-semibold"
                />
              </div>

              {/* Policy Picker: GES Wholesale (Default) vs Pass-Mark Cutoff vs Start Fresh */}
              <div className="space-y-2">
                <label className="block text-[10px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  Promotion Policy &amp; Next Year Roster Setup
                </label>

                <label className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer text-xs transition-colors ${
                  pendingYearRollover.promoteLearners && pendingYearRollover.policy === PROMOTION_POLICIES.GES_WHOLESALE
                    ? 'border-emerald-500 bg-emerald-50/60 dark:bg-emerald-950/25'
                    : 'border-zinc-200 dark:border-zinc-800 hover:border-zinc-300 dark:hover:border-zinc-700'
                }`}>
                  <input
                    type="radio"
                    name="rolloverMode"
                    checked={pendingYearRollover.promoteLearners && pendingYearRollover.policy === PROMOTION_POLICIES.GES_WHOLESALE}
                    onChange={() =>
                      setPendingYearRollover((prev) =>
                        prev ? { ...prev, promoteLearners: true, policy: PROMOTION_POLICIES.GES_WHOLESALE } : null
                      )
                    }
                    className="mt-0.5 text-emerald-600"
                  />
                  <div>
                    <div className="font-bold text-zinc-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                      <span>GES Wholesale + Teacher Repeats Only</span>
                      <span className="px-1.5 py-0.5 rounded text-[9px] font-extrabold uppercase bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300">
                        Recommended
                      </span>
                    </div>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                      Promotes all learners to the next class (and graduates Basic 9), keeping ONLY learners explicitly marked Repeat on their Term 3 Report Card or Promotion Sheet. Repeated learners stay tagged so the Headteacher can promote them later anytime.
                    </p>
                  </div>
                </label>

                <label className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer text-xs transition-colors ${
                  pendingYearRollover.promoteLearners && pendingYearRollover.policy === PROMOTION_POLICIES.THRESHOLD
                    ? 'border-indigo-500 bg-indigo-50/60 dark:bg-indigo-950/25'
                    : 'border-zinc-200 dark:border-zinc-800 hover:border-zinc-300 dark:hover:border-zinc-700'
                }`}>
                  <input
                    type="radio"
                    name="rolloverMode"
                    checked={pendingYearRollover.promoteLearners && pendingYearRollover.policy === PROMOTION_POLICIES.THRESHOLD}
                    onChange={() =>
                      setPendingYearRollover((prev) =>
                        prev ? { ...prev, promoteLearners: true, policy: PROMOTION_POLICIES.THRESHOLD } : null
                      )
                    }
                    className="mt-0.5 text-indigo-600"
                  />
                  <div className="flex-1">
                    <div className="font-bold text-zinc-900 dark:text-white">
                      Pass-Mark Cutoff + Teacher Overrides
                    </div>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                      Retains learners whose cumulative annual average is below the cutoff (Basic 9 still graduates to BECE) while honoring all manual teacher overrides.
                    </p>
                    {pendingYearRollover.promoteLearners && pendingYearRollover.policy === PROMOTION_POLICIES.THRESHOLD && (
                      <div className="flex items-center gap-1.5 mt-2">
                        <span className="text-[10px] font-bold uppercase text-zinc-500">Pass Mark:</span>
                        {[50, 45, 40].map((cutoff) => (
                          <button
                            key={cutoff}
                            type="button"
                            onClick={(e) => {
                              e.preventDefault();
                              setPendingYearRollover((prev) => (prev ? { ...prev, threshold: cutoff } : null));
                            }}
                            className={`px-2 py-0.5 rounded-md text-[11px] font-bold border transition-colors ${
                              pendingYearRollover.threshold === cutoff
                                ? 'bg-indigo-600 text-white border-indigo-600'
                                : 'bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 border-zinc-200 dark:border-zinc-700'
                            }`}
                          >
                            {cutoff}%
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </label>

                <label className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer text-xs transition-colors ${
                  !pendingYearRollover.promoteLearners
                    ? 'border-zinc-400 bg-zinc-50 dark:bg-zinc-950/60'
                    : 'border-zinc-200 dark:border-zinc-800 hover:border-zinc-300 dark:hover:border-zinc-700'
                }`}>
                  <input
                    type="radio"
                    name="rolloverMode"
                    checked={!pendingYearRollover.promoteLearners}
                    onChange={() =>
                      setPendingYearRollover((prev) => (prev ? { ...prev, promoteLearners: false } : null))
                    }
                    className="mt-0.5"
                  />
                  <div>
                    <div className="font-bold text-zinc-900 dark:text-white">
                      Start Fresh (Empty Rosters)
                    </div>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                      Archives Term 1, Term 2 &amp; Term 3, then resets all classes to empty Term 1 rosters.
                    </p>
                  </div>
                </label>
              </div>

              {/* Live Pre-Rollover Routing Preview */}
              {pendingYearRollover.promoteLearners && (
                <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-950/50 p-3.5 space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-600 dark:text-zinc-300">
                      Live Pre-Rollover Preview
                    </span>
                    {rolloverPreviewPlan && (
                      <div className="flex items-center flex-wrap gap-1.5 text-[11px] font-bold tabular-nums">
                        <span className="px-2 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300">
                          Promoting: {rolloverPreviewPlan.summary.promotedCount}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300">
                          Repeating: {rolloverPreviewPlan.summary.repeatedCount}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-sky-100 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300">
                          Graduating / External: {rolloverPreviewPlan.summary.graduatedCount + rolloverPreviewPlan.summary.unmatchedTransitionCount}
                        </span>
                      </div>
                    )}
                  </div>

                  {pendingYearRollover.previewLoading ? (
                    <div className="py-6 flex items-center justify-center gap-2 text-xs text-zinc-500">
                      <Loader2 className="w-4 h-4 animate-spin text-violet-500" />
                      <span>Calculating exact class-by-class promotion preview...</span>
                    </div>
                  ) : pendingYearRollover.previewError ? (
                    <div className="text-xs text-rose-600 dark:text-rose-400 font-medium">
                      {pendingYearRollover.previewError}
                    </div>
                  ) : !rolloverPreviewPlan || rolloverPreviewPlan.perClassPlan.length === 0 ? (
                    <div className="text-xs text-zinc-500 italic py-2">
                      No active class documents found for this institution yet.
                    </div>
                  ) : (
                    <>
                      {rolloverPreviewPlan.summary.duplicateDestinationWarnings > 0 && (
                        <div className="rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 px-3 py-2 text-[11px] text-amber-900 dark:text-amber-200 flex items-start gap-2">
                          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <span>
                            Duplicate destination class name detected. Please confirm or pick the exact target class teacher below before executing rollover.
                          </span>
                        </div>
                      )}

                      <div className="max-h-56 overflow-y-auto border border-zinc-200 dark:border-zinc-800 rounded-lg bg-white dark:bg-zinc-900">
                        <table className="w-full text-[11px] text-left">
                          <thead className="sticky top-0 bg-zinc-100 dark:bg-zinc-800/90 text-zinc-500 dark:text-zinc-400 uppercase font-bold">
                            <tr>
                              <th className="px-2.5 py-1.5">Current Class</th>
                              <th className="px-2 py-1.5">Promotes Into (Target Teacher)</th>
                              <th className="px-2.5 py-1.5 text-right">Breakdown</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                            {rolloverPreviewPlan.perClassPlan.map((row) => (
                              <tr key={row.sourceUid} className="align-middle">
                                <td className="px-2.5 py-2">
                                  <div className="font-bold text-zinc-900 dark:text-zinc-100">
                                    {row.sourceClass}{' '}
                                    <span className="text-zinc-400 font-normal">({row.totalCount})</span>
                                  </div>
                                  <div className="text-[10px] text-zinc-400 truncate max-w-[140px]">
                                    {row.sourceTeacherName || 'Class Teacher'}
                                  </div>
                                </td>
                                <td className="px-2 py-2">
                                  <select
                                    value={
                                      Object.prototype.hasOwnProperty.call(
                                        pendingYearRollover.customDestinationByUid || {},
                                        row.sourceUid
                                      )
                                        ? pendingYearRollover.customDestinationByUid[row.sourceUid]
                                        : row.targetUid || ''
                                    }
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setPendingYearRollover((prev) =>
                                        prev
                                          ? {
                                              ...prev,
                                              customDestinationByUid: {
                                                ...(prev.customDestinationByUid || {}),
                                                [row.sourceUid]: val,
                                              },
                                            }
                                          : null
                                      );
                                    }}
                                    className={`w-full rounded-md px-2 py-1 text-[11px] font-semibold border outline-none bg-zinc-50 dark:bg-zinc-950 ${
                                      row.duplicateTargetWarning
                                        ? 'border-amber-400 text-amber-800 dark:text-amber-300'
                                        : 'border-zinc-200 dark:border-zinc-700 text-zinc-800 dark:text-zinc-200'
                                    }`}
                                  >
                                    <option value="">
                                      {row.graduatedCount > 0 && row.promotedCount === 0
                                        ? 'Completed / BECE (Archive)'
                                        : 'Archive / External Next School'}
                                    </option>
                                    {(pendingYearRollover.rawClassRecords || [])
                                      .filter((cls) => cls.uid !== row.sourceUid)
                                      .map((cls) => (
                                        <option key={cls.uid} value={cls.uid}>
                                          {cls.assignedClass} — {cls.teacherName || 'Teacher'}
                                        </option>
                                      ))}
                                  </select>
                                </td>
                                <td className="px-2.5 py-2 text-right whitespace-nowrap tabular-nums">
                                  <div className="inline-flex flex-wrap justify-end gap-1">
                                    {row.promotedCount > 0 && (
                                      <span className="px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 font-bold">
                                        {row.promotedCount} Move
                                      </span>
                                    )}
                                    {row.repeatedCount > 0 && (
                                      <span
                                        title={
                                          row.repeatedNames?.length
                                            ? `Repeating: ${row.repeatedNames.join(', ')}`
                                            : 'Repeating'
                                        }
                                        className="px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 font-bold cursor-help"
                                      >
                                        {row.repeatedCount} Repeat
                                      </span>
                                    )}
                                    {(row.graduatedCount + row.unmatchedCount) > 0 && (
                                      <span className="px-1.5 py-0.5 rounded bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 font-bold">
                                        {row.graduatedCount + row.unmatchedCount}{' '}
                                        {row.graduatedCount > 0 ? 'BECE' : 'Archive'}
                                      </span>
                                    )}
                                    {row.totalCount === 0 && (
                                      <span className="text-zinc-400">Empty</span>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </>
                  )}
                </div>
              )}

              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mb-1">
                  Type CONFIRM to execute rollover
                </label>
                <input
                  type="text"
                  value={pendingYearRollover.confirmText}
                  onChange={(e) =>
                    setPendingYearRollover((prev) => (prev ? { ...prev, confirmText: e.target.value } : null))
                  }
                  placeholder="CONFIRM"
                  className="select-text w-full bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 rounded-lg px-3 py-2 text-xs font-mono font-bold tracking-wider"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-zinc-200 dark:border-zinc-800">
              <button
                type="button"
                disabled={rollingOverYear}
                onClick={() => setPendingYearRollover(null)}
                className="px-4 py-2 rounded-lg text-xs font-semibold border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  rollingOverYear ||
                  (pendingYearRollover.promoteLearners && pendingYearRollover.previewLoading) ||
                  pendingYearRollover.confirmText !== 'CONFIRM' ||
                  !pendingYearRollover.nextAcademicYear.trim() ||
                  (pendingYearRollover.inst.activeTerm !== 'Term 3' && !pendingYearRollover.acknowledgeNonTerm3)
                }
                onClick={executeEndOfYearRollover}
                className="px-4 py-2 rounded-lg text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white shadow-sm disabled:opacity-40"
              >
                {rollingOverYear ? 'Rolling Over...' : `Roll Over to ${pendingYearRollover.nextAcademicYear || 'New Year'}`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Per-School SMS API Key & Package Modal */}
      {smsModalInst && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto"
          onClick={() => setSmsModalInst(null)}
        >
          <div
            className="w-full max-w-2xl bg-white dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800 shadow-2xl p-6 my-8"
            onClick={(e) => e.stopPropagation()}
          >
            <SchoolSmsConfigPanel
              institution={smsModalInst}
              canManagePackage={true}
              onClose={() => setSmsModalInst(null)}
              onSaved={(updatedPayload) => {
                setInstitutions((prev) =>
                  prev.map((item) =>
                    item.id === smsModalInst.id ? { ...item, ...updatedPayload } : item
                  )
                );
                setSmsModalInst((prev) => (prev ? { ...prev, ...updatedPayload } : null));
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
