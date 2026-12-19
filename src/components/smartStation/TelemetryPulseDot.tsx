import React from 'react';
import { Activity, Cpu, Radio, ScanLine, Scale, WifiOff } from 'lucide-react';
import type { SmartStation } from '../../types/domain';
import type { ServerReadinessReport } from '../../server/stationGateway';

export type TelemetryPulseTone =
  | 'live'
  | 'simulator'
  | 'measuring'
  | 'syncing'
  | 'warning'
  | 'fault'
  | 'offline';

const CORE_COLOR: Record<TelemetryPulseTone, string> = {
  live: 'bg-emerald-500',
  simulator: 'bg-sky-500',
  measuring: 'bg-amber-500',
  syncing: 'bg-blue-500',
  warning: 'bg-amber-500',
  fault: 'bg-rose-600',
  offline: 'bg-slate-400',
};

const HALO_COLOR: Record<TelemetryPulseTone, string> = {
  live: 'bg-emerald-400/75',
  simulator: 'bg-sky-400/70',
  measuring: 'bg-amber-400/80',
  syncing: 'bg-blue-400/75',
  warning: 'bg-amber-400/70',
  fault: 'bg-rose-500/75',
  offline: '',
};

const SHOULD_PULSE: Record<TelemetryPulseTone, boolean> = {
  live: true,
  simulator: true,
  measuring: true,
  syncing: true,
  warning: true,
  fault: true,
  offline: false,
};

export const TelemetryPulseDot: React.FC<{
  tone: TelemetryPulseTone;
  size?: 'sm' | 'md';
  label?: string;
}> = ({ tone, size = 'sm', label }) => {
  const dim = size === 'md' ? 'h-2.5 w-2.5' : 'h-2 w-2';
  const pulse = SHOULD_PULSE[tone];
  return (
    <span
      className={`relative inline-flex shrink-0 items-center justify-center ${dim}`}
      aria-label={label}
      role={label ? 'status' : undefined}
    >
      {pulse && (
        <span
          aria-hidden="true"
          className={`absolute inline-flex h-full w-full rounded-full ${HALO_COLOR[tone]} motion-safe:animate-ping`}
        />
      )}
      <span className={`relative inline-flex rounded-full ${dim} ${CORE_COLOR[tone]}`} />
    </span>
  );
};

function formatHeartbeatShort(iso: string | null | undefined): string {
  if (!iso) return 'No heartbeat';
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso.slice(11, 19) || iso;
  return new Date(parsed).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

interface TelemetryConnectionStripProps {
  station: SmartStation;
  allStations: SmartStation[];
  onSelectStation: (stationId: string) => void;
  serverReadiness: ServerReadinessReport | null;
  simulateOffline: boolean;
  isMeasuring: boolean;
  hasLoadFault: boolean;
  pendingQueueCount: number;
  flightsById: Map<string, { flightNumber: string; routeCode: string }>;
}

export const TelemetryConnectionStrip: React.FC<TelemetryConnectionStripProps> = ({
  station,
  allStations,
  onSelectStation,
  serverReadiness,
  simulateOffline,
  isMeasuring,
  hasLoadFault,
  pendingQueueCount,
  flightsById,
}) => {
  const stationOnline = station.connectivityStatus === 'Online' && !simulateOffline;
  const gatewayArmed = Boolean(serverReadiness?.inbound.configured);

  const streamTone: TelemetryPulseTone = !stationOnline
    ? 'offline'
    : station.operationalStatus === 'ERROR' || hasLoadFault
    ? 'fault'
    : isMeasuring || station.operationalStatus === 'MEASURING'
    ? 'measuring'
    : station.operationalStatus === 'SYNCHRONISING'
    ? 'syncing'
    : gatewayArmed && !station.simulated
    ? 'live'
    : 'simulator';

  const streamTitle = !stationOnline
    ? simulateOffline
      ? 'Paused (Simulated Offline)'
      : 'Disconnected'
    : gatewayArmed && !station.simulated
    ? 'Live Hardware SSE'
    : 'Simulator Stream Active';

  const loadTone: TelemetryPulseTone = !station.sensorConnected
    ? 'fault'
    : hasLoadFault
    ? 'fault'
    : !stationOnline
    ? 'offline'
    : isMeasuring || station.operationalStatus === 'MEASURING'
    ? 'measuring'
    : 'live';

  const loadTitle = !station.sensorConnected
    ? 'Disconnected'
    : hasLoadFault
    ? 'Fault Detected'
    : isMeasuring || station.operationalStatus === 'MEASURING'
    ? 'Capturing Load'
    : 'Ready · 10 Hz';

  const scannerTone: TelemetryPulseTone = !station.scannerConnected
    ? 'fault'
    : !stationOnline
    ? 'offline'
    : 'live';

  const syncTone: TelemetryPulseTone = !stationOnline
    ? pendingQueueCount > 0
      ? 'warning'
      : 'offline'
    : station.operationalStatus === 'SYNCHRONISING'
    ? 'syncing'
    : gatewayArmed
    ? 'live'
    : 'simulator';

  const syncTitle = !stationOnline
    ? pendingQueueCount > 0
      ? `Queued (${pendingQueueCount} pending)`
      : 'Offline Buffer Ready'
    : station.operationalStatus === 'SYNCHRONISING'
    ? 'Synchronising…'
    : gatewayArmed
    ? `Gateway Armed · ${pendingQueueCount} queued`
    : `Local Sim · ${pendingQueueCount} queued`;

  const cards: {
    key: string;
    label: string;
    value: string;
    meta: string;
    tone: TelemetryPulseTone;
    borderClass: string;
    icon: React.ComponentType<{ className?: string }>;
  }[] = [
    {
      key: 'stream',
      label: 'Gate Telemetry Stream',
      value: streamTitle,
      meta: `HB ${formatHeartbeatShort(station.lastHeartbeat)}`,
      tone: streamTone,
      borderClass:
        streamTone === 'fault'
          ? 'border-rose-200 bg-rose-50/40'
          : streamTone === 'measuring'
          ? 'border-amber-200 bg-amber-50/40'
          : streamTone === 'live'
          ? 'border-emerald-200 bg-emerald-50/35'
          : streamTone === 'simulator'
          ? 'border-sky-200 bg-sky-50/35'
          : 'border-[#E2E8F0] bg-[#F8FAFC]',
      icon: Radio,
    },
    {
      key: 'load',
      label: 'Load-Cell Bridge',
      value: loadTitle,
      meta: `${station.stabilityConfig.samplingRateHz} Hz · Zero ${station.zeroOffsetKg >= 0 ? '+' : ''}${station.zeroOffsetKg.toFixed(2)} kg`,
      tone: loadTone,
      borderClass:
        loadTone === 'fault'
          ? 'border-rose-200 bg-rose-50/40'
          : loadTone === 'measuring'
          ? 'border-amber-200 bg-amber-50/40'
          : 'border-[#E2E8F0] bg-white',
      icon: Scale,
    },
    {
      key: 'scanner',
      label: '2D BCBP Imager',
      value: station.scannerConnected ? 'Ready · PII Strip' : 'Scanner Fault',
      meta: station.scannerConnected ? 'Edge sanitisation armed' : 'Check optical cable',
      tone: scannerTone,
      borderClass:
        scannerTone === 'fault' ? 'border-rose-200 bg-rose-50/40' : 'border-[#E2E8F0] bg-white',
      icon: ScanLine,
    },
    {
      key: 'sync',
      label: 'Engine Sync Channel',
      value: syncTitle,
      meta: station.simulated
        ? 'Mode A · Simulated source'
        : gatewayArmed
        ? `Seq #${serverReadiness?.latestEventSeq ?? 0}`
        : 'Inbound key not set',
      tone: syncTone,
      borderClass:
        syncTone === 'warning'
          ? 'border-amber-200 bg-amber-50/40'
          : syncTone === 'syncing'
          ? 'border-blue-200 bg-blue-50/40'
          : 'border-[#E2E8F0] bg-white',
      icon: stationOnline ? Activity : WifiOff,
    },
  ];

  return (
    <div className="space-y-2.5">
      {/* 4-Channel Real-Time Telemetry Status Strip */}
      <div
        className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-4"
        aria-label="Active gate telemetry channel status"
      >
        {cards.map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.key}
              className={`rounded-lg border px-3.5 py-2.5 transition-colors ${card.borderClass}`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#64748B]">
                  <Icon className="h-3.5 w-3.5 text-[#475569]" />
                  <span>{card.label}</span>
                </div>
                <TelemetryPulseDot tone={card.tone} label={`${card.label}: ${card.value}`} />
              </div>
              <div className="mt-1 font-display text-xs font-bold text-[#172B3A]">
                {card.value}
              </div>
              <div className="mt-0.5 font-mono text-[10px] text-[#64748B] tabular-nums">
                {card.meta}
              </div>
            </div>
          );
        })}
      </div>

      {/* Quick Gate Stream Switcher */}
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[#E2E8F0] bg-white px-4 py-2">
        <div className="mr-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
          <Cpu className="h-3.5 w-3.5 text-[#2463A6]" />
          <span>Gate Feeds</span>
        </div>
        {allStations.map((s) => {
          const isSelected = s.stationId === station.stationId;
          const flight = s.currentFlightId ? flightsById.get(s.currentFlightId) : undefined;
          const isOffline =
            s.connectivityStatus !== 'Online' ||
            s.operationalStatus === 'OFFLINE' ||
            s.maintenanceStatus !== 'Operational';
          const gateTone: TelemetryPulseTone =
            s.operationalStatus === 'ERROR'
              ? 'fault'
              : isOffline
              ? s.maintenanceStatus === 'Maintenance'
                ? 'warning'
                : 'offline'
              : s.operationalStatus === 'MEASURING'
              ? 'measuring'
              : s.operationalStatus === 'SYNCHRONISING'
              ? 'syncing'
              : gatewayArmed && !s.simulated
              ? 'live'
              : 'simulator';

          return (
            <button
              key={s.stationId}
              type="button"
              onClick={() => onSelectStation(s.stationId)}
              className={`inline-flex items-center gap-2 rounded-md border px-2.5 py-1 text-xs transition-colors ${
                isSelected
                  ? 'border-[#10243A] bg-[#10243A] text-white'
                  : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#172B3A] hover:bg-[#EAF2FA]'
              }`}
            >
              <TelemetryPulseDot tone={gateTone} />
              <span className="font-mono font-semibold">{s.boardingGate}</span>
              <span
                className={`text-[11px] ${
                  isSelected ? 'text-slate-300' : 'text-[#64748B]'
                }`}
              >
                {flight ? flight.flightNumber : s.stationId}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
