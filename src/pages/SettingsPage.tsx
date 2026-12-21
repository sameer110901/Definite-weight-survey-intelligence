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
import type { RegulatorySourceEntry, UserRole } from '../types/domain';
import { DEFAULT_REGULATORY_SOURCES } from '../data/seedData';
import { StatusLabel } from '../components/InfoTooltip';
import {
  buildLocalWorkspaceBackupJson,
  detectLocalWorkspaces,
  type DetectedLocalWorkspace,
} from '../storage/localMigration';
import {
  createWorkspaceRepository,
  type AuditMigrationStateInfo,
  type AuthoritativeAuditEventItem,
} from '../storage/workspaceRepository';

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
    storageMode,
    workspaceViewState,
    hasUnsavedCloudChanges,
    canInitializeEmptyWorkspace,
    supabaseConfigured,
    authUser,
    authOrganisations,
    selectedOrganisationId,
    cloudSyncState,
    cloudRevision,
    cloudLastSavedAt,
    cloudError,
    conflictMessage,
    signIn,
    signOut,
    selectOrganisation,
    initializeCloudWorkspace,
    reloadCloudWorkspace,
    saveCloudWorkspace,
    migrateLocalWorkspaceToCloud,
  } = useAppStore();

  const [orgDraft, setOrgDraft] = useState(state.organisation);
  const [settingsDraft, setSettingsDraft] = useState(state.settings);
  const [savedMsg, setSavedMsg] = useState('');
  const [importError, setImportError] = useState('');
  const [confirmReset, setConfirmReset] = useState(false);
  const [storageStatus, setStorageStatus] = useState<{
    mode: string;
    appEnv?: string;
    supabaseProjectRef?: string | null;
    stagingGuardrailOk?: boolean;
    stagingGuardrailError?: string | null;
    supabaseConfigured: boolean;
    authConfigured: boolean;
    message: string;
    missingEnvVars: string[];
  } | null>(null);
  const [storageLoading, setStorageLoading] = useState(false);
  const [dbAuditEvents, setDbAuditEvents] = useState<AuthoritativeAuditEventItem[]>([]);
  const [dbAuditTotal, setDbAuditTotal] = useState(0);
  const [dbAuditMigrationState, setDbAuditMigrationState] =
    useState<AuditMigrationStateInfo | null>(null);
  const [dbAuditLoading, setDbAuditLoading] = useState(false);
  const [dbAuditError, setDbAuditError] = useState<string | null>(null);
  const [localWorkspaces, setLocalWorkspaces] = useState<DetectedLocalWorkspace[]>([]);
  const [targetOrgId, setTargetOrgId] = useState(
    selectedOrganisationId ||
      (state.organisation.iataCode ? `org-${state.organisation.iataCode.toLowerCase()}` : '')
  );
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authMessage, setAuthMessage] = useState('');
  const [showMigrateConfirm, setShowMigrateConfirm] = useState(false);
  const [allowOverwriteMigration, setAllowOverwriteMigration] = useState(false);
  const [migrating, setMigrating] = useState(false);
  const [migrationResultMsg, setMigrationResultMsg] = useState('');
  const [pendingSwitchOrgId, setPendingSwitchOrgId] = useState<string | null>(null);
  const [switchingOrg, setSwitchingOrg] = useState(false);

  useEffect(() => {
    if (selectedOrganisationId) {
      setTargetOrgId(selectedOrganisationId);
    }
  }, [selectedOrganisationId]);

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

  useEffect(() => {
    if (storageMode !== 'production' || !selectedOrganisationId) {
      setDbAuditEvents([]);
      setDbAuditTotal(0);
      setDbAuditMigrationState(null);
      setDbAuditError(null);
      return;
    }
    let cancelled = false;
    setDbAuditLoading(true);
    setDbAuditError(null);
    const repo = createWorkspaceRepository({
      mode: 'production',
      organisationId: selectedOrganisationId,
      useCookieSession: true,
    });
    void repo
      .listAuditEvents({ page: 1, pageSize: 40 })
      .then((res) => {
        if (cancelled) return;
        setDbAuditLoading(false);
        if (!res.ok) {
          setDbAuditError(res.error || 'Failed to load authoritative audit trail.');
          return;
        }
        setDbAuditEvents(res.events);
        setDbAuditTotal(res.total);
        setDbAuditMigrationState(res.auditMigrationState || null);
      })
      .catch(() => {
        if (!cancelled) {
          setDbAuditLoading(false);
          setDbAuditError('Failed to load authoritative audit trail.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [storageMode, selectedOrganisationId, cloudRevision]);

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
            storageStatus?.stagingGuardrailOk === false
              ? 'border-red-300 bg-red-50 text-red-950'
              : storageStatus?.supabaseConfigured
              ? storageStatus?.appEnv === 'staging'
                ? 'border-amber-300 bg-amber-50 text-amber-950'
                : 'border-sky-200 bg-sky-50 text-[#10243A]'
              : 'border-amber-200 bg-amber-50 text-amber-950'
          }`}
        >
          <div className="flex flex-wrap items-center gap-2 font-semibold">
            <span>
              {storageStatus?.supabaseConfigured
                ? 'Supabase PostgreSQL Configured (Authentication Required)'
                : 'DEMO — Local Browser Storage Only (Central Database Not Configured)'}
            </span>
            {storageStatus?.appEnv === 'staging' && (
              <span className="rounded border border-amber-300 bg-white px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-amber-900">
                STAGING{storageStatus.supabaseProjectRef ? ` · ${storageStatus.supabaseProjectRef}` : ''}
              </span>
            )}
          </div>
          <p className="mt-1 text-[11px] leading-relaxed">
            {storageStatus?.message ||
              'Unable to confirm server storage status. Treat all current edits as local to this browser only.'}
          </p>
          {storageStatus?.stagingGuardrailError && (
            <p className="mt-1 text-[11px] font-semibold text-[#C74646]">
              {storageStatus.stagingGuardrailError}
            </p>
          )}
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

        {/* Authentication & Organisation Selection */}
        <div className="mt-4 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-[#172B3A]">
                Cloud Authentication &amp; Organisation Workspace
              </div>
              <p className="text-[11px] text-[#64748B]">
                Sessions use HttpOnly server cookies (access tokens are never stored in browser localStorage).
              </p>
            </div>
            <span className="text-[11px] font-semibold text-[#10243A]">
              Mode: {storageMode === 'production' ? 'Cloud Connected' : 'Demo (Local)'} · Sync:{' '}
              {cloudSyncState}
              {storageMode === 'production' ? ` · Rev ${cloudRevision}` : ''}
            </span>
          </div>

          {conflictMessage && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-900">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>{conflictMessage}</span>
              </div>
              <button
                type="button"
                onClick={async () => {
                  const res = await reloadCloudWorkspace();
                  if (res.ok) showNotice('Reloaded latest cloud workspace revision.');
                }}
                className="rounded border border-red-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-red-900 hover:bg-red-100"
              >
                Reload Latest Revision
              </button>
            </div>
          )}

          {cloudError && !conflictMessage && (
            <div className="mt-2.5 rounded border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-900">
              {cloudError}
            </div>
          )}

          {!authUser ? (
            <form
              className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3"
              onSubmit={async (e) => {
                e.preventDefault();
                setAuthBusy(true);
                setAuthMessage('');
                const res = await signIn(authEmail, authPassword);
                setAuthBusy(false);
                if (res.ok) {
                  setAuthPassword('');
                  showNotice('Signed in to cloud workspace.');
                } else {
                  setAuthMessage(res.error || 'Sign-in failed.');
                }
              }}
            >
              <input
                type="email"
                value={authEmail}
                onChange={(e) => setAuthEmail(e.target.value)}
                placeholder="Work email"
                disabled={!storageStatus?.supabaseConfigured && !supabaseConfigured}
                className="rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs disabled:bg-slate-100"
              />
              <input
                type="password"
                value={authPassword}
                onChange={(e) => setAuthPassword(e.target.value)}
                placeholder="Password"
                disabled={!storageStatus?.supabaseConfigured && !supabaseConfigured}
                className="rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs disabled:bg-slate-100"
              />
              <button
                type="submit"
                disabled={
                  authBusy || (!storageStatus?.supabaseConfigured && !supabaseConfigured) || !authEmail || !authPassword
                }
                className="rounded bg-[#2463A6] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#10243A] disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600"
              >
                {authBusy
                  ? 'Signing In…'
                  : storageStatus?.supabaseConfigured || supabaseConfigured
                  ? 'Sign In'
                  : 'Sign In (Supabase Unconfigured)'}
              </button>
              {authMessage && (
                <p className="sm:col-span-3 text-[11px] font-medium text-[#C74646]">{authMessage}</p>
              )}
            </form>
          ) : (
            <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <div className="text-[11px] text-[#64748B]">Signed in as</div>
                  <div className="text-xs font-semibold text-[#172B3A]">
                    {authUser.email || authUser.id}
                  </div>
                </div>
                <div>
                  <label
                    htmlFor="active-org-select"
                    className="mb-1 block text-[11px] font-medium text-[#64748B]"
                  >
                    Authorised Organisation
                  </label>
                  {authOrganisations.length > 0 ? (
                    <select
                      id="active-org-select"
                      value={selectedOrganisationId || ''}
                      disabled={switchingOrg}
                      onChange={async (e) => {
                        const target = e.target.value;
                        const res = await selectOrganisation(target);
                        if (res.requiresUnsavedDecision) {
                          setPendingSwitchOrgId(target);
                          return;
                        }
                        setPendingSwitchOrgId(null);
                        if (res.ok) {
                          showNotice(`Switched to organisation workspace ${target}.`);
                        } else if (res.error) {
                          setImportError(res.error);
                        }
                      }}
                      className="rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs disabled:opacity-60"
                    >
                      {authOrganisations.map((m) => (
                        <option key={m.organisationId} value={m.organisationId}>
                          {m.organisationName || m.organisationId} ({m.role})
                        </option>
                      ))}
                    </select>
                  ) : (
                    <div className="rounded border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900">
                      No active organisation membership assigned. Ask an Administrator to grant access.
                    </div>
                  )}
                </div>
                {cloudLastSavedAt && (
                  <div className="text-[11px] text-[#64748B]">
                    Last cloud sync: {new Date(cloudLastSavedAt).toLocaleTimeString()}
                  </div>
                )}
              </div>
              <div className="flex items-center gap-2">
                {workspaceViewState === 'empty_org' && canInitializeEmptyWorkspace && (
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await initializeCloudWorkspace();
                      if (res.ok) showNotice('Initialised clean empty cloud workspace.');
                      else if (res.error) setImportError(res.error);
                    }}
                    className="rounded bg-[#2463A6] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#10243A]"
                  >
                    Create Empty Workspace
                  </button>
                )}
                <button
                  type="button"
                  disabled={
                    authOrganisations.length === 0 ||
                    !selectedOrganisationId ||
                    workspaceViewState !== 'loaded'
                  }
                  onClick={async () => {
                    const res = await saveCloudWorkspace();
                    if (res.ok) showNotice('Saved workspace snapshot to cloud.');
                  }}
                  className="rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#172B3A] hover:bg-[#EAF2FA] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Save to Cloud
                </button>
                <button
                  type="button"
                  disabled={authOrganisations.length === 0 || !selectedOrganisationId}
                  onClick={async () => {
                    const res = await reloadCloudWorkspace();
                    if (res.ok) showNotice('Reloaded latest cloud snapshot.');
                  }}
                  className="rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#172B3A] hover:bg-[#EAF2FA] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Reload
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    setAuthMessage('');
                    setMigrationResultMsg('');
                    setPendingSwitchOrgId(null);
                    setAllowOverwriteMigration(false);
                    setShowMigrateConfirm(false);
                    await signOut();
                    showNotice('Signed out. Returned to local Demo workspace.');
                  }}
                  className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                >
                  Sign Out
                </button>
              </div>
              {hasUnsavedCloudChanges && !pendingSwitchOrgId && (
                <div className="w-full rounded border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-900">
                  Unsaved changes pending for organisation <span className="font-mono">{selectedOrganisationId}</span>.
                </div>
              )}
              {pendingSwitchOrgId && (
                <div className="w-full rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
                  <p className="font-semibold">
                    Unsaved changes in <span className="font-mono">{selectedOrganisationId}</span> before switching to{' '}
                    <span className="font-mono">{pendingSwitchOrgId}</span>
                  </p>
                  <p className="mt-1 text-[11px]">
                    Save your changes to the current organisation first, or discard them to isolate and load the target organisation.
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={switchingOrg}
                      onClick={async () => {
                        setSwitchingOrg(true);
                        const res = await selectOrganisation(pendingSwitchOrgId, {
                          unsavedStrategy: 'save_first',
                        });
                        setSwitchingOrg(false);
                        setPendingSwitchOrgId(null);
                        if (res.ok) showNotice(`Saved current org and switched to ${pendingSwitchOrgId}.`);
                        else if (res.error) setImportError(res.error);
                      }}
                      className="rounded bg-[#2463A6] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#10243A] disabled:opacity-60"
                    >
                      Save &amp; Switch
                    </button>
                    <button
                      type="button"
                      disabled={switchingOrg}
                      onClick={async () => {
                        setSwitchingOrg(true);
                        const res = await selectOrganisation(pendingSwitchOrgId, {
                          unsavedStrategy: 'discard',
                        });
                        setSwitchingOrg(false);
                        setPendingSwitchOrgId(null);
                        if (res.ok) showNotice(`Discarded unsaved edits and switched to ${pendingSwitchOrgId}.`);
                        else if (res.error) setImportError(res.error);
                      }}
                      className="rounded border border-red-300 bg-white px-3 py-1.5 text-[11px] font-semibold text-red-900 hover:bg-red-50 disabled:opacity-60"
                    >
                      Discard &amp; Switch
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingSwitchOrgId(null)}
                      className="rounded border border-amber-300 bg-white px-3 py-1.5 text-[11px] font-semibold text-amber-900"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Cloud Migration Action (Strictly Gated + Explicit Confirmation) */}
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
              onChange={(e) => {
                setTargetOrgId(e.target.value);
                setAllowOverwriteMigration(false);
              }}
              placeholder="e.g. org-lh"
              className="w-full max-w-xs rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 font-mono text-xs"
            />
          </div>
          <button
            type="button"
            disabled={!authUser || !targetOrgId.trim() || migrating}
            onClick={() => {
              setMigrationResultMsg('');
              setAllowOverwriteMigration(false);
              setShowMigrateConfirm(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#2463A6] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#10243A] disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>
              {!authUser
                ? storageStatus?.supabaseConfigured || supabaseConfigured
                  ? 'Migrate to Cloud (Sign-In Required)'
                  : 'Migrate to Cloud (Unavailable in Demo Mode)'
                : 'Migrate Local Workspace to Cloud'}
            </span>
          </button>
        </div>

        {migrationResultMsg && (
          <div className="mt-2.5 rounded border border-sky-200 bg-sky-50 px-3 py-2 text-[11px] text-[#10243A]">
            {migrationResultMsg}
          </div>
        )}

        {showMigrateConfirm && (
          <div className="mt-3 rounded-md border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <div className="space-y-2">
                <p className="font-semibold">
                  Confirm explicit migration of current local workspace to organisation{' '}
                  <span className="font-mono">{targetOrgId.trim()}</span>
                </p>
                {selectedOrganisationId && targetOrgId.trim() !== selectedOrganisationId && (
                  <p className="rounded border border-amber-400 bg-amber-100 px-2.5 py-1.5 text-[11px] font-medium text-amber-950">
                    Target organisation (<span className="font-mono">{targetOrgId.trim()}</span>) differs from your currently selected organisation (<span className="font-mono">{selectedOrganisationId}</span>). Server verification requires active Administrator or Survey Manager access on the target organisation.
                  </p>
                )}
                <p className="text-[11px]">
                  This uploads a snapshot of {state.surveys.length} survey(s),{' '}
                  {state.passengerMeasurements.length} passenger measurement(s), and{' '}
                  {state.devices.length} device(s) using idempotent SHA-256 verification. Local
                  browser storage will NOT be deleted automatically.
                </p>
                <label className="flex items-center gap-2 text-[11px]">
                  <input
                    type="checkbox"
                    checked={allowOverwriteMigration}
                    onChange={(e) => setAllowOverwriteMigration(e.target.checked)}
                  />
                  <span>
                    Allow overwriting an existing non-empty cloud workspace for {targetOrgId.trim()} (only
                    if explicitly intended)
                  </span>
                </label>
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={migrating}
                    onClick={async () => {
                      setMigrating(true);
                      const res = await migrateLocalWorkspaceToCloud({
                        organisationId: targetOrgId.trim(),
                        payload: state,
                        sourceSchemaVersion: state.schemaVersion || 2,
                        allowOverwriteExisting: allowOverwriteMigration,
                      });
                      setMigrating(false);
                      setShowMigrateConfirm(false);
                      setAllowOverwriteMigration(false);
                      setMigrationResultMsg(res.message);
                      if (res.ok) {
                        showNotice(`Migration ${res.status}: revision ${res.revision}.`);
                      } else {
                        setImportError(res.message);
                      }
                    }}
                    className="rounded bg-[#2463A6] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#10243A] disabled:opacity-60"
                  >
                    {migrating ? 'Migrating…' : 'Confirm & Migrate'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowMigrateConfirm(false);
                      setAllowOverwriteMigration(false);
                    }}
                    className="rounded border border-amber-300 bg-white px-3 py-1.5 text-[11px] font-semibold text-amber-900"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        <p className="mt-3 text-[11px] leading-relaxed text-[#64748B]">
          <strong>Optimistic Locking &amp; Offline Policy:</strong> Concurrent cloud writes are protected by revision checks (<code className="font-mono">HTTP 409</code> on conflict) and idempotent SHA-256 migration tracking. Unsynchronised offline edits stay local and are never labelled saved to cloud. Local browser storage is never deleted automatically.
        </p>
      </section>

      {/* Regulatory Source & Methodology Register */}
      <section className="rounded-lg border border-[#E2E8F0] bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[#172B3A]">
              Regulatory Source &amp; Methodology Register
            </h2>
            <p className="mt-0.5 text-xs text-[#64748B]">
              Tracked regulatory editions, effective dates, applicable calculations, verification dates, and open governance questions. Editing source governance notes preserves historical survey{' '}
              <code className="font-mono">methodologySnapshot</code> records unchanged.
            </p>
          </div>
          {permissions.canManageSettings && (
            <button
              type="button"
              onClick={() => {
                const updated = {
                  ...settingsDraft,
                  regulatorySources:
                    settingsDraft.regulatorySources && settingsDraft.regulatorySources.length > 0
                      ? settingsDraft.regulatorySources
                      : DEFAULT_REGULATORY_SOURCES,
                };
                setSettingsDraft(updated);
                updateSettings(updated);
                showNotice('Regulatory source register saved (existing survey snapshots preserved).');
              }}
              className="inline-flex items-center gap-1.5 rounded bg-[#2463A6] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#10243A]"
            >
              <Save className="h-3.5 w-3.5" /> Save Register
            </button>
          )}
        </div>

        <div className="mt-4 space-y-3">
          {(settingsDraft.regulatorySources || DEFAULT_REGULATORY_SOURCES).map((src, idx) => (
            <div
              key={src.id}
              className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 text-xs"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="font-semibold text-[#10243A]">{src.title}</div>
                  <div className="mt-0.5 font-mono text-[11px] text-[#64748B]">
                    {src.reference} · Version: {src.version} · Published: {src.publicationDate} · Effective:{' '}
                    {src.effectiveDate}
                  </div>
                </div>
                <StatusLabel status={src.verifiedStatus} />
              </div>

              <div className="mt-2 text-[11px] text-[#334155]">
                <strong>Applicable Calculation Scope:</strong> {src.applicableCalculation}
              </div>

              <div className="mt-2.5 grid gap-2.5 sm:grid-cols-3">
                <div>
                  <label className="mb-0.5 block text-[10px] font-medium text-[#64748B]">
                    Verification Date
                  </label>
                  <input
                    type="date"
                    disabled={!permissions.canManageSettings}
                    value={src.verificationDate}
                    onChange={(e) => {
                      const list = [...(settingsDraft.regulatorySources || DEFAULT_REGULATORY_SOURCES)];
                      list[idx] = { ...src, verificationDate: e.target.value };
                      setSettingsDraft({ ...settingsDraft, regulatorySources: list });
                    }}
                    className="w-full rounded border border-[#E2E8F0] bg-white px-2 py-1 font-mono text-[11px]"
                  />
                </div>
                <div>
                  <label className="mb-0.5 block text-[10px] font-medium text-[#64748B]">
                    Reviewer
                  </label>
                  <input
                    type="text"
                    disabled={!permissions.canManageSettings}
                    value={src.reviewer}
                    onChange={(e) => {
                      const list = [...(settingsDraft.regulatorySources || DEFAULT_REGULATORY_SOURCES)];
                      list[idx] = { ...src, reviewer: e.target.value };
                      setSettingsDraft({ ...settingsDraft, regulatorySources: list });
                    }}
                    className="w-full rounded border border-[#E2E8F0] bg-white px-2 py-1 text-[11px]"
                  />
                </div>
                <div>
                  <label className="mb-0.5 block text-[10px] font-medium text-[#64748B]">
                    Verification Status
                  </label>
                  <select
                    disabled={!permissions.canManageSettings}
                    value={src.verifiedStatus}
                    onChange={(e) => {
                      const list = [...(settingsDraft.regulatorySources || DEFAULT_REGULATORY_SOURCES)];
                      list[idx] = {
                        ...src,
                        verifiedStatus: e.target.value as RegulatorySourceEntry['verifiedStatus'],
                      };
                      setSettingsDraft({ ...settingsDraft, regulatorySources: list });
                    }}
                    className="w-full rounded border border-[#E2E8F0] bg-white px-2 py-1 text-[11px]"
                  >
                    <option value="Verified">Verified</option>
                    <option value="Needs Legal/Authority Review">Needs Legal/Authority Review</option>
                    <option value="Informational">Informational</option>
                  </select>
                </div>
                <div className="sm:col-span-3">
                  <label className="mb-0.5 block text-[10px] font-medium text-[#64748B]">
                    Open Governance Questions / Authority Notes
                  </label>
                  <input
                    type="text"
                    disabled={!permissions.canManageSettings}
                    value={src.openQuestions}
                    onChange={(e) => {
                      const list = [...(settingsDraft.regulatorySources || DEFAULT_REGULATORY_SOURCES)];
                      list[idx] = { ...src, openQuestions: e.target.value };
                      setSettingsDraft({ ...settingsDraft, regulatorySources: list });
                    }}
                    className="w-full rounded border border-[#E2E8F0] bg-white px-2 py-1 text-[11px]"
                  />
                </div>
              </div>
            </div>
          ))}
        </div>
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
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[#172B3A]">
              {storageMode === 'production' && selectedOrganisationId
                ? `Authoritative Audit History (${dbAuditTotal} PostgreSQL events)`
                : `System Audit History (${state.auditEvents.length} events)`}
            </h2>
            {storageMode === 'production' &&
              selectedOrganisationId &&
              dbAuditMigrationState?.status === 'completed' && (
                <p className="mt-0.5 text-[11px] text-[#64748B]">
                  Legacy snapshot migration completed ({dbAuditMigrationState.newlyImportedCount} imported,{' '}
                  {dbAuditMigrationState.existingCanonicalMatches} deduplicated).
                </p>
              )}
          </div>
        </div>
        {storageMode === 'production' && selectedOrganisationId ? (
          dbAuditLoading ? (
            <p className="py-6 text-center text-xs text-[#64748B]">
              Loading authoritative PostgreSQL audit trail…
            </p>
          ) : dbAuditError ? (
            <p className="py-6 text-center text-xs text-[#C74646]">{dbAuditError}</p>
          ) : dbAuditEvents.length === 0 ? (
            <p className="py-6 text-center text-xs text-[#64748B]">
              No authoritative database audit records found for this organisation yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[780px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-[11px] font-semibold text-[#64748B]">
                    <th className="py-2 pr-3">Timestamp</th>
                    <th className="py-2 pr-3">Action</th>
                    <th className="py-2 pr-3">Actor · Role</th>
                    <th className="py-2 pr-3">Entity</th>
                    <th className="py-2">Audit Summary</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {dbAuditEvents.map((evt) => (
                    <tr key={evt.id}>
                      <td className="py-2 pr-3 font-mono text-[11px] text-[#64748B] whitespace-nowrap">
                        {new Date(evt.occurredAt).toLocaleString('en-GB')}
                      </td>
                      <td className="py-2 pr-3">
                        <StatusLabel status={evt.action} />
                      </td>
                      <td className="py-2 pr-3 whitespace-nowrap">
                        {evt.isLegacyImported ? (
                          <span className="text-amber-900">
                            {evt.legacyActorName || 'Unverified Legacy Actor'} · Legacy Imported (
                            {evt.legacyActorRole || 'Unknown'})
                          </span>
                        ) : (
                          <span>
                            {evt.actorId} ({evt.actorRole || 'Member'})
                          </span>
                        )}
                      </td>
                      <td className="py-2 pr-3 font-mono text-[11px] text-[#10243A]">
                        {evt.entityId}
                      </td>
                      <td className="py-2 text-[#172B3A]">{evt.summary || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : (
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
        )}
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
