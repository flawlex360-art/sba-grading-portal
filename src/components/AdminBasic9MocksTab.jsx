import React, { useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  GraduationCap,
  KeyRound,
  Loader2,
  ShieldCheck,
  Trash2,
  UserPlus,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import toast from 'react-hot-toast';
import {
  createTeacherUser,
  db,
  deleteTeacherAccount,
  resetTeacherPassword,
} from '../utils/firebase';
import {
  BECE_MOCK_PORTAL_TYPE,
  BECE_MOCK_ROLE,
  createInitialMockPortalData,
  isBasic9ClassName,
  syncCandidatesFromBs9Rosters,
} from '../utils/beceMockEngine';
import Basic9MockPortal from './Basic9MockPortal';

export default function AdminBasic9MocksTab({
  mockAccount = null,
  teachers = [],
  institution = null,
  adminUser = null,
  fetchTeachersList,
  onInstitutionUpdate,
}) {
  const [coordinatorName, setCoordinatorName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [district, setDistrict] = useState(institution?.district || '');
  const [creating, setCreating] = useState(false);

  const [showPass, setShowPass] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [newPass, setNewPass] = useState('');
  const [resetting, setResetting] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const handleCreateMockLogin = async (e) => {
    e.preventDefault();
    if (!institution?.id) {
      toast.error('No active school institution found. Please re-login.');
      return;
    }
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password || password.length < 6) {
      toast.error('Please enter a valid email address and a password of at least 6 characters.');
      return;
    }

    setCreating(true);
    try {
      const finalName = coordinatorName.trim() || 'Basic 9 Mock Coordinator';
      const mockUid = await createTeacherUser(cleanEmail, password, {
        displayName: finalName,
        institutionId: institution.id,
      });

      // Auto-pull existing BS. 9 / BS. 9A / BS. 9B candidates so the portal starts ready immediately
      let initialCandidates = [];
      try {
        const bs9Classes = (teachers || []).filter(
          (t) =>
            t.uid &&
            t.role !== 'subject_teacher' &&
            t.role !== BECE_MOCK_ROLE &&
            isBasic9ClassName(t.assignedClass)
        );
        const incoming = [];
        for (const t of bs9Classes) {
          const sSnap = await getDoc(doc(db, 'schools', t.uid));
          if (!sSnap.exists()) continue;
          const sData = sSnap.data();
          const activeTerm = sData.activeTerm || institution.activeTerm || 'Term 1';
          const roster = sData.terms?.[activeTerm]?.students || sData.terms?.['Term 1']?.students || [];
          roster.forEach((stu) => {
            if (stu?.name && String(stu.name).trim()) {
              incoming.push({ ...stu, sourceClass: t.assignedClass });
            }
          });
        }
        if (incoming.length > 0) {
          initialCandidates = syncCandidatesFromBs9Rosters([], incoming).candidates;
        }
      } catch (syncErr) {
        console.warn('Optional initial BS. 9 sync skipped:', syncErr);
      }

      // 1. Save special Basic 9 Mock Coordinator profile in teachers/{mockUid}
      await setDoc(doc(db, 'teachers', mockUid), {
        name: finalName,
        email: cleanEmail,
        authPass: password,
        role: BECE_MOCK_ROLE,
        portalType: BECE_MOCK_PORTAL_TYPE,
        assignedClass: 'Basic 9 Mock',
        level: 'JHS',
        institutionId: institution.id,
        createdDate: new Date().toISOString(),
      });

      // 2. Initialize isolated Basic 9 Mock Portal document in schools/{mockUid}
      const initialDoc = createInitialMockPortalData({
        coordinatorName: finalName,
        schoolName: institution.schoolName || '',
        district: district.trim() || institution.district || '',
        academicYear: institution.academicYear || '2026/2027',
        institutionId: institution.id,
        headTeacherName: institution.headTeacherName || '',
        candidates: initialCandidates,
      });
      await setDoc(doc(db, 'schools', mockUid), initialDoc);

      toast.success(
        initialCandidates.length > 0
          ? `Basic 9 Mock Login created & synced ${initialCandidates.length} Basic 9 candidates!`
          : 'Basic 9 Mock Login created successfully!'
      );
      setCoordinatorName('');
      setEmail('');
      setPassword('');
      if (typeof fetchTeachersList === 'function') {
        await fetchTeachersList();
      }
    } catch (err) {
      console.error('Failed to create Basic 9 Mock login:', err);
      toast.error(err?.message || 'Failed to create Basic 9 Mock login.');
    } finally {
      setCreating(false);
    }
  };

  const handleResetPassword = async (e) => {
    e.preventDefault();
    if (!mockAccount?.uid) return;
    if (!newPass || newPass.length < 6) {
      toast.error('New password must be at least 6 characters.');
      return;
    }
    setResetting(true);
    try {
      await resetTeacherPassword(
        mockAccount.uid,
        newPass,
        institution?.id || '',
        {
          email: mockAccount.email || '',
          oldPassword: mockAccount.authPass || '',
        }
      );
      await updateDoc(doc(db, 'teachers', mockAccount.uid), { authPass: newPass });
      toast.success('Basic 9 Mock login password updated!');
      setNewPass('');
      setResetOpen(false);
      if (typeof fetchTeachersList === 'function') await fetchTeachersList();
    } catch (err) {
      console.error('Reset mock password failed:', err);
      toast.error(err?.message || 'Could not update password.');
    } finally {
      setResetting(false);
    }
  };

  const handleDeleteMockAccount = async () => {
    if (!mockAccount?.uid) return;
    if (
      !window.confirm(
        `Permanently remove the Basic 9 Mock login (${mockAccount.email}) and its active mock workspace? Make sure you have archived any finished year first.`
      )
    ) {
      return;
    }
    setDeleting(true);
    try {
      await deleteTeacherAccount(mockAccount.email || '', mockAccount.authPass || '', {
        targetUid: mockAccount.uid,
        institutionId: institution?.id || '',
      });
      // Delete schools/{uid} BEFORE teachers/{uid} so tenant rules can still verify ownership
      await deleteDoc(doc(db, 'schools', mockAccount.uid)).catch(() => {});
      await deleteDoc(doc(db, 'teachers', mockAccount.uid));
      toast.success('Basic 9 Mock login removed cleanly.');
      if (typeof fetchTeachersList === 'function') await fetchTeachersList();
    } catch (err) {
      console.error('Delete mock account failed:', err);
      toast.error(err?.message || 'Could not delete Basic 9 Mock login.');
    } finally {
      setDeleting(false);
    }
  };

  const copyText = (val, label) => {
    if (!val) return;
    navigator.clipboard?.writeText(val).then(() => toast.success(`${label} copied`));
  };

  if (!mockAccount) {
    return (
      <div className="max-w-2xl mx-auto space-y-5">
        <div className="glass-card p-6 border border-zinc-200 dark:border-zinc-800 space-y-5">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 flex items-center justify-center shrink-0">
              <GraduationCap className="w-6 h-6 text-indigo-600 dark:text-indigo-400" />
            </div>
            <div>
              <h2 className="text-base font-black text-zinc-900 dark:text-white">
                Set Up Special Basic 9 BECE Mock Login
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 leading-relaxed">
                Create a dedicated Basic 9 Mock Coordinator login for your Basic 9 Class Teacher. Mock scores, WAEC Index Numbers, BECE Aggregate (6–30) Pass Rate analytics, Master Aggregate Broadsheets, and Mock Report Cards stay cleanly separated from termly SBA records — and both you (Headmaster) and the Basic 9 Class Teacher can access it anytime.
              </p>
            </div>
          </div>

          <form onSubmit={handleCreateMockLogin} className="space-y-4 pt-2 border-t border-zinc-200 dark:border-zinc-800">
            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-[11px] font-bold uppercase text-zinc-500 mb-1">
                  Basic 9 Coordinator / Class Teacher Name
                </label>
                <input
                  type="text"
                  value={coordinatorName}
                  onChange={(e) => setCoordinatorName(e.target.value)}
                  placeholder="e.g. Mr. Ayitey Frank"
                  className="w-full px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090b] text-sm font-medium"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase text-zinc-500 mb-1">
                  Municipal / District Directorate
                </label>
                <input
                  type="text"
                  value={district}
                  onChange={(e) => setDistrict(e.target.value)}
                  placeholder="e.g. Kpando Municipal Education Directorate"
                  className="w-full px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090b] text-sm font-medium"
                />
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-[11px] font-bold uppercase text-zinc-500 mb-1">
                  Special Basic 9 Mock Login Email *
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="basic9mock@yourschool.com"
                  className="w-full px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090b] text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase text-zinc-500 mb-1">
                  Login Password (min 6 chars) *
                </label>
                <input
                  type="text"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Create a secure password"
                  className="w-full px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090b] text-sm font-mono"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={creating}
              className="w-full py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-2 shadow-sm transition-all"
            >
              {creating ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />}
              {creating ? 'Creating Special Basic 9 Mock Portal...' : 'Create Basic 9 Mock Login & Activate Portal'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Compact Special Login Management Banner */}
      <div className="glass-card p-4 border border-indigo-200/80 dark:border-indigo-900/50 bg-indigo-50/30 dark:bg-indigo-950/15">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-indigo-600 text-white flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-black text-zinc-900 dark:text-white">
                  Basic 9 BECE Mock Login Active
                </span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                  <CheckCircle2 className="w-3 h-3" />
                  Headmaster + Basic 9 Class Teacher Access
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-zinc-600 dark:text-zinc-400 mt-1">
                <span>
                  Coordinator: <strong className="text-zinc-900 dark:text-zinc-100">{mockAccount.name}</strong>
                </span>
                <span className="inline-flex items-center gap-1 font-mono">
                  Email: <strong>{mockAccount.email}</strong>
                  <button
                    type="button"
                    onClick={() => copyText(mockAccount.email, 'Mock login email')}
                    className="p-0.5 text-zinc-400 hover:text-indigo-600"
                    title="Copy email"
                  >
                    <Copy className="w-3 h-3" />
                  </button>
                </span>
                {mockAccount.authPass && (
                  <span className="inline-flex items-center gap-1 font-mono">
                    Pass: <strong>{showPass ? mockAccount.authPass : '••••••••'}</strong>
                    <button
                      type="button"
                      onClick={() => setShowPass((p) => !p)}
                      className="p-0.5 text-zinc-400 hover:text-indigo-600"
                    >
                      {showPass ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => copyText(mockAccount.authPass, 'Password')}
                      className="p-0.5 text-zinc-400 hover:text-indigo-600"
                      title="Copy password"
                    >
                      <Copy className="w-3 h-3" />
                    </button>
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setResetOpen((o) => !o)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-bold text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50"
            >
              <KeyRound className="w-3.5 h-3.5" />
              Reset Password
            </button>
            <button
              type="button"
              disabled={deleting}
              onClick={handleDeleteMockAccount}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 text-xs font-bold text-rose-700 dark:text-rose-300 hover:bg-rose-100 disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Revoke Login
            </button>
          </div>
        </div>

        {resetOpen && (
          <form onSubmit={handleResetPassword} className="mt-3 pt-3 border-t border-indigo-200/70 dark:border-indigo-900/50 flex flex-wrap items-center gap-2">
            <input
              type="text"
              minLength={6}
              value={newPass}
              onChange={(e) => setNewPass(e.target.value)}
              placeholder="Enter new password (min 6 chars)"
              className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#09090b] text-xs font-mono"
            />
            <button
              type="submit"
              disabled={resetting}
              className="px-3.5 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-bold disabled:opacity-50"
            >
              {resetting ? 'Updating...' : 'Save New Password'}
            </button>
          </form>
        )}
      </div>

      {/* Embedded Full Basic 9 Mock Portal Workspace for Headmaster */}
      <Basic9MockPortal
        mockDocUid={mockAccount.uid}
        institution={institution}
        currentUser={adminUser}
        embedded={true}
        canDeleteMock={true}
        onInstitutionUpdate={onInstitutionUpdate}
      />
    </div>
  );
}
