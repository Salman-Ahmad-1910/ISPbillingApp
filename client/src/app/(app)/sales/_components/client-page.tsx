'use client';

// OLD: import { useState, useEffect, useMemo } from 'react';
import { useState, useEffect } from 'react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { useCompany } from '@/context/company-context';
import api from '@/lib/api';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog';
import {
  Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription,
} from '@/components/ui/sheet';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useToast } from '@/hooks/use-toast';
import { useCrudPermissions } from '@/hooks/usePermissions';
import { SALES_PERMISSION } from '@/lib/permission-pages';
import { useQueryClient } from '@tanstack/react-query';
import { Printer, Loader2, RotateCcw, FileSpreadsheet, FileDown } from 'lucide-react';
import { printSaleReceipt, type SaleReceiptData } from './sale-receipt';
import { exportToExcel, printTableReport, fmtPKR, type ExportColumn } from '@/components/shared/table-export';
import { getColumns } from './columns';
import { DataTable } from './data-table';
import { SerialEntriesTable, parseSerialNumbers } from '@/components/shared/serial-entries';
import { CollectionPagination } from '@/components/shared/collection-pagination';
import type { Company } from '@/lib/types';
import { DeleteAlertDialog } from '@/components/shared/delete-alert-dialog';
import { ActionFeedbackDialog } from '@/components/shared/action-feedback-dialog';
import { ReplaceSaleDialog } from './replace-sale-dialog';
import { ReturnItemsDialog, SaleItemsTable, SaleReturnInvoice, canReturnItems } from './sale-returns';
import { FiberReturnDialog } from './fiber-return-dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

interface Sale {
  id: string;
  subscriberId: string;
  subscriberName: string;
  totalAmount: number;
  taxAmount: number;
  discount?: number;
  paymentMethod: string;
  status?: string;
  date: string;
  companyId: string;
  isInstallment?: boolean;
  installmentPlanId?: string;
  saleType?: string;
  paidAmount?: number;
  paymentStatus?: string;
  promisePayment?: boolean;
  // Same shape as in columns.tsx (filled for promise sales by the backend).
  promiseInfo?: {
    promiseId: string;
    pendingAmount: number;
    paidAmount: number;
    collectedAmount: number;
    remainingAmount: number;
    promiseDate?: string;
    status?: string;
    description?: string;
  } | null;
  /** Amount taken off by partial returns. */
  returnedAmount?: number;
  items: {
    id: string;
    saleId: string;
    productId: string;
    productName: string;
    quantity: number;
    price: number;
    originalPrice?: number;
    saleTax?: number;
    wthTax?: number;
    serialNumber?: string;
    model?: string;
    taxPercent?: number;
  }[];
}

interface InstallmentInfo {
  id: string;
  planName: string;
  totalInstallments: number;
  paidInstallments: number;
  nextInstallment: number;
  installmentAmount: number;
  totalAmount: number;
  status: string;
  subscriberName?: string;
  saleId?: string;
}

// OLD props (before backend pagination):
// interface ClientPageProps {
//   data: Sale[];
//   filters: SaleFilters;
//   onFiltersChange: (filters: SaleFilters) => void;
// }

interface ClientPageProps {
  /** Rows of the current page, already filtered and paged by the backend. */
  data: Sale[];
  /** Total number of sales matching the filters (all pages). */
  total: number;
  /** True while a new page / search result is being fetched. */
  isFetching?: boolean;
  /** Backend filter params (without paging) used for the full Excel export. */
  exportParams: Record<string, string>;
  filters: SaleFilters;
  onFiltersChange: (filters: SaleFilters) => void;
  pageSize: string;
  setPageSize: (v: string) => void;
  currentPage: number;
  setCurrentPage: (n: number) => void;
}

export interface SaleFilters {
  fromDate: string;
  toDate: string;
  salesType: 'all' | 'good' | 'bad' | 'replaced';
  paymentType: 'all' | 'normal' | 'installment' | 'promise' | 'hold';
  serviceType: 'all' | 'pos' | 'fiber_jointing';
  fiberPaymentStatus: 'all' | 'paid' | 'partial' | 'promise' | 'unpaid';
  search: string;
}

const fmtPKR = (n: number) => new Intl.NumberFormat('en-US').format(Number(n) || 0);

export function ClientPage({
  data,
  total,
  isFetching = false,
  exportParams,
  filters,
  onFiltersChange,
  pageSize,
  setPageSize,
  currentPage,
  setCurrentPage,
}: ClientPageProps) {
  const { companies } = useCompany();
  const { companyId } = useCompany();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { canUpdate, canDelete } = useCrudPermissions(SALES_PERMISSION);

  const company: Company | undefined = companies.find(c => c.id === companyId);

  const [viewSale, setViewSale] = useState<Sale | null>(null);
  const [selectedSale, setSelectedSale] = useState<Sale | null>(null);
  const [isPrintOpen, setIsPrintOpen] = useState(false);

  const [isAddingToCollection, setIsAddingToCollection] = useState(false);
  const [viewSaleInstallment, setViewSaleInstallment] = useState<InstallmentInfo | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);
  const [returnTarget, setReturnTarget] = useState<Sale | null>(null);
  // Entry whose items are being returned (item-by-item return popup).
  const [returnItemsTarget, setReturnItemsTarget] = useState<Sale | null>(null);
  // Fiber Pieces sale being returned by length.
  const [fiberReturnTarget, setFiberReturnTarget] = useState<Sale | null>(null);
  // Side panel tab: the sold invoice or what was returned.
  const [viewTab, setViewTab] = useState<'sold' | 'returns'>('sold');
  const [isReturning, setIsReturning] = useState(false);
  const [replaceTarget, setReplaceTarget] = useState<Sale | null>(null);
  // OLD: paging state lived here; it is now owned by the parent page.
  // const [pageSize, setPageSize] = useState<string>('10');
  // const [currentPage, setCurrentPage] = useState<number>(1);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error' | 'info';
    title: string;
    message: string;
  } | null>(null);

  useEffect(() => {
    if (!viewSale?.isInstallment || !viewSale?.subscriberId || !companyId) {
      setViewSaleInstallment(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await api.get(`/pos/installment/${viewSale.subscriberId}?companyId=${companyId}&saleId=${viewSale.id}`);
        const payload = res.data?.data || res.data;
        const instData = payload?.installment || payload;
        if (!cancelled && instData && instData.id) {
          setViewSaleInstallment({
            id: instData.id,
            planName: instData.planName,
            totalInstallments: instData.totalInstallments,
            paidInstallments: instData.paidInstallments,
            nextInstallment: instData.nextInstallment,
            installmentAmount: instData.installmentAmount,
            totalAmount: instData.totalAmount,
            status: instData.status,
            subscriberName: instData.subscriberName,
            saleId: instData.saleId,
          });
        }
      } catch {
        if (!cancelled) setViewSaleInstallment(null);
      }
    })();
    return () => { cancelled = true; };
  }, [viewSale?.id, viewSale?.isInstallment, viewSale?.subscriberId, companyId]);

  const toReceipt = (s: Sale): SaleReceiptData => ({
    id: s.id,
    invoiceNumber: pageOffset + data.indexOf(s) + 1,
    subscriberName: s.subscriberName,
    totalAmount: Number(s.totalAmount) || 0,
    taxAmount: Number(s.taxAmount) || 0,
    discount: Number(s.discount) || 0,
    paymentMethod: s.paymentMethod,
    date: s.date,
    isInstallment: s.isInstallment,
    items: (s.items || []).map(i => ({
      productName: i.productName,
      quantity: i.quantity,
      price: Number(i.price) || 0,
      saleTax: Number(i.saleTax) || 0,
      wthTax: Number(i.wthTax) || 0,
      serialNumber: i.serialNumber || '',
      model: i.model || '',
    })),
  });

  const handleRowClick = (sale: Sale) => {
    setViewTab('sold');
    setViewSale(sale);
  };

  const handlePrint = async (size: 'a4' | 'thermal') => {
    if (!selectedSale) return;
    const receipt = toReceipt(selectedSale);
    if (selectedSale.isInstallment && selectedSale.subscriberId && companyId) {
      try {
        const res = await api.get(`/pos/installment/${selectedSale.subscriberId}?companyId=${companyId}&saleId=${selectedSale.id}`);
        const payload = res.data?.data || res.data;
        const i = payload?.installment || payload;
        if (i && i.id) {
          receipt.installmentInfo = {
            planName: i.planName,
            totalInstallments: i.totalInstallments,
            paidInstallments: i.paidInstallments,
            nextInstallment: i.nextInstallment,
            installmentAmount: i.installmentAmount,
            totalAmount: i.totalAmount,
            remainingInstallments: i.totalInstallments - i.paidInstallments,
            percentage: Math.round((i.paidInstallments / i.totalInstallments) * 100),
            status: i.status,
          };
        }
      } catch {
        // Fall back to receipt without installment info
      }
    }
    await printSaleReceipt(receipt, company, size);
    setIsPrintOpen(false);
    setSelectedSale(null);
  };

  const handlePrintFromView = async (size: 'a4' | 'thermal') => {
    if (!viewSale) return;
    const receipt = toReceipt(viewSale);
    if (viewSale.isInstallment && viewSale.subscriberId && companyId) {
      try {
        const res = await api.get(`/pos/installment/${viewSale.subscriberId}?companyId=${companyId}&saleId=${viewSale.id}`);
        const payload = res.data?.data || res.data;
        const i = payload?.installment || payload;
        if (i && i.id) {
          receipt.installmentInfo = {
            planName: i.planName,
            totalInstallments: i.totalInstallments,
            paidInstallments: i.paidInstallments,
            nextInstallment: i.nextInstallment,
            installmentAmount: i.installmentAmount,
            totalAmount: i.totalAmount,
            remainingInstallments: i.totalInstallments - i.paidInstallments,
            percentage: Math.round((i.paidInstallments / i.totalInstallments) * 100),
            status: i.status,
          };
        }
      } catch {
        // Fall back to receipt without installment info
      }
    }
    await printSaleReceipt(receipt, company, size);
  };

  const handlePrintView = () => {
    if (!viewSale) return;
    setSelectedSale(viewSale);
    setIsPrintOpen(true);
  };

  const handleAddToCollection = async () => {
    if (!viewSale || !companyId) return;
    setIsAddingToCollection(true);
    try {
      await api.post(`/billing/payments?companyId=${companyId}`, {
        subscriberId: viewSale.subscriberId,
        subscriberName: viewSale.subscriberName || 'Walk-in',
        amount: Number(viewSale.totalAmount) || 0,
        paymentDate: viewSale.date || new Date().toISOString(),
        method: viewSale.paymentMethod || 'cash',
      });
      toast({
        title: 'Added to Collection',
        description: `PKR ${fmtPKR(viewSale.totalAmount)} has been added to the subscriber collection.`,
      });
    } catch (error: any) {
      toast({
        variant: 'destructive',
        title: 'Error',
        description: error.response?.data?.message || error.response?.data?.error || 'Failed to add to collection',
      });
    } finally {
      setIsAddingToCollection(false);
    }
  };

  const handleDelete = async (id: string) => {
    setDeleteTarget(id);
  };

  // OLD: const openReturnDialog = (sale: Sale) => { setReturnTarget(sale); };
  // Entries with products use the item return popup; promise sales, fiber
  // jointing and dues rows keep the old full-return confirmation unchanged.
  const openReturnDialog = (sale: Sale) => {
    if (sale.saleType === 'fiber_piece') {
      // Fiber is returned by length (e.g. 20 m of 50 m).
      setFiberReturnTarget(sale);
    } else if (canReturnItems(sale)) {
      setReturnItemsTarget(sale);
    } else {
      setReturnTarget(sale);
    }
  };

  const handleItemsReturned = async (info: { amount: number; allReturned: boolean }) => {
    setReturnItemsTarget(null);
    invalidateInventoryQueries();
    await queryClient.refetchQueries({ queryKey: ['inventory/purchased-products', companyId], type: 'all' });
    await queryClient.refetchQueries({ queryKey: ['inventory/products', companyId], type: 'all' });
    setFeedback({
      type: 'success',
      title: info.allReturned ? 'Sale Returned' : 'Items Returned',
      message: info.allReturned
        ? `All items of this sale are now returned (PKR ${fmtPKR(info.amount)} in this return) and restored to stock.`
        : `The selected items (PKR ${fmtPKR(info.amount)}) were returned and restored to stock. The rest stays in the sale.`,
    });
  };

  const handleFiberReturned = async (info: { meters: number; amount: number; allReturned: boolean }) => {
    setFiberReturnTarget(null);
    invalidateInventoryQueries();
    await queryClient.invalidateQueries({ queryKey: ['fiber-pieces'] });
    setFeedback({
      type: 'success',
      title: info.allReturned ? 'Sale Returned' : 'Fiber Returned',
      message: info.allReturned
        ? `All the fiber of this sale is now returned (${info.meters.toLocaleString(undefined, { maximumFractionDigits: 2 })} m, PKR ${fmtPKR(info.amount)} in this return) and put back on the fiber piece.`
        : `${info.meters.toLocaleString(undefined, { maximumFractionDigits: 2 })} m (PKR ${fmtPKR(info.amount)}) returned and put back on the fiber piece. The rest stays in the sale.`,
    });
  };

  const handleReturn = async () => {
    if (!returnTarget) return;
    setIsReturning(true);
    try {
      await api.post(`/pos/sales/${returnTarget.id}/return?companyId=${companyId}`);
      invalidateInventoryQueries();
      // Force the stock/POS sources to refetch immediately so the returned
      // quantity is visible as soon as the dialog closes.
      await queryClient.refetchQueries({ queryKey: ['inventory/purchased-products', companyId], type: 'all' });
      await queryClient.refetchQueries({ queryKey: ['inventory/products', companyId], type: 'all' });
      setReturnTarget(null);
      setViewSale((prev) =>
        prev && prev.id === returnTarget.id ? { ...prev, status: 'returned' } : prev,
      );
      setFeedback({
        type: 'success',
        title: 'Sale Returned',
        message: `The sale has been marked as returned and all items/SNs have been restored to stock.`,
      });
    } catch (error: any) {
      setFeedback({
        type: 'error',
        title: 'Error',
        message: errorMsg(error, 'Failed to return this sale'),
      });
    } finally {
      setIsReturning(false);
    }
  };

  const errorMsg = (error: any, fallback: string) =>
    error?.response?.data?.message || error?.response?.data?.error || error?.message || fallback;

  const invalidateInventoryQueries = () => {
    queryClient.invalidateQueries({ queryKey: ['pos/sales', companyId] });
    queryClient.invalidateQueries({ queryKey: ['pos/sales'] });
    queryClient.invalidateQueries({ queryKey: ['inventory/purchases', companyId] });
    queryClient.invalidateQueries({ queryKey: ['inventory/purchased-products', companyId] });
    queryClient.invalidateQueries({ queryKey: ['inventory/products', companyId] });
    queryClient.invalidateQueries({ queryKey: ['inventory/vendor-invoices', companyId] });
  };

  const handlePayHold = async (sale: Sale) => {
    try {
      await api.patch(`/pos/sales/${sale.id}/status`, {
        status: 'completed',
        paymentMethod: sale.paymentMethod === 'hold' ? 'cash' : sale.paymentMethod,
      });
      toast({
        title: 'Bill Paid',
        description: `Hold bill ${sale.id} has been paid. The sale is now permanent.`,
      });
      invalidateInventoryQueries();
    } catch (error: any) {
      toast({
        variant: 'destructive',
        title: 'Error',
        description: error.response?.data?.message || error.response?.data?.error || 'Failed to pay this bill',
      });
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await api.delete(`/pos/sales/${deleteTarget}`);
      toast({ title: 'Deleted', description: 'Sale entry deleted.' });
      invalidateInventoryQueries();
    } catch (error: any) {
      toast({ variant: 'destructive', title: 'Error', description: error.response?.data?.message || 'Failed to delete' });
    } finally {
      setDeleteTarget(null);
    }
  };

  const columns = getColumns(handleDelete, handlePayHold, openReturnDialog, (sale) => setReplaceTarget(sale), canUpdate, canDelete);

  // OLD client-side paging — kept for easy rollback:
  // const pagedSales = useMemo(() => {
  //   if (pageSize === 'all') return data;
  //   const size = parseInt(pageSize, 10) || 10;
  //   const start = (currentPage - 1) * size;
  //   return data.slice(start, start + size);
  // }, [data, pageSize, currentPage]);
  // The backend already returns only the requested page.
  const pagedSales = data;

  const exportColumns: ExportColumn[] = [
    { key: 'id', header: 'Sale ID' },
    { key: 'subscriberName', header: 'Customer', getValue: (r) => String((r as any).subscriberName ?? (r as any).customerName ?? '') },
    { key: 'date', header: 'Date' },
    { key: 'totalAmount', header: 'Amount', getValue: (r) => fmtPKR(Number((r as any).totalAmount) || 0) },
    { key: 'taxAmount', header: 'Tax', getValue: (r) => fmtPKR(Number((r as any).taxAmount) || 0) },
    { key: 'paymentType', header: 'Payment' },
    { key: 'salesType', header: 'Type' },
    { key: 'status', header: 'Status', getValue: (r) => String((r as any).status ?? '') },
  ];

  // OLD export (only had the rows already loaded in the browser):
  // const handleExportXlsx = () => {
  //   exportToExcel(data, exportColumns, `Sales-${new Date().toISOString().slice(0, 10)}.xlsx`, 'Sales');
  // };

  const [isExporting, setIsExporting] = useState(false);

  // Excel exports every sale matching the filters, not just the visible page,
  // so it asks the backend for the full (unpaged) list.
  const handleExportXlsx = async () => {
    if (!companyId) return;
    setIsExporting(true);
    try {
      const res = await api.get('/pos/sales', { params: { ...exportParams, companyId } });
      const rows = Array.isArray(res.data?.data) ? res.data.data : [];
      exportToExcel(rows, exportColumns, 'Sales', 'Sales', toast); // helper appends _<date>.xlsx
    } catch (error: any) {
      toast({ variant: 'destructive', title: 'Export failed', description: errorMsg(error, 'Could not export sales') });
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportPdf = () => {
    printTableReport({
      title: 'Sales Report',
      subtitle: `As of ${new Date().toLocaleDateString()}`,
      company,
      columns: exportColumns,
      rows: pagedSales,
    });
  };

  // OLD: reset to page 1 on any filter change (now done in the parent page,
  // after the search debounce):
  // useEffect(() => {
  //   setCurrentPage(1);
  // }, [filters, pageSize]);

  const pageOffset = pageSize === 'all' ? 0 : (currentPage - 1) * (parseInt(pageSize, 10) || 10);

  const viewSubtotal = viewSale ? (Number(viewSale.totalAmount) || 0) - (Number(viewSale.taxAmount) || 0) : 0;
  const viewTotalItems = viewSale ? (viewSale.items || []).reduce((sum, i) => sum + (Number(i.quantity) || 0), 0) : 0;

  return (
    <div className="p-6 space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Transaction History</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="p-4 pb-0">
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
              <div>
                <Input
                  placeholder="Search by customer, product name or sale ID..."
                  value={filters.search}
                  onChange={(e) => onFiltersChange({ ...filters, search: e.target.value })}
                  className="w-full"
                />
              </div>
              <div>
                <Input
                  type="date"
                  value={filters.fromDate}
                  onChange={(e) => onFiltersChange({ ...filters, fromDate: e.target.value })}
                  className="w-full"
                />
              </div>
              <div>
                <Input
                  type="date"
                  value={filters.toDate}
                  onChange={(e) => onFiltersChange({ ...filters, toDate: e.target.value })}
                  className="w-full"
                />
              </div>
              <div>
                <Select
                  value={filters.salesType}
                  onValueChange={(val) => onFiltersChange({ ...filters, salesType: val as SaleFilters['salesType'] })}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Sales type" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Sales</SelectItem>
                    <SelectItem value="good">Good Sales</SelectItem>
                    <SelectItem value="bad">Bad Sales</SelectItem>
                    <SelectItem value="replaced">Replaced</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Select
                  value={filters.paymentType}
                  onValueChange={(val) => onFiltersChange({ ...filters, paymentType: val as SaleFilters['paymentType'] })}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Payment type" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Payments</SelectItem>
                    <SelectItem value="normal">Normal</SelectItem>
                    <SelectItem value="installment">Installments</SelectItem>
                    <SelectItem value="promise">Promises</SelectItem>
                    <SelectItem value="hold">Hold</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Select
                  value={filters.serviceType}
                  onValueChange={(val) => onFiltersChange({ ...filters, serviceType: val as SaleFilters['serviceType'] })}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Service type" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Service Types</SelectItem>
                    <SelectItem value="pos">POS / Product</SelectItem>
                    <SelectItem value="fiber_jointing">Fiber Jointing</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Select
                  value={filters.fiberPaymentStatus}
                  onValueChange={(val) => onFiltersChange({ ...filters, fiberPaymentStatus: val as SaleFilters['fiberPaymentStatus'] })}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Payment status" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Statuses</SelectItem>
                    <SelectItem value="paid">Paid</SelectItem>
                    <SelectItem value="partial">Partially Paid</SelectItem>
                    <SelectItem value="promise">Promise to Pay</SelectItem>
                    <SelectItem value="unpaid">Unpaid</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="flex items-center gap-2 mt-3">
              <p className="text-xs text-muted-foreground">
                Showing {total} sale{total === 1 ? '' : 's'}
              </p>
              {isFetching && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
              <div className="flex-1" />
              <Button variant="outline" size="sm" onClick={handleExportXlsx} disabled={isExporting} className="text-xs">
                {isExporting ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <FileSpreadsheet className="mr-1.5 h-4 w-4" />}
                Excel
              </Button>
              <Button variant="outline" size="sm" onClick={handleExportPdf} className="text-xs">
                <FileDown className="mr-1.5 h-4 w-4" />
                PDF
              </Button>
              {(filters.fromDate || filters.toDate || filters.salesType !== 'all' || filters.paymentType !== 'all' || filters.serviceType !== 'all' || filters.fiberPaymentStatus !== 'all' || filters.search) && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => onFiltersChange({ fromDate: '', toDate: '', salesType: 'all', paymentType: 'all', serviceType: 'all', fiberPaymentStatus: 'all', search: '' })}
                  className="text-xs"
                >
                  Clear Filters
                </Button>
              )}
            </div>
          </div>
          <div className="p-4">
            <DataTable
              columns={columns}
              data={pagedSales}
              onRowClick={handleRowClick}
              pagination={false}
              // OLD: rows expanded only when an item had several SNs, showing an SN list:
              // getRowCanExpand={(sale) => (sale.items || []).some((item) => parseSerialNumbers(item.serialNumber).length > 1)}
              // Now every entry with products expands to list its products.
              getRowCanExpand={(sale) => (sale.items || []).length > 0}
              renderExpanded={(sale) => <SaleItemsTable sale={sale} />}
              // OLD renderExpanded={(sale) => {
              //   const entries = [];
              //   for (const item of sale.items || []) {
              //     const sns = parseSerialNumbers(item.serialNumber);
              //     const models = String(item.model || '')
              //       .split(/[\s,\n\r\t,]+/)
              //       .map(s => s.trim())
              //       .filter(Boolean);
              //     for (let j = 0; j < sns.length; j++) {
              //       entries.push({
              //         key: `${item.id}-${sns[j]}`,
              //         productName: item.productName,
              //         serialNumber: sns[j],
              //         model: models[j] || '',
              //         price: Number(item.price) || 0,
              //       });
              //     }
              //   }
              //   return <SerialEntriesTable entries={entries} />;
              // }}
            />
          </div>
          <div className="px-4 pb-4">
            <CollectionPagination
              total={total}
              pageSize={pageSize}
              setPageSize={setPageSize}
              currentPage={currentPage}
              setCurrentPage={setCurrentPage}
            />
          </div>
        </CardContent>
      </Card>

      {/* Print size selection */}
      <Dialog open={isPrintOpen} onOpenChange={setIsPrintOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Print Receipt</DialogTitle>
            <DialogDescription>Choose your paper size to print the sale receipt.</DialogDescription>
          </DialogHeader>
          <div className="space-y-6">
            <div>
              <h3 className="text-lg font-semibold mb-3">Browser Printing</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <Button variant="outline" size="lg" onClick={() => handlePrint('a4')}>
                  <Printer className="mr-2 h-5 w-5" /> A4 Size
                </Button>
                <Button variant="outline" size="lg" onClick={() => handlePrint('thermal')}>
                  <Printer className="mr-2 h-5 w-5" /> Thermal / 80mm
                </Button>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setIsPrintOpen(false)}>Cancel</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Transaction Details Sheet - slides from the right */}
      <Sheet open={!!viewSale} onOpenChange={(o) => { if (!o) setViewSale(null); }}>
        <SheetContent side="right" className="sm:max-w-md w-full p-0 flex flex-col">
          {viewSale && (
            <>
              <SheetHeader className="p-5 pb-3 border-b shrink-0">
                <div>
                  <SheetTitle className="text-lg">Transaction Details</SheetTitle>
                  <SheetDescription>
                    {viewSale.subscriberName || 'Walk-in'} &middot; {viewSale.date ? new Date(viewSale.date).toLocaleDateString() : ''}
                  </SheetDescription>
                </div>
                <div className="flex gap-2 mt-2 flex-wrap">
                  <Badge variant="outline" className="capitalize text-xs">{viewSale.paymentMethod}</Badge>
                  <Badge variant="secondary" className="text-xs">#{viewSale.id}</Badge>
                  {viewSale.status === 'hold' && (
                    <Badge variant="secondary" className="text-xs bg-amber-100 text-amber-700 dark:bg-amber-900 dark:text-amber-300">Hold</Badge>
                  )}
                  {viewSale.status === 'returned' && (
                    <Badge variant="secondary" className="text-xs bg-orange-100 text-orange-700 dark:bg-orange-900 dark:text-orange-300">Returned</Badge>
                  )}
                  {viewSale.status !== 'returned' && (Number(viewSale.returnedAmount) || 0) > 0 && (
                    <Badge variant="secondary" className="text-xs bg-orange-100 text-orange-700 dark:bg-orange-900 dark:text-orange-300">Partial Returned</Badge>
                  )}
                  {viewSale.status === 'replaced' && (
                    <Badge variant="secondary" className="text-xs bg-violet-100 text-violet-700 dark:bg-violet-900 dark:text-violet-300">Replaced</Badge>
                  )}
                  {(viewSale.items || []).some(i => {
                    const originalPrice = Number((i as any).originalPrice) || 0;
                    const salePrice = Number(i.price) || 0;
                    return originalPrice > 0 && salePrice > originalPrice;
                  }) && (
                    <Badge variant="secondary" className="text-xs bg-emerald-100 text-emerald-700 dark:bg-emerald-900 dark:text-emerald-300">Good Sale</Badge>
                  )}
                  {viewSale.isInstallment && (
                    <Badge variant="secondary" className="text-xs bg-blue-100 text-blue-700 dark:bg-blue-900 dark:text-blue-300">Installment</Badge>
                  )}
                </div>
              </SheetHeader>

              {/* Two tabs: the sold invoice (unchanged content) and what was returned. */}
              <Tabs value={viewTab} onValueChange={(v) => setViewTab(v === 'returns' ? 'returns' : 'sold')} className="flex min-h-0 flex-1 flex-col">
                <TabsList className="mx-5 mt-3 grid shrink-0 grid-cols-2">
                  <TabsTrigger value="sold">Sold Invoice</TabsTrigger>
                  <TabsTrigger value="returns">
                    Return Invoice
                    {(viewSale.status === 'returned' || (Number(viewSale.returnedAmount) || 0) > 0) && (
                      <span className="ml-1.5 h-2 w-2 rounded-full bg-orange-500" />
                    )}
                  </TabsTrigger>
                </TabsList>
                <TabsContent value="returns" className="mt-0 min-h-0 flex-1 data-[state=active]:flex data-[state=active]:flex-col">
                  <ScrollArea className="flex-1">
                    <SaleReturnInvoice sale={viewSale} companyId={companyId} />
                  </ScrollArea>
                </TabsContent>
                <TabsContent value="sold" className="mt-0 min-h-0 flex-1 data-[state=active]:flex data-[state=active]:flex-col">
              <ScrollArea className="flex-1">
                <div className="px-5 py-4 space-y-4">
                  {(Number(viewSale.returnedAmount) || 0) > 0 && (
                    <p className="rounded-md bg-orange-50 px-3 py-2 text-xs text-orange-800 dark:bg-orange-950/40 dark:text-orange-300">
                      PKR {fmtPKR(Number(viewSale.returnedAmount) || 0)} of this sale was returned. The items and totals below are what the customer kept; see the Return Invoice tab for the returned items.
                    </p>
                  )}
                  {/* Items — one row per SN, each carrying its product info */}
                  {viewSale.items.map((item, idx) => {
                    const price = Number(item.price) || 0;
                    const qty = Number(item.quantity) || 0;
                    const net = price * qty;
                    const taxPercent = Number((item as any).taxPercent) || 0;
                    const sst = net * (taxPercent / 100);
                    const sn = String(item.serialNumber || '').trim();
                    const model = String(item.model || '').trim();

                    return (
                      <div key={item.id || idx} className="border rounded-lg overflow-hidden">
                        {/* Line 1: SN / MAC (prominent) */}
                        <div className="flex items-center justify-between px-3.5 py-2 bg-muted/40">
                          <span className="text-muted-foreground text-xs font-medium">SN / MAC</span>
                          <span className="font-mono text-xs font-semibold">{sn ? sn : '—'}</span>
                        </div>
                        <div className="px-3.5 py-2.5 space-y-1.5">
                          {/* Line 1b: Model */}
                          <div className="flex justify-between text-sm">
                            <span className="text-muted-foreground">Model</span>
                            <span className="font-medium text-sky-700 dark:text-sky-300 text-right">{model ? model : '—'}</span>
                          </div>
                          {/* Line 2: product name */}
                          <div className="flex justify-between text-sm">
                            <span className="text-muted-foreground">Product</span>
                            <span className="font-medium text-right">{item.productName}{qty !== 1 ? ` ×${qty}` : ''}</span>
                          </div>
                          {/* Line 3: unit price */}
                          <div className="flex justify-between text-sm">
                            <span className="text-muted-foreground">Unit Price</span>
                            <span>PKR {fmtPKR(price)}</span>
                          </div>
                          <div className="flex justify-between text-sm">
                            <span className="text-muted-foreground">Amount</span>
                            <span>PKR {fmtPKR(net)}</span>
                          </div>
                          {sst > 0 && (
                            <div className="flex justify-between text-sm">
                              <span className="text-muted-foreground">Tax ({taxPercent}%)</span>
                              <span>PKR {fmtPKR(sst)}</span>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Installment Details */}
                {viewSale.isInstallment && viewSaleInstallment && (
                  <div className="mx-5 border rounded-lg overflow-hidden border-blue-200 dark:border-blue-800">
                    <div className="px-4 py-2 bg-blue-50 dark:bg-blue-950">
                      <span className="text-xs font-semibold uppercase tracking-wider text-blue-700 dark:text-blue-300">Installment Details</span>
                    </div>
                    <div className="px-4 py-3 space-y-2.5 text-sm">
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Plan</span>
                        <span className="font-medium">{viewSaleInstallment.planName}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Selling Price (Subtotal)</span>
                        <span className="font-medium">PKR {fmtPKR((Number(viewSale.totalAmount) || 0) - (Number(viewSale.taxAmount) || 0))}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Total Amount (incl. increase)</span>
                        <span className="font-semibold">PKR {fmtPKR(viewSaleInstallment.totalAmount)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Amount per Installment</span>
                        <span className="font-medium text-blue-600 dark:text-blue-400">PKR {fmtPKR(viewSaleInstallment.installmentAmount)}</span>
                      </div>
                      <div className="border-t pt-2 mt-1">
                        <div className="flex justify-between mb-1">
                          <span className="text-muted-foreground">Total Installments</span>
                          <span>{viewSaleInstallment.totalInstallments}</span>
                        </div>
                        <div className="flex justify-between mb-1">
                          <span className="text-muted-foreground">Paid</span>
                          <span className="text-emerald-600 dark:text-emerald-400 font-semibold">{viewSaleInstallment.paidInstallments} / {viewSaleInstallment.totalInstallments}</span>
                        </div>
                        <div className="flex justify-between mb-1">
                          <span className="text-muted-foreground">Remaining</span>
                          <span className="text-amber-600 dark:text-amber-400 font-semibold">{viewSaleInstallment.totalInstallments - viewSaleInstallment.paidInstallments} / {viewSaleInstallment.totalInstallments}</span>
                        </div>
                        {viewSaleInstallment.nextInstallment > 0 && (
                          <div className="flex justify-between mb-1">
                            <span className="text-muted-foreground">Next Installment #</span>
                            <span className="font-medium">{viewSaleInstallment.nextInstallment}</span>
                          </div>
                        )}
                      </div>
                      <div className="border-t pt-2 mt-1 space-y-1.5">
                        <div className="flex justify-between">
                          <span className="text-muted-foreground">Paid Amount</span>
                          <span className="text-emerald-600 dark:text-emerald-400 font-semibold">PKR {fmtPKR(viewSaleInstallment.paidInstallments * viewSaleInstallment.installmentAmount)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-muted-foreground">Remaining Amount</span>
                          <span className="text-amber-600 dark:text-amber-400 font-semibold">PKR {fmtPKR((viewSaleInstallment.totalInstallments - viewSaleInstallment.paidInstallments) * viewSaleInstallment.installmentAmount)}</span>
                        </div>
                      </div>
                      <div className="flex justify-between pt-1">
                        <span className="text-muted-foreground">Status</span>
                        <Badge variant={viewSaleInstallment.status === 'completed' ? 'default' : 'secondary'} className="text-xs capitalize">{viewSaleInstallment.status}</Badge>
                      </div>
                    </div>
                  </div>
                )}

                {/* Totals */}
                <div className="mx-5 mb-5 border rounded-lg overflow-hidden">
                  <div className="px-4 py-2 bg-muted/40">
                    <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Order Summary</span>
                  </div>
                  <div className="px-4 py-3 space-y-2 text-sm">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Items</span>
                      <span>{viewTotalItems}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Subtotal</span>
                      <span>PKR {fmtPKR(viewSubtotal)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Tax</span>
                      <span>PKR {fmtPKR(viewSale.taxAmount)}</span>
                    </div>
                    {Number(viewSale.discount) > 0 && (
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Discount</span>
                        <span>- PKR {fmtPKR(Number(viewSale.discount) || 0)}</span>
                      </div>
                    )}
                    <div className="flex justify-between font-bold text-base border-t pt-2 mt-1">
                      <span>Total</span>
                      <span>PKR {fmtPKR(viewSale.totalAmount)}</span>
                    </div>
                  </div>
                </div>
              </ScrollArea>
                </TabsContent>
              </Tabs>

              {/* Action Buttons */}
              <div className="border-t p-4 shrink-0">
                <div className="grid grid-cols-3 gap-2">
                  <Button variant="outline" size="sm" onClick={handlePrintView}>
                    <Printer className="mr-1.5 h-3.5 w-3.5" /> Print
                  </Button>
                  <Button variant="default" size="sm" disabled={isAddingToCollection || !viewSale.subscriberId} onClick={handleAddToCollection}>
                    {isAddingToCollection ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
                    Add to Collection
                  </Button>
<Button variant="secondary" size="sm" onClick={() => setViewSale(null)}>Close</Button>
                </div>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>

      <DeleteAlertDialog
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onDelete={confirmDelete}
        itemName="this sale"
      />

      <Dialog open={!!returnTarget} onOpenChange={(open) => { if (!open) setReturnTarget(null); }}>
        <DialogContent className="max-w-lg rounded-xl shadow-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <div className="p-1.5 rounded-lg bg-gradient-to-br from-orange-500 to-amber-600 text-white shadow-sm">
                <RotateCcw className="h-4 w-4" />
              </div>
              Return Sale
            </DialogTitle>
            <DialogDescription>
              Confirm the customer returned this sale. All items/SNs will be restored to stock and the sale will be marked as returned.
            </DialogDescription>
          </DialogHeader>
          {returnTarget && (
            <div className="rounded-lg border p-4 space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Customer</span>
                <span className="font-medium">{returnTarget.subscriberName || 'Walk-in'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Date</span>
                <span>{returnTarget.date ? new Date(returnTarget.date).toLocaleDateString() : 'N/A'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Items</span>
                <span className="font-medium">
                  {(returnTarget.items || []).map(i => `${i.productName} x${i.quantity}`).join(', ')}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Total</span>
                <span className="font-semibold">PKR {fmtPKR(returnTarget.totalAmount)}</span>
              </div>
            </div>
          )}
          <DialogFooter className="gap-2 sm:justify-end pt-2">
            <Button variant="outline" onClick={() => setReturnTarget(null)} disabled={isReturning}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleReturn}
              disabled={isReturning}
              className="min-w-28"
            >
              {isReturning ? (
                <><Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> Returning...</>
              ) : (
                'Confirm Return'
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Fiber Pieces sale: return by length */}
      <FiberReturnDialog
        sale={fiberReturnTarget}
        companyId={companyId}
        onClose={() => setFiberReturnTarget(null)}
        onReturned={handleFiberReturned}
        onError={(message) => setFeedback({ type: 'error', title: 'Error', message })}
      />

      {/* Item-by-item return (entries with products, not on promise) */}
      <ReturnItemsDialog
        sale={returnItemsTarget}
        companyId={companyId}
        onClose={() => setReturnItemsTarget(null)}
        onReturned={handleItemsReturned}
        onError={(message) => setFeedback({ type: 'error', title: 'Error', message })}
      />

      <ReplaceSaleDialog
        sale={replaceTarget}
        onClose={() => setReplaceTarget(null)}
        onSuccess={invalidateInventoryQueries}
      />

      <ActionFeedbackDialog
        open={!!feedback}
        onClose={() => setFeedback(null)}
        type={feedback?.type}
        title={feedback?.title || ''}
        message={feedback?.message || ''}
      />
    </div>
  );
}
