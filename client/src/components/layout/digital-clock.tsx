'use client';

import { AlertTriangle, CheckCircle2, Clock } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { CLOCK_WARN_MS, pkParts, useServerClock } from '@/lib/server-clock';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const pad = (n: number) => String(n).padStart(2, '0');

function formatPk(d: Date) {
  const p = pkParts(d);
  const h12 = p.hours % 12 === 0 ? 12 : p.hours % 12;
  return {
    hm: `${pad(h12)}:${pad(p.minutes)}`,
    ss: pad(p.seconds),
    ampm: p.hours < 12 ? 'AM' : 'PM',
    date: `${DAYS[p.weekday]}, ${pad(p.day)} ${MONTHS[p.month - 1]} ${p.year}`,
  };
}

function describeOffset(ms: number): string {
  const abs = Math.abs(ms);
  const mins = Math.round(abs / 60000);
  let amount: string;
  if (mins < 60) amount = `${mins} minute${mins === 1 ? '' : 's'}`;
  else if (mins < 60 * 48) {
    const h = Math.round(mins / 60);
    amount = `${h} hour${h === 1 ? '' : 's'}`;
  } else {
    const d = Math.round(mins / 1440);
    amount = `${d} day${d === 1 ? '' : 's'}`;
  }
  // offset = server - device: positive means the device is behind.
  return `${amount} ${ms > 0 ? 'behind' : 'ahead'}`;
}

/**
 * Live digital clock in Pakistan time (GMT+5) taken from the server's clock.
 * Shows a warning when this device's own clock is wrong; FinTrack uses the
 * correct time automatically either way.
 */
export function DigitalClock({ className }: { className?: string }) {
  const { now, offsetMs, synced } = useServerClock();
  const wrong = synced && Math.abs(offsetMs) > CLOCK_WARN_MS;

  if (!now) {
    // First render (server side / before mount): keep the space, no time yet.
    return <div className={cn('h-11 w-[150px]', className)} aria-hidden />;
  }

  const t = formatPk(now);
  const device = formatPk(new Date(now.getTime() - offsetMs));

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Pakistan time ${t.hm}:${t.ss} ${t.ampm}, ${t.date}${wrong ? '. Your device clock is wrong.' : ''}`}
          className={cn(
            'group relative flex items-center gap-2.5 rounded-xl border px-3 py-1.5 text-left shadow-sm transition-all duration-300 hover:shadow-md',
            wrong
              ? 'border-amber-400/70 bg-amber-50 dark:border-amber-500/50 dark:bg-amber-950/40'
              : 'border-emerald-500/25 bg-gradient-to-br from-emerald-50 to-white dark:from-emerald-950/40 dark:to-card',
            className,
          )}
        >
          <span
            className={cn(
              'flex h-7 w-7 shrink-0 items-center justify-center rounded-lg',
              wrong ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400' : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
            )}
          >
            {wrong ? <AlertTriangle className="h-4 w-4" /> : <Clock className="h-4 w-4" />}
          </span>
          <span className="flex flex-col leading-none">
            <span className="flex items-baseline gap-1 font-mono tabular-nums">
              <span className="text-base font-semibold tracking-tight text-foreground">{t.hm}</span>
              <span
                className={cn(
                  'text-xs font-medium',
                  wrong ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400',
                )}
              >
                :{t.ss}
              </span>
              <span className="ml-0.5 text-[10px] font-semibold text-muted-foreground">{t.ampm}</span>
            </span>
            <span className="mt-1 hidden text-[10px] font-medium text-muted-foreground lg:block">
              {t.date} · PKT
            </span>
          </span>
          {wrong && (
            <span className="absolute -right-1 -top-1 flex h-2.5 w-2.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400 opacity-75" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-amber-500" />
            </span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 text-sm">
        <div className="space-y-3">
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Pakistan Time (GMT+5)</p>
            <p className="mt-1 font-mono text-2xl font-semibold tabular-nums">
              {t.hm}:{t.ss} <span className="text-sm text-muted-foreground">{t.ampm}</span>
            </p>
            <p className="text-xs text-muted-foreground">{t.date}</p>
          </div>
          {!synced ? (
            <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
              Checking the time with the server…
            </p>
          ) : wrong ? (
            <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-200">
              <p className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="h-3.5 w-3.5" /> Your device clock is wrong
              </p>
              <p className="mt-1">
                It is {describeOffset(offsetMs)} (device shows {device.hm} {device.ampm}, {device.date}).
              </p>
              <p className="mt-1">FinTrack is using the correct time automatically. Please fix your device&apos;s date and time settings.</p>
            </div>
          ) : (
            <p className="flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="h-3.5 w-3.5" /> Your device clock is correct.
            </p>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
