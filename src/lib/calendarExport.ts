import { addDaysIso } from './dateUtils';

export interface MemberCalendarEvent {
  date: string; // YYYY-MM-DD
  meetingTitle?: string;
  techRoles: string[];
  extraRoles: string[];
}

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function foldIcsLine(line: string): string {
  // RFC 5545 specifies 75 octets max per line; folding conservatively by chars handles UTF-8 safely
  const maxLen = 68;
  if (line.length <= maxLen) return line;
  const parts: string[] = [];
  let idx = 0;
  while (idx < line.length) {
    parts.push((idx === 0 ? '' : ' ') + line.slice(idx, idx + (idx === 0 ? maxLen : maxLen - 1)));
    idx += idx === 0 ? maxLen : maxLen - 1;
  }
  return parts.join('\r\n');
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatUtcStamp(date: Date): string {
  return (
    date.getUTCFullYear() +
    pad2(date.getUTCMonth() + 1) +
    pad2(date.getUTCDate()) +
    'T' +
    pad2(date.getUTCHours()) +
    pad2(date.getUTCMinutes()) +
    pad2(date.getUTCSeconds()) +
    'Z'
  );
}

function formatIcsDateValue(isoDate: string): string {
  return isoDate.replace(/-/g, '');
}

function slugifyForUid(value: string): string {
  return (
    value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'integrante'
  );
}

export function buildMemberCalendarIcs(params: {
  personName: string;
  organizationName?: string;
  meetingTime?: string;
  events: MemberCalendarEvent[];
}): string {
  const dtStamp = formatUtcStamp(new Date());
  const personSlug = slugifyForUid(params.personName);

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Asignaciones AV//Calendario Personal//ES',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcsText(`Asignaciones - ${params.personName}`)}`,
  ];

  for (const ev of params.events) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ev.date)) continue;
    const allRoles = [...ev.techRoles, ...ev.extraRoles];
    if (allRoles.length === 0) continue;

    const startDateVal = formatIcsDateValue(ev.date);
    const endDateVal = formatIcsDateValue(addDaysIso(ev.date, 1));

    const summary = allRoles.join(' + ');

    const descParts: string[] = [`Integrante: ${params.personName}`];
    if (ev.techRoles.length > 0) {
      descParts.push(`Asignación técnica: ${ev.techRoles.join(', ')}`);
    }
    if (ev.extraRoles.length > 0) {
      descParts.push(`Asignación del programa: ${ev.extraRoles.join(', ')}`);
    }
    if (ev.meetingTitle) {
      descParts.push(`Reunión: ${ev.meetingTitle}`);
    }

    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${ev.date}-${personSlug}@asignaciones-av`);
    lines.push(`DTSTAMP:${dtStamp}`);
    lines.push(`DTSTART;VALUE=DATE:${startDateVal}`);
    lines.push(`DTEND;VALUE=DATE:${endDateVal}`);
    lines.push('TRANSP:TRANSPARENT');
    lines.push(`SUMMARY:${escapeIcsText(summary)}`);
    lines.push(`DESCRIPTION:${escapeIcsText(descParts.join('\n'))}`);
    lines.push('BEGIN:VALARM');
    lines.push('ACTION:DISPLAY');
    lines.push(`DESCRIPTION:${escapeIcsText(summary)}`);
    lines.push('TRIGGER:-PT15H');
    lines.push('END:VALARM');
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');

  return lines.map(foldIcsLine).join('\r\n') + '\r\n';
}

export function downloadMemberCalendarIcs(params: {
  personName: string;
  organizationName?: string;
  meetingTime?: string;
  events: MemberCalendarEvent[];
}): { count: number; fileName: string } {
  const validEvents = params.events.filter(
    (ev) => ev.techRoles.length > 0 || ev.extraRoles.length > 0
  );
  if (validEvents.length === 0) {
    return { count: 0, fileName: '' };
  }

  const icsContent = buildMemberCalendarIcs({
    ...params,
    events: validEvents,
  });

  const slug = slugifyForUid(params.personName);
  const fileName = `asignaciones-${slug}.ics`;
  const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);

  return { count: validEvents.length, fileName };
}
