import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ShieldAlert,
} from 'lucide-react';
import type { CalibrationAuditSummary, CalibrationValidationStatus } from '../../types/domain';

interface CalibrationAuditPanelProps {
  audit: CalibrationAuditSummary;
  onExportCsv: () => void;
  onOpenChecklistItem: () => void;
}

function renderCalStatus(status: CalibrationValidationStatus) {
  if (status === 'Valid') {
    return (
      <span className="inline-flex items-center gap-1 font-semibold text-[#16845B] whitespace-nowrap">
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Valid</span>
      </span>
    );
  }
  if (status === 'Expiring Soon' || status === 'Unverified Log') {
    return (
      <span className="inline-flex items-center gap-1 font-semibold text-[#D98B20] whitespace-nowrap">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{status}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 font-semibold text-[#C74646] whitespace-nowrap">
      <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{status}</span>
    </span>
  );
}

export const CalibrationAuditPanel: React.FC<CalibrationAuditPanelProps> = ({
  audit,
  onExportCsv,
  onOpenChecklistItem,
}) => {
  const [statusFilter, setStatusFilter] = useState<'all' | 'defects' | 'warnings' | 'valid'>('all');

  const rows = useMemo(() => {
    if (statusFilter === 'defects') {
      return audit.rows.filter((r) =>
        ['Expired', 'Missing Certificate', 'Out of Tolerance', 'Unregistered'].includes(r.status)
      );
    }
    if (statusFilter === 'warnings') {
      return audit.rows.filter(
        (r) => r.status === 'Expiring Soon' || r.status === 'Unverified Log'
      );
    }
    if (statusFilter === 'valid') {
      return audit.rows.filter((r) => r.status === 'Valid');
    }
    return audit.rows;
  }, [audit.rows, statusFilter]);

  return (
    <section className="min-w-0 rounded-lg border border-[#E2E8F0] bg-white">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E2E8F0] px-5 py-4">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-[#172B3A]">
            Calibration Log Validation &amp; Window Coverage
          </h2>
          <p className="mt-0.5 text-xs text-[#64748B] tabular-nums">
            Reference date {audit.referenceDate} · {audit.validCount} valid · {audit.warningCount} warning ·{' '}
            <span className={audit.defectCount > 0 ? 'font-semibold text-[#C74646]' : ''}>
              {audit.defectCount} defect{audit.defectCount === 1 ? '' : 's'}
            </span>{' '}
            · {audit.blockedByCalibrationCount} passenger record{audit.blockedByCalibrationCount === 1 ? '' : 's'} impacted
          </p>
        </div>

        <button
          type="button"
          onClick={onExportCsv}
          className="inline-flex items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-medium text-[#172B3A] hover:bg-[#F5F7FA] whitespace-nowrap shrink-0"
        >
          <Download className="h-3.5 w-3.5 text-[#2463A6]" aria-hidden="true" />
          <span>Export calibration CSV</span>
        </button>
      </div>

      {audit.dynamicMatNoticeRequired && (
        <div className="border-b border-amber-200 bg-amber-50 px-5 py-2.5 text-xs text-amber-900">
          <strong>Dynamic weighing notice:</strong> At least one dynamic weighing system is linked to this survey. Comparative validation evidence against a calibrated static reference scale is required under AMC1 CAT.POL.MAB.100(e)(d).
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex items-center gap-1 overflow-x-auto border-b border-[#E2E8F0] bg-[#F8FAFC] px-5 py-2">
        {[
          { id: 'all' as const, label: 'All devices', count: audit.totalAuditedDevices },
          { id: 'defects' as const, label: 'Defects', count: audit.defectCount },
          { id: 'warnings' as const, label: 'Warnings', count: audit.warningCount },
          { id: 'valid' as const, label: 'Valid', count: audit.validCount },
        ].map((btn) => (
          <button
            key={btn.id}
            type="button"
            onClick={() => setStatusFilter(btn.id)}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 tabular-nums ${
              statusFilter === btn.id
                ? 'bg-white text-[#10243A] shadow-xs ring-1 ring-[#E2E8F0]'
                : 'text-[#64748B] hover:text-[#172B3A]'
            }`}
          >
            {btn.label} ({btn.count})
          </button>
        ))}
      </div>

      {rows.length === 0 ? (
        <div className="px-5 py-10 text-center text-xs text-[#64748B]">
          No devices match the selected calibration filter.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[920px] border-collapse text-left text-xs tabular-nums">
            <thead>
              <tr className="border-b border-[#E2E8F0] text-[11px] font-semibold text-[#64748B]">
                <th className="px-5 py-2.5">Device &amp; model</th>
                <th className="px-3 py-2.5">Certificate &amp; lab</th>
                <th className="px-3 py-2.5">Calibrated / expiry</th>
                <th className="px-3 py-2.5 text-right">Max dev / spec</th>
                <th className="px-3 py-2.5">Window</th>
                <th className="px-3 py-2.5 text-right">Records (OOW)</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-3 py-2.5">Checklist</th>
                <th className="px-5 py-2.5">Audit finding</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {rows.map((r) => (
                <tr key={r.deviceId} className="align-top hover:bg-[#FAFBFD]">
                  <td className="px-5 py-3">
                    <div className="font-mono font-semibold text-[#10243A]">{r.deviceId}</div>
                    <div className="text-[11px] text-[#475569]">
                      {r.manufacturer} {r.model}
                    </div>
                    {r.linkedStationIds.length > 0 && (
                      <div className="mt-0.5 font-mono text-[11px] text-[#2463A6]">
                        Stations: {r.linkedStationIds.join(', ')}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-3">
                    <div className="font-mono font-medium text-[#172B3A]">
                      {r.certificateRef || 'Missing'}
                    </div>
                    <div className="text-[11px] text-[#64748B]">{r.calibratedBy}</div>
                    <div className="text-[11px] text-[#64748B]">
                      Log: {r.verifiedLogRecord ? 'Verified' : 'Unverified'}
                    </div>
                  </td>
                  <td className="px-3 py-3 font-mono text-[11px] text-[#172B3A]">
                    <div>{r.calibrationDate || '—'}</div>
                    <div
                      className={
                        r.daysUntilExpiry !== null && r.daysUntilExpiry < 0
                          ? 'font-semibold text-[#C74646]'
                          : 'text-[#64748B]'
                      }
                    >
                      Exp: {r.expiryDate || '—'}
                    </div>
                    {r.daysUntilExpiry !== null && (
                      <div className="text-[#64748B]">
                        {r.daysUntilExpiry < 0
                          ? `${Math.abs(r.daysUntilExpiry)}d overdue`
                          : `${r.daysUntilExpiry}d left`}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-3 text-right font-mono text-[11px] text-[#172B3A]">
                    {r.maxDeviationKg !== null ? `${r.maxDeviationKg.toFixed(2)} kg` : 'N/A'}
                    <div className="text-[#64748B]">
                      ±{r.accuracySpecKg !== null ? r.accuracySpecKg.toFixed(2) : 'N/A'} kg
                    </div>
                  </td>
                  <td className="px-3 py-3 text-[11px]">
                    <span
                      className={
                        r.surveyWindowCovered
                          ? 'font-medium text-[#16845B]'
                          : 'font-semibold text-[#C74646]'
                      }
                    >
                      {r.surveyWindowCovered ? 'Covered' : 'Gap'}
                    </span>
                  </td>
                  <td className="px-3 py-3 text-right font-mono text-[#172B3A]">
                    {r.affectedPassengerCount} pax
                    {r.affectedBaggageCount > 0 ? ` · ${r.affectedBaggageCount} bag` : ''}
                    {r.outOfWindowMeasurementCount > 0 && (
                      <div className="text-[11px] font-semibold text-[#C74646]">
                        {r.outOfWindowMeasurementCount} out-of-window
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-3">{renderCalStatus(r.status)}</td>
                  <td className="px-3 py-3 font-mono text-[11px]">
                    <button
                      type="button"
                      onClick={onOpenChecklistItem}
                      className="text-[#2463A6] underline-offset-2 hover:underline"
                    >
                      {r.mappedChecklistOrders.map((o) => `#${String(o).padStart(2, '0')}`).join(', ')}
                    </button>
                  </td>
                  <td className="px-5 py-3 text-[11px] leading-relaxed text-[#475569] max-w-xs">
                    <div>{r.findings.join(' ')}</div>
                    {r.easaEquipmentCompliance && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            r.easaEquipmentCompliance.compliant
                              ? 'bg-emerald-50 text-[#16845B] ring-1 ring-emerald-200'
                              : 'bg-red-50 text-[#C74646] ring-1 ring-red-200'
                          }`}
                        >
                          {r.easaEquipmentCompliance.compliant
                            ? r.easaEquipmentCompliance.appliesPassengerCriteria
                              ? 'AMC2 specs pass'
                              : 'Baggage scope'
                            : 'AMC2 spec failure'}
                        </span>
                        <span className="font-mono text-[10px] text-[#64748B]">
                          tol ±{r.easaEquipmentCompliance.allowedToleranceAtRefLoadKg.toFixed(2)} kg @{r.easaEquipmentCompliance.referenceLoadKg} kg
                        </span>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};
