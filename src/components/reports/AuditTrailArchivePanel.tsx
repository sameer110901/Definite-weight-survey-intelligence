import React, { useEffect, useMemo, useState } from 'react';
import type { AuditEvent, GeneratedReport } from '../../types/domain';
import {
  createWorkspaceRepository,
  type AuditMigrationStateInfo,
  type AuthoritativeAuditEventItem,
} from '../../storage/workspaceRepository';
import { StatusLabel } from '../InfoTooltip';

interface AuditTrailArchivePanelProps {
  reports: GeneratedReport[];
  events: AuditEvent[];
  totalAuditEventCount: number;
  activeSurveyId: string;
  storageMode?: 'demo' | 'production';
  selectedOrganisationId?: string | null;
  cloudRevision?: number;
  canMigrateLegacyAudit?: boolean;
  onSessionExpired?: () => void;
}

const AUDIT_PAGE_SIZE = 25;

function fmtKg(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'N/A';
  return `${val.toFixed(2)} kg`;
}

function fmtUtc(iso: string | undefined): string {
  if (!iso) return 'N/A';
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso;
  return `${new Date(parsed).toISOString().replace('T', ' ').slice(0, 19)}Z`;
}

export const AuditTrailArchivePanel: React.FC<AuditTrailArchivePanelProps> = ({
  reports,
  events,
  totalAuditEventCount,
  activeSurveyId,
  storageMode = 'demo',
  selectedOrganisationId = null,
  cloudRevision = 0,
  canMigrateLegacyAudit = false,
  onSessionExpired,
}) => {
  const [scope, setScope] = useState<'all' | 'survey'>('all');
  const [auditScope, setAuditScope] = useState<'survey' | 'all'>('survey');
  const [page, setPage] = useState(1);

  // Authoritative PostgreSQL audit state (Production mode)
  const [dbEvents, setDbEvents] = useState<AuthoritativeAuditEventItem[]>([]);
  const [dbTotal, setDbTotal] = useState(0);
  const [dbLoading, setDbLoading] = useState(false);
  const [dbError, setDbError] = useState<string | null>(null);
  const [hasUnmigratedLegacy, setHasUnmigratedLegacy] = useState(false);
  const [unmigratedLegacyCount, setUnmigratedLegacyCount] = useState(0);
  const [auditMigrationState, setAuditMigrationState] = useState<AuditMigrationStateInfo | null>(
    null
  );
  const [migratingLegacy, setMigratingLegacy] = useState(false);
  const [migrationMessage, setMigrationMessage] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const isProd = storageMode === 'production' && Boolean(selectedOrganisationId);

  useEffect(() => {
    setPage(1);
  }, [activeSurveyId, selectedOrganisationId, auditScope, storageMode]);

  useEffect(() => {
    if (!isProd || !selectedOrganisationId) return;
    let cancelled = false;
    setDbLoading(true);
    setDbError(null);
    const repo = createWorkspaceRepository({
      mode: 'production',
      organisationId: selectedOrganisationId,
      useCookieSession: true,
      onSessionExpired,
    });
    void repo
      .listAuditEvents({
        page,
        pageSize: AUDIT_PAGE_SIZE,
        surveyId: auditScope === 'survey' ? activeSurveyId : null,
      })
      .then((res) => {
        if (cancelled) return;
        setDbLoading(false);
        if (!res.ok) {
          setDbError(res.error || 'Failed to load authoritative database audit trail.');
          return;
        }
        setDbEvents(res.events);
        setDbTotal(res.total);
        setHasUnmigratedLegacy(res.hasUnmigratedLegacy);
        setUnmigratedLegacyCount(res.unmigratedLegacyCount);
        setAuditMigrationState(res.auditMigrationState || null);
      });
    return () => {
      cancelled = true;
    };
  }, [
    isProd,
    selectedOrganisationId,
    activeSurveyId,
    auditScope,
    page,
    cloudRevision,
    refreshTick,
    onSessionExpired,
  ]);

  const handleMigrateLegacyAudit = async () => {
    if (!isProd || !selectedOrganisationId || migratingLegacy) return;
    setMigratingLegacy(true);
    setMigrationMessage(null);
    const repo = createWorkspaceRepository({
      mode: 'production',
      organisationId: selectedOrganisationId,
      useCookieSession: true,
      onSessionExpired,
    });
    const res = await repo.migrateLegacyAuditEvents();
    setMigratingLegacy(false);
    setMigrationMessage(res.message);
    if (res.ok) {
      setRefreshTick((t) => t + 1);
    }
  };

  const visibleReports = useMemo(() => {
    const list = scope === 'survey' ? reports.filter((r) => r.surveyId === activeSurveyId) : reports;
    return list.slice().sort((a, b) => Date.parse(b.generatedAt) - Date.parse(a.generatedAt));
  }, [reports, scope, activeSurveyId]);

  const surveyReportCount = useMemo(
    () => reports.filter((r) => r.surveyId === activeSurveyId).length,
    [reports, activeSurveyId]
  );

  // Demo mode pagination over local chain-of-custody events
  const totalDemoPages = Math.max(1, Math.ceil(events.length / AUDIT_PAGE_SIZE));
  const safeDemoPage = Math.min(page, totalDemoPages);
  const visibleDemoEvents = useMemo(() => {
    const start = (safeDemoPage - 1) * AUDIT_PAGE_SIZE;
    return events.slice(start, start + AUDIT_PAGE_SIZE);
  }, [events, safeDemoPage]);

  const totalDbPages = Math.max(1, Math.ceil(dbTotal / AUDIT_PAGE_SIZE));
  const totalPages = isProd ? totalDbPages : totalDemoPages;
  const currentPage = isProd ? page : safeDemoPage;

  return (
    <div className="min-w-0 space-y-6">
      {/* Generated Evidence Package & Report Archive */}
      <section className="min-w-0 rounded-lg border border-[#E2E8F0] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-[#172B3A]">
              Generated Evidence Package &amp; Report Archive
            </h2>
            <p className="mt-0.5 text-xs text-[#64748B] tabular-nums">
              {reports.length} archived artifact{reports.length === 1 ? '' : 's'} total · {surveyReportCount} for
              current survey
            </p>
          </div>

          <div className="inline-flex rounded-md border border-[#E2E8F0] bg-[#F5F7FA] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setScope('all')}
              className={`rounded px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                scope === 'all' ? 'bg-white text-[#10243A] shadow-xs' : 'text-[#64748B] hover:text-[#172B3A]'
              }`}
            >
              All surveys ({reports.length})
            </button>
            <button
              type="button"
              onClick={() => setScope('survey')}
              className={`rounded px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                scope === 'survey' ? 'bg-white text-[#10243A] shadow-xs' : 'text-[#64748B] hover:text-[#172B3A]'
              }`}
            >
              Current survey ({surveyReportCount})
            </button>
          </div>
        </div>

        {visibleReports.length === 0 ? (
          <div className="px-5 py-10 text-center text-xs text-[#64748B]">
            No evidence packages or reports have been archived for this filter yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] border-collapse text-left text-xs tabular-nums">
              <thead>
                <tr className="border-b border-[#E2E8F0] text-[11px] font-medium text-[#64748B]">
                  <th className="py-2.5 pl-5 pr-3">Package / Report ID</th>
                  <th className="py-2.5 pr-3">Type · Survey</th>
                  <th className="py-2.5 pr-3">Population · CI</th>
                  <th className="py-2.5 pr-3 text-right">n · Mean</th>
                  <th className="py-2.5 pr-3">SHA-256</th>
                  <th className="py-2.5 pr-3">Calibration · Exclusions</th>
                  <th className="py-2.5 pr-3">Generated UTC</th>
                  <th className="py-2.5 pl-2 pr-5 text-right">Sufficiency</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {visibleReports.map((r) => (
                  <tr
                    key={r.id}
                    className={r.surveyId === activeSurveyId ? 'bg-[#F8FAFC]' : undefined}
                  >
                    <td className="py-2.5 pl-5 pr-3 font-mono font-semibold text-[#10243A] whitespace-nowrap">
                      {r.id}
                      <div className="text-[10px] font-normal text-[#64748B]">v{r.versionNumber}</div>
                    </td>
                    <td className="py-2.5 pr-3">
                      <div className="font-medium text-[#172B3A]">
                        {r.packageType || 'Standard Survey Report'}
                      </div>
                      <div className="text-[11px] text-[#64748B]">
                        {r.surveyReference} · {r.surveyName}
                      </div>
                    </td>
                    <td className="py-2.5 pr-3 text-[#172B3A] whitespace-nowrap">
                      {r.selectedPopulationLabel || 'All adults'} · {r.confidenceLevel || 95}% CI
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono whitespace-nowrap">
                      {r.totalObservations} · {fmtKg(r.meanKg)}
                    </td>
                    <td
                      className="py-2.5 pr-3 font-mono text-[11px] text-[#475569] whitespace-nowrap"
                      title={r.packageIntegrityDigest || 'Legacy report (no digest recorded)'}
                    >
                      {r.packageIntegrityDigest ? `${r.packageIntegrityDigest.slice(0, 12)}…` : 'Legacy'}
                    </td>
                    <td className="py-2.5 pr-3 text-[11px] text-[#475569] whitespace-nowrap">
                      {r.calibrationValidationStatus || 'Not recorded'}
                      {typeof r.mappedExclusionCount === 'number'
                        ? ` · ${r.mappedExclusionCount} mapped`
                        : ''}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[11px] text-[#64748B] whitespace-nowrap">
                      {fmtUtc(r.generatedAt)}
                    </td>
                    <td className="py-2.5 pl-2 pr-5 text-right whitespace-nowrap">
                      <StatusLabel status={r.sampleSufficiencyLabel} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Immutable Audit Trail & Chain of Custody */}
      <section className="min-w-0 rounded-lg border border-[#E2E8F0] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-[#172B3A]">
              {isProd
                ? 'Authoritative Database Audit Ledger'
                : 'Survey Audit Trail & Chain of Custody'}
            </h2>
            <p className="mt-0.5 text-xs text-[#64748B] tabular-nums">
              {isProd
                ? `Append-only PostgreSQL audit_events ledger for ${selectedOrganisationId} · ${dbTotal} authoritative record${dbTotal === 1 ? '' : 's'} (page ${currentPage} of ${totalPages})`
                : `Demo local mode · showing ${visibleDemoEvents.length} of ${totalAuditEventCount} recorded event${totalAuditEventCount === 1 ? '' : 's'} linked to this survey and its Smart Stations.`}
            </p>
          </div>

          {isProd && (
            <div className="inline-flex rounded-md border border-[#E2E8F0] bg-[#F5F7FA] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setAuditScope('survey')}
                className={`rounded px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                  auditScope === 'survey'
                    ? 'bg-white text-[#10243A] shadow-xs'
                    : 'text-[#64748B] hover:text-[#172B3A]'
                }`}
              >
                Current survey
              </button>
              <button
                type="button"
                onClick={() => setAuditScope('all')}
                className={`rounded px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                  auditScope === 'all'
                    ? 'bg-white text-[#10243A] shadow-xs'
                    : 'text-[#64748B] hover:text-[#172B3A]'
                }`}
              >
                All organisation
              </button>
            </div>
          )}
        </div>

        {isProd && hasUnmigratedLegacy && auditMigrationState?.status !== 'completed' && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-amber-200 bg-amber-50 px-5 py-3 text-xs text-amber-900">
            <div>
              <strong>Unmigrated legacy audit history detected:</strong> {unmigratedLegacyCount}{' '}
              embedded historical snapshot event{unmigratedLegacyCount === 1 ? '' : 's'} have not
              yet been imported into the authoritative database ledger. Unverified historical actors
              are preserved as <em>Legacy Imported</em> without fabricating verified authority.
            </div>
            {canMigrateLegacyAudit && (
              <button
                type="button"
                disabled={migratingLegacy}
                onClick={() => void handleMigrateLegacyAudit()}
                className="rounded border border-amber-300 bg-white px-3 py-1.5 font-semibold text-amber-950 hover:bg-amber-100 disabled:opacity-50 whitespace-nowrap"
              >
                {migratingLegacy ? 'Migrating…' : 'Migrate Legacy Audit Records'}
              </button>
            )}
          </div>
        )}

        {isProd &&
          auditMigrationState?.status === 'completed' &&
          auditMigrationState.unresolvedCount > 0 && (
            <div className="border-b border-[#E2E8F0] bg-[#F8FAFC] px-5 py-2.5 text-xs text-[#475569]">
              Legacy snapshot audit migration completed ({auditMigrationState.newlyImportedCount}{' '}
              imported, {auditMigrationState.existingCanonicalMatches} matched existing ledger).{' '}
              {auditMigrationState.unresolvedCount} record
              {auditMigrationState.unresolvedCount === 1 ? '' : 's'} marked{' '}
              <em>Legacy Imported</em> for review.
            </div>
          )}

        {migrationMessage && (
          <div className="border-b border-[#E2E8F0] bg-[#EAF2FA] px-5 py-2.5 text-xs text-[#10243A]">
            {migrationMessage}
          </div>
        )}

        {isProd ? (
          dbLoading ? (
            <div className="px-5 py-10 text-center text-xs text-[#64748B]">
              Loading authoritative audit ledger from database…
            </div>
          ) : dbError ? (
            <div className="px-5 py-8 text-center text-xs text-[#C74646]">{dbError}</div>
          ) : dbEvents.length === 0 ? (
            <div className="px-5 py-10 text-center text-xs text-[#64748B]">
              No authoritative database audit records match this filter yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] border-collapse text-left text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-[11px] font-medium text-[#64748B]">
                    <th className="py-2.5 pl-5 pr-3">UTC timestamp</th>
                    <th className="py-2.5 pr-3">Actor &amp; verified role</th>
                    <th className="py-2.5 pr-3">Action</th>
                    <th className="py-2.5 pr-3">Entity</th>
                    <th className="py-2.5 pr-5">Summary &amp; traceability</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {dbEvents.map((ev) => (
                    <tr key={ev.id}>
                      <td className="py-2 pl-5 pr-3 font-mono text-[11px] text-[#64748B] whitespace-nowrap">
                        {fmtUtc(ev.occurredAt)}
                      </td>
                      <td className="py-2 pr-3 whitespace-nowrap">
                        {ev.isLegacyImported ? (
                          <>
                            <div className="font-medium text-[#172B3A]">
                              {ev.legacyActorName || 'Unverified Legacy Actor'}
                            </div>
                            <div className="text-[11px] text-amber-800">
                              Legacy Imported ({ev.legacyActorRole || 'Unknown Role'})
                            </div>
                          </>
                        ) : (
                          <>
                            <div className="font-mono text-[11px] text-[#172B3A]">{ev.actorId}</div>
                            <div className="text-[11px] text-[#64748B]">{ev.actorRole}</div>
                          </>
                        )}
                      </td>
                      <td className="py-2 pr-3 font-medium text-[#10243A] whitespace-nowrap">
                        {ev.action}
                      </td>
                      <td className="py-2 pr-3 font-mono text-[11px] text-[#64748B] whitespace-nowrap">
                        {ev.entityType} · {ev.entityId}
                      </td>
                      <td className="py-2 pr-5 text-[#475569]">
                        <div>{ev.summary || '—'}</div>
                        {(ev.previousValue || ev.newValue) && (
                          <div className="mt-0.5 font-mono text-[11px] text-[#64748B]">
                            {ev.previousValue ? `Prev: ${ev.previousValue}` : ''}
                            {ev.previousValue && ev.newValue ? ' → ' : ''}
                            {ev.newValue ? `New: ${ev.newValue}` : ''}
                          </div>
                        )}
                        {ev.correctionOfEventId && (
                          <div className="mt-0.5 text-[11px] text-[#2463A6]">
                            Amends <span className="font-mono">{ev.correctionOfEventId}</span>
                            {ev.correctionReason ? ` — ${ev.correctionReason}` : ''}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : visibleDemoEvents.length === 0 ? (
          <div className="px-5 py-10 text-center text-xs text-[#64748B]">
            No audit trail events recorded for this survey yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] border-collapse text-left text-xs tabular-nums">
              <thead>
                <tr className="border-b border-[#E2E8F0] text-[11px] font-medium text-[#64748B]">
                  <th className="py-2.5 pl-5 pr-3">UTC timestamp</th>
                  <th className="py-2.5 pr-3">User &amp; role</th>
                  <th className="py-2.5 pr-3">Action type</th>
                  <th className="py-2.5 pr-3">Entity ID</th>
                  <th className="py-2.5 pr-5">Summary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {visibleDemoEvents.map((ev) => (
                  <tr key={ev.id}>
                    <td className="py-2 pl-5 pr-3 font-mono text-[11px] text-[#64748B] whitespace-nowrap">
                      {fmtUtc(ev.timestamp)}
                    </td>
                    <td className="py-2 pr-3 whitespace-nowrap">
                      <div className="font-medium text-[#172B3A]">{ev.userName}</div>
                      <div className="text-[11px] text-[#64748B]">{ev.userRole}</div>
                    </td>
                    <td className="py-2 pr-3 font-medium text-[#10243A] whitespace-nowrap">
                      {ev.actionType}
                    </td>
                    <td className="py-2 pr-3 font-mono text-[11px] text-[#64748B] whitespace-nowrap">
                      {ev.entityId}
                    </td>
                    <td className="py-2 pr-5 text-[#475569]">{ev.summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {totalPages > 1 && (
          <div className="flex items-center justify-between border-t border-[#E2E8F0] px-5 py-3 text-xs text-[#64748B]">
            <span className="tabular-nums">
              Page {currentPage} of {totalPages}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={currentPage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="rounded border border-[#E2E8F0] bg-white px-2.5 py-1 font-medium text-[#172B3A] hover:bg-[#F5F7FA] disabled:opacity-40"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={currentPage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="rounded border border-[#E2E8F0] bg-white px-2.5 py-1 font-medium text-[#172B3A] hover:bg-[#F5F7FA] disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
