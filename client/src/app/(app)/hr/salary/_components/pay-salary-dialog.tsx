'use client';

import { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { AlertTriangle, HandCoins, Loader2, Wallet } from 'lucide-react';
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogFooter,
} from '@/components/ui/dialog';
import type { SalaryAdvanceSummary, SalarySlip, Staff } from '@/lib/types';
import { useCompany } from '@/context/company-context';
import { useToast } from '@/hooks/use-toast';
import api from '@/lib/api';
import { useQuery, useQueryClient } from '@tanstack/react-query';

interface PaySalaryDialogProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    staff: Staff | null;
    month: string;
    year: number;
    /** Called with the new salary payment id, e.g. to open its slip. */
    onPaid?: (paymentId: string) => void;
}

const formatPKR = (value: number) => 'PKR ' + new Intl.NumberFormat('en-US').format(value || 0);

const formatDate = (value?: string) => {
    if (!value) return '—';
    const d = new Date(value.length === 10 ? value + 'T00:00:00' : value);
    if (isNaN(d.getTime())) return value;
    return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};

export function PaySalaryDialog({ open, onOpenChange, staff, month, year, onPaid }: PaySalaryDialogProps) {
    const { companyId } = useCompany();
    const { toast } = useToast();
    const queryClient = useQueryClient();

    const [otherAllowance, setOtherAllowance] = useState('');
    const [deduction, setDeduction] = useState('');
    const [isPaying, setIsPaying] = useState(false);

    useEffect(() => {
        if (open) {
            setOtherAllowance('');
            setDeduction('');
        }
    }, [open]);

    // Every advance this staff member took that no salary has deducted yet.
    const { data: advanceSummary, isLoading: isLoadingAdvances, isError: advancesError } = useQuery({
        queryKey: ['hr/salary-advances', companyId, staff?.id],
        queryFn: async () => {
            const res = await api.get('/hr/salary-advances', { params: { staffId: staff!.id, companyId } });
            return res.data.data as SalaryAdvanceSummary;
        },
        enabled: open && !!staff?.id && !!companyId,
        staleTime: 0,
    });

    const salary = staff?.salary || 0;
    const basicPay = staff?.basicPay || salary;
    const leaveAllow = staff?.leaveAllow || 0;
    const advanceDeduction = advanceSummary?.deduction || 0;
    const advances = advanceSummary?.advances ?? [];
    const returns = advanceSummary?.returns ?? [];

    const grossPay = basicPay + leaveAllow + (Number(otherAllowance) || 0);
    const netPay = useMemo(
        () => grossPay - (Number(deduction) || 0) - advanceDeduction,
        [grossPay, deduction, advanceDeduction]
    );

    const handlePay = async () => {
        if (!staff || !companyId) return;
        setIsPaying(true);
        try {
            const res = await api.post('/hr/salary-pay', {
                staffId: staff.id,
                month,
                year,
                otherAllowance: Number(otherAllowance) || 0,
                deduction: Number(deduction) || 0,
            });
            const slip = res.data?.data as SalarySlip | undefined;
            const paidAdvance = slip?.deduction || 0;
            toast({
                title: 'Success',
                description:
                    `${staff.name}'s salary for ${month} ${year} has been paid.` +
                    (paidAdvance > 0 ? ` ${formatPKR(paidAdvance)} advance deducted.` : ''),
            });
            queryClient.invalidateQueries({ queryKey: ['hr/salary', companyId] });
            queryClient.invalidateQueries({ queryKey: ['hr/advances', companyId] });
            queryClient.invalidateQueries({ queryKey: ['hr/salary-advances', companyId] });
            onOpenChange(false);
            if (slip?.payment?.id) onPaid?.(slip.payment.id);
        } catch (error: any) {
            console.error('Pay salary error:', error);
            toast({
                variant: 'destructive',
                title: 'Error',
                description:
                    error.response?.data?.message ||
                    error.response?.data?.error ||
                    (typeof error.response?.data === 'string' ? error.response.data : '') ||
                    'Failed to pay salary',
            });
        } finally {
            setIsPaying(false);
        }
    };

    const rowCls = 'flex h-10 w-full items-center rounded-md border border-input bg-muted px-3 py-2 text-sm';

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-w-lg max-h-[92vh] overflow-y-auto rounded-xl shadow-lg">
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-2">
                        <div className="p-1.5 rounded-lg bg-gradient-to-br from-blue-500 to-blue-600 text-white shadow-sm">
                            <Wallet className="h-4 w-4" />
                        </div>
                        Pay Salary
                    </DialogTitle>
                </DialogHeader>

                {staff && (
                    <div className="space-y-4">
                        <div className="rounded-lg border bg-muted/40 p-3 text-sm">
                            <div className="flex items-center justify-between">
                                <span className="font-semibold">{staff.name}</span>
                                <span className="text-muted-foreground">{month} {year}</span>
                            </div>
                            {staff.fatherName && (
                                <p className="mt-0.5 text-xs text-muted-foreground">Father Name: {staff.fatherName}</p>
                            )}
                            <p className="mt-0.5 text-xs text-muted-foreground">Department: {staff.department}</p>
                        </div>

                        <div className="grid grid-cols-2 gap-4">
                            <div className="space-y-2">
                                <Label>Salary</Label>
                                <div className={rowCls}>PKR {basicPay.toLocaleString()}</div>
                            </div>
                            <div className="space-y-2">
                                <Label>Leave Allowance</Label>
                                <div className={rowCls}>PKR {leaveAllow.toLocaleString()}</div>
                            </div>
                            <div className="space-y-2">
                                <Label>Other Allowance</Label>
                                <Input
                                    type="number"
                                    min={0}
                                    placeholder="0"
                                    value={otherAllowance}
                                    onChange={(e) => setOtherAllowance(e.target.value)}
                                />
                            </div>
                            <div className="space-y-2">
                                <Label>Other Deduction</Label>
                                <Input
                                    type="number"
                                    min={0}
                                    placeholder="0"
                                    value={deduction}
                                    onChange={(e) => setDeduction(e.target.value)}
                                />
                            </div>
                        </div>

                        {/* Advances deducted automatically */}
                        <div className="rounded-lg border">
                            <div className="flex items-center justify-between border-b bg-amber-50 px-3 py-2">
                                <span className="flex items-center gap-2 text-sm font-semibold text-amber-800">
                                    <HandCoins className="h-4 w-4" /> Advances to Deduct
                                </span>
                                <span className="text-sm font-bold text-amber-800">
                                    {isLoadingAdvances ? '…' : formatPKR(advanceDeduction)}
                                </span>
                            </div>
                            {isLoadingAdvances ? (
                                <div className="flex items-center justify-center gap-2 p-4 text-sm text-muted-foreground">
                                    <Loader2 className="h-4 w-4 animate-spin" /> Loading advances...
                                </div>
                            ) : advancesError ? (
                                <p className="p-3 text-sm text-rose-600">Could not load advances. Close and try again.</p>
                            ) : advances.length === 0 ? (
                                <p className="p-3 text-sm text-muted-foreground">No pending advances for this staff member.</p>
                            ) : (
                                <table className="w-full text-sm">
                                    <tbody>
                                        {advances.map((a) => (
                                            <tr key={a.id} className="border-b last:border-0">
                                                <td className="px-3 py-1.5 text-muted-foreground whitespace-nowrap">{formatDate(a.date)}</td>
                                                <td className="px-3 py-1.5">{a.description || 'Advance'}</td>
                                                <td className="px-3 py-1.5 text-right font-medium">{formatPKR(a.amount)}</td>
                                            </tr>
                                        ))}
                                        {returns.map((r) => (
                                            <tr key={r.id} className="border-b last:border-0 text-emerald-700">
                                                <td className="px-3 py-1.5 whitespace-nowrap">{formatDate(r.date)}</td>
                                                <td className="px-3 py-1.5">Returned: {r.description || 'cash'}</td>
                                                <td className="px-3 py-1.5 text-right font-medium">− {formatPKR(r.amount)}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            )}
                        </div>

                        {netPay < 0 && (
                            <div className="flex items-start gap-2 rounded-md border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-700">
                                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                                Advances are more than this month&apos;s pay, so net pay is negative.
                            </div>
                        )}

                        <div className="flex items-center justify-between rounded-lg bg-gradient-to-r from-emerald-500 to-green-600 px-4 py-3 text-white">
                            <span className="text-sm font-medium">Net Pay</span>
                            <span className="text-lg font-bold">{formatPKR(netPay)}</span>
                        </div>
                    </div>
                )}

                <DialogFooter>
                    <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isPaying}>
                        Cancel
                    </Button>
                    <Button
                        onClick={handlePay}
                        disabled={isPaying || !staff || isLoadingAdvances || advancesError}
                        className="bg-gradient-to-r from-emerald-500 to-green-600 text-white shadow-sm hover:from-emerald-600 hover:to-green-700"
                    >
                        {isPaying && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                        {isPaying ? 'Paying...' : 'Confirm Payment'}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
