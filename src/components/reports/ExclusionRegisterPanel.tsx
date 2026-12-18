import React, { useMemo, useState } from 'react';
import { Download, Search, X } from 'lucide-react';
import type { ExclusionEntryClass, ExclusionMappingSummary } from '../../types/domain';

interface ExclusionRegisterPanelProps {
  mapping: ExclusionMappingSummary;
  checklistOrderFilter: number | null;
  onClearChecklistOrderFilter: () => void;
  onExportCsv: () => void;
  onOpenChecklist: () => void;
}

export const ExclusionRegisterPanel: React.FC<ExclusionRegisterPanelProps> = ({
  mapping,
  checklistOrderFilter,
  onClearChecklistOrderFilter,
  onExportCsv,
  onOpenChecklist,
}) => {
  const [classFilter, setClassFilter] = useState<'all' | ExclusionEntryClass>('all');
  const [query, setQuery] = useState('');

  const filteredEntries = useMemo(() => {
    const q = query.trim().toLowerCase();
    return mapping.entries.filter((e) => {
      if (checklistOrderFilter !== null && !e.mappedChecklistOrders.includes(checklistOrderFilter)) {
        return false;
      }
      if (classFilter !== 'all' && e.exclusionClass !== classFilter) {
        return false;
      }
      if (q) {
        const hay = `${e.recordId} ${e.flightNumber} ${e.categoryLabel} ${e.reasonSummary} ${e.deviceId || ''} ${e.stationId || ''}`.toLowerCase();
        return hay.includes(q);
      }
      return true;
    });
  }, [mapping.entries, checklistOrderFilter, classFilter, query]);

  return (
    <div className="min-w-0 space-y-6">
      {/* Category Rollup Table */}
      <section className="min-w-0 rounded-lg border border-[#E2E8F0] bg-white">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E2E8F0] px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-[#172B3A]">
              Exclusion Register &amp; Regulatory Mapping
            </h2>
            <p className="mt-0.5 text-xs text-[#64748B] tabular-nums">
              {mapping.ineligiblePassengerCount} ineligible pax ({mapping.explicitlyExcludedCount} explicit) ·{' '}
              {mapping.gateRejectedCount} gate rejections ·{' '}
              {mapping.samplingDeclinedCount + mapping.samplingUnavailableCount} sampling non-responses ·{' '}
              {mapping.cohortSeparatedNonAdultCount} non-adult cohort-separated ·{' '}
              {mapping.reviewerOverrideCount} accepted exception{mapping.reviewerOverrideCount === 1 ? '' : 's'}
            </p>
          </div>

          <button
            type="button"
            onClick={onExportCsv}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-medium text-[#172B3A] hover:bg-[#F5F7FA] whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5 text-[#2463A6]" aria-hidden="true" />
            <span>Export exclusion CSV</span>
          </button>
        </div>

        {/* Retained Outlier Audit Proof */}
        <div className="border-b border-[#E2E8F0] bg-[#F8FAFC] px-5 py-2.5 text-xs text-[#475569]">
          <strong className="text-[#10243A]">Outlier retention proof:</strong>{' '}
          {mapping.retainedOutlierCount > 0 ? (
            <>
              {mapping.retainedOutlierCount} plausible 1.5×IQR statistical outlier
              {mapping.retainedOutlierCount === 1 ? ' is' : 's are'} flagged for sensitivity review and{' '}
              <strong>retained</strong> in baseline calculations (never automatically deleted):{' '}
              <span className="font-mono text-[#172B3A]">
                {mapping.retainedOutlierRecordIds.join(', ')}
              </span>
              .
            </>
          ) : (
            'Zero 1.5×IQR statistical outliers detected among survey-eligible records. Flagged outliers are never automatically deleted.'
          )}
        </div>

        {mapping.rollups.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-left text-xs tabular-nums">
              <thead>
                <tr className="border-b border-[#E2E8F0] text-[11px] font-semibold text-[#64748B]">
                  <th className="px-5 py-2">Disposition category</th>
                  <th className="px-3 py-2">Class</th>
                  <th className="px-3 py-2 text-right">Count</th>
                  <th className="px-3 py-2">Mapped checklist</th>
                  <th className="px-5 py-2">Regulatory reference</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {mapping.rollups.map((r) => (
                  <tr key={`${r.exclusionClass}-${r.categoryCode}`} className="hover:bg-[#FAFBFD]">
                    <td className="px-5 py-2.5 font-medium text-[#172B3A]">{r.categoryLabel}</td>
                    <td className="px-3 py-2.5 text-[#475569]">{r.exclusionClass}</td>
                    <td className="px-3 py-2.5 text-right font-mono font-semibold text-[#10243A]">
                      {r.count}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[11px]">
                      <button
                        type="button"
                        onClick={onOpenChecklist}
                        className="text-[#2463A6] underline-offset-2 hover:underline"
                      >
                        {r.mappedChecklistOrders.map((o) => `#${String(o).padStart(2, '0')}`).join(', ')}
                      </button>
                    </td>
                    <td className="px-5 py-2.5 text-[#64748B]">{r.regulatoryRef}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Itemized Register */}
      <section className="min-w-0 rounded-lg border border-[#E2E8F0] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] px-5 py-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-[#172B3A]">
              Itemized Audit Trail ({filteredEntries.length})
            </h3>
            {checklistOrderFilter !== null && (
              <button
                type="button"
                onClick={onClearChecklistOrderFilter}
                className="inline-flex items-center gap-1 rounded border border-blue-200 bg-[#EAF2FA] px-2 py-0.5 text-xs font-medium text-[#10243A] hover:bg-blue-100"
              >
                <span>Filtered: Checklist #{String(checklistOrderFilter).padStart(2, '0')}</span>
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            )}
          </div>

          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
            <div className="relative min-w-0 max-w-full flex-1 sm:flex-initial">
              <Search
                className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Search exclusion register"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search record, flight, device..."
                className="w-full min-w-0 rounded border border-[#E2E8F0] bg-white py-1.5 pr-2.5 pl-8 text-xs text-[#172B3A] placeholder:text-[#94A3B8] sm:w-56"
              />
            </div>

            <label htmlFor="exc-class-filter" className="sr-only">
              Filter by exclusion class
            </label>
            <select
              id="exc-class-filter"
              value={classFilter}
              onChange={(e) => setClassFilter(e.target.value as 'all' | ExclusionEntryClass)}
              className="min-w-0 max-w-full rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-medium text-[#172B3A]"
            >
              <option value="all">All dispositions</option>
              <option value="Excluded / Ineligible">Excluded / Ineligible</option>
              <option value="Gate Rejected">Gate Rejected</option>
              <option value="Non-Response (No Replacement)">Non-Response (No Replacement)</option>
              <option value="Reviewer Override (Accepted)">Reviewer Override (Accepted)</option>
              <option value="Cohort Separation (Retained)">Cohort Separation (Retained)</option>
            </select>
          </div>
        </div>

        {filteredEntries.length === 0 ? (
          <div className="px-5 py-10 text-center text-xs text-[#64748B]">
            No exclusion or disposition entries match the active filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[940px] border-collapse text-left text-xs tabular-nums">
              <thead>
                <tr className="border-b border-[#E2E8F0] text-[11px] font-semibold text-[#64748B]">
                  <th className="px-5 py-2.5">Record / flight</th>
                  <th className="px-3 py-2.5">Category</th>
                  <th className="px-3 py-2.5">Device / station</th>
                  <th className="px-3 py-2.5 text-right">Orig / meas mass</th>
                  <th className="px-3 py-2.5">Review status</th>
                  <th className="px-3 py-2.5">Checklist</th>
                  <th className="px-5 py-2.5">Audit justification</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {filteredEntries.map((e) => (
                  <tr key={e.id} className="align-top hover:bg-[#FAFBFD]">
                    <td className="px-5 py-2.5">
                      <div className="font-mono font-semibold text-[#10243A]">{e.recordId}</div>
                      <div className="text-[11px] text-[#64748B]">
                        {e.flightNumber} · {e.date}
                        {e.passengerCategory ? ` · ${e.passengerCategory}` : ''}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-medium text-[#172B3A]">{e.categoryLabel}</div>
                      <div className="text-[11px] text-[#64748B]">{e.recordType}</div>
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[11px] text-[#475569]">
                      {e.deviceId || '—'}
                      {e.stationId ? <div className="text-[#2463A6]">{e.stationId}</div> : null}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-[11px] text-[#172B3A]">
                      {e.originalMassKg !== null
                        ? `${e.originalMassKg.toFixed(1)} / ${e.measuredMassKg !== null ? e.measuredMassKg.toFixed(1) : 'N/A'} ${e.unit || 'kg'}`
                        : '—'}
                    </td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`font-semibold ${
                          e.exclusionClass === 'Cohort Separation (Retained)'
                            ? 'text-[#2463A6]'
                            : e.exclusionClass === 'Reviewer Override (Accepted)'
                            ? 'text-[#16845B]'
                            : e.exclusionClass === 'Non-Response (No Replacement)'
                            ? 'text-[#D98B20]'
                            : 'text-[#C74646]'
                        }`}
                      >
                        {e.reviewStatus}
                      </span>
                      {e.reviewerName && (
                        <div className="text-[11px] text-[#64748B]">By {e.reviewerName}</div>
                      )}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[11px] text-[#2463A6]">
                      {e.mappedChecklistOrders.map((o) => `#${String(o).padStart(2, '0')}`).join(', ')}
                    </td>
                    <td className="px-5 py-2.5 text-[11px] leading-relaxed text-[#475569] max-w-sm">
                      {e.reasonSummary}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
