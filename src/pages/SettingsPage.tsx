import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Lock,
  RotateCcw,
  Save,
  Shield,
  Upload,
} from 'lucide-react';
import { useAppStore, ROLE_PERMISSIONS } from '../store/useAppStore';
import type { UserRole } from '../types/domain';
import { StatusLabel } from '../components/InfoTooltip';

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
