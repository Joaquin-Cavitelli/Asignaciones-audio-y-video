import type { MeetingException } from '../types';

const WEEKDAYS_ES = [
  'Domingo',
  'Lunes',
  'Martes',
  'Miércoles',
  'Jueves',
  'Viernes',
  'Sábado',
];

const WEEKDAYS_SHORT_ES = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

const MONTHS_SHORT_ES = [
  'ENE',
  'FEB',
  'MAR',
  'ABR',
  'MAY',
  'JUN',
  'JUL',
  'AGO',
  'SEP',
  'OCT',
  'NOV',
  'DIC',
];

const MONTHS_LONG_ES = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

export function parseIsoDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function toIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getTodayIso(): string {
  return toIsoDate(new Date());
}

export function addDaysIso(iso: string, days: number): string {
  const d = parseIsoDate(iso);
  d.setDate(d.getDate() + days);
  return toIsoDate(d);
}

export function diffDaysIso(fromIso: string, toIso: string): number {
  const a = parseIsoDate(fromIso).getTime();
  const b = parseIsoDate(toIso).getTime();
  return Math.round((b - a) / (1000 * 60 * 60 * 24));
}

export function formatWeekdayEs(iso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const d = parseIsoDate(iso);
  return WEEKDAYS_ES[d.getDay()] || '';
}

export function formatDayMonthEs(iso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const d = parseIsoDate(iso);
  return `${d.getDate()} ${MONTHS_SHORT_ES[d.getMonth()] || ''}`;
}

export function formatFullDateEs(iso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  return `${formatWeekdayEs(iso)} ${formatDayMonthEs(iso)}`;
}

export function formatLongDateEs(iso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const d = parseIsoDate(iso);
  const weekday = WEEKDAYS_ES[d.getDay()] || '';
  const month = MONTHS_LONG_ES[d.getMonth()] || '';
  return `${weekday} ${d.getDate()} de ${month} de ${d.getFullYear()}`;
}

export function getWeekdayName(dayIndex: number): string {
  return WEEKDAYS_ES[dayIndex] || '';
}

export function getWeekdayShort(dayIndex: number): string {
  return WEEKDAYS_SHORT_ES[dayIndex] || '';
}

export interface TargetMeetingDate {
  date: string;
  isSpecial: boolean;
  title: string;
}

export function computeMeetingDatesInRange(
  startDate: string,
  endDate: string,
  habitualDays: number[],
  exceptions: MeetingException[]
): TargetMeetingDate[] {
  if (!startDate || !endDate || startDate > endDate) return [];

  const exceptionByDate = new Map<string, MeetingException>();
  for (const ex of exceptions) {
    exceptionByDate.set(ex.date, ex);
  }

  const results: TargetMeetingDate[] = [];
  let cursor = startDate;
  let guard = 0;

  while (cursor <= endDate && guard < 366) {
    guard += 1;
    const d = parseIsoDate(cursor);
    const weekday = d.getDay();
    const ex = exceptionByDate.get(cursor);

    if (ex) {
      if (ex.type === 'special') {
        results.push({
          date: cursor,
          isSpecial: true,
          title: ex.label,
        });
      }
      // If ex.type === 'cancel', skip habitual date
    } else if (habitualDays.includes(weekday)) {
      results.push({
        date: cursor,
        isSpecial: false,
        title: '',
      });
    }

    cursor = addDaysIso(cursor, 1);
  }

  return results;
}

/**
 * Maps any date within a Monday..Sunday week to the configured meeting day
 * for either midweek (Mon-Fri, default Thursday=4) or weekend (Sat-Sun, default Saturday=6).
 */
export function snapDateToMeetingDay(
  isoDate: string,
  meetingKind: 'midweek' | 'weekend',
  habitualDays: number[] = [4, 6]
): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const d = parseIsoDate(isoDate);
  // Offset from Monday of the same week (Mon=0..Sun=6)
  const monIndex = (d.getDay() + 6) % 7;
  const monday = addDaysIso(isoDate, -monIndex);

  const midweekDay = habitualDays.find((day) => day >= 1 && day <= 5) ?? 4;
  const weekendDay = habitualDays.find((day) => day === 6 || day === 0) ?? 6;

  const targetWeekday = meetingKind === 'midweek' ? midweekDay : weekendDay;
  const targetOffsetFromMonday = (targetWeekday + 6) % 7;
  return addDaysIso(monday, targetOffsetFromMonday);
}
