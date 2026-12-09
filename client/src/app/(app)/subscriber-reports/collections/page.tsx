'use client';

import { useState, useMemo, useEffect } from 'react';
import Link from 'next/link';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { CalendarIcon, Download, Printer, Wallet, Loader2, Trash2, ChevronLeft, ChevronRight } from 'lucide-react';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { format } from 'date-fns';
import * as XLSX from 'xlsx';
import { cn } from '@/lib/utils';
import { useCompany } from '@/context/company-context';
import { useGenericQuery } from '@/hooks/api/use-generic-query';
import { useToast } from '@/hooks/use-toast';
import { usePagePermissions } from '@/hooks/usePermissions';
import { SUBSCRIBER_REPORT_COLLECTIONS_PERMISSIONS } from '@/lib/permission-pages';
import api from '@/lib/api';
import { SubscriberReportInvoice, type InvoiceColumn } from '@/components/shared/subscriber-report-print';
import SubscriberSystemDatesTable, { systemDatesExcel, systemDatesInvoiceColumns, type SystemDateRow } from '@/components/shared/subscriber-system-dates';
import SubscriberInternetPackageTable, { internetPackageExcel, internetPackageInvoiceColumns, type InternetPackageRow } from '@/components/shared/subscriber-internet-package';
import { withPackageExcel, withPackageInvoiceColumns, SubscriberWithPackageTable, buildPackageWiseReport, packageSubscriberCounts, connectionPackageName, type PackageWiseRow } from '@/components/shared/subscriber-package-wise';
import { SUBSCRIBER_REPORT_TYPE_OPTIONS } from '@/lib/subscriber-report-types';
import type { Connection, RecoveryOfficer } from '@/lib/types';

interface CollectionRecord {
  id: string;
  subscriberName: string;
  subscriberId: string;
  internetId: string;
  connectionId: string;
  billId: number;
  amount: number;
  packageAmount: number;
  packageName: string;
  collectionDate: string;
  systemDate: string;
  address: string;
  sublocality: string;
  connectionType: string;
  collectedBy: string;
  method: string;
  transactionType: string;
  transactionId: string;
  transactionIds: string[];
  discount: string;
  internetDiscount: string;
}

const PAGE_SIZE_OPTIONS = [10, 50, 100] as const;

function parseDateOnly(str: string | undefined | null): Date | null {
  if (!str) return null;
  const d = new Date(str);
  return isNaN(d.getTime()) ? null : d;
}

function inDateRange(date: Date | null, from: Date, to: Date): boolean {
  return !!date && date >= from && date <= to;
}

function hasDiscount(c: Connection): boolean {
  const d = String(c.discount || '').trim();
  const sd = String(c.sameDiscount || '').trim();
  return (d !== '' && d !== 'no_discount') || (sd !== '' && sd !== 'no_discount');
}

function discountLabel(value: string): string {
  const v = String(value || '').trim();
  switch (v) {
    case 'quarter': return 'Quarter';
    case 'half': return 'Half';
    case 'full_free': return 'Full Free';
    case 'custom': return 'Custom';
    case 'no_discount': return 'No Discount';
    default: return v || 'No Discount';
  }
}

function formatConnectionDiscount(record: CollectionRecord): string {
  const parts: string[] = [];
  if (record.discount && record.discount !== 'no_discount') parts.push(`Cable: ${discountLabel(record.discount)}`);
  if (record.internetDiscount && record.internetDiscount !== 'no_discount') parts.push(`Internet: ${discountLabel(record.internetDiscount)}`);
  return parts.join(', ') || 'No Discount';
}

// For a given base amount and discount type, return the monetary discount granted.
// quarter = 25% off, half = 50% off, full_free = 100% off, others = no discount.
function discountValueFor(base: number, discount: string): number {
  switch (String(discount || '').trim()) {
    case 'quarter': return base * 0.25;
    case 'half': return base * 0.5;
    case 'full_free': return base;
    default: return 0;
  }
}

// Total discount amount granted for a collection record, computed from the
// connection's cable + internet package fees and their respective discount types.
function recordDiscountAmount(item: CollectionRecord, conn: Connection | undefined): number {
  if (!conn) return 0;
  const cableBase = Number((conn as Connection).amount) || 0;
  const internetBase = Number((conn as Connection).sameAmount) || 0;
  return discountValueFor(cableBase, item.discount) + discountValueFor(internetBase, item.internetDiscount);
}

function toSystemDateRow(item: CollectionRecord): SystemDateRow {
  return {
    id: item.id,
    connectionId: item.connectionId || undefined,
    billNo: item.billId > 0 ? item.billId : undefined,
    internetId: item.internetId || undefined,
    name: item.subscriberName,
    address: item.address,
    amount: item.amount,
    receivingDate: item.collectionDate || undefined,
    systemDate: item.systemDate || undefined,
    receivedBy: item.collectedBy || undefined,
    method: item.method || undefined,
  };
}

function toInternetPackageRow(item: CollectionRecord): InternetPackageRow {
  return {
    id: item.id,
    connectionId: item.connectionId || undefined,
    billNo: item.billId > 0 ? item.billId : undefined,
    internetId: item.internetId || undefined,
    name: item.subscriberName,
    address: item.address,
    amount: item.amount,
    receivingDate: item.collectionDate || undefined,
    receivedBy: item.collectedBy || undefined,
    packageAmount: item.packageAmount,
  };
}

export default function SubscriberReportPage() {
  const { companyId } = useCompany();
  const { can } = usePagePermissions(SUBSCRIBER_REPORT_COLLECTIONS_PERMISSIONS);
  const { toast } = useToast();

  const { data: payments = [], isLoading: loading, refetch: refetchPayments } = useGenericQuery<any>('billing/payments', companyId ?? undefined);

  const { data: connections = [] } = useGenericQuery<Connection>('admin/connections', companyId ?? undefined);

  const { data: recoveryOfficers = [] } = useGenericQuery<RecoveryOfficer>('admin/recovery-officers', companyId ?? undefined);

  const connectionMap = useMemo(() => {
    const map = new Map<string, Connection>();
    (connections as Connection[]).forEach((c) => map.set(c.id, c));
    return map;
  }, [connections]);

  const [filterFromDate, setFilterFromDate] = useState<Date>(() => {
    const d = new Date();
    d.setDate(1);
    return d;
  });
  const [filterFromDateOpen, setFilterFromDateOpen] = useState(false);
  const [filterToDate, setFilterToDate] = useState<Date>(new Date());
  const [filterToDateOpen, setFilterToDateOpen] = useState(false);

  const [reportType, setReportType] = useState('transaction-wise');
  const [sublocality, setSublocality] = useState('all');
  const [connectionType, setConnectionType] = useState('both');
  const [selectedUser, setSelectedUser] = useState('all');

  const [showReport, setShowReport] = useState(false);

  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(10);
  const [showAll, setShowAll] = useState(false);
  const [showInvoice, setShowInvoice] = useState(false);

  const allSublocalities = useMemo(() => {
    const set = new Set<string>();
    payments.forEach((p: any) => {
      const loc = p.areaName;
      if (loc) set.add(loc);
    });
    return Array.from(set);
  }, [payments]);

  const allUsers = useMemo(() => {
    return (recoveryOfficers as RecoveryOfficer[])
      .filter((ro) => ro.status === 'active')
      .map((ro) => ro.name)
      .sort();
  }, [recoveryOfficers]);

  const data: CollectionRecord[] = useMemo(() => payments.map((p: any) => {
    const conn = connectionMap.get(p.subscriberId || '') || connectionMap.get(p.connectionId || '');
    return {
      id: p.id,
      subscriberName: p.subscriberName || conn?.name || '',
      subscriberId: p.subscriberId || '',
      internetId: conn?.internetId || '',
      connectionId: p.connectionId || p.subscriberId || '',
      billId: Number(p.billNo) || 0,
      amount: Number(p.amount) || 0,
      packageAmount: Number(conn?.sameAmount) || 0,
      packageName: connectionPackageName(conn),
      collectionDate: p.paymentDate || p.createdAt || '',
      systemDate: p.createdAt || '',
      address: p.address || conn?.address || '',
      sublocality: p.areaName || '',
      connectionType: conn?.connectionType || p.subscriber?.connectionType || 'internet',
      collectedBy: p.collectedByName || '',
      method: p.method || 'cash',
      transactionType: p.transactionType || p.method || 'Other',
      transactionId: p.transactionId || '',
      transactionIds: [],
      discount: conn?.discount || '',
      internetDiscount: conn?.sameDiscount || '',
    };
  }), [payments, connectionMap]);

  const packageCounts = useMemo(() => {
    const base = (connections as Connection[]).filter((c) => connectionType === 'both' || c.connectionType === connectionType);
    return packageSubscriberCounts(base);
  }, [connections, connectionType]);

  const filteredData = useMemo(() => {
    if (!showReport) return [];

    const from = new Date(filterFromDate);
    from.setHours(0, 0, 0, 0);
    const to = new Date(filterToDate);
    to.setHours(23, 59, 59, 999);

    const base = data.filter((item) => {
      const connectionMatch = connectionType === 'both' || item.connectionType === connectionType;
      const sublocalityMatch = sublocality === 'all' || item.sublocality === sublocality;
      const userMatch = selectedUser === 'all' || item.collectedBy === selectedUser;
      return connectionMatch && sublocalityMatch && userMatch;
    });

    const items = base.filter((item) => {
      const conn = connectionMap.get(item.connectionId);
      const itemDate = new Date(item.collectionDate);
      switch (reportType) {
        case 'all':
        case 'collected2':
        case 'sublocality-wise':
        case 'transaction-wise':
          return inDateRange(itemDate, from, to);
        case 'collected':
          return inDateRange(itemDate, from, to) && !!conn && (Number(conn.remainingAmount) || 0) === 0;
        case 'balance':
          return inDateRange(itemDate, from, to) && !!conn && (Number(conn.remainingAmount) || 0) > 0;
        case 'system-dates':
          if (!conn) return false;
          return (
            inDateRange(parseDateOnly(conn.installationDate), from, to) ||
            inDateRange(parseDateOnly(conn.rechargeDate), from, to)
          );
        case 'discount':
          return inDateRange(itemDate, from, to) && !!conn && hasDiscount(conn);
        case 'internet-package-amount':
          return inDateRange(itemDate, from, to);
        case 'with-package':
          return inDateRange(itemDate, from, to) && !!conn && Boolean(conn.packageInternet || conn.packageCable);
        default:
          return inDateRange(itemDate, from, to);
      }
    });

    if (reportType === 'transaction-wise' || reportType === 'package-wise') {
      return items;
    }

    return items;
  }, [data, connectionMap, filterFromDate, filterToDate, reportType, connectionType, sublocality, selectedUser, showReport]);

  const transactionWiseGrouped = useMemo(() => {
    if (reportType !== 'transaction-wise') return [];
    const groups = new Map<string, { records: CollectionRecord[]; totalAmount: number; subscribers: Set<string> }>();
    filteredData.forEach((item) => {
      const key = item.transactionType || item.method || 'Other';
      const g = groups.get(key) || { records: [], totalAmount: 0, subscribers: new Set<string>() };
      g.records.push(item);
      g.totalAmount += item.amount;
      g.subscribers.add(item.subscriberId || item.subscriberName);
      groups.set(key, g);
    });
    return Array.from(groups.entries())
      .map(([key, g]) => ({ key, records: g.records, totalAmount: g.totalAmount, subscriberCount: g.subscribers.size }))
      .sort((a, b) => b.totalAmount - a.totalAmount);
  }, [filteredData, reportType]);

  const sublocalityWiseGrouped = useMemo(() => {
    if (reportType !== 'sublocality-wise') return [];
    const groups = new Map<string, { records: CollectionRecord[]; totalAmount: number; subscribers: Set<string> }>();
    filteredData.forEach((item) => {
      const key = item.sublocality || 'Unknown';
      const g = groups.get(key) || { records: [], totalAmount: 0, subscribers: new Set<string>() };
      g.records.push(item);
      g.totalAmount += item.amount;
      g.subscribers.add(item.subscriberId || item.subscriberName);
      groups.set(key, g);
    });
    return Array.from(groups.entries())
      .map(([key, g]) => ({ key, records: g.records, totalAmount: g.totalAmount, subscriberCount: g.subscribers.size }))
      .sort((a, b) => b.totalAmount - a.totalAmount);
  }, [filteredData, reportType]);

  const isGroupedReport = reportType === 'sublocality-wise' || reportType === 'package-wise' || reportType === 'transaction-wise';

  const packageWiseGrouped = useMemo(() => {
    if (reportType !== 'package-wise') return [];
    const groups = new Map<string, { records: CollectionRecord[]; totalAmount: number; subscribers: Set<string> }>();
    filteredData.forEach((item) => {
      const key = item.packageName || 'No Package';
      const g = groups.get(key) || { records: [], totalAmount: 0, subscribers: new Set<string>() };
      g.records.push(item);
      g.totalAmount += item.amount;
      g.subscribers.add(item.subscriberId || item.subscriberName);
      groups.set(key, g);
    });
    return Array.from(groups.entries())
      .map(([key, g]) => ({ key, records: g.records, totalAmount: g.totalAmount, subscriberCount: g.subscribers.size }))
      .sort((a, b) => b.totalAmount - a.totalAmount);
  }, [filteredData, reportType]);

  const packageWiseData = useMemo(() => buildPackageWiseReport(packageCounts, filteredData), [packageCounts, filteredData]);

  useEffect(() => {
    setCurrentPage(1);
  }, [filterFromDate, filterToDate, reportType, connectionType, sublocality, selectedUser, pageSize, showAll]);

  // Clicking an entry in the summary (e.g. Easypaisa, Bank, Installment,
  // Fiber Jointing) shows only that entry's subscribers below.
  const [selectedGroup, setSelectedGroup] = useState<string | null>(null);
  useEffect(() => {
    setSelectedGroup(null);
  }, [filterFromDate, filterToDate, reportType, connectionType, sublocality, selectedUser, showReport]);

  // Records used by Print and Excel: only the clicked summary entry when one
  // is selected (e.g. just Easypaisa), otherwise the whole report.
  const selectedRecords = useMemo(() => {
    if (!selectedGroup || !isGroupedReport) return null;
    const grouped = reportType === 'transaction-wise'
      ? transactionWiseGrouped
      : reportType === 'sublocality-wise'
        ? sublocalityWiseGrouped
        : packageWiseGrouped;
    return grouped.find((g) => g.key === selectedGroup)?.records ?? null;
  }, [selectedGroup, isGroupedReport, reportType, transactionWiseGrouped, sublocalityWiseGrouped, packageWiseGrouped]);
  const exportRecords = selectedRecords ?? filteredData;
  // e.g. " - Easypaisa" for titles, "-easypaisa" for file names.
  const selectedLabel = selectedRecords && selectedGroup ? selectedGroup : '';
  const selectedFileSuffix = selectedLabel
    ? `-${selectedLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')}`
    : '';

  const totalPages = showAll ? 1 : Math.max(1, Math.ceil(filteredData.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);

  const paginatedData = useMemo(() => {
    if (showAll) return filteredData;
    const start = (safePage - 1) * pageSize;
    return filteredData.slice(start, start + pageSize);
  }, [filteredData, safePage, pageSize, showAll]);

  const totalAmount = filteredData.reduce((sum, item) => sum + item.amount, 0);
  const totalRecords = filteredData.length;
  const totalDiscount = filteredData.reduce((sum, item) => sum + recordDiscountAmount(item, connectionMap.get(item.connectionId)), 0);

  const handleDelete = async (item: CollectionRecord) => {
    if (!confirm(`Delete the collection entry for "${item.subscriberName}" (Bill #${item.billId || '-'})? This cannot be undone.`)) return;
    try {
      await api.delete(`/billing/payments/${item.id}`);
      toast({ title: 'Deleted', description: 'Collection entry deleted successfully.' });
      refetchPayments();
    } catch (error: any) {
      toast({
        variant: 'destructive',
        title: 'Error',
        description: error.response?.data?.message || error.message || 'Failed to delete entry',
      });
    }
  };

  const exportExcel = () => {
    if (filteredData.length === 0) return;

    let headers: string[];
    let rows: (string | number)[][];

    if (reportType === 'transaction-wise') {
      headers = ['Transaction Type', 'Subscriber ID', 'Subscriber Name', 'Bill ID', 'Amount', 'Collection Date', 'Address', 'Connection Type', 'Received By', 'Collected By', 'Transaction ID'];
      // OLD: filteredData.map(...) - now only the clicked entry when one is selected
      rows = exportRecords.map((item) => [
        item.transactionType,
        item.internetId || '-', // Subscriber ID (was missing, so columns shifted left)
        item.subscriberName,
        item.billId || '',
        item.amount.toFixed(2),
        item.collectionDate ? format(new Date(item.collectionDate), 'dd MMM yyyy') : '',
        item.address || '',
        item.connectionType,
        item.method || '',
        item.collectedBy || '',
        item.transactionId || '-',
      ]);
    } else if (reportType === 'sublocality-wise') {
      headers = ['Sublocality', 'Subscriber ID', 'Subscriber Name', 'Bill ID', 'Amount', 'Collection Date', 'Address', 'Connection Type', 'Received By', 'Collected By', 'Transaction ID'];
      // OLD: filteredData.map(...) - now only the clicked entry when one is selected
      rows = exportRecords.map((item) => [
        item.sublocality,
        item.internetId || '-', // Subscriber ID (was missing, so columns shifted left)
        item.subscriberName,
        item.billId || '',
        item.amount.toFixed(2),
        item.collectionDate ? format(new Date(item.collectionDate), 'dd MMM yyyy') : '',
        item.address || '',
        item.connectionType,
        item.method || '',
        item.collectedBy || '',
        item.transactionId || '-',
      ]);
    } else if (reportType === 'system-dates') {
      const excel = systemDatesExcel(filteredData.map(toSystemDateRow));
      headers = excel.headers;
      rows = excel.rows;
    } else if (reportType === 'internet-package-amount') {
      const excel = internetPackageExcel(filteredData.map(toInternetPackageRow));
      headers = excel.headers;
      rows = excel.rows;
    } else if (reportType === 'package-wise') {
      headers = ['Package', 'Subscriber ID', 'Subscriber Name', 'Bill ID', 'Amount', 'Collection Date', 'Address', 'Connection Type', 'Received By', 'Collected By', 'Transaction ID'];
      // OLD: filteredData.map(...) - now only the clicked entry when one is selected
      rows = exportRecords.map((item) => [
        item.packageName,
        item.internetId || '-', // Subscriber ID (was missing, so columns shifted left)
        item.subscriberName,
        item.billId || '',
        item.amount.toFixed(2),
        item.collectionDate ? format(new Date(item.collectionDate), 'dd MMM yyyy') : '',
        item.address || '',
        item.connectionType,
        item.method || '',
        item.collectedBy || '',
        item.transactionId || '-',
      ]);
    } else if (reportType === 'with-package') {
      const excel = withPackageExcel(packageWiseData);
      headers = excel.headers;
      rows = excel.rows;
    } else {
      headers = ['Subscriber ID', 'Subscriber Name', 'Bill ID', 'Amount', 'Collection Date', 'Address', 'Connection Type', 'Discount', 'Received By', 'Collected By'];
      rows = filteredData.map((item) => [
        item.internetId || '-', // Subscriber ID (was missing, so columns shifted left)
        item.subscriberName,
        item.billId || '',
        item.amount.toFixed(2),
        // OLD: item.collectionDate (raw ISO value) - now the same format as the table
        item.collectionDate ? format(new Date(item.collectionDate), 'dd MMM yyyy') : '',
        item.address || '',
        item.connectionType,
        formatConnectionDiscount(item),
        item.method || '',
        item.collectedBy || '',
      ]);
    }

    // A real Excel file (.xlsx): every value stays in its own cell.
    // OLD: a plain .csv joined with commas and no quoting, so spreadsheet apps
    // split "Transaction Type", "08 Dec 2026" and "House 433, Street 19" into
    // several columns and the data shifted under the wrong headers.
    // const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    // const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    // const url = URL.createObjectURL(blob);
    // const link = document.createElement('a');
    // link.href = url;
    // link.setAttribute('download', `subscriber-report-${format(new Date(), 'yyyy-MM-dd')}.csv`);
    // document.body.appendChild(link);
    // link.click();
    // document.body.removeChild(link);
    // URL.revokeObjectURL(url);
    const amountCols = headers
      .map((h, i) => (/^(amount|total amount)/i.test(h) ? i : -1))
      .filter((i) => i >= 0);
    const sheetRows = rows.map((r) =>
      r.map((cell, i) => {
        // Amounts as numbers so Excel can add them up.
        if (amountCols.includes(i) && cell !== '' && !Number.isNaN(Number(cell))) return Number(cell);
        return cell ?? '';
      }),
    );
    const ws = XLSX.utils.aoa_to_sheet([headers, ...sheetRows]);
    ws['!cols'] = headers.map((h, i) => {
      const longest = sheetRows.reduce((m, r) => Math.max(m, String(r[i] ?? '').length), h.length);
      return { wch: Math.min(Math.max(longest + 2, 10), 40) };
    });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Subscriber Report');
    XLSX.writeFile(wb, `subscriber-report${selectedFileSuffix}-${format(new Date(), 'yyyy-MM-dd')}.xlsx`);
  };

  const handlePrint = () => {
    setShowInvoice(true);
  };

  if (showInvoice) {
    const accent = { title: 'text-blue-600', border: 'border-blue-600', headerBg: 'bg-blue-600', rowHover: 'hover:bg-blue-50/50' };

    if (reportType === 'system-dates') {
      return (
        <div className="p-6">
          <SubscriberReportInvoice<SystemDateRow>
            title="SUBSCRIBER REPORT"
            subtitle={`From: ${format(filterFromDate, 'dd MMM yyyy')} — To: ${format(filterToDate, 'dd MMM yyyy')}`}
            accent={accent}
            data={filteredData.map(toSystemDateRow)}
            columns={systemDatesInvoiceColumns()}
            emptyMessage="No collection records found for the selected criteria."
            onBack={() => setShowInvoice(false)}
          />
        </div>
      );
    }

    if (reportType === 'internet-package-amount') {
      return (
        <div className="p-6">
          <SubscriberReportInvoice<InternetPackageRow>
            title="SUBSCRIBER REPORT"
            subtitle={`From: ${format(filterFromDate, 'dd MMM yyyy')} — To: ${format(filterToDate, 'dd MMM yyyy')}`}
            accent={accent}
            data={filteredData.map(toInternetPackageRow)}
            columns={internetPackageInvoiceColumns()}
            emptyMessage="No collection records found for the selected criteria."
            onBack={() => setShowInvoice(false)}
          />
        </div>
      );
    }

    if (reportType === 'with-package') {
      return (
        <div className="p-6">
          <SubscriberReportInvoice<PackageWiseRow>
            title="SUBSCRIBER REPORT"
            subtitle={`From: ${format(filterFromDate, 'dd MMM yyyy')} — To: ${format(filterToDate, 'dd MMM yyyy')}`}
            accent={accent}
            data={packageWiseData}
            columns={withPackageInvoiceColumns()}
            emptyMessage="No collection records found for the selected criteria."
            onBack={() => setShowInvoice(false)}
          />
        </div>
      );
    }

    const columns: InvoiceColumn<CollectionRecord>[] = reportType === 'transaction-wise'
      ? [
          { header: '#', render: (_: CollectionRecord, i: number) => <span className="font-mono text-xs text-gray-500">{i + 1}</span> },
          { header: 'Transaction Type', render: (r) => <span className="font-semibold capitalize">{r.transactionType}</span> },
          { header: 'Subscriber ID', render: (r) => r.internetId || '-' },
          { header: 'Subscriber Name', render: (r) => <span className="font-semibold">{r.subscriberName}</span> },
          { header: 'Bill ID', render: (r) => (r.billId > 0 ? r.billId : '-') },
          { header: 'Amount (PKR)', align: 'right', render: (r) => r.amount.toLocaleString() },
          { header: 'Collection Date', render: (r) => (r.collectionDate ? format(new Date(r.collectionDate), 'dd MMM yyyy') : '-') },
          { header: 'Address', render: (r) => r.address || '-' },
          { header: 'Connection Type', render: (r) => <span className="capitalize">{r.connectionType}</span> },
          { header: 'Received By', render: (r) => r.method || '-' },
          { header: 'Collected By', render: (r) => r.collectedBy || '-' },
          { header: 'Transaction ID', render: (r) => r.transactionId || '-' },
        ]
      : reportType === 'sublocality-wise'
      ? [
          { header: '#', render: (_: CollectionRecord, i: number) => <span className="font-mono text-xs text-gray-500">{i + 1}</span> },
          { header: 'Sublocality', render: (r) => <span className="font-semibold capitalize">{r.sublocality}</span> },
          { header: 'Subscriber ID', render: (r) => r.internetId || '-' },
          { header: 'Subscriber Name', render: (r) => <span className="font-semibold">{r.subscriberName}</span> },
          { header: 'Bill ID', render: (r) => (r.billId > 0 ? r.billId : '-') },
          { header: 'Amount (PKR)', align: 'right', render: (r) => r.amount.toLocaleString() },
          { header: 'Collection Date', render: (r) => (r.collectionDate ? format(new Date(r.collectionDate), 'dd MMM yyyy') : '-') },
          { header: 'Address', render: (r) => r.address || '-' },
          { header: 'Connection Type', render: (r) => <span className="capitalize">{r.connectionType}</span> },
          { header: 'Received By', render: (r) => r.method || '-' },
          { header: 'Collected By', render: (r) => r.collectedBy || '-' },
          { header: 'Transaction ID', render: (r) => r.transactionId || '-' },
        ]
      : reportType === 'package-wise'
      ? [
          { header: '#', render: (_: CollectionRecord, i: number) => <span className="font-mono text-xs text-gray-500">{i + 1}</span> },
          { header: 'Package', render: (r) => <span className="font-semibold capitalize">{r.packageName}</span> },
          { header: 'Subscriber ID', render: (r) => r.internetId || '-' },
          { header: 'Subscriber Name', render: (r) => <span className="font-semibold">{r.subscriberName}</span> },
          { header: 'Bill ID', render: (r) => (r.billId > 0 ? r.billId : '-') },
          { header: 'Amount (PKR)', align: 'right', render: (r) => r.amount.toLocaleString() },
          { header: 'Collection Date', render: (r) => (r.collectionDate ? format(new Date(r.collectionDate), 'dd MMM yyyy') : '-') },
          { header: 'Address', render: (r) => r.address || '-' },
          { header: 'Connection Type', render: (r) => <span className="capitalize">{r.connectionType}</span> },
          { header: 'Received By', render: (r) => r.method || '-' },
          { header: 'Collected By', render: (r) => r.collectedBy || '-' },
          { header: 'Transaction ID', render: (r) => r.transactionId || '-' },
        ]
      : [
          { header: '#', render: (_: CollectionRecord, i: number) => <span className="font-mono text-xs text-gray-500">{i + 1}</span> },
          { header: 'Subscriber ID', render: (r) => r.internetId || '-' },
          { header: 'Subscriber Name', render: (r) => <span className="font-semibold">{r.subscriberName}</span> },
          { header: 'Bill ID', render: (r) => (r.billId > 0 ? r.billId : '-') },
          { header: 'Amount (PKR)', align: 'right', render: (r) => r.amount.toLocaleString() },
          { header: 'Collection Date', render: (r) => (r.collectionDate ? format(new Date(r.collectionDate), 'dd MMM yyyy') : '-') },
          { header: 'Address', render: (r) => r.address || '-' },
          { header: 'Connection Type', render: (r) => <span className="capitalize">{r.connectionType}</span> },
          ...(reportType === 'discount'
            ? [{ header: 'Discount', render: (r: CollectionRecord) => <span className="capitalize">{formatConnectionDiscount(r)}</span> }]
            : []),
          { header: 'Collected By', render: (r) => r.collectedBy || '-' },
        ];

    return (
      <div className="p-6">
        <SubscriberReportInvoice<CollectionRecord>
          // OLD: title="SUBSCRIBER REPORT" and data={filteredData}
          title={selectedLabel ? `SUBSCRIBER REPORT - ${selectedLabel.toUpperCase()}` : 'SUBSCRIBER REPORT'}
          subtitle={`From: ${format(filterFromDate, 'dd MMM yyyy')} — To: ${format(filterToDate, 'dd MMM yyyy')}`}
          accent={accent}
          data={exportRecords}
          columns={columns}
          emptyMessage="No collection records found for the selected criteria."
          onBack={() => setShowInvoice(false)}
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6 p-6">
      <style jsx global>{`
        @media print {
          body * { visibility: hidden; }
          .print-report, .print-report * { visibility: visible; }
          .print-report { position: absolute; left: 0; top: 0; width: 100%; }
          .no-print { display: none !important; }
        }
      `}</style>

      {/* Header */}
      <div className="flex items-center gap-3 no-print">
        <div className="rounded-xl bg-gradient-to-br from-blue-500 to-cyan-600 p-2.5 shadow-sm">
          <Wallet className="h-5 w-5 text-white" />
        </div>
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Subscriber Report</h1>
          <p className="text-sm text-muted-foreground">View and manage subscriber collections</p>
        </div>
      </div>
      <div className="h-0.5 bg-gradient-to-r from-blue-500/50 via-cyan-500/30 to-transparent no-print" />

      {/* Summary Cards */}
      {can('summary') && (
      <div className="grid gap-4 md:grid-cols-3 no-print">
        <div className="group rounded-xl border bg-card p-4 transition-all duration-300 hover:-translate-y-0.5 hover:shadow-lg">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-muted-foreground">Total Records</p>
              <p className="text-2xl font-bold mt-1">{totalRecords}</p>
            </div>
            <div className="rounded-lg bg-gradient-to-br from-blue-500 to-cyan-600 p-2.5 text-white shadow-sm transition-all duration-300 group-hover:scale-110 group-hover:shadow-md">
              <Wallet className="h-5 w-5" />
            </div>
          </div>
        </div>
        <div className="group rounded-xl border bg-card p-4 transition-all duration-300 hover:-translate-y-0.5 hover:shadow-lg">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-muted-foreground">Total Amount</p>
              <p className="text-2xl font-bold mt-1">PKR {totalAmount.toLocaleString()}</p>
            </div>
            <div className="rounded-lg bg-gradient-to-br from-amber-500 to-orange-600 p-2.5 text-white shadow-sm transition-all duration-300 group-hover:scale-110 group-hover:shadow-md">
              <Wallet className="h-5 w-5" />
            </div>
          </div>
        </div>
        {reportType === 'discount' && (
          <div className="group rounded-xl border bg-card p-4 transition-all duration-300 hover:-translate-y-0.5 hover:shadow-lg">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs font-medium text-muted-foreground">Total Discount Given</p>
                <p className="text-2xl font-bold mt-1 text-emerald-600 dark:text-emerald-400">PKR {totalDiscount.toLocaleString()}</p>
              </div>
              <div className="rounded-lg bg-gradient-to-br from-emerald-500 to-green-600 p-2.5 text-white shadow-sm transition-all duration-300 group-hover:scale-110 group-hover:shadow-md">
                <Wallet className="h-5 w-5" />
              </div>
            </div>
          </div>
        )}
      </div>
      )}

      {/* Filter Card */}
      {can('filters') && (
      <Card className="no-print transition-all duration-300 hover:shadow-md">
        <CardContent className="pt-6">
          <div className="grid grid-cols-1 md:grid-cols-6 gap-4">
            <div className="space-y-2">
              <Label>From Date</Label>
              <Popover open={filterFromDateOpen} onOpenChange={setFilterFromDateOpen}>
                <PopoverTrigger asChild>
                  <Button variant="outline" className={cn('w-full justify-start text-left font-normal', !filterFromDate && 'text-muted-foreground')}>
                    <CalendarIcon className="mr-2 h-4 w-4" />
                    {filterFromDate ? format(filterFromDate, 'PPP') : 'Pick a date'}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0">
                  <Calendar mode="single" selected={filterFromDate} onSelect={(date) => { if (date) { setFilterFromDate(date); setFilterFromDateOpen(false); } }} initialFocus />
                </PopoverContent>
              </Popover>
            </div>

            <div className="space-y-2">
              <Label>To Date</Label>
              <Popover open={filterToDateOpen} onOpenChange={setFilterToDateOpen}>
                <PopoverTrigger asChild>
                  <Button variant="outline" className={cn('w-full justify-start text-left font-normal', !filterToDate && 'text-muted-foreground')}>
                    <CalendarIcon className="mr-2 h-4 w-4" />
                    {filterToDate ? format(filterToDate, 'PPP') : 'Pick a date'}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0">
                  <Calendar mode="single" selected={filterToDate} onSelect={(date) => { if (date) { setFilterToDate(date); setFilterToDateOpen(false); } }} initialFocus />
                </PopoverContent>
              </Popover>
            </div>

            <div className="space-y-2">
              <Label>Report Type</Label>
              <Select value={reportType} onValueChange={setReportType}>
                <SelectTrigger><SelectValue placeholder="Select type" /></SelectTrigger>
                <SelectContent portal={false}>
                  {SUBSCRIBER_REPORT_TYPE_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label>Sublocality</Label>
              <Select value={sublocality} onValueChange={setSublocality}>
                <SelectTrigger><SelectValue placeholder="Select sublocality" /></SelectTrigger>
                <SelectContent portal={false}>
                  <SelectItem value="all">All</SelectItem>
                  {allSublocalities.map((loc) => (
                    <SelectItem key={loc} value={loc}>{loc}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label>Connection Type</Label>
              <Select value={connectionType} onValueChange={setConnectionType}>
                <SelectTrigger><SelectValue placeholder="Select type" /></SelectTrigger>
                <SelectContent portal={false}>
                  <SelectItem value="both">Both</SelectItem>
                  <SelectItem value="internet">Internet</SelectItem>
                  <SelectItem value="tv_cable">TV Cable</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label>Collected By</Label>
              <Select value={selectedUser} onValueChange={setSelectedUser}>
                <SelectTrigger><SelectValue placeholder="Select user" /></SelectTrigger>
                <SelectContent portal={false}>
                  <SelectItem value="all">All</SelectItem>
                  {allUsers.map((user) => (
                    <SelectItem key={user} value={user}>{user}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="mt-4 flex flex-col sm:flex-row items-end sm:items-center gap-3">
            <Button
              onClick={() => {
                setShowReport(true);
                setCurrentPage(1);
              }}
              className="bg-blue-600 hover:bg-blue-700 text-white font-semibold"
            >
              <Wallet className="mr-2 h-4 w-4" />
              Show Report
            </Button>
            {showReport && (
              <Button variant="outline" onClick={() => setShowReport(false)}>
                Reset
              </Button>
            )}
          </div>
        </CardContent>
      </Card>
      )}

      {/* Printable Report Section */}
      <div className="print-report">
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between mb-6">
              <div>
                <h2 className="text-xl font-bold">Collection History</h2>
                <p className="text-sm text-muted-foreground mt-1">
                  From: {format(filterFromDate, 'dd MMM yyyy')} — To: {format(filterToDate, 'dd MMM yyyy')}
                </p>
              </div>
              {can('export') && (
              <div className="flex gap-2 no-print">
                <Button variant="outline" size="sm" onClick={handlePrint} disabled={!showReport}>
                  <Printer className="mr-2 h-4 w-4" />
                  {selectedLabel ? `Print ${selectedLabel}` : 'Print'}
                </Button>
                <Button variant="outline" size="sm" onClick={exportExcel} disabled={!showReport}>
                  <Download className="mr-2 h-4 w-4" />
                  {selectedLabel ? `Excel ${selectedLabel}` : 'Excel'}
                </Button>
              </div>
              )}
            </div>

            {!showReport ? (
              <div className="text-center py-8 text-muted-foreground">
                Select the filters above and press the Show Report button to generate the report.
              </div>
            ) : loading ? (
              <div className="flex items-center justify-center h-32">
                <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
              </div>
            ) : filteredData.length === 0 ? (
              <div className="text-center py-8 text-muted-foreground">
                No collection records found for the selected criteria.
              </div>
            ) : (
              <>
                <div className="min-w-0 overflow-x-auto">
                  {reportType === 'system-dates' ? (
                    <SubscriberSystemDatesTable rows={paginatedData.map(toSystemDateRow)} />
                  ) : reportType === 'internet-package-amount' ? (
                    <SubscriberInternetPackageTable rows={paginatedData.map(toInternetPackageRow)} />
                  ) : reportType === 'with-package' ? (
                    <SubscriberWithPackageTable rows={packageWiseData} />
                  ) : reportType === 'transaction-wise' || reportType === 'sublocality-wise' || reportType === 'package-wise' ? (
                    (() => {
                      const grouped = reportType === 'transaction-wise' ? transactionWiseGrouped : reportType === 'sublocality-wise' ? sublocalityWiseGrouped : packageWiseGrouped;
                      const groupLabel = reportType === 'transaction-wise' ? 'Transaction Type' : reportType === 'sublocality-wise' ? 'Sublocality' : 'Package';
                      return (
                    <div className="space-y-6">
                      <div className="rounded-xl border bg-card overflow-hidden">
                        <div className="px-4 py-3 border-b bg-muted/30">
                          <h3 className="text-base font-bold">{groupLabel} Summary</h3>
                          <p className="text-xs text-muted-foreground mt-0.5">Total collections grouped by {groupLabel.toLowerCase()}</p>
                        </div>
                        <div className="divide-y">
                          {grouped.map((group) => (
                            // OLD: a plain <div>; now a button that shows only this entry's subscribers.
                            <button
                              type="button"
                              key={group.key}
                              onClick={() => setSelectedGroup((cur) => (cur === group.key ? null : group.key))}
                              aria-pressed={selectedGroup === group.key}
                              title={selectedGroup === group.key ? 'Show all' : `Show only ${group.key}`}
                              className={cn(
                                'flex w-full items-center justify-between px-4 py-3 text-left transition-colors hover:bg-muted/40',
                                selectedGroup === group.key && 'bg-blue-50 ring-2 ring-inset ring-blue-500 dark:bg-blue-950/40',
                              )}
                            >
                              <div className="flex items-center gap-3">
                                <div className="rounded-lg bg-gradient-to-br from-blue-500 to-cyan-600 p-2 text-white shadow-sm">
                                  <Wallet className="h-4 w-4" />
                                </div>
                                <div>
                                  <p className="font-semibold capitalize">{group.key}</p>
                                  <p className="text-xs text-muted-foreground">{group.subscriberCount} subscriber{group.subscriberCount !== 1 ? 's' : ''} &middot; {group.records.length} record{group.records.length !== 1 ? 's' : ''}</p>
                                </div>
                              </div>
                              <div className="text-right">
                                <p className="text-lg font-bold">PKR {group.totalAmount.toLocaleString()}</p>
                                <p className="text-[11px] text-blue-600 dark:text-blue-400">
                                  {selectedGroup === group.key ? 'Showing · click to show all' : 'Click to view'}
                                </p>
                              </div>
                            </button>
                          ))}
                        </div>
                      </div>

                      {selectedGroup && (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-blue-200 bg-blue-50 px-4 py-2 text-sm dark:border-blue-900 dark:bg-blue-950/40">
                          <span>
                            Showing only <span className="font-semibold capitalize">{selectedGroup}</span>
                          </span>
                          <Button variant="outline" size="sm" onClick={() => setSelectedGroup(null)}>
                            Show all
                          </Button>
                        </div>
                      )}

                      {/* OLD: grouped.map(...) showed every entry's table */}
                      {grouped.filter((group) => !selectedGroup || group.key === selectedGroup).map((group) => (
                        <div key={group.key} className="rounded-xl border bg-card overflow-hidden">
                          <div className="flex items-center justify-between px-4 py-3 border-b bg-muted/30">
                            <div className="flex items-center gap-2">
                              <h3 className="text-base font-bold capitalize">{group.key}</h3>
                              <span className="rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-semibold text-blue-700 dark:bg-blue-900/30 dark:text-blue-400">
                                {group.records.length} record{group.records.length !== 1 ? 's' : ''}
                              </span>
                            </div>
                            <span className="text-sm font-bold">PKR {group.totalAmount.toLocaleString()}</span>
                          </div>
                          <Table>
                            <TableHeader>
                              <TableRow>
                                <TableHead>#</TableHead>
                                <TableHead>Subscriber ID</TableHead>
                                <TableHead>Subscriber Name</TableHead>
                                <TableHead>Bill ID</TableHead>
                                <TableHead>Amount (PKR)</TableHead>
                                <TableHead>Collection Date</TableHead>
                                <TableHead>Address</TableHead>
                                <TableHead>Connection Type</TableHead>
                                <TableHead>Received By</TableHead>
                                <TableHead>Collected By</TableHead>
                                <TableHead>Transaction ID</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {group.records.map((item, i) => (
                                <TableRow key={item.id}>
                                  <TableCell className="text-muted-foreground">{i + 1}</TableCell>
                                   <TableCell className="text-xs text-muted-foreground">{item.internetId || '-'}</TableCell>
                                  <TableCell className="font-medium">
                                    {item.connectionId ? (
                                      <Link
                                        href={`/crm/subscriber-detail?connectionId=${item.connectionId}`}
                                        className="text-blue-600 hover:underline dark:text-blue-400"
                                      >
                                        {item.subscriberName}
                                      </Link>
                                    ) : (
                                      <span>{item.subscriberName}</span>
                                    )}
                                  </TableCell>
                                  <TableCell>{item.billId > 0 ? item.billId : '-'}</TableCell>
                                  <TableCell className="font-medium">{item.amount.toLocaleString()}</TableCell>
                                  <TableCell>{item.collectionDate ? format(new Date(item.collectionDate), 'dd MMM yyyy') : '-'}</TableCell>
                                  <TableCell className="text-xs text-muted-foreground max-w-[140px] truncate" title={item.address}>{item.address || '-'}</TableCell>
                                  <TableCell className="capitalize">{item.connectionType}</TableCell>
                                  <TableCell>{item.method || '-'}</TableCell>
                                  <TableCell>{item.collectedBy || '-'}</TableCell>
                                  <TableCell className="text-xs text-muted-foreground">{item.transactionId || '-'}</TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                        </div>
                      ))}
                    </div>
                  );
                })()
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>#</TableHead>
                        <TableHead>Subscriber ID</TableHead>
                        <TableHead>Subscriber Name</TableHead>
                        <TableHead>Bill ID</TableHead>
                        <TableHead>Amount</TableHead>
                        <TableHead>Collection Date</TableHead>
                        <TableHead>Address</TableHead>
                        <TableHead>Connection Type</TableHead>
                        {reportType === 'discount' && <TableHead>Discount</TableHead>}
                        <TableHead>Received By</TableHead>
                        <TableHead>Collected By</TableHead>
                        {!isGroupedReport && <TableHead className="text-right">Actions</TableHead>}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {paginatedData.map((item, i) => (
                        <TableRow key={item.id}>
                          <TableCell className="text-muted-foreground">{showAll ? i + 1 : (safePage - 1) * pageSize + i + 1}</TableCell>
                           <TableCell className="text-xs text-muted-foreground">{item.internetId || '-'}</TableCell>
                          <TableCell className="font-medium">
                            {item.connectionId ? (
                              <Link
                                href={`/crm/subscriber-detail?connectionId=${item.connectionId}`}
                                className="text-blue-600 hover:underline dark:text-blue-400"
                              >
                                {item.subscriberName}
                              </Link>
                            ) : (
                              <span className="font-medium">{item.subscriberName}</span>
                            )}
                          </TableCell>
                          <TableCell>{item.billId > 0 ? item.billId : '-'}</TableCell>
                          <TableCell>PKR {item.amount.toLocaleString()}</TableCell>
                          <TableCell>{item.collectionDate ? format(new Date(item.collectionDate), 'dd MMM yyyy') : '-'}</TableCell>
                          <TableCell className="text-xs text-muted-foreground max-w-[140px] truncate" title={item.address}>{item.address || '---'}</TableCell>
                          <TableCell>{item.connectionType}</TableCell>
                          {reportType === 'discount' && <TableCell>{formatConnectionDiscount(item)}</TableCell>}
                          <TableCell className="capitalize">{item.method}</TableCell>
                          <TableCell>{item.collectedBy || '---'}</TableCell>
                          {!isGroupedReport && (
                            <TableCell className="text-right">
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8 text-muted-foreground hover:text-red-600 hover:bg-red-50"
                                onClick={() => handleDelete(item)}
                                title="Delete entry"
                              >
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            </TableCell>
                          )}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                  )}
                </div>

                {/* Pagination */}
                {reportType !== 'transaction-wise' && reportType !== 'sublocality-wise' && (
                <div className="flex flex-col sm:flex-row items-center justify-between gap-3 mt-4 no-print">
                  <div className="text-sm text-muted-foreground">
                    Showing {paginatedData.length === 0 ? 0 : (showAll ? 1 : (safePage - 1) * pageSize + 1)} to {Math.min(safePage * pageSize, filteredData.length)} of {filteredData.length} records
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="flex items-center gap-2">
                      <Label className="text-sm text-muted-foreground">Show</Label>
                      <Select
                        value={showAll ? 'all' : String(pageSize)}
                        onValueChange={(value) => {
                          if (value === 'all') {
                            setShowAll(true);
                          } else {
                            setShowAll(false);
                            setPageSize(parseInt(value));
                          }
                        }}
                      >
                        <SelectTrigger className="w-24"><SelectValue /></SelectTrigger>
                        <SelectContent portal={false}>
                          {PAGE_SIZE_OPTIONS.map((size) => (
                            <SelectItem key={size} value={String(size)}>{size}</SelectItem>
                          ))}
                          <SelectItem value="all">All</SelectItem>
                        </SelectContent>
                      </Select>
                      <Label className="text-sm text-muted-foreground">entries</Label>
                    </div>
                    <div className="flex items-center gap-1">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setCurrentPage((prev) => Math.max(1, prev - 1))}
                        disabled={safePage === 1}
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </Button>
                      <span className="px-2 text-sm text-muted-foreground">
                        Page {safePage} of {totalPages}
                      </span>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setCurrentPage((prev) => Math.min(totalPages, prev + 1))}
                        disabled={safePage === totalPages}
                      >
                        <ChevronRight className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                </div>
                )}
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}



