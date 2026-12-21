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

test('Stage F.1.1: Rapid A -> B -> C switching registers switch-intent BEFORE awaits so latest C always wins', async () => {
  const memberships: SwitchMembershipInfo[] = [
    { organisationId: 'org-a', organisationName: 'Alpha Air', role: 'Administrator', status: 'active' },
    { organisationId: 'org-b', organisationName: 'Beta Air', role: 'Administrator', status: 'active' },
    { organisationId: 'org-c', organisationName: 'Gamma Air', role: 'Administrator', status: 'active' },
  ];
  const stateA = buildPopulatedOrgState('org-a', 'Alpha Air', 30);
  const stateB = buildPopulatedOrgState('org-b', 'Beta Air', 12);
  const stateC = buildPopulatedOrgState('org-c', 'Gamma Air', 5);

  const pendingB = deferred<OrgSwitchLoadResult>();
  const pendingC = deferred<OrgSwitchLoadResult>();
  let bAborted = false;

  const ctrl = new OrgSwitchController({
    getMemberships: () => memberships,
    getCurrentUser: () => ({ id: 'u-1', email: 'admin@airline.test' }),
    initialState: buildPopulatedOrgState('demo', 'Demo', 1),
    loadWorkspace: (orgId, signal) => {
      if (orgId === 'org-a') {
        return Promise.resolve({ ok: true, organisationId: 'org-a', role: 'Administrator', state: stateA, revision: 1 });
      }
      if (orgId === 'org-b') {
        signal?.addEventListener('abort', () => {
          bAborted = true;
        });
        return pendingB.promise;
      }
      return pendingC.promise;
    },
    saveWorkspace: async (_orgId, _st, rev) => ({ ok: true, revision: rev + 1 }),
  });

  await ctrl.switchToOrganisation('org-a');
  const pB = ctrl.switchToOrganisation('org-b');
  const pC = ctrl.switchToOrganisation('org-c');
  assert.equal(bAborted, true, 'Switching to C must immediately abort stale B fetch');

  // Resolve C first, then late B second
  pendingC.resolve({ ok: true, organisationId: 'org-c', role: 'Administrator', state: stateC, revision: 7 });
  const resC = await pC;
  assert.equal(resC.ok, true);

  pendingB.resolve({ ok: true, organisationId: 'org-b', role: 'Administrator', state: stateB, revision: 4 });
  const resB = await pB;
  assert.equal(resB.ok, false);
  assert.equal(resB.superseded, true);

  const snap = ctrl.getSnapshot();
  assert.equal(snap.selectedOrganisationId, 'org-c');
  assert.equal(snap.state.organisation.id, 'org-c');
  assert.equal(snap.state.passengerMeasurements.length, 5);
  assert.equal(snap.revision, 7);
});

test('Stage F.1.1: Two overlapping switches while save_first database save is pending guarantee C wins and A saves ONLY to A', async () => {
  const memberships: SwitchMembershipInfo[] = [
    { organisationId: 'org-a', organisationName: 'Alpha Air', role: 'Administrator', status: 'active' },
    { organisationId: 'org-b', organisationName: 'Beta Air', role: 'Administrator', status: 'active' },
    { organisationId: 'org-c', organisationName: 'Gamma Air', role: 'Administrator', status: 'active' },
  ];
  const stateA = buildPopulatedOrgState('org-a', 'Alpha Air', 10);
  const stateB = buildPopulatedOrgState('org-b', 'Beta Air', 4);
  const stateC = buildPopulatedOrgState('org-c', 'Gamma Air', 2);

  const pendingSaveA = deferred<OrgSwitchSaveResult>();
  const savedTargets: Array<{ orgId: string; revision: number; paxCount: number }> = [];
  const loadCalls: string[] = [];

  const ctrl = new OrgSwitchController({
    getMemberships: () => memberships,
    getCurrentUser: () => ({ id: 'u-1', email: 'admin@airline.test' }),
    initialState: buildPopulatedOrgState('demo', 'Demo', 1),
    loadWorkspace: async (orgId) => {
      loadCalls.push(orgId);
      if (orgId === 'org-a') return { ok: true, organisationId: 'org-a', role: 'Administrator', state: stateA, revision: 3 };
      if (orgId === 'org-b') return { ok: true, organisationId: 'org-b', role: 'Administrator', state: stateB, revision: 1 };
      return { ok: true, organisationId: 'org-c', role: 'Administrator', state: stateC, revision: 9 };
    },
    saveWorkspace: (orgId, st, rev) => {
      savedTargets.push({ orgId, revision: rev, paxCount: st.passengerMeasurements.length });
      return pendingSaveA.promise;
    },
  });

  await ctrl.switchToOrganisation('org-a');
  ctrl.applyLocalEdit((prev) => ({
    ...prev,
    passengerMeasurements: [...prev.passengerMeasurements, makePax('srv-a1', 11)],
  }));

  // First switch A -> B (save_first starts awaiting pendingSaveA)
  const pB = ctrl.switchToOrganisation('org-b', { unsavedStrategy: 'save_first' });
  // Second overlapping switch A -> C starts BEFORE A's save resolves
  const pC = ctrl.switchToOrganisation('org-c', { unsavedStrategy: 'discard' });

  // Resolve A's save
  pendingSaveA.resolve({ ok: true, revision: 4 });
  const [resB, resC] = await Promise.all([pB, pC]);

  assert.equal(resB.ok, false);
  assert.equal(resB.superseded, true, 'First switch must be superseded immediately because intent incremented before await');
  assert.equal(resC.ok, true);
  assert.deepEqual(savedTargets, [{ orgId: 'org-a', revision: 3, paxCount: 11 }]);
  assert.ok(!loadCalls.includes('org-b'), 'Superseded switch B must never even load B');
  assert.equal(ctrl.getSnapshot().selectedOrganisationId, 'org-c');
  assert.equal(ctrl.getSnapshot().state.passengerMeasurements.length, 2);
});

test('Stage F.1.1: Switch while autosave debounce timer is armed cancels timer and never saves Org A into Org B', async () => {
  const memberships: SwitchMembershipInfo[] = [
    { organisationId: 'org-a', organisationName: 'Alpha Air', role: 'Administrator', status: 'active' },
    { organisationId: 'org-b', organisationName: 'Beta Air', role: 'Administrator', status: 'active' },
  ];
  const saves: string[] = [];

  const ctrl = new OrgSwitchController({
    getMemberships: () => memberships,
    getCurrentUser: () => ({ id: 'u-1', email: 'admin@airline.test' }),
    initialState: buildPopulatedOrgState('demo', 'Demo', 1),
    autosaveDebounceMs: 40,
    loadWorkspace: async (orgId) =>
      orgId === 'org-a'
        ? { ok: true, organisationId: 'org-a', role: 'Administrator', state: buildPopulatedOrgState('org-a', 'Alpha', 15), revision: 1 }
        : { ok: true, organisationId: 'org-b', role: 'Administrator', state: buildPopulatedOrgState('org-b', 'Beta', 2), revision: 5 },
    saveWorkspace: async (orgId, _st, rev) => {
      saves.push(orgId);
      return { ok: true, revision: rev + 1 };
    },
  });

  await ctrl.switchToOrganisation('org-a');
  // Trigger local edit -> arms 40ms debounce timer for org-a
  ctrl.applyLocalEdit((prev) => ({
    ...prev,
    passengerMeasurements: [...prev.passengerMeasurements, makePax('srv-a1', 99)],
  }));

  // Immediately discard and switch to org-b BEFORE 40ms debounce fires
  const resB = await ctrl.switchToOrganisation('org-b', { unsavedStrategy: 'discard' });
  assert.equal(resB.ok, true);

  // Wait past debounce window to ensure cancelled timer does not fire against B
  await new Promise((r) => setTimeout(r, 70));
  assert.deepEqual(saves, [], 'Cancelled autosave timer from Org A must never save into Org B');
  assert.equal(ctrl.getSnapshot().selectedOrganisationId, 'org-b');
  assert.equal(ctrl.getSnapshot().state.passengerMeasurements.length, 2);
});

test('Stage F.1.1: Switch while HTTP save for A is in flight & switch after session expiry stay isolated', async () => {
  let user: { id: string; email: string } | null = { id: 'u-1', email: 'admin@airline.test' };
  const memberships: SwitchMembershipInfo[] = [
    { organisationId: 'org-a', organisationName: 'Alpha Air', role: 'Administrator', status: 'active' },
    { organisationId: 'org-b', organisationName: 'Beta Air', role: 'Administrator', status: 'active' },
  ];
  const pendingHttpSaveA = deferred<OrgSwitchSaveResult>();

  const ctrl = new OrgSwitchController({
    getMemberships: () => (user ? memberships : []),
    getCurrentUser: () => user,
    initialState: buildPopulatedOrgState('demo', 'Demo', 1),
    loadWorkspace: async (orgId) =>
      orgId === 'org-a'
        ? { ok: true, organisationId: 'org-a', role: 'Administrator', state: buildPopulatedOrgState('org-a', 'Alpha', 8), revision: 1 }
        : { ok: true, organisationId: 'org-b', role: 'Administrator', state: buildPopulatedOrgState('org-b', 'Beta', 3), revision: 12 },
    saveWorkspace: () => pendingHttpSaveA.promise,
  });

  await ctrl.switchToOrganisation('org-a');
  ctrl.applyLocalEdit((prev) => ({
    ...prev,
    passengerMeasurements: [...prev.passengerMeasurements, makePax('srv-a1', 50)],
  }));

  // Manual save of Org A in-flight
  const pSaveA = ctrl.saveCurrentWorkspace();
  // Immediately switch to B (discarding newer local edits while save HTTP is already in flight)
  const pSwitchB = ctrl.switchToOrganisation('org-b', { unsavedStrategy: 'discard' });

  // Immediately upon switch, A's 9 records are hidden while awaiting B
  assert.equal(ctrl.getSnapshot().state.passengerMeasurements.length, 0);
  assert.equal(ctrl.getSnapshot().viewState, 'loading');

  // Even if A's old HTTP save fails AFTER switch initiated, B must not be poisoned
  pendingHttpSaveA.resolve({ ok: false, revision: 1, error: 'HTTP 500 timeout' });
  await pSaveA;
  const resB = await pSwitchB;
  assert.equal(resB.ok, true);
  assert.equal(ctrl.getSnapshot().selectedOrganisationId, 'org-b');
  assert.equal(ctrl.getSnapshot().viewState, 'loaded');
  assert.equal(ctrl.getSnapshot().revision, 12);
  assert.equal(ctrl.getSnapshot().error, null);

  // Expire session and attempt another switch
  user = null;
  ctrl.markSessionExpired();
  assert.equal(ctrl.getSnapshot().selectedOrganisationId, null);
  assert.equal(ctrl.getSnapshot().state.passengerMeasurements.length, 0);
  const expiredSwitch = await ctrl.switchToOrganisation('org-a');
  assert.equal(expiredSwitch.ok, false);
  assert.match(expiredSwitch.error || '', /Access denied/i);
});

test('Stage F.1.1 (Integration): Real AppProvider isolates Org A, Empty Org B, Rapid A->B->C switches, save_first, and session expiry', async () => {
  const React = await import('react');
  const { act } = React;
  const { createRoot } = await import('react-dom/client');

  // Install lightweight DOM + Storage shims for real React 19 AppProvider execution
  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevDoc = (globalThis as Record<string, unknown>).document;
  const prevLocalStorage = (globalThis as Record<string, unknown>).localStorage;
  const prevFetch = globalThis.fetch;
  const prevIframe = (globalThis as Record<string, unknown>).HTMLIFrameElement;
  const prevActEnv = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  class FakeEl {
    nodeType = 1;
    tagName: string;
    childNodes: unknown[] = [];
    parentNode: unknown = null;
    ownerDocument: unknown;
    style: Record<string, unknown> = {};
    constructor(tag: string, doc: unknown) {
      this.tagName = tag.toUpperCase();
      this.ownerDocument = doc;
    }
    appendChild(c: Record<string, unknown>) {
      c.parentNode = this;
      this.childNodes.push(c);
      return c;
    }
    removeChild(c: unknown) {
      this.childNodes = this.childNodes.filter((x) => x !== c);
      return c;
    }
    insertBefore(c: Record<string, unknown>, ref: unknown) {
      const idx = this.childNodes.indexOf(ref);
      if (idx >= 0) this.childNodes.splice(idx, 0, c);
      else this.childNodes.push(c);
      c.parentNode = this;
      return c;
    }
    setAttribute() {}
    removeAttribute() {}
    addEventListener() {}
    removeEventListener() {}
  }
  class FakeIframe {}
  const doc: Record<string, unknown> = {
    nodeType: 9,
    activeElement: null,
    createElement: (t: string) => new FakeEl(t, doc),
    createTextNode: (v: string) => ({ nodeType: 3, nodeValue: v, textContent: v, ownerDocument: doc, parentNode: null }),
    createComment: (v: string) => ({ nodeType: 8, nodeValue: v, ownerDocument: doc, parentNode: null }),
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  doc.documentElement = new FakeEl('html', doc);
  doc.body = new FakeEl('body', doc);
  doc.defaultView = { HTMLIFrameElement: FakeIframe };

  const storageMap = new Map<string, string>();
  const mockLocalStorage = {
    getItem: (k: string) => (storageMap.has(k) ? storageMap.get(k)! : null),
    setItem: (k: string, v: string) => {
      storageMap.set(k, String(v));
    },
    removeItem: (k: string) => {
      storageMap.delete(k);
    },
    clear: () => storageMap.clear(),
  };

  (globalThis as Record<string, unknown>).HTMLIFrameElement = FakeIframe;
  (globalThis as Record<string, unknown>).document = doc;
  (globalThis as Record<string, unknown>).window = globalThis;
  (globalThis as Record<string, unknown>).localStorage = mockLocalStorage;

  const orgDb = new Map<string, { payload: AppState; revision: number }>([
    ['org-a', { payload: buildPopulatedOrgState('org-a', 'Alpha Air', 100), revision: 4 }],
    ['org-c', { payload: buildPopulatedOrgState('org-c', 'Gamma Air', 6), revision: 8 }],
  ]);
  const putRequests: Array<{ organisationId: string; expectedRevision: number; paxCount: number }> = [];
  let delayedOrgBLoad: ReturnType<typeof deferred<Response>> | null = null;
  let sessionValid = true;

  const jsonRes = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.startsWith('/api/stations/readiness')) {
      return jsonRes({
        activeTopology: 'simulator_only',
        readyForHardwareIngestion: false,
        latestEventSeq: 0,
        inbound: { configured: false, meetsMinLength: false },
        outbound: { apiKeyConfigured: false, baseUrlOrigin: null, probe: { status: 'not_configured' } },
      });
    }
    if (url === '/api/auth/session') {
      return jsonRes({
        configured: true,
        authenticated: sessionValid,
        user: sessionValid ? { id: 'u-int-1', email: 'mgr@airline.test' } : null,
        organisations: sessionValid
          ? [
              { userId: 'u-int-1', organisationId: 'org-a', organisationName: 'Alpha Air', role: 'Survey Manager', status: 'active' },
              { userId: 'u-int-1', organisationId: 'org-b', organisationName: 'Beta Air', role: 'Survey Manager', status: 'active' },
              { userId: 'u-int-1', organisationId: 'org-c', organisationName: 'Gamma Air', role: 'Survey Manager', status: 'active' },
            ]
          : [],
      });
    }
    if (url === '/api/auth/refresh') {
      return jsonRes({ authenticated: false }, 401);
    }
    if (url.startsWith('/api/workspace?')) {
      if (!sessionValid) return jsonRes({ error: 'Expired' }, 401);
      const parsedUrl = new URL(url, 'http://localhost');
      const orgId = parsedUrl.searchParams.get('organisationId') || '';
      if (orgId === 'org-b' && delayedOrgBLoad) {
        return delayedOrgBLoad.promise;
      }
      const hit = orgDb.get(orgId);
      if (!hit) {
        return jsonRes({ organisationId: orgId, role: 'Survey Manager', snapshot: null });
      }
      return jsonRes({
        organisationId: orgId,
        role: 'Survey Manager',
        snapshot: {
          payload: hit.payload,
          revision: hit.revision,
          schemaVersion: 2,
          checksumSha256: 'test-checksum',
        },
      });
    }
    if (url === '/api/workspace' && init?.method === 'PUT') {
      const body = JSON.parse(String(init.body || '{}')) as {
        organisationId: string;
        expectedRevision: number;
        payload: AppState;
      };
      putRequests.push({
        organisationId: body.organisationId,
        expectedRevision: body.expectedRevision,
        paxCount: body.payload.passengerMeasurements.length,
      });
      const current = orgDb.get(body.organisationId);
      const nextRev = (current?.revision ?? 0) + 1;
      orgDb.set(body.organisationId, { payload: body.payload, revision: nextRev });
      return jsonRes({ ok: true, revision: nextRev, organisationId: body.organisationId });
    }
    return jsonRes({ ok: true });
  }) as typeof fetch;

  try {
    const { AppProvider, useAppStore } = await import('../store/useAppStore');
    let latestStore!: ReturnType<typeof useAppStore>;
    function Harness() {
      latestStore = useAppStore();
      return null;
    }

    const container = (doc.createElement as (t: string) => unknown)('div');
    const root = createRoot(container as Element);

    await act(async () => {
      root.render(React.createElement(AppProvider, null, React.createElement(Harness)));
    });
    // Flush async session + initial org-a hydration
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    assert.equal(latestStore.selectedOrganisationId, 'org-a');
    assert.equal(latestStore.workspaceViewState, 'loaded');
    assert.equal(latestStore.state.passengerMeasurements.length, 100);
    assert.equal(latestStore.state.organisation.id, 'org-a');

    // Switch to EMPTY Org B -> A's 100 records vanish, viewState='empty_org', zero PUTs sent to B
    await act(async () => {
      const swB = await latestStore.selectOrganisation('org-b');
      assert.equal(swB.ok, true);
    });
    assert.equal(latestStore.selectedOrganisationId, 'org-b');
    assert.equal(latestStore.workspaceViewState, 'empty_org');
    assert.equal(latestStore.state.organisation.id, 'org-b');
    assert.equal(latestStore.state.passengerMeasurements.length, 0);
    assert.equal(latestStore.state.surveys.length, 0);
    assert.equal(putRequests.length, 0);

    // Switch back to Org A, edit 1 passenger, verify save_first flushes ONLY to org-a before switching to C
    await act(async () => {
      await latestStore.selectOrganisation('org-a');
    });
    act(() => {
      latestStore.addPassengerMeasurement(makePax('srv-a1', 101));
    });
    assert.equal(latestStore.hasUnsavedCloudChanges, true);

    await act(async () => {
      const promptRes = await latestStore.selectOrganisation('org-c');
      assert.equal(promptRes.requiresUnsavedDecision, true);
    });
    assert.equal(latestStore.selectedOrganisationId, 'org-a', 'Prompt must keep Org A intact');

    await act(async () => {
      const saveFirstRes = await latestStore.selectOrganisation('org-c', { unsavedStrategy: 'save_first' });
      assert.equal(saveFirstRes.ok, true);
    });
    assert.equal(latestStore.selectedOrganisationId, 'org-c');
    assert.equal(latestStore.state.passengerMeasurements.length, 6);
    assert.deepEqual(putRequests, [{ organisationId: 'org-a', expectedRevision: 4, paxCount: 101 }]);

    // Rapid switch C -> B (slow) -> A (fast), resolve late B after A succeeds -> A must remain active
    delayedOrgBLoad = deferred<Response>();
    let pSwitchB!: Promise<{ ok: boolean; error?: string }>;
    let pSwitchA!: Promise<{ ok: boolean; error?: string }>;
    await act(async () => {
      pSwitchB = latestStore.selectOrganisation('org-b');
      pSwitchA = latestStore.selectOrganisation('org-a');
      await pSwitchA;
    });
    assert.equal(latestStore.selectedOrganisationId, 'org-a');
    assert.equal(latestStore.state.passengerMeasurements.length, 101);

    await act(async () => {
      delayedOrgBLoad!.resolve(
        jsonRes({
          organisationId: 'org-b',
          role: 'Survey Manager',
          snapshot: {
            payload: buildPopulatedOrgState('org-b', 'Beta Air', 77),
            revision: 99,
            schemaVersion: 2,
            checksumSha256: 'late',
          },
        })
      );
      const lateB = await pSwitchB;
      assert.equal(lateB.ok, false);
    });
    assert.equal(latestStore.selectedOrganisationId, 'org-a');
    assert.equal(latestStore.state.passengerMeasurements.length, 101);

    // Unauthorised org switch denied
    await act(async () => {
      const denied = await latestStore.selectOrganisation('org-unauthorized');
      assert.equal(denied.ok, false);
      assert.match(denied.error || '', /Access denied/i);
    });

    // Session expiry during load clears org state cleanly
    sessionValid = false;
    await act(async () => {
      const expRes = await latestStore.selectOrganisation('org-c');
      assert.equal(expRes.ok, false);
    });
    assert.equal(latestStore.selectedOrganisationId, null);
    assert.equal(latestStore.state.passengerMeasurements.length, 0);

    await act(async () => {
      root.unmount();
    });
  } finally {
    globalThis.fetch = prevFetch;
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDoc;
    (globalThis as Record<string, unknown>).localStorage = prevLocalStorage;
    (globalThis as Record<string, unknown>).HTMLIFrameElement = prevIframe;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevActEnv;
  }
});

test('Stage F.2 (Scenarios D, E, I): Production mode prevents client auditEvents duplication while Demo mode still records local auditEvents', async () => {
  const existingLegacyEvent: import('../types/domain').AuditEvent = {
    id: 'AUD-LEGACY-1',
    timestamp: '2026-10-01T09:00:00Z',
    actionType: 'Survey Created',
    userId: 'usr-old',
    userName: 'Legacy User',
    userRole: 'Administrator',
    entityId: 'srv-a1',
    summary: 'Historical event from snapshot',
  };

  const orgAState = buildPopulatedOrgState('org-a', 'Alpha Air', 2);
  orgAState.auditEvents = [existingLegacyEvent];

  const ctrl = new OrgSwitchController({
    getMemberships: () => [
      { organisationId: 'org-a', organisationName: 'Alpha Air', role: 'Administrator', status: 'active' },
    ],
    getCurrentUser: () => ({ id: 'u-1', email: 'admin@airline.test' }),
    initialState: buildPopulatedOrgState('demo', 'Demo Local', 1),
    loadWorkspace: async (orgId): Promise<OrgSwitchLoadResult> => ({
      ok: true,
      organisationId: orgId,
      role: 'Administrator',
      state: structuredClone(orgAState),
      revision: 1,
    }),
    saveWorkspace: async (_orgId, _st, expectedRevision): Promise<OrgSwitchSaveResult> => ({
      ok: true,
      revision: expectedRevision + 1,
    }),
  });

  // Scenario I: Demo mode still appends local client auditEvents cleanly
  const demoEdit = ctrl.applyLocalEdit((prev) => ({
    ...prev,
    passengerMeasurements: [...prev.passengerMeasurements, makePax('srv-a1', 99)],
    auditEvents: [
      {
        ...existingLegacyEvent,
        id: 'AUD-DEMO-NEW',
        summary: 'Added measurement in Demo mode',
      },
      ...prev.auditEvents,
    ],
  }));
  assert.equal(demoEdit.ok, true);
  assert.equal(ctrl.getSnapshot().state.auditEvents.some((e) => e.id === 'AUD-DEMO-NEW'), true);

  // Scenarios D & E: In Production mode, mutations preserve pre-existing auditEvents length without appending client events
  const loaded = await ctrl.switchToOrganisation('org-a', { unsavedStrategy: 'discard' });
  assert.equal(loaded.ok, true);
  assert.equal(ctrl.getSnapshot().storageMode, 'production');
  assert.equal(ctrl.getSnapshot().state.auditEvents.length, 1);

  const prodEdit = ctrl.applyLocalEdit((prev) => ({
    ...prev,
    passengerMeasurements: [...prev.passengerMeasurements, makePax('srv-a1', 100)],
    auditEvents: [
      {
        ...existingLegacyEvent,
        id: 'AUD-CLIENT-DUPLICATE',
        summary: 'Should NOT be stored in production AppState.auditEvents',
      },
      ...prev.auditEvents,
    ],
  }));
  assert.equal(prodEdit.ok, true);
  assert.equal(ctrl.getSnapshot().state.passengerMeasurements.length, 3);
  assert.equal(ctrl.getSnapshot().state.auditEvents.length, 1);
  assert.equal(ctrl.getSnapshot().state.auditEvents[0].id, 'AUD-LEGACY-1');

  ctrl.dispose();
});


