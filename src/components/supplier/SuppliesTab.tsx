import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import {
  cancelOffer,
  listMySupplies,
  markDelivered,
  recordRepayment,
  type SupplierSupply,
} from '../../services/supplierService';
import { dateText, ghs } from '../../lib/format';

const STATE_TEXT: Record<string, { label: string; style: string }> = {
  offered: { label: 'Waiting for the farmer', style: 'bg-blue-100 text-blue-800' },
  accepted: { label: 'Accepted: deliver the inputs', style: 'bg-amber-100 text-amber-800' },
  declined: { label: 'Declined by the farmer', style: 'bg-gray-100 text-gray-600' },
  cancelled: { label: 'Withdrawn', style: 'bg-gray-100 text-gray-600' },
  delivered: { label: 'Delivered', style: 'bg-green-100 text-green-800' },
};

const REPAYMENT_TEXT: Record<string, { label: string; style: string }> = {
  pending: { label: 'Not yet paid', style: 'text-gray-700' },
  partial: { label: 'Part paid', style: 'text-amber-700' },
  complete: { label: 'Fully repaid', style: 'text-green-700' },
  defaulted: { label: 'Overdue', style: 'text-red-700' },
};

const today = () => new Date().toISOString().split('T')[0];

const SuppliesTab: React.FC = () => {
  const [supplies, setSupplies] = useState<SupplierSupply[] | null>(null);
  const [payingId, setPayingId] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [paidOn, setPaidOn] = useState(today());
  const [deliveringId, setDeliveringId] = useState<string | null>(null);
  const [dueOn, setDueOn] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setSupplies(await listMySupplies());
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'We could not load your supplies.');
      setSupplies((p) => p ?? []);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const run = async (fn: () => Promise<void>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      toast.success(ok);
      setPayingId(null);
      setDeliveringId(null);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'That did not work. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  if (supplies === null) return <p className="text-gray-500">Loading…</p>;
  if (supplies.length === 0) {
    return (
      <p className="text-gray-600 bg-white border border-dashed border-gray-300 rounded-xl p-6">
        You have not made any offers yet. Open the Farmers tab, choose a farmer and make an offer.
      </p>
    );
  }

  const input = 'px-3 py-2 border border-gray-300 rounded-lg bg-white text-sm';

  return (
    <ul className="space-y-4">
      {supplies.map((s) => {
        const st = STATE_TEXT[s.state];
        const rp = s.repaymentStatus ? REPAYMENT_TEXT[s.repaymentStatus] : null;
        const paidPct = s.totalDueGhs > 0 ? Math.min(100, Math.round((s.totalPaidGhs / s.totalDueGhs) * 100)) : 0;
        return (
          <li key={s.supplyId} className="bg-white border border-gray-200 rounded-xl p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="font-semibold text-gray-900">{s.farmerName}</p>
                <p className="text-xs text-gray-500">
                  {s.farmerGhfaId} · offered {dateText(s.offeredOn)}
                  {s.dueOn && ` · due ${dateText(s.dueOn)}`}
                </p>
              </div>
              <div className="text-right">
                <span className={`inline-block px-2.5 py-0.5 rounded-full text-xs font-semibold ${st.style}`}>{st.label}</span>
                <p className="mt-1 font-bold text-gray-900">{ghs(s.totalDueGhs)}</p>
              </div>
            </div>

            <p className="mt-2 text-sm text-gray-600">
              {s.items.map((i) => `${i.quantity} × ${i.product}`).join(', ')}
            </p>

            {s.state === 'delivered' && rp && (
              <div className="mt-3">
                <div className="flex justify-between text-sm">
                  <span className={`font-medium ${rp.style}`}>{rp.label}</span>
                  <span className="text-gray-600">
                    {ghs(s.totalPaidGhs)} paid · {ghs(Math.max(0, s.balanceGhs))} left
                  </span>
                </div>
                <div className="mt-1 h-2 rounded-full bg-gray-100 overflow-hidden" aria-hidden>
                  <div className="h-full bg-green-500" style={{ width: `${paidPct}%` }} />
                </div>
              </div>
            )}

            <div className="mt-4 flex flex-wrap items-center gap-3">
              {s.state === 'offered' && (
                <button
                  disabled={busy}
                  onClick={() => run(() => cancelOffer(s.supplyId), 'Offer withdrawn.')}
                  className="px-3 py-1.5 rounded-lg border border-gray-300 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-60"
                >
                  Withdraw offer
                </button>
              )}

              {s.state === 'accepted' &&
                (deliveringId === s.supplyId ? (
                  <form
                    className="flex flex-wrap items-end gap-3"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void run(() => markDelivered(s.supplyId, dueOn), 'Marked as delivered.');
                    }}
                  >
                    <label className="text-sm text-gray-700">
                      Farmer pays back by
                      <input type="date" required min={today()} value={dueOn} onChange={(e) => setDueOn(e.target.value)} className={`${input} block mt-1`} />
                    </label>
                    <button disabled={busy} className="px-4 py-2 rounded-lg bg-green-600 text-white text-sm font-medium hover:bg-green-700 disabled:opacity-60">
                      Confirm delivery
                    </button>
                    <button type="button" onClick={() => setDeliveringId(null)} className="px-3 py-2 text-sm text-gray-600">Cancel</button>
                  </form>
                ) : (
                  <button
                    onClick={() => {
                      setDeliveringId(s.supplyId);
                      setDueOn(s.dueOn ?? '');
                    }}
                    className="px-4 py-1.5 rounded-lg bg-green-600 text-white text-sm font-medium hover:bg-green-700"
                  >
                    Mark as delivered
                  </button>
                ))}

              {s.state === 'delivered' && s.balanceGhs > 0 &&
                (payingId === s.supplyId ? (
                  <form
                    className="flex flex-wrap items-end gap-3"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const value = Number(amount);
                      if (!(value > 0)) return void toast.error('Enter the amount received.');
                      void run(() => recordRepayment(s.supplyId, value, paidOn), 'Repayment recorded.');
                    }}
                  >
                    <label className="text-sm text-gray-700">
                      Amount received (GH₵)
                      <input type="number" min="0" step="any" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className={`${input} block mt-1 w-40`} />
                    </label>
                    <label className="text-sm text-gray-700">
                      Date
                      <input type="date" max={today()} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} className={`${input} block mt-1`} />
                    </label>
                    <button disabled={busy} className="px-4 py-2 rounded-lg bg-green-600 text-white text-sm font-medium hover:bg-green-700 disabled:opacity-60">
                      Record
                    </button>
                    <button type="button" onClick={() => setPayingId(null)} className="px-3 py-2 text-sm text-gray-600">Cancel</button>
                  </form>
                ) : (
                  <button
                    onClick={() => {
                      setPayingId(s.supplyId);
                      setAmount(String(Math.max(0, s.balanceGhs)));
                      setPaidOn(today());
                    }}
                    className="px-4 py-1.5 rounded-lg border border-green-600 text-green-700 text-sm font-medium hover:bg-green-50"
                  >
                    Record a repayment
                  </button>
                ))}
            </div>
          </li>
        );
      })}
    </ul>
  );
};

export default SuppliesTab;
