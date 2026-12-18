import React from 'react';
import { X } from 'lucide-react';

export const HelpModal: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="help-modal-title"
    >
      <div className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-lg border border-[#E2E8F0] bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-[#E2E8F0] px-6 py-4">
          <div>
            <h2 id="help-modal-title" className="text-lg font-semibold text-[#172B3A]">
              Definite Weight™ — Operational & Methodology Guide
            </h2>
            <p className="text-xs text-[#64748B]">
              Plain-language reference for airline Weight & Balance and Flight Operations teams
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close help modal"
            className="rounded p-1.5 text-[#64748B] hover:bg-[#F5F7FA] hover:text-[#172B3A]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-5 px-6 py-5 text-sm text-[#172B3A]">
          <div>
            <h3 className="font-semibold text-[#10243A]">Platform Positioning</h3>
            <p className="mt-1 text-[#64748B]">
              Definite Weight is an intelligent survey management and statistical validation platform for aviation passenger-weight and checked-baggage data. It is not an aircraft weighing system or a certified regulatory approval tool.
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded border border-[#E2E8F0] bg-[#F5F7FA] p-3">
              <div className="text-xs font-semibold text-[#10243A]">Standard Error</div>
              <p className="mt-1 text-xs text-[#64748B]">
                An estimate of how much the calculated sample mean may vary across repeated samples.
              </p>
            </div>
            <div className="rounded border border-[#E2E8F0] bg-[#F5F7FA] p-3">
              <div className="text-xs font-semibold text-[#10243A]">Relative Accuracy</div>
              <p className="mt-1 text-xs text-[#64748B]">
                How precise the estimated average is relative to the average passenger mass (e.g. ±1% of 82 kg = ±0.82 kg).
              </p>
            </div>
            <div className="rounded border border-[#E2E8F0] bg-[#F5F7FA] p-3">
              <div className="text-xs font-semibold text-[#10243A]">EASA Minimum Sample</div>
              <p className="mt-1 text-xs text-[#64748B]">
                Under CAT.POL.MAB.100(e), ≥ 2,000 passengers for aircraft with ≥ 40 seats, or 50 × seating capacity for &lt; 40 seats, or the statistical requirement if greater.
              </p>
            </div>
            <div className="rounded border border-[#E2E8F0] bg-[#F5F7FA] p-3">
              <div className="text-xs font-semibold text-[#10243A]">Checked vs Hand Baggage</div>
              <p className="mt-1 text-xs text-[#64748B]">
                Passenger survey mass includes clothing, personal items, and hand baggage carried onto the aircraft. Checked baggage must always be surveyed separately.
              </p>
            </div>
          </div>

          <div className="rounded border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            <strong>Demo Environment Notice:</strong> All pre-populated flights, routes, and measurements are synthetic demonstration data ("DEMO DATA — NOT ACTUAL AIRLINE MEASUREMENTS"). Data persists locally in your browser storage and can be reset in Settings.
          </div>
        </div>

        <div className="flex justify-end border-t border-[#E2E8F0] px-6 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md bg-[#10243A] px-4 py-2 text-xs font-medium text-white hover:bg-[#0B1726]"
          >
            Close Guide
          </button>
        </div>
      </div>
    </div>
  );
};
