'use client';

import { useEffect, useState } from 'react';
import { Loader2, RotateCcw } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import api from '@/lib/api';

/**
 * Return for a Fiber Pieces sale (sale type "fiber_piece"): the user enters how
 * many meters come back (e.g. 20 m of 50 m). The meters go back on the fiber
 * piece, the sale total goes down by meters x price per meter, and a return
 * invoice is saved. Returning everything that is left marks the sale returned.
 */

export interface FiberReturnSale {
  id: string;
  subscriberName?: string;
  totalAmount?: number;
}

interface FiberSaleLink {
  pieceName: string;
  length: number;
  returnedLength: number;
  pricePerMeter: number;
}

const meters = (n: number) => (Number(n) || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
const pkr = (n: number) => (Number(n) || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });

export function FiberReturnDialog({
  sale,
  companyId,
  onClose,
  onReturned,
  onError,
}: {
  sale: FiberReturnSale | null;
  companyId?: string | null;
  onClose: () => void;
  onReturned: (info: { meters: number; amount: number; allReturned: boolean }) => void;
  onError: (message: string) => void;
}) {
  const [link, setLink] = useState<FiberSaleLink | null>(null);
  const [left, setLeft] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [length, setLength] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!sale) return;
    let cancelled = false;
    setLink(null);
    setLoadError('');
    setLength('');
    setLoading(true);
    api
      .get(`/fiber-pieces/sales/${sale.id}${companyId ? `?companyId=${companyId}` : ''}`)
      .then((res) => {
        if (cancelled) return;
        const data = res.data?.data ?? {};
        const l = data.link as FiberSaleLink | undefined;
        const remaining = Number(data.remainingLength) || 0;
        setLink(l ?? null);
        setLeft(remaining);
        setLength(remaining > 0 ? String(remaining) : '');
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadError(err?.response?.data?.message || 'Could not load the fiber details of this sale.');
      })
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [sale, companyId]);

  const num = Number(length);
  const error =
    length === ''
      ? ''
      : !(num > 0)
        ? 'Enter how many meters are returned (decimals like 12.5 are fine).'
        : num > left + 0.0001
          ? `Only ${meters(left)} m of this sale can be returned.`
          : '';
  const refund = link && !error && length !== '' ? num * (Number(link.pricePerMeter) || 0) : 0;

  const submit = async () => {
    if (!sale || !link || length === '' || error) return;
    setBusy(true);
    try {
      const res = await api.post(
        `/fiber-pieces/sales/${sale.id}/return${companyId ? `?companyId=${companyId}` : ''}`,
        { length: num },
      );
      const data = res.data?.data ?? {};
      onReturned({
        meters: num,
        amount: Number(data.return?.totalAmount) || refund,
        allReturned: !!data.allReturned,
      });
    } catch (err: any) {
      onError(err?.response?.data?.message || err?.response?.data?.error || 'Failed to return the fiber.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={!!sale} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <RotateCcw className="h-5 w-5 text-blue-600" />
            Return Fiber
          </DialogTitle>
          <DialogDescription>
            {sale ? `${sale.subscriberName || 'Walk-in'} · enter how many meters are coming back.` : ''}
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex items-center justify-center py-8">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : loadError ? (
          <p className="py-4 text-sm text-red-600">{loadError}</p>
        ) : link ? (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-2 rounded-lg border bg-muted/30 p-3 text-center text-sm">
              <div>
                <p className="text-xs text-muted-foreground">Sold</p>
                <p className="font-semibold">{meters(link.length)} m</p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Returned</p>
                <p className="font-semibold">{meters(link.returnedLength)} m</p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Can return</p>
                <p className="font-semibold text-blue-600">{meters(left)} m</p>
              </div>
            </div>
            <p className="text-sm">
              <span className="font-medium">{link.pieceName}</span>
              <span className="text-muted-foreground"> · PKR {pkr(link.pricePerMeter)} per meter</span>
            </p>
            <div className="space-y-2">
              <Label htmlFor="fiber-return-length">Length to return (m)</Label>
              <Input
                id="fiber-return-length"
                type="number"
                min={0.01}
                step="0.01"
                max={left}
                value={length}
                onChange={(e) => setLength(e.target.value)}
                placeholder="e.g. 20"
                disabled={left <= 0}
              />
              {error && <p className="text-sm text-red-600">{error}</p>}
            </div>
            <div className="flex items-center justify-between rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 dark:border-blue-900 dark:bg-blue-950/40">
              <span className="text-sm text-muted-foreground">Refund</span>
              <span className="text-xl font-bold text-blue-700 dark:text-blue-400">PKR {pkr(refund)}</span>
            </div>
            <p className="text-xs text-muted-foreground">
              The meters go back on the fiber piece. Returning all {meters(left)} m marks the sale as returned.
            </p>
          </div>
        ) : null}

        <DialogFooter className="gap-2 sm:justify-end">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            onClick={submit}
            disabled={busy || !link || length === '' || !!error || left <= 0}
            className="min-w-28 bg-blue-600 text-white hover:bg-blue-700"
          >
            {busy ? (
              <>
                <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> Returning...
              </>
            ) : (
              'Return'
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
