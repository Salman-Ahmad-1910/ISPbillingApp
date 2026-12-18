'use client';

import { useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Loader2, Printer, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { useCompany } from '@/context/company-context';
import api from '@/lib/api';
import type { SalarySlip, Staff } from '@/lib/types';

interface SalarySlipDialogProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    paymentId: string | null;
    /** Staff list from the salary page, for father name / designation / department. */
    staff: Staff[];
}

const formatPKR = (value: number) => 'PKR ' + new Intl.NumberFormat('en-US').format(value || 0);

const formatDate = (value?: string) => {
    if (!value) return '—';
    const d = new Date(value.length === 10 ? value + 'T00:00:00' : value);
    if (isNaN(d.getTime())) return value;
    return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};

const PRINT_CLASS = 'print-salary-slip';

export function SalarySlipDialog({ open, onOpenChange, paymentId, staff }: SalarySlipDialogProps) {
    const { companyId, companies } = useCompany();

    const { data: slip, isLoading, isError } = useQuery({
        queryKey: ['hr/salary-slip', companyId, paymentId],
        queryFn: async () => {
            const res = await api.get(`/hr/salary-slip/${paymentId}`, { params: { companyId } });
            return res.data.data as SalarySlip;
        },
        enabled: open && !!paymentId && !!companyId,
    });

    // Print only the slip, not the page behind the dialog.
    useEffect(() => {
        if (!open) return;
        const style = document.createElement('style');
        style.textContent = `
            @media print {
                body * { visibility: hidden; }
                .${PRINT_CLASS}, .${PRINT_CLASS} * { visibility: visible; }
                .${PRINT_CLASS} { position: absolute !important; left: 0; top: 0; width: 100%; padding: 0 !important; }
                .no-print { display: none !important; }
                body { margin: 0 !important; background: white !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
                html, body { overflow: hidden !important; }
                @page { size: A4; margin: 12mm; }
                * { box-shadow: none !important; }
            }
        `;
        document.head.appendChild(style);
        return () => {
            if (document.head.contains(style)) document.head.removeChild(style);
        };
    }, [open]);

    const company = useMemo(
        () => ((companies as any[]) || []).find((c: any) => c.id === companyId),
        [companies, companyId]
    );
    const logoUrl = company?.logo ? `${api?.defaults?.baseURL || ''}/uploads/company_images/${company.id}` : null;
    const stampUrl = company?.stamp ? `${api?.defaults?.baseURL || ''}/uploads/company_stamps/${company.id}` : null;

    const payment = slip?.payment;
    const member = useMemo(() => staff.find((s) => s.id === payment?.staffId), [staff, payment?.staffId]);

    const basicPay = payment ? payment.basicPay || payment.salary || 0 : 0;
    const leaveAllow = payment?.leaveAllow || 0;
    const otherAllowance = payment?.otherAllowance || 0;
    const grossPay = basicPay + leaveAllow + otherAllowance;
    const otherDeduction = payment?.deduction || 0;
    const advanceDeduction = payment?.advanceDeduction || 0;
    const totalDeduction = otherDeduction + advanceDeduction;

    const cell = 'border border-gray-300 px-3 py-2';

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-w-3xl max-h-[95vh] overflow-y-auto p-0 gap-0">
                <DialogTitle className="sr-only">Salary Slip</DialogTitle>
                <div className="no-print sticky top-0 z-10 flex items-center justify-between border-b bg-white px-6 py-3">
                    <h2 className="text-base font-semibold">Salary Slip - Print Preview</h2>
                    <div className="flex gap-2">
                        <Button size="sm" onClick={() => window.print()} disabled={!payment}>
                            <Printer className="mr-1.5 h-3.5 w-3.5" /> Print
                        </Button>
                        <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
                            <X className="mr-1.5 h-3.5 w-3.5" /> Close
                        </Button>
                    </div>
                </div>

                {isLoading ? (
                    <div className="flex items-center justify-center gap-2 p-16 text-muted-foreground">
                        <Loader2 className="h-5 w-5 animate-spin" /> Loading salary slip...
                    </div>
                ) : isError || !payment ? (
                    <p className="p-10 text-center text-rose-600">Could not load the salary slip.</p>
                ) : (
                    <div className={`${PRINT_CLASS} bg-white p-8 font-sans text-gray-900`}>
                        {/* Company header */}
                        <header className="mb-6 flex items-start justify-between border-b-2 border-emerald-600 pb-5">
                            <div className="flex items-start gap-4">
                                {logoUrl && (
                                    <img
                                        src={logoUrl}
                                        alt="Company Logo"
                                        className="h-14 w-14 object-contain"
                                        onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
                                    />
                                )}
                                <div>
                                    <h1 className="text-2xl font-bold">{company?.name || 'Company Name'}</h1>
                                    {company?.address && <p className="mt-1 text-sm text-gray-500">{company.address}</p>}
                                    {company?.contact1 && <p className="text-sm text-gray-500">Phone: {company.contact1}</p>}
                                </div>
                            </div>
                            <div className="text-right">
                                <h2 className="text-2xl font-extrabold tracking-wider text-emerald-600">SALARY SLIP</h2>
                                <p className="mt-1 text-sm font-semibold">{payment.month} {payment.year}</p>
                                <p className="text-xs text-gray-500">Paid on {formatDate(payment.paidAt)}</p>
                            </div>
                        </header>

                        {/* Staff details */}
                        <div className="mb-6 grid grid-cols-2 gap-x-8 gap-y-1 text-sm">
                            <p><span className="text-gray-500">Name:</span> <span className="font-semibold">{payment.staffName}</span></p>
                            <p><span className="text-gray-500">Designation:</span> {member?.designation || '—'}</p>
                            <p><span className="text-gray-500">Father Name:</span> {member?.fatherName || '—'}</p>
                            <p><span className="text-gray-500">Department:</span> {member?.department || '—'}</p>
                            <p><span className="text-gray-500">Payment Mode:</span> <span className="capitalize">{payment.paymentMode || 'cash'}</span></p>
                        </div>

                        {/* Earnings and deductions */}
                        <div className="mb-6 grid grid-cols-2 gap-6">
                            <table className="w-full border-collapse text-sm">
                                <thead>
                                    <tr className="bg-emerald-600 text-white">
                                        <th className={`${cell} text-left`} colSpan={2}>Earnings</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    <tr><td className={cell}>Basic Salary</td><td className={`${cell} text-right`}>{formatPKR(basicPay)}</td></tr>
                                    <tr><td className={cell}>Leave Allowance</td><td className={`${cell} text-right`}>{formatPKR(leaveAllow)}</td></tr>
                                    <tr><td className={cell}>Other Allowance</td><td className={`${cell} text-right`}>{formatPKR(otherAllowance)}</td></tr>
                                    <tr className="bg-gray-50 font-semibold"><td className={cell}>Total Salary</td><td className={`${cell} text-right`}>{formatPKR(grossPay)}</td></tr>
                                </tbody>
                            </table>

                            <table className="w-full border-collapse text-sm">
                                <thead>
                                    <tr className="bg-rose-600 text-white">
                                        <th className={`${cell} text-left`} colSpan={2}>Deductions</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    <tr><td className={cell}>Advances</td><td className={`${cell} text-right`}>{formatPKR(advanceDeduction)}</td></tr>
                                    <tr><td className={cell}>Other Deduction</td><td className={`${cell} text-right`}>{formatPKR(otherDeduction)}</td></tr>
                                    <tr><td className={cell}>&nbsp;</td><td className={cell}></td></tr>
                                    <tr className="bg-gray-50 font-semibold"><td className={cell}>Total Deduction</td><td className={`${cell} text-right`}>{formatPKR(totalDeduction)}</td></tr>
                                </tbody>
                            </table>
                        </div>

                        {/* Advance details */}
                        <h3 className="mb-2 text-sm font-semibold">Advance Details</h3>
                        <table className="mb-6 w-full border-collapse text-sm">
                            <thead>
                                <tr className="bg-gray-100">
                                    <th className={`${cell} w-10 text-left`}>#</th>
                                    <th className={`${cell} text-left`}>Date</th>
                                    <th className={`${cell} text-left`}>Description</th>
                                    <th className={`${cell} text-right`}>Amount</th>
                                </tr>
                            </thead>
                            <tbody>
                                {slip.advances.length === 0 ? (
                                    <tr><td colSpan={4} className={`${cell} text-center text-gray-500`}>No advances deducted from this salary.</td></tr>
                                ) : (
                                    <>
                                        {slip.advances.map((a, i) => (
                                            <tr key={a.id}>
                                                <td className={`${cell} text-gray-500`}>{i + 1}</td>
                                                <td className={cell}>{formatDate(a.date)}</td>
                                                <td className={cell}>{a.description || 'Advance'}</td>
                                                <td className={`${cell} text-right`}>{formatPKR(a.amount)}</td>
                                            </tr>
                                        ))}
                                        {slip.returns.map((r) => (
                                            <tr key={r.id} className="text-emerald-700">
                                                <td className={cell}></td>
                                                <td className={cell}>{formatDate(r.date)}</td>
                                                <td className={cell}>Returned in cash{r.description ? `: ${r.description}` : ''}</td>
                                                <td className={`${cell} text-right`}>− {formatPKR(r.amount)}</td>
                                            </tr>
                                        ))}
                                        <tr className="bg-gray-50 font-semibold">
                                            <td className={cell} colSpan={3}>Total Advance Deducted</td>
                                            <td className={`${cell} text-right`}>{formatPKR(advanceDeduction)}</td>
                                        </tr>
                                    </>
                                )}
                            </tbody>
                        </table>

                        {/* Net pay */}
                        <div className="mb-10 flex items-center justify-between rounded-md border-2 border-emerald-600 px-4 py-3">
                            <span className="text-sm text-gray-600">
                                {formatPKR(grossPay)} − {formatPKR(totalDeduction)}
                            </span>
                            <span className="text-lg font-bold">
                                Net Pay: <span className={payment.netPay < 0 ? 'text-rose-600' : 'text-emerald-700'}>{formatPKR(payment.netPay)}</span>
                            </span>
                        </div>

                        <footer className="flex items-end justify-between border-t border-gray-300 pt-6">
                            <div className="text-center">
                                <div className="mb-1 w-48 border-b border-gray-900"></div>
                                <p className="text-xs text-gray-500">Employee Signature</p>
                            </div>
                            <div className="text-center">
                                {stampUrl ? (
                                    <img
                                        src={stampUrl}
                                        alt="Company Stamp"
                                        className="mb-1 max-h-20 max-w-48 object-contain"
                                        onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
                                    />
                                ) : (
                                    <div className="mb-1 w-48 border-b border-gray-900"></div>
                                )}
                                <p className="text-xs text-gray-500">Authorized Signature</p>
                            </div>
                        </footer>
                        <p className="mt-6 text-center text-xs text-gray-400">This is a computer-generated salary slip.</p>
                    </div>
                )}
            </DialogContent>
        </Dialog>
    );
}
