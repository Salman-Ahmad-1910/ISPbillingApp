'use client';

import { useState, useMemo, useEffect } from 'react';
import { IdBall } from '@/components/shared/id-ball';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { format } from 'date-fns';
import { cn } from '@/lib/utils';
import { useCompany } from '@/context/company-context';
import { useGenericQuery } from '@/hooks/api/use-generic-query';
import { FileText, CalendarIcon, Eye, Download, Printer, BarChart3, ClipboardCheck, ScrollText, Search, DollarSign, Loader2, MoreHorizontal, Pencil, Trash2 } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import { AccountEntryPrintDialog } from './_components/account-entry-print-dialog';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { useQueryClient } from '@tanstack/react-query';
import api from '@/lib/api';
import { smartMatch } from '@/lib/search';
import { exportToExcel, type ExportColumn } from '@/components/shared/table-export';
import type { RecoveryOfficer, Staff } from '@/lib/types';

// Normalises an entry date to "yyyy-MM-dd" so the From/To filters compare
// whole days. Entry dates are free-form strings: some carry a time
// ("2026-10-30T10:15:00Z", "2026-10-30 10:15") or use dd/MM/yyyy, and a plain
// string compare then dropped entries on the selected To day.
const toYMD = (raw: unknown): string => {
  const s = String(raw ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  const d = new Date(s);
  return isNaN(d.getTime()) ? s : format(d, 'yyyy-MM-dd');
};

interface AccountHead {
  id: string;
  masterAccount: string;
  accountType: string;
}

interface SubHead {
  id: string;
  subMasterAccount: string;
  masterAccountId: string;
  masterAccount: string;
  accountType: string;
}

interface TransactionType {
  id: string;
  paymentChannel: string;
  transaction: string;
}

interface AccountEntry {
  id: string;
  head: string;
  subHead: string;
  description: string;
  date: string;
  addBy: string;
  editBy: string;
  amount: number;
  transactionType: string;
}

export default function AccountReportsPage() {
  const { companyId } = useCompany();

  const { data: apiEntries = [], isLoading, refetch: refetchEntries } = useGenericQuery<any>('accounts/entries', companyId ?? undefined);
  const { data: apiHeads = [] } = useGenericQuery<any>('accounts/heads', companyId ?? undefined);
  const { data: apiSubHeads = [] } = useGenericQuery<any>('accounts/sub-heads', companyId ?? undefined);
  const { data: apiTxnTypes = [] } = useGenericQuery<any>('billing/transaction-types', companyId ?? undefined);
  const { data: staff = [] } = useGenericQuery<Staff>('hr/staff', companyId ?? undefined);
  const { data: recoveryOfficers = [] } = useGenericQuery<RecoveryOfficer>('admin/recovery-officers', companyId ?? undefined);

  const [entriesList, setEntriesList] = useState<AccountEntry[]>([]);
  const [headsList, setHeadsList] = useState<AccountHead[]>([]);
  const [subHeadsList, setSubHeadsList] = useState<SubHead[]>([]);
  const [txnTypesList, setTxnTypesList] = useState<TransactionType[]>([]);

  useEffect(() => {
    if (Array.isArray(apiEntries) && apiEntries.length > 0) setEntriesList(apiEntries);
  }, [apiEntries]);
  useEffect(() => {
    if (Array.isArray(apiHeads) && apiHeads.length > 0) setHeadsList(apiHeads);
  }, [apiHeads]);
  useEffect(() => {
    if (Array.isArray(apiSubHeads) && apiSubHeads.length > 0) setSubHeadsList(apiSubHeads);
  }, [apiSubHeads]);
  useEffect(() => {
    if (Array.isArray(apiTxnTypes) && apiTxnTypes.length > 0) setTxnTypesList(apiTxnTypes);
  }, [apiTxnTypes]);

  // Filters
  const [filterHead, setFilterHead] = useState('All');
  const [filterSubHead, setFilterSubHead] = useState('All');
  const [filterUser, setFilterUser] = useState('All');
  const [filterTxnType, setFilterTxnType] = useState('All');
  const [fromDate, setFromDate] = useState<Date | undefined>();
  const [fromDateOpen, setFromDateOpen] = useState(false);
  const [toDate, setToDate] = useState<Date | undefined>();
  const [toDateOpen, setToDateOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [showReport, setShowReport] = useState(false);

  // Print single entry dialog
  const [printEntry, setPrintEntry] = useState<AccountEntry | null>(null);
  const [isPrintDialogOpen, setIsPrintDialogOpen] = useState(false);

  // Edit/Delete state
  const [editingEntry, setEditingEntry] = useState<AccountEntry | null>(null);
  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false);
  const [formHeadId, setFormHeadId] = useState('');
  const [formSubHeadId, setFormSubHeadId] = useState('');
  const [formDate, setFormDate] = useState<Date | undefined>();
  const [formDateOpen, setFormDateOpen] = useState(false);
  const [formDescription, setFormDescription] = useState('');
  const [formAmount, setFormAmount] = useState('');
  const [formTxnTypeId, setFormTxnTypeId] = useState('');
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const usersList = useMemo(() => {
    const names = new Set<string>();
    entriesList.forEach(e => { if (e.addBy) names.add(e.addBy); });
    if (Array.isArray(staff)) staff.forEach((s: any) => { if (s?.name) names.add(s.name); });
    if (Array.isArray(recoveryOfficers)) recoveryOfficers.forEach((o: any) => { if (o?.name) names.add(o.name); });
    return [...names];
  }, [entriesList, staff, recoveryOfficers]);

  const getHeadName = (headId: string) => headsList.find(h => h.id === headId)?.masterAccount || headId;
  const getSubHeadName = (subHeadId: string) => subHeadsList.find(s => s.id === subHeadId)?.subMasterAccount || subHeadId;
  const getTxnTypeName = (txnTypeId: string) => txnTypesList.find(t => t.id === txnTypeId)?.paymentChannel || txnTypeId;

  // Sub heads of the chosen Account Head only. Two heads can each have a sub
  // head with the same name (e.g. "Food"), so listing every sub head let the
  // user pick one that belongs to another head and the report came out empty.
  const filterSubHeadOptions = useMemo(
    () => (filterHead === 'All' ? subHeadsList : subHeadsList.filter(s => s.masterAccountId === filterHead)),
    [filterHead, subHeadsList],
  );
  const handleFilterHeadChange = (headId: string) => {
    setFilterHead(headId);
    if (headId !== 'All' && filterSubHead !== 'All') {
      const keeps = subHeadsList.some(s => s.id === filterSubHead && s.masterAccountId === headId);
      if (!keeps) setFilterSubHead('All');
    }
  };

  // Filtering
  const filteredData = useMemo(() => {
    return entriesList.filter(e => {
      if (filterHead !== 'All' && e.head !== filterHead) return false;
      if (filterSubHead !== 'All' && e.subHead !== filterSubHead) return false;
      if (filterUser !== 'All' && e.addBy !== filterUser) return false;
      if (filterTxnType !== 'All' && e.transactionType !== filterTxnType) return false;
      // OLD (compared the raw date string, so the To day could be excluded):
      // if (fromDate) { const from = format(fromDate, 'yyyy-MM-dd'); if (e.date < from) return false; }
      // if (toDate) { const to = format(toDate, 'yyyy-MM-dd'); if (e.date > to) return false; }
      const entryDay = toYMD(e.date);
      if (fromDate && entryDay < format(fromDate, 'yyyy-MM-dd')) return false;
      if (toDate && entryDay > format(toDate, 'yyyy-MM-dd')) return false;
      if (search && !smartMatch(search, [], [getHeadName(e.head), getSubHeadName(e.subHead), e.description])) return false;
      return true;
    });
  }, [entriesList, filterHead, filterSubHead, filterUser, filterTxnType, fromDate, toDate, search, headsList, subHeadsList]);

  const totalAmount = filteredData.reduce((s, e) => s + e.amount, 0);

  // Selecting a date must always take effect. Previously the To Date calendar
  // disabled every day before the From Date, so picking an earlier To Date did
  // nothing at all (the field stayed on "Pick date" and the table looked
  // unfiltered). Instead, keep the range valid by dropping the opposite bound
  // when it would make From > To.
  const handleFromSelect = (d: Date | undefined) => {
    if (!d) return;
    setFromDate(d);
    setFromDateOpen(false);
    if (toDate && format(d, 'yyyy-MM-dd') > format(toDate, 'yyyy-MM-dd')) {
      setToDate(undefined);
    }
  };

  const handleToSelect = (d: Date | undefined) => {
    if (!d) return;
    setToDate(d);
    setToDateOpen(false);
    if (fromDate && format(d, 'yyyy-MM-dd') < format(fromDate, 'yyyy-MM-dd')) {
      setFromDate(undefined);
    }
  };

  const handlePrintAll = () => {
    const params = new URLSearchParams();
    if (filterHead !== 'All') params.set('head', filterHead);
    if (filterSubHead !== 'All') params.set('subHead', filterSubHead);
    if (filterUser !== 'All') params.set('user', filterUser);
    if (filterTxnType !== 'All') params.set('txnType', filterTxnType);
    if (fromDate) params.set('from', format(fromDate, 'yyyy-MM-dd'));
    if (toDate) params.set('to', format(toDate, 'yyyy-MM-dd'));
    if (search) params.set('search', search);
    window.open(`/accounts/account-reports/print?${params.toString()}`, '_blank');
  };

  // Excel export of the entries matching the current filters (same rows as
  // the report table / Print All).
  const handleExportExcel = () => {
    const columns: ExportColumn[] = [
      { key: 'sr', header: '#', getValue: (r) => filteredData.indexOf(r) + 1 },
      { key: 'date', header: 'Date' },
      { key: 'head', header: 'Head', getValue: (r) => getHeadName(r.head) },
      { key: 'subHead', header: 'Sub Head', getValue: (r) => getSubHeadName(r.subHead) },
      { key: 'description', header: 'Description', getValue: (r) => r.description ?? '' },
      { key: 'amount', header: 'Amount (PKR)', getValue: (r) => Number(r.amount) || 0 },
      { key: 'transactionType', header: 'Transaction Type', getValue: (r) => getTxnTypeName(r.transactionType) },
      { key: 'addBy', header: 'Add By', getValue: (r) => r.addBy ?? '' },
    ];
    exportToExcel(
      filteredData,
      columns,
      'Account-Report', // helper appends _<date>.xlsx
      'Account Report',
      toast,
    );
  };

  const handlePrintSingle = (entry: AccountEntry) => {
    setPrintEntry(entry);
    setIsPrintDialogOpen(true);
  };

  const subHeadOptions = useMemo(() => {
    if (!formHeadId) return [];
    return subHeadsList.filter(s => s.masterAccountId === formHeadId);
  }, [formHeadId, subHeadsList]);

  const openEditDialog = (entry: AccountEntry) => {
    setEditingEntry(entry);
    setFormHeadId(entry.head);
    setFormSubHeadId(entry.subHead);
    setFormDate(new Date(entry.date));
    setFormDescription(entry.description);
    setFormAmount(String(entry.amount));
    setFormTxnTypeId(entry.transactionType);
    setIsEditDialogOpen(true);
  };

  const handleEditSave = async () => {
    if (!editingEntry || !formHeadId || !formSubHeadId || !formAmount) return;
    try {
      await api.put(`/accounts/entries/${editingEntry.id}`, {
        head: formHeadId,
        subHead: formSubHeadId,
        description: formDescription,
        date: formDate ? format(formDate, 'yyyy-MM-dd') : editingEntry.date,
        addBy: editingEntry.addBy,
        editBy: 'Admin',
        amount: parseFloat(formAmount),
        transactionType: formTxnTypeId,
      });
      queryClient.invalidateQueries({ queryKey: ['accounts/entries', companyId] });
      toast({ title: 'Success', description: 'Entry updated.' });
      setIsEditDialogOpen(false);
      setEditingEntry(null);
    } catch (error: any) {
      toast({ variant: 'destructive', title: 'Error', description: error.response?.data?.message || 'Failed to update' });
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await api.delete(`/accounts/entries/${id}`);
      queryClient.invalidateQueries({ queryKey: ['accounts/entries', companyId] });
      toast({ title: 'Success', description: 'Entry deleted.' });
    } catch (error: any) {
      toast({ variant: 'destructive', title: 'Error', description: error.response?.data?.message || 'Failed to delete' });
    }
  };

  const fd = fromDate ? format(fromDate, 'dd MMM yyyy') : '';
  const td = toDate ? format(toDate, 'dd MMM yyyy') : '';

  if (isLoading) {
    return (
      <div className="flex h-[50vh] items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
          <p className="text-sm text-muted-foreground animate-pulse">Loading account entries...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6 p-6">
      <div className="flex items-center gap-3">
        <div className="rounded-lg bg-gradient-to-br from-violet-500 to-purple-600 p-2.5 text-white shadow-sm">
          <FileText className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Account Reports</h1>
          <p className="text-sm text-muted-foreground">View and print account entries by period</p>
        </div>
      </div>

      <div className="h-0.5 bg-gradient-to-r from-violet-500/50 via-purple-500/30 to-transparent" />

      {/* Summary Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="group rounded-xl border bg-card p-4 transition-all duration-300 hover:-translate-y-0.5 hover:shadow-lg">
          <div className="flex items-center gap-3">
            <div className="rounded-lg bg-gradient-to-br from-violet-500 to-purple-600 p-2.5 text-white shadow-sm transition-all duration-300 group-hover:scale-110 group-hover:shadow-md">
              <BarChart3 className="h-5 w-5" />
            </div>
            <div>
              <p className="text-xs font-medium text-muted-foreground">Entries Found</p>
              <p className="text-2xl font-bold">{filteredData.length}</p>
            </div>
          </div>
        </div>
        <div className="group rounded-xl border bg-card p-4 transition-all duration-300 hover:-translate-y-0.5 hover:shadow-lg">
          <div className="flex items-center gap-3">
            <div className="rounded-lg bg-gradient-to-br from-emerald-500 to-green-600 p-2.5 text-white shadow-sm transition-all duration-300 group-hover:scale-110 group-hover:shadow-md">
              <ClipboardCheck className="h-5 w-5" />
            </div>
            <div>
              <p className="text-xs font-medium text-muted-foreground">Total Amount</p>
              <p className="text-2xl font-bold text-emerald-600 dark:text-emerald-400">PKR {totalAmount.toLocaleString()}</p>
            </div>
          </div>
        </div>
        <div className="group rounded-xl border bg-card p-4 transition-all duration-300 hover:-translate-y-0.5 hover:shadow-lg">
          <div className="flex items-center gap-3">
            <div className="rounded-lg bg-gradient-to-br from-blue-500 to-cyan-600 p-2.5 text-white shadow-sm transition-all duration-300 group-hover:scale-110 group-hover:shadow-md">
              <ScrollText className="h-5 w-5" />
            </div>
            <div>
              <p className="text-xs font-medium text-muted-foreground">Period</p>
              <p className="text-lg font-bold">{fd} - {td}</p>
            </div>
          </div>
        </div>
      </div>

      {/* Filters */}
      <Card className="transition-all duration-300 hover:shadow-md">
        <CardContent className="pt-6">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
            <div className="space-y-2">
              <Label>Account Head</Label>
              {/* OLD: onValueChange={setFilterHead} */}
              <Select value={filterHead} onValueChange={handleFilterHeadChange}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent portal={false}>
                  <SelectItem value="All">All</SelectItem>
                  {headsList.map(h => <SelectItem key={h.id} value={h.id}>{h.masterAccount}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Sub Head</Label>
              <Select value={filterSubHead} onValueChange={setFilterSubHead}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent portal={false}>
                  <SelectItem value="All">All</SelectItem>
                  {/* OLD: {subHeadsList.map(...)} listed sub heads of every head */}
                  {filterSubHeadOptions.map(s => <SelectItem key={s.id} value={s.id}>{s.subMasterAccount}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>User</Label>
              <Select value={filterUser} onValueChange={setFilterUser}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent portal={false}>
                  <SelectItem value="All">All</SelectItem>
                  {usersList.map(u => <SelectItem key={u} value={u}>{u}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Transaction Type</Label>
              <Select value={filterTxnType} onValueChange={setFilterTxnType}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent portal={false}>
                  <SelectItem value="All">All</SelectItem>
                  {txnTypesList.map(t => <SelectItem key={t.id} value={t.id}>{t.paymentChannel}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>From Date</Label>
              <Popover open={fromDateOpen} onOpenChange={setFromDateOpen}>
                <PopoverTrigger asChild>
                  <Button variant="outline" className={cn('w-full justify-start text-left font-normal overflow-hidden whitespace-nowrap', !fromDate && 'text-muted-foreground')}>
                    <CalendarIcon className="mr-2 h-4 w-4 shrink-0" />
                    <span className="truncate">{fromDate ? format(fromDate, 'dd MMM yyyy') : 'Pick date'}</span>
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0">
                  <Calendar mode="single" selected={fromDate} onSelect={handleFromSelect} initialFocus />
                </PopoverContent>
              </Popover>
            </div>
            <div className="space-y-2">
              <Label>To Date</Label>
              <Popover open={toDateOpen} onOpenChange={setToDateOpen}>
                <PopoverTrigger asChild>
                  <Button variant="outline" className={cn('w-full justify-start text-left font-normal overflow-hidden whitespace-nowrap', !toDate && 'text-muted-foreground')}>
                    <CalendarIcon className="mr-2 h-4 w-4 shrink-0" />
                    <span className="truncate">{toDate ? format(toDate, 'dd MMM yyyy') : 'Pick date'}</span>
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0">
                  <Calendar mode="single" selected={toDate} onSelect={handleToSelect} initialFocus />
                </PopoverContent>
              </Popover>
            </div>
          </div>

          <div className="flex items-center gap-3 mt-6">
            <Button
              onClick={async () => {
                await refetchEntries();
                setShowReport(true);
              }}
              className="bg-gradient-to-r from-emerald-500 to-green-600 text-white shadow-sm hover:from-emerald-600 hover:to-green-700"
            >
              <Eye className="mr-2 h-4 w-4" />
              Show
            </Button>
            <Button variant="outline" onClick={handlePrintAll}>
              <Printer className="mr-2 h-4 w-4" />
              Print All
            </Button>
            {/* OLD: <Button variant="outline"> — had no onClick, so it did nothing */}
            <Button variant="outline" onClick={handleExportExcel}>
              <Download className="mr-2 h-4 w-4" />
              Excel
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Report Table */}
      {showReport && (
        <Card className="transition-all duration-300 hover:shadow-md">
          <CardContent className="pt-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-xl font-bold">Account Entries</h2>
              <div className="relative max-w-xs">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Search..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="pl-8"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>#</TableHead>
                    <TableHead>Date</TableHead>
                    <TableHead>Head</TableHead>
                    <TableHead>Sub Head</TableHead>
                    <TableHead>Description</TableHead>
                    <TableHead>Amount (PKR)</TableHead>
                    <TableHead>Transaction Type</TableHead>
                    <TableHead>Add By</TableHead>
                    <TableHead></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredData.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={9} className="text-center py-8 text-muted-foreground">
                        No entries found for the selected filters.
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredData.map((item, idx) => (
                      <TableRow key={item.id}>
                        <TableCell><IdBall value={idx + 1} label="#" /></TableCell>
                        <TableCell>{item.date}</TableCell>
                        <TableCell className="font-medium">{getHeadName(item.head)}</TableCell>
                        <TableCell>{getSubHeadName(item.subHead)}</TableCell>
                        <TableCell className="max-w-[200px] truncate">{item.description}</TableCell>
                        <TableCell className="font-semibold">{item.amount.toLocaleString()}</TableCell>
                        <TableCell>{getTxnTypeName(item.transactionType)}</TableCell>
                        <TableCell>{item.addBy}</TableCell>
                        <TableCell>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="ghost" size="icon" className="h-8 w-8">
                                <MoreHorizontal className="h-4 w-4" />
                              </Button>
                            </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onClick={() => openEditDialog(item)}>
                              <Pencil className="mr-2 h-4 w-4" />
                              Edit Entry
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => handlePrintSingle(item)}>
                              <Printer className="mr-2 h-4 w-4" />
                              Print Entry
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem className="text-destructive" onClick={() => handleDelete(item.id)}>
                              <Trash2 className="mr-2 h-4 w-4" />
                              Delete Entry
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                          </DropdownMenu>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>

            {filteredData.length > 0 && (
              <div className="mt-4 text-right text-sm text-muted-foreground">
                Total: <span className="font-bold text-foreground">PKR {totalAmount.toLocaleString()}</span> ({filteredData.length} entries)
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Single Entry Print Dialog */}
      <AccountEntryPrintDialog
        isOpen={isPrintDialogOpen}
        onClose={() => { setIsPrintDialogOpen(false); setPrintEntry(null); }}
        entry={printEntry}
        headsList={headsList}
        subHeadsList={subHeadsList}
        txnTypesList={txnTypesList}
      />

      {/* Edit Entry Dialog */}
      <Dialog open={isEditDialogOpen} onOpenChange={(open) => { if (!open) { setIsEditDialogOpen(false); setEditingEntry(null); } }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Edit Account Entry</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Account Head</Label>
                <Select value={formHeadId} onValueChange={(v) => { setFormHeadId(v); const m = subHeadsList.filter(s => s.masterAccountId === v); setFormSubHeadId(m.length > 0 ? m[0].id : ''); }}>
                  <SelectTrigger><SelectValue placeholder="Select head" /></SelectTrigger>
                  <SelectContent portal={false}>
                    {headsList.map(h => <SelectItem key={h.id} value={h.id}>{h.masterAccount}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Sub Account Head</Label>
                <Select value={formSubHeadId} onValueChange={setFormSubHeadId} disabled={!formHeadId}>
                  <SelectTrigger><SelectValue placeholder="Select sub head" /></SelectTrigger>
                  <SelectContent portal={false}>
                    {subHeadOptions.map(s => <SelectItem key={s.id} value={s.id}>{s.subMasterAccount}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-2">
              <Label>Date</Label>
              <Popover open={formDateOpen} onOpenChange={setFormDateOpen}>
                <PopoverTrigger asChild>
                  <Button variant="outline" className={cn('w-full justify-start text-left font-normal overflow-hidden whitespace-nowrap', !formDate && 'text-muted-foreground')}>
                    <CalendarIcon className="mr-2 h-4 w-4 shrink-0" />
                    <span className="truncate">{formDate ? format(formDate, 'dd MMM yyyy') : 'Pick date'}</span>
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0">
                  <Calendar mode="single" selected={formDate} onSelect={(d) => { setFormDate(d); setFormDateOpen(false); }} initialFocus />
                </PopoverContent>
              </Popover>
            </div>
            <div className="space-y-2">
              <Label>Description</Label>
              <Textarea placeholder="Enter description..." value={formDescription} onChange={(e) => setFormDescription(e.target.value)} rows={3} />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Amount</Label>
                <Input type="number" placeholder="Enter amount" value={formAmount} onChange={(e) => setFormAmount(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label>Transaction Type</Label>
                <Select value={formTxnTypeId} onValueChange={setFormTxnTypeId}>
                  <SelectTrigger><SelectValue placeholder="Select type" /></SelectTrigger>
                  <SelectContent portal={false}>
                    {txnTypesList.map(t => <SelectItem key={t.id} value={t.id}>{t.paymentChannel}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => { setIsEditDialogOpen(false); setEditingEntry(null); }}>Cancel</Button>
              <Button onClick={handleEditSave} disabled={!formHeadId || !formSubHeadId || !formAmount} className="bg-gradient-to-r from-emerald-500 to-green-600 text-white shadow-sm hover:from-emerald-600 hover:to-green-700">
                Update
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
