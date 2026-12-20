import React, { useState } from 'react';
import {
  Archive,
  Calculator,
  Copy,
  Edit3,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import type { NavSection, Survey } from '../types/domain';
import { evaluateSamplingPlan } from '../engine/sampling';
import { StatusLabel } from '../components/InfoTooltip';
import { CreateSurveyWizard } from '../components/CreateSurveyWizard';

export const SurveyProjectsPage: React.FC<{
  onNavigate: (nav: NavSection) => void;
  onOpenCreateWizard: () => void;
}> = ({ onNavigate, onOpenCreateWizard }) => {
  const {
    state,
    permissions,
    qualityBySurvey,
    eligibilityBySurvey,
    setActiveSurveyId,
    duplicateSurvey,
    archiveSurvey,
    deleteSurvey,
  } = useAppStore();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('All');
  const [editingSurvey, setEditingSurvey] = useState<Survey | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const filtered = state.surveys.filter((s) => {
    const matchesSearch =
      !search.trim() ||
      s.name.toLowerCase().includes(search.toLowerCase()) ||
      s.referenceId.toLowerCase().includes(search.toLowerCase()) ||
      s.routes.some((r) => r.routeCode.toLowerCase().includes(search.toLowerCase()));
    const matchesStatus = statusFilter === 'All' || s.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const targetToDelete = state.surveys.find((s) => s.id === confirmDeleteId);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-bold tracking-tight text-[#172B3A]">
            Survey Projects
          </h1>
          <p className="mt-1 text-sm text-[#64748B]">
            Create, configure, duplicate, archive, and manage passenger and checked-baggage surveys.
          </p>
        </div>
        {permissions.canManageSurveys && (
          <button
            type="button"
            onClick={onOpenCreateWizard}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#2463A6] px-4 py-2 text-xs font-semibold text-white hover:bg-[#10243A]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Create Survey</span>
          </button>
        )}
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E2E8F0] bg-white p-4">
        <div className="relative min-w-[240px] flex-1 max-w-md">
          <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-[#64748B]" />
          <input
            type="text"
            aria-label="Search surveys"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by survey name, reference ID, or route (e.g. MUC-BKK)..."
            className="w-full rounded-md border border-[#E2E8F0] py-2 pr-3 pl-9 text-xs focus-visible:outline-2 focus-visible:outline-[#2463A6]"
          />
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {['All', 'Planning', 'In Progress', 'Target Reached', 'Review Required', 'Archived'].map(
            (st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`rounded px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  statusFilter === st
                    ? 'bg-[#10243A] text-white'
                    : 'bg-[#F5F7FA] text-[#64748B] hover:text-[#172B3A]'
                }`}
              >
                {st}
              </button>
            )
          )}
        </div>
      </div>

      {/* Survey Cards / List */}
      {filtered.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[#E2E8F0] bg-white p-10 text-center">
          <p className="text-sm font-medium text-[#172B3A]">No matching survey projects found.</p>
          <p className="mt-1 text-xs text-[#64748B]">
            Adjust your search filter or create a new passenger-weight survey project.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((srv) => {
            const plan = state.samplingPlans[srv.id];
            const effectiveMethodology = srv.methodologySnapshot || state.settings.methodology;
            const target = plan
              ? evaluateSamplingPlan(plan, effectiveMethodology).finalRequiredSample
              : effectiveMethodology.largeAircraftMinSample;
            const eligMap = eligibilityBySurvey[srv.id];
            const surveyPax = state.passengerMeasurements.filter((m) => m.surveyId === srv.id);
            const adultEligibleCount = surveyPax.filter(
              (m) => eligMap?.get(m.id)?.allAdultEligible
            ).length;
            const surveyEligibleCount = surveyPax.filter(
              (m) => eligMap?.get(m.id)?.surveyEligible
            ).length;
            const bagCount = state.baggageMeasurements.filter(
              (b) => b.surveyId === srv.id && !b.isExcluded && b.weightKg > 0
            ).length;
            const qScore = qualityBySurvey[srv.id]?.overallScore ?? 0;
            const isSelected = state.activeSurveyId === srv.id;

            return (
              <article
                key={srv.id}
                className={`rounded-lg border bg-white p-5 transition-colors ${
                  isSelected ? 'border-[#2463A6]' : 'border-[#E2E8F0]'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h2 className="text-lg font-semibold text-[#172B3A]">{srv.name}</h2>
                      <StatusLabel status={srv.status} />
                      {isSelected && (
                        <span className="text-xs font-semibold text-[#2463A6]">
                          · Active Workspace Survey
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#64748B]">
                      <span className="font-mono font-medium text-[#172B3A]">{srv.referenceId}</span>
                      <span aria-hidden="true">·</span>
                      <span>{srv.surveyType}</span>
                      <span aria-hidden="true">·</span>
                      <span>{srv.routes.map((r) => r.routeCode).join(', ')}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {srv.aircraftType} ({srv.aircraftCategory || 'unknown'}, {srv.seatingCapacity} seats)
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{srv.operatingSeason}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">
                        {srv.startDate} to {srv.endDate}
                      </span>
                    </div>
                    {srv.aircraftCategory !== 'aeroplane' && (
                      <div className="mt-2 rounded border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-900">
                        <strong>
                          Aircraft Category{' '}
                          {!srv.aircraftCategory || srv.aircraftCategory === 'unknown'
                            ? 'UNVERIFIED (Unknown)'
                            : `${srv.aircraftCategory} — Requires Source Validation`}
                          :
                        </strong>{' '}
                        Aeroplane CAT.POL.MAB.100(e) revised standard-mass proposals are blocked; descriptive statistics remain active.{' '}
                        {permissions.canManageSurveys && (
                          <button
                            type="button"
                            onClick={() => setEditingSurvey(srv)}
                            className="font-semibold underline hover:text-[#172B3A]"
                          >
                            Confirm category in Edit
                          </button>
                        )}
                      </div>
                    )}
                    <p className="mt-2 text-xs text-[#64748B]">{srv.description}</p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveSurveyId(srv.id);
                        onNavigate('sampling');
                      }}
                      className="inline-flex items-center gap-1 rounded border border-[#E2E8F0] bg-[#F5F7FA] px-2.5 py-1.5 text-xs font-medium text-[#172B3A] hover:bg-[#EAF2FA] hover:text-[#2463A6]"
                    >
                      <Calculator className="h-3.5 w-3.5" />
                      <span>Open Workspace</span>
                    </button>
                    {permissions.canManageSurveys && (
                      <>
                        <button
                          type="button"
                          onClick={() => setEditingSurvey(srv)}
                          aria-label={`Edit ${srv.name}`}
                          className="inline-flex items-center gap-1 rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-medium text-[#172B3A] hover:bg-slate-50"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => duplicateSurvey(srv.id)}
                          aria-label={`Duplicate ${srv.name}`}
                          className="inline-flex items-center gap-1 rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-medium text-[#172B3A] hover:bg-slate-50"
                        >
                          <Copy className="h-3.5 w-3.5" />
                          <span>Duplicate</span>
                        </button>
                        {srv.status !== 'Archived' && (
                          <button
                            type="button"
                            onClick={() => archiveSurvey(srv.id)}
                            aria-label={`Archive ${srv.name}`}
                            className="inline-flex items-center gap-1 rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-medium text-[#64748B] hover:text-[#172B3A]"
                          >
                            <Archive className="h-3.5 w-3.5" />
                            <span>Archive</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(srv.id)}
                          aria-label={`Delete ${srv.name}`}
                          className="inline-flex items-center gap-1 rounded border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-[#C74646] hover:bg-red-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>Delete</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Metrics row */}
                <div className="mt-4 grid grid-cols-2 gap-4 border-t border-[#E2E8F0] pt-3.5 text-xs sm:grid-cols-5">
                  <div>
                    <div className="text-[#64748B]">Owner / Dept</div>
                    <div className="mt-0.5 font-medium text-[#172B3A]">{srv.owner}</div>
                  </div>
                  <div>
                    <div className="text-[#64748B]">All-Adult Eligible</div>
                    <div className="mt-0.5 font-mono font-semibold text-[#172B3A] tabular-nums">
                      {adultEligibleCount.toLocaleString()} / {target.toLocaleString()}
                    </div>
                    <div className="text-[11px] text-[#64748B]">
                      {surveyEligibleCount.toLocaleString()} total survey-eligible · {surveyPax.length.toLocaleString()} recorded
                    </div>
                  </div>
                  <div>
                    <div className="text-[#64748B]">Checked Baggage</div>
                    <div className="mt-0.5 font-mono font-semibold text-[#172B3A] tabular-nums">
                      {bagCount > 0 ? `${bagCount.toLocaleString()} pieces` : 'None'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#64748B]">Measurement Method</div>
                    <div className="mt-0.5 font-medium text-[#172B3A] truncate">{srv.primaryMethod}</div>
                  </div>
                  <div>
                    <div className="text-[#64748B]">Data Quality Score</div>
                    <div className="mt-0.5 font-mono font-semibold text-[#172B3A] tabular-nums">
                      {qScore} / 100
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Edit Wizard */}
      {editingSurvey && (
        <CreateSurveyWizard
          open={true}
          editingSurvey={editingSurvey}
          onClose={() => setEditingSurvey(null)}
        />
      )}

      {/* Delete Confirmation */}
      {confirmDeleteId && targetToDelete && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-lg border border-[#E2E8F0] bg-white p-6 shadow-xl">
            <h3 className="text-base font-semibold text-[#172B3A]">
              Confirm Survey Deletion
            </h3>
            <p className="mt-2 text-xs text-[#64748B]">
              Deleting <strong>{targetToDelete.name}</strong> ({targetToDelete.referenceId}) will permanently remove all linked passenger and baggage measurements in this workspace. This action is recorded in the audit log.
            </p>
            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmDeleteId(null)}
                className="rounded-md border border-[#E2E8F0] bg-white px-4 py-2 text-xs font-medium text-[#172B3A]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  deleteSurvey(confirmDeleteId);
                  setConfirmDeleteId(null);
                }}
                className="rounded-md bg-[#C74646] px-4 py-2 text-xs font-semibold text-white hover:bg-red-700"
              >
                Delete Survey
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
