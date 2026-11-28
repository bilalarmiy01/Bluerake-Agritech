import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { createOffer, listProducts, type DirectoryEntry, type InputProduct } from '../../services/supplierService';
import { ghs } from '../../lib/format';

interface Line {
  productId: number | '';
  quantity: string;
  unitPrice: string;
}

interface Props {
  farmer: DirectoryEntry;
  onClose: () => void;
  onSent: () => void;
}

const addMonths = (months: number): string => {
  const d = new Date();
  d.setMonth(d.getMonth() + months);
  return d.toISOString().split('T')[0];
};

const OfferDialog: React.FC<Props> = ({ farmer, onClose, onSent }) => {
  const [products, setProducts] = useState<InputProduct[]>([]);
  const [lines, setLines] = useState<Line[]>([{ productId: '', quantity: '1', unitPrice: '' }]);
  const [dueOn, setDueOn] = useState(addMonths(farmer.repaymentPeriodMonths || 6));
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    listProducts()
      .then(setProducts)
      .catch((e) => toast.error(e instanceof Error ? e.message : 'We could not load the product list.'));
  }, []);

  const total = useMemo(
    () => lines.reduce((s, l) => s + (Number(l.quantity) || 0) * (Number(l.unitPrice) || 0), 0),
    [lines]
  );
  const overLimit = farmer.recommendedCreditLimit > 0 && total > farmer.recommendedCreditLimit;

  const update = (i: number, patch: Partial<Line>) =>
    setLines((ls) => ls.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const items = lines
      .filter((l) => l.productId !== '')
      .map((l) => ({ productId: Number(l.productId), quantity: Number(l.quantity), unitPriceGhs: Number(l.unitPrice) }));
    if (items.length === 0) return void toast.error('Add at least one product.');
    if (items.some((i) => !(i.quantity > 0) || !(i.unitPriceGhs >= 0))) {
      return void toast.error('Check the quantity and price on each line.');
    }
    if (new Set(items.map((i) => i.productId)).size !== items.length) {
      return void toast.error('Each product can only appear once. Combine the quantities.');
    }
    setSending(true);
    try {
      await createOffer({ farmerId: farmer.farmerId, dueOn, note, items });
      toast.success(`Offer sent to ${farmer.fullName}.`);
      onSent();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'We could not send the offer.');
    } finally {
      setSending(false);
    }
  };

  const cell = 'px-2 py-2 border border-gray-300 rounded-lg bg-white w-full';

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-start justify-center overflow-y-auto p-4" role="dialog" aria-modal="true" aria-label={`Offer to ${farmer.fullName}`}>
      <form onSubmit={send} className="bg-white rounded-xl shadow-xl w-full max-w-2xl my-8">
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200">
          <div>
            <h2 className="font-semibold text-gray-900">Offer inputs to {farmer.fullName}</h2>
            <p className="text-xs text-gray-500">
              {farmer.ghfaId}
              {farmer.recommendedCreditLimit > 0 && ` · suggested limit ${ghs(farmer.recommendedCreditLimit)}`}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="p-2 rounded-lg hover:bg-gray-100">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          <div className="space-y-2">
            <div className="hidden sm:grid grid-cols-12 gap-2 text-xs text-gray-500 px-1">
              <span className="col-span-6">Product</span>
              <span className="col-span-2">Quantity</span>
              <span className="col-span-3">Price each (GH₵)</span>
            </div>
            {lines.map((l, i) => {
              const unit = products.find((p) => p.id === l.productId)?.unit;
              return (
                <div key={i} className="grid grid-cols-12 gap-2 items-center">
                  <select
                    aria-label="Product"
                    className={`${cell} col-span-12 sm:col-span-6`}
                    value={l.productId}
                    onChange={(e) => update(i, { productId: e.target.value ? Number(e.target.value) : '' })}
                  >
                    <option value="">Choose a product</option>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>{p.name} ({p.unit})</option>
                    ))}
                  </select>
                  <input
                    aria-label={`Quantity${unit ? ` in ${unit}` : ''}`}
                    type="number" min="0" step="any" inputMode="decimal"
                    className={`${cell} col-span-5 sm:col-span-2`}
                    value={l.quantity}
                    onChange={(e) => update(i, { quantity: e.target.value })}
                  />
                  <input
                    aria-label="Price each in cedis"
                    type="number" min="0" step="any" inputMode="decimal"
                    className={`${cell} col-span-5 sm:col-span-3`}
                    value={l.unitPrice}
                    onChange={(e) => update(i, { unitPrice: e.target.value })}
                  />
                  <button
                    type="button"
                    aria-label="Remove line"
                    disabled={lines.length === 1}
                    onClick={() => setLines((ls) => ls.filter((_, idx) => idx !== i))}
                    className="col-span-2 sm:col-span-1 p-2 text-gray-500 hover:text-red-600 disabled:opacity-30"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              );
            })}
            <button
              type="button"
              onClick={() => setLines((ls) => [...ls, { productId: '', quantity: '1', unitPrice: '' }])}
              className="inline-flex items-center gap-1 text-sm font-medium text-green-700 hover:text-green-800"
            >
              <Plus className="h-4 w-4" /> Add another product
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="due" className="block text-sm font-medium text-gray-700 mb-1">Farmer pays back by</label>
              <input id="due" type="date" min={new Date(Date.now() + 86400000).toISOString().split('T')[0]} className={cell} value={dueOn} onChange={(e) => setDueOn(e.target.value)} required />
            </div>
            <div>
              <label htmlFor="note" className="block text-sm font-medium text-gray-700 mb-1">Message <span className="text-gray-400">(optional)</span></label>
              <input id="note" className={cell} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Delivery to the farm gate" />
            </div>
          </div>

          <div className="flex items-center justify-between rounded-lg bg-gray-50 border border-gray-200 px-4 py-3">
            <span className="text-sm text-gray-700">Total on credit</span>
            <span className="text-xl font-bold text-gray-900">{ghs(total)}</span>
          </div>
          {overLimit && (
            <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3" role="status">
              This is above the suggested limit of {ghs(farmer.recommendedCreditLimit)} for this farmer. You can still
              send it.
            </p>
          )}
        </div>

        <div className="flex justify-end gap-3 px-6 py-4 border-t border-gray-200">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-gray-300 text-gray-700 hover:bg-gray-50">
            Cancel
          </button>
          <button type="submit" disabled={sending} className="px-5 py-2 rounded-lg bg-green-600 text-white font-medium hover:bg-green-700 disabled:opacity-60">
            {sending ? 'Sending…' : 'Send offer'}
          </button>
        </div>
      </form>
    </div>
  );
};

export default OfferDialog;
