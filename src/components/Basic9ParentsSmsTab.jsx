import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardList,
  History,
  Link2,
  Loader2,
  MessageSquare,
  Package,
  Phone,
  Search,
  Send,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { Timestamp, doc, setDoc } from 'firebase/firestore';
import toast from 'react-hot-toast';
import { db } from '../utils/firebase';
import { buildBeceMockParentSnapshot } from '../utils/beceMockEngine';
import {
  BECE_MOCK_SMS_TEMPLATES,
  DEFAULT_MNOTIFY_SENDER_ID,
  calculateSmsUnits,
  checkSmsServerStatus,
  dispatchParentSmsBatch,
  formatSmsName,
  getSchoolSmsPackageSummary,
  interpolateSmsTemplate,
  isValidGhanaPhone,
  normalizeSmsSenderId,
  parsePastedParentContacts,
  sendSingleTestSms,
} from '../utils/smsService';
import {
  DEFAULT_TIMES_OPEN,
  PARENT_REPORTS_COLLECTION,
  PARENT_REPORT_TTL_DAYS,
  buildParentReportUrl,
  generateReportToken,
  getParentReportDocId,
} from '../utils/parentReportHelpers';
import {
  appendSmsLogInDoc,
  deleteParentReportsInDoc,
  recordInstitutionSmsUsageTransaction,
} from '../utils/schoolDataHandlers';

const MOCK_SMS_TOKEN_CHIPS = [
  '{parent_name}',
  '{student_first_name}',
  '{student_name}',
  '{mock_name}',
  '{aggregate}',
  '{standing}',
  '{position}',
  '{report_link}',
  '{attendance}',
  '{reopening_date}',
  '{school_name}',
];

function findMockCoreScore(subjectsObj, pattern) {
  if (!subjectsObj || typeof subjectsObj !== 'object') return undefined;
  const match = Object.values(subjectsObj).find(
    (s) => s && pattern.test(`${s.name || ''} ${s.key || ''}`)
  );
  if (!match || !match.isEntered || match.score === null || match.score === undefined) {
    return undefined;
  }
  return Math.round(Number(match.score) * 10) / 10;
}

export default function Basic9ParentsSmsTab({
  mockDocUid,
  portalData,
  activeMock,
  analysis,
  institution = null,
  onCandidateFieldEdit,
  onBulkUpdateCandidates,
  onSmsLogsUpdate,
  onActiveLinksUpdate,
  onInstitutionUpdate,
}) {
  const [subTab, setSubTab] = useState('compose'); // 'compose' | 'contacts' | 'history'
  const [selectedTemplateId, setSelectedTemplateId] = useState(BECE_MOCK_SMS_TEMPLATES[0].id);
  const [smsTemplate, setSmsTemplate] = useState(BECE_MOCK_SMS_TEMPLATES[0].body);
  const [selectedSns, setSelectedSns] = useState([]);
  const [previewSn, setPreviewSn] = useState(null);
  const [recipientSearch, setRecipientSearch] = useState('');
  const [contactSearch, setContactSearch] = useState('');
  const [contactFilter, setContactFilter] = useState('ALL'); // 'ALL' | 'VALID' | 'MISSING'

  // Paste contacts modal
  const [pasteModalOpen, setPasteModalOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteFillMode, setPasteFillMode] = useState('missing'); // 'missing' | 'all'

  // Server check, test SMS, confirmation modal & dispatch state
  const [serverStatus, setServerStatus] = useState(null);
  const [isSendingSms, setIsSendingSms] = useState(false);
  const [confirmModalOpen, setConfirmModalOpen] = useState(false);
  const [testPhone, setTestPhone] = useState('');
  const [isSendingTest, setIsSendingTest] = useState(false);

  const schoolSmsSummary = useMemo(
    () => (institution?.id ? getSchoolSmsPackageSummary(institution) : null),
    [institution]
  );

  useEffect(() => {
    let active = true;
    checkSmsServerStatus(institution?.id || '').then((status) => {
      if (active && status) setServerStatus(status);
    });
    return () => {
      active = false;
    };
  }, [institution?.id]);

  // Enrich candidates with score metrics & valid-phone flags
  const enrichedCandidates = useMemo(() => {
    const ranked = Array.isArray(analysis?.rankedCandidates) ? analysis.rankedCandidates : [];
    return ranked.map((c) => {
      const standingClean =
        c.gesStanding === 'Needs Intervention' ? 'Needs Support' : c.gesStanding || '-';
      return {
        ...c,
        hasValidPhone: isValidGhanaPhone(c.parentPhone),
        standingSms: standingClean,
        overallTotal: c.isSat ? c.totalScore : '-',
        averageScore: c.isSat ? c.meanAverage : '-',
        aggregateSms: c.aggregate !== null && c.aggregate !== undefined ? String(c.aggregate) : '-',
        overallRank: c.position || '-',
        englishScore: findMockCoreScore(c.subjects, /\benglish\b|^eng/i),
        mathsScore: findMockCoreScore(c.subjects, /\bmath/i),
        scienceScore: findMockCoreScore(c.subjects, /\bscience\b/i),
      };
    });
  }, [analysis?.rankedCandidates]);

  const validRecipients = useMemo(
    () => enrichedCandidates.filter((c) => c.hasValidPhone),
    [enrichedCandidates]
  );

  const missingRecipients = useMemo(
    () => enrichedCandidates.filter((c) => !c.hasValidPhone),
    [enrichedCandidates]
  );

  // Keep selectedSns and previewSn synchronized with valid candidates
  useEffect(() => {
    const validSnSet = new Set(validRecipients.map((c) => c.sn));
    setSelectedSns((prev) => {
      if (prev.length === 0) return validRecipients.map((c) => c.sn);
      const kept = prev.filter((sn) => validSnSet.has(sn));
      return kept;
    });
    setPreviewSn((prev) =>
      prev && enrichedCandidates.some((c) => c.sn === prev)
        ? prev
        : validRecipients[0]?.sn ?? enrichedCandidates[0]?.sn ?? null
    );
  }, [validRecipients, enrichedCandidates]);

  const activeSenderId = normalizeSmsSenderId(
    schoolSmsSummary?.senderId || serverStatus?.senderId || DEFAULT_MNOTIFY_SENDER_ID
  );

  const isGatewayReady = Boolean(schoolSmsSummary?.isGatewayReady || serverStatus?.configured);

  const liveGatewayConfig = useMemo(() => {
    const isLocalVite =
      typeof window !== 'undefined' &&
      ['localhost', '127.0.0.1'].includes(window.location.hostname);
    return {
      provider: 'mnotify',
      senderId: activeSenderId,
      institutionId: institution?.id || '',
      apiKey: isLocalVite ? schoolSmsSummary?.apiKey || '' : '',
    };
  }, [activeSenderId, institution?.id, schoolSmsSummary?.apiKey]);

  const mockMetadataContext = useMemo(
    () => ({
      ...(portalData?.metadata || {}),
      classLevel: 'Basic 9',
      mockName: activeMock?.title || 'MOCK 1',
      timesOpen: activeMock?.timesOpen || DEFAULT_TIMES_OPEN,
      nextTermBegins: activeMock?.nextMockDate || '',
      schoolName: institution?.schoolName || portalData?.metadata?.schoolName || 'Our School',
    }),
    [portalData?.metadata, activeMock, institution?.schoolName]
  );

  const renderMessageForCandidate = (cand, linkValue = '') => {
    if (!cand) return smsTemplate;
    return interpolateSmsTemplate(smsTemplate, {
      parentName: cand.parentName,
      studentName: cand.name,
      className: 'Basic 9',
      term: activeMock?.title || 'MOCK 1',
      mockName: activeMock?.title || 'MOCK 1',
      totalScore: cand.overallTotal,
      average: cand.averageScore,
      aggregate: cand.aggregateSms,
      standing: cand.standingSms,
      position: cand.overallRank,
      englishScore: cand.englishScore,
      mathsScore: cand.mathsScore,
      scienceScore: cand.scienceScore,
      attendance: cand.attendance,
      timesOpen: activeMock?.timesOpen || DEFAULT_TIMES_OPEN,
      conduct: cand.conduct,
      remark: cand.remarks,
      reopeningDate: activeMock?.nextMockDate || '',
      reportLink: linkValue || buildParentReportUrl('m8x4k2pqab'),
      schoolName: mockMetadataContext.schoolName,
    });
  };

  const selectedTargets = useMemo(
    () => validRecipients.filter((c) => selectedSns.includes(c.sn)),
    [validRecipients, selectedSns]
  );

  const previewCandidate = useMemo(
    () =>
      enrichedCandidates.find((c) => c.sn === previewSn) ||
      selectedTargets[0] ||
      validRecipients[0] ||
      enrichedCandidates[0] ||
      null,
    [enrichedCandidates, previewSn, selectedTargets, validRecipients]
  );

  const previewRendered = useMemo(
    () => renderMessageForCandidate(previewCandidate),
    [smsTemplate, previewCandidate, activeMock, mockMetadataContext]
  );

  const previewUnits = Math.max(1, calculateSmsUnits(previewRendered));

  const estimatedTotalCredits = useMemo(() => {
    if (!smsTemplate.trim() || selectedTargets.length === 0) return 0;
    return selectedTargets.reduce((sum, cand) => {
      const rendered = renderMessageForCandidate(cand);
      return sum + Math.max(1, calculateSmsUnits(rendered));
    }, 0);
  }, [selectedTargets, smsTemplate, activeMock, mockMetadataContext]);

  const wantsReportLink = smsTemplate.includes('{report_link}');

  // Filtered recipient list in composer
  const visibleRecipients = useMemo(() => {
    const q = recipientSearch.trim().toLowerCase();
    if (!q) return enrichedCandidates;
    return enrichedCandidates.filter((c) =>
      `${c.name || ''} ${c.parentName || ''} ${c.parentPhone || ''} ${c.indexNumber || ''}`
        .toLowerCase()
        .includes(q)
    );
  }, [enrichedCandidates, recipientSearch]);

  // Filtered contact directory rows (sorted by sn)
  const visibleContacts = useMemo(() => {
    const bySn = [...enrichedCandidates].sort((a, b) => Number(a.sn) - Number(b.sn));
    const q = contactSearch.trim().toLowerCase();
    return bySn.filter((c) => {
      if (contactFilter === 'VALID' && !c.hasValidPhone) return false;
      if (contactFilter === 'MISSING' && c.hasValidPhone) return false;
      if (q) {
        const hay = `${c.name || ''} ${c.parentName || ''} ${c.parentPhone || ''} ${c.indexNumber || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [enrichedCandidates, contactSearch, contactFilter]);

  const handleSelectTemplate = (tpl) => {
    setSelectedTemplateId(tpl.id);
    setSmsTemplate(tpl.body);
  };

  const applyAudienceGroup = (group) => {
    let matched = [];
    if (group === 'all') {
      matched = validRecipients;
    } else if (group === 'pass') {
      matched = validRecipients.filter((c) => c.isGesPass);
    } else if (group === 'near') {
      matched = validRecipients.filter((c) => c.isNearPass);
    } else if (group === 'support') {
      matched = validRecipients.filter((c) => c.isSat && !c.isGesPass);
    } else if (group === 'boys') {
      matched = validRecipients.filter((c) => c.gender === 'M');
    } else if (group === 'girls') {
      matched = validRecipients.filter((c) => c.gender === 'F');
    } else if (group === 'clear') {
      setSelectedSns([]);
      return;
    }

    setSelectedSns(matched.map((c) => c.sn));
    if (matched[0]) setPreviewSn(matched[0].sn);
    if (matched.length === 0) {
      toast('No Basic 9 parents with valid phone numbers matched that filter.');
    }
  };

  const toggleRecipient = (cand) => {
    if (!cand.hasValidPhone) {
      toast.error(`Add a valid 10-digit Ghana phone number for ${cand.name}'s parent first.`);
      return;
    }
    setPreviewSn(cand.sn);
    setSelectedSns((prev) =>
      prev.includes(cand.sn) ? prev.filter((x) => x !== cand.sn) : [...prev, cand.sn]
    );
  };

  const selectOnlyRecipient = (e, cand) => {
    e.stopPropagation();
    if (!cand.hasValidPhone) {
      toast.error(`Add a valid 10-digit Ghana phone number for ${cand.name}'s parent first.`);
      return;
    }
    setSelectedSns([cand.sn]);
    setPreviewSn(cand.sn);
  };

  const handleOpenConfirmSend = () => {
    if (selectedTargets.length === 0) {
      toast.error('Select at least one Basic 9 parent with a valid Ghana phone number.');
      return;
    }
    if (!smsTemplate.trim()) {
      toast.error('Please enter an SMS message first.');
      return;
    }
    if (!isGatewayReady) {
      toast.error('SMS gateway is not activated for this school yet. Ask your Senior Super User to activate SMS.');
      return;
    }
    if (schoolSmsSummary?.isExhausted) {
      toast.error('Your school has 0 SMS credits remaining. Ask Senior Super User to top up.');
      return;
    }
    if (
      schoolSmsSummary?.enforceQuota !== false &&
      schoolSmsSummary?.creditsRemaining < estimatedTotalCredits
    ) {
      toast.error(
        `Insufficient SMS credits: ~${estimatedTotalCredits} needed, but only ${schoolSmsSummary.creditsRemaining} left.`
      );
      return;
    }
    setConfirmModalOpen(true);
  };

  const handleConfirmSendSms = async () => {
    if (selectedTargets.length === 0 || isSendingSms) return;
    setIsSendingSms(true);
    const createdTokens = [];
    const createdTracking = [];
    try {
      const recipientsPayload = [];
      for (const cand of selectedTargets) {
        let reportLink = '';
        let reportToken = '';
        if (wantsReportLink && db && mockDocUid) {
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
          snapPayload.expireAt = Timestamp.fromMillis(snapPayload.expiresAtMs);
          await setDoc(doc(db, PARENT_REPORTS_COLLECTION, snapDocId), snapPayload);
          reportLink = buildParentReportUrl(reportToken);
          createdTokens.push(reportToken);
          createdTracking.push({
            token: reportToken,
            studentSn: cand.sn,
            studentName: cand.name,
            mockId: activeMock?.id || 'mock_1',
            createdAt: snapPayload.createdAt,
            expiresAt: snapPayload.expiresAt,
            expiresAtMs: snapPayload.expiresAtMs,
            collection: PARENT_REPORTS_COLLECTION,
          });
        }
        recipientsPayload.push({
          ...cand,
          reportToken,
          reportLink,
        });
      }

      // Single fast batch request to /api/send-sms for all selected Basic 9 parents
      const result = await dispatchParentSmsBatch({
        recipients: recipientsPayload,
        messageTemplate: smsTemplate,
        metadata: mockMetadataContext,
        viewingTerm: activeMock?.title || 'MOCK 1',
        gatewayConfig: liveGatewayConfig,
        smsPackage: schoolSmsSummary,
        institutionId: institution?.id || '',
      });

      // Track active report links or revoke unused links if any recipient failed
      const prevLinks = Array.isArray(portalData?.activeParentReportLinks)
        ? portalData.activeParentReportLinks
        : [];
      let nextLinks = [...createdTracking, ...prevLinks].slice(0, 200);
      if (createdTokens.length > 0 && db && mockDocUid) {
        const failedTokens =
          result.deliveredCount === 0
            ? createdTokens
            : (result.failures || []).map((f) => f.reportToken).filter(Boolean);
        if (failedTokens.length > 0) {
          nextLinks = await deleteParentReportsInDoc({
            db,
            targetDocId: mockDocUid,
            tokens: failedTokens,
            activeLinks: nextLinks,
          });
        } else {
          await setDoc(
            doc(db, 'schools', mockDocUid),
            { activeParentReportLinks: nextLinks },
            { merge: true }
          );
        }
        if (typeof onActiveLinksUpdate === 'function') {
          onActiveLinksUpdate(nextLinks);
        }
      }

      if (result.creditsConsumed > 0 && result.mode !== 'Simulation Mode' && institution?.id) {
        const updatedPkg = await recordInstitutionSmsUsageTransaction({
          db,
          institutionId: institution.id,
          creditsConsumed: result.creditsConsumed,
          extra: { latestMnotifyCreditLeft: result.latestMnotifyCreditLeft },
        });
        if (updatedPkg && typeof onInstitutionUpdate === 'function') {
          onInstitutionUpdate((prev) => (prev ? { ...prev, smsPackage: updatedPkg } : prev));
        }
      }

      const activeTpl = BECE_MOCK_SMS_TEMPLATES.find((t) => t.id === selectedTemplateId);
      const newLog = {
        id: `b9-sms-${Date.now()}`,
        timestamp: new Date().toLocaleString(),
        category: activeTpl ? `${activeTpl.label} (${activeMock?.title || 'Mock'})` : 'Basic 9 Broadcast',
        gateway: `${result.mode}${activeSenderId ? ` (${activeSenderId})` : ''}`,
        recipientCount: result.total,
        deliveredCount: result.deliveredCount,
        failedCount: result.failedCount || 0,
        creditsUsed: result.creditsConsumed || 0,
        sampleMessage: result.dispatches?.[0]?.message || smsTemplate,
      };
      const updatedLogs = await appendSmsLogInDoc({
        db,
        targetDocId: mockDocUid,
        prevLogs: portalData?.smsLogs || [],
        newLog,
      });
      if (typeof onSmsLogsUpdate === 'function') {
        onSmsLogsUpdate(updatedLogs);
      }

      setConfirmModalOpen(false);
      if (result.deliveredCount === 0) {
        const firstReason = result.failures?.[0]?.reason || 'Gateway rejected delivery.';
        toast.error(`SMS failed (${result.failedCount || result.total} failed): ${firstReason}`);
      } else if (result.failedCount > 0) {
        toast.success(
          `Sent ${result.deliveredCount}/${result.total} SMS (${result.failedCount} failed, ${result.creditsConsumed} credits used).`
        );
      } else {
        toast.success(
          `Sent ${result.deliveredCount} Basic 9 parent SMS successfully${result.creditsConsumed ? ` (${result.creditsConsumed} credits used)` : ''}!`
        );
      }
    } catch (err) {
      console.error('Basic 9 Parent SMS error:', err);
      toast.error(err?.message || 'Failed to send Basic 9 Parent SMS.');
    } finally {
      setIsSendingSms(false);
    }
  };

  const handleSendTestSms = async (e) => {
    e.preventDefault();
    if (!isValidGhanaPhone(testPhone)) {
      toast.error('Enter a valid 10-digit Ghana phone number (e.g., 0244123456).');
      return;
    }
    if (!isGatewayReady) {
      toast.error('SMS gateway is not activated for this school yet.');
      return;
    }
    setIsSendingTest(true);
    try {
      const res = await sendSingleTestSms({
        phone: testPhone,
        metadata: {
          ...mockMetadataContext,
          term: activeMock?.title || 'MOCK 1',
        },
        gatewayConfig: liveGatewayConfig,
        smsPackage: schoolSmsSummary,
        institutionId: institution?.id || '',
      });
      if (res.deliveredCount > 0) {
        if (res.creditsConsumed > 0 && institution?.id) {
          const updatedPkg = await recordInstitutionSmsUsageTransaction({
            db,
            institutionId: institution.id,
            creditsConsumed: res.creditsConsumed,
            extra: { latestMnotifyCreditLeft: res.latestMnotifyCreditLeft },
          });
          if (updatedPkg && typeof onInstitutionUpdate === 'function') {
            onInstitutionUpdate((prev) => (prev ? { ...prev, smsPackage: updatedPkg } : prev));
          }
        }
        toast.success(`Test SMS delivered to ${testPhone}!`);
      } else {
        toast.error(res.failures?.[0]?.reason || 'Test SMS failed to deliver.');
      }
    } catch (err) {
      toast.error(err?.message || 'Failed to send Test SMS.');
    } finally {
      setIsSendingTest(false);
    }
  };

  const parsedPasted = useMemo(() => parsePastedParentContacts(pasteText), [pasteText]);

  const handleApplyPastedContacts = () => {
    if (parsedPasted.length === 0 || typeof onBulkUpdateCandidates !== 'function') return;
    const bySn = [...enrichedCandidates].sort((a, b) => Number(a.sn) - Number(b.sn));
    const targets = pasteFillMode === 'missing' ? bySn.filter((c) => !c.hasValidPhone) : bySn;
    if (targets.length === 0) {
      toast.error('No matching candidates available to update.');
      return;
    }
    const count = Math.min(targets.length, parsedPasted.length);
    const updatesBySn = {};
    for (let i = 0; i < count; i += 1) {
      const stu = targets[i];
      const parsed = parsedPasted[i];
      updatesBySn[stu.sn] = {
        parentName: parsed.parentName || stu.parentName || '',
        parentPhone: parsed.parentPhone || stu.parentPhone || '',
      };
    }
    onBulkUpdateCandidates(updatesBySn);
    setPasteModalOpen(false);
    setPasteText('');
    toast.success(`Updated parent contacts for ${count} Basic 9 learner(s)!`);
  };

  const smsLogs = Array.isArray(portalData?.smsLogs) ? portalData.smsLogs : [];

  return (
    <div className="space-y-4">
      {/* Top Gateway & Readiness Banner */}
      <div className="glass-card p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
            <MessageSquare className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-black text-zinc-900 dark:text-white flex items-center gap-2 flex-wrap">
              Basic 9 Parents &amp; SMS Center
              {isGatewayReady ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                  <ShieldCheck className="w-3 h-3" />
                  Live SMS Ready{activeSenderId ? ` • ${activeSenderId}` : ''}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                  <AlertCircle className="w-3 h-3" />
                  SMS Gateway Not Activated
                </span>
              )}
            </h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              Send {activeMock?.title || 'Mock'} report links or general notices (PTA, Remedial Clinic, Exam &amp; Fee alerts) to Basic 9 parents.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 font-bold tabular-nums">
            <Package className="w-3.5 h-3.5 text-indigo-600" />
            {schoolSmsSummary?.creditsRemaining ?? 0} SMS Credits Left
          </span>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 font-bold tabular-nums">
            <Phone className="w-3.5 h-3.5" />
            {validRecipients.length} / {enrichedCandidates.length} Valid Numbers
          </span>
        </div>
      </div>

      {/* Sub-Navigation Pills */}
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => setSubTab('compose')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold transition-all ${
            subTab === 'compose'
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50'
          }`}
        >
          <Send className="w-3.5 h-3.5" />
          Send Reports &amp; Messages
        </button>
        <button
          type="button"
          onClick={() => setSubTab('contacts')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold transition-all ${
            subTab === 'contacts'
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50'
          }`}
        >
          <Users className="w-3.5 h-3.5" />
          Parent Contacts ({validRecipients.length}/{enrichedCandidates.length})
          {missingRecipients.length > 0 && (
            <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200">
              {missingRecipients.length} fix
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setSubTab('history')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold transition-all ${
            subTab === 'history'
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50'
          }`}
        >
          <History className="w-3.5 h-3.5" />
          Delivery History ({smsLogs.length})
        </button>
      </div>

      {/* ================================================================= */}
      {/* SUB-TAB 1: SEND REPORTS & GENERAL MESSAGES                        */}
      {/* ================================================================= */}
      {subTab === 'compose' && (
        <div className="space-y-4">
          {missingRecipients.length > 0 && (
            <div className="rounded-xl bg-amber-50 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-900/60 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-200">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>
                  <strong>{missingRecipients.length}</strong> Basic 9 learner(s) have a missing or invalid parent phone number (
                  {missingRecipients
                    .slice(0, 3)
                    .map((c) => c.name)
                    .join(', ')}
                  {missingRecipients.length > 3 ? '…' : ''}).
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setContactFilter('MISSING');
                  setSubTab('contacts');
                }}
                className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11px]"
              >
                Fix Numbers Now
              </button>
            </div>
          )}

          {/* Quick Message Templates Picker */}
          <div className="glass-card p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                1. Choose Message Type (Report Card or General Parent Message)
              </span>
              <span className="text-[11px] text-zinc-500">
                Active Mock: <strong className="text-zinc-800 dark:text-zinc-200">{activeMock?.title}</strong>
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
              {BECE_MOCK_SMS_TEMPLATES.map((tpl) => {
                const isSel = selectedTemplateId === tpl.id;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => handleSelectTemplate(tpl)}
                    className={`p-2.5 rounded-xl border text-left transition-all ${
                      isSel
                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                        : 'bg-zinc-50 dark:bg-zinc-900/60 border-zinc-200 dark:border-zinc-800 text-zinc-800 dark:text-zinc-200 hover:border-emerald-400'
                    }`}
                  >
                    <div className="text-xs font-bold leading-snug">{tpl.label}</div>
                    <div className={`text-[10px] mt-0.5 line-clamp-2 ${isSel ? 'text-emerald-100' : 'text-zinc-500'}`}>
                      {tpl.description}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Main 2-Column Composer + Recipient Picker */}
          <div className="grid lg:grid-cols-12 gap-4">
            {/* Left: Message Editor & Live Preview */}
            <div className="lg:col-span-7 glass-card p-4 space-y-3.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                  2. Compose &amp; Personalize Message
                </span>
                {wantsReportLink ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                    <Link2 className="w-3 h-3" />
                    Includes {PARENT_REPORT_TTL_DAYS}-day Mock Report Link
                  </span>
                ) : (
                  <span className="text-[10px] font-semibold text-zinc-500">
                    General notice (tap <code className="font-mono">+&#123;report_link&#125;</code> to attach report)
                  </span>
                )}
              </div>

              <textarea
                rows={4}
                value={smsTemplate}
                onChange={(e) => setSmsTemplate(e.target.value)}
                placeholder="Type your message to Basic 9 parents..."
                className="w-full p-3 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090b] text-xs sm:text-sm font-medium leading-relaxed focus:border-emerald-500 outline-none"
              />

              <div>
                <div className="text-[10px] font-bold uppercase text-zinc-400 mb-1.5">
                  Tap to insert automatic details:
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {MOCK_SMS_TOKEN_CHIPS.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => setSmsTemplate((prev) => `${prev}${prev.endsWith(' ') || !prev ? '' : ' '}${chip}`)}
                      className="px-2 py-1 rounded-md bg-zinc-100 dark:bg-zinc-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 text-[10px] font-mono font-semibold text-zinc-700 dark:text-zinc-300 border border-zinc-200/80 dark:border-zinc-700"
                    >
                      +{chip}
                    </button>
                  ))}
                </div>
              </div>

              {/* Live Preview Box */}
              <div className="p-3.5 rounded-xl bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200 dark:border-zinc-800 space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[11px] font-bold text-zinc-500">
                  <span>
                    LIVE PREVIEW ({formatSmsName(previewCandidate?.name || 'Candidate')})
                  </span>
                  <span className="font-mono text-zinc-700 dark:text-zinc-300">
                    {previewRendered.length} chars • {previewUnits} SMS unit{previewUnits === 1 ? '' : 's'}
                  </span>
                </div>
                <p className="text-xs text-zinc-800 dark:text-zinc-200 leading-relaxed whitespace-pre-wrap break-words">
                  {previewRendered || 'Your personalized SMS preview will appear here...'}
                </p>
              </div>

              {/* Primary Send Button */}
              <button
                type="button"
                disabled={isSendingSms || selectedTargets.length === 0 || !smsTemplate.trim()}
                onClick={handleOpenConfirmSend}
                className="w-full py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-2 shadow-sm transition-all"
              >
                {isSendingSms ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                {isSendingSms
                  ? 'Sending Basic 9 Parent SMS...'
                  : `Send SMS to ${selectedTargets.length} Parent${selectedTargets.length === 1 ? '' : 's'} (~${estimatedTotalCredits} credit${estimatedTotalCredits === 1 ? '' : 's'})`}
              </button>

              {/* Quick Single Test SMS Strip */}
              <form
                onSubmit={handleSendTestSms}
                className="pt-3 border-t border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center gap-2"
              >
                <span className="text-[11px] font-bold text-zinc-500 whitespace-nowrap">
                  Test SMS to yourself:
                </span>
                <input
                  type="tel"
                  value={testPhone}
                  onChange={(e) => setTestPhone(e.target.value)}
                  placeholder="024XXXXXXX"
                  className="flex-1 min-w-[140px] px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090b] text-xs font-mono"
                />
                <button
                  type="submit"
                  disabled={isSendingTest || !testPhone.trim()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-50 text-xs font-bold text-zinc-700 dark:text-zinc-200 disabled:opacity-50"
                >
                  {isSendingTest ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Phone className="w-3.5 h-3.5" />}
                  Send Test
                </button>
              </form>
            </div>

            {/* Right: Recipient Picker & Audience Quick-Filters */}
            <div className="lg:col-span-5 glass-card overflow-hidden flex flex-col max-h-[540px]">
              <div className="p-3 bg-zinc-50 dark:bg-zinc-900/80 border-b border-zinc-200 dark:border-zinc-800 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-zinc-900 dark:text-white">
                    3. Select Recipients ({selectedTargets.length}/{validRecipients.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => applyAudienceGroup('clear')}
                    className="text-[11px] font-bold text-zinc-500 hover:text-rose-600"
                  >
                    Clear All
                  </button>
                </div>

                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={recipientSearch}
                    onChange={(e) => setRecipientSearch(e.target.value)}
                    placeholder="Search learner, parent, or phone..."
                    className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#09090b] text-xs"
                  />
                </div>

                {/* One-Click Basic 9 Audience Filters */}
                <div className="flex flex-wrap gap-1">
                  {[
                    ['all', `All (${validRecipients.length})`],
                    ['pass', 'Pass 6–30'],
                    ['near', 'Near-Pass 31–36'],
                    ['support', 'Needs Support'],
                    ['boys', 'Boys'],
                    ['girls', 'Girls'],
                  ].map(([grp, lbl]) => (
                    <button
                      key={grp}
                      type="button"
                      onClick={() => applyAudienceGroup(grp)}
                      className="px-2 py-1 rounded-md bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 hover:border-emerald-400 text-[10px] font-bold text-zinc-700 dark:text-zinc-200"
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>

              <div className="divide-y divide-zinc-100 dark:divide-zinc-800 overflow-y-auto flex-1">
                {visibleRecipients.length === 0 ? (
                  <div className="p-6 text-center text-xs text-zinc-400">
                    No Basic 9 candidates matched your search.
                  </div>
                ) : (
                  visibleRecipients.map((cand) => {
                    const checked = cand.hasValidPhone && selectedSns.includes(cand.sn);
                    return (
                      <div
                        key={cand.sn}
                        onClick={() => toggleRecipient(cand)}
                        className={`px-3 py-2 flex items-center justify-between gap-2 text-xs transition-colors ${
                          cand.hasValidPhone ? 'cursor-pointer hover:bg-zinc-50 dark:hover:bg-zinc-900/40' : 'opacity-60'
                        } ${checked ? 'bg-emerald-50/60 dark:bg-emerald-950/20' : ''}`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="font-bold text-zinc-900 dark:text-zinc-100 truncate">
                              {cand.name}
                            </span>
                            {cand.aggregate !== null && (
                              <span className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 shrink-0">
                                Agg {cand.aggregate}
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-zinc-500 truncate mt-0.5">
                            {cand.parentName ? `${formatSmsName(cand.parentName)} • ` : ''}
                            {cand.hasValidPhone ? (
                              <span className="font-mono text-zinc-700 dark:text-zinc-300">{cand.parentPhone}</span>
                            ) : (
                              <span className="text-amber-600 font-bold">
                                {cand.parentPhone ? `Invalid (${cand.parentPhone})` : 'Missing phone'}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {cand.hasValidPhone && (
                            <button
                              type="button"
                              onClick={(e) => selectOnlyRecipient(e, cand)}
                              className="px-1.5 py-0.5 rounded border border-zinc-200 dark:border-zinc-700 text-[10px] font-bold text-zinc-500 hover:text-emerald-700 hover:border-emerald-400"
                              title="Send to this parent only"
                            >
                              Only
                            </button>
                          )}
                          <CheckCircle2
                            className={`w-4 h-4 ${
                              checked ? 'text-emerald-600' : 'text-zinc-300 dark:text-zinc-700'
                            }`}
                          />
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* SUB-TAB 2: PARENT CONTACTS DIRECTORY (INLINE EDIT & BULK PASTE)   */}
      {/* ================================================================= */}
      {subTab === 'contacts' && (
        <div className="glass-card overflow-hidden">
          <div className="p-4 border-b border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2 flex-1">
              <div className="relative flex-1 min-w-[200px] max-w-xs">
                <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={contactSearch}
                  onChange={(e) => setContactSearch(e.target.value)}
                  placeholder="Search learner or parent..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090b] text-xs"
                />
              </div>
              <div className="flex items-center gap-1">
                {[
                  ['ALL', `All (${enrichedCandidates.length})`],
                  ['VALID', `Valid (${validRecipients.length})`],
                  ['MISSING', `Needs Fix (${missingRecipients.length})`],
                ].map(([fKey, fLabel]) => (
                  <button
                    key={fKey}
                    type="button"
                    onClick={() => setContactFilter(fKey)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-bold ${
                      contactFilter === fKey
                        ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900'
                        : 'bg-zinc-100 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400'
                    }`}
                  >
                    {fLabel}
                  </button>
                ))}
              </div>
            </div>

            {typeof onBulkUpdateCandidates === 'function' && (
              <button
                type="button"
                onClick={() => setPasteModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold"
              >
                <ClipboardList className="w-3.5 h-3.5" />
                Paste Parent Contacts
              </button>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-zinc-100 dark:bg-zinc-900 text-zinc-500 uppercase font-bold border-b border-zinc-200 dark:border-zinc-800">
                <tr>
                  <th className="px-3 py-2.5 w-10">#</th>
                  <th className="px-3 py-2.5">Candidate Name</th>
                  <th className="px-3 py-2.5">Parent / Guardian Name</th>
                  <th className="px-3 py-2.5 w-44">Parent Phone (Ghana)</th>
                  <th className="px-3 py-2.5 w-28 text-center">SMS Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {visibleContacts.map((cand) => (
                  <tr key={cand.sn} className="hover:bg-zinc-50 dark:hover:bg-zinc-900/40">
                    <td className="px-3 py-2 font-mono text-zinc-400">{cand.sn}</td>
                    <td className="px-3 py-2">
                      <div className="font-bold text-zinc-900 dark:text-zinc-100">{cand.name}</div>
                      {cand.indexNumber && (
                        <div className="text-[10px] font-mono text-zinc-400">{cand.indexNumber}</div>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <input
                        type="text"
                        value={cand.parentName || ''}
                        onChange={(e) => onCandidateFieldEdit?.(cand.sn, 'parentName', e.target.value)}
                        placeholder="Parent / Guardian Name"
                        className="w-full px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent text-xs focus:border-emerald-500 outline-none"
                      />
                    </td>
                    <td className="px-3 py-2">
                      <input
                        type="tel"
                        value={cand.parentPhone || ''}
                        onChange={(e) => onCandidateFieldEdit?.(cand.sn, 'parentPhone', e.target.value)}
                        placeholder="024XXXXXXX"
                        className={`w-full px-2.5 py-1.5 rounded-lg border text-xs font-mono outline-none ${
                          cand.hasValidPhone
                            ? 'border-zinc-200 dark:border-zinc-800 bg-transparent focus:border-emerald-500'
                            : 'border-amber-400 bg-amber-50/40 dark:bg-amber-950/20 focus:border-amber-500'
                        }`}
                      />
                    </td>
                    <td className="px-3 py-2 text-center">
                      {cand.hasValidPhone ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                          <CheckCircle2 className="w-3 h-3" />
                          Ready
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                          <AlertCircle className="w-3 h-3" />
                          Fix Phone
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* SUB-TAB 3: SMS DELIVERY HISTORY                                   */}
      {/* ================================================================= */}
      {subTab === 'history' && (
        <div className="glass-card overflow-hidden">
          <div className="p-4 border-b border-zinc-200 dark:border-zinc-800">
            <h3 className="text-sm font-bold text-zinc-900 dark:text-white">
              Basic 9 SMS Delivery Log
            </h3>
            <p className="text-xs text-zinc-500 mt-0.5">
              Recent mock result alerts and parent broadcasts sent from this Basic 9 Mock Portal.
            </p>
          </div>
          {smsLogs.length === 0 ? (
            <div className="p-8 text-center text-xs text-zinc-400">
              No Basic 9 parent SMS messages have been sent yet.
            </div>
          ) : (
            <div className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {smsLogs.map((log) => (
                <div key={log.id} className="p-4 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-bold text-zinc-900 dark:text-white">
                        {log.category || 'Basic 9 SMS'}
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                        {log.deliveredCount}/{log.recipientCount} Delivered
                      </span>
                      {log.creditsUsed > 0 && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300">
                          {log.creditsUsed} credits
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] text-zinc-400 font-mono">{log.timestamp}</span>
                  </div>
                  <p className="text-xs text-zinc-600 dark:text-zinc-300 bg-zinc-50 dark:bg-zinc-900/60 p-2.5 rounded-lg border border-zinc-200/70 dark:border-zinc-800">
                    {log.sampleMessage}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Confirm SMS Broadcast Modal */}
      {confirmModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-zinc-950/50 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => !isSendingSms && setConfirmModalOpen(false)}
        >
          <div
            className="bg-white dark:bg-[#0c0c0f] w-full max-w-md rounded-2xl border border-zinc-200 dark:border-zinc-800 shadow-2xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-zinc-900 dark:text-white">
                  Confirm Basic 9 Parent SMS Send
                </h3>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Review your recipient count and estimated SMS credits before dispatching.
                </p>
              </div>
              <button
                type="button"
                disabled={isSendingSms}
                onClick={() => setConfirmModalOpen(false)}
                className="p-1 text-zinc-400 hover:text-zinc-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-3 text-xs space-y-1.5">
              <div className="flex justify-between">
                <span className="text-zinc-500">Recipients:</span>
                <span className="font-bold">{selectedTargets.length} Basic 9 Parent(s)</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-500">Estimated Credits:</span>
                <span className="font-bold text-emerald-700 dark:text-emerald-400">
                  ~{estimatedTotalCredits} SMS credit(s)
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-500">School Balance:</span>
                <span className="font-bold">{schoolSmsSummary?.creditsRemaining ?? 0} remaining</span>
              </div>
              {wantsReportLink && (
                <div className="flex justify-between">
                  <span className="text-zinc-500">Online Report Links:</span>
                  <span className="font-bold text-indigo-600">Auto-generated ({PARENT_REPORT_TTL_DAYS} days)</span>
                </div>
              )}
            </div>

            <div className="rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200 dark:border-zinc-800 p-3 text-xs space-y-1">
              <div className="text-[10px] font-bold uppercase text-zinc-400">Sample Message Preview</div>
              <p className="text-zinc-800 dark:text-zinc-200 leading-relaxed break-words">{previewRendered}</p>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={isSendingSms}
                onClick={() => setConfirmModalOpen(false)}
                className="px-4 py-2 rounded-lg text-xs font-bold bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isSendingSms}
                onClick={handleConfirmSendSms}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50"
              >
                {isSendingSms ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                {isSendingSms ? 'Sending SMS...' : 'Confirm & Send Now'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bulk Paste Contacts Modal */}
      {pasteModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-zinc-950/50 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setPasteModalOpen(false)}
        >
          <div
            className="bg-white dark:bg-[#0c0c0f] w-full max-w-lg rounded-2xl border border-zinc-200 dark:border-zinc-800 shadow-2xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-zinc-900 dark:text-white">
                  Paste Basic 9 Parent Contacts
                </h3>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Paste one contact per line (e.g. <code>Mr. Kofi Mensah - 0244123456</code> or phone numbers only).
                </p>
              </div>
              <button type="button" onClick={() => setPasteModalOpen(false)} className="p-1 text-zinc-400">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setPasteFillMode('missing')}
                className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-bold border ${
                  pasteFillMode === 'missing'
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-zinc-50 dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800'
                }`}
              >
                Fill Missing Numbers Only ({missingRecipients.length})
              </button>
              <button
                type="button"
                onClick={() => setPasteFillMode('all')}
                className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-bold border ${
                  pasteFillMode === 'all'
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-zinc-50 dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800'
                }`}
              >
                Fill In Order From #1 ({enrichedCandidates.length})
              </button>
            </div>

            <textarea
              rows={6}
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder={'1. Madam Akua Mensah - 0244123456\n2. Mr. Yaw Boateng - 0551234567'}
              className="w-full p-3 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090b] text-xs font-mono"
            />

            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-zinc-500">
                Detected <strong>{parsedPasted.length}</strong> contact row(s)
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setPasteModalOpen(false)}
                  className="px-4 py-2 rounded-lg text-xs font-bold bg-zinc-100 dark:bg-zinc-800"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={parsedPasted.length === 0}
                  onClick={handleApplyPastedContacts}
                  className="px-4 py-2 rounded-lg text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-50"
                >
                  Apply Contacts
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
