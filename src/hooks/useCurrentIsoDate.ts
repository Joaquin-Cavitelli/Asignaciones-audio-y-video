import { useEffect, useState } from 'react';
import { getTodayIso } from '../lib/dateUtils';

export function useCurrentIsoDate(): string {
  const [todayIso, setTodayIso] = useState<string>(() => getTodayIso());

  useEffect(() => {
    let midnightTimer: number | undefined;

    const syncDate = () => {
      const next = getTodayIso();
      setTodayIso((prev) => (prev === next ? prev : next));
    };

    const scheduleNextMidnight = () => {
      if (midnightTimer !== undefined) {
        window.clearTimeout(midnightTimer);
      }
      const now = new Date();
      const nextMidnight = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() + 1,
        0,
        0,
        0,
        150
      );
      const msUntilMidnight = Math.max(1000, nextMidnight.getTime() - now.getTime());
      midnightTimer = window.setTimeout(() => {
        syncDate();
        scheduleNextMidnight();
      }, msUntilMidnight);
    };

    const handleResume = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      syncDate();
      scheduleNextMidnight();
    };

    syncDate();
    scheduleNextMidnight();

    const intervalId = window.setInterval(syncDate, 60_000);
    document.addEventListener('visibilitychange', handleResume);
    window.addEventListener('focus', handleResume);
    window.addEventListener('pageshow', handleResume);

    return () => {
      if (midnightTimer !== undefined) {
        window.clearTimeout(midnightTimer);
      }
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleResume);
      window.removeEventListener('focus', handleResume);
      window.removeEventListener('pageshow', handleResume);
    };
  }, []);

  return todayIso;
}
