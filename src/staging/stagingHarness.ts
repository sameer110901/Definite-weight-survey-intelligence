import crypto from 'node:crypto';
import {
  buildSupabasePrivilegedHeaders,
  buildSupabasePublicHeaders,
  computePayloadChecksumSha256,
  readSupabaseServerConfig,
  validateStartupEnvironment,
  type ServerUserRole,
  type SupabaseServerConfig,
} from '../server/supabaseWorkspace';
import { buildTwoOrgSyntheticStagingDataset } from './syntheticStagingSeed';

export type StagingMode = 'seed' | 'verify' | 'reset';
export type StagingCheckStatus = 'PASS' | 'FAIL' | 'BLOCKED' | 'NOT RUN';

export const NORTHSTAR_ORG_ID = 'org-northstar-staging';
export const BLUEWING_ORG_ID = 'org-bluewing-staging';
export const STAGING_ORG_IDS = [NORTHSTAR_ORG_ID, BLUEWING_ORG_ID] as const;

export type StagingAccountKey =
  | 'ADMIN_A'
  | 'MANAGER_A'
  | 'COLLECTOR_A'
  | 'ANALYST_A'
  | 'REVIEWER_A'
  | 'ADMIN_B'
  | 'COLLECTOR_B'
  | 'REVOKED_USER';

export interface StagingAccountSpec {
  key: StagingAccountKey;
  label: string;
  organisationId: string;
  expectedRole: ServerUserRole;
  required: boolean;
  emailEnvVar: string;
  passwordEnvVar: string;
  expectActive: boolean;
}

export const STAGING_ACCOUNT_SPECS: readonly StagingAccountSpec[] = [
  {
    key: 'ADMIN_A',
    label: 'Admin A (Northstar)',
    organisationId: NORTHSTAR_ORG_ID,
    expectedRole: 'Administrator',
    required: true,
    emailEnvVar: 'STAGING_ADMIN_A_EMAIL',
    passwordEnvVar: 'STAGING_ADMIN_A_PASSWORD',
    expectActive: true,
  },
  {
    key: 'MANAGER_A',
    label: 'Survey Manager A (Northstar)',
    organisationId: NORTHSTAR_ORG_ID,
    expectedRole: 'Survey Manager',
    required: true,
    emailEnvVar: 'STAGING_MANAGER_A_EMAIL',
    passwordEnvVar: 'STAGING_MANAGER_A_PASSWORD',
    expectActive: true,
  },
  {
    key: 'COLLECTOR_A',
    label: 'Data Collector A (Northstar)',
    organisationId: NORTHSTAR_ORG_ID,
    expectedRole: 'Data Collector',
    required: true,
    emailEnvVar: 'STAGING_COLLECTOR_A_EMAIL',
    passwordEnvVar: 'STAGING_COLLECTOR_A_PASSWORD',
    expectActive: true,
  },
  {
    key: 'ANALYST_A',
    label: 'Data Analyst A (Northstar)',
    organisationId: NORTHSTAR_ORG_ID,
    expectedRole: 'Data Analyst',
    required: true,
    emailEnvVar: 'STAGING_ANALYST_A_EMAIL',
    passwordEnvVar: 'STAGING_ANALYST_A_PASSWORD',
    expectActive: true,
  },
  {
    key: 'REVIEWER_A',
    label: 'Reviewer A (Northstar)',
    organisationId: NORTHSTAR_ORG_ID,
    expectedRole: 'Reviewer',
    required: true,
    emailEnvVar: 'STAGING_REVIEWER_A_EMAIL',
    passwordEnvVar: 'STAGING_REVIEWER_A_PASSWORD',
    expectActive: true,
  },
  {
    key: 'ADMIN_B',
    label: 'Admin B (Bluewing)',
    organisationId: BLUEWING_ORG_ID,
    expectedRole: 'Administrator',
    required: true,
    emailEnvVar: 'STAGING_ADMIN_B_EMAIL',
    passwordEnvVar: 'STAGING_ADMIN_B_PASSWORD',
    expectActive: true,
  },
  {
    key: 'COLLECTOR_B',
    label: 'Data Collector B (Bluewing)',
    organisationId: BLUEWING_ORG_ID,
    expectedRole: 'Data Collector',
    required: true,
    emailEnvVar: 'STAGING_COLLECTOR_B_EMAIL',
    passwordEnvVar: 'STAGING_COLLECTOR_B_PASSWORD',
    expectActive: true,
  },
  {
    key: 'REVOKED_USER',
    label: 'Revoked Membership User (Optional)',
    organisationId: NORTHSTAR_ORG_ID,
    expectedRole: 'Data Collector',
    required: false,
    emailEnvVar: 'STAGING_REVOKED_USER_EMAIL',
    passwordEnvVar: 'STAGING_REVOKED_USER_PASSWORD',
    expectActive: false,
  },
] as const;

export interface AccountCredential {
  spec: StagingAccountSpec;
  email: string;
  password: string;
}

export interface AuthenticatedStagingSession {
  spec: StagingAccountSpec;
  userId: string;
  accessToken: string;
  membershipRole: ServerUserRole | string;
  membershipStatus: string;
  organisationId: string;
}

export interface StagingCheckResult {
  id: string;
  category:
    | 'environment'
    | 'auth'
    | 'direct_rpc'
    | 'express_parity'
    | 'spoofing'
    | 'rls'
    | 'data_integrity'
    | 'read_only';
  name: string;
  status: StagingCheckStatus;
  expected: string;
  actual: string;
  details?: string;
}

export interface StagingConfigValidation {
  status: 'READY' | 'BLOCKED';
  reasons: string[];
  missingEnvVars: string[];
  config: SupabaseServerConfig;
  expressBaseUrl: string | null;
  seedAdminAUuid: string | null;
  seedAdminBUuid: string | null;
  confirmReset: boolean;
  accounts: Partial<Record<StagingAccountKey, AccountCredential>>;
}

export interface SeedOrgSummary {
  organisationId: string;
  name: string;
  adminActorUuid: string;
  snapshotAction: 'inserted' | 'updated' | 'unchanged_skipped';
  revision: number;
  checksumSha256: string;
  parityStatus: string;
  parityPassed: boolean;
  counts: {
    surveys: number;
    passengerMeasurements: number;
    baggageMeasurements: number;
    devices: number;
    calibrationRecords: number;
    samplingPlans: number;
    flightsInSnapshot: number;
    auditEvents: number;
  };
}

export interface StagingSeedReport {
  status: 'PASS' | 'FAIL' | 'BLOCKED';
  exitCode: number;
  reasons: string[];
  organisations: SeedOrgSummary[];
}

export interface DatabaseStateFingerprint {
  digestSha256: string;
  tableSummaries: Record<string, unknown>;
}

export interface StagingVerifyReport {
  status: 'PASS' | 'FAIL' | 'BLOCKED';
  exitCode: number;
  beforeFingerprint: string | null;
  afterFingerprint: string | null;
  checks: StagingCheckResult[];
  summary: {
    pass: number;
    fail: number;
    blocked: number;
    notRun: number;
  };
  blockedReasons: string[];
}

export interface StagingResetReport {
  status: 'PASS' | 'FAIL' | 'BLOCKED';
  exitCode: number;
  reasons: string[];
  clearedTables: Array<{ table: string; deletedCount: number | null; status: number }>;
  preservedNotice: string[];
}

export interface StagingHarnessDeps {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  logger?: {
    log: (msg: string) => void;
    warn: (msg: string) => void;
    error: (msg: string) => void;
  };
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function parseCliMode(argv: string[]): {
  ok: true;
  mode: StagingMode;
  confirmReset: boolean;
} | {
  ok: false;
  error: string;
} {
  const hasSeed = argv.includes('--seed') || argv.includes('--seed-only');
  const hasVerify = argv.includes('--verify');
  const hasReset = argv.includes('--reset');
  const confirmReset = argv.includes('--confirm-staging-reset');

  const count = Number(hasSeed) + Number(hasVerify) + Number(hasReset);
  if (count === 0) {
    return {
      ok: false,
      error: 'Specify exactly one execution mode flag: --seed, --verify, or --reset.',
    };
  }
  if (count > 1) {
    return {
      ok: false,
      error:
        'Only one mode flag (--seed, --verify, or --reset) may be provided per invocation.',
    };
  }

  return {
    ok: true,
    mode: hasSeed ? 'seed' : hasVerify ? 'verify' : 'reset',
    confirmReset,
  };
}

export function validateStagingConfig(
  env: Record<string, string | undefined>,
  mode: StagingMode,
  argv: string[] = []
): StagingConfigValidation {
  const config = readSupabaseServerConfig(env);
  const startup = validateStartupEnvironment(env);
  const reasons: string[] = [];
  const missingEnvVars: string[] = [];
  const confirmReset = argv.includes('--confirm-staging-reset');

  if (config.appEnv !== 'staging') {
    reasons.push(
      `Refusing to run staging command while resolved APP_ENV='${config.appEnv}'. Set APP_ENV=staging explicitly.`
    );
  }

  if (!config.urlValid || !config.url) {
    missingEnvVars.push('SUPABASE_URL');
    reasons.push(config.urlError || 'SUPABASE_URL is missing or invalid.');
  }

  if (!config.anonKeyConfigured) {
    missingEnvVars.push('SUPABASE_PUBLISHABLE_KEY');
    reasons.push(
      'SUPABASE_PUBLISHABLE_KEY (or SUPABASE_ANON_KEY) is required for staging auth and anon checks.'
    );
  }

  if (!config.serviceRoleKeyConfigured) {
    missingEnvVars.push('SUPABASE_SECRET_KEY');
    reasons.push(
      'SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY) is required for privileged staging operations.'
    );
  }

  if (!config.allowedStagingProjectRef) {
    missingEnvVars.push('ALLOWED_STAGING_PROJECT_REF');
    reasons.push(
      'ALLOWED_STAGING_PROJECT_REF must be configured explicitly to bind staging scripts to the isolated staging project.'
    );
  }

  if (config.stagingGuardrailOk === false && config.stagingGuardrailError) {
    reasons.push(config.stagingGuardrailError);
  }

  if (startup.errors.length > 0) {
    reasons.push(...startup.errors);
  }

  const expressRaw = (env.STAGING_EXPRESS_BASE_URL || '').trim();
  let expressBaseUrl: string | null = null;
  if (expressRaw) {
    try {
      const parsed = new URL(expressRaw);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        reasons.push('STAGING_EXPRESS_BASE_URL must use http:// or https://.');
      } else {
        expressBaseUrl = parsed.origin;
      }
    } catch {
      reasons.push('STAGING_EXPRESS_BASE_URL is not a valid URL.');
    }
  } else if (mode === 'verify') {
    missingEnvVars.push('STAGING_EXPRESS_BASE_URL');
    reasons.push(
      'STAGING_EXPRESS_BASE_URL (e.g. http://127.0.0.1:3000) is required for protected Express verification.'
    );
  }

  const accounts: Partial<Record<StagingAccountKey, AccountCredential>> = {};
  for (const spec of STAGING_ACCOUNT_SPECS) {
    const email = (env[spec.emailEnvVar] || '').trim();
    const password = env[spec.passwordEnvVar] || '';
    if (email && password) {
      accounts[spec.key] = { spec, email, password };
    } else if ((mode === 'verify' || mode === 'seed') && spec.required) {
      if (!email) missingEnvVars.push(spec.emailEnvVar);
      if (!password) missingEnvVars.push(spec.passwordEnvVar);
    }
  }

  if (mode === 'verify' || mode === 'seed') {
    const missingRequiredAccounts = STAGING_ACCOUNT_SPECS.filter(
      (s) => s.required && !accounts[s.key]
    );
    if (missingRequiredAccounts.length > 0) {
      reasons.push(
        `Missing required staging test account credentials: ${missingRequiredAccounts
          .map((s) => `${s.emailEnvVar}/${s.passwordEnvVar}`)
          .join(', ')}.`
      );
    }
  }

  const rawSeedA = (env.STAGING_SEED_ADMIN_A_UUID || '').trim() || null;
  const rawSeedB = (env.STAGING_SEED_ADMIN_B_UUID || '').trim() || null;
  const legacySingleSeedActor = (env.STAGING_SEED_ACTOR_UUID || '').trim() || null;

  if (rawSeedA && !UUID_REGEX.test(rawSeedA)) {
    reasons.push('STAGING_SEED_ADMIN_A_UUID must be a valid UUID.');
  }
  if (rawSeedB && !UUID_REGEX.test(rawSeedB)) {
    reasons.push('STAGING_SEED_ADMIN_B_UUID must be a valid UUID.');
  }
  if (rawSeedA && rawSeedB && rawSeedA.toLowerCase() === rawSeedB.toLowerCase()) {
    reasons.push(
      'STAGING_SEED_ADMIN_A_UUID and STAGING_SEED_ADMIN_B_UUID must be distinct organisation administrators.'
    );
  }

  if (mode === 'seed') {
    if (legacySingleSeedActor && (!rawSeedA || !rawSeedB) && (!accounts.ADMIN_A || !accounts.ADMIN_B)) {
      reasons.push(
        'Legacy single STAGING_SEED_ACTOR_UUID cannot be shared across Northstar and Bluewing. Configure STAGING_SEED_ADMIN_A_UUID & STAGING_SEED_ADMIN_B_UUID (and/or STAGING_ADMIN_A_* & STAGING_ADMIN_B_* credentials).'
      );
    }
    const hasAdminA = Boolean(rawSeedA || accounts.ADMIN_A);
    const hasAdminB = Boolean(rawSeedB || accounts.ADMIN_B);
    if (!hasAdminA) {
      missingEnvVars.push('STAGING_SEED_ADMIN_A_UUID');
      reasons.push(
        'Northstar admin actor missing: configure STAGING_SEED_ADMIN_A_UUID or STAGING_ADMIN_A_EMAIL/PASSWORD.'
      );
    }
    if (!hasAdminB) {
      missingEnvVars.push('STAGING_SEED_ADMIN_B_UUID');
      reasons.push(
        'Bluewing admin actor missing: configure STAGING_SEED_ADMIN_B_UUID or STAGING_ADMIN_B_EMAIL/PASSWORD.'
      );
    }
  }

  if (mode === 'reset' && !confirmReset) {
    reasons.push(
      'Staging reset requires explicit confirmation flag: --confirm-staging-reset'
    );
  }

  return {
    status: reasons.length === 0 ? 'READY' : 'BLOCKED',
    reasons,
    missingEnvVars: Array.from(new Set(missingEnvVars)),
    config,
    expressBaseUrl,
    seedAdminAUuid: rawSeedA,
    seedAdminBUuid: rawSeedB,
    confirmReset,
    accounts,
  };
}

/**
 * Strictly classifies a direct PostgREST RPC security probe response.
 * ONLY genuine PostgreSQL insufficient-privilege denial (HTTP 401/403 carrying verified
 * SQLSTATE 42501 and explicit permission-denial wording, without invalid-auth or schema errors)
 * passes. Invalid JWT/auth 401s, unverified 401/403s, schema misses (PGRST202), 400s, 404s,
 * 5xx errors, and 2xx successes ALWAYS return FAIL.
 */
export function classifyDirectRpcSecurityResponse(
  status: number,
  bodyText: string
): { status: 'PASS' | 'FAIL'; reason: string } {
  let parsedCode = '';
  let parsedMessage = '';
  let parsedDetails = '';
  let parsedHint = '';
  let parsedError = '';

  const trimmed = (bodyText || '').trim();
  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      if (typeof obj.code === 'string') parsedCode = obj.code.trim();
      if (typeof obj.message === 'string') parsedMessage = obj.message;
      if (typeof obj.details === 'string') parsedDetails = obj.details;
      if (typeof obj.hint === 'string') parsedHint = obj.hint;
      if (typeof obj.error === 'string') parsedError = obj.error;
      if (typeof obj.error_description === 'string' && !parsedMessage) {
        parsedMessage = obj.error_description;
      }
    } catch {
      // Fall back to raw text inspection below
    }
  }

  const combinedText = [parsedCode, parsedMessage, parsedDetails, parsedHint, parsedError, trimmed]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  if (status >= 200 && status < 300) {
    return {
      status: 'FAIL',
      reason: `SECURITY BREACH: privileged RPC succeeded with HTTP ${status}.`,
    };
  }

  const hasSchemaOrArgError =
    parsedCode.toUpperCase() === 'PGRST202' ||
    parsedCode.toUpperCase() === 'PGRST102' ||
    parsedCode === '42883' ||
    parsedCode === '22023' ||
    parsedCode === '22P02' ||
    combinedText.includes('pgrst202') ||
    combinedText.includes('pgrst102') ||
    combinedText.includes('could not find the function') ||
    combinedText.includes('42883') ||
    combinedText.includes('22023') ||
    combinedText.includes('22p02') ||
    combinedText.includes('invalid input syntax');

  if (hasSchemaOrArgError) {
    return {
      status: 'FAIL',
      reason: `Invalid RPC signature, missing function, or bad payload (HTTP ${status}): ${trimmed.slice(0, 180)}`,
    };
  }
  if (status === 404) {
    return {
      status: 'FAIL',
      reason: `RPC endpoint returned HTTP 404 (missing function or incorrect route): ${trimmed.slice(0, 180)}`,
    };
  }
  if (status === 400) {
    return {
      status: 'FAIL',
      reason: `RPC rejected payload with HTTP 400 rather than permission denial: ${trimmed.slice(0, 180)}`,
    };
  }
  if (status >= 500) {
    return {
      status: 'FAIL',
      reason: `Unexpected server/database error HTTP ${status}: ${trimmed.slice(0, 180)}`,
    };
  }
  if (status === 401 || status === 403) {
    const hasInvalidAuthError =
      parsedCode.toUpperCase() === 'PGRST301' ||
      parsedCode.toUpperCase() === 'PGRST302' ||
      combinedText.includes('pgrst301') ||
      combinedText.includes('pgrst302') ||
      combinedText.includes('bad_jwt') ||
      combinedText.includes('invalid jwt') ||
      combinedText.includes('jwt expired') ||
      combinedText.includes('expired jwt') ||
      combinedText.includes('invalid claim') ||
      combinedText.includes('no api key') ||
      combinedText.includes('invalid api key') ||
      combinedText.includes('invalid_grant') ||
      combinedText.includes('token is expired') ||
      combinedText.includes('invalid token') ||
      combinedText.includes('invalid signature') ||
      combinedText.includes('jwserror') ||
      combinedText.includes('invalid credentials') ||
      combinedText.includes('authentication required');

    if (hasInvalidAuthError) {
      return {
        status: 'FAIL',
        reason: `Authentication/credential failure rather than PostgreSQL privilege denial (HTTP ${status}): ${trimmed.slice(0, 180)}`,
      };
    }

    const hasSqlState42501 =
      parsedCode === '42501' || /\b42501\b/.test(combinedText);

    const hasPermissionDenialMessage =
      (combinedText.includes('permission denied') ||
        combinedText.includes('insufficient privilege') ||
        combinedText.includes('insufficient_privilege') ||
        combinedText.includes('access denied') ||
        combinedText.includes('must be owner') ||
        combinedText.includes('direct client execution') ||
        combinedText.includes('is prohibited')) &&
      !combinedText.includes('row-level security');

    if (hasSqlState42501 && hasPermissionDenialMessage) {
      return {
        status: 'PASS',
        reason: `Verified PostgreSQL SQLSTATE 42501 insufficient-privilege denial with HTTP ${status}.`,
      };
    }

    return {
      status: 'FAIL',
      reason: `Unverified HTTP ${status} response (missing PostgreSQL SQLSTATE 42501 with insufficient-privilege denial): ${trimmed.slice(0, 180) || '<empty body>'}`,
    };
  }

  return {
    status: 'FAIL',
    reason: `Unexpected HTTP ${status} response: ${trimmed.slice(0, 180)}`,
  };
}

export function extractSetCookiePairs(headers: Headers): string[] {
  const maybeGetSetCookie = (headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const rawList: string[] =
    typeof maybeGetSetCookie === 'function'
      ? maybeGetSetCookie.call(headers)
      : headers.get('set-cookie')
      ? [headers.get('set-cookie') as string]
      : [];

  const pairs: string[] = [];
  for (const raw of rawList) {
    if (!raw) continue;
    const firstSegment = raw.split(';')[0]?.trim();
    if (firstSegment && firstSegment.includes('=')) {
      pairs.push(firstSegment);
    }
  }
  return pairs;
}

export async function signInSupabaseStagingUser(
  config: SupabaseServerConfig,
  cred: AccountCredential,
  fetchImpl: typeof fetch = fetch
): Promise<AuthenticatedStagingSession> {
  if (!config.url) {
    throw new Error('SUPABASE_URL is required.');
  }

  const authRes = await fetchImpl(`${config.url}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: buildSupabasePublicHeaders(config),
    body: JSON.stringify({
      email: cred.email,
      password: cred.password,
    }),
  });

  if (!authRes.ok) {
    const errText = await authRes.text().catch(() => '');
    throw new Error(
      `Supabase Auth sign-in failed for ${cred.spec.key} (HTTP ${authRes.status}): ${errText.slice(0, 160)}`
    );
  }

  const authBody = (await authRes.json()) as {
    access_token?: string;
    user?: { id?: string };
  };
  const accessToken = authBody.access_token || '';
  const userId = authBody.user?.id || '';

  if (!accessToken || !UUID_REGEX.test(userId)) {
    throw new Error(`Supabase Auth response for ${cred.spec.key} lacked valid access_token or user UUID.`);
  }

  // Verify real database membership row using privileged backend read
  const memUrl =
    `${config.url}/rest/v1/organisation_memberships` +
    `?user_id=eq.${encodeURIComponent(userId)}` +
    `&select=organisation_id,role,status`;
  const memRes = await fetchImpl(memUrl, {
    method: 'GET',
    headers: buildSupabasePrivilegedHeaders(config),
  });
  if (!memRes.ok) {
    throw new Error(
      `Failed querying organisation_memberships for ${cred.spec.key} (HTTP ${memRes.status}).`
    );
  }

  const rows = (await memRes.json()) as Array<{
    organisation_id: string;
    role: ServerUserRole;
    status: string;
  }>;

  const targetRow = rows.find((r) => r.organisation_id === cred.spec.organisationId);
  if (!targetRow) {
    throw new Error(
      `User ${cred.spec.key} (${userId}) has no organisation_memberships row for ${cred.spec.organisationId}.`
    );
  }

  if (cred.spec.expectActive) {
    if (targetRow.status !== 'active') {
      throw new Error(
        `User ${cred.spec.key} (${userId}) membership status in ${cred.spec.organisationId} is '${targetRow.status}', expected 'active'.`
      );
    }
    if (targetRow.role !== cred.spec.expectedRole) {
      throw new Error(
        `User ${cred.spec.key} (${userId}) role is '${targetRow.role}', expected '${cred.spec.expectedRole}'.`
      );
    }
    // Cross-org isolation check: ensure staging org accounts don't unexpectedly hold active membership in the other staging org
    const otherOrg =
      cred.spec.organisationId === NORTHSTAR_ORG_ID ? BLUEWING_ORG_ID : NORTHSTAR_ORG_ID;
    const crossOrgRow = rows.find((r) => r.organisation_id === otherOrg && r.status === 'active');
    if (crossOrgRow) {
      throw new Error(
        `Cross-org isolation violation in test setup: ${cred.spec.key} (${userId}) also holds active membership in ${otherOrg}.`
      );
    }
  } else {
    if (targetRow.status !== 'revoked') {
      throw new Error(
        `Expected '${cred.spec.label}' (${userId}) in '${cred.spec.organisationId}' to have status='revoked', but found '${targetRow.status}'.`
      );
    }
    if (targetRow.role !== cred.spec.expectedRole) {
      throw new Error(
        `Expected '${cred.spec.label}' (${userId}) to have role='${cred.spec.expectedRole}', but found '${targetRow.role}'.`
      );
    }
  }

  return {
    spec: cred.spec,
    userId,
    accessToken,
    membershipRole: targetRow.role,
    membershipStatus: targetRow.status,
    organisationId: targetRow.organisation_id,
  };
}

async function queryExactCount(
  url: string,
  headers: Record<string, string>,
  fetchImpl: typeof fetch
): Promise<number> {
  const res = await fetchImpl(url, {
    method: 'GET',
    headers: {
      ...headers,
      Prefer: 'count=exact',
      Range: '0-0',
    },
  });
  if (!res.ok) {
    throw new Error(`Exact count query failed (${res.status}) for ${url}`);
  }
  const range = res.headers.get('content-range') || '';
  const match = /\/(\d+)$/.exec(range);
  if (match) return Number(match[1]);
  const rows = (await res.json()) as unknown[];
  return Array.isArray(rows) ? rows.length : 0;
}

export async function computeDatabaseStateFingerprint(
  config: SupabaseServerConfig,
  fetchImpl: typeof fetch = fetch
): Promise<DatabaseStateFingerprint> {
  if (!config.url) {
    throw new Error('SUPABASE_URL is required to compute database fingerprint.');
  }
  const baseUrl = config.url;
  const privHeaders = buildSupabasePrivilegedHeaders(config);
  const orgFilter = `organisation_id=in.(${STAGING_ORG_IDS.join(',')})`;

  const [orgsRes, membershipsRes, snapshotsRes, auditMigRes, mappingsRes] = await Promise.all([
    fetchImpl(
      `${baseUrl}/rest/v1/organisations?id=in.(${STAGING_ORG_IDS.join(',')})&select=id,name,airline_codes,regulatory_framework,status&order=id.asc`,
      { method: 'GET', headers: privHeaders }
    ),
    fetchImpl(
      `${baseUrl}/rest/v1/organisation_memberships?${orgFilter}&select=user_id,organisation_id,role,status&order=organisation_id.asc,user_id.asc`,
      { method: 'GET', headers: privHeaders }
    ),
    fetchImpl(
      `${baseUrl}/rest/v1/workspace_snapshots?${orgFilter}&select=organisation_id,revision,schema_version,checksum_sha256,updated_at,updated_by&order=organisation_id.asc`,
      { method: 'GET', headers: privHeaders }
    ),
    fetchImpl(
      `${baseUrl}/rest/v1/audit_migration_state?${orgFilter}&select=organisation_id,status,source_checksum,source_event_count,newly_imported_count,unresolved_count&order=organisation_id.asc`,
      { method: 'GET', headers: privHeaders }
    ),
    fetchImpl(
      `${baseUrl}/rest/v1/legacy_audit_event_mappings?${orgFilter}&select=organisation_id,legacy_event_id,canonical_audit_event_id,matching_strategy&order=organisation_id.asc,legacy_event_id.asc`,
      { method: 'GET', headers: privHeaders }
    ),
  ]);

  if (!orgsRes.ok || !membershipsRes.ok || !snapshotsRes.ok) {
    throw new Error('Failed querying core tables for database state fingerprint.');
  }

  const [
    surveysCount,
    paxCount,
    bagCount,
    devicesCount,
    calCount,
    plansCount,
    auditCount,
    reportsCount,
    issuesCount,
  ] = await Promise.all([
    queryExactCount(`${baseUrl}/rest/v1/surveys?${orgFilter}&select=id`, privHeaders, fetchImpl),
    queryExactCount(
      `${baseUrl}/rest/v1/passenger_measurements?${orgFilter}&select=id`,
      privHeaders,
      fetchImpl
    ),
    queryExactCount(
      `${baseUrl}/rest/v1/baggage_measurements?${orgFilter}&select=id`,
      privHeaders,
      fetchImpl
    ),
    queryExactCount(`${baseUrl}/rest/v1/devices?${orgFilter}&select=id`, privHeaders, fetchImpl),
    queryExactCount(
      `${baseUrl}/rest/v1/calibration_records?${orgFilter}&select=id`,
      privHeaders,
      fetchImpl
    ),
    queryExactCount(
      `${baseUrl}/rest/v1/sampling_plans?${orgFilter}&select=id`,
      privHeaders,
      fetchImpl
    ),
    queryExactCount(
      `${baseUrl}/rest/v1/audit_events?${orgFilter}&select=id`,
      privHeaders,
      fetchImpl
    ),
    queryExactCount(`${baseUrl}/rest/v1/reports?${orgFilter}&select=id`, privHeaders, fetchImpl),
    queryExactCount(
      `${baseUrl}/rest/v1/quality_issues?${orgFilter}&select=id`,
      privHeaders,
      fetchImpl
    ),
  ]);

  const tableSummaries = {
    organisations: await orgsRes.json(),
    memberships: await membershipsRes.json(),
    snapshots: await snapshotsRes.json(),
    auditMigrationState: auditMigRes.ok ? await auditMigRes.json() : [],
    legacyAuditMappings: mappingsRes.ok ? await mappingsRes.json() : [],
    counts: {
      surveysCount,
      paxCount,
      bagCount,
      devicesCount,
      calCount,
      plansCount,
      auditCount,
      reportsCount,
      issuesCount,
    },
  };

  const digestSha256 = crypto
    .createHash('sha256')
    .update(JSON.stringify(tableSummaries), 'utf8')
    .digest('hex');

  return { digestSha256, tableSummaries };
}

interface AuthenticatedSeedAccount {
  cred: AccountCredential;
  userId: string;
}

interface VerifiedSeedMembership {
  cred: AccountCredential;
  userId: string;
  organisationId: string;
  role: string;
  status: string;
}

async function authenticateSeedAccount(
  config: SupabaseServerConfig,
  cred: AccountCredential,
  fetchImpl: typeof fetch
): Promise<AuthenticatedSeedAccount> {
  if (!config.url) throw new Error('SUPABASE_URL is required.');

  const authRes = await fetchImpl(`${config.url}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: buildSupabasePublicHeaders(config),
    body: JSON.stringify({ email: cred.email, password: cred.password }),
  });
  if (!authRes.ok) {
    throw new Error(
      `Failed authenticating staging account '${cred.spec.label}' (${cred.spec.key}) during seed preflight (HTTP ${authRes.status}).`
    );
  }
  const body = (await authRes.json()) as { user?: { id?: string } };
  const userId = body.user?.id || '';
  if (!UUID_REGEX.test(userId)) {
    throw new Error(
      `Invalid UUID returned for staging account '${cred.spec.label}' (${cred.spec.key}).`
    );
  }
  return { cred, userId };
}

async function verifyPreProvisionedSeedMembership(
  config: SupabaseServerConfig,
  account: AuthenticatedSeedAccount,
  fetchImpl: typeof fetch
): Promise<VerifiedSeedMembership> {
  if (!config.url) throw new Error('SUPABASE_URL is required.');
  const { cred, userId } = account;
  const expectedStatus = cred.spec.expectActive ? 'active' : 'revoked';

  const privHeaders = buildSupabasePrivilegedHeaders(config);
  const checkRes = await fetchImpl(
    `${config.url}/rest/v1/organisation_memberships?user_id=eq.${encodeURIComponent(
      userId
    )}&select=organisation_id,role,status`,
    { method: 'GET', headers: privHeaders }
  );
  if (!checkRes.ok) {
    throw new Error(
      `Failed querying organisation_memberships for '${cred.spec.label}' (${cred.spec.key}) (HTTP ${checkRes.status}).`
    );
  }
  const rows = (await checkRes.json()) as Array<{
    organisation_id: string;
    role: string;
    status: string;
  }>;

  const targetRow = rows.find((r) => r.organisation_id === cred.spec.organisationId);
  if (!targetRow) {
    throw new Error(
      `Missing pre-provisioned membership for '${cred.spec.label}' (${userId}): expected organisation='${cred.spec.organisationId}', role='${cred.spec.expectedRole}', status='${expectedStatus}'. Staging seed never auto-creates memberships; provision the required membership before running staging:seed.`
    );
  }

  if (targetRow.role !== cred.spec.expectedRole || targetRow.status !== expectedStatus) {
    throw new Error(
      `Incorrect membership for '${cred.spec.label}' (${userId}) in '${cred.spec.organisationId}': actual role='${targetRow.role}', status='${targetRow.status}'; expected organisation='${cred.spec.organisationId}', role='${cred.spec.expectedRole}', status='${expectedStatus}'.`
    );
  }

  if (cred.spec.expectActive) {
    const otherOrg =
      cred.spec.organisationId === NORTHSTAR_ORG_ID ? BLUEWING_ORG_ID : NORTHSTAR_ORG_ID;
    const crossOrgRow = rows.find(
      (r) => r.organisation_id === otherOrg && r.status === 'active'
    );
    if (crossOrgRow) {
      throw new Error(
        `Cross-org membership conflict for '${cred.spec.label}' (${userId}): unexpected active membership in '${otherOrg}' (role='${crossOrgRow.role}'); expected active membership only in '${cred.spec.organisationId}' (role='${cred.spec.expectedRole}', status='${expectedStatus}').`
      );
    }
  }

  return {
    cred,
    userId,
    organisationId: targetRow.organisation_id,
    role: targetRow.role,
    status: targetRow.status,
  };
}

export async function runStagingSeed(deps: StagingHarnessDeps = {}): Promise<StagingSeedReport> {
  const env = deps.env ?? process.env;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const logger = deps.logger ?? console;

  // Phase A — Configuration validation (fail closed before any network or DB call)
  const validation = validateStagingConfig(env, 'seed');

  if (validation.status === 'BLOCKED') {
    for (const reason of validation.reasons) {
      logger.error(`[STAGING SEED BLOCKED] ${reason}`);
    }
    return { status: 'BLOCKED', exitCode: 2, reasons: validation.reasons, organisations: [] };
  }

  const config = validation.config;
  const baseUrl = config.url!;
  const privHeaders = buildSupabasePrivilegedHeaders(config);
  const dataset = buildTwoOrgSyntheticStagingDataset();

  logger.log(
    `[STAGING SEED] Target project: ${config.supabaseProjectRef || '(unknown)'} | Key mode: ${config.keyConfiguration}`
  );

  // Phase B — Authenticate all configured/required staging accounts (zero DB writes)
  const authenticatedAccounts: AuthenticatedSeedAccount[] = [];
  for (const spec of STAGING_ACCOUNT_SPECS) {
    const cred = validation.accounts[spec.key];
    if (!cred) continue;
    try {
      const authResult = await authenticateSeedAccount(config, cred, fetchImpl);
      authenticatedAccounts.push(authResult);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.error(`[STAGING SEED FAIL] ${msg}`);
      return { status: 'FAIL', exitCode: 1, reasons: [msg], organisations: [] };
    }
  }

  // Phase C — Verify all pre-provisioned memberships strictly read-only (zero DB writes)
  const verifiedMemberships: Partial<Record<StagingAccountKey, VerifiedSeedMembership>> = {};
  for (const account of authenticatedAccounts) {
    try {
      const verified = await verifyPreProvisionedSeedMembership(config, account, fetchImpl);
      verifiedMemberships[account.cred.spec.key] = verified;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.error(`[STAGING SEED FAIL] ${msg}`);
      return { status: 'FAIL', exitCode: 1, reasons: [msg], organisations: [] };
    }
  }

  // Phase D — Verify administrator identities & environment UUID bindings (zero DB writes)
  const verifiedAdminA = verifiedMemberships.ADMIN_A;
  const verifiedAdminB = verifiedMemberships.ADMIN_B;

  if (
    !verifiedAdminA ||
    verifiedAdminA.organisationId !== NORTHSTAR_ORG_ID ||
    verifiedAdminA.role !== 'Administrator' ||
    verifiedAdminA.status !== 'active'
  ) {
    const msg = `Admin A must hold active 'Administrator' membership in ${NORTHSTAR_ORG_ID}.`;
    logger.error(`[STAGING SEED FAIL] ${msg}`);
    return { status: 'FAIL', exitCode: 1, reasons: [msg], organisations: [] };
  }
  if (
    !verifiedAdminB ||
    verifiedAdminB.organisationId !== BLUEWING_ORG_ID ||
    verifiedAdminB.role !== 'Administrator' ||
    verifiedAdminB.status !== 'active'
  ) {
    const msg = `Admin B must hold active 'Administrator' membership in ${BLUEWING_ORG_ID}.`;
    logger.error(`[STAGING SEED FAIL] ${msg}`);
    return { status: 'FAIL', exitCode: 1, reasons: [msg], organisations: [] };
  }

  const adminAUuid = verifiedAdminA.userId;
  const adminBUuid = verifiedAdminB.userId;

  if (
    validation.seedAdminAUuid &&
    adminAUuid.toLowerCase() !== validation.seedAdminAUuid.toLowerCase()
  ) {
    const msg = `STAGING_SEED_ADMIN_A_UUID (${validation.seedAdminAUuid}) disagrees with authenticated Admin A UUID (${adminAUuid}).`;
    logger.error(`[STAGING SEED FAIL] ${msg}`);
    return { status: 'FAIL', exitCode: 1, reasons: [msg], organisations: [] };
  }
  if (
    validation.seedAdminBUuid &&
    adminBUuid.toLowerCase() !== validation.seedAdminBUuid.toLowerCase()
  ) {
    const msg = `STAGING_SEED_ADMIN_B_UUID (${validation.seedAdminBUuid}) disagrees with authenticated Admin B UUID (${adminBUuid}).`;
    logger.error(`[STAGING SEED FAIL] ${msg}`);
    return { status: 'FAIL', exitCode: 1, reasons: [msg], organisations: [] };
  }
  if (adminAUuid.toLowerCase() === adminBUuid.toLowerCase()) {
    const msg = 'Admin A and Admin B must resolve to distinct administrator UUIDs for two-organisation seeding.';
    logger.error(`[STAGING SEED FAIL] ${msg}`);
    return { status: 'FAIL', exitCode: 1, reasons: [msg], organisations: [] };
  }

  // Phase E — Begin database mutations ONLY after Phases A–D pass
  // E1. Upsert organisations with exact schema columns (`airline_codes`, NOT `iata_code`)
  for (const org of dataset.organisations) {
    const upsertOrgRes = await fetchImpl(`${baseUrl}/rest/v1/organisations?on_conflict=id`, {
      method: 'POST',
      headers: { ...privHeaders, Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify([
        {
          id: org.id,
          name: org.name,
          airline_codes: [org.iataCode],
          regulatory_framework: org.payload.organisation.regulatoryFramework,
          status: 'active',
        },
      ]),
    });
    if (!upsertOrgRes.ok) {
      const msg = `Failed upserting organisation ${org.id}: HTTP ${upsertOrgRes.status} ${await upsertOrgRes.text()}`;
      logger.error(`[STAGING SEED FAIL] ${msg}`);
      return { status: 'FAIL', exitCode: 1, reasons: [msg], organisations: [] };
    }
  }

  // E2. Idempotent snapshot write via save_workspace_with_audit + backfill + parity + count verification
  const orgSummaries: SeedOrgSummary[] = [];

  for (const org of dataset.organisations) {
    const actorUuid = org.id === NORTHSTAR_ORG_ID ? adminAUuid : adminBUuid;
    const checksum = computePayloadChecksumSha256(org.payload);

    const existingSnapRes = await fetchImpl(
      `${baseUrl}/rest/v1/workspace_snapshots?organisation_id=eq.${encodeURIComponent(
        org.id
      )}&select=revision,checksum_sha256`,
      { method: 'GET', headers: privHeaders }
    );
    if (!existingSnapRes.ok) {
      const msg = `Failed checking existing snapshot for ${org.id}: HTTP ${existingSnapRes.status}`;
      logger.error(`[STAGING SEED FAIL] ${msg}`);
      return { status: 'FAIL', exitCode: 1, reasons: [msg], organisations: orgSummaries };
    }
    const existingRows = (await existingSnapRes.json()) as Array<{
      revision: number;
      checksum_sha256: string;
    }>;
    const existingSnap = existingRows[0];

    let snapshotAction: SeedOrgSummary['snapshotAction'] = 'unchanged_skipped';
    let currentRevision = existingSnap?.revision ?? 0;

    if (!existingSnap || existingSnap.checksum_sha256 !== checksum) {
      const expectedRevision = existingSnap?.revision ?? 0;
      const nextRev = expectedRevision + 1;
      const seedEventId = `AUD-SEED-${org.id.toUpperCase()}-R${nextRev}-${crypto
        .randomUUID()
        .slice(0, 8)
        .toUpperCase()}`;

      const saveRes = await fetchImpl(`${baseUrl}/rest/v1/rpc/save_workspace_with_audit`, {
        method: 'POST',
        headers: privHeaders,
        body: JSON.stringify({
          p_organisation_id: org.id,
          p_expected_revision: expectedRevision,
          p_payload: org.payload,
          p_schema_version: 2,
          p_checksum_sha256: checksum,
          p_updated_by: actorUuid,
          p_audit_events: [
            {
              id: seedEventId,
              action: existingSnap ? 'Workspace Updated' : 'Survey Created',
              entityType: 'workspace_snapshot',
              entityId: org.id,
              surveyId: org.payload.activeSurveyId || null,
              summary: `Synthetic staging dataset seed (${org.name})`,
              metadata: {
                source: 'staging:seed',
                checksumSha256: checksum,
                revision: nextRev,
              },
            },
          ],
        }),
      });
      if (!saveRes.ok) {
        const msg = `Snapshot save failed for ${org.id}: HTTP ${saveRes.status} ${await saveRes.text()}`;
        logger.error(`[STAGING SEED FAIL] ${msg}`);
        return { status: 'FAIL', exitCode: 1, reasons: [msg], organisations: orgSummaries };
      }

      const saveRows = (await saveRes.json()) as Array<{
        applied: boolean;
        current_revision: number;
        conflict_message: string | null;
      }>;
      const saveRow = saveRows[0];
      if (!saveRow?.applied) {
        const msg = `Snapshot save rejected for ${org.id}: ${saveRow?.conflict_message || 'unknown conflict'}`;
        logger.error(`[STAGING SEED FAIL] ${msg}`);
        return { status: 'FAIL', exitCode: 1, reasons: [msg], organisations: orgSummaries };
      }

      snapshotAction = existingSnap ? 'updated' : 'inserted';
      currentRevision = Number(saveRow.current_revision);
    }

    // Backfill normalized tables (ON CONFLICT DO NOTHING / DO UPDATE -> idempotent)
    const backfillRes = await fetchImpl(
      `${baseUrl}/rest/v1/rpc/backfill_workspace_to_normalized`,
      {
        method: 'POST',
        headers: privHeaders,
        body: JSON.stringify({ p_organisation_id: org.id }),
      }
    );
    if (!backfillRes.ok) {
      const msg = `Normalized backfill failed for ${org.id}: HTTP ${backfillRes.status} ${await backfillRes.text()}`;
      logger.error(`[STAGING SEED FAIL] ${msg}`);
      return { status: 'FAIL', exitCode: 1, reasons: [msg], organisations: orgSummaries };
    }

    // Verify normalized parity using privileged role + verified org Admin UUID
    const parityRes = await fetchImpl(`${baseUrl}/rest/v1/rpc/verify_normalized_parity`, {
      method: 'POST',
      headers: privHeaders,
      body: JSON.stringify({
        p_organisation_id: org.id,
        p_requester_id: actorUuid,
      }),
    });
    if (!parityRes.ok) {
      const msg = `Post-seed parity verification failed for ${org.id}: HTTP ${parityRes.status} ${await parityRes.text()}`;
      logger.error(`[STAGING SEED FAIL] ${msg}`);
      return { status: 'FAIL', exitCode: 1, reasons: [msg], organisations: orgSummaries };
    }
    const parityRows = (await parityRes.json()) as Array<{
      parity_status: string;
      parity_passed: boolean;
    }>;
    const parity = parityRows[0];
    if (!parity || !parity.parity_passed) {
      const msg = `Post-seed parity check failed for ${org.id}: status=${parity?.parity_status || 'EMPTY'}`;
      logger.error(`[STAGING SEED FAIL] ${msg}`);
      return { status: 'FAIL', exitCode: 1, reasons: [msg], organisations: orgSummaries };
    }

    // Query actual stored DB counts
    const orgEq = `organisation_id=eq.${encodeURIComponent(org.id)}`;
    const [
      surveys,
      passengerMeasurements,
      baggageMeasurements,
      devices,
      calibrationRecords,
      samplingPlans,
      auditEvents,
    ] = await Promise.all([
      queryExactCount(`${baseUrl}/rest/v1/surveys?${orgEq}&select=id`, privHeaders, fetchImpl),
      queryExactCount(
        `${baseUrl}/rest/v1/passenger_measurements?${orgEq}&select=id`,
        privHeaders,
        fetchImpl
      ),
      queryExactCount(
        `${baseUrl}/rest/v1/baggage_measurements?${orgEq}&select=id`,
        privHeaders,
        fetchImpl
      ),
      queryExactCount(`${baseUrl}/rest/v1/devices?${orgEq}&select=id`, privHeaders, fetchImpl),
      queryExactCount(
        `${baseUrl}/rest/v1/calibration_records?${orgEq}&select=id`,
        privHeaders,
        fetchImpl
      ),
      queryExactCount(
        `${baseUrl}/rest/v1/sampling_plans?${orgEq}&select=id`,
        privHeaders,
        fetchImpl
      ),
      queryExactCount(
        `${baseUrl}/rest/v1/audit_events?${orgEq}&select=id`,
        privHeaders,
        fetchImpl
      ),
    ]);

    const expectedSurveys = org.payload.surveys.length;
    const expectedPax = org.payload.passengerMeasurements.length;
    const expectedBag = org.payload.baggageMeasurements.length;
    const expectedDevices = org.payload.devices.length;
    const expectedCal = org.payload.calibrationRecords.length;
    const expectedPlans = Object.keys(org.payload.samplingPlans).length;

    if (
      surveys !== expectedSurveys ||
      passengerMeasurements !== expectedPax ||
      baggageMeasurements !== expectedBag ||
      devices !== expectedDevices ||
      calibrationRecords !== expectedCal ||
      samplingPlans !== expectedPlans ||
      auditEvents < 1
    ) {
      const msg =
        `Stored DB count mismatch for ${org.id}: surveys=${surveys}/${expectedSurveys}, ` +
        `pax=${passengerMeasurements}/${expectedPax}, bag=${baggageMeasurements}/${expectedBag}, ` +
        `devices=${devices}/${expectedDevices}, cal=${calibrationRecords}/${expectedCal}, ` +
        `plans=${samplingPlans}/${expectedPlans}, audit=${auditEvents}`;
      logger.error(`[STAGING SEED FAIL] ${msg}`);
      return { status: 'FAIL', exitCode: 1, reasons: [msg], organisations: orgSummaries };
    }

    const summary: SeedOrgSummary = {
      organisationId: org.id,
      name: org.name,
      adminActorUuid: actorUuid,
      snapshotAction,
      revision: currentRevision,
      checksumSha256: checksum,
      parityStatus: parity.parity_status,
      parityPassed: parity.parity_passed,
      counts: {
        surveys,
        passengerMeasurements,
        baggageMeasurements,
        devices,
        calibrationRecords,
        samplingPlans,
        flightsInSnapshot: org.payload.flights.length,
        auditEvents,
      },
    };
    orgSummaries.push(summary);
    logger.log(
      `[PASS] Seeded ${org.id}: action=${snapshotAction}, rev=${currentRevision}, ` +
        `surveys=${surveys}, pax=${passengerMeasurements}, bag=${baggageMeasurements}, ` +
        `flights=${org.payload.flights.length}, devices=${devices}, cal=${calibrationRecords}, ` +
        `audit=${auditEvents}, parity=${parity.parity_status}`
    );
  }

  return {
    status: 'PASS',
    exitCode: 0,
    reasons: [],
    organisations: orgSummaries,
  };
}

export async function runStagingVerify(
  deps: StagingHarnessDeps = {}
): Promise<StagingVerifyReport> {
  const env = deps.env ?? process.env;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const logger = deps.logger ?? console;
  const validation = validateStagingConfig(env, 'verify');

  if (validation.status === 'BLOCKED') {
    for (const reason of validation.reasons) {
      logger.error(`[STAGING VERIFY BLOCKED] ${reason}`);
    }
    return {
      status: 'BLOCKED',
      exitCode: 2,
      beforeFingerprint: null,
      afterFingerprint: null,
      checks: [],
      summary: { pass: 0, fail: 0, blocked: validation.reasons.length, notRun: 0 },
      blockedReasons: validation.reasons,
    };
  }

  const config = validation.config;
  const baseUrl = config.url!;
  const expressUrl = validation.expressBaseUrl!;
  const privHeaders = buildSupabasePrivilegedHeaders(config);
  const pubHeaders = buildSupabasePublicHeaders(config);
  const dataset = buildTwoOrgSyntheticStagingDataset();
  const northstarOrg = dataset.organisations[0];
  const northstarChecksum = computePayloadChecksumSha256(northstarOrg.payload);

  const checks: StagingCheckResult[] = [];
  const record = (c: StagingCheckResult) => {
    checks.push(c);
    const prefix = `[${c.status}]`;
    if (c.status === 'FAIL') {
      logger.error(`${prefix} ${c.name}: expected ${c.expected}; actual ${c.actual}`);
    } else {
      logger.log(`${prefix} ${c.name}: ${c.actual}`);
    }
  };

  // 0. Check staging Express /api/health
  try {
    const healthRes = await fetchImpl(`${expressUrl}/api/health`, { method: 'GET' });
    const healthJson = (await healthRes.json().catch(() => ({}))) as {
      ok?: boolean;
      appEnv?: string;
      stagingGuardrailOk?: boolean;
    };
    const healthOk =
      healthRes.ok &&
      healthJson.ok === true &&
      healthJson.appEnv === 'staging' &&
      healthJson.stagingGuardrailOk === true;
    record({
      id: 'env-express-health',
      category: 'environment',
      name: 'Express staging health & guardrail state',
      status: healthOk ? 'PASS' : 'FAIL',
      expected: 'HTTP 200 with appEnv=staging & stagingGuardrailOk=true',
      actual: `HTTP ${healthRes.status} appEnv=${String(healthJson.appEnv)} guardrail=${String(healthJson.stagingGuardrailOk)}`,
    });
  } catch (err) {
    record({
      id: 'env-express-health',
      category: 'environment',
      name: 'Express staging health & guardrail state',
      status: 'BLOCKED',
      expected: 'Reachable Express staging server',
      actual: err instanceof Error ? err.message : 'Network error',
    });
    return finalizeVerifyReport(checks, null, null, ['Express server unreachable.']);
  }

  // 1. Before database state fingerprint (strictly read-only)
  let beforeFp: DatabaseStateFingerprint;
  try {
    beforeFp = await computeDatabaseStateFingerprint(config, fetchImpl);
    record({
      id: 'ro-before-fingerprint',
      category: 'read_only',
      name: 'Capture pre-verification database state fingerprint',
      status: 'PASS',
      expected: 'SHA-256 state fingerprint captured',
      actual: beforeFp.digestSha256.slice(0, 16),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    record({
      id: 'ro-before-fingerprint',
      category: 'read_only',
      name: 'Capture pre-verification database state fingerprint',
      status: 'FAIL',
      expected: 'Read-only DB fingerprint captured',
      actual: msg,
    });
    return finalizeVerifyReport(checks, null, null, []);
  }

  // 2. Invalid login failure probe
  try {
    const badRes = await fetchImpl(`${baseUrl}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: pubHeaders,
      body: JSON.stringify({
        email: 'nonexistent-staging-probe@invalid.example',
        password: 'invalid-password-probe',
      }),
    });
    const badJson = (await badRes.json().catch(() => ({}))) as { access_token?: string };
    const passed = (badRes.status === 400 || badRes.status === 401) && !badJson.access_token;
    record({
      id: 'auth-invalid-login',
      category: 'auth',
      name: 'Invalid password login rejected cleanly',
      status: passed ? 'PASS' : 'FAIL',
      expected: 'HTTP 400/401 with no access_token',
      actual: `HTTP ${badRes.status}`,
    });
  } catch (err) {
    record({
      id: 'auth-invalid-login',
      category: 'auth',
      name: 'Invalid password login rejected cleanly',
      status: 'FAIL',
      expected: 'HTTP 400/401',
      actual: err instanceof Error ? err.message : String(err),
    });
  }

  // 3. Authenticate all staging accounts & verify DB membership
  const sessions: Partial<Record<StagingAccountKey, AuthenticatedStagingSession>> = {};
  for (const spec of STAGING_ACCOUNT_SPECS) {
    const cred = validation.accounts[spec.key];
    if (!cred) {
      record({
        id: `auth-${spec.key.toLowerCase()}`,
        category: 'auth',
        name: `Authenticate & verify DB membership (${spec.label})`,
        status: spec.required ? 'BLOCKED' : 'NOT RUN',
        expected: 'Authenticated JWT + matching active membership',
        actual: 'Credentials not configured',
      });
      continue;
    }
    try {
      const session = await signInSupabaseStagingUser(config, cred, fetchImpl);
      sessions[spec.key] = session;
      record({
        id: `auth-${spec.key.toLowerCase()}`,
        category: 'auth',
        name: `Authenticate & verify DB membership (${spec.label})`,
        status: 'PASS',
        expected: `${spec.organisationId} / ${spec.expectedRole} / ${spec.expectActive ? 'active' : 'revoked'}`,
        actual: `UUID ${session.userId} (${session.membershipRole}, ${session.membershipStatus})`,
      });
    } catch (err) {
      record({
        id: `auth-${spec.key.toLowerCase()}`,
        category: 'auth',
        name: `Authenticate & verify DB membership (${spec.label})`,
        status: 'FAIL',
        expected: `${spec.organisationId} / ${spec.expectedRole}`,
        actual: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const adminA = sessions.ADMIN_A;
  const adminB = sessions.ADMIN_B;
  const collectorA = sessions.COLLECTOR_A;

  // 4. Direct PostgREST RPC permission testing (MUST fail with 401/403 non-PGRST202 across anon + all user JWTs)
  const rpcSubjects: Array<{
    key: string;
    label: string;
    headers: Record<string, string>;
    requesterUuid: string | null;
  }> = [
    {
      key: 'anon',
      label: 'anon',
      headers: pubHeaders,
      requesterUuid: adminA?.userId || '00000000-0000-4000-8000-000000000001',
    },
    ...(Object.values(sessions).filter(Boolean) as AuthenticatedStagingSession[]).map((s) => ({
      key: s.spec.key.toLowerCase(),
      label: s.spec.label,
      headers: buildSupabasePublicHeaders(config, s.accessToken),
      requesterUuid: s.userId,
    })),
  ];

  for (const subj of rpcSubjects) {
    // 4a. verify_normalized_parity(p_organisation_id, p_requester_id)
    try {
      const res = await fetchImpl(`${baseUrl}/rest/v1/rpc/verify_normalized_parity`, {
        method: 'POST',
        headers: subj.headers,
        body: JSON.stringify({
          p_organisation_id: NORTHSTAR_ORG_ID,
          p_requester_id: subj.requesterUuid,
        }),
      });
      const text = await res.text();
      const classified = classifyDirectRpcSecurityResponse(res.status, text);
      record({
        id: `rpc-parity-${subj.key}`,
        category: 'direct_rpc',
        name: `Direct PostgREST RPC verify_normalized_parity denied for ${subj.label}`,
        status: classified.status,
        expected: 'HTTP 401/403 permission denial (not PGRST202/400/200)',
        actual: classified.reason,
      });
    } catch (err) {
      record({
        id: `rpc-parity-${subj.key}`,
        category: 'direct_rpc',
        name: `Direct PostgREST RPC verify_normalized_parity denied for ${subj.label}`,
        status: 'FAIL',
        expected: 'HTTP 401/403 permission denial',
        actual: err instanceof Error ? err.message : String(err),
      });
    }

    // 4b. save_workspace_with_audit (exact 7-argument valid payload)
    try {
      const res = await fetchImpl(`${baseUrl}/rest/v1/rpc/save_workspace_with_audit`, {
        method: 'POST',
        headers: subj.headers,
        body: JSON.stringify({
          p_organisation_id: NORTHSTAR_ORG_ID,
          p_expected_revision: 999999,
          p_payload: northstarOrg.payload,
          p_schema_version: 2,
          p_checksum_sha256: northstarChecksum,
          p_updated_by: subj.requesterUuid,
          p_audit_events: [
            {
              id: 'AUD-RPC-PROBE-DENY',
              action: 'Workspace Updated',
              entityType: 'workspace_snapshot',
              entityId: NORTHSTAR_ORG_ID,
              summary: 'Direct PostgREST RPC permission probe (expected 401/403)',
            },
          ],
        }),
      });
      const text = await res.text();
      const classified = classifyDirectRpcSecurityResponse(res.status, text);
      record({
        id: `rpc-save-${subj.key}`,
        category: 'direct_rpc',
        name: `Direct PostgREST RPC save_workspace_with_audit denied for ${subj.label}`,
        status: classified.status,
        expected: 'HTTP 401/403 permission denial (not PGRST202/400/200)',
        actual: classified.reason,
      });
    } catch (err) {
      record({
        id: `rpc-save-${subj.key}`,
        category: 'direct_rpc',
        name: `Direct PostgREST RPC save_workspace_with_audit denied for ${subj.label}`,
        status: 'FAIL',
        expected: 'HTTP 401/403 permission denial',
        actual: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // 5. Protected Express Endpoint Matrix using real /api/auth/login HttpOnly cookies
  const expressCookieJars: Partial<Record<StagingAccountKey, string>> = {};

  for (const spec of STAGING_ACCOUNT_SPECS) {
    const cred = validation.accounts[spec.key];
    if (!cred) continue;
    try {
      const loginRes = await fetchImpl(`${expressUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cred.email, password: cred.password }),
      });
      const pairs = extractSetCookiePairs(loginRes.headers);
      if (loginRes.ok && pairs.length > 0) {
        expressCookieJars[spec.key] = pairs.join('; ');
      } else {
        const text = await loginRes.text().catch(() => '');
        record({
          id: `express-login-${spec.key.toLowerCase()}`,
          category: 'auth',
          name: `Express HttpOnly cookie login for ${spec.label}`,
          status: 'FAIL',
          expected: 'HTTP 200 with Set-Cookie session cookies',
          actual: `HTTP ${loginRes.status} cookies=${pairs.length} ${text.slice(0, 120)}`,
        });
      }
    } catch (err) {
      record({
        id: `express-login-${spec.key.toLowerCase()}`,
        category: 'auth',
        name: `Express HttpOnly cookie login for ${spec.label}`,
        status: 'FAIL',
        expected: 'HTTP 200 with Set-Cookie',
        actual: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const expressParityMatrix: Array<{
    id: string;
    name: string;
    accountKey: StagingAccountKey | null;
    targetOrgId: string;
    expectedStatus: number;
    expectParityPass?: boolean;
  }> = [
    {
      id: 'exp-admin-a-org-a',
      name: 'Admin A -> Organisation A parity',
      accountKey: 'ADMIN_A',
      targetOrgId: NORTHSTAR_ORG_ID,
      expectedStatus: 200,
      expectParityPass: true,
    },
    {
      id: 'exp-admin-a-org-b',
      name: 'Admin A -> Organisation B parity (cross-org)',
      accountKey: 'ADMIN_A',
      targetOrgId: BLUEWING_ORG_ID,
      expectedStatus: 403,
    },
    {
      id: 'exp-admin-b-org-b',
      name: 'Admin B -> Organisation B parity',
      accountKey: 'ADMIN_B',
      targetOrgId: BLUEWING_ORG_ID,
      expectedStatus: 200,
      expectParityPass: true,
    },
    {
      id: 'exp-admin-b-org-a',
      name: 'Admin B -> Organisation A parity (cross-org)',
      accountKey: 'ADMIN_B',
      targetOrgId: NORTHSTAR_ORG_ID,
      expectedStatus: 403,
    },
    {
      id: 'exp-manager-a-org-a',
      name: 'Survey Manager A -> Organisation A parity',
      accountKey: 'MANAGER_A',
      targetOrgId: NORTHSTAR_ORG_ID,
      expectedStatus: 200,
      expectParityPass: true,
    },
    {
      id: 'exp-collector-a-org-a',
      name: 'Data Collector A -> Organisation A parity',
      accountKey: 'COLLECTOR_A',
      targetOrgId: NORTHSTAR_ORG_ID,
      expectedStatus: 403,
    },
    {
      id: 'exp-analyst-a-org-a',
      name: 'Data Analyst A -> Organisation A parity',
      accountKey: 'ANALYST_A',
      targetOrgId: NORTHSTAR_ORG_ID,
      expectedStatus: 403,
    },
    {
      id: 'exp-reviewer-a-org-a',
      name: 'Reviewer A -> Organisation A parity',
      accountKey: 'REVIEWER_A',
      targetOrgId: NORTHSTAR_ORG_ID,
      expectedStatus: 403,
    },
    {
      id: 'exp-revoked-org-a',
      name: 'Revoked user -> Organisation A parity',
      accountKey: 'REVOKED_USER',
      targetOrgId: NORTHSTAR_ORG_ID,
      expectedStatus: 403,
    },
    {
      id: 'exp-unauth-org-a',
      name: 'Unauthenticated -> Organisation A parity',
      accountKey: null,
      targetOrgId: NORTHSTAR_ORG_ID,
      expectedStatus: 401,
    },
  ];

  for (const testCase of expressParityMatrix) {
    if (testCase.accountKey !== null && !expressCookieJars[testCase.accountKey]) {
      const spec = STAGING_ACCOUNT_SPECS.find((s) => s.key === testCase.accountKey)!;
      record({
        id: testCase.id,
        category: 'express_parity',
        name: testCase.name,
        status: spec.required ? 'FAIL' : 'NOT RUN',
        expected: `HTTP ${testCase.expectedStatus}`,
        actual: spec.required
          ? 'No Express session cookie established'
          : 'Optional revoked user not configured',
      });
      continue;
    }

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (testCase.accountKey !== null) {
      headers.Cookie = expressCookieJars[testCase.accountKey]!;
    }

    try {
      const res = await fetchImpl(`${expressUrl}/api/admin/workspaces/verify-normalized-parity`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ organisationId: testCase.targetOrgId }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        organisationId?: string;
        parityStatus?: string;
        parityPassed?: boolean;
        normalizedCounts?: {
          surveys?: number;
          passengerMeasurements?: number;
          baggageMeasurements?: number;
        };
        error?: string;
      };

      if (res.status !== testCase.expectedStatus) {
        record({
          id: testCase.id,
          category: 'express_parity',
          name: testCase.name,
          status: 'FAIL',
          expected: `HTTP ${testCase.expectedStatus}`,
          actual: `HTTP ${res.status} (${json.error || json.parityStatus || 'no message'})`,
        });
        continue;
      }

      if (testCase.expectParityPass) {
        const expectedSurveys =
          testCase.targetOrgId === NORTHSTAR_ORG_ID ? 3 : 1;
        const expectedPax =
          testCase.targetOrgId === NORTHSTAR_ORG_ID ? 2050 : 80;
        const validPayload =
          json.organisationId === testCase.targetOrgId &&
          json.parityPassed === true &&
          json.normalizedCounts?.surveys === expectedSurveys &&
          json.normalizedCounts?.passengerMeasurements === expectedPax;

        record({
          id: testCase.id,
          category: 'express_parity',
          name: testCase.name,
          status: validPayload ? 'PASS' : 'FAIL',
          expected: `HTTP 200 org=${testCase.targetOrgId} parityPassed=true surveys=${expectedSurveys} pax=${expectedPax}`,
          actual: `HTTP ${res.status} org=${json.organisationId} parityPassed=${json.parityPassed} surveys=${json.normalizedCounts?.surveys} pax=${json.normalizedCounts?.passengerMeasurements}`,
        });
      } else {
        record({
          id: testCase.id,
          category: 'express_parity',
          name: testCase.name,
          status: 'PASS',
          expected: `HTTP ${testCase.expectedStatus}`,
          actual: `HTTP ${res.status} (${json.error || 'denied'})`,
        });
      }
    } catch (err) {
      record({
        id: testCase.id,
        category: 'express_parity',
        name: testCase.name,
        status: 'FAIL',
        expected: `HTTP ${testCase.expectedStatus}`,
        actual: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // 6. Identity & Role Spoofing Matrix via Express
  if (expressCookieJars.ADMIN_A && adminB && expressCookieJars.COLLECTOR_A && adminA) {
    const spoofCases = [
      {
        id: 'spoof-requester-id',
        name: 'Spoofed requesterId rejected on parity endpoint',
        cookie: expressCookieJars.ADMIN_A,
        path: '/api/admin/workspaces/verify-normalized-parity',
        method: 'POST',
        body: { organisationId: NORTHSTAR_ORG_ID, requesterId: adminB.userId },
      },
      {
        id: 'spoof-role-admin-a',
        name: 'Spoofed role rejected on parity endpoint',
        cookie: expressCookieJars.ADMIN_A,
        path: '/api/admin/workspaces/verify-normalized-parity',
        method: 'POST',
        body: { organisationId: NORTHSTAR_ORG_ID, role: 'Survey Manager' },
      },
      {
        id: 'spoof-collector-actor-role',
        name: 'Collector spoofing admin actorId/role rejected on parity endpoint',
        cookie: expressCookieJars.COLLECTOR_A,
        path: '/api/admin/workspaces/verify-normalized-parity',
        method: 'POST',
        body: {
          organisationId: NORTHSTAR_ORG_ID,
          actorId: adminA.userId,
          role: 'Administrator',
        },
      },
      {
        id: 'spoof-workspace-updated-by',
        name: 'Collector spoofing updatedBy rejected on PUT /api/workspace',
        cookie: expressCookieJars.COLLECTOR_A,
        path: '/api/workspace',
        method: 'PUT',
        body: {
          organisationId: NORTHSTAR_ORG_ID,
          expectedRevision: 1,
          schemaVersion: 2,
          payload: northstarOrg.payload,
          updatedBy: adminA.userId,
        },
      },
    ];

    for (const sc of spoofCases) {
      try {
        const res = await fetchImpl(`${expressUrl}${sc.path}`, {
          method: sc.method,
          headers: {
            'Content-Type': 'application/json',
            Cookie: sc.cookie,
          },
          body: JSON.stringify(sc.body),
        });
        record({
          id: sc.id,
          category: 'spoofing',
          name: sc.name,
          status: res.status === 403 ? 'PASS' : 'FAIL',
          expected: 'HTTP 403 Forbidden',
          actual: `HTTP ${res.status}`,
        });
      } catch (err) {
        record({
          id: sc.id,
          category: 'spoofing',
          name: sc.name,
          status: 'FAIL',
          expected: 'HTTP 403 Forbidden',
          actual: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  // 7. PostgREST RLS Cross-Org Read Isolation Tests (real authenticated JWTs)
  if (adminA && sessions.COLLECTOR_B) {
    const rlsChecks = [
      {
        id: 'rls-admin-a-reads-bluewing-surveys',
        name: 'RLS blocks Admin A from reading Bluewing surveys',
        url: `${baseUrl}/rest/v1/surveys?organisation_id=eq.${BLUEWING_ORG_ID}&select=id`,
        token: adminA.accessToken,
      },
      {
        id: 'rls-collector-b-reads-northstar-pax',
        name: 'RLS blocks Collector B from reading Northstar passenger measurements',
        url: `${baseUrl}/rest/v1/passenger_measurements?organisation_id=eq.${NORTHSTAR_ORG_ID}&select=id`,
        token: sessions.COLLECTOR_B.accessToken,
      },
      {
        id: 'rls-admin-a-reads-bluewing-audit',
        name: 'RLS blocks Admin A from reading Bluewing audit_events',
        url: `${baseUrl}/rest/v1/audit_events?organisation_id=eq.${BLUEWING_ORG_ID}&select=id`,
        token: adminA.accessToken,
      },
    ];

    for (const rc of rlsChecks) {
      try {
        const res = await fetchImpl(rc.url, {
          method: 'GET',
          headers: buildSupabasePublicHeaders(config, rc.token),
        });
        const rows = res.ok ? ((await res.json()) as unknown[]) : [];
        const passed = res.ok && Array.isArray(rows) && rows.length === 0;
        record({
          id: rc.id,
          category: 'rls',
          name: rc.name,
          status: passed ? 'PASS' : 'FAIL',
          expected: 'HTTP 200 with 0 cross-org rows',
          actual: `HTTP ${res.status} rows=${Array.isArray(rows) ? rows.length : -1}`,
        });
      } catch (err) {
        record({
          id: rc.id,
          category: 'rls',
          name: rc.name,
          status: 'FAIL',
          expected: 'HTTP 200 with 0 cross-org rows',
          actual: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  // 8. Verify seeded dataset integrity & audit consistency (strictly read-only)
  try {
    const counts = (beforeFp.tableSummaries as {
      counts: Record<string, number>;
      legacyAuditMappings: Array<{ organisation_id: string; legacy_event_id: string }>;
    }).counts;
    const mappings = (beforeFp.tableSummaries as {
      legacyAuditMappings: Array<{ organisation_id: string; legacy_event_id: string }>;
    }).legacyAuditMappings;

    const totalExpectedSurveys = 4; // 3 Northstar + 1 Bluewing
    const totalExpectedPax = 2130; // 2050 + 80
    const totalExpectedBag = 2040;
    const countsMatch =
      counts.surveysCount === totalExpectedSurveys &&
      counts.paxCount === totalExpectedPax &&
      counts.bagCount === totalExpectedBag &&
      counts.devicesCount === 4 &&
      counts.calCount === 4 &&
      counts.auditCount >= 2;

    record({
      id: 'data-seeded-counts',
      category: 'data_integrity',
      name: 'Seeded two-organisation normalized & audit counts verified',
      status: countsMatch ? 'PASS' : 'FAIL',
      expected: `surveys=${totalExpectedSurveys}, pax=${totalExpectedPax}, bag=${totalExpectedBag}, devices=4, cal=4, audit>=2`,
      actual: `surveys=${counts.surveysCount}, pax=${counts.paxCount}, bag=${counts.bagCount}, devices=${counts.devicesCount}, cal=${counts.calCount}, audit=${counts.auditCount}`,
    });

    const seenKeys = new Set(
      mappings.map((m) => `${m.organisation_id}::${m.legacy_event_id}`)
    );
    const noDuplicateMappings = seenKeys.size === mappings.length;
    record({
      id: 'data-audit-dedup',
      category: 'data_integrity',
      name: 'Authoritative legacy audit mappings contain zero duplicates',
      status: noDuplicateMappings ? 'PASS' : 'FAIL',
      expected: 'Unique (organisation_id, legacy_event_id) across mappings',
      actual: `${mappings.length} mappings (${seenKeys.size} unique)`,
    });
  } catch (err) {
    record({
      id: 'data-seeded-counts',
      category: 'data_integrity',
      name: 'Seeded two-organisation normalized & audit counts verified',
      status: 'FAIL',
      expected: 'Verified DB counts',
      actual: err instanceof Error ? err.message : String(err),
    });
  }

  // 9. After database state fingerprint -> prove staging:verify is strictly READ-ONLY
  let afterFpHex: string | null = null;
  try {
    const afterFp = await computeDatabaseStateFingerprint(config, fetchImpl);
    afterFpHex = afterFp.digestSha256;
    const unchanged = beforeFp.digestSha256 === afterFp.digestSha256;
    record({
      id: 'ro-after-fingerprint',
      category: 'read_only',
      name: 'Verification executed strictly read-only (DB fingerprint unchanged)',
      status: unchanged ? 'PASS' : 'FAIL',
      expected: beforeFp.digestSha256,
      actual: afterFp.digestSha256,
    });
  } catch (err) {
    record({
      id: 'ro-after-fingerprint',
      category: 'read_only',
      name: 'Verification executed strictly read-only (DB fingerprint unchanged)',
      status: 'FAIL',
      expected: beforeFp.digestSha256,
      actual: err instanceof Error ? err.message : String(err),
    });
  }

  return finalizeVerifyReport(checks, beforeFp.digestSha256, afterFpHex, []);
}

function finalizeVerifyReport(
  checks: StagingCheckResult[],
  beforeFingerprint: string | null,
  afterFingerprint: string | null,
  blockedReasons: string[]
): StagingVerifyReport {
  const pass = checks.filter((c) => c.status === 'PASS').length;
  const fail = checks.filter((c) => c.status === 'FAIL').length;
  const blocked = checks.filter((c) => c.status === 'BLOCKED').length + blockedReasons.length;
  const notRun = checks.filter((c) => c.status === 'NOT RUN').length;

  let status: StagingVerifyReport['status'] = 'PASS';
  let exitCode = 0;
  if (fail > 0) {
    status = 'FAIL';
    exitCode = 1;
  } else if (blocked > 0) {
    status = 'BLOCKED';
    exitCode = 2;
  }

  return {
    status,
    exitCode,
    beforeFingerprint,
    afterFingerprint,
    checks,
    summary: { pass, fail, blocked, notRun },
    blockedReasons,
  };
}

export async function runStagingReset(
  argv: string[] = [],
  deps: StagingHarnessDeps = {}
): Promise<StagingResetReport> {
  const env = deps.env ?? process.env;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const logger = deps.logger ?? console;
  const validation = validateStagingConfig(env, 'reset', argv);

  if (validation.status === 'BLOCKED') {
    for (const reason of validation.reasons) {
      logger.error(`[STAGING RESET BLOCKED] ${reason}`);
    }
    return {
      status: 'BLOCKED',
      exitCode: 2,
      reasons: validation.reasons,
      clearedTables: [],
      preservedNotice: [],
    };
  }

  const config = validation.config;
  const baseUrl = config.url!;
  const privHeaders = buildSupabasePrivilegedHeaders(config);
  const orgScopeFilter = `organisation_id=in.(${STAGING_ORG_IDS.join(',')})`;

  // Scoped deletes in child-to-parent dependency order across mutable tables only.
  // Never TRUNCATE; preserves schema, applied migrations, migration_history, organisations, memberships, and append-only audit_events.
  const mutableTables = [
    'legacy_audit_event_mappings',
    'audit_migration_state',
    'reports',
    'quality_issues',
    'baggage_measurements',
    'passenger_measurements',
    'sampling_plans',
    'calibration_records',
    'devices',
    'surveys',
    'workspace_snapshots',
    'station_telemetry_events',
  ];

  logger.log(
    `[STAGING RESET] Scoped cleanup on project ${config.supabaseProjectRef} for organisations [${STAGING_ORG_IDS.join(
      ', '
    )}] (preserving schema, applied migrations, migration_history, organisations, memberships, and append-only audit_events).`
  );

  const clearedTables: StagingResetReport['clearedTables'] = [];

  for (const table of mutableTables) {
    const res = await fetchImpl(`${baseUrl}/rest/v1/${table}?${orgScopeFilter}`, {
      method: 'DELETE',
      headers: {
        ...privHeaders,
        Prefer: 'count=exact,return=minimal',
      },
    });
    if (!res.ok) {
      const msg = `Staging reset failed deleting ${table}: HTTP ${res.status} ${await res.text()}`;
      logger.error(`[STAGING RESET FAIL] ${msg}`);
      return {
        status: 'FAIL',
        exitCode: 1,
        reasons: [msg],
        clearedTables,
        preservedNotice: [],
      };
    }
    const range = res.headers.get('content-range') || '';
    const match = /\/(\d+)$/.exec(range);
    const deletedCount = match ? Number(match[1]) : null;
    clearedTables.push({ table, deletedCount, status: res.status });
    logger.log(`[RESET] Cleared ${table} (${deletedCount ?? 'ok'})`);
  }

  const preservedNotice = [
    'Schema and applied migrations preserved intact.',
    'public.migration_history preserved intact.',
    'public.organisations and public.organisation_memberships preserved.',
    'public.audit_events append-only ledger preserved (no TRUNCATE or destructive DDL executed).',
  ];
  for (const line of preservedNotice) logger.log(`[PRESERVED] ${line}`);

  return {
    status: 'PASS',
    exitCode: 0,
    reasons: [],
    clearedTables,
    preservedNotice,
  };
}
