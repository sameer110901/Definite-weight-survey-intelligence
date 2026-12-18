import React, { useState } from 'react';
import {
  BookOpen,
  ClipboardCheck,
  FileCheck2,
  FilePlus2,
  Paperclip,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import type { ChecklistStatus, EvidenceDocument, NavSection } from '../types/domain';
import { CollapsiblePanel, StatusLabel } from '../components/InfoTooltip';

interface ComplianceEvidencePageProps {
  onNavigate?: (nav: NavSection) => void;
}

export const ComplianceEvidencePage: React.FC<ComplianceEvidencePageProps> = ({ onNavigate }) => {
  const {
    state,
    activeSurvey,
    currentUser,
    permissions,
    updateChecklistItem,
    addChecklistDocument,
  } = useAppStore();

  const [docModalItemId, setDocModalItemId] = useState<string | null>(null);
  const [docTitle, setDocTitle] = useState('');
  const [docRef, setDocRef] = useState('');
  const [docType, setDocType] = useState<EvidenceDocument['documentType']>('Procedure');
  const [docNotes, setDocNotes] = useState('');

  if (!activeSurvey) {
    return (
      <div className="rounded-lg border border-dashed border-[#E2E8F0] bg-white p-10 text-center text-sm text-[#64748B]">
        Select a survey project to manage compliance evidence.
      </div>
    );
  }

  const checklist = state.checklistBySurvey[activeSurvey.id] || [];
  const completedCount = checklist.filter((i) => i.status === 'Completed').length;
  const pct = checklist.length > 0 ? Math.round((completedCount / checklist.length) * 100) : 0;

  const handleAttachDoc = (e: React.FormEvent) => {
    e.preventDefault();
    if (!docModalItemId || !docTitle.trim() || !docRef.trim()) return;
    addChecklistDocument(activeSurvey.id, docModalItemId, {
      id: `DOC-${Date.now()}`,
      title: docTitle.trim(),
      referenceCode: docRef.trim(),
      documentType: docType,
      addedAt: new Date().toISOString(),
      addedBy: currentUser.name,
      notes: docNotes.trim(),
    });
    setDocModalItemId(null);
    setDocTitle('');
    setDocRef('');
    setDocNotes('');
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-bold tracking-tight text-[#172B3A]">
            Compliance &amp; Evidence Centre
          </h1>
          <p className="mt-1 text-sm text-[#64748B]">
            Regulatory reference: <strong className="text-[#10243A]">EASA CAT.POL.MAB.100(e) and associated AMC/GM</strong> · Survey:{' '}
            <span className="font-mono font-medium text-[#172B3A]">{activeSurvey.referenceId}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('reports')}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-white px-3.5 py-2 text-xs font-semibold text-[#172B3A] hover:bg-[#F5F7FA] whitespace-nowrap shrink-0"
            >
              <FileCheck2 className="h-3.5 w-3.5 text-[#2463A6]" aria-hidden="true" />
              <span>Open evidence package</span>
            </button>
          )}
          <div className="rounded-lg border border-[#E2E8F0] bg-white px-4 py-2.5 text-right">
            <div className="text-[11px] text-[#64748B]">Evidence Checklist Completion</div>
            <div className="font-mono text-lg font-bold text-[#10243A] tabular-nums">
              {completedCount} / {checklist.length} ({pct}%)
            </div>
          </div>
        </div>
      </div>

      {/* Mandatory Disclaimer Notice */}
      <div className="rounded-lg border border-blue-200 bg-[#EAF2FA] px-4 py-3 text-xs text-[#10243A]">
        <strong>Approval and Limitations Notice:</strong> Definite Weight provides survey planning, statistical analysis and evidence-management tools. Final acceptance of revised standard masses and operational implementation remain subject to the operator&apos;s approved procedures and the applicable competent authority.
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Evidence Checklist (15 items) */}
        <section className="rounded-lg border border-[#E2E8F0] bg-white p-5 lg:col-span-8">
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ClipboardCheck className="h-4 w-4 text-[#2463A6]" />
              <h2 className="text-base font-semibold text-[#172B3A]">
                15-Point Regulatory Evidence Checklist
              </h2>
            </div>
          </div>

          <div className="divide-y divide-[#E2E8F0]">
            {checklist.map((item) => (
              <div key={item.id} className="py-3.5 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-[#2463A6]">
                        {String(item.order).padStart(2, '0')}.
                      </span>
                      <span className="text-sm font-semibold text-[#172B3A]">{item.title}</span>
                      <span className="text-[11px] text-[#64748B]">· {item.regulatoryRef}</span>
                    </div>
                    <p className="mt-1 text-xs text-[#64748B]">{item.description}</p>

                    {item.documents.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {item.documents.map((doc) => (
                          <span
                            key={doc.id}
                            className="inline-flex items-center gap-1 rounded border border-[#E2E8F0] bg-[#F5F7FA] px-2 py-0.5 text-[11px] text-[#172B3A]"
                          >
                            <Paperclip className="h-3 w-3 text-[#2463A6]" />
                            <span className="font-mono font-medium">{doc.referenceCode}</span>
                            <span>({doc.title})</span>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <StatusLabel status={item.status} />
                    <select
                      aria-label={`Status for ${item.title}`}
                      disabled={!permissions.canManageCompliance}
                      value={item.status}
                      onChange={(e) =>
                        updateChecklistItem(
                          activeSurvey.id,
                          item.id,
                          e.target.value as ChecklistStatus
                        )
                      }
                      className="rounded border border-[#E2E8F0] bg-white px-2 py-1 text-xs"
                    >
                      <option value="Not Started">Not Started</option>
                      <option value="In Progress">In Progress</option>
                      <option value="Completed">Completed</option>
                      <option value="Not Applicable">Not Applicable</option>
                    </select>
                    {permissions.canManageCompliance && (
                      <button
                        type="button"
                        onClick={() => setDocModalItemId(item.id)}
                        aria-label={`Attach evidence document to ${item.title}`}
                        className="rounded border border-[#E2E8F0] bg-[#F5F7FA] p-1.5 text-[#2463A6] hover:bg-[#EAF2FA]"
                      >
                        <FilePlus2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Regulatory Guidance Panel */}
        <aside className="space-y-3 lg:col-span-4">
          <div className="rounded-lg border border-[#E2E8F0] bg-white p-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#10243A]">
              <BookOpen className="h-4 w-4 text-[#2463A6]" />
              <span>Regulatory Guidance Panel</span>
            </div>
            <p className="mt-1 text-xs text-[#64748B]">
              Operational clarification of key EASA CAT.POL.MAB.100(e) concepts
            </p>
          </div>

          <CollapsiblePanel title="Revised standard passenger masses" defaultOpen={true}>
            <p className="text-xs leading-relaxed text-[#64748B]">
              An operator may establish and use alternative standard passenger masses when the applicable regulatory conditions, sampling design, measurement procedures, and competent authority oversight requirements are satisfied.
            </p>
          </CollapsiblePanel>

          <CollapsiblePanel title="84 kg all-adult standard mass" defaultOpen={true}>
            <p className="text-xs leading-relaxed text-[#64748B]">
              84 kg is an EASA all-adult standard mass available under specified conditions for eligible aircraft operations. It is <strong>not</strong> a special Asian-route average. It includes the passenger, clothing, personal effects, and applicable hand baggage. Checked baggage is always treated separately.
            </p>
          </CollapsiblePanel>

          <CollapsiblePanel title="84% rule (Male/Female ratio provision)" defaultOpen={true}>
            <p className="text-xs leading-relaxed text-[#64748B]">
              The 84% rule refers to an alternative male/female passenger ratio assessment provision based on representative flight data across <strong>at least 100 flights</strong>. It must not be confused with the 84 kg standard mass, measurement accuracy, or survey sample completion, and is never applied automatically to every survey.
            </p>
          </CollapsiblePanel>

          <CollapsiblePanel title="Survey location & proximity">
            <p className="text-xs leading-relaxed text-[#64748B]">
              Passenger measurements should be collected as close as practicable to the aircraft boarding point, where changes in carried personal belongings, duty-free purchases, or outerwear before boarding are unlikely.
            </p>
          </CollapsiblePanel>

          <CollapsiblePanel title="Official Regulatory Reference Material">
            <ul className="space-y-2 text-xs text-[#172B3A]">
              <li>
                <strong>Regulation (EU) No 965/2012 — Annex IV (Part-CAT)</strong>
                <div className="text-[#64748B]">CAT.POL.MAB.100(e) — Mass and Balance, Loading (Passenger &amp; Baggage Mass Surveys)</div>
              </li>
              <li>
                <strong>AMC1 / GM1 CAT.POL.MAB.100(e)</strong>
                <div className="text-[#64748B]">Acceptable Means of Compliance &amp; Guidance Material for establishing revised standard masses by survey</div>
              </li>
              <li>
                <strong>EASA Easy Access Rules for Air Operations</strong>
                <div className="text-[#64748B]">Published by European Union Aviation Safety Agency (verify current consolidated edition with your Flight Operations Compliance office).</div>
              </li>
            </ul>
          </CollapsiblePanel>
        </aside>
      </div>

      {/* Attach Document Modal */}
      {docModalItemId && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleAttachDoc}
            className="w-full max-w-md space-y-3 rounded-lg border border-[#E2E8F0] bg-white p-5 shadow-xl"
          >
            <h3 className="text-sm font-semibold text-[#172B3A]">
              Attach Supporting Evidence Reference
            </h3>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#172B3A]">Document Title *</label>
              <input
                type="text"
                required
                value={docTitle}
                onChange={(e) => setDocTitle(e.target.value)}
                placeholder="e.g. Gate Weighing SOP Rev 4"
                className="w-full rounded border border-[#E2E8F0] px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#172B3A]">Reference Code *</label>
              <input
                type="text"
                required
                value={docRef}
                onChange={(e) => setDocRef(e.target.value)}
                placeholder="e.g. SOP-WB-2026-04"
                className="w-full rounded border border-[#E2E8F0] px-2.5 py-1.5 font-mono text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#172B3A]">Document Type</label>
              <select
                value={docType}
                onChange={(e) => setDocType(e.target.value as EvidenceDocument['documentType'])}
                className="w-full rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="Procedure">Procedure</option>
                <option value="Calibration Certificate">Calibration Certificate</option>
                <option value="Pilot Report">Pilot Report</option>
                <option value="Data Export">Data Export</option>
                <option value="Review Sign-off">Review Sign-off</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#172B3A]">Notes</label>
              <input
                type="text"
                value={docNotes}
                onChange={(e) => setDocNotes(e.target.value)}
                className="w-full rounded border border-[#E2E8F0] px-2.5 py-1.5 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDocModalItemId(null)}
                className="rounded border border-[#E2E8F0] px-3 py-1.5 text-xs font-medium text-[#172B3A]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded bg-[#2463A6] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#10243A]"
              >
                Attach Reference
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
