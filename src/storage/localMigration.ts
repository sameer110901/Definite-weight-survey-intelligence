import { sha256Hex } from '../engine/evidencePackage';

export const LOCAL_STORAGE_KEYS = {
  v2: 'definite_weight_workspace_v2',
  v1: 'definite_weight_workspace_v1',
} as const;

export interface LocalWorkspaceRecordCounts {
  surveys: number;
  passengerMeasurements: number;
  baggageMeasurements: number;
  devices: number;
  calibrationRecords: number;
  smartStations: number;
  auditEvents: number;
  reports: number;
}

export interface DetectedLocalWorkspace {
  key: string;
  schemaVersion: number;
  validJson: boolean;
  parseError: string | null;
  rawBytes: number;
  checksumSha256: string | null;
  recordCounts: LocalWorkspaceRecordCounts;
  surveyNames: string[];
  rawPayload: string;
}

export interface MigrationIntegrityResult {
  ok: boolean;
  checksumMatch: boolean;
  countsMatch: boolean;
  mismatches: string[];
  recommendation: string;
}

export interface KeyValueStorageLike {
  getItem(key: string): string | null;
}

function emptyCounts(): LocalWorkspaceRecordCounts {
  return {
    surveys: 0,
    passengerMeasurements: 0,
    baggageMeasurements: 0,
    devices: 0,
    calibrationRecords: 0,
    smartStations: 0,
    auditEvents: 0,
    reports: 0,
  };
}

export function countLocalWorkspaceRecords(payload: unknown): LocalWorkspaceRecordCounts {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return emptyCounts();
  }
  const obj = payload as Record<string, unknown>;
  const len = (key: string) => (Array.isArray(obj[key]) ? (obj[key] as unknown[]).length : 0);
  return {
    surveys: len('surveys'),
    passengerMeasurements: len('passengerMeasurements'),
    baggageMeasurements: len('baggageMeasurements'),
    devices: len('devices'),
    calibrationRecords: len('calibrationRecords'),
    smartStations: len('smartStations'),
    auditEvents: len('auditEvents'),
    reports: len('reports'),
  };
}

function estimateUtf8Bytes(input: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(input).byteLength;
  }
  return input.length;
}

/**
 * Computes a deterministic SHA-256 checksum over the canonical JSON serialization
 * matching server-side `computePayloadChecksumSha256(JSON.parse(raw))`.
 */
export function computeCanonicalWorkspaceChecksum(payload: unknown): string {
  return sha256Hex(JSON.stringify(payload ?? null));
}

/**
 * Inspects known browser localStorage workspace keys (`v2` and `v1`) strictly read-only.
 * Never mutates, migrates, or deletes local data.
 */
export function detectLocalWorkspaces(
  storage: KeyValueStorageLike | null | undefined
): DetectedLocalWorkspace[] {
  if (!storage) return [];
  const results: DetectedLocalWorkspace[] = [];

  for (const [label, key] of Object.entries(LOCAL_STORAGE_KEYS)) {
    let raw: string | null = null;
    try {
      raw = storage.getItem(key);
    } catch {
      continue;
    }
    if (raw === null || raw.trim().length === 0) continue;

    const rawBytes = estimateUtf8Bytes(raw);
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        results.push({
          key,
          schemaVersion: label === 'v2' ? 2 : 1,
          validJson: false,
          parseError: 'Stored value is not a JSON workspace object.',
          rawBytes,
          checksumSha256: null,
          recordCounts: emptyCounts(),
          surveyNames: [],
          rawPayload: raw,
        });
        continue;
      }

      const obj = parsed as Record<string, unknown>;
      const detectedVersion =
        typeof obj.schemaVersion === 'number' && Number.isInteger(obj.schemaVersion)
          ? obj.schemaVersion
          : label === 'v2'
          ? 2
          : 1;
      const surveyNames = Array.isArray(obj.surveys)
        ? obj.surveys
            .slice(0, 6)
            .map((s) =>
              s && typeof s === 'object' && typeof (s as { name?: unknown }).name === 'string'
                ? (s as { name: string }).name
                : 'Untitled survey'
            )
        : [];

      results.push({
        key,
        schemaVersion: detectedVersion,
        validJson: true,
        parseError: null,
        rawBytes,
        checksumSha256: computeCanonicalWorkspaceChecksum(parsed),
        recordCounts: countLocalWorkspaceRecords(parsed),
        surveyNames,
        rawPayload: raw,
      });
    } catch (err) {
      results.push({
        key,
        schemaVersion: label === 'v2' ? 2 : 1,
        validJson: false,
        parseError: err instanceof Error ? err.message : 'Malformed JSON payload.',
        rawBytes,
        checksumSha256: null,
        recordCounts: emptyCounts(),
        surveyNames: [],
        rawPayload: raw,
      });
    }
  }

  return results;
}

/**
 * Builds a downloadable JSON backup envelope preserving original raw workspace content
 * and an integrity SHA-256 checksum. Safe for offline archival prior to cloud migration.
 */
export function buildLocalWorkspaceBackupJson(
  rawPayload: string,
  sourceKey: string,
  schemaVersion: number
): string {
  const parsed: unknown = JSON.parse(rawPayload);
  const checksumSha256 = computeCanonicalWorkspaceChecksum(parsed);
  return JSON.stringify(
    {
      format: 'definite-weight-local-migration-backup',
      exportedAt: new Date().toISOString(),
      sourceKey,
      schemaVersion,
      checksumSha256,
      recordCounts: countLocalWorkspaceRecords(parsed),
      workspace: parsed,
    },
    null,
    2
  );
}

/**
 * Compares local and remote checksums and key collection counts after migration.
 * Never auto-deletes local browser data; only advises manual retention or cleanup.
 */
export function verifyMigrationIntegrity(params: {
  localCounts: Partial<LocalWorkspaceRecordCounts>;
  remoteCounts: Record<string, number>;
  localChecksum: string | null;
  remoteChecksum: string | null;
}): MigrationIntegrityResult {
  const mismatches: string[] = [];
  const comparedKeys: (keyof LocalWorkspaceRecordCounts)[] = [
    'surveys',
    'passengerMeasurements',
    'baggageMeasurements',
    'devices',
    'calibrationRecords',
    'smartStations',
  ];

  let countsMatch = true;
  for (const key of comparedKeys) {
    if (key in params.remoteCounts) {
      const localVal = Number(params.localCounts[key] ?? 0);
      const remoteVal = Number(params.remoteCounts[key] ?? 0);
      if (localVal !== remoteVal) {
        countsMatch = false;
        mismatches.push(`${key}: local ${localVal} vs remote ${remoteVal}`);
      }
    }
  }

  const checksumMatch = Boolean(
    params.localChecksum &&
      params.remoteChecksum &&
      params.localChecksum.toLowerCase() === params.remoteChecksum.toLowerCase()
  );

  if (!checksumMatch) {
    mismatches.push(
      `SHA-256 checksum mismatch or unavailable (local ${params.localChecksum ? params.localChecksum.slice(0, 12) : 'missing'} vs remote ${params.remoteChecksum ? params.remoteChecksum.slice(0, 12) : 'missing'})`
    );
  }

  const ok = countsMatch && checksumMatch;
  return {
    ok,
    checksumMatch,
    countsMatch,
    mismatches,
    recommendation: ok
      ? 'Checksums and collection counts match. Keep your downloaded JSON backup before optionally clearing browser storage manually.'
      : 'Integrity mismatch detected. Do NOT delete local browser storage; keep local data and retry after review.',
  };
}
