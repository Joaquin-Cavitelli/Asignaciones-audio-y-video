import firebaseConfig from '../../firebase-applet-config.json';
import type { TeamPerson } from '../types';

export interface FastFirestoreRunQueryRow {
  document?: {
    name?: string;
    fields?: {
      name?: { stringValue?: string };
      color?: { stringValue?: string };
      active?: { booleanValue?: boolean };
    };
  };
}

declare global {
  interface Window {
    __AV_FAST_PEOPLE_PROMISE__?: Promise<FastFirestoreRunQueryRow[] | null>;
  }
}

export function parseFastPeopleRows(rows: FastFirestoreRunQueryRow[] | null | undefined): TeamPerson[] {
  if (!Array.isArray(rows) || rows.length === 0) return [];
  const list: TeamPerson[] = [];
  for (const row of rows) {
    const docName = row?.document?.name;
    const fields = row?.document?.fields;
    if (!docName || !fields) continue;
    const id = docName.split('/').pop() || '';
    const name = fields.name?.stringValue?.trim() || '';
    if (!id || !name) continue;
    list.push({
      id,
      name,
      color: fields.color?.stringValue || '#271D5C',
      active: fields.active?.booleanValue !== false,
      joinedAt: '',
      enabledTaskIds: [],
      unavailableDates: [],
      aliases: [],
      isPublic: true,
    });
  }
  return list.sort((a, b) => a.name.localeCompare(b.name));
}

export async function fetchFastPublicPeople(): Promise<TeamPerson[]> {
  try {
    if (typeof window !== 'undefined' && window.__AV_FAST_PEOPLE_PROMISE__) {
      const prefetched = await window.__AV_FAST_PEOPLE_PROMISE__;
      window.__AV_FAST_PEOPLE_PROMISE__ = undefined;
      const parsed = parseFastPeopleRows(prefetched);
      if (parsed.length > 0) return parsed;
    }

    const endpoint = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId}/documents:runQuery?key=${encodeURIComponent(firebaseConfig.apiKey)}`;
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        structuredQuery: {
          select: {
            fields: [
              { fieldPath: 'name' },
              { fieldPath: 'color' },
              { fieldPath: 'active' },
            ],
          },
          from: [{ collectionId: 'people' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'isPublic' },
              op: 'EQUAL',
              value: { booleanValue: true },
            },
          },
        },
      }),
    });
    if (!response.ok) return [];
    const rows = (await response.json()) as FastFirestoreRunQueryRow[];
    return parseFastPeopleRows(rows);
  } catch {
    return [];
  }
}
