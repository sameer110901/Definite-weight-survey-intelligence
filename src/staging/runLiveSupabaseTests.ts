import 'dotenv/config';
import {
  parseCliMode,
  runStagingReset,
  runStagingSeed,
  runStagingVerify,
} from './stagingHarness';

function printBlockedUsage(mode: string) {
  console.error(`\n[STAGING ${mode.toUpperCase()} BLOCKED] Required staging environment variables or confirmation flags are missing.`);
  console.error('Required base environment variables:');
  console.error('  APP_ENV=staging');
  console.error('  SUPABASE_URL=https://<staging-ref>.supabase.co');
  console.error('  SUPABASE_PUBLISHABLE_KEY=<sb_publishable_...> (or SUPABASE_ANON_KEY)');
  console.error('  SUPABASE_SECRET_KEY=<sb_secret_...> (or SUPABASE_SERVICE_ROLE_KEY)');
  console.error('  ALLOWED_STAGING_PROJECT_REF=<staging-ref>');
  console.error('  PROHIBITED_PRODUCTION_PROJECT_REF=<production-ref>');
  if (mode === 'seed') {
    console.error('Required for --seed (pre-provisioned accounts + memberships):');
    console.error('  STAGING_ADMIN_A_EMAIL / STAGING_ADMIN_A_PASSWORD');
    console.error('  STAGING_MANAGER_A_EMAIL / STAGING_MANAGER_A_PASSWORD');
    console.error('  STAGING_COLLECTOR_A_EMAIL / STAGING_COLLECTOR_A_PASSWORD');
    console.error('  STAGING_ANALYST_A_EMAIL / STAGING_ANALYST_A_PASSWORD');
    console.error('  STAGING_REVIEWER_A_EMAIL / STAGING_REVIEWER_A_PASSWORD');
    console.error('  STAGING_ADMIN_B_EMAIL / STAGING_ADMIN_B_PASSWORD');
    console.error('  STAGING_COLLECTOR_B_EMAIL / STAGING_COLLECTOR_B_PASSWORD');
    console.error('Optional for --seed:');
    console.error('  STAGING_REVOKED_USER_EMAIL / STAGING_REVOKED_USER_PASSWORD');
    console.error('  STAGING_SEED_ADMIN_A_UUID / STAGING_SEED_ADMIN_B_UUID');
  } else if (mode === 'verify') {
    console.error('Required for --verify:');
    console.error('  STAGING_EXPRESS_BASE_URL=http://127.0.0.1:3000');
    console.error('  STAGING_ADMIN_A_EMAIL / STAGING_ADMIN_A_PASSWORD');
    console.error('  STAGING_MANAGER_A_EMAIL / STAGING_MANAGER_A_PASSWORD');
    console.error('  STAGING_COLLECTOR_A_EMAIL / STAGING_COLLECTOR_A_PASSWORD');
    console.error('  STAGING_ANALYST_A_EMAIL / STAGING_ANALYST_A_PASSWORD');
    console.error('  STAGING_REVIEWER_A_EMAIL / STAGING_REVIEWER_A_PASSWORD');
    console.error('  STAGING_ADMIN_B_EMAIL / STAGING_ADMIN_B_PASSWORD');
    console.error('  STAGING_COLLECTOR_B_EMAIL / STAGING_COLLECTOR_B_PASSWORD');
    console.error('Optional:');
    console.error('  STAGING_REVOKED_USER_EMAIL / STAGING_REVOKED_USER_PASSWORD');
  } else if (mode === 'reset') {
    console.error('Required for --reset:');
    console.error('  Pass explicit flag: npm run staging:reset -- --confirm-staging-reset');
  }
}

async function main() {
  const parsed = parseCliMode(process.argv.slice(2));
  if (!parsed.ok) {
    console.error(`[STAGING CLI ERROR] ${parsed.error}`);
    console.error('Valid modes: --seed, --verify, --reset --confirm-staging-reset');
    process.exit(2);
  }

  if (parsed.mode === 'seed') {
    const report = await runStagingSeed();
    if (report.status === 'BLOCKED') {
      printBlockedUsage('seed');
    } else if (report.status === 'PASS') {
      console.log(
        `\n[STAGING SEED SUMMARY] PASS (${report.organisations.length} organisations verified)`
      );
    }
    process.exit(report.exitCode);
  }

  if (parsed.mode === 'verify') {
    const report = await runStagingVerify();
    if (report.status === 'BLOCKED' && report.checks.length === 0) {
      printBlockedUsage('verify');
    } else {
      console.log(
        `\n[STAGING VERIFY SUMMARY] status=${report.status} | PASS=${report.summary.pass} | FAIL=${report.summary.fail} | BLOCKED=${report.summary.blocked} | NOT RUN=${report.summary.notRun}`
      );
    }
    process.exit(report.exitCode);
  }

  const resetReport = await runStagingReset(process.argv.slice(2));
  if (resetReport.status === 'BLOCKED') {
    printBlockedUsage('reset');
  } else if (resetReport.status === 'PASS') {
    console.log(
      `\n[STAGING RESET SUMMARY] PASS (cleared ${resetReport.clearedTables.length} mutable tables for staging orgs)`
    );
  }
  process.exit(resetReport.exitCode);
}

main().catch((err) => {
  console.error('[STAGING ERROR]', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
