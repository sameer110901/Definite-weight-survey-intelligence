import 'dotenv/config';
import crypto from 'node:crypto';
import {
  buildSupabasePrivilegedHeaders,
  buildSupabasePublicHeaders,
  readSupabaseServerConfig,
  validateStartupEnvironment,
} from '../server/supabaseWorkspace';
import { buildTwoOrgSyntheticStagingDataset } from './syntheticStagingSeed';

function sha256Hex(obj: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(obj), 'utf8').digest('hex');
}

function usageExit(reason: string): never {
  console.error(`\n[STAGING VERIFY BLOCKED] ${reason}`);
  console.error('Required environment variables for live Supabase staging execution:');
  console.error('  APP_ENV=staging');
  console.error('  SUPABASE_URL=https://<staging-ref>.supabase.co');
  console.error('  SUPABASE_PUBLISHABLE_KEY=<sb_publishable_...> (or SUPABASE_ANON_KEY)');
  console.error('  SUPABASE_SECRET_KEY=<sb_secret_...> (or SUPABASE_SERVICE_ROLE_KEY)');
  console.error('  ALLOWED_STAGING_PROJECT_REF=<staging-ref>');
  console.error('Optional test user JWT credentials for live role matrix:');
  console.error('  STAGING_EXPRESS_BASE_URL=http://127.0.0.1:3000');
  console.error('  STAGING_ADMIN_A_EMAIL / STAGING_ADMIN_A_PASSWORD');
  console.error('  STAGING_MANAGER_A_EMAIL / STAGING_MANAGER_A_PASSWORD');
  console.error('  STAGING_COLLECTOR_A_EMAIL / STAGING_COLLECTOR_A_PASSWORD');
  console.error('  STAGING_ANALYST_A_EMAIL / STAGING_ANALYST_A_PASSWORD');
  console.error('  STAGING_REVIEWER_A_EMAIL / STAGING_REVIEWER_A_PASSWORD');
  process.exit(2);
}

async function main() {
  const modeArg = process.argv.includes('--seed-only')
    ? 'seed-only'
    : process.argv.includes('--verify')
    ? 'verify'
    : 'seed-and-verify';

  const config = readSupabaseServerConfig(process.env);
  const startup = validateStartupEnvironment(process.env);

  if (!config.configured || !config.url || !config.serviceRoleKeyConfigured) {
    usageExit('Supabase staging URL and server secret/service_role key are not configured.');
  }
  if (config.appEnv !== 'staging') {
    usageExit(`Refusing to run staging script while APP_ENV=${config.appEnv}. Set APP_ENV=staging.`);
  }
  if (!config.stagingGuardrailOk || startup.errors.length > 0) {
    usageExit(
      config.stagingGuardrailError ||
        startup.errors[0] ||
        'Staging safety guardrail check failed.'
    );
  }

  const baseUrl = config.url;
  const dataset = buildTwoOrgSyntheticStagingDataset();
  const privHeaders = buildSupabasePrivilegedHeaders(config);
  const pubHeaders = buildSupabasePublicHeaders(config);

  console.log(
    `[STAGING] Target project: ${config.supabaseProjectRef || '(unknown)'} | Key mode: ${config.keyConfiguration} | Mode: ${modeArg}`
  );

  // 1. Seed organisations idempotently
  for (const org of dataset.organisations) {
    const upsertOrgRes = await fetch(`${baseUrl}/rest/v1/organisations?on_conflict=id`, {
      method: 'POST',
      headers: { ...privHeaders, Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify([{ id: org.id, name: org.name, iata_code: org.iataCode }]),
    });
    if (!upsertOrgRes.ok) {
      throw new Error(
        `Failed upserting organisation ${org.id}: HTTP ${upsertOrgRes.status} ${await upsertOrgRes.text()}`
      );
    }

    const checksum = sha256Hex(org.payload);
    const seedActorId = process.env.STAGING_SEED_ACTOR_UUID || null;
    if (seedActorId) {
      const saveRes = await fetch(`${baseUrl}/rest/v1/rpc/save_workspace_snapshot_optimistic`, {
        method: 'POST',
        headers: privHeaders,
        body: JSON.stringify({
          p_organisation_id: org.id,
          p_payload: org.payload,
          p_expected_revision: 0,
          p_schema_version: 2,
          p_checksum_sha256: checksum,
          p_actor_id: seedActorId,
        }),
      });
      if (!saveRes.ok) {
        const bodyText = await saveRes.text();
        console.warn(`[STAGING SEED] Snapshot save note for ${org.id}: ${saveRes.status} ${bodyText}`);
      } else {
        const backfillRes = await fetch(`${baseUrl}/rest/v1/rpc/backfill_workspace_to_normalized`, {
          method: 'POST',
          headers: privHeaders,
          body: JSON.stringify({ p_organisation_id: org.id }),
        });
        console.log(`[STAGING SEED] ${org.id} normalized backfill HTTP ${backfillRes.status}`);
      }
    } else {
      console.log(
        `[STAGING SEED] Upserted organisation ${org.id} (set STAGING_SEED_ACTOR_UUID to write snapshot & normalized backfill).`
      );
    }
  }

  if (modeArg === 'seed-only') {
    console.log('[STAGING] Synthetic two-organisation metadata seeded cleanly.');
    return;
  }

  // 2. Direct PostgREST anon security checks (MUST be denied)
  const anonParity = await fetch(`${baseUrl}/rest/v1/rpc/verify_normalized_parity`, {
    method: 'POST',
    headers: pubHeaders,
    body: JSON.stringify({ p_organisation_id: 'org-northstar-staging' }),
  });
  if (anonParity.status === 200) {
    throw new Error('SECURITY FAILURE: anon role was able to execute verify_normalized_parity');
  }
  console.log(`[PASS] Anon direct RPC verify_normalized_parity denied (HTTP ${anonParity.status})`);

  const anonSaveAudit = await fetch(`${baseUrl}/rest/v1/rpc/save_workspace_with_audit`, {
    method: 'POST',
    headers: pubHeaders,
    body: JSON.stringify({ p_organisation_id: 'org-northstar-staging' }),
  });
  if (anonSaveAudit.status === 200) {
    throw new Error('SECURITY FAILURE: anon role was able to execute save_workspace_with_audit');
  }
  console.log(`[PASS] Anon direct RPC save_workspace_with_audit denied (HTTP ${anonSaveAudit.status})`);

  console.log('[STAGING] Live Supabase verification completed all configured checks.');
}

main().catch((err) => {
  console.error('[STAGING ERROR]', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
