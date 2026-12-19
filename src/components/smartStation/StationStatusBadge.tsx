import React from 'react';
import type { SmartStationStatus } from '../../types/domain';
import { TelemetryPulseDot, type TelemetryPulseTone } from './TelemetryPulseDot';

const STATUS_STYLES: Record<SmartStationStatus, string> = {
  ONLINE: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  OFFLINE: 'border-slate-300 bg-slate-100 text-slate-700',
  MEASURING: 'border-amber-200 bg-amber-50 text-amber-800',
  'WAITING FOR PASSENGER': 'border-sky-200 bg-sky-50 text-sky-800',
  SYNCHRONISING: 'border-blue-200 bg-blue-50 text-blue-800',
  ERROR: 'border-rose-200 bg-rose-50 text-rose-800',
  MAINTENANCE: 'border-amber-300 bg-amber-50 text-amber-900',
};

const TONE_BY_STATUS: Record<SmartStationStatus, TelemetryPulseTone> = {
  ONLINE: 'live',
  OFFLINE: 'offline',
  MEASURING: 'measuring',
  'WAITING FOR PASSENGER': 'simulator',
  SYNCHRONISING: 'syncing',
  ERROR: 'fault',
  MAINTENANCE: 'offline',
};

export const StationStatusBadge: React.FC<{ status: SmartStationStatus }> = ({ status }) => {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-[11px] font-semibold tracking-wide whitespace-nowrap ${STATUS_STYLES[status]}`}
    >
      <TelemetryPulseDot tone={TONE_BY_STATUS[status]} />
      <span>{status}</span>
    </span>
  );
};
