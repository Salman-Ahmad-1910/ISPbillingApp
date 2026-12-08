// Server-corrected Pakistan time (GMT+5).
//
// A device's own clock can be wrong (wrong date, wrong time zone), which used
// to save payments on the wrong day. The server's clock is trusted (NTP), so we
// measure how far this device is off from it and correct every reading.
// If the server can't be reached the device clock is used, still shown in
// Pakistan time (UTC+5) whatever time zone the device is set to.

import { useEffect, useState } from 'react';

const PK_OFFSET_MS = 5 * 60 * 60 * 1000; // Pakistan: fixed UTC+5, no DST
const RESYNC_MS = 5 * 60 * 1000; // re-check the server every 5 minutes
export const CLOCK_WARN_MS = 2 * 60 * 1000; // warn when the device is off by > 2 min

let offsetMs = 0; // server time minus device time
let synced = false;
let lastSync = 0;
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((fn) => {
    try {
      fn();
    } catch {
      /* ignore */
    }
  });
}

/** Fetch the server time and update the device offset. Safe to call often. */
export function syncServerClock(force = false): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (inflight) return inflight;
  if (!force && synced && Date.now() - lastSync < RESYNC_MS) return Promise.resolve();

  const base = process.env.NEXT_PUBLIC_BACKEND_URL || '';
  inflight = (async () => {
    try {
      const t0 = Date.now();
      const res = await fetch(`${base}/time`, { cache: 'no-store' });
      const t1 = Date.now();
      if (!res.ok) return;
      const data = await res.json();
      const serverMs = Number(data?.unixMs);
      if (!Number.isFinite(serverMs) || serverMs <= 0) return;
      // Assume the server read its clock halfway through the round trip.
      offsetMs = serverMs - (t0 + t1) / 2;
      synced = true;
      lastSync = t1;
      notify();
    } catch {
      // Offline / server unreachable: keep the last known offset.
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

/** Current time from the server's clock (device clock + measured offset). */
export function serverNow(): Date {
  return new Date(Date.now() + offsetMs);
}

/** How far the device clock is off (ms). Positive = device is behind. */
export function clockOffsetMs(): number {
  return offsetMs;
}

export function isClockSynced(): boolean {
  return synced;
}

export interface PkParts {
  year: number;
  month: number; // 1-12
  day: number;
  hours: number; // 0-23
  minutes: number;
  seconds: number;
  weekday: number; // 0 = Sunday
}

/** Break a moment into Pakistan-time parts (independent of device time zone). */
export function pkParts(d: Date = serverNow()): PkParts {
  const p = new Date(d.getTime() + PK_OFFSET_MS);
  return {
    year: p.getUTCFullYear(),
    month: p.getUTCMonth() + 1,
    day: p.getUTCDate(),
    hours: p.getUTCHours(),
    minutes: p.getUTCMinutes(),
    seconds: p.getUTCSeconds(),
    weekday: p.getUTCDay(),
  };
}

/** Today's date in Pakistan from the server-corrected clock, as YYYY-MM-DD. */
export function pkToday(): string {
  const p = pkParts();
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/**
 * Ticks every second with the server-corrected time. Starts a server sync on
 * mount, every 5 minutes, and whenever the tab becomes visible again.
 */
export function useServerClock() {
  const [now, setNow] = useState<Date | null>(null); // null until mounted (avoids SSR mismatch)
  const [, setVersion] = useState(0);

  useEffect(() => {
    const onSync = () => setVersion((v) => v + 1);
    listeners.add(onSync);
    syncServerClock();

    setNow(serverNow());
    const tick = setInterval(() => setNow(serverNow()), 1000);
    const resync = setInterval(() => syncServerClock(true), RESYNC_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') syncServerClock(true);
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      listeners.delete(onSync);
      clearInterval(tick);
      clearInterval(resync);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  return { now, offsetMs, synced };
}
