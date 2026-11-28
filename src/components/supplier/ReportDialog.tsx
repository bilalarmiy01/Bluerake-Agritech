import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { getFarmReport, type FarmReport } from '../../services/supplierService';
import FarmReportView from '../shared/FarmReportView';

interface Props {
  farmerId: string;
  farmerName: string;
  onClose: () => void;
  /** Lets the caller offer the next step from inside the report. */
  onOffer?: () => void;
}

const ReportDialog: React.FC<Props> = ({ farmerId, farmerName, onClose, onOffer }) => {
  const [report, setReport] = useState<FarmReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [printing, setPrinting] = useState(false);

  useEffect(() => {
    let active = true;
    getFarmReport(farmerId, 'viewed')
      .then((r) => active && setReport(r))
      .catch((e) => active && setError(e instanceof Error ? e.message : 'We could not open this report.'));
    return () => {
      active = false;
    };
  }, [farmerId]);

  // Printing is how the report becomes a PDF; the farmer is told it was downloaded.
  const download = async () => {
    setPrinting(true);
    try {
      setReport(await getFarmReport(farmerId, 'report_downloaded'));
      // Let React paint the print copy, then open the browser's print / Save as PDF.
      requestAnimationFrame(() => requestAnimationFrame(() => window.print()));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'We could not prepare the report.');
    } finally {
      setPrinting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-start justify-center overflow-y-auto p-4" role="dialog" aria-modal="true" aria-label={`Farm report for ${farmerName}`}>
      <div className="bg-white rounded-xl shadow-xl w-full max-w-4xl my-8">
        <div className="flex items-center justify-between gap-3 px-6 py-4 border-b border-gray-200 print:hidden">
          <h2 className="font-semibold text-gray-900">Farm report</h2>
          <div className="flex items-center gap-2">
            {onOffer && report && (
              <button onClick={onOffer} className="px-4 py-2 rounded-lg bg-green-600 text-white text-sm font-medium hover:bg-green-700">
                Make an offer
              </button>
            )}
            <button
              onClick={download}
              disabled={!report || printing}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-gray-300 text-sm font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-50"
            >
              <Download className="h-4 w-4" /> Download PDF
            </button>
            <button onClick={onClose} aria-label="Close report" className="p-2 rounded-lg hover:bg-gray-100">
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>
        <div className="p-6">
          {error ? (
            <p className="text-red-700" role="alert">{error}</p>
          ) : report ? (
            <FarmReportView report={report} />
          ) : (
            <p className="text-gray-500">Opening report…</p>
          )}
        </div>
      </div>
      {report && createPortal(<div id="print-root"><FarmReportView report={report} /></div>, document.body)}
    </div>
  );
};

export default ReportDialog;
