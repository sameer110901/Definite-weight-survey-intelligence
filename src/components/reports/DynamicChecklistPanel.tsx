import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Paperclip,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import type {
  AutomatedCheckStatus,
  ChecklistStatus,
  DynamicChecklistEvidenceItem,
  EvidencePackageManifest,
} from '../../types/domain';

type ChecklistFilter = 'all' | 'discrepancies' | 'action' | 'partial' | 'satisfied' | 'manual';

interface DynamicChecklistPanelProps {
  manifest: EvidencePackageManifest;
  canManageCompliance: boolean;
  onUpdateManualStatus: (itemId: string, status: ChecklistStatus) => void;
  onSyncRecommendedAll: () => void;
  onAttachAutoEvidence: (item: DynamicChecklistEvidenceItem) => void;
  onInspectExclusionsForOrder: (order: number) => void;
  onOpenCalibrationAudit: () => void;
  onOpenGateTelemetry: () => void;
}

function renderAutomatedStatus(status: AutomatedCheckStatus) {
  switch (status) {
    case 'Satisfied':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#16845B] whitespace-nowrap">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Satisfied</span>
        </span>
      );
    case 'Action Required':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#C74646] whitespace-nowrap">
          <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Action required</span>
        </span>
      );
    case 'Partial / In Progress':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#D98B20] whitespace-nowrap">
          <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>In progress</span>
        </span>
      );
    case 'Manual Attestation Required':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#2463A6] whitespace-nowrap">
          <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Manual sign-off</span>
        </span>
      );
    default:
      return <span className="text-xs font-medium text-[#64748B] whitespace-nowrap">Not applicable</span>;
  }
}

export const DynamicChecklistPanel: React.FC<DynamicChecklistPanelProps> = ({
  manifest,
  canManageCompliance,
  onUpdateManualStatus,
  onSyncRecommendedAll,
  onAttachAutoEvidence,
  onInspectExclusionsForOrder,
  onOpenCalibrationAudit,
  onOpenGateTelemetry,
}) => {
  const [filter, setFilter] = useState<ChecklistFilter>('all');
  const [expandedOrders, setExpandedOrders] = useState<Record<number, boolean>>({});
  const { checklistSummary: cs, dynamicChecklist } = manifest;

  const filteredItems = useMemo(() => {
    switch (filter) {
      case 'discrepancies':
        return dynamicChecklist.filter((i) => Boolean(i.discrepancyWarning));
      case 'action':
        return dynamicChecklist.filter((i) => i.automatedStatus === 'Action Required');
      case 'partial':
        return dynamicChecklist.filter((i) => i.automatedStatus === 'Partial / In Progress');
      case 'satisfied':
        return dynamicChecklist.filter((i) => i.automatedStatus === 'Satisfied');
      case 'manual':
        return dynamicChecklist.filter((i) => i.automatedStatus === 'Manual Attestation Required');
      default:
        return dynamicChecklist;
    }
  }, [dynamicChecklist, filter]);

  const reconcilableCount = useMemo(
    () =>
      dynamicChecklist.filter(
        (i) =>
          i.automatedStatus !== 'Manual Attestation Required' &&
          i.manualStatus !== i.recommendedManualStatus
      ).length,
    [dynamicChecklist]
  );

  const toggleExpand = (order: number) => {
    setExpandedOrders((prev) => ({ ...prev, [order]: !prev[order] }));
  };

  const filterButtons: { id: ChecklistFilter; label: string; count: number }[] = [
    { id: 'all', label: 'All items', count: cs.total },
    { id: 'discrepancies', label: 'Discrepancies', count: cs.discrepancies },
    { id: 'action', label: 'Action required', count: cs.actionRequired },
    { id: 'partial', label: 'In progress', count: cs.partial },
    { id: 'satisfied', label: 'Satisfied', count: cs.satisfied },
    { id: 'manual', label: 'Manual sign-off', count: cs.manualRequired },
  ];

  return (
    <section className="rounded-lg border border-[#E2E8F0] bg-white">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E2E8F0] px-5 py-4">
        <div>
          <h2 className="text-base font-semibold text-[#172B3A]">
            Dynamic 15-Point CAT.POL.MAB.100(e) Evidence Checklist
          </h2>
          <p className="mt-0.5 text-xs text-[#64748B] tabular-nums">
            {cs.satisfied} of {cs.total} automated checks satisfied · {cs.manualCompleted} of {cs.total} manually marked completed ·{' '}
            <span className={cs.discrepancies > 0 ? 'font-semibold text-[#C74646]' : ''}>
              {cs.discrepancies} discrepancy flag{cs.discrepancies === 1 ? '' : 's'}
            </span>
          </p>
        </div>

        {canManageCompliance && (
          <button
            type="button"
            disabled={reconcilableCount === 0}
            onClick={onSyncRecommendedAll}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-white px-3.5 py-2 text-xs font-semibold text-[#172B3A] transition-colors hover:bg-[#F5F7FA] disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className="h-3.5 w-3.5 text-[#2463A6]" aria-hidden="true" />
            <span>
              Reconcile checklist ({reconcilableCount})
            </span>
          </button>
        )}
      </div>

      {/* Filter Bar */}
      <div className="flex items-center gap-1 overflow-x-auto border-b border-[#E2E8F0] bg-[#F8FAFC] px-5 py-2">
        {filterButtons.map((btn) => {
          const active = filter === btn.id;
          return (
            <button
              key={btn.id}
              type="button"
              onClick={() => setFilter(btn.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                active
                  ? 'bg-white text-[#10243A] shadow-xs ring-1 ring-[#E2E8F0]'
                  : 'text-[#64748B] hover:text-[#172B3A]'
              }`}
            >
              {btn.label} ({btn.count})
            </button>
          );
        })}
      </div>

      {/* Checklist Rows */}
      {filteredItems.length === 0 ? (
        <div className="px-5 py-10 text-center text-xs text-[#64748B]">
          No checklist items match the selected filter.
        </div>
      ) : (
        <div className="divide-y divide-[#E2E8F0]">
          {filteredItems.map((item) => {
            const expanded = Boolean(expandedOrders[item.order]);
            const needsReconcile =
              item.automatedStatus !== 'Manual Attestation Required' &&
              item.manualStatus !== item.recommendedManualStatus;

            return (
              <div key={item.itemId} className="transition-colors hover:bg-[#FAFBFD]">
                <div className="flex flex-wrap items-start justify-between gap-4 px-5 py-3.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <button
                        type="button"
                        aria-expanded={expanded}
                        onClick={() => toggleExpand(item.order)}
                        className="group -ml-1 inline-flex items-baseline gap-2 rounded px-1 py-0.5 text-left text-sm font-semibold text-[#172B3A] hover:text-[#2463A6] focus-visible:outline-2 focus-visible:outline-[#2463A6]"
                      >
                        {expanded ? (
                          <ChevronDown
                            className="h-3.5 w-3.5 shrink-0 translate-y-0.5 text-[#64748B] group-hover:text-[#2463A6]"
                            aria-hidden="true"
                          />
                        ) : (
                          <ChevronRight
                            className="h-3.5 w-3.5 shrink-0 translate-y-0.5 text-[#64748B] group-hover:text-[#2463A6]"
                            aria-hidden="true"
                          />
                        )}
                        <span className="font-mono text-xs font-semibold text-[#2463A6] tabular-nums">
                          {String(item.order).padStart(2, '0')}.
                        </span>
                        <span>{item.title}</span>
                      </button>
                      <span className="text-xs text-[#64748B]">· {item.regulatoryRef}</span>
                    </div>

                    <div className="pl-5">

                      <p className="mt-1 text-xs leading-relaxed text-[#475569]">
                        {item.automatedFinding}
                      </p>

                      {item.discrepancyWarning && (
                        <div className="mt-1.5 flex items-start gap-1.5 text-xs font-medium text-[#C74646]">
                          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>Audit discrepancy: {item.discrepancyWarning}</span>
                        </div>
                      )}

                      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#64748B] tabular-nums">
                        <span>Owner: {item.responsiblePerson}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {item.attachedDocuments.length} attached ref{item.attachedDocuments.length === 1 ? '' : 's'}
                        </span>
                        {item.mappedExclusionCount > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <button
                              type="button"
                              onClick={() => onInspectExclusionsForOrder(item.order)}
                              className="font-medium text-[#2463A6] underline-offset-2 hover:underline"
                            >
                              {item.mappedExclusionCount} mapped record{item.mappedExclusionCount === 1 ? '' : 's'}
                            </button>
                          </>
                        )}
                        {(item.order === 7 || item.order === 8) && (
                          <>
                            <span aria-hidden="true">·</span>
                            <button
                              type="button"
                              onClick={onOpenCalibrationAudit}
                              className="font-medium text-[#2463A6] underline-offset-2 hover:underline"
                            >
                              Inspect calibration audit
                            </button>
                          </>
                        )}
                        {(item.order === 3 || item.order === 9) && (
                          <>
                            <span aria-hidden="true">·</span>
                            <button
                              type="button"
                              onClick={onOpenGateTelemetry}
                              className="font-medium text-[#2463A6] underline-offset-2 hover:underline"
                            >
                              Inspect gate telemetry
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Right status controls */}
                  <div className="flex flex-wrap items-center gap-4 pl-7 sm:pl-0">
                    <div className="text-right">
                      <div className="text-[11px] text-[#64748B]">Automated check</div>
                      <div className="mt-0.5">{renderAutomatedStatus(item.automatedStatus)}</div>
                    </div>

                    <div>
                      <label
                        htmlFor={`dyn-chk-status-${item.order}`}
                        className="block text-[11px] text-[#64748B]"
                      >
                        Manual status
                      </label>
                      <select
                        id={`dyn-chk-status-${item.order}`}
                        disabled={!canManageCompliance}
                        value={item.manualStatus}
                        onChange={(e) =>
                          onUpdateManualStatus(item.itemId, e.target.value as ChecklistStatus)
                        }
                        className="mt-0.5 rounded border border-[#E2E8F0] bg-white px-2 py-1 text-xs font-medium text-[#172B3A] disabled:bg-[#F5F7FA] disabled:text-[#64748B]"
                      >
                        <option value="Not Started">Not Started</option>
                        <option value="In Progress">In Progress</option>
                        <option value="Completed">Completed</option>
                        <option value="Not Applicable">Not Applicable</option>
                      </select>
                    </div>
                  </div>
                </div>

                {/* Expanded Audit Drawer */}
                {expanded && (
                  <div className="border-t border-[#E2E8F0] bg-[#F8FAFC] px-12 py-3.5 text-xs space-y-3">
                    <p className="text-[#475569]">{item.description}</p>

                    {item.automatedMetrics.length > 0 && (
                      <div className="grid gap-4 border-y border-[#E2E8F0] py-2.5 sm:grid-cols-3 tabular-nums">
                        {item.automatedMetrics.map((m) => (
                          <div key={m.label}>
                            <div className="text-[11px] text-[#64748B]">{m.label}</div>
                            <div className="mt-0.5 font-mono font-semibold text-[#172B3A]">
                              {m.value}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="grid gap-4 sm:grid-cols-2">
                      <div>
                        <div className="text-[11px] font-semibold text-[#64748B]">
                          Linked evidence references
                        </div>
                        <div className="mt-1 space-y-1 text-[#172B3A]">
                          {item.attachedDocuments.map((doc) => (
                            <div key={doc.id} className="flex items-center gap-1.5">
                              <Paperclip className="h-3 w-3 shrink-0 text-[#2463A6]" aria-hidden="true" />
                              <span className="font-mono font-medium">{doc.referenceCode}</span>
                              <span className="text-[#64748B]">· {doc.title}</span>
                            </div>
                          ))}
                          {item.autoEvidenceRefs.length > 0 && (
                            <div className="font-mono text-[11px] text-[#475569]">
                              Auto-detected: {item.autoEvidenceRefs.slice(0, 10).join(', ')}
                              {item.autoEvidenceRefs.length > 10
                                ? ` (+${item.autoEvidenceRefs.length - 10} more)`
                                : ''}
                            </div>
                          )}
                          {item.attachedDocuments.length === 0 && item.autoEvidenceRefs.length === 0 && (
                            <div className="text-[#64748B]">No references attached yet.</div>
                          )}
                        </div>
                      </div>

                      <div>
                        <div className="text-[11px] font-semibold text-[#64748B]">
                          Mapped exclusions &amp; recommended action
                        </div>
                        {item.mappedExclusionCategories.length > 0 ? (
                          <div className="mt-1 text-[#172B3A]">
                            Categories: {item.mappedExclusionCategories.join(', ')} (
                            <span className="font-mono">
                              {item.mappedExclusionIds.slice(0, 6).join(', ')}
                              {item.mappedExclusionIds.length > 6
                                ? ` +${item.mappedExclusionIds.length - 6}`
                                : ''}
                            </span>
                            )
                          </div>
                        ) : (
                          <div className="mt-1 text-[#64748B]">No exclusions mapped to this item.</div>
                        )}
                        {item.recommendedAction && (
                          <div className="mt-1 font-medium text-[#10243A]">
                            Next step: {item.recommendedAction}
                          </div>
                        )}
                      </div>
                    </div>

                    {canManageCompliance && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {needsReconcile && (
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateManualStatus(item.itemId, item.recommendedManualStatus)
                            }
                            className="rounded border border-[#2463A6] bg-[#EAF2FA] px-3 py-1 text-xs font-semibold text-[#10243A] hover:bg-blue-100 whitespace-nowrap"
                          >
                            Apply recommended ({item.recommendedManualStatus})
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onAttachAutoEvidence(item)}
                          className="rounded border border-[#E2E8F0] bg-white px-3 py-1 text-xs font-medium text-[#172B3A] hover:bg-[#F5F7FA] whitespace-nowrap"
                        >
                          Attach snapshot evidence ref
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
