import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  Database,
  Download,
  Lock,
  RefreshCw,
  RotateCcw,
  Save,
  Shield,
  Upload,
} from 'lucide-react';
import { useAppStore, ROLE_PERMISSIONS } from '../store/useAppStore';
import type { UserRole } from '../types/domain';
import { StatusLabel } from '../components/InfoTooltip';
import {
  buildLocalWorkspaceBackupJson,
  detectLocalWorkspaces,
  type DetectedLocalWorkspace,
} from '../storage/localMigration';

export const SettingsPage: React.FC = () => {
  const {
    state,
    permissions,
    updateOrganisation,
    updateSettings,
    updateUserRole,
    exportWorkspaceBackup,
    importWorkspaceBackup,
    resetDemoWorkspace,
  } = useAppStore();

  const [orgDraft, setOrgDraft] = useState(state.organisation);
  const [settingsDraft, setSettingsDraft] = useState(state.settings);
  const [savedMsg, setSavedMsg] = useState('');
  const [importError, setImportError] = useState('');
  const [confirmReset, setConfirmReset] = useState(false);
  const [storageStatus, setStorageStatus] = useState<{
    mode: string;
    supabaseConfigured: boolean;
    authConfigured: boolean;
    message: string;
    missingEnvVars: string[];
  } | null>(null);
  const [storageLoading, setStorageLoading] = useState(false);
  const [localWorkspaces, setLocalWorkspaces] = useState<DetectedLocalWorkspace[]>([]);
  const [targetOrgId, setTargetOrgId] = useState(state.organisation.iataCode ? `org-${state.organisation.iataCode.toLowerCase()}` : '');

  const refreshStorageAndLocal = () => {
    setStorageLoading(true);
    if (typeof window !== 'undefined') {
      setLocalWorkspaces(detectLocalWorkspaces(window.localStorage));
    }
    fetch('/api/storage/status', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('Status check failed'))))
      .then((json) => setStorageStatus(json))
      .catch(() => setStorageStatus(null))
      .finally(() => setStorageLoading(false));
  };

  useEffect(() => {
    refreshStorageAndLocal();
  }, []);

  // Sync local form drafts whenever store resets or workspace backup is imported
  useEffect(() => {
    setOrgDraft(state.organisation);
  }, [state.organisation]);

  useEffect(() => {
    setSettingsDraft(state.settings);
  }, [state.settings]);

  const showNotice = (msg: string) => {
    setSavedMsg(msg);
    setImportError('');
    setTimeout(() => setSavedMsg(''), 4000);
  };

  const handleSaveOrg = (e: React.FormEvent) => {
    e.preventDefault();
    updateOrganisation(orgDraft);
    showNotice('Organisation profile saved.');
  };

  const handleSaveSettings = (e: React.FormEvent) => {
    e.preventDefault();
    updateSettings(settingsDraft);
    showNotice('Methodology profile, statistical defaults, and retention settings saved.');
  };

  const handleExportWorkspace = () => {
    const json = exportWorkspaceBackup();
    const blob = new Blob([json], { type: 'application/json;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `definite-weight-workspace-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showNotice('Exported workspace backup JSON.');
  };

  const handleImportWorkspaceFile = (file: File) => {
    setImportError('');
    const reader = new FileReader();
    reader.onload = () => {
      const res = importWorkspaceBackup(String(reader.result || ''));
      if (res.ok) {
        showNotice(`Restored workspace backup from "${file.name}".`);
      } else {
        setImportError(res.error || 'Failed to import workspace backup.');
      }
    };
    reader.readAsText(file);
  };

  const handleDownloadDetectedBackup = (ws: DetectedLocalWorkspace) => {
    const content = ws.validJson
      ? buildLocalWorkspaceBackupJson(ws.rawPayload, ws.key, ws.schemaVersion)
      : ws.rawPayload;
    const blob = new Blob([content], { type: 'application/json;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `definite-weight-${ws.key}-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showNotice(`Downloaded backup archive for "${ws.key}". Local storage was preserved.`);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-bold tracking-tight text-[#172B3A]">
            Settings &amp; Administration
          </h1>
          <p className="mt-1 text-sm text-[#64748B]">
            Organisation configuration, versioned methodology profiles, workspace backup/restore, role-based access control, and audit history.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setConfirmReset(true)}
          className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span>Reset Demo Workspace</span>
        </button>
      </div>

      {savedMsg && (
        <div className="flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-[#16845B]">
          <CheckCircle2 className="h-4 w-4" />
          <span>{savedMsg}</span>
        </div>
      )}

      {importError && (
        <div className="flex items-center gap-2 rounded-md border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-[#C74646]">
          <AlertTriangle className="h-4 w-4" />
          <span>{importError}</span>
        </div>
      )}

      {!permissions.canManageSettings && (
        <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
          Your active role lacks Administrator permissions; settings modifications are read-only. Switch profile in the sidebar to test Administrator controls.
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Organisation Profile */}
        <form
          onSubmit={handleSaveOrg}
          className="rounded-lg border border-[#E2E8F0] bg-white p-5"
        >
          <h2 className="text-base font-semibold text-[#172B3A]">Organisation Profile</h2>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-[#172B3A]">Organisation Name</label>
              <input
                type="text"
                disabled={!permissions.canManageSettings}
                value={orgDraft.name}
                onChange={(e) => setOrgDraft({ ...orgDraft, name: e.target.value })}
                className="w-full rounded border border-[#E2E8F0] px-3 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#172B3A]">IATA / ICAO</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  disabled={!permissions.canManageSettings}
                  value={orgDraft.iataCode}
                  onChange={(e) => setOrgDraft({ ...orgDraft, iataCode: e.target.value })}
                  className="w-1/2 rounded border border-[#E2E8F0] px-2.5 py-1.5 font-mono text-xs"
                />
                <input
                  type="text"
                  disabled={!permissions.canManageSettings}
                  value={orgDraft.icaoCode}
                  onChange={(e) => setOrgDraft({ ...orgDraft, icaoCode: e.target.value })}
                  className="w-1/2 rounded border border-[#E2E8F0] px-2.5 py-1.5 font-mono text-xs"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#172B3A]">Primary Base</label>
              <input
                type="text"
                disabled={!permissions.canManageSettings}
                value={orgDraft.primaryBase}
                onChange={(e) => setOrgDraft({ ...orgDraft, primaryBase: e.target.value })}
                className="w-full rounded border border-[#E2E8F0] px-2.5 py-1.5 text-xs"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-[#172B3A]">Default Regulatory Framework</label>
              <input
                type="text"
                disabled={!permissions.canManageSettings}
                value={orgDraft.regulatoryFramework}
                onChange={(e) => setOrgDraft({ ...orgDraft, regulatoryFramework: e.target.value })}
                className="w-full rounded border border-[#E2E8F0] px-2.5 py-1.5 text-xs"
              />
            </div>
          </div>
          {permissions.canManageSettings && (
            <button
              type="submit"
              className="mt-4 inline-flex items-center gap-1.5 rounded bg-[#2463A6] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#10243A]"
            >
              <Save className="h-3.5 w-3.5" /> Save Organisation
            </button>
          )}
        </form>

        {/* Versioned Methodology Profile & Thresholds */}
        <form
          onSubmit={handleSaveSettings}
          className="rounded-lg border border-[#E2E8F0] bg-white p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-[#172B3A]">
              Methodology Profile &amp; Governance Defaults
            </h2>
            <select
              aria-label="Load methodology preset"
              disabled={!permissions.canManageSettings}
              value={settingsDraft.methodology.id}
              onChange={(e) => {
                const chosen = settingsDraft.methodologyProfiles.find((p) => p.id === e.target.value);
                if (chosen) {
                  setSettingsDraft({ ...settingsDraft, methodology: { ...chosen } });
                }
              }}
              className="rounded border border-[#E2E8F0] bg-[#F5F7FA] px-2 py-1 text-[11px]"
            >
              {settingsDraft.methodologyProfiles.map((p) => (
                <option key={p.id} value={p.id}>
                  Preset: {p.profileName}
                </option>
              ))}
            </select>
          </div>

          <div className="mt-3 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-950">
            Configured regulatory references require verification against the applicable current rules and the operator&apos;s approved procedures.
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#172B3A]">Profile Name</label>
              <input
                type="text"
                disabled={!permissions.canManageSettings}
                value={settingsDraft.methodology.profileName}
                onChange={(e) =>
                  setSettingsDraft({
                    ...settingsDraft,
                    methodology: { ...settingsDraft.methodology, profileName: e.target.value },
                  })
                }
                className="w-full rounded border border-[#E2E8F0] px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#172B3A]">Version Label</label>
              <input
                type="text"
                disabled={!permissions.canManageSettings}
                value={settingsDraft.methodology.version}
                onChange={(e) =>
                  setSettingsDraft({
                    ...settingsDraft,
                    methodology: { ...settingsDraft.methodology, version: e.target.value },
                  })
                }
                className="w-full rounded border border-[#E2E8F0] px-2.5 py-1.5 font-mono text-xs"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-[#172B3A]">Regulatory Source</label>
              <input
                type="text"
                disabled={!permissions.canManageSettings}
                value={settingsDraft.methodology.regulatorySource}
                onChange={(e) =>
                  setSettingsDraft({
                    ...settingsDraft,
                    methodology: { ...settingsDraft.methodology, regulatorySource: e.target.value },
                  })
                }
                className="w-full rounded border border-[#E2E8F0] px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#172B3A]">Regulatory Revision Note</label>
              <input
                type="text"
                disabled={!permissions.canManageSettings}
                value={settingsDraft.methodology.regulatoryRevision}
                onChange={(e) =>
                  setSettingsDraft({
                    ...settingsDraft,
                    methodology: { ...settingsDraft.methodology, regulatoryRevision: e.target.value },
                  })
                }
                className="w-full rounded border border-[#E2E8F0] px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#172B3A]">Date Checked</label>
              <input
                type="date"
                disabled={!permissions.canManageSettings}
                value={settingsDraft.methodology.dateChecked}
                onChange={(e) =>
                  setSettingsDraft({
                    ...settingsDraft,
                    methodology: { ...settingsDraft.methodology, dateChecked: e.target.value },
                  })
                }
                className="w-full rounded border border-[#E2E8F0] px-2.5 py-1.5 font-mono text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#172B3A]">Default Confidence</label>
              <select
                disabled={!permissions.canManageSettings}
                value={settingsDraft.methodology.defaultConfidenceLevel}
                onChange={(e) =>
                  setSettingsDraft({
                    ...settingsDraft,
                    methodology: {
                      ...settingsDraft.methodology,
                      defaultConfidenceLevel: Number(e.target.value) as 90 | 95 | 98 | 99,
                    },
                  })
                }
                className="w-full rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs"
              >
                <option value={90}>90%</option>
                <option value={95}>95%</option>
                <option value={98}>98%</option>
                <option value={99}>99%</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#172B3A]">
                Large Aircraft Floor (Seats &ge; {settingsDraft.methodology.largeAircraftSeatThreshold})
              </label>
              <input
                type="number"
                disabled={!permissions.canManageSettings}
                value={settingsDraft.methodology.largeAircraftMinSample}
                onChange={(e) =>
                  setSettingsDraft({
                    ...settingsDraft,
                    methodology: {
                      ...settingsDraft.methodology,
                      largeAircraftMinSample: Number(e.target.value),
                    },
                  })
                }
                className="w-full rounded border border-[#E2E8F0] px-2.5 py-1.5 font-mono text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#172B3A]">Measurement Unit</label>
              <select
                disabled={!permissions.canManageSettings}
                value={settingsDraft.preferredMassUnit}
                onChange={(e) =>
                  setSettingsDraft({
                    ...settingsDraft,
                    preferredMassUnit: e.target.value as 'kg' | 'lb',
                  })
                }
                className="w-full rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="kg">Kilograms (kg)</option>
                <option value="lb">Pounds (lb)</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#172B3A]">Data Retention (Days)</label>
              <input
                type="number"
                min={30}
                disabled={!permissions.canManageSettings}
                value={settingsDraft.retentionDays}
                onChange={(e) =>
                  setSettingsDraft({ ...settingsDraft, retentionDays: Number(e.target.value) })
                }
                className="w-full rounded border border-[#E2E8F0] px-2.5 py-1.5 font-mono text-xs"
              />
            </div>
          </div>
          {permissions.canManageSettings && (
            <button
              type="submit"
              className="mt-4 inline-flex items-center gap-1.5 rounded bg-[#2463A6] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#10243A]"
            >
              <Save className="h-3.5 w-3.5" /> Save Methodology &amp; Preferences
            </button>
          )}
        </form>
      </div>

      {/* Workspace Backup Export & Restore */}
      <section className="rounded-lg border border-[#E2E8F0] bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-[#172B3A]">
              Workspace Backup Export &amp; Restore
            </h2>
            <p className="mt-0.5 text-xs text-[#64748B]">
              Export the full workspace (surveys, original &amp; edited measurements, audit trail, overrides, methodology snapshots) as JSON or restore a saved backup safely through schema migration.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleExportWorkspace}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-[#F5F7FA] px-3.5 py-2 text-xs font-semibold text-[#172B3A] hover:bg-[#EAF2FA]"
            >
              <Download className="h-3.5 w-3.5 text-[#2463A6]" />
              <span>Export Workspace JSON</span>
            </button>
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-[#2463A6] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#10243A]">
              <Upload className="h-3.5 w-3.5" />
              <span>Restore Backup JSON</span>
              <input
                type="file"
                aria-label="Restore workspace backup JSON"
                accept=".json,application/json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleImportWorkspaceFile(file);
                  e.target.value = '';
                }}
              />
            </label>
          </div>
        </div>
      </section>

      {/* Cloud Storage, Sync & Local-to-Cloud Migration */}
      <section
        id="cloud-storage-migration"
        className="rounded-lg border border-[#E2E8F0] bg-white p-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <Cloud className="h-4 w-4 text-[#2463A6]" />
              <h2 className="text-base font-semibold text-[#172B3A]">
                Cloud Storage, Sync &amp; Local-to-Cloud Migration
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-[#64748B]">
              Inspect live server storage status, verify local browser workspace checksums, download an archival JSON backup, and review prerequisites for migrating to Supabase PostgreSQL.
            </p>
          </div>
          <button
            type="button"
            onClick={refreshStorageAndLocal}
            disabled={storageLoading}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-[#F5F7FA] px-3 py-1.5 text-xs font-medium text-[#172B3A] hover:bg-[#EAF2FA] disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${storageLoading ? 'animate-spin' : ''}`} />
            <span>Refresh Status</span>
          </button>
        </div>

        <div
          className={`mt-4 rounded-md border px-3.5 py-2.5 text-xs ${
            storageStatus?.supabaseConfigured
              ? 'border-sky-200 bg-sky-50 text-[#10243A]'
              : 'border-amber-200 bg-amber-50 text-amber-950'
          }`}
        >
          <div className="font-semibold">
            {storageStatus?.supabaseConfigured
              ? 'Supabase PostgreSQL Configured (Authentication Required)'
              : 'DEMO — Local Browser Storage Only (Central Database Not Configured)'}
          </div>
          <p className="mt-1 text-[11px] leading-relaxed">
            {storageStatus?.message ||
              'Unable to confirm server storage status. Treat all current edits as local to this browser only.'}
          </p>
          {storageStatus && storageStatus.missingEnvVars.length > 0 && (
            <p className="mt-1 font-mono text-[11px]">
              Missing server env vars: {storageStatus.missingEnvVars.join(', ')}
            </p>
          )}
        </div>

        {/* Detected Local Workspaces */}
        <div className="mt-4">
          <h3 className="flex items-center gap-1.5 text-xs font-semibold text-[#172B3A]">
            <Database className="h-3.5 w-3.5 text-[#2463A6]" />
            <span>Detected Local Browser Workspaces ({localWorkspaces.length})</span>
          </h3>
          {localWorkspaces.length === 0 ? (
            <p className="mt-1.5 text-xs text-[#64748B]">
              No saved workspace keys found in this browser&apos;s localStorage yet.
            </p>
          ) : (
            <div className="mt-2 overflow-x-auto">
              <table className="w-full min-w-[640px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-[11px] font-semibold text-[#64748B]">
                    <th className="py-2 pr-3">Storage Key</th>
                    <th className="py-2 pr-3">Schema</th>
                    <th className="py-2 pr-3">Records</th>
                    <th className="py-2 pr-3">SHA-256 Checksum</th>
                    <th className="py-2 text-right">Archive</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {localWorkspaces.map((ws) => (
                    <tr key={ws.key}>
                      <td className="py-2.5 pr-3 font-mono text-[11px] text-[#10243A]">
                        {ws.key}
                        {!ws.validJson && (
                          <span className="ml-2 text-[#C74646]">(Malformed JSON)</span>
                        )}
                      </td>
                      <td className="py-2.5 pr-3">v{ws.schemaVersion}</td>
                      <td className="py-2.5 pr-3 text-[#64748B]">
                        {ws.validJson
                          ? `${ws.recordCounts.surveys} surveys · ${ws.recordCounts.passengerMeasurements} pax · ${ws.recordCounts.devices} devices`
                          : ws.parseError}
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-[11px] text-[#64748B]">
                        {ws.checksumSha256 ? `${ws.checksumSha256.slice(0, 16)}…` : 'Unavailable'}
                      </td>
                      <td className="py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => handleDownloadDetectedBackup(ws)}
                          className="inline-flex items-center gap-1 rounded border border-[#E2E8F0] bg-[#F5F7FA] px-2.5 py-1 text-[11px] font-medium text-[#172B3A] hover:bg-[#EAF2FA]"
                        >
                          <Download className="h-3 w-3 text-[#2463A6]" />
                          <span>Backup JSON</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Cloud Migration Action (Strictly Gated) */}
        <div className="mt-4 flex flex-wrap items-end justify-between gap-3 rounded-md border border-[#E2E8F0] bg-[#F5F7FA] p-3.5">
          <div className="min-w-[220px] flex-1">
            <label
              htmlFor="migration-org-id"
              className="mb-1 block text-[11px] font-semibold text-[#172B3A]"
            >
              Target Organisation ID (for authorised Supabase migration)
            </label>
            <input
              id="migration-org-id"
              type="text"
              value={targetOrgId}
              onChange={(e) => setTargetOrgId(e.target.value)}
              placeholder="e.g. org-lh"
              className="w-full max-w-xs rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 font-mono text-xs"
            />
          </div>
          <button
            type="button"
            disabled
            title="Live cloud migration requires Supabase server configuration and an authenticated Bearer session."
            className="inline-flex cursor-not-allowed items-center gap-1.5 rounded-md bg-slate-300 px-3.5 py-2 text-xs font-semibold text-slate-600"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>
              {storageStatus?.supabaseConfigured
                ? 'Migrate to Cloud (Sign-In Required)'
                : 'Migrate to Cloud (Unavailable in Demo Mode)'}
            </span>
          </button>
        </div>

        <p className="mt-3 text-[11px] leading-relaxed text-[#64748B]">
          <strong>Optimistic Locking &amp; Offline Policy:</strong> Concurrent cloud writes are protected by revision checks (<code className="font-mono">HTTP 409</code> on conflict) and idempotent SHA-256 migration tracking. Unsynchronised offline edits stay local and are never labelled saved to cloud. Local browser storage is never deleted automatically.
        </p>
      </section>

      {/* Data Minimisation & Privacy */}
      <section className="rounded-lg border border-[#E2E8F0] bg-white p-5">
        <div className="flex items-center gap-2 text-sm font-semibold text-[#10243A]">
          <Lock className="h-4 w-4 text-[#2463A6]" />
          <span>Data Minimisation &amp; Privacy Architecture</span>
        </div>
        <p className="mt-1.5 text-xs text-[#64748B]">
          This platform is designed around strict data minimisation: no passenger names, passport numbers, booking references (PNRs), or biometric identifiers are collected or displayed. Records use pseudonymous measurement IDs and retain original measurements alongside an immutable correction audit trail.
        </p>
      </section>

      {/* User Management & Roles Matrix */}
      <section className="rounded-lg border border-[#E2E8F0] bg-white p-5">
        <div className="mb-3 flex items-center gap-2">
          <Shield className="h-4 w-4 text-[#2463A6]" />
          <h2 className="text-base font-semibold text-[#172B3A]">User Management &amp; Role Permissions</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#E2E8F0] text-[11px] font-semibold text-[#64748B]">
                <th className="py-2 pr-3">User</th>
                <th className="py-2 pr-3">Department</th>
                <th className="py-2 pr-3">Assigned Role</th>
                <th className="py-2">Permitted Capabilities</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {state.users.map((u) => {
                const perms = ROLE_PERMISSIONS[u.role];
                const caps = [
                  perms.canManageSurveys && 'Surveys',
                  perms.canEditSampling && 'Sampling',
                  perms.canCollectData && 'Collection',
                  perms.canEditMeasurements && 'Edits',
                  perms.canResolveQuality && 'QA Review',
                  perms.canManageCompliance && 'Compliance',
                  perms.canGenerateReports && 'Reports',
                  perms.canManageSettings && 'Admin',
                ]
                  .filter(Boolean)
                  .join(' · ');
                return (
                  <tr key={u.id}>
                    <td className="py-2.5 pr-3">
                      <div className="font-semibold text-[#172B3A]">{u.name}</div>
                      <div className="text-[11px] text-[#64748B]">{u.email}</div>
                    </td>
                    <td className="py-2.5 pr-3 text-[#64748B]">{u.department}</td>
                    <td className="py-2.5 pr-3">
                      <select
                        aria-label={`Role for ${u.name}`}
                        disabled={!permissions.canManageSettings}
                        value={u.role}
                        onChange={(e) => updateUserRole(u.id, e.target.value as UserRole)}
                        className="rounded border border-[#E2E8F0] bg-white px-2 py-1 text-xs"
                      >
                        <option value="Administrator">Administrator</option>
                        <option value="Survey Manager">Survey Manager</option>
                        <option value="Data Collector">Data Collector</option>
                        <option value="Data Analyst">Data Analyst</option>
                        <option value="Reviewer">Reviewer</option>
                      </select>
                    </td>
                    <td className="py-2.5 text-[#64748B]">{caps}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Audit History */}
      <section className="rounded-lg border border-[#E2E8F0] bg-white p-5">
        <h2 className="mb-3 text-base font-semibold text-[#172B3A]">
          System Audit History ({state.auditEvents.length} events)
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[780px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#E2E8F0] text-[11px] font-semibold text-[#64748B]">
                <th className="py-2 pr-3">Timestamp</th>
                <th className="py-2 pr-3">Action</th>
                <th className="py-2 pr-3">User · Role</th>
                <th className="py-2 pr-3">Entity</th>
                <th className="py-2">Audit Summary</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {state.auditEvents.slice(0, 40).map((evt) => (
                <tr key={evt.id}>
                  <td className="py-2 pr-3 font-mono text-[11px] text-[#64748B] whitespace-nowrap">
                    {new Date(evt.timestamp).toLocaleString('en-GB')}
                  </td>
                  <td className="py-2 pr-3">
                    <StatusLabel status={evt.actionType} />
                  </td>
                  <td className="py-2 pr-3 whitespace-nowrap">
                    {evt.userName} ({evt.userRole})
                  </td>
                  <td className="py-2 pr-3 font-mono text-[11px] text-[#10243A]">{evt.entityId}</td>
                  <td className="py-2 text-[#172B3A]">{evt.summary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Confirm Reset Demo Workspace */}
      {confirmReset && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-lg border border-[#E2E8F0] bg-white p-6 shadow-xl">
            <h3 className="text-base font-semibold text-[#172B3A]">
              Reset Demonstration Workspace?
            </h3>
            <p className="mt-2 text-xs text-[#64748B]">
              This restores the three synthetic demonstration surveys (MUC–BKK, MUC–PVG, MUC–PEK) and clears locally added edits and imports.
            </p>
            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="rounded-md border border-[#E2E8F0] px-4 py-2 text-xs font-medium text-[#172B3A]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  resetDemoWorkspace();
                  setConfirmReset(false);
                  showNotice('Demonstration workspace reset to factory defaults.');
                }}
                className="rounded-md bg-[#C74646] px-4 py-2 text-xs font-semibold text-white hover:bg-red-700"
              >
                Reset Workspace
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
