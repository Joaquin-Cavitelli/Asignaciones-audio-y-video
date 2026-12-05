import { snapDateToMeetingDay } from './dateUtils';
import type { ParsedPdfAssignment, ParsedPdfMeeting, TeamPerson } from '../types';

export interface RawPdfTextItem {
  x: number;
  y: number;
  str: string;
}

export interface PdfRow {
  y: number;
  items: RawPdfTextItem[];
  text: string;
}

interface RawExtractedAssignment {
  rawPersonName: string;
  assignmentType: string;
  section: string;
  meetingKind: 'midweek' | 'weekend';
}

interface MemberMatchResult {
  matchedPersonId: string | null;
  confidence: 'high' | 'medium' | 'low';
  score: number;
  isTeamMatch: boolean;
}

export interface LocalPdfParseResult {
  meetings: ParsedPdfMeeting[];
  warnings: string[];
  filteredOutCount: number;
}

const MONTHS_ES: Record<string, number> = {
  enero: 1,
  ene: 1,
  febrero: 2,
  feb: 2,
  marzo: 3,
  mar: 3,
  abril: 4,
  abr: 4,
  mayo: 5,
  may: 5,
  junio: 6,
  jun: 6,
  julio: 7,
  jul: 7,
  agosto: 8,
  ago: 8,
  septiembre: 9,
  setiembre: 9,
  sep: 9,
  sept: 9,
  octubre: 10,
  oct: 10,
  noviembre: 11,
  nov: 11,
  diciembre: 12,
  dic: 12,
};

const NON_PERSON_TOKENS = [
  'conductor/lector',
  'sala auxiliar',
  'auditorio principal',
  'consejero sala b',
  'presidente',
  'oracion',
  'oración',
  'presidencia',
  'lectura',
  'programa para la reunion',
  'programa para la reunión',
  'lectura semanal de la biblia',
  '#error!',
];

export function normalizePersonText(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/th/g, 't')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isLikelyPersonName(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length < 3) return false;
  const norm = normalizePersonText(trimmed);
  if (!norm || norm.length < 3) return false;
  if (/^\d+$/.test(norm)) return false;
  if (/^\(\s*\d+\s*min/i.test(trimmed)) return false;
  if (/^\d+\s*min/i.test(norm)) return false;
  if (NON_PERSON_TOKENS.some((tok) => normalizePersonText(tok) === norm)) return false;
  if (norm.includes('conductor') && norm.includes('lector')) return false;
  return /[a-z]{2,}/.test(norm);
}

function doesSurnameRestMatch(
  rawRest: string[],
  aliasRest: string[]
): {
  matched: boolean;
  exactFull: boolean;
  prefixFull: boolean;
  initialOnly: boolean;
} {
  if (rawRest.length === 0 || aliasRest.length === 0) {
    return { matched: false, exactFull: false, prefixFull: false, initialOnly: false };
  }

  if (rawRest.join(' ') === aliasRest.join(' ')) {
    const hasFull = rawRest.some((t) => t.length >= 2);
    return {
      matched: true,
      exactFull: hasFull,
      prefixFull: false,
      initialOnly: !hasFull,
    };
  }

  let exactFull = false;
  let prefixFull = false;
  let initialOnly = false;

  for (const r of rawRest) {
    for (const a of aliasRest) {
      if (r === a && r.length >= 2) {
        exactFull = true;
      } else if (
        r.length >= 4 &&
        a.length >= 4 &&
        (r.startsWith(a) || a.startsWith(r))
      ) {
        prefixFull = true;
      } else if (a.length === 1 && r.startsWith(a)) {
        initialOnly = true;
      } else if (r.length === 1 && a.startsWith(r)) {
        initialOnly = true;
      }
    }
  }

  const matched = exactFull || prefixFull || initialOnly;
  return { matched, exactFull, prefixFull, initialOnly };
}

function scoreMemberCandidate(rawTokens: string[], aliasTokens: string[]): {
  score: number;
  isInitialOnly: boolean;
} {
  if (rawTokens.length === 0 || aliasTokens.length === 0) {
    return { score: 0, isInitialOnly: false };
  }

  const rawJoined = rawTokens.join(' ');
  const aliasJoined = aliasTokens.join(' ');
  if (rawJoined === aliasJoined) {
    return { score: 100, isInitialOnly: false };
  }

  const rawFirst = rawTokens[0];
  const aliasFirst = aliasTokens[0];
  const rawRest = rawTokens.slice(1);
  const aliasRest = aliasTokens.slice(1);

  let firstScore = 0;
  let firstIsInitial = false;
  if (rawFirst === aliasFirst) {
    firstScore = 60;
  } else if (
    rawFirst.length >= 4 &&
    aliasFirst.length >= 4 &&
    (rawFirst.startsWith(aliasFirst) || aliasFirst.startsWith(rawFirst))
  ) {
    firstScore = 40;
  } else if (
    aliasFirst.length === 1 &&
    aliasRest.length >= 1 &&
    rawFirst.startsWith(aliasFirst)
  ) {
    firstScore = 36;
    firstIsInitial = true;
  } else {
    return { score: 0, isInitialOnly: false };
  }

  if (aliasTokens.length === 1) {
    return {
      score: firstScore === 60 ? 78 : 52,
      isInitialOnly: false,
    };
  }

  if (rawRest.length === 0) {
    return { score: firstScore === 60 ? 55 : 35, isInitialOnly: true };
  }

  const surnameMatch = doesSurnameRestMatch(rawRest, aliasRest);
  if (!surnameMatch.matched) {
    return { score: 0, isInitialOnly: false };
  }

  if (firstIsInitial) {
    if (surnameMatch.exactFull) {
      return { score: 86, isInitialOnly: true };
    }
    return { score: 0, isInitialOnly: false };
  }

  if (surnameMatch.exactFull) {
    return { score: firstScore === 60 ? 98 : 75, isInitialOnly: false };
  }

  if (surnameMatch.prefixFull) {
    return { score: firstScore === 60 ? 84 : 62, isInitialOnly: false };
  }

  // Initial-only match (e.g. "Tomas M" vs "Tomas Maneiro", or "Thomas C" vs "Thomas Caseres")
  const aliasHasOnlyInitial = !aliasRest.some((t) => t.length >= 2);
  if (aliasHasOnlyInitial) {
    return { score: firstScore === 60 ? 88 : 65, isInitialOnly: true };
  }

  return { score: firstScore === 60 ? 82 : 60, isInitialOnly: true };
}

export function matchPersonToTeam(rawName: string, members: TeamPerson[]): MemberMatchResult {
  const norm = normalizePersonText(rawName);
  const rawTokens = norm.split(' ').filter(Boolean);
  if (rawTokens.length === 0) {
    return { matchedPersonId: null, confidence: 'low', score: 0, isTeamMatch: false };
  }

  const rawRest = rawTokens.slice(1);
  const evaluations: Array<{
    personId: string;
    score: number;
    isInitialOnly: boolean;
  }> = [];

  for (const m of members) {
    const forms = [m.name, ...(m.aliases || [])].filter(Boolean);
    const tokenForms = forms
      .map((form) => normalizePersonText(form).split(' ').filter(Boolean))
      .filter((tokens) => tokens.length > 0);

    let bestForMember = { score: 0, isInitialOnly: false };
    for (const aliasTokens of tokenForms) {
      const res = scoreMemberCandidate(rawTokens, aliasTokens);
      if (res.score > bestForMember.score) {
        bestForMember = res;
      }
    }

    if (bestForMember.score > 0 && rawRest.length > 0) {
      const fullSurnameForms = tokenForms.filter(
        (tokens) =>
          tokens.length >= 2 && tokens.slice(1).some((tok) => tok.length >= 2)
      );
      const initialSurnameForms = tokenForms.filter(
        (tokens) =>
          tokens.length >= 2 && !tokens.slice(1).some((tok) => tok.length >= 2)
      );

      if (fullSurnameForms.length > 0) {
        const matchesKnownFullSurname = fullSurnameForms.some(
          (tokens) => doesSurnameRestMatch(rawRest, tokens.slice(1)).matched
        );
        if (!matchesKnownFullSurname) {
          bestForMember = { score: 0, isInitialOnly: false };
        }
      } else if (initialSurnameForms.length > 0) {
        const matchesKnownInitial = initialSurnameForms.some(
          (tokens) => doesSurnameRestMatch(rawRest, tokens.slice(1)).matched
        );
        if (!matchesKnownInitial) {
          bestForMember = { score: 0, isInitialOnly: false };
        }
      }
    }

    if (bestForMember.score > 0) {
      evaluations.push({
        personId: m.id,
        score: bestForMember.score,
        isInitialOnly: bestForMember.isInitialOnly,
      });
    }
  }

  if (evaluations.length === 0) {
    return { matchedPersonId: null, confidence: 'low', score: 0, isTeamMatch: false };
  }

  evaluations.sort((a, b) => b.score - a.score);
  const top = evaluations[0];
  const second = evaluations[1];

  if (second && top.score - second.score <= 8) {
    return {
      matchedPersonId: null,
      confidence: 'medium',
      score: top.score,
      isTeamMatch: true,
    };
  }

  if (top.score >= 76) {
    return {
      matchedPersonId: top.personId,
      confidence: 'high',
      score: top.score,
      isTeamMatch: true,
    };
  }

  return {
    matchedPersonId: null,
    confidence: 'medium',
    score: top.score,
    isTeamMatch: true,
  };
}

function buildValidIsoDate(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  if (year < 2020 || year > 2100) return null;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day
  ) {
    return null;
  }
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function extractDateFromText(
  text: string,
  referenceYear: number
): { iso: string; rawLabel: string } | null {
  const numericFull = text.match(/\b(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})\b/);
  if (numericFull) {
    const day = Number(numericFull[1]);
    const month = Number(numericFull[2]);
    let year = Number(numericFull[3]);
    if (year < 100) year += 2000;
    const iso = buildValidIsoDate(year, month, day);
    if (iso) {
      return { iso, rawLabel: numericFull[0] };
    }
  }

  const textDate = text.match(
    /\b(\d{1,2})(?:\s*(?:al|-|–)\s*\d{1,2})?\s+de\s+([a-záéíóú]+)(?:\s+de\s+(\d{4}))?\b/i
  );
  if (textDate) {
    const day = Number(textDate[1]);
    const monthKey = normalizePersonText(textDate[2]);
    const month = MONTHS_ES[monthKey];
    const year = textDate[3] ? Number(textDate[3]) : referenceYear;
    if (month) {
      const iso = buildValidIsoDate(year, month, day);
      if (iso) {
        return { iso, rawLabel: textDate[0] };
      }
    }
  }

  const numericShort = text.match(/\b(\d{1,2})\/(\d{1,2})\b/);
  if (numericShort) {
    const day = Number(numericShort[1]);
    const month = Number(numericShort[2]);
    const iso = buildValidIsoDate(referenceYear, month, day);
    if (iso) {
      return { iso, rawLabel: numericShort[0] };
    }
  }

  return null;
}

export function clusterItemsIntoRows(items: RawPdfTextItem[]): PdfRow[] {
  if (items.length === 0) return [];
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: Array<{ ySum: number; count: number; y: number; items: RawPdfTextItem[] }> = [];

  for (const item of sorted) {
    const last = rows[rows.length - 1];
    if (last && Math.abs(last.y - item.y) <= 4.5) {
      last.items.push(item);
      last.ySum += item.y;
      last.count += 1;
      last.y = last.ySum / last.count;
    } else {
      rows.push({ ySum: item.y, count: 1, y: item.y, items: [item] });
    }
  }

  return rows.map((r) => {
    const ordered = r.items.sort((a, b) => a.x - b.x);
    return {
      y: r.y,
      items: ordered,
      text: ordered.map((i) => i.str.trim()).filter(Boolean).join(' '),
    };
  });
}

function extractValueAfterLabel(row: PdfRow, labelRegex: RegExp): string | null {
  for (let i = 0; i < row.items.length; i++) {
    const str = row.items[i].str.trim();
    const match = str.match(labelRegex);
    if (match) {
      const after = str.slice((match.index ?? 0) + match[0].length).replace(/^[:\s-]+/, '').trim();
      if (after) return after;
      const rightParts = row.items
        .slice(i + 1)
        .map((it) => it.str.trim())
        .filter(Boolean);
      if (rightParts.length > 0) {
        return rightParts.join(' ');
      }
      return null;
    }
  }
  return null;
}

function splitRow10Names(
  rightItems: RawPdfTextItem[],
  colSplitX: number,
  members: TeamPerson[]
): Array<{ name: string; role: 'Conductor de libro' | 'Lectura de libro' }> {
  const cleanItems = rightItems
    .map((it) => ({ ...it, str: it.str.trim() }))
    .filter((it) => isLikelyPersonName(it.str));

  if (cleanItems.length === 0) return [];

  if (cleanItems.length >= 2) {
    const leftOnes = cleanItems.filter((it) => it.x < colSplitX).map((it) => it.str);
    const rightOnes = cleanItems.filter((it) => it.x >= colSplitX).map((it) => it.str);

    if (leftOnes.length > 0 && rightOnes.length > 0) {
      return [
        { name: leftOnes.join(' '), role: 'Conductor de libro' },
        { name: rightOnes.join(' '), role: 'Lectura de libro' },
      ];
    }

    return [
      { name: cleanItems[0].str, role: 'Conductor de libro' },
      { name: cleanItems.slice(1).map((i) => i.str).join(' '), role: 'Lectura de libro' },
    ];
  }

  const single = cleanItems[0];
  const explicitParts = single.str.split(/\s{2,}|\/|\|/).map((s) => s.trim()).filter(Boolean);
  if (explicitParts.length >= 2) {
    return [
      { name: explicitParts[0], role: 'Conductor de libro' },
      { name: explicitParts.slice(1).join(' '), role: 'Lectura de libro' },
    ];
  }

  const words = single.str.split(/\s+/).filter(Boolean);
  if (words.length <= 2) {
    return [
      {
        name: single.str,
        role: single.x < colSplitX ? 'Conductor de libro' : 'Lectura de libro',
      },
    ];
  }

  let bestSplitIndex = Math.floor(words.length / 2);
  let bestCombinedScore = -1;

  for (let k = 1; k < words.length; k++) {
    const left = words.slice(0, k).join(' ');
    const right = words.slice(k).join(' ');
    const leftMatch = matchPersonToTeam(left, members);
    const rightMatch = matchPersonToTeam(right, members);

    const balanceBonus = k === 2 && words.length === 4 ? 5 : 0;
    const total =
      (leftMatch.isTeamMatch ? leftMatch.score : 0) +
      (rightMatch.isTeamMatch ? rightMatch.score : 0) +
      balanceBonus;

    if (total > bestCombinedScore) {
      bestCombinedScore = total;
      bestSplitIndex = k;
    }
  }

  if (bestCombinedScore <= 5 && words.length === 4) {
    bestSplitIndex = 2;
  }

  const leftName = words.slice(0, bestSplitIndex).join(' ');
  const rightName = words.slice(bestSplitIndex).join(' ');
  const out: Array<{ name: string; role: 'Conductor de libro' | 'Lectura de libro' }> = [];
  if (isLikelyPersonName(leftName)) out.push({ name: leftName, role: 'Conductor de libro' });
  if (isLikelyPersonName(rightName)) out.push({ name: rightName, role: 'Lectura de libro' });
  return out;
}

function extractSeamosPartSubtitle(descText: string): string {
  const clean = descText.replace(/^\d+\s*/, '').trim();
  if (!clean) return '';
  if (/empiece\s+conversaciones/i.test(clean)) return 'Empiece conversaciones';
  if (/hagamos\s+revisitas/i.test(clean)) return 'Hagamos revisitas';
  if (/hagamos\s+disc[ií]pulos/i.test(clean)) return 'Hagamos discípulos';
  if (/expliquemos\s+nuestras\s+creencias/i.test(clean)) return 'Expliquemos nuestras creencias';
  if (/qu[eé]\s+dir[ií]as/i.test(clean)) return '¿Qué dirías?';
  if (/discurso/i.test(clean)) return 'Discurso';
  return '';
}

function resolveConfiguredType(
  configuredTypes: string[],
  defaultLabel: string,
  matchFn: (normalized: string) => boolean
): string {
  const found = configuredTypes.find((t) => matchFn(normalizePersonText(t)));
  return found ? found.trim() : defaultLabel;
}

function parseProgramPageRows(
  rows: PdfRow[],
  members: TeamPerson[],
  referenceYear: number,
  extraAssignmentTypes: string[] = []
): {
  baseIsoDate: string;
  rawDateLabel: string;
  bibleReading: string;
  assignments: RawExtractedAssignment[];
} | null {
  let baseDate: { iso: string; rawLabel: string } | null = null;
  let bibleReading = '';

  for (const row of rows) {
    const upper = row.text.toUpperCase();
    if (upper.includes('TESOROS DE LA BIBLIA')) break;

    if (!baseDate) {
      const found = extractDateFromText(row.text, referenceYear);
      if (found) baseDate = found;
    }

    if (upper.includes('LECTURA SEMANAL DE LA BIBLIA')) {
      for (const item of row.items) {
        const t = item.str.trim();
        if (
          !/LECTURA SEMANAL/i.test(t) &&
          !/Presidente/i.test(t) &&
          !/^\d{1,2}[\/\-]\d{1,2}/.test(t) &&
          /[A-ZÁÉÍÓÚ]{3,}/.test(t)
        ) {
          bibleReading = t;
          break;
        }
      }
    }
  }

  if (!baseDate) {
    return null;
  }

  let salaAuxX = 421;
  let auditorioX = 507;
  for (const row of rows) {
    for (const item of row.items) {
      const lower = item.str.toLowerCase();
      if (lower.includes('sala auxiliar')) salaAuxX = item.x;
      if (lower.includes('auditorio principal')) auditorioX = item.x;
    }
  }
  const nameStartMinX = Math.max(350, salaAuxX - 45);
  const colSplitX = (salaAuxX + auditorioX) / 2;

  type Section = 'header' | 'tesoros' | 'seamos' | 'vida' | 'weekend';
  let section: Section = 'header';

  const headerTesorosAssignments: RawExtractedAssignment[] = [];
  const seamosAssignments: RawExtractedAssignment[] = [];
  const vidaWeekendAssignments: RawExtractedAssignment[] = [];
  const seamosRows: PdfRow[] = [];

  const getBucket = (sec: Section) => {
    if (sec === 'header' || sec === 'tesoros') return headerTesorosAssignments;
    return vidaWeekendAssignments;
  };

  for (let idx = 0; idx < rows.length; idx++) {
    const row = rows[idx];
    const upper = row.text.toUpperCase();

    if (section !== 'header' && upper.trim() === 'PROGRAMA PARA LA REUNIÓN') {
      continue;
    }

    if (upper.includes('TESOROS DE LA BIBLIA')) {
      section = 'tesoros';
      continue;
    }
    if (upper.includes('SEAMOS MEJORES MAESTROS')) {
      section = 'seamos';
      continue;
    }
    if (upper.includes('NUESTRA VIDA CRISTIANA')) {
      section = 'vida';
      continue;
    }
    if (
      upper.includes('REUNION DE FIN DE SEMANA') ||
      upper.includes('REUNIÓN DE FIN DE SEMANA')
    ) {
      section = 'weekend';
    }

    if (section === 'header') {
      const presLabel = resolveConfiguredType(
        extraAssignmentTypes,
        'Presidencia',
        (n) => n === 'presidencia' || n === 'presidente'
      );
      const pres = extractValueAfterLabel(row, /Presidente\s*:/i);
      if (pres && isLikelyPersonName(pres)) {
        headerTesorosAssignments.push({
          rawPersonName: pres,
          assignmentType: presLabel,
          section: 'Vida y Ministerio Cristianos',
          meetingKind: 'midweek',
        });
      }
      const prayer = extractValueAfterLabel(row, /Oraci[oó]n\s*:/i);
      if (prayer && isLikelyPersonName(prayer)) {
        headerTesorosAssignments.push({
          rawPersonName: prayer,
          assignmentType: resolveConfiguredType(
            extraAssignmentTypes,
            'Oración inicial',
            (n) => n.includes('oracion') && n.includes('inicial')
          ),
          section: 'Vida y Ministerio Cristianos',
          meetingKind: 'midweek',
        });
      }
      const counselor = extractValueAfterLabel(row, /Consejero\s+sala\s*B\s*:/i);
      if (counselor && isLikelyPersonName(counselor)) {
        headerTesorosAssignments.push({
          rawPersonName: counselor,
          assignmentType: resolveConfiguredType(
            extraAssignmentTypes,
            'Consejero sala B',
            (n) => n.includes('consejero')
          ),
          section: 'Vida y Ministerio Cristianos',
          meetingKind: 'midweek',
        });
      }
      continue;
    }

    if (section === 'tesoros') {
      const leftItem = row.items.find((it) => it.x < 100);
      const itemNumMatch = leftItem?.str.trim().match(/^([123])\b/);
      if (!itemNumMatch) continue;
      const num = itemNumMatch[1];

      const tesorosLabel = resolveConfiguredType(
        extraAssignmentTypes,
        'Tesoros de la Biblia',
        (n) => n.includes('tesoro')
      );
      const perlasLabel = resolveConfiguredType(
        extraAssignmentTypes,
        'Busquemos perlas escondidas',
        (n) => n.includes('perla')
      );
      const lecturaBibliaLabel = resolveConfiguredType(
        extraAssignmentTypes,
        'Lectura de la Biblia',
        (n) => n.includes('lectura') && n.includes('biblia')
      );

      const rightPeople = row.items.filter(
        (it) => it.x >= nameStartMinX && isLikelyPersonName(it.str)
      );
      for (const p of rightPeople) {
        const isAux = p.x < colSplitX;
        let baseType = tesorosLabel;
        if (num === '2') baseType = perlasLabel;
        if (num === '3') baseType = lecturaBibliaLabel;
        headerTesorosAssignments.push({
          rawPersonName: p.str.trim(),
          assignmentType: isAux ? `${baseType} (Sala B)` : baseType,
          section: `Tesoros de la Biblia · Pto ${num}${isAux ? ' (Sala auxiliar)' : ''}`,
          meetingKind: 'midweek',
        });
      }
      continue;
    }

    if (section === 'seamos') {
      seamosRows.push(row);
      continue;
    }

    if (section === 'vida') {
      if (upper.includes('PALABRAS DE CONCLUSI')) {
        continue;
      }

      if (/Oraci[oó]n/i.test(row.text)) {
        const prayer = extractValueAfterLabel(row, /Oraci[oó]n\s*:?/i);
        if (prayer && isLikelyPersonName(prayer)) {
          getBucket(section).push({
            rawPersonName: prayer,
            assignmentType: resolveConfiguredType(
              extraAssignmentTypes,
              'Oración final',
              (n) => n.includes('oracion') && n.includes('final')
            ),
            section: 'Nuestra vida cristiana',
            meetingKind: 'midweek',
          });
        }
        continue;
      }

      const leftItem = row.items.find((it) => it.x < 100);
      const itemNumMatch = leftItem?.str.trim().match(/^(8|9|10)\b/);
      if (!itemNumMatch) continue;
      const num = itemNumMatch[1];
      const rightItems = row.items.filter((it) => it.x >= nameStartMinX);

      if (num === '10') {
        const conductorLabel = resolveConfiguredType(
          extraAssignmentTypes,
          'Conductor de libro',
          (n) => n.includes('conductor') && n.includes('libro')
        );
        const lecturaLibroLabel = resolveConfiguredType(
          extraAssignmentTypes,
          'Lectura de libro',
          (n) => n.includes('lectura') && n.includes('libro')
        );
        const bookParts = splitRow10Names(rightItems, colSplitX, members);
        for (const bp of bookParts) {
          getBucket(section).push({
            rawPersonName: bp.name,
            assignmentType:
              bp.role === 'Conductor de libro' ? conductorLabel : lecturaLibroLabel,
            section: 'Nuestra vida cristiana · Libro',
            meetingKind: 'midweek',
          });
        }
      } else {
        const isNeeds = /necesidades/i.test(row.text);
        const typeLabel =
          num === '8' && isNeeds
            ? resolveConfiguredType(
                extraAssignmentTypes,
                'Necesidades de la congregación',
                (n) => n.includes('necesidad')
              )
            : resolveConfiguredType(
                extraAssignmentTypes,
                'Nuestra vida cristiana',
                (n) => n.includes('vida cristiana')
              );
        for (const it of rightItems) {
          const name = it.str.trim();
          if (!isLikelyPersonName(name)) continue;
          getBucket(section).push({
            rawPersonName: name,
            assignmentType: typeLabel,
            section: `Nuestra vida cristiana · Pto ${num}`,
            meetingKind: 'midweek',
          });
        }
      }
      continue;
    }

    if (section === 'weekend') {
      const weekendLabels: Array<{ regex: RegExp; type: string }> = [
        {
          regex: /\bPresidencia\b\s*:?/i,
          type: resolveConfiguredType(
            extraAssignmentTypes,
            'Presidencia',
            (n) => n === 'presidencia' || n === 'presidente'
          ),
        },
        {
          regex: /\bLectura\b\s*:?/i,
          type: resolveConfiguredType(
            extraAssignmentTypes,
            'Lectura de atalaya',
            (n) => n.includes('atalaya') && !n.includes('conductor')
          ),
        },
        {
          regex: /\bDiscurso(?:\s+p[uú]blico)?\b\s*:?/i,
          type: resolveConfiguredType(
            extraAssignmentTypes,
            'Discurso público',
            (n) => n.includes('discurso')
          ),
        },
        {
          regex: /\bConductor\b\s*:?/i,
          type: resolveConfiguredType(
            extraAssignmentTypes,
            'Conductor de Atalaya',
            (n) => n.includes('conductor') && n.includes('atalaya')
          ),
        },
        {
          regex: /\bOraci[oó]n\b\s*:?/i,
          type: resolveConfiguredType(
            extraAssignmentTypes,
            'Oración',
            (n) => n === 'oracion'
          ),
        },
      ];

      for (const lbl of weekendLabels) {
        if (lbl.regex.test(row.text)) {
          const val = extractValueAfterLabel(row, lbl.regex);
          if (val && isLikelyPersonName(val)) {
            getBucket(section).push({
              rawPersonName: val,
              assignmentType: lbl.type,
              section: 'Reunión de fin de semana',
              meetingKind: 'weekend',
            });
          }
          break;
        }
      }
    }
  }

  if (seamosRows.length > 0) {
    const seamosLabel = resolveConfiguredType(
      extraAssignmentTypes,
      'Seamos mejores maestros',
      (n) => n.includes('maestro')
    );
    const itemIndices: Array<{ rowIdx: number; num: string; subtitle: string }> = [];
    for (let i = 0; i < seamosRows.length; i++) {
      const leftItem = seamosRows[i].items.find((it) => it.x < 100);
      const m = leftItem?.str.trim().match(/^([4567])\b/);
      if (m) {
        itemIndices.push({
          rowIdx: i,
          num: m[1],
          subtitle: extractSeamosPartSubtitle(seamosRows[i].text),
        });
      }
    }

    for (let j = 0; j < itemIndices.length; j++) {
      const curr = itemIndices[j];
      const prevRowIdx = j === 0 ? -1 : itemIndices[j - 1].rowIdx;
      const itemRow = seamosRows[curr.rowIdx];

      const topRows = seamosRows.slice(prevRowIdx + 1, curr.rowIdx);
      const topPeople: Array<{ name: string; isAux: boolean }> = [];
      for (const tr of topRows) {
        for (const it of tr.items) {
          if (it.x >= nameStartMinX && isLikelyPersonName(it.str)) {
            topPeople.push({ name: it.str.trim(), isAux: it.x < colSplitX });
          }
        }
      }

      const bottomPeople: Array<{ name: string; isAux: boolean }> = [];
      for (const it of itemRow.items) {
        if (it.x >= nameStartMinX && isLikelyPersonName(it.str)) {
          bottomPeople.push({ name: it.str.trim(), isAux: it.x < colSplitX });
        }
      }

      const sectionDetail = curr.subtitle
        ? `Seamos mejores maestros · Pto ${curr.num}: ${curr.subtitle}`
        : `Seamos mejores maestros · Pto ${curr.num}`;

      for (const tp of topPeople) {
        seamosAssignments.push({
          rawPersonName: tp.name,
          assignmentType: tp.isAux
            ? `${seamosLabel} (Sala B)`
            : seamosLabel,
          section: `${sectionDetail}${tp.isAux ? ' (Sala auxiliar)' : ''}`,
          meetingKind: 'midweek',
        });
      }

      for (const bp of bottomPeople) {
        const hasTopInSameCol = topPeople.some((tp) => tp.isAux === bp.isAux);
        const typeLabel = hasTopInSameCol
          ? bp.isAux
            ? `${seamosLabel} (Ayudante Sala B)`
            : `${seamosLabel} (Ayudante)`
          : bp.isAux
          ? `${seamosLabel} (Sala B)`
          : seamosLabel;

        seamosAssignments.push({
          rawPersonName: bp.name,
          assignmentType: typeLabel,
          section: `${sectionDetail}${bp.isAux ? ' (Sala auxiliar)' : ''}`,
          meetingKind: 'midweek',
        });
      }
    }
  }

  return {
    baseIsoDate: baseDate.iso,
    rawDateLabel: baseDate.rawLabel,
    bibleReading,
    assignments: [
      ...headerTesorosAssignments,
      ...seamosAssignments,
      ...vidaWeekendAssignments,
    ],
  };
}

export function applyProgramRulesToPages(params: {
  pages: Array<{ fileName: string; pagesItems: RawPdfTextItem[][] }>;
  members: TeamPerson[];
  referenceYear: number;
  habitualDays: number[];
  extraAssignmentTypes?: string[];
}): LocalPdfParseResult {
  const { pages, members, referenceYear, habitualDays, extraAssignmentTypes = [] } = params;
  const warnings: string[] = [];
  let filteredOutCount = 0;

  const groupedMeetings = new Map<
    string,
    {
      date: string;
      rawDateLabel: string;
      meetingTitle: string;
      meetingKind: 'midweek' | 'weekend';
      additionalAssignments: ParsedPdfAssignment[];
    }
  >();

  let totalTextItemsAcrossFiles = 0;
  let validProgramPagesCount = 0;

  for (const fileEntry of pages) {
    let fileTextItems = 0;

    for (const rawItems of fileEntry.pagesItems) {
      fileTextItems += rawItems.length;
      totalTextItemsAcrossFiles += rawItems.length;
      if (rawItems.length === 0) continue;

      const rows = clusterItemsIntoRows(rawItems);
      const parsedPage = parseProgramPageRows(rows, members, referenceYear, extraAssignmentTypes);
      if (!parsedPage) continue;

      validProgramPagesCount += 1;

      for (const rawAssign of parsedPage.assignments) {
        const match = matchPersonToTeam(rawAssign.rawPersonName, members);
        if (!match.isTeamMatch) {
          filteredOutCount += 1;
          continue;
        }

        const snappedDate = snapDateToMeetingDay(
          parsedPage.baseIsoDate,
          rawAssign.meetingKind,
          habitualDays
        );
        const key = `${snappedDate}__${rawAssign.meetingKind}`;

        if (!groupedMeetings.has(key)) {
          const title =
            rawAssign.meetingKind === 'weekend'
              ? 'Reunión de fin de semana'
              : parsedPage.bibleReading
              ? `Vida y Ministerio (${parsedPage.bibleReading})`
              : 'Vida y Ministerio Cristianos';
          groupedMeetings.set(key, {
            date: snappedDate,
            rawDateLabel: parsedPage.rawDateLabel,
            meetingTitle: title,
            meetingKind: rawAssign.meetingKind,
            additionalAssignments: [],
          });
        }

        const entry = groupedMeetings.get(key)!;
        const isPrayer = normalizePersonText(rawAssign.assignmentType).includes('oracion');
        entry.additionalAssignments.push({
          id: `local-a-${key}-${entry.additionalAssignments.length}-${Date.now()}`,
          rawPersonName: rawAssign.rawPersonName,
          matchedPersonId: match.confidence === 'high' ? match.matchedPersonId : null,
          confidence: match.confidence,
          assignmentType: rawAssign.assignmentType,
          section: rawAssign.section,
          omitted: isPrayer,
        });
      }
    }

    if (fileTextItems === 0) {
      warnings.push(
        `El archivo "${fileEntry.fileName}" no contiene texto seleccionable (parece escaneado como imagen).`
      );
    }
  }

  if (totalTextItemsAcrossFiles > 0 && validProgramPagesCount === 0) {
    warnings.push(
      'No se detectó el formato estándar de programa ("LECTURA SEMANAL DE LA BIBLIA" / fecha semanal) en las páginas analizadas.'
    );
  }

  const meetings: ParsedPdfMeeting[] = Array.from(groupedMeetings.values())
    .filter((m) => m.additionalAssignments.length > 0)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((m, idx) => ({
      id: `local-m-${idx}-${Date.now()}`,
      date: m.date,
      rawDateLabel: m.rawDateLabel,
      meetingTitle: m.meetingTitle,
      meetingKind: m.meetingKind,
      additionalAssignments: m.additionalAssignments,
    }));

  return {
    meetings,
    warnings,
    filteredOutCount,
  };
}
