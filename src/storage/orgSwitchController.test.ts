import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canCreateInitialWorkspace,
  createEmptyOrganisationWorkspace,
  OrgSwitchController,
  type OrgSwitchLoadResult,
  type OrgSwitchSaveResult,
  type SwitchMembershipInfo,
} from './orgSwitchController';
import type { AppState, PassengerMeasurement, Survey } from '../types/domain';

function makeSurvey(orgTag: string, id: string): Survey {
  return {
    id,
    referenceId: `DW-${orgTag}-${id}`,
    name: `${orgTag} Survey ${id}`,
    organisation: orgTag,
    aircraftType: 'A350-900',
    seatingCapacity: 300,
    surveyType: 'Passenger Weight Survey',
    routes: ['MUC-BKK'],
    direction: 'Both',
    season: 'Winter',
    startDate: '2026-11-01',
    endDate: '2026-11-30',
    responsiblePerson: 'Survey Manager',
    status: 'In Progress',
    targetAdultSample: 2000,
    targetBaggageSample: 0,
    methodologyVersion: 'Definite Weight EASA Methodology Profile v1.1',
    regulatoryMode: 'easa_regulatory',
  } as unknown as Survey;
}

function makePax(surveyId: string, index: number): PassengerMeasurement {
  return {
    id: `PAX-${surveyId}-${String(index).padStart(4, '0')}`,
    surveyId,
    flightNumber: 'DW100',
    date: '2026-11-10',
    route: 'MUC-BKK',
    direction: 'Outbound',
    season: 'Winter',
    category: index % 2 === 0 ? 'Male' : 'Female',
    measuredMassKg: 75 + (index % 15),
  } as unknown as PassengerMeasurement;
}

function buildPopulatedOrgState(orgId: string, orgName: string, paxCount: number): AppState {
  const base = createEmptyOrganisationWorkspace(
    { organisationId: orgId, organisationName: orgName, role: 'Administrator' },
    { id: 'u-1', email: 'admin@airline.test' }
  );
  const survey = makeSurvey(orgId, 'srv-a1');
  base.surveys = [survey];
  base.activeSurveyId = survey.id;
  base.passengerMeasurements = Array.from({ length: paxCount }, (_, i) => makePax(survey.id, i + 1));
  return base;
}

function deferred<T>() {
  let resolve!: (val: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test('Stage F1 (A + B + C): Org A (100 pax) -> empty Org B hides A, stays empty without autosave, then explicit init & edit saves ONLY to B', async () => {
  const db = new Map<string, { state: AppState; revision: number }>();
  db.set('org-a', { state: buildPopulatedOrgState('org-a', 'Alpha Air', 100), revision: 3 });

  const memberships: SwitchMembershipInfo[] = [
    { organisationId: 'org-a', organisationName: 'Alpha Air', role: 'Administrator', status: 'active' },
    { organisationId: 'org-b', organisationName: 'Beta Air', role: 'Administrator', status: 'active' },
  ];

  const saves: Array<{ orgId: string; paxCount: number; surveyCount: number; expectedRevision: number }> = [];
  let cancelCount = 0;

  const ctrl = new OrgSwitchController({
    getMemberships: () => memberships,
    getCurrentUser: () => ({ id: 'u-1', email: 'admin@airline.test' }),
    cancelPendingAutosave: () => {
      cancelCount += 1;
    },
    initialState: buildPopulatedOrgState('demo', 'Demo Local', 5),
    loadWorkspace: async (orgId): Promise<OrgSwitchLoadResult> => {
      const hit = db.get(orgId);
      if (!hit) return { ok: true, organisationId: orgId, role: 'Administrator', state: null, revision: 0 };
      return {
        ok: true,
        organisationId: orgId,
        role: 'Administrator',
        state: hit.state,
        revision: hit.revision,
      };
    },
    saveWorkspace: async (orgId, st, expectedRevision): Promise<OrgSwitchSaveResult> => {
      saves.push({
        orgId,
        paxCount: st.passengerMeasurements.length,
        surveyCount: st.surveys.length,
        expectedRevision,
      });
      const nextRev = expectedRevision + 1;
      db.set(orgId, { state: structuredClone(st), revision: nextRev });
      return { ok: true, revision: nextRev };
    },
  });

  // Load Organisation A (100 passenger records)
  const loadA = await ctrl.switchToOrganisation('org-a');
  assert.equal(loadA.ok, true);
  assert.equal(loadA.viewState, 'loaded');
  assert.equal(ctrl.getSnapshot().state.passengerMeasurements.length, 100);
  assert.equal(ctrl.getSnapshot().state.surveys.length, 1);
  assert.equal(ctrl.getSnapshot().autosaveEnabled, true);

  // Switch A -> B (B has zero snapshot in DB)
  const switchB = await ctrl.switchToOrganisation('org-b');
  assert.equal(switchB.ok, true);
  assert.equal(switchB.viewState, 'empty_org');
  const snapB = ctrl.getSnapshot();
  assert.equal(snapB.selectedOrganisationId, 'org-b');
  assert.equal(snapB.state.organisation.id, 'org-b');
  assert.equal(snapB.state.passengerMeasurements.length, 0, 'No passenger records from A may appear in B');
  assert.equal(snapB.state.surveys.length, 0, 'No survey records from A may appear in B');
  assert.equal(snapB.lastSyncedState, null, 'lastSyncedStateRef must NOT reference A');
  assert.equal(snapB.hydratedOrgId, null, 'Empty org must NOT be marked hydrated for autosave');
  assert.equal(snapB.autosaveEnabled, false, 'Autosave MUST stay disabled until explicit creation');
  assert.equal(saves.length, 0, 'Switching to empty org B must NOT trigger any automatic save');
  assert.ok(cancelCount >= 2);

  // Attempting local edit while B is uninitialised is rejected
  const blockedEdit = ctrl.applyLocalEdit((prev) => ({
    ...prev,
    passengerMeasurements: [makePax('srv-b1', 1)],
  }));
  assert.equal(blockedEdit.ok, false);
  assert.equal(saves.length, 0);

  // Explicit Create Empty Workspace initialises B as rev 1
  const initB = await ctrl.initializeEmptyWorkspace();
  assert.equal(initB.ok, true);
  assert.equal(ctrl.getSnapshot().viewState, 'loaded');
  assert.equal(ctrl.getSnapshot().revision, 1);
  assert.equal(ctrl.getSnapshot().autosaveEnabled, true);

  // Edit B with 1 new survey & 2 measurements and save -> ONLY B changes, A remains 100 pax @ rev 3
  const editB = ctrl.applyLocalEdit((prev) => {
    const srvB = makeSurvey('org-b', 'srv-b1');
    return {
      ...prev,
      surveys: [srvB],
      activeSurveyId: srvB.id,
      passengerMeasurements: [makePax(srvB.id, 1), makePax(srvB.id, 2)],
    };
  });
  assert.equal(editB.ok, true);
  const saveB = await ctrl.saveCurrentWorkspace();
  assert.equal(saveB.ok, true);
  assert.equal(saveB.revision, 2);
  assert.equal(db.get('org-b')?.state.passengerMeasurements.length, 2);
  assert.equal(db.get('org-b')?.revision, 2);
  assert.equal(db.get('org-a')?.state.passengerMeasurements.length, 100, 'Org A must remain untouched');
  assert.equal(db.get('org-a')?.revision, 3, 'Org A revision must remain untouched');
});

test('Stage F1 (D): Rapid switching A -> B -> A while requests are pending drops stale response and clears previous data immediately', async () => {
  const memberships: SwitchMembershipInfo[] = [
    { organisationId: 'org-a', organisationName: 'Alpha Air', role: 'Administrator', status: 'active' },
    { organisationId: 'org-b', organisationName: 'Beta Air', role: 'Administrator', status: 'active' },
  ];
  const stateA = buildPopulatedOrgState('org-a', 'Alpha Air', 40);
  const stateB = buildPopulatedOrgState('org-b', 'Beta Air', 7);

  const pendingB = deferred<OrgSwitchLoadResult>();
  const pendingA2 = deferred<OrgSwitchLoadResult>();
  let aLoads = 0;

  const ctrl = new OrgSwitchController({
    getMemberships: () => memberships,
    getCurrentUser: () => ({ id: 'u-1', email: 'admin@airline.test' }),
    cancelPendingAutosave: () => {},
    initialState: buildPopulatedOrgState('demo', 'Demo', 2),
    loadWorkspace: (orgId) => {
      if (orgId === 'org-a') {
        aLoads += 1;
        if (aLoads === 1) {
          return Promise.resolve({ ok: true, organisationId: 'org-a', role: 'Administrator', state: stateA, revision: 1 });
        }
        return pendingA2.promise;
      }
      return pendingB.promise;
    },
    saveWorkspace: async (_orgId, _st, rev) => ({ ok: true, revision: rev + 1 }),
  });

  await ctrl.switchToOrganisation('org-a');
  assert.equal(ctrl.getSnapshot().state.passengerMeasurements.length, 40);

  // Fire switch to B (pending)
  const pB = ctrl.switchToOrganisation('org-b');
  // Immediately after starting switch to B, A's 40 records must already be hidden!
  assert.equal(ctrl.getSnapshot().viewState, 'loading');
  assert.equal(ctrl.getSnapshot().state.passengerMeasurements.length, 0);
  assert.equal(ctrl.getSnapshot().autosaveEnabled, false);

  // Rapidly switch back to A before B resolves
  const pA2 = ctrl.switchToOrganisation('org-a');

  // Resolve newer A2 FIRST, then stale B SECOND
  pendingA2.resolve({ ok: true, organisationId: 'org-a', role: 'Administrator', state: stateA, revision: 2 });
  const resA2 = await pA2;
  assert.equal(resA2.ok, true);

  pendingB.resolve({ ok: true, organisationId: 'org-b', role: 'Administrator', state: stateB, revision: 9 });
  const resB = await pB;
  assert.equal(resB.ok, false);
  assert.equal(resB.superseded, true);

  // Only most recent valid request (A2) may be applied
  assert.equal(ctrl.getSnapshot().selectedOrganisationId, 'org-a');
  assert.equal(ctrl.getSnapshot().revision, 2);
  assert.equal(ctrl.getSnapshot().state.passengerMeasurements.length, 40);
});

test('Stage F1 (E): Failed Org B load keeps A hidden, blocks demo fallback, disables autosave, and rejects mismatched organisationId', async () => {
  const memberships: SwitchMembershipInfo[] = [
    { organisationId: 'org-a', organisationName: 'Alpha Air', role: 'Administrator', status: 'active' },
    { organisationId: 'org-b', organisationName: 'Beta Air', role: 'Administrator', status: 'active' },
  ];
  const stateA = buildPopulatedOrgState('org-a', 'Alpha Air', 25);
  let saveCalls = 0;

  const ctrl = new OrgSwitchController({
    getMemberships: () => memberships,
    getCurrentUser: () => ({ id: 'u-1', email: 'admin@airline.test' }),
    cancelPendingAutosave: () => {},
    initialState: buildPopulatedOrgState('demo', 'Demo', 3),
    loadWorkspace: async (orgId) => {
      if (orgId === 'org-a') {
        return { ok: true, organisationId: 'org-a', role: 'Administrator', state: stateA, revision: 1 };
      }
      return { ok: false, organisationId: 'org-b', state: null, revision: 0, error: 'Database unavailable (HTTP 502)' };
    },
    saveWorkspace: async (_orgId, _st, rev) => {
      saveCalls += 1;
      return { ok: true, revision: rev + 1 };
    },
  });

  await ctrl.switchToOrganisation('org-a');
  const failB = await ctrl.switchToOrganisation('org-b');
  assert.equal(failB.ok, false);
  assert.equal(failB.viewState, 'error');
  assert.equal(ctrl.getSnapshot().state.passengerMeasurements.length, 0, 'A data must stay hidden on B failure');
  assert.equal(ctrl.getSnapshot().state.surveys.length, 0, 'No demo fallback surveys allowed');
  assert.equal(ctrl.getSnapshot().autosaveEnabled, false);
  assert.equal((await ctrl.saveCurrentWorkspace()).ok, false);
  assert.equal(saveCalls, 0);

  // Returned organisationId mismatch must fail closed
  const mismatchCtrl = new OrgSwitchController({
    getMemberships: () => memberships,
    getCurrentUser: () => ({ id: 'u-1', email: 'admin@airline.test' }),
    cancelPendingAutosave: () => {},
    initialState: buildPopulatedOrgState('demo', 'Demo', 1),
    loadWorkspace: async () => ({
      ok: true,
      organisationId: 'org-a', // WRONG tenant returned for org-b request!
      state: stateA,
      revision: 1,
    }),
    saveWorkspace: async (_orgId, _st, rev) => ({ ok: true, revision: rev + 1 }),
  });
  const mismatchRes = await mismatchCtrl.switchToOrganisation('org-b');
  assert.equal(mismatchRes.ok, false);
  assert.equal(mismatchRes.viewState, 'error');
  assert.equal(mismatchCtrl.getSnapshot().state.passengerMeasurements.length, 0);
  assert.equal(mismatchCtrl.getSnapshot().autosaveEnabled, false);
  assert.match(mismatchCtrl.getSnapshot().error || '', /isolation violation/i);
});

test('Stage F1 (F): Unsaved changes prompt before switch, save_first flushes A before loading B, failed save_first aborts switch safely', async () => {
  const memberships: SwitchMembershipInfo[] = [
    { organisationId: 'org-a', organisationName: 'Alpha Air', role: 'Survey Manager', status: 'active' },
    { organisationId: 'org-b', organisationName: 'Beta Air', role: 'Data Analyst', status: 'active' },
  ];
  const savedLog: Array<{ orgId: string; paxCount: number }> = [];
  let failSave = false;

  const ctrl = new OrgSwitchController({
    getMemberships: () => memberships,
    getCurrentUser: () => ({ id: 'u-mgr', email: 'mgr@airline.test' }),
    cancelPendingAutosave: () => {},
    initialState: buildPopulatedOrgState('demo', 'Demo', 1),
    loadWorkspace: async (orgId) => {
      if (orgId === 'org-a') {
        return { ok: true, organisationId: 'org-a', role: 'Survey Manager', state: buildPopulatedOrgState('org-a', 'Alpha', 2), revision: 1 };
      }
      return { ok: true, organisationId: 'org-b', role: 'Data Analyst', state: null, revision: 0 };
    },
    saveWorkspace: async (orgId, st, rev) => {
      if (failSave) return { ok: false, revision: rev, conflict: true, error: 'HTTP 409 conflict' };
      savedLog.push({ orgId, paxCount: st.passengerMeasurements.length });
      return { ok: true, revision: rev + 1 };
    },
  });

  await ctrl.switchToOrganisation('org-a');
  ctrl.applyLocalEdit((prev) => ({
    ...prev,
    passengerMeasurements: [...prev.passengerMeasurements, makePax('srv-a1', 3)],
  }));
  assert.equal(ctrl.hasUnsavedChanges(), true);

  // Default prompt strategy warns before switching and keeps Org A intact
  const promptRes = await ctrl.switchToOrganisation('org-b');
  assert.equal(promptRes.ok, false);
  assert.equal(promptRes.requiresUnsavedDecision, true);
  assert.equal(ctrl.getSnapshot().selectedOrganisationId, 'org-a');
  assert.equal(ctrl.getSnapshot().state.passengerMeasurements.length, 3);

  // If save_first encounters conflict/error, switch is aborted and Org A remains visible
  failSave = true;
  const abortedRes = await ctrl.switchToOrganisation('org-b', { unsavedStrategy: 'save_first' });
  assert.equal(abortedRes.ok, false);
  assert.equal(ctrl.getSnapshot().selectedOrganisationId, 'org-a');
  assert.equal(savedLog.length, 0);

  // When save_first succeeds, A is saved BEFORE B loads (empty)
  failSave = false;
  const flushedRes = await ctrl.switchToOrganisation('org-b', { unsavedStrategy: 'save_first' });
  assert.equal(flushedRes.ok, true);
  assert.equal(flushedRes.viewState, 'empty_org');
  assert.deepEqual(savedLog, [{ orgId: 'org-a', paxCount: 3 }]);
  assert.equal(ctrl.getSnapshot().state.passengerMeasurements.length, 0);

  // Role gate: Data Analyst cannot initialise an empty cloud organisation workspace
  assert.equal(canCreateInitialWorkspace('Data Analyst'), false);
  assert.equal(canCreateInitialWorkspace('Data Collector'), false);
  assert.equal(canCreateInitialWorkspace('Reviewer'), false);
  assert.equal(canCreateInitialWorkspace('Survey Manager'), true);
  assert.equal(canCreateInitialWorkspace('Administrator'), true);
  const deniedInit = await ctrl.initializeEmptyWorkspace();
  assert.equal(deniedInit.ok, false);
  assert.match(deniedInit.error || '', /Access denied/i);
});
