import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  db,
  handleFirestoreError,
  OperationType,
} from './firebase';
import type {
  AdditionalAssignment,
  AdminUserRecord,
  AuditActionType,
  AuditLog,
  GeneralSettings,
  MeetingException,
  MeetingRecord,
  MicrofonistaPerson,
  RegisteredUser,
  ScheduleSnapshot,
  SnapshotMeetingEntry,
  SnapshotPersonRef,
  SnapshotTaskRef,
  TaskDefinition,
  TeamPerson,
  TechnicalAssignment,
} from '../types';

export const DEFAULT_EXTRA_ASSIGNMENT_TYPES = [
  'Lectura de atalaya',
  'Lectura de libro',
  'Busquemos perlas escondidas',
  'Seamos mejores maestros',
  'Presidencia',
  'Tesoros de la Biblia',
  'Discurso público',
  'Oración',
];

export const MICROFONISTA_GROUPS = ['Prioridad', 'Ministeriales'] as const;

export const DEFAULT_MICROFONISTAS: Array<{
  id: string;
  name: string;
  group: string;
  order: number;
}> = [
  { id: 'mic-alberto-arevalo', name: 'Alberto Arevalo', group: 'Prioridad', order: 1 },
  { id: 'mic-eliel-arevalo', name: 'Eliel Arevalo', group: 'Prioridad', order: 2 },
  { id: 'mic-mateo-lobo', name: 'Mateo Lobo', group: 'Prioridad', order: 3 },
  { id: 'mic-milton-leon', name: 'Milton Leon', group: 'Prioridad', order: 4 },
  { id: 'mic-fabian-mistraletti', name: 'Fabian Mistraletti', group: 'Prioridad', order: 5 },
  { id: 'mic-emiliano-parolo', name: 'Emiliano Parolo', group: 'Prioridad', order: 6 },
  { id: 'mic-alejandro-castellano', name: 'Alejandro Castellano', group: 'Prioridad', order: 7 },
  { id: 'mic-genaro-pomponio', name: 'Genaro Pomponio', group: 'Prioridad', order: 8 },
  { id: 'mic-pablo-serrano', name: 'Pablo Serrano', group: 'Prioridad', order: 9 },
  { id: 'mic-lucas-maneiro', name: 'Lucas Maneiro', group: 'Prioridad', order: 10 },
  { id: 'mic-ivan-contreras', name: 'Ivan Contreras', group: 'Ministeriales', order: 1 },
  { id: 'mic-thomas-caceres', name: 'Thomas Caceres', group: 'Ministeriales', order: 2 },
  { id: 'mic-jeremias-bessone', name: 'Jeremias Bessone', group: 'Ministeriales', order: 3 },
  { id: 'mic-joaquin-cavitelli', name: 'Joaquin Cavitelli', group: 'Ministeriales', order: 4 },
  { id: 'mic-facundo-maneiro', name: 'Facundo Maneiro', group: 'Ministeriales', order: 5 },
  { id: 'mic-tomas-maneiro', name: 'Tomas Maneiro', group: 'Ministeriales', order: 6 },
];

function clampStr(val: string, max: number): string {
  return String(val ?? '').trim().slice(0, max);
}

function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
  return cleaned || `id-${Date.now()}`;
}

export async function checkIsAdmin(uid: string, email: string | null): Promise<boolean> {
  if (email && email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase()) {
    return true;
  }
  try {
    const snap = await getDoc(doc(db, 'admins', uid));
    return snap.exists();
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `admins/${uid}`);
  }
}

export function subscribeIsAdmin(
  uid: string,
  email: string | null,
  emailVerified: boolean,
  onStatus: (isAdmin: boolean) => void
): Unsubscribe {
  if (email && emailVerified && email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase()) {
    onStatus(true);
    return () => {};
  }
  if (!emailVerified || !/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) {
    onStatus(false);
    return () => {};
  }
  return onSnapshot(
    doc(db, 'admins', uid),
    (snap) => {
      onStatus(snap.exists());
    },
    (err) => {
      console.warn('No se pudo verificar estado de administrador:', err);
      onStatus(false);
    }
  );
}

export async function fetchPublicPeopleOnce(): Promise<TeamPerson[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'people'), where('isPublic', '==', true))
    );
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<TeamPerson, 'id'>) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch (err) {
    console.warn('No se pudo precargar la lista de integrantes:', err);
    return [];
  }
}

export function subscribePublicCollections(callbacks: {
  onSettings: (settings: GeneralSettings | null) => void;
  onTasks: (tasks: TaskDefinition[]) => void;
  onPeople: (people: TeamPerson[]) => void;
  onExceptions: (exceptions: MeetingException[]) => void;
  onMeetings: (meetings: MeetingRecord[]) => void;
  onError: (error: Error) => void;
}): () => void {
  const unsubs: Unsubscribe[] = [];

  const handleErr = (err: unknown, op: OperationType, path: string) => {
    try {
      handleFirestoreError(err, op, path);
    } catch (wrapped) {
      callbacks.onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
    }
  };

  unsubs.push(
    onSnapshot(
      query(collection(db, 'settings'), where('isPublic', '==', true)),
      (snap) => {
        const general = snap.docs.find((d) => d.id === 'general') || snap.docs[0];
        callbacks.onSettings(general ? (general.data() as GeneralSettings) : null);
      },
      (err) => handleErr(err, OperationType.LIST, 'settings')
    )
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'tasks'), where('isPublic', '==', true)),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<TaskDefinition, 'id'>) }))
          .sort((a, b) => a.order - b.order);
        callbacks.onTasks(list);
      },
      (err) => handleErr(err, OperationType.LIST, 'tasks')
    )
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'people'), where('isPublic', '==', true)),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<TeamPerson, 'id'>) }))
          .sort((a, b) => a.name.localeCompare(b.name));
        callbacks.onPeople(list);
      },
      (err) => handleErr(err, OperationType.LIST, 'people')
    )
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'meetingExceptions'), where('isPublic', '==', true)),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<MeetingException, 'id'>) }))
          .sort((a, b) => a.date.localeCompare(b.date));
        callbacks.onExceptions(list);
      },
      (err) => handleErr(err, OperationType.LIST, 'meetingExceptions')
    )
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'meetings'), where('isPublic', '==', true)),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<MeetingRecord, 'id'>) }))
          .sort((a, b) => a.date.localeCompare(b.date));
        callbacks.onMeetings(list);
      },
      (err) => handleErr(err, OperationType.LIST, 'meetings')
    )
  );

  return () => {
    unsubs.forEach((u) => u());
  };
}

export function subscribeAuditLogs(
  onLogs: (logs: AuditLog[]) => void,
  onError: (error: Error) => void
): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc')),
    (snap) => {
      const list = snap.docs.slice(0, 100).map((d) => ({
        id: d.id,
        ...(d.data() as Omit<AuditLog, 'id'>),
      }));
      onLogs(list);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, 'auditLogs');
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function recordAuditLog(
  action: AuditActionType,
  summary: string,
  actorEmail: string,
  affectedDates: string[] = []
): Promise<void> {
  const id = sanitizeId(`log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
  const path = `auditLogs/${id}`;
  try {
    await setDoc(doc(db, 'auditLogs', id), {
      action,
      summary: clampStr(summary, 240) || 'Actualización del sistema',
      actorEmail: clampStr(actorEmail, 120),
      affectedDates: affectedDates.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).slice(0, 100),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function saveGeneralSettings(
  input: Omit<GeneralSettings, 'updatedAt'>,
  exists: boolean,
  actorEmail: string
): Promise<void> {
  const path = 'settings/general';
  const rawExtraTypes = input.extraAssignmentTypes ?? DEFAULT_EXTRA_ASSIGNMENT_TYPES;
  const payload = {
    habitualDays: Array.from(new Set(input.habitualDays))
      .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
      .sort((a, b) => a - b)
      .slice(0, 7),
    meetingTime: /^\d{2}:\d{2}$/.test(input.meetingTime) ? input.meetingTime : '19:30',
    organizationName: clampStr(input.organizationName, 100) || 'Equipo Técnico',
    extraAssignmentTypes: Array.from(
      new Set(rawExtraTypes.map((t) => clampStr(t, 80)).filter(Boolean))
    ).slice(0, 40),
    isPublic: true,
    updatedAt: serverTimestamp(),
  };

  try {
    if (exists) {
      await updateDoc(doc(db, 'settings', 'general'), payload);
    } else {
      await setDoc(doc(db, 'settings', 'general'), payload);
    }
    await recordAuditLog('config_change', 'Configuración general y días habituales actualizados.', actorEmail);
  } catch (err) {
    handleFirestoreError(err, exists ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function saveTaskDefinition(
  task: Omit<TaskDefinition, 'createdAt' | 'updatedAt'>,
  isNew: boolean,
  actorEmail: string
): Promise<void> {
  const id = sanitizeId(task.id);
  const path = `tasks/${id}`;
  try {
    if (isNew) {
      await setDoc(doc(db, 'tasks', id), {
        name: clampStr(task.name, 40) || 'Nueva tarea',
        order: Math.max(0, Math.min(100, Math.round(task.order))),
        active: Boolean(task.active),
        isPublic: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await recordAuditLog('config_change', `Tarea técnica agregada: ${task.name}.`, actorEmail);
    } else {
      await updateDoc(doc(db, 'tasks', id), {
        name: clampStr(task.name, 40) || 'Tarea',
        order: Math.max(0, Math.min(100, Math.round(task.order))),
        active: Boolean(task.active),
        isPublic: true,
        updatedAt: serverTimestamp(),
      });
      await recordAuditLog('config_change', `Tarea técnica actualizada: ${task.name}.`, actorEmail);
    }
  } catch (err) {
    handleFirestoreError(err, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

export async function deleteTaskDefinition(taskId: string, taskName: string, actorEmail: string): Promise<void> {
  const id = sanitizeId(taskId);
  const path = `tasks/${id}`;
  try {
    await deleteDoc(doc(db, 'tasks', id));
    await recordAuditLog('config_change', `Tarea eliminada: ${taskName}.`, actorEmail);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function saveMeetingException(
  ex: Omit<MeetingException, 'createdAt' | 'updatedAt'>,
  isNew: boolean,
  actorEmail: string
): Promise<void> {
  const id = sanitizeId(ex.id);
  const path = `meetingExceptions/${id}`;
  try {
    if (isNew) {
      await setDoc(doc(db, 'meetingExceptions', id), {
        date: ex.date,
        type: ex.type,
        label: clampStr(ex.label, 120) || 'Excepción',
        isPublic: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(doc(db, 'meetingExceptions', id), {
        date: ex.date,
        type: ex.type,
        label: clampStr(ex.label, 120) || 'Excepción',
        isPublic: true,
        updatedAt: serverTimestamp(),
      });
    }
    await recordAuditLog(
      'config_change',
      `Excepción de reunión (${ex.type === 'cancel' ? 'Cancelada' : 'Especial'}): ${ex.label}`,
      actorEmail,
      [ex.date]
    );
  } catch (err) {
    handleFirestoreError(err, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

export async function deleteMeetingException(ex: MeetingException, actorEmail: string): Promise<void> {
  const id = sanitizeId(ex.id);
  try {
    await deleteDoc(doc(db, 'meetingExceptions', id));
    await recordAuditLog('config_change', `Excepción eliminada: ${ex.label}`, actorEmail, [ex.date]);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `meetingExceptions/${id}`);
  }
}

export async function savePerson(
  person: Omit<TeamPerson, 'createdAt' | 'updatedAt'>,
  isNew: boolean,
  actorEmail: string
): Promise<void> {
  const id = sanitizeId(person.id);
  const path = `people/${id}`;
  const rawPct = person.workloadPercent;
  const workloadPercent =
    rawPct === 25 || rawPct === 50 || rawPct === 75 || rawPct === 100 ? rawPct : 100;
  const workloadNote = clampStr(person.workloadNote ?? '', 80);

  const cleanPayload = {
    name: clampStr(person.name, 60) || 'Integrante',
    color: /^#[0-9A-Fa-f]{6}$/.test(person.color) ? person.color : '#271D5C',
    active: Boolean(person.active),
    joinedAt: /^\d{4}-\d{2}-\d{2}$/.test(person.joinedAt) ? person.joinedAt : '2026-01-01',
    enabledTaskIds: person.enabledTaskIds.map((t) => clampStr(t, 64)).filter(Boolean).slice(0, 30),
    unavailableDates: Array.from(new Set(person.unavailableDates))
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
      .sort()
      .slice(0, 200),
    aliases: person.aliases.map((a) => clampStr(a, 60)).filter(Boolean).slice(0, 20),
    workloadPercent,
    workloadNote,
    isPublic: true,
    updatedAt: serverTimestamp(),
  };

  try {
    if (isNew) {
      await setDoc(doc(db, 'people', id), {
        ...cleanPayload,
        createdAt: serverTimestamp(),
      });
      await recordAuditLog('person_change', `Integrante agregado: ${cleanPayload.name}.`, actorEmail);
    } else {
      await updateDoc(doc(db, 'people', id), cleanPayload);
      await recordAuditLog('person_change', `Integrante actualizado: ${cleanPayload.name}.`, actorEmail);
    }
  } catch (err) {
    handleFirestoreError(err, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

export async function deletePerson(person: TeamPerson, actorEmail: string): Promise<void> {
  const id = sanitizeId(person.id);
  try {
    await deleteDoc(doc(db, 'people', id));
    await recordAuditLog('person_change', `Integrante eliminado: ${person.name}.`, actorEmail);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `people/${id}`);
  }
}

function sanitizeAssignments(list: TechnicalAssignment[]): TechnicalAssignment[] {
  return list.slice(0, 20).map((a) => ({
    taskId: clampStr(a.taskId, 64),
    personId: a.personId ? clampStr(a.personId, 64) : null,
    locked: Boolean(a.locked),
    manualOverride: Boolean(a.manualOverride),
    reason: clampStr(a.reason, 300),
  }));
}

function sanitizeAdditionals(list: AdditionalAssignment[]): AdditionalAssignment[] {
  return list.slice(0, 30).map((a) => ({
    id: clampStr(a.id, 64) || `add-${Math.random().toString(36).slice(2, 8)}`,
    personId: clampStr(a.personId, 64),
    personName: clampStr(a.personName, 60),
    assignmentType: clampStr(a.assignmentType, 120),
    source: a.source === 'pdf' ? 'pdf' : 'manual',
  }));
}

export async function saveSingleMeeting(
  meeting: Omit<MeetingRecord, 'createdAt' | 'updatedAt'>,
  exists: boolean,
  auditAction: AuditActionType,
  auditSummary: string,
  actorEmail: string
): Promise<void> {
  const id = sanitizeId(meeting.date);
  const path = `meetings/${id}`;
  const baseFields = {
    date: meeting.date,
    title: clampStr(meeting.title, 120),
    isSpecial: Boolean(meeting.isSpecial),
    assignments: sanitizeAssignments(meeting.assignments),
    additionalAssignments: sanitizeAdditionals(meeting.additionalAssignments),
    isPublic: true,
    updatedAt: serverTimestamp(),
  };

  try {
    if (exists) {
      await updateDoc(doc(db, 'meetings', id), baseFields);
    } else {
      await setDoc(doc(db, 'meetings', id), {
        ...baseFields,
        createdAt: serverTimestamp(),
      });
    }
    await recordAuditLog(auditAction, auditSummary, actorEmail, [meeting.date]);
  } catch (err) {
    handleFirestoreError(err, exists ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteMeetingRecord(date: string, actorEmail: string): Promise<void> {
  const id = sanitizeId(date);
  try {
    await deleteDoc(doc(db, 'meetings', id));
    await recordAuditLog('assignment_edit', `Reunión eliminada del cronograma (${date}).`, actorEmail, [date]);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `meetings/${id}`);
  }
}

export async function saveBatchMeetings(
  meetingsToSave: Array<{
    meeting: Omit<MeetingRecord, 'createdAt' | 'updatedAt'>;
    exists: boolean;
  }>,
  auditAction: AuditActionType,
  auditSummary: string,
  actorEmail: string
): Promise<void> {
  try {
    const batch = writeBatch(db);
    const affectedDates: string[] = [];

    for (const item of meetingsToSave) {
      const id = sanitizeId(item.meeting.date);
      affectedDates.push(item.meeting.date);
      const ref = doc(db, 'meetings', id);
      const baseFields = {
        date: item.meeting.date,
        title: clampStr(item.meeting.title, 120),
        isSpecial: Boolean(item.meeting.isSpecial),
        assignments: sanitizeAssignments(item.meeting.assignments),
        additionalAssignments: sanitizeAdditionals(item.meeting.additionalAssignments),
        isPublic: true,
        updatedAt: serverTimestamp(),
      };

      if (item.exists) {
        batch.update(ref, baseFields);
      } else {
        batch.set(ref, {
          ...baseFields,
          createdAt: serverTimestamp(),
        });
      }
    }

    const logId = sanitizeId(`log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
    batch.set(doc(db, 'auditLogs', logId), {
      action: auditAction,
      summary: clampStr(auditSummary, 240),
      actorEmail: clampStr(actorEmail, 120),
      affectedDates: affectedDates.slice(0, 100),
      createdAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'meetings (batch)');
  }
}

export async function clearAllSavedAdditionalAssignments(params: {
  meetings: MeetingRecord[];
  isBoardMeeting: (meeting: MeetingRecord) => boolean;
  actorEmail: string;
}): Promise<number> {
  const targets = params.meetings.filter((m) => m.additionalAssignments.length > 0);
  if (targets.length === 0) return 0;

  const totalRemoved = targets.reduce(
    (sum, m) => sum + m.additionalAssignments.length,
    0
  );

  try {
    const chunkSize = 400;
    for (let i = 0; i < targets.length; i += chunkSize) {
      const chunk = targets.slice(i, i + chunkSize);
      const batch = writeBatch(db);

      for (const m of chunk) {
        const ref = doc(db, 'meetings', sanitizeId(m.date));
        if (params.isBoardMeeting(m)) {
          batch.update(ref, {
            additionalAssignments: [],
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.delete(ref);
        }
      }

      if (i === 0) {
        const logId = sanitizeId(`log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
        batch.set(doc(db, 'auditLogs', logId), {
          action: 'assignment_edit',
          summary: clampStr(
            `Todas las asignaciones extras guardadas fueron eliminadas (${totalRemoved} registro(s) en ${targets.length} fecha(s)).`,
            240
          ),
          actorEmail: clampStr(params.actorEmail, 120),
          affectedDates: targets
            .map((m) => m.date)
            .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
            .slice(0, 100),
          createdAt: serverTimestamp(),
        });
      }

      await batch.commit();
    }

    return totalRemoved;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'meetings (clear additionalAssignments)');
    return 0;
  }
}

export async function upsertRegisteredUser(params: {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string;
}): Promise<void> {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(params.uid)) return;
  const emailTrimmed = clampStr(params.email, 120);
  if (emailTrimmed.length < 3) return;

  const path = `registeredUsers/${params.uid}`;
  const ref = doc(db, 'registeredUsers', params.uid);
  const displayName = clampStr(params.displayName, 80);
  const photoURL = clampStr(params.photoURL, 500);

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid: params.uid,
        email: emailTrimmed,
        displayName,
        photoURL,
        createdAt: serverTimestamp(),
        lastLoginAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        email: emailTrimmed,
        displayName,
        photoURL,
        lastLoginAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export function subscribeRegisteredUsers(
  onUsers: (users: RegisteredUser[]) => void,
  onError: (error: Error) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, 'registeredUsers'),
    (snap) => {
      const list = snap.docs
        .map((d) => ({
          id: d.id,
          ...(d.data() as Omit<RegisteredUser, 'id'>),
        }))
        .sort((a, b) => {
          const tDiff = getTimestampMillis(b.lastLoginAt) - getTimestampMillis(a.lastLoginAt);
          if (tDiff !== 0) return tDiff;
          return a.email.localeCompare(b.email);
        });
      onUsers(list);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, 'registeredUsers');
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export function subscribeAdmins(
  onAdmins: (admins: AdminUserRecord[]) => void,
  onError: (error: Error) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, 'admins'),
    (snap) => {
      const list = snap.docs
        .map((d) => ({
          id: d.id,
          ...(d.data() as Omit<AdminUserRecord, 'id'>),
        }))
        .sort((a, b) => a.email.localeCompare(b.email));
      onAdmins(list);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, 'admins');
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function grantAdminRole(uid: string, email: string, actorEmail: string): Promise<void> {
  const cleanUid = sanitizeId(uid);
  const ref = doc(db, 'admins', cleanUid);
  const cleanEmail = clampStr(email.toLowerCase(), 120);
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        email: cleanEmail,
        role: 'admin',
      });
    } else {
      await setDoc(ref, {
        email: cleanEmail,
        role: 'admin',
        createdAt: serverTimestamp(),
      });
    }
    await recordAuditLog('config_change', `Permiso de administrador otorgado a ${cleanEmail}.`, actorEmail);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `admins/${cleanUid}`);
  }
}

export async function revokeAdminRole(uid: string, email: string, actorEmail: string): Promise<void> {
  const cleanUid = sanitizeId(uid);
  try {
    await deleteDoc(doc(db, 'admins', cleanUid));
    await recordAuditLog('config_change', `Permiso de administrador revocado a ${email}.`, actorEmail);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `admins/${cleanUid}`);
  }
}

export async function ensureInitialTasksAndSettings(actorEmail: string): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'settings', 'general'), {
      habitualDays: [4, 6],
      meetingTime: '19:30',
      organizationName: 'Equipo Técnico de Reuniones',
      extraAssignmentTypes: DEFAULT_EXTRA_ASSIGNMENT_TYPES,
      isPublic: true,
      updatedAt: serverTimestamp(),
    });

    const initialTasks = [
      { id: 'video', name: 'Video', order: 1 },
      { id: 'audio', name: 'Audio', order: 2 },
      { id: 'plataforma', name: 'Plataforma', order: 3 },
    ];

    for (const t of initialTasks) {
      batch.set(doc(db, 'tasks', t.id), {
        name: t.name,
        order: t.order,
        active: true,
        isPublic: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const logId = sanitizeId(`log-${Date.now()}`);
    batch.set(doc(db, 'auditLogs', logId), {
      action: 'config_change',
      summary: 'Configuración base y tareas iniciales (Video, Audio, Plataforma) creadas.',
      actorEmail: clampStr(actorEmail, 120),
      affectedDates: [],
      createdAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'initial-setup');
  }
}

export async function seedReferenceSchedule(actorEmail: string): Promise<void> {
  try {
    const batch = writeBatch(db);

    batch.set(doc(db, 'settings', 'general'), {
      habitualDays: [4, 6],
      meetingTime: '19:30',
      organizationName: 'Equipo Técnico de Reuniones',
      extraAssignmentTypes: DEFAULT_EXTRA_ASSIGNMENT_TYPES,
      isPublic: true,
      updatedAt: serverTimestamp(),
    });

    const initialTasks = [
      { id: 'video', name: 'Video', order: 1 },
      { id: 'audio', name: 'Audio', order: 2 },
      { id: 'plataforma', name: 'Plataforma', order: 3 },
    ];
    for (const t of initialTasks) {
      batch.set(doc(db, 'tasks', t.id), {
        name: t.name,
        order: t.order,
        active: true,
        isPublic: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const seedPeople: Array<{ id: string; name: string; color: string; aliases: string[] }> = [
      { id: 'thomas-c', name: 'Thomas C', color: '#271D5C', aliases: ['Thomas', 'Tomás C'] },
      { id: 'fabian', name: 'Fabian', color: '#285C5E', aliases: ['Fabián'] },
      { id: 'jeremias', name: 'Jeremias', color: '#219685', aliases: ['Jeremías'] },
      { id: 'joaquin', name: 'Joaquin', color: '#182B49', aliases: ['Joaquín'] },
      { id: 'eliel', name: 'Eliel', color: '#554F86', aliases: [] },
      { id: 'maximiliano', name: 'Maximiliano', color: '#4A7C9B', aliases: ['Maxi'] },
      { id: 'tomas-m', name: 'Tomas M', color: '#2B7BB9', aliases: ['Tomás M', 'Tomas'] },
    ];

    for (const p of seedPeople) {
      batch.set(doc(db, 'people', p.id), {
        name: p.name,
        color: p.color,
        active: true,
        joinedAt: '2026-01-01',
        enabledTaskIds: ['video', 'audio', 'plataforma'],
        unavailableDates: [],
        aliases: p.aliases,
        isPublic: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const seedMeetings: Array<{
      date: string;
      video: string;
      audio: string;
      plataforma: string;
      additionals: Array<{ personId: string; personName: string; type: string }>;
    }> = [
      {
        date: '2026-11-07',
        video: 'thomas-c',
        audio: 'fabian',
        plataforma: 'jeremias',
        additionals: [{ personId: 'joaquin', personName: 'Joaquin', type: 'Lectura de atalaya' }],
      },
      {
        date: '2026-11-12',
        video: 'fabian',
        audio: 'joaquin',
        plataforma: 'thomas-c',
        additionals: [
          { personId: 'eliel', personName: 'Eliel', type: 'Lectura de libro' },
          { personId: 'maximiliano', personName: 'Maximiliano', type: 'Libro' },
          { personId: 'tomas-m', personName: 'Tomas M', type: 'Busquemos perlas escondidas' },
        ],
      },
      {
        date: '2026-11-14',
        video: 'eliel',
        audio: 'maximiliano',
        plataforma: 'tomas-m',
        additionals: [{ personId: 'jeremias', personName: 'Jeremias', type: 'Lectura de atalaya' }],
      },
      {
        date: '2026-11-19',
        video: 'jeremias',
        audio: 'tomas-m',
        plataforma: 'fabian',
        additionals: [
          { personId: 'joaquin', personName: 'Joaquin', type: 'Lectura de libro' },
          { personId: 'thomas-c', personName: 'Thomas C', type: 'Seamos mejores maestros' },
        ],
      },
      {
        date: '2026-11-21',
        video: 'joaquin',
        audio: 'thomas-c',
        plataforma: 'jeremias',
        additionals: [{ personId: 'tomas-m', personName: 'Tomas M', type: 'Presidencia' }],
      },
      {
        date: '2026-11-26',
        video: 'thomas-c',
        audio: 'joaquin',
        plataforma: 'eliel',
        additionals: [
          { personId: 'tomas-m', personName: 'Tomas M', type: 'Tesoros' },
          { personId: 'jeremias', personName: 'Jeremias', type: 'Busquemos perlas escondidas' },
          { personId: 'maximiliano', personName: 'Maximiliano', type: 'Presidencia' },
        ],
      },
      {
        date: '2026-11-28',
        video: 'tomas-m',
        audio: 'eliel',
        plataforma: 'maximiliano',
        additionals: [{ personId: 'joaquin', personName: 'Joaquin', type: 'Presidencia' }],
      },
      {
        date: '2026-12-03',
        video: 'maximiliano',
        audio: 'tomas-m',
        plataforma: 'fabian',
        additionals: [
          { personId: 'jeremias', personName: 'Jeremias', type: 'Tesoros y lectura de libro' },
          { personId: 'joaquin', personName: 'Joaquin', type: 'Busquemos perlas escondidas' },
        ],
      },
      {
        date: '2026-12-05',
        video: 'eliel',
        audio: 'jeremias',
        plataforma: 'joaquin',
        additionals: [{ personId: 'fabian', personName: 'Fabian', type: 'Lectura de atalaya' }],
      },
    ];

    for (const m of seedMeetings) {
      batch.set(doc(db, 'meetings', m.date), {
        date: m.date,
        title: '',
        isSpecial: false,
        assignments: [
          { taskId: 'video', personId: m.video, locked: false, manualOverride: false, reason: 'Cronograma base cargado' },
          { taskId: 'audio', personId: m.audio, locked: false, manualOverride: false, reason: 'Cronograma base cargado' },
          { taskId: 'plataforma', personId: m.plataforma, locked: false, manualOverride: false, reason: 'Cronograma base cargado' },
        ],
        additionalAssignments: m.additionals.map((a, idx) => ({
          id: `${m.date}-add-${idx}`,
          personId: a.personId,
          personName: a.personName,
          assignmentType: a.type,
          source: 'pdf',
        })),
        isPublic: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const logId = sanitizeId(`log-${Date.now()}`);
    batch.set(doc(db, 'auditLogs', logId), {
      action: 'seed_data',
      summary: 'Datos de ejemplo iniciales (7 integrantes y 9 reuniones) guardados en Firestore.',
      actorEmail: clampStr(actorEmail, 120),
      affectedDates: seedMeetings.map((m) => m.date),
      createdAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'seed-reference-schedule');
  }
}

function getTimestampMillis(ts: unknown): number {
  if (ts && typeof ts === 'object' && 'toMillis' in ts && typeof (ts as { toMillis: () => number }).toMillis === 'function') {
    return (ts as { toMillis: () => number }).toMillis();
  }
  return 0;
}

export function subscribeScheduleSnapshots(
  isAdmin: boolean,
  onSnapshots: (snapshots: ScheduleSnapshot[]) => void,
  onError: (error: Error) => void
): Unsubscribe {
  const q = isAdmin
    ? collection(db, 'scheduleSnapshots')
    : query(collection(db, 'scheduleSnapshots'), where('isPublic', '==', true));

  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({
          id: d.id,
          ...(d.data() as Omit<ScheduleSnapshot, 'id'>),
        }))
        .sort((a, b) => {
          const tDiff = getTimestampMillis(b.createdAt) - getTimestampMillis(a.createdAt);
          if (tDiff !== 0) return tDiff;
          return b.dateTo.localeCompare(a.dateTo);
        });
      onSnapshots(list);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, 'scheduleSnapshots');
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

function buildSnapshotDocument(params: {
  label: string;
  reason: 'archived_before_clear' | 'manual_snapshot';
  clearMode: 'delete_all' | 'clear_tech_only' | 'none';
  meetings: MeetingRecord[];
  tasks: TaskDefinition[];
  people: TeamPerson[];
  actorEmail: string;
  isPublic?: boolean;
}) {
  const sortedMeetings = [...params.meetings]
    .filter((m) => /^\d{4}-\d{2}-\d{2}$/.test(m.date))
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, 150);

  const dateFrom = sortedMeetings[0]?.date || '2026-01-01';
  const dateTo = sortedMeetings[sortedMeetings.length - 1]?.date || dateFrom;

  const tasksSnapshot: SnapshotTaskRef[] = [...params.tasks]
    .filter((t) => t.active)
    .sort((a, b) => a.order - b.order)
    .slice(0, 20)
    .map((t) => ({
      id: clampStr(t.id, 64),
      name: clampStr(t.name, 40) || 'Tarea',
      order: Math.max(0, Math.min(100, Math.round(t.order))),
    }));

  const peopleSnapshot: SnapshotPersonRef[] = params.people.slice(0, 100).map((p) => ({
    id: clampStr(p.id, 64),
    name: clampStr(p.name, 60) || 'Integrante',
    color: /^#[0-9A-Fa-f]{6}$/.test(p.color) ? p.color : '#271D5C',
  }));

  const meetingsEntries: SnapshotMeetingEntry[] = sortedMeetings.map((m) => ({
    date: m.date,
    title: clampStr(m.title, 120),
    isSpecial: Boolean(m.isSpecial),
    assignments: sanitizeAssignments(m.assignments),
    additionalAssignments: sanitizeAdditionals(m.additionalAssignments),
  }));

  return {
    label: clampStr(params.label, 120) || `Cronograma ${dateFrom} a ${dateTo}`,
    reason: params.reason,
    clearMode: params.clearMode,
    dateFrom,
    dateTo,
    meetingCount: meetingsEntries.length,
    actorEmail: clampStr(params.actorEmail, 120),
    tasksSnapshot,
    peopleSnapshot,
    meetings: meetingsEntries,
    isPublic: params.isPublic ?? true,
    createdAt: serverTimestamp(),
  };
}

export async function saveManualScheduleSnapshot(params: {
  label: string;
  meetings: MeetingRecord[];
  tasks: TaskDefinition[];
  people: TeamPerson[];
  actorEmail: string;
  isPublic?: boolean;
}): Promise<void> {
  if (params.meetings.length === 0) return;
  const snapshotId = sanitizeId(`snap-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  const docPayload = buildSnapshotDocument({
    ...params,
    reason: 'manual_snapshot',
    clearMode: 'none',
  });

  try {
    await setDoc(doc(db, 'scheduleSnapshots', snapshotId), docPayload);
    await recordAuditLog(
      'schedule_archive',
      `Cronograma guardado en archivador: ${docPayload.label} (${docPayload.meetingCount} reuniones).`,
      params.actorEmail,
      docPayload.meetings.map((m) => m.date).slice(0, 100)
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `scheduleSnapshots/${snapshotId}`);
  }
}

export async function clearCurrentSchedule(params: {
  meetings: MeetingRecord[];
  tasks: TaskDefinition[];
  people: TeamPerson[];
  archiveFirst: boolean;
  archiveLabel: string;
  archivePublic?: boolean;
  mode: 'delete_all' | 'clear_tech_only';
  actorEmail: string;
}): Promise<void> {
  if (params.meetings.length === 0) return;

  try {
    if (params.archiveFirst) {
      const snapshotId = sanitizeId(`snap-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
      const docPayload = buildSnapshotDocument({
        label: params.archiveLabel,
        reason: 'archived_before_clear',
        clearMode: params.mode,
        meetings: params.meetings,
        tasks: params.tasks,
        people: params.people,
        actorEmail: params.actorEmail,
        isPublic: params.archivePublic,
      });
      await setDoc(doc(db, 'scheduleSnapshots', snapshotId), docPayload);
    }

    const activeTasks = [...params.tasks]
      .filter((t) => t.active)
      .sort((a, b) => a.order - b.order);

    const chunkSize = 400;
    for (let i = 0; i < params.meetings.length; i += chunkSize) {
      const chunk = params.meetings.slice(i, i + chunkSize);
      const batch = writeBatch(db);

      for (const m of chunk) {
        const ref = doc(db, 'meetings', sanitizeId(m.date));
        if (params.mode === 'delete_all') {
          batch.delete(ref);
        } else {
          const clearedAssignments: TechnicalAssignment[] = (
            activeTasks.length > 0
              ? activeTasks.map((t) => ({
                  taskId: t.id,
                  personId: null,
                  locked: false,
                  manualOverride: false,
                  reason: 'Pendiente de asignación técnica',
                }))
              : m.assignments.map((a) => ({
                  taskId: a.taskId,
                  personId: null,
                  locked: false,
                  manualOverride: false,
                  reason: 'Pendiente de asignación técnica',
                }))
          ).slice(0, 20);

          batch.update(ref, {
            assignments: sanitizeAssignments(clearedAssignments),
            isPublic: true,
            updatedAt: serverTimestamp(),
          });
        }
      }

      if (i === 0) {
        const logId = sanitizeId(`log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
        const modeDesc =
          params.mode === 'delete_all'
            ? 'Cronograma completo eliminado'
            : 'Asignaciones técnicas limpiadas (se conservaron fechas y extras)';
        const archiveDesc = params.archiveFirst ? ' con respaldo en archivador' : ' sin respaldo';
        batch.set(doc(db, 'auditLogs', logId), {
          action: 'schedule_clear',
          summary: clampStr(`${modeDesc}${archiveDesc} (${params.meetings.length} reuniones).`, 240),
          actorEmail: clampStr(params.actorEmail, 120),
          affectedDates: params.meetings.map((m) => m.date).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).slice(0, 100),
          createdAt: serverTimestamp(),
        });
      }

      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'meetings (clear schedule)');
  }
}

export async function restoreScheduleSnapshot(params: {
  snapshot: ScheduleSnapshot;
  existingMeetings: MeetingRecord[];
  boardDatesToReplace?: string[];
  replaceCurrentAll: boolean;
  actorEmail: string;
}): Promise<void> {
  const existingSet = new Set(params.existingMeetings.map((m) => m.date));
  const snapshotDates = new Set(params.snapshot.meetings.map((m) => m.date));
  const replaceableDates =
    params.boardDatesToReplace ?? params.existingMeetings.map((m) => m.date);

  try {
    const ops: Array<
      | { kind: 'set' | 'update'; date: string; entry: SnapshotMeetingEntry }
      | { kind: 'delete'; date: string }
    > = [];

    if (params.replaceCurrentAll) {
      for (const date of replaceableDates) {
        if (!snapshotDates.has(date)) {
          ops.push({ kind: 'delete', date });
        }
      }
    }

    for (const entry of params.snapshot.meetings) {
      ops.push({
        kind: existingSet.has(entry.date) ? 'update' : 'set',
        date: entry.date,
        entry,
      });
    }

    const chunkSize = 400;
    for (let i = 0; i < ops.length; i += chunkSize) {
      const chunk = ops.slice(i, i + chunkSize);
      const batch = writeBatch(db);

      for (const op of chunk) {
        const ref = doc(db, 'meetings', sanitizeId(op.date));
        if (op.kind === 'delete') {
          batch.delete(ref);
        } else {
          const baseFields = {
            date: op.entry.date,
            title: clampStr(op.entry.title, 120),
            isSpecial: Boolean(op.entry.isSpecial),
            assignments: sanitizeAssignments(op.entry.assignments),
            additionalAssignments: sanitizeAdditionals(op.entry.additionalAssignments),
            isPublic: true,
            updatedAt: serverTimestamp(),
          };
          if (op.kind === 'update') {
            batch.update(ref, baseFields);
          } else {
            batch.set(ref, {
              ...baseFields,
              createdAt: serverTimestamp(),
            });
          }
        }
      }

      if (i === 0) {
        const logId = sanitizeId(`log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
        batch.set(doc(db, 'auditLogs', logId), {
          action: 'schedule_archive',
          summary: clampStr(
            `Cronograma traído desde el archivador: ${params.snapshot.label} (${params.snapshot.meetingCount} reuniones).`,
            240
          ),
          actorEmail: clampStr(params.actorEmail, 120),
          affectedDates: params.snapshot.meetings.map((m) => m.date).slice(0, 100),
          createdAt: serverTimestamp(),
        });
      }

      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'meetings (restore snapshot)');
  }
}

export async function updateScheduleSnapshotVisibility(
  snapshotId: string,
  label: string,
  isPublic: boolean,
  actorEmail: string
): Promise<void> {
  const id = sanitizeId(snapshotId);
  try {
    await updateDoc(doc(db, 'scheduleSnapshots', id), {
      isPublic,
    });
    await recordAuditLog(
      'schedule_archive',
      `${isPublic ? 'Archivo visible para integrantes' : 'Archivo oculto para integrantes'}: ${label}.`,
      actorEmail
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `scheduleSnapshots/${id}`);
  }
}

export async function deleteScheduleSnapshot(
  snapshotId: string,
  label: string,
  actorEmail: string
): Promise<void> {
  const id = sanitizeId(snapshotId);
  try {
    await deleteDoc(doc(db, 'scheduleSnapshots', id));
    await recordAuditLog(
      'schedule_clear',
      `Cronograma eliminado del archivador: ${label}.`,
      actorEmail
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `scheduleSnapshots/${id}`);
  }
}

function getMicrofonistaGroupRank(group: string): number {
  const norm = group.trim().toLowerCase();
  if (norm === 'prioridad') return 0;
  if (norm === 'ministeriales') return 1;
  return 2;
}

export function subscribeMicrofonistas(
  onList: (list: MicrofonistaPerson[]) => void,
  onError: (error: Error) => void
): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'microfonistas'), where('isPublic', '==', true)),
    (snap) => {
      const list = snap.docs
        .map((d) => ({
          id: d.id,
          ...(d.data() as Omit<MicrofonistaPerson, 'id'>),
        }))
        .sort((a, b) => {
          const gDiff = getMicrofonistaGroupRank(a.group) - getMicrofonistaGroupRank(b.group);
          if (gDiff !== 0) return gDiff;
          const groupLex = a.group.localeCompare(b.group);
          if (groupLex !== 0) return groupLex;
          const oDiff = (a.order ?? 0) - (b.order ?? 0);
          if (oDiff !== 0) return oDiff;
          return a.name.localeCompare(b.name);
        });
      onList(list);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, 'microfonistas');
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function saveMicrofonista(
  person: Omit<MicrofonistaPerson, 'createdAt' | 'updatedAt'>,
  isNew: boolean,
  actorEmail: string
): Promise<void> {
  const id = sanitizeId(person.id);
  const path = `microfonistas/${id}`;
  const cleanPayload = {
    name: clampStr(person.name, 60) || 'Microfonista',
    group: clampStr(person.group, 40) || 'Prioridad',
    order: Math.max(0, Math.min(1000, Math.round(person.order))),
    notes: clampStr(person.notes ?? '', 80),
    isPublic: true,
    updatedAt: serverTimestamp(),
  };

  try {
    if (isNew) {
      await setDoc(doc(db, 'microfonistas', id), {
        ...cleanPayload,
        createdAt: serverTimestamp(),
      });
      await recordAuditLog(
        'person_change',
        `Microfonista agregado (${cleanPayload.group}): ${cleanPayload.name}.`,
        actorEmail
      );
    } else {
      await updateDoc(doc(db, 'microfonistas', id), cleanPayload);
      await recordAuditLog(
        'person_change',
        `Microfonista actualizado (${cleanPayload.group}): ${cleanPayload.name}.`,
        actorEmail
      );
    }
  } catch (err) {
    handleFirestoreError(err, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

export async function deleteMicrofonista(
  person: MicrofonistaPerson,
  actorEmail: string
): Promise<void> {
  const id = sanitizeId(person.id);
  try {
    await deleteDoc(doc(db, 'microfonistas', id));
    await recordAuditLog(
      'person_change',
      `Microfonista eliminado (${person.group}): ${person.name}.`,
      actorEmail
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `microfonistas/${id}`);
  }
}

export async function reorderMicrofonistasBatch(
  updates: Array<{ id: string; order: number }>,
  actorEmail: string
): Promise<void> {
  if (updates.length === 0) return;
  try {
    const batch = writeBatch(db);
    for (const u of updates) {
      const id = sanitizeId(u.id);
      batch.update(doc(db, 'microfonistas', id), {
        order: Math.max(0, Math.min(1000, Math.round(u.order))),
        updatedAt: serverTimestamp(),
      });
    }
    const logId = sanitizeId(`log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
    batch.set(doc(db, 'auditLogs', logId), {
      action: 'person_change',
      summary: 'Orden de microfonistas disponibles actualizado.',
      actorEmail: clampStr(actorEmail, 120),
      affectedDates: [],
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'microfonistas (reorder)');
  }
}

export async function seedDefaultMicrofonistas(actorEmail: string): Promise<void> {
  try {
    const batch = writeBatch(db);
    for (const item of DEFAULT_MICROFONISTAS) {
      batch.set(doc(db, 'microfonistas', item.id), {
        name: item.name,
        group: item.group,
        order: item.order,
        notes: '',
        isPublic: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    const logId = sanitizeId(`log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
    batch.set(doc(db, 'auditLogs', logId), {
      action: 'seed_data',
      summary: `Lista predeterminada de microfonistas cargada (${DEFAULT_MICROFONISTAS.length} disponibles).`,
      actorEmail: clampStr(actorEmail, 120),
      affectedDates: [],
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'microfonistas (seed)');
  }
}
