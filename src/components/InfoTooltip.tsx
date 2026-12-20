import React, { useState } from 'react';
import { ChevronDown, ChevronRight, HelpCircle } from 'lucide-react';

export const InfoTooltip: React.FC<{
  term: string;
  explanation: string;
}> = ({ term, explanation }) => {
  const [open, setOpen] = useState(false);

  return (
    <span className="relative inline-flex items-center">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        aria-label={`Explain ${term}`}
        className="ml-1 inline-flex items-center justify-center rounded text-[#64748B] hover:text-[#2463A6] focus-visible:outline-2 focus-visible:outline-[#2463A6]"
      >
        <HelpCircle className="h-3.5 w-3.5" />
      </button>
      {open && (
        <span
          role="tooltip"
          className="absolute bottom-full left-1/2 z-40 mb-1.5 w-64 -translate-x-1/2 rounded-md border border-[#E2E8F0] bg-[#0B1726] p-2.5 text-left text-xs font-normal leading-relaxed text-white shadow-lg"
        >
          <span className="block font-semibold text-[#EAF2FA]">{term}</span>
          <span className="mt-0.5 block text-slate-200">{explanation}</span>
        </span>
      )}
    </span>
  );
};

export const CollapsiblePanel: React.FC<{
  title: string;
  subtitle?: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}> = ({ title, subtitle, defaultOpen = false, children }) => {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="rounded-lg border border-[#E2E8F0] bg-white">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-4 px-4 py-3 text-left transition-colors hover:bg-[#F5F7FA]"
      >
        <div>
          <span className="text-sm font-semibold text-[#172B3A]">{title}</span>
          {subtitle && (
            <span className="ml-2 text-xs text-[#64748B]">{subtitle}</span>
          )}
        </div>
        {open ? (
          <ChevronDown className="h-4 w-4 shrink-0 text-[#64748B]" />
        ) : (
          <ChevronRight className="h-4 w-4 shrink-0 text-[#64748B]" />
        )}
      </button>
      {open && (
        <div className="border-t border-[#E2E8F0] px-4 py-3.5 text-sm text-[#172B3A]">
          {children}
        </div>
      )}
    </div>
  );
};

export const StatusLabel: React.FC<{
  status: string;
}> = ({ status }) => {
  const normalized = status.toLowerCase();
  let cls = 'bg-slate-100 text-[#172B3A] border-[#E2E8F0]';
  if (
    normalized.includes('not met') ||
    normalized.includes('not reached') ||
    normalized.includes('not provided') ||
    normalized.includes('incomplete') ||
    normalized.includes('critical') ||
    normalized.includes('high') ||
    normalized.includes('flagged') ||
    normalized.includes('expired') ||
    normalized.includes('missing') ||
    normalized.includes('excluded')
  ) {
    cls = 'bg-red-50 text-[#C74646] border-red-200';
  } else if (
    normalized.includes('unverified') ||
    normalized.includes('source validation') ||
    normalized.includes('warning') ||
    normalized.includes('review required') ||
    normalized.includes('provisional') ||
    normalized.includes('partially') ||
    normalized.includes('medium') ||
    normalized.includes('pending')
  ) {
    cls = 'bg-amber-50 text-[#D98B20] border-amber-200';
  } else if (
    normalized.includes('progress') ||
    normalized.includes('under review') ||
    normalized.includes('planning')
  ) {
    cls = 'bg-[#EAF2FA] text-[#2463A6] border-blue-200';
  } else if (
    normalized.includes('valid') ||
    normalized.includes('completed') ||
    normalized.includes('reached') ||
    normalized.includes('verified') ||
    normalized.includes('resolved') ||
    normalized === 'met' ||
    normalized.includes('eligible')
  ) {
    cls = 'bg-emerald-50 text-[#16845B] border-emerald-200';
  }

  return (
    <span
      className={`inline-flex items-center whitespace-nowrap rounded border px-2 py-0.5 text-xs font-medium ${cls}`}
    >
      {status}
    </span>
  );
};
