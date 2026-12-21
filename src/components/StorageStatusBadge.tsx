import React, { useEffect, useState } from 'react';
import { Cloud, CloudOff, Database, WifiOff } from 'lucide-react';

interface StorageStatusApiResponse {
  mode: 'supabase_configured' | 'demo_only';
  appEnv?: 'demo' | 'local' | 'staging' | 'production';
  supabaseProjectRef?: string | null;
  supabaseConfigured: boolean;
  authConfigured: boolean;
  message: string;
}

export const StorageStatusBadge: React.FC<{ onClick?: () => void; compact?: boolean }> = ({
  onClick,
  compact = false,
}) => {
  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [status, setStatus] = useState<StorageStatusApiResponse | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const handleOnline = () => setOnline(true);
    const handleOffline = () => setOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    let active = true;
    fetch('/api/storage/status', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('Status unavailable'))))
      .then((json: StorageStatusApiResponse) => {
        if (active) {
          setStatus(json);
          setFailed(false);
        }
      })
      .catch(() => {
        if (active) {
          setFailed(true);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  if (!online) {
    return (
      <button
        type="button"
        onClick={onClick}
        title="Browser is offline. Unsynchronised edits remain local."
        className="inline-flex items-center gap-1.5 rounded border border-red-200 bg-red-50 px-2 py-1 text-[11px] font-medium text-[#C74646] whitespace-nowrap"
      >
        <WifiOff className="h-3 w-3 shrink-0" />
        <span>{compact ? 'Offline' : 'Offline · Local Only'}</span>
      </button>
    );
  }

  if (status?.supabaseConfigured) {
    const isStaging = status.appEnv === 'staging';
    return (
      <button
        type="button"
        onClick={onClick}
        title={status.message}
        className={`inline-flex items-center gap-1.5 rounded border px-2 py-1 text-[11px] font-medium whitespace-nowrap ${
          isStaging
            ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
            : 'border-sky-200 bg-sky-50 text-[#2463A6] hover:bg-sky-100'
        }`}
      >
        <Cloud className="h-3 w-3 shrink-0" />
        <span>
          {isStaging
            ? compact
              ? 'STAGING · Cloud Ready'
              : `STAGING${status.supabaseProjectRef ? ` (${status.supabaseProjectRef})` : ''} · Sign-In Required`
            : compact
            ? 'Cloud Ready'
            : 'Cloud Configured · Sign-In Required'}
        </span>
      </button>
    );
  }

  if (failed) {
    return (
      <button
        type="button"
        onClick={onClick}
        title="Unable to reach storage status endpoint. Running on local browser storage."
        className="inline-flex items-center gap-1.5 rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-[#64748B] whitespace-nowrap"
      >
        <CloudOff className="h-3 w-3 shrink-0" />
        <span>{compact ? 'Local' : 'Local Storage'}</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      title={
        status?.message ||
        'Central database is not configured. Changes persist only in this browser.'
      }
      className="inline-flex items-center gap-1.5 rounded border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-900 whitespace-nowrap hover:bg-amber-100"
    >
      <Database className="h-3 w-3 shrink-0" />
      <span>{compact ? 'DEMO Local' : 'DEMO · Local Storage'}</span>
    </button>
  );
};
