import React from 'react';
import type { ReliabilityBand } from '../../services/supplierService';

const STYLE: Record<ReliabilityBand, { text: string; badge: string }> = {
  Reliable: { text: 'Reliable', badge: 'bg-green-100 text-green-800 border-green-300' },
  Fair: { text: 'Fair record', badge: 'bg-amber-100 text-amber-800 border-amber-300' },
  Poor: { text: 'Poor record', badge: 'bg-red-100 text-red-800 border-red-300' },
  New: { text: 'New supplier', badge: 'bg-gray-100 text-gray-700 border-gray-300' },
};

/** How dependable a supplier is at delivering what a farmer has accepted. */
const ReliabilityBadge: React.FC<{ band: ReliabilityBand; className?: string }> = ({ band, className = '' }) => (
  <span
    className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold border ${STYLE[band].badge} ${className}`}
  >
    {STYLE[band].text}
  </span>
);

export default ReliabilityBadge;
