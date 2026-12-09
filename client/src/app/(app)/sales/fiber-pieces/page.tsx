'use client';

import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Pencil, Plus, Ruler, Scissors, Search, ShoppingCart, Trash2, Wallet } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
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
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useCompany } from '@/context/company-context';
import { useToast } from '@/hooks/use-toast';
import { useCrudPermissions } from '@/hooks/usePermissions';
import { FIBER_PIECES_PERMISSION } from '@/lib/permission-pages';
import api from '@/lib/api';

/**
 * Sales > Fiber Pieces. Fiber cable kept by length (whole meters) with a price
 * per meter. "Sell" takes meters off a piece and records a walk-in cash sale
 * that shows on the Sales page like any Point of Sale sale. Returning that sale
 * (fully or partly) puts the meters back on the piece.
 */

interface FiberPiece {
  id: string;
  name: string;
  totalLength: number;
  remainingLength: number;
  pricePerMeter: number;
  createdByName?: string;
  createdAt?: string;
}

const money = (n: number) =>
  (Number(n) || 0).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 });

function errorMessage(err: unknown, fallback: string): string {
  const e = err as { response?: { data?: { message?: string; error?: string } } };
  return e?.response?.data?.message || e?.response?.data?.error || fallback;
}

export default function FiberPiecesPage() {
  const { companyId } = useCompany();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { canCreate, canUpdate, canDelete } = useCrudPermissions(FIBER_PIECES_PERMISSION);

  const [search, setSearch] = useState('');

  // Add / Edit dialog
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<FiberPiece | null>(null);
  const [name, setName] = useState('');
  const [length, setLength] = useState('');
  const [price, setPrice] = useState('');
  const [saving, setSaving] = useState(false);

  // Sell dialog
  const [selling, setSelling] = useState<FiberPiece | null>(null);
  const [sellLength, setSellLength] = useState('');
  const [sellBusy, setSellBusy] = useState(false);

  // Delete confirm
  const [deleting, setDeleting] = useState<FiberPiece | null>(null);

  const { data: pieces = [], isLoading } = useQuery({
    queryKey: ['fiber-pieces', companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const res = await api.get('/fiber-pieces');
      return (res.data?.data ?? []) as FiberPiece[];
    },
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return pieces;
    return pieces.filter((p) => p.name.toLowerCase().includes(q));
  }, [pieces, search]);

  const totalMeters = pieces.reduce((s, p) => s + (Number(p.remainingLength) || 0), 0);
  const stockValue = pieces.reduce(
    (s, p) => s + (Number(p.remainingLength) || 0) * (Number(p.pricePerMeter) || 0),
    0,
  );

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['fiber-pieces'] });
  };

  // ---- Add / Edit -----------------------------------------------------------
  const openAdd = () => {
    setEditing(null);
    setName('');
    setLength('');
    setPrice('');
    setFormOpen(true);
  };

  const openEdit = (p: FiberPiece) => {
    setEditing(p);
    setName(p.name);
    setLength(String(p.totalLength));
    setPrice(String(p.pricePerMeter));
    setFormOpen(true);
  };

  const lengthNum = Number(length);
  const priceNum = Number(price);
  const soldOfEditing = editing ? Math.max(0, editing.totalLength - editing.remainingLength) : 0;
  const formError = !name.trim()
    ? 'Enter the fiber name.'
    : !Number.isInteger(lengthNum) || lengthNum < 1
      ? 'Length must be a whole number of meters (at least 1).'
      : editing && lengthNum < soldOfEditing
        ? `Length cannot be less than the ${soldOfEditing} m already sold.`
        : price === '' || Number.isNaN(priceNum) || priceNum < 0
          ? 'Enter the price per meter.'
          : '';

  const savePiece = async () => {
    if (formError) return;
    setSaving(true);
    try {
      const body = { name: name.trim(), totalLength: lengthNum, pricePerMeter: priceNum };
      if (editing) {
        await api.put(`/fiber-pieces/${editing.id}`, body);
        toast({ title: 'Updated', description: `${body.name} has been updated.` });
      } else {
        await api.post('/fiber-pieces', body);
        toast({ title: 'Added', description: `${body.name} (${body.totalLength} m) has been added.` });
      }
      setFormOpen(false);
      await refresh();
    } catch (err) {
      toast({ variant: 'destructive', title: 'Error', description: errorMessage(err, 'Could not save the fiber piece.') });
    } finally {
      setSaving(false);
    }
  };

  // ---- Sell -----------------------------------------------------------------
  const openSell = (p: FiberPiece) => {
    setSelling(p);
    setSellLength('');
  };

  const sellNum = Number(sellLength);
  const sellTotal = selling ? (Number.isFinite(sellNum) ? sellNum : 0) * (Number(selling.pricePerMeter) || 0) : 0;
  const sellError = !selling
    ? ''
    : sellLength === ''
      ? ''
      : !Number.isInteger(sellNum) || sellNum < 1
        ? 'Length must be a whole number of meters (at least 1).'
        : sellNum > selling.remainingLength
          ? `Only ${selling.remainingLength} m is left.`
          : '';

  const sellPiece = async () => {
    if (!selling || sellLength === '' || sellError) return;
    setSellBusy(true);
    try {
      await api.post(`/fiber-pieces/${selling.id}/sell`, { length: sellNum });
      toast({
        title: 'Sold',
        description: `${sellNum} m of ${selling.name} sold for PKR ${money(sellTotal)}. The sale is on the Sales page.`,
      });
      setSelling(null);
      await refresh();
      // The Sales page and POS stock lists read these.
      await queryClient.invalidateQueries({ queryKey: ['pos/sales'] });
    } catch (err) {
      toast({ variant: 'destructive', title: 'Error', description: errorMessage(err, 'Could not complete the sale.') });
    } finally {
      setSellBusy(false);
    }
  };

  // ---- Delete ---------------------------------------------------------------
  const deletePiece = async () => {
    if (!deleting) return;
    try {
      await api.delete(`/fiber-pieces/${deleting.id}`);
      toast({ title: 'Deleted', description: `${deleting.name} has been deleted.` });
      setDeleting(null);
      await refresh();
    } catch (err) {
      toast({ variant: 'destructive', title: 'Error', description: errorMessage(err, 'Could not delete the fiber piece.') });
    }
  };

  if (isLoading) {
    return (
      <div className="flex h-[50vh] items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
          <p className="text-sm text-muted-foreground animate-pulse">Loading fiber pieces...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center gap-3">
        <div className="rounded-lg bg-gradient-to-br from-teal-500 to-cyan-600 p-2.5 text-white shadow-sm">
          <Ruler className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Fiber Pieces</h1>
          <p className="text-sm text-muted-foreground">Keep fiber by length and sell it by the meter.</p>
        </div>
      </div>

      <div className="h-0.5 bg-gradient-to-r from-teal-500/50 via-cyan-500/30 to-transparent" />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard icon={<Ruler className="h-5 w-5" />} gradient="from-teal-500 to-cyan-600" label="Total Pieces" value={String(pieces.length)} />
        <StatCard
          icon={<Scissors className="h-5 w-5" />}
          gradient="from-emerald-500 to-green-600"
          label="Meters in Stock"
          value={`${totalMeters.toLocaleString()} m`}
          valueClass="text-emerald-600 dark:text-emerald-400"
        />
        <StatCard
          icon={<Wallet className="h-5 w-5" />}
          gradient="from-amber-500 to-orange-600"
          label="Stock Value (PKR)"
          value={money(stockValue)}
          valueClass="text-amber-600 dark:text-amber-400"
        />
      </div>

      <Card className="transition-all duration-300 hover:shadow-md">
        <CardContent className="p-0">
          <div className="flex flex-col gap-3 border-b p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative w-full sm:max-w-sm">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by fiber name..."
                className="pl-9"
              />
            </div>
            {canCreate && (
              <Button
                onClick={openAdd}
                className="bg-gradient-to-r from-teal-500 to-cyan-600 text-white shadow-sm transition-all duration-300 hover:from-teal-600 hover:to-cyan-700 hover:shadow-md"
              >
                <Plus className="mr-2 h-4 w-4" />
                Add Piece
              </Button>
            )}
          </div>

          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-12">#</TableHead>
                  <TableHead>Fiber Name</TableHead>
                  <TableHead className="text-right">Total Length</TableHead>
                  <TableHead className="min-w-[180px]">Remaining</TableHead>
                  <TableHead className="text-right">Price / m</TableHead>
                  <TableHead className="text-right">Stock Value</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="py-12 text-center text-muted-foreground">
                      {pieces.length === 0
                        ? 'No fiber pieces yet. Click "Add Piece" to add one.'
                        : 'No fiber pieces match your search.'}
                    </TableCell>
                  </TableRow>
                ) : (
                  filtered.map((p, i) => {
                    const pct = p.totalLength > 0 ? Math.round((p.remainingLength / p.totalLength) * 100) : 0;
                    const out = p.remainingLength <= 0;
                    return (
                      <TableRow key={p.id}>
                        <TableCell className="text-muted-foreground">{i + 1}</TableCell>
                        <TableCell className="font-medium">{p.name}</TableCell>
                        <TableCell className="text-right">{p.totalLength.toLocaleString()} m</TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                              <div
                                className={`h-full rounded-full ${out ? 'bg-red-500' : pct < 20 ? 'bg-amber-500' : 'bg-emerald-500'}`}
                                style={{ width: `${Math.max(0, Math.min(100, pct))}%` }}
                              />
                            </div>
                            <span className={`whitespace-nowrap text-sm font-semibold ${out ? 'text-red-600' : ''}`}>
                              {out ? 'Sold out' : `${p.remainingLength.toLocaleString()} m`}
                            </span>
                          </div>
                        </TableCell>
                        <TableCell className="text-right">PKR {money(p.pricePerMeter)}</TableCell>
                        <TableCell className="text-right">PKR {money(p.remainingLength * p.pricePerMeter)}</TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-2">
                            {canUpdate && (
                              <Button
                                size="sm"
                                onClick={() => openSell(p)}
                                disabled={out}
                                className="bg-gradient-to-r from-emerald-500 to-green-600 text-white hover:from-emerald-600 hover:to-green-700"
                              >
                                <ShoppingCart className="mr-1 h-4 w-4" />
                                Sell
                              </Button>
                            )}
                            {canUpdate && (
                              <Button size="sm" variant="outline" onClick={() => openEdit(p)} aria-label={`Edit ${p.name}`}>
                                <Pencil className="h-4 w-4" />
                              </Button>
                            )}
                            {canDelete && (
                              <Button
                                size="sm"
                                variant="outline"
                                className="text-red-600 hover:text-red-700"
                                onClick={() => setDeleting(p)}
                                aria-label={`Delete ${p.name}`}
                              >
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {/* Add / Edit piece */}
      <Dialog open={formOpen} onOpenChange={(o) => !saving && setFormOpen(o)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{editing ? 'Edit Fiber Piece' : 'Add Fiber Piece'}</DialogTitle>
            <DialogDescription>
              {editing
                ? `Already sold: ${soldOfEditing} m. Remaining will be the new length minus what is sold.`
                : 'Enter the fiber name, its length and the price per meter.'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="fp-name">Fiber Name</Label>
              <Input id="fp-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. 2 Core Drop Cable" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="fp-length">Length (m)</Label>
                <Input id="fp-length" type="number" min={1} step={1} value={length} onChange={(e) => setLength(e.target.value)} placeholder="500" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="fp-price">Price per meter (PKR)</Label>
                <Input id="fp-price" type="number" min={0} step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="25" />
              </div>
            </div>
            {(name || length || price) && formError && <p className="text-sm text-red-600">{formError}</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setFormOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button
              onClick={savePiece}
              disabled={saving || !!formError}
              className="bg-gradient-to-r from-teal-500 to-cyan-600 text-white hover:from-teal-600 hover:to-cyan-700"
            >
              {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {editing ? 'Save' : 'Add'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Sell */}
      <Dialog open={!!selling} onOpenChange={(o) => !sellBusy && !o && setSelling(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Sell Fiber</DialogTitle>
            <DialogDescription>
              {selling ? `${selling.name} · ${selling.remainingLength.toLocaleString()} m available · PKR ${money(selling.pricePerMeter)} per meter` : ''}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="fp-sell-length">Length (m)</Label>
              <Input
                id="fp-sell-length"
                type="number"
                min={1}
                step={1}
                max={selling?.remainingLength}
                value={sellLength}
                onChange={(e) => setSellLength(e.target.value)}
                placeholder="e.g. 50"
                autoFocus
              />
              {sellError && <p className="text-sm text-red-600">{sellError}</p>}
            </div>
            <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 dark:border-emerald-900 dark:bg-emerald-950/40">
              <span className="text-sm text-muted-foreground">
                Total{sellLength && !sellError ? ` (${sellNum} m x PKR ${money(selling?.pricePerMeter ?? 0)})` : ''}
              </span>
              <span className="text-xl font-bold text-emerald-700 dark:text-emerald-400">
                PKR {money(sellError ? 0 : sellTotal)}
              </span>
            </div>
            <p className="text-xs text-muted-foreground">Recorded as a walk-in cash sale on the Sales page.</p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSelling(null)} disabled={sellBusy}>
              Cancel
            </Button>
            <Button
              onClick={sellPiece}
              disabled={sellBusy || sellLength === '' || !!sellError}
              className="bg-gradient-to-r from-emerald-500 to-green-600 text-white hover:from-emerald-600 hover:to-green-700"
            >
              {sellBusy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Sell
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete */}
      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete fiber piece?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleting ? `"${deleting.name}" will be removed. Sales already made from it stay on the Sales page.` : ''}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={deletePiece} className="bg-red-600 text-white hover:bg-red-700">
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function StatCard({
  icon,
  gradient,
  label,
  value,
  valueClass = '',
}: {
  icon: React.ReactNode;
  gradient: string;
  label: string;
  value: string;
  valueClass?: string;
}) {
  return (
    <div className="group rounded-xl border bg-card p-4 transition-all duration-300 hover:-translate-y-0.5 hover:shadow-lg">
      <div className="flex items-center gap-3">
        <div className={`rounded-lg bg-gradient-to-br ${gradient} p-2.5 text-white shadow-sm transition-all duration-300 group-hover:scale-110 group-hover:shadow-md`}>
          {icon}
        </div>
        <div>
          <p className="text-xs font-medium text-muted-foreground">{label}</p>
          <p className={`text-2xl font-bold ${valueClass}`}>{value}</p>
        </div>
      </div>
    </div>
  );
}
