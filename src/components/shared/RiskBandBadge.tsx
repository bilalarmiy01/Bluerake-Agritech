import React from 'react';
import type { RiskBand } from '../../types';

export const BAND_STYLES: Record<RiskBand, { badge: string; panel: string; bar: string }> = {
  Low: {
    badge: 'bg-green-100 text-green-800 border-green-300',
    panel: 'bg-green-50 border-green-200',
    bar: 'bg-green-500',
  },
  Medium: {
    badge: 'bg-amber-100 text-amber-800 border-amber-300',
    panel: 'bg-amber-50 border-amber-200',
    bar: 'bg-amber-500',
  },
  High: {
    badge: 'bg-red-100 text-red-800 border-red-300',
    panel: 'bg-red-50 border-red-200',
    bar: 'bg-red-500',
  },
};

const RiskBandBadge: React.FC<{ band: RiskBand; className?: string }> = ({ band, className = '' }) => (
  <span
    className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border ${BAND_STYLES[band].badge} ${className}`}
  >
    {band} risk
  </span>
);

export default RiskBandBadge;
