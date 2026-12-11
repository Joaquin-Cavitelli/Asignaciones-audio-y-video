import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  CalendarPlus,
  Check,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  ImageDown,
  Info,
  Lock,
  LogIn,
  Mic,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  User,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  formatDayMonthEs,
  formatFullDateEs,
  formatLongDateEs,
  formatWeekdayEs,
  getTodayIso,
} from '../lib/dateUtils';
import {
  clearCurrentSchedule,
  DEFAULT_EXTRA_ASSIGNMENT_TYPES,
  deleteMeetingRecord,
  deleteScheduleSnapshot,
  restoreScheduleSnapshot,
  saveBatchMeetings,
  saveManualScheduleSnapshot,
  saveSingleMeeting,
  updateScheduleSnapshotVisibility,
} from '../lib/firestoreService';
import { useCurrentIsoDate } from '../hooks/useCurrentIsoDate';
import {
  downloadMemberCalendarIcs,
  type MemberCalendarEvent,
} from '../lib/calendarExport';
import { exportScheduleAsPng } from '../lib/scheduleImageExport';
import { isScheduleBoardMeeting } from '../lib/scheduler';
import type {
  AdditionalAssignment,
  MeetingRecord,
  ScheduleSnapshot,
  TaskDefinition,
  TeamPerson,
  TechnicalAssignment,
} from '../types';

type ViewerIdentity =
  | { mode: 'person'; personId: string | null; name: string; color?: string }
  | { mode: 'all' };

const VIEWER_IDENTITY_STORAGE_KEY = 'gestor_viewer_identity_v1';

function readStoredViewerIdentity(): ViewerIdentity | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(VIEWER_IDENTITY_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ViewerIdentity>;
    if (parsed.mode === 'all') {
      return { mode: 'all' };
    }
    if (parsed.mode === 'person' && typeof parsed.name === 'string' && parsed.name.trim()) {
      return {
        mode: 'person',
        personId: typeof parsed.personId === 'string' && parsed.personId ? parsed.personId : null,
        name: parsed.name.trim(),
        color: typeof parsed.color === 'string' ? parsed.color : undefined,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function writeStoredViewerIdentity(identity: ViewerIdentity | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!identity) {
      window.localStorage.removeItem(VIEWER_IDENTITY_STORAGE_KEY);
    } else {
      window.localStorage.setItem(VIEWER_IDENTITY_STORAGE_KEY, JSON.stringify(identity));
    }
  } catch {
    // Ignore storage quota/privacy mode errors
  }
}

interface ScheduleBoardProps {
  meetings: MeetingRecord[];
  snapshots: ScheduleSnapshot[];
  people: TeamPerson[];
  tasks: TaskDefinition[];
  organizationName: string;
  meetingTime?: string;
  extraAssignmentTypes?: string[];
  isAdmin: boolean;
  authReady?: boolean;
  authLoading?: boolean;
  dataLoading?: boolean;
  peopleLoading?: boolean;
  allowEarlyViewerPrompt?: boolean;
  onAdminSignIn?: () => void;
  actorEmail: string;
  onNavigateTab: (tab: 'generator' | 'pdf' | 'people' | 'microfonistas' | 'settings') => void;
}

function formatSnapshotTimestampEs(ts: unknown): string {
  if (
    ts &&
    typeof ts === 'object' &&
    'toDate' in ts &&
    typeof (ts as { toDate: () => Date }).toDate === 'function'
  ) {
    return (ts as { toDate: () => Date }).toDate().toLocaleString('es-ES', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  return 'Reciente';
}

export const ScheduleBoard: React.FC<ScheduleBoardProps> = ({
  meetings,
  snapshots,
  people,
  tasks,
  organizationName,
  meetingTime,
  extraAssignmentTypes,
  isAdmin,
  authReady = true,
  authLoading = false,
  dataLoading = false,
  peopleLoading = false,
  allowEarlyViewerPrompt = false,
  onAdminSignIn,
  actorEmail,
  onNavigateTab,
}) => {
  const extraPresets = useMemo(
    () =>
      extraAssignmentTypes && extraAssignmentTypes.length > 0
        ? extraAssignmentTypes
        : DEFAULT_EXTRA_ASSIGNMENT_TYPES,
    [extraAssignmentTypes]
  );
  const [periodFilter, setPeriodFilter] = useState<'upcoming' | 'past'>('upcoming');
  const [personalMode, setPersonalMode] = useState(false);
  const [personalFocus, setPersonalFocus] = useState<{
    personId: string | null;
    name: string;
    color?: string;
  } | null>(null);
  const [viewerIdentity, setViewerIdentity] = useState<ViewerIdentity | null>(() =>
    readStoredViewerIdentity()
  );
  const [pickingViewerIdentity, setPickingViewerIdentity] = useState(false);
  const [selectedMeeting, setSelectedMeeting] = useState<MeetingRecord | null>(null);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [editingMeeting, setEditingMeeting] = useState<MeetingRecord | null>(null);
  const [newMeetingModal, setNewMeetingModal] = useState(false);
  const [newDate, setNewDate] = useState(getTodayIso());
  const [newTitle, setNewTitle] = useState('');
  const [saving, setSaving] = useState(false);
  const [exportingImage, setExportingImage] = useState(false);
  const [exportSuccess, setExportSuccess] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Clear schedule modal state
  const [clearModalOpen, setClearModalOpen] = useState(false);
  const [clearMode, setClearMode] = useState<'delete_all' | 'clear_tech_only'>('delete_all');
  const [archiveBeforeClear, setArchiveBeforeClear] = useState(true);
  const [archivePublic, setArchivePublic] = useState(true);
  const [archiveLabel, setArchiveLabel] = useState('');

  // Schedule archive drawer (Archivador) modal state
  const [historyOpen, setHistoryOpen] = useState(false);
  const [expandedSnapshotId, setExpandedSnapshotId] = useState<string | null>(null);
  const [manualSnapLabel, setManualSnapLabel] = useState('');
  const [manualSnapPublic, setManualSnapPublic] = useState(true);
  const [clearAfterArchive, setClearAfterArchive] = useState(false);
  const [confirmDeleteSnapId, setConfirmDeleteSnapId] = useState<string | null>(null);
  const [restoreConfirmSnap, setRestoreConfirmSnap] = useState<ScheduleSnapshot | null>(null);
  const [replaceOnRestore, setReplaceOnRestore] = useState(true);
  const [historyActionBusy, setHistoryActionBusy] = useState(false);
  const [togglingSnapId, setTogglingSnapId] = useState<string | null>(null);

  // Calendar export modal (Admin only)
  const [calendarModalOpen, setCalendarModalOpen] = useState(false);
  const [calendarSourceSnapshot, setCalendarSourceSnapshot] =
    useState<ScheduleSnapshot | null>(null);
  const [calendarTargetKey, setCalendarTargetKey] = useState('');
  const [calendarIncludePast, setCalendarIncludePast] = useState(false);

  // Additional assignment inline form inside edit modal
  const [addPersonId, setAddPersonId] = useState('');
  const [addType, setAddType] = useState('');

  // Quick "+ Asignación extra" dedicated modal
  const [extraModalOpen, setExtraModalOpen] = useState(false);
  const [extraDate, setExtraDate] = useState(getTodayIso());
  const [extraPersonId, setExtraPersonId] = useState('');
  const [extraType, setExtraType] = useState('');
  const [extraQueue, setExtraQueue] = useState<
    Array<{ id: string; date: string; personId: string; personName: string; assignmentType: string }>
  >([]);

  const todayIso = useCurrentIsoDate();
  const todayLongLabel = useMemo(() => formatLongDateEs(todayIso), [todayIso]);

  const activeTasks = useMemo(
    () => tasks.filter((t) => t.active).sort((a, b) => a.order - b.order),
    [tasks]
  );

  // Merge active team members with archived peopleSnapshot fallbacks so archived schedules always resolve names & colors
  const effectivePeopleById = useMemo(() => {
    const map = new Map<string, { id: string; name: string; color: string; aliases?: string[] }>();
    // Older snapshots first so newer snapshots and live people override
    for (let i = snapshots.length - 1; i >= 0; i -= 1) {
      for (const p of snapshots[i].peopleSnapshot || []) {
        if (p.id) {
          map.set(p.id, { id: p.id, name: p.name, color: p.color });
        }
      }
    }
    for (const p of people) {
      map.set(p.id, p);
    }
    return map;
  }, [people, snapshots]);

  const peopleById = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const meetingByDate = useMemo(() => new Map(meetings.map((m) => [m.date, m])), [meetings]);

  // Admin live board meetings
  const boardMeetings = useMemo(
    () => meetings.filter(isScheduleBoardMeeting),
    [meetings]
  );

  // Non-admin viewer meetings: strictly sourced from archived snapshots marked visible, ordered with next upcoming (including today) first
  const archivedViewerMeetings = useMemo(() => {
    const byDate = new Map<string, MeetingRecord>();
    for (const snap of snapshots) {
      if (!snap.isPublic) continue;
      for (const entry of snap.meetings || []) {
        if (!entry.date || byDate.has(entry.date)) continue;
        byDate.set(entry.date, {
          id: `arch-${entry.date}`,
          date: entry.date,
          title: entry.title || '',
          isSpecial: Boolean(entry.isSpecial),
          assignments: entry.assignments || [],
          additionalAssignments: entry.additionalAssignments || [],
          isPublic: true,
        });
      }
    }
    const all = Array.from(byDate.values());
    const upcomingOrToday = all
      .filter((m) => m.date >= todayIso)
      .sort((a, b) => a.date.localeCompare(b.date));
    const past = all
      .filter((m) => m.date < todayIso)
      .sort((a, b) => b.date.localeCompare(a.date));
    return [...upcomingOrToday, ...past];
  }, [snapshots, todayIso]);

  const viewerTasks = useMemo(() => {
    const map = new Map<string, TaskDefinition>();
    for (const t of activeTasks) {
      map.set(t.id, t);
    }
    const referencedTaskIds = new Set<string>();
    for (const m of archivedViewerMeetings) {
      for (const a of m.assignments) {
        if (a.taskId) referencedTaskIds.add(a.taskId);
      }
    }
    for (const snap of snapshots) {
      for (const st of snap.tasksSnapshot || []) {
        if (referencedTaskIds.has(st.id) && !map.has(st.id)) {
          map.set(st.id, {
            id: st.id,
            name: st.name,
            order: st.order,
            active: true,
            isPublic: true,
          });
        }
      }
    }
    return Array.from(map.values()).sort((a, b) => a.order - b.order);
  }, [activeTasks, archivedViewerMeetings, snapshots]);

  const displayedTasks = isAdmin ? activeTasks : viewerTasks;
  const sourceMeetings = isAdmin ? boardMeetings : archivedViewerMeetings;

  const pendingExtraMeetingsCount = useMemo(
    () =>
      meetings.filter(
        (m) => !isScheduleBoardMeeting(m) && m.additionalAssignments.length > 0
      ).length,
    [meetings]
  );

  // Selectable team members for the non-admin identity picker
  const viewerSelectablePeople = useMemo(() => {
    const map = new Map<string, { key: string; personId: string | null; name: string; color?: string }>();
    for (const p of people) {
      if (p.active) {
        map.set(`id:${p.id}`, {
          key: `id:${p.id}`,
          personId: p.id,
          name: p.name,
          color: p.color,
        });
      }
    }
    for (const m of archivedViewerMeetings) {
      for (const a of m.assignments) {
        if (!a.personId || map.has(`id:${a.personId}`)) continue;
        const resolved = effectivePeopleById.get(a.personId);
        if (resolved) {
          map.set(`id:${resolved.id}`, {
            key: `id:${resolved.id}`,
            personId: resolved.id,
            name: resolved.name,
            color: resolved.color,
          });
        }
      }
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [people, archivedViewerMeetings, effectivePeopleById]);

  const resolvedViewerFocus = useMemo(() => {
    if (isAdmin || !viewerIdentity || viewerIdentity.mode !== 'person') return null;
    const livePerson = viewerIdentity.personId
      ? effectivePeopleById.get(viewerIdentity.personId)
      : undefined;
    return {
      personId: viewerIdentity.personId,
      name: livePerson?.name || viewerIdentity.name,
      color: livePerson?.color || viewerIdentity.color,
    };
  }, [isAdmin, viewerIdentity, effectivePeopleById]);

  const activeFocus = isAdmin
    ? personalMode
      ? personalFocus
      : null
    : resolvedViewerFocus;
  const isPersonalActive = Boolean(activeFocus);

  const matchesPersonalFocus = (personId?: string | null, personName?: string | null): boolean => {
    if (!activeFocus) return true;
    const validFocusId = Boolean(activeFocus.personId && activeFocus.personId !== 'unmatched');
    const validTargetId = Boolean(personId && personId !== 'unmatched');
    if (validFocusId && validTargetId) {
      return personId === activeFocus.personId;
    }
    const focusNorm = activeFocus.name.trim().toLowerCase();
    const targetNorm = (personName || '').trim().toLowerCase();
    if (!focusNorm || !targetNorm) return false;
    if (focusNorm === targetNorm) return true;
    if (validFocusId) {
      const p = effectivePeopleById.get(activeFocus.personId!);
      if (p?.aliases?.some((a) => a.trim().toLowerCase() === targetNorm)) {
        return true;
      }
    }
    return false;
  };

  const selectViewerPerson = (entry: { personId: string | null; name: string; color?: string }) => {
    const next: ViewerIdentity = {
      mode: 'person',
      personId: entry.personId,
      name: entry.name,
      color: entry.color,
    };
    setViewerIdentity(next);
    writeStoredViewerIdentity(next);
    setPickingViewerIdentity(false);
  };

  const selectViewerAll = () => {
    const next: ViewerIdentity = { mode: 'all' };
    setViewerIdentity(next);
    writeStoredViewerIdentity(next);
    setPickingViewerIdentity(false);
  };

  const filteredMeetings = useMemo(() => {
    return sourceMeetings.filter((m) => {
      if (periodFilter === 'upcoming' && m.date < todayIso) return false;
      if (periodFilter === 'past' && m.date >= todayIso) return false;
      return true;
    });
  }, [sourceMeetings, periodFilter, todayIso]);

  const togglePersonalPerson = (personId: string | null, name: string, color?: string) => {
    const cleanId = personId && personId !== 'unmatched' ? personId : null;
    const cleanName = name.trim();
    if (!cleanName) return;
    setPersonalFocus((prev) => {
      if (prev) {
        const sameId = Boolean(cleanId && prev.personId && cleanId === prev.personId);
        const sameName = prev.name.trim().toLowerCase() === cleanName.toLowerCase();
        if (sameId || (!cleanId && !prev.personId && sameName)) {
          return null;
        }
      }
      const matchedTeamPerson = cleanId ? peopleById.get(cleanId) : undefined;
      return {
        personId: cleanId,
        name: matchedTeamPerson?.name || cleanName,
        color: color || matchedTeamPerson?.color,
      };
    });
  };

  const personalSelectablePeople = useMemo(() => {
    const map = new Map<string, { key: string; personId: string | null; name: string; color?: string }>();
    for (const p of people) {
      if (!p.active && !boardMeetings.some((m) =>
        m.assignments.some((a) => a.personId === p.id) ||
        m.additionalAssignments.some((a) => a.personId === p.id)
      )) {
        continue;
      }
      map.set(`id:${p.id}`, {
        key: `id:${p.id}`,
        personId: p.id,
        name: p.name,
        color: p.color,
      });
    }
    for (const m of boardMeetings) {
      for (const a of m.additionalAssignments) {
        if (a.personId && a.personId !== 'unmatched' && map.has(`id:${a.personId}`)) {
          continue;
        }
        const norm = a.personName.trim().toLowerCase();
        if (!norm) continue;
        const alreadyKnown = Array.from(map.values()).some(
          (entry) => entry.name.trim().toLowerCase() === norm
        );
        if (!alreadyKnown) {
          map.set(`name:${norm}`, {
            key: `name:${norm}`,
            personId: null,
            name: a.personName.trim(),
          });
        }
      }
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [people, boardMeetings]);

  const personalCounts = useMemo(() => {
    if (!isPersonalActive || !activeFocus) return { tech: 0, extra: 0, upcomingTotal: 0 };
    let tech = 0;
    let extra = 0;
    let upcomingTotal = 0;
    for (const m of filteredMeetings) {
      let matchedInMeeting = false;
      for (const task of displayedTasks) {
        const assignment = m.assignments.find((a) => a.taskId === task.id);
        const p = assignment?.personId ? effectivePeopleById.get(assignment.personId) : null;
        if (p && matchesPersonalFocus(p.id, p.name)) {
          tech += 1;
          matchedInMeeting = true;
        }
      }
      for (const add of m.additionalAssignments) {
        if (matchesPersonalFocus(add.personId, add.personName)) {
          extra += 1;
          matchedInMeeting = true;
        }
      }
      if (matchedInMeeting && m.date >= todayIso) {
        upcomingTotal += 1;
      }
    }
    return { tech, extra, upcomingTotal };
  }, [isPersonalActive, activeFocus, filteredMeetings, displayedTasks, effectivePeopleById, todayIso]);

  const calendarPeopleLookup = useMemo(() => {
    const map = new Map<string, { id: string; name: string; color: string; aliases?: string[] }>();
    for (const [id, person] of effectivePeopleById.entries()) {
      map.set(id, person);
    }
    if (calendarSourceSnapshot) {
      for (const p of calendarSourceSnapshot.peopleSnapshot || []) {
        if (p.id && !map.has(p.id)) {
          map.set(p.id, { id: p.id, name: p.name, color: p.color });
        }
      }
    }
    return map;
  }, [effectivePeopleById, calendarSourceSnapshot]);

  const matchesCalendarMember = (
    focus: { personId: string | null; name: string },
    personId?: string | null,
    personName?: string | null
  ): boolean => {
    const validFocusId = Boolean(focus.personId && focus.personId !== 'unmatched');
    const validTargetId = Boolean(personId && personId !== 'unmatched');
    if (validFocusId && validTargetId) {
      return personId === focus.personId;
    }
    const focusNorm = focus.name.trim().toLowerCase();
    const targetNorm = (personName || '').trim().toLowerCase();
    if (!focusNorm || !targetNorm) return false;
    if (focusNorm === targetNorm) return true;
    if (validFocusId) {
      const p = calendarPeopleLookup.get(focus.personId!);
      if (p?.aliases?.some((a) => a.trim().toLowerCase() === targetNorm)) {
        return true;
      }
    }
    return false;
  };

  const calendarSelectablePeople = useMemo(() => {
    if (!calendarSourceSnapshot) return personalSelectablePeople;
    const map = new Map<string, { key: string; personId: string | null; name: string; color?: string }>();
    for (const p of people) {
      if (p.active) {
        map.set(`id:${p.id}`, {
          key: `id:${p.id}`,
          personId: p.id,
          name: p.name,
          color: p.color,
        });
      }
    }
    for (const p of calendarSourceSnapshot.peopleSnapshot || []) {
      if (p.id && !map.has(`id:${p.id}`)) {
        map.set(`id:${p.id}`, {
          key: `id:${p.id}`,
          personId: p.id,
          name: p.name,
          color: p.color,
        });
      }
    }
    for (const m of calendarSourceSnapshot.meetings || []) {
      for (const a of m.assignments || []) {
        if (a.personId && !map.has(`id:${a.personId}`)) {
          const resolved = calendarPeopleLookup.get(a.personId);
          if (resolved) {
            map.set(`id:${resolved.id}`, {
              key: `id:${resolved.id}`,
              personId: resolved.id,
              name: resolved.name,
              color: resolved.color,
            });
          }
        }
      }
      for (const add of m.additionalAssignments || []) {
        if (add.personId && add.personId !== 'unmatched' && map.has(`id:${add.personId}`)) {
          continue;
        }
        const norm = add.personName.trim().toLowerCase();
        if (!norm) continue;
        const alreadyKnown = Array.from(map.values()).some(
          (entry) => entry.name.trim().toLowerCase() === norm
        );
        if (!alreadyKnown) {
          map.set(`name:${norm}`, {
            key: `name:${norm}`,
            personId: null,
            name: add.personName.trim(),
          });
        }
      }
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [calendarSourceSnapshot, personalSelectablePeople, people, calendarPeopleLookup]);

  const getCalendarEventsForMember = (
    member: { personId: string | null; name: string },
    includePast: boolean,
    snapshotOverride?: ScheduleSnapshot | null
  ): MemberCalendarEvent[] => {
    const sourceSnap =
      snapshotOverride !== undefined ? snapshotOverride : calendarSourceSnapshot;
    const rawMeetings = sourceSnap
      ? (sourceSnap.meetings || []).map((m) => ({
          date: m.date,
          title: m.title,
          assignments: m.assignments || [],
          additionalAssignments: m.additionalAssignments || [],
        }))
      : boardMeetings;
    const baseTasks =
      sourceSnap && sourceSnap.tasksSnapshot.length > 0
        ? [...sourceSnap.tasksSnapshot].sort((a, b) => a.order - b.order)
        : activeTasks;
    const taskSeenIds = new Set(baseTasks.map((t) => t.id));
    const sourceTasks = [...baseTasks];
    for (const m of rawMeetings) {
      for (const a of m.assignments) {
        if (a.taskId && !taskSeenIds.has(a.taskId)) {
          const fallbackTask = tasks.find((t) => t.id === a.taskId);
          if (fallbackTask) {
            taskSeenIds.add(fallbackTask.id);
            sourceTasks.push(fallbackTask);
          }
        }
      }
    }

    const sourcePeopleLookup = new Map<string, { id: string; name: string; color: string }>();
    for (const [id, p] of effectivePeopleById.entries()) {
      sourcePeopleLookup.set(id, { id: p.id, name: p.name, color: p.color });
    }
    for (const p of people) {
      sourcePeopleLookup.set(p.id, { id: p.id, name: p.name, color: p.color });
    }
    if (sourceSnap) {
      for (const p of sourceSnap.peopleSnapshot || []) {
        sourcePeopleLookup.set(p.id, { id: p.id, name: p.name, color: p.color });
      }
    }

    const sorted = [...rawMeetings].sort((a, b) => a.date.localeCompare(b.date));
    const events: MemberCalendarEvent[] = [];
    for (const m of sorted) {
      if (!includePast && m.date < todayIso) continue;
      const techRoles: string[] = [];
      for (const task of sourceTasks) {
        const assignment = m.assignments.find((a) => a.taskId === task.id);
        const p = assignment?.personId ? sourcePeopleLookup.get(assignment.personId) : null;
        if (p && matchesCalendarMember(member, p.id, p.name)) {
          techRoles.push(task.name);
        }
      }
      const extraRoles: string[] = [];
      for (const add of m.additionalAssignments) {
        if (matchesCalendarMember(member, add.personId, add.personName)) {
          extraRoles.push(add.assignmentType);
        }
      }
      if (techRoles.length > 0 || extraRoles.length > 0) {
        events.push({
          date: m.date,
          meetingTitle: m.title || undefined,
          techRoles,
          extraRoles,
        });
      }
    }
    return events;
  };

  const adminCalendarOptions = useMemo(() => {
    if (!isAdmin) return [];
    return calendarSelectablePeople.map((person) => {
      const events = getCalendarEventsForMember(person, calendarIncludePast);
      return { ...person, events };
    });
  }, [
    isAdmin,
    calendarSelectablePeople,
    calendarSourceSnapshot,
    boardMeetings,
    activeTasks,
    calendarPeopleLookup,
    todayIso,
    calendarIncludePast,
  ]);

  const selectedCalendarMember = useMemo(() => {
    if (!isAdmin || adminCalendarOptions.length === 0) return null;
    return (
      adminCalendarOptions.find((o) => o.key === calendarTargetKey) ||
      adminCalendarOptions.find((o) => o.events.length > 0) ||
      adminCalendarOptions[0]
    );
  }, [isAdmin, adminCalendarOptions, calendarTargetKey]);

  const openAdminCalendarModal = (snap: ScheduleSnapshot | null = null) => {
    if (!isAdmin) return;
    setCalendarSourceSnapshot(snap);
    const hasUpcomingInSource = snap
      ? (snap.meetings || []).some((m) => m.date >= todayIso)
      : boardMeetings.some((m) => m.date >= todayIso);
    const defaultIncludePast = !hasUpcomingInSource;

    const candidatePeople = (() => {
      if (!snap) return personalSelectablePeople;
      const map = new Map<string, { key: string; personId: string | null; name: string; color?: string }>();
      for (const p of snap.peopleSnapshot || []) {
        map.set(`id:${p.id}`, { key: `id:${p.id}`, personId: p.id, name: p.name, color: p.color });
      }
      for (const p of people) {
        if (!map.has(`id:${p.id}`)) {
          map.set(`id:${p.id}`, { key: `id:${p.id}`, personId: p.id, name: p.name, color: p.color });
        }
      }
      for (const m of snap.meetings || []) {
        for (const add of m.additionalAssignments || []) {
          if (add.personId && add.personId !== 'unmatched' && map.has(`id:${add.personId}`)) continue;
          const norm = add.personName.trim().toLowerCase();
          if (!norm) continue;
          const exists = Array.from(map.values()).some((e) => e.name.trim().toLowerCase() === norm);
          if (!exists) {
            map.set(`name:${norm}`, { key: `name:${norm}`, personId: null, name: add.personName.trim() });
          }
        }
      }
      return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
    })();

    if (personalFocus && !snap) {
      const key = personalFocus.personId
        ? `id:${personalFocus.personId}`
        : `name:${personalFocus.name.trim().toLowerCase()}`;
      setCalendarTargetKey(key);
    } else {
      const firstWithEvents = candidatePeople.find(
        (p) => getCalendarEventsForMember(p, defaultIncludePast, snap).length > 0
      );
      setCalendarTargetKey(firstWithEvents?.key || candidatePeople[0]?.key || '');
    }
    setCalendarIncludePast(defaultIncludePast);
    setCalendarModalOpen(true);
  };

  const handleDownloadAdminMemberCalendar = () => {
    if (!isAdmin || !selectedCalendarMember || selectedCalendarMember.events.length === 0) {
      return;
    }
    const { count } = downloadMemberCalendarIcs({
      personName: selectedCalendarMember.name,
      organizationName,
      meetingTime,
      events: selectedCalendarMember.events,
    });
    if (count > 0) {
      setCalendarModalOpen(false);
      setExportSuccess(
        `Calendario de ${selectedCalendarMember.name} descargado (${count} ${count === 1 ? 'evento' : 'eventos'}).`
      );
      setTimeout(() => setExportSuccess(null), 4500);
    }
  };

  const buildDefaultRangeLabel = () => {
    if (boardMeetings.length === 0) return 'Cronograma guardado';
    const sorted = [...boardMeetings].sort((a, b) => a.date.localeCompare(b.date));
    const first = formatDayMonthEs(sorted[0].date);
    const last = formatDayMonthEs(sorted[sorted.length - 1].date);
    return first === last ? `Cronograma ${first}` : `Cronograma ${first} – ${last}`;
  };

  const handleDownloadCurrentImage = async () => {
    const rows = filteredMeetings.length > 0 ? filteredMeetings : boardMeetings;
    if (rows.length === 0 || exportingImage) return;
    setExportingImage(true);
    setErrorMsg(null);
    try {
      await exportScheduleAsPng({
        meetings: rows,
        tasks: activeTasks,
        people,
        organizationName,
      });
      setExportSuccess('Imagen PNG descargada');
      setTimeout(() => setExportSuccess(null), 2600);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo generar la imagen.');
    } finally {
      setExportingImage(false);
    }
  };

  const handleDownloadSnapshotImage = async (snap: ScheduleSnapshot) => {
    if (exportingImage) return;
    setExportingImage(true);
    setErrorMsg(null);
    try {
      const snapTasks =
        snap.tasksSnapshot.length > 0
          ? [...snap.tasksSnapshot].sort((a, b) => a.order - b.order)
          : activeTasks;
      const mergedPeopleMap = new Map<string, { id: string; name: string; color: string }>();
      for (const p of people) mergedPeopleMap.set(p.id, { id: p.id, name: p.name, color: p.color });
      for (const p of snap.peopleSnapshot) mergedPeopleMap.set(p.id, p);

      await exportScheduleAsPng({
        meetings: snap.meetings,
        tasks: snapTasks,
        people: Array.from(mergedPeopleMap.values()),
        organizationName,
        subtitle: `${snap.label} · ${snap.meetingCount} reuniones`,
        fileName: `asignaciones-${snap.dateFrom}${snap.dateTo && snap.dateTo !== snap.dateFrom ? `-al-${snap.dateTo}` : ''}.png`,
      });
      setExportSuccess('Imagen del archivador descargada');
      setTimeout(() => setExportSuccess(null), 2600);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo generar la imagen del archivo.');
    } finally {
      setExportingImage(false);
    }
  };

  const openClearScheduleModal = () => {
    setArchiveLabel(buildDefaultRangeLabel());
    setArchiveBeforeClear(true);
    setArchivePublic(true);
    setClearMode('delete_all');
    setErrorMsg(null);
    setClearModalOpen(true);
  };

  const handleConfirmClearSchedule = async () => {
    if (!isAdmin || saving || boardMeetings.length === 0) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      await clearCurrentSchedule({
        meetings: boardMeetings,
        tasks,
        people,
        archiveFirst: archiveBeforeClear,
        archiveLabel: archiveLabel.trim() || buildDefaultRangeLabel(),
        archivePublic,
        mode: clearMode,
        actorEmail,
      });
      setClearModalOpen(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo borrar el cronograma.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveManualSnapshot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || historyActionBusy || boardMeetings.length === 0) return;
    setHistoryActionBusy(true);
    setErrorMsg(null);
    try {
      const label = manualSnapLabel.trim() || buildDefaultRangeLabel();
      if (clearAfterArchive) {
        await clearCurrentSchedule({
          meetings: boardMeetings,
          tasks,
          people,
          archiveFirst: true,
          archiveLabel: label,
          archivePublic: manualSnapPublic,
          mode: 'delete_all',
          actorEmail,
        });
      } else {
        await saveManualScheduleSnapshot({
          label,
          meetings: boardMeetings,
          tasks,
          people,
          actorEmail,
          isPublic: manualSnapPublic,
        });
      }
      setManualSnapLabel('');
      setClearAfterArchive(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo guardar en el archivador.');
    } finally {
      setHistoryActionBusy(false);
    }
  };

  const handleToggleSnapshotVisibility = async (snap: ScheduleSnapshot) => {
    if (!isAdmin || togglingSnapId || historyActionBusy) return;
    setTogglingSnapId(snap.id);
    setErrorMsg(null);
    try {
      await updateScheduleSnapshotVisibility(
        snap.id,
        snap.label,
        !snap.isPublic,
        actorEmail
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo actualizar la visibilidad del archivo.'
      );
    } finally {
      setTogglingSnapId(null);
    }
  };

  const handleRestoreSnapshot = async (snap: ScheduleSnapshot, replaceAll: boolean) => {
    if (!isAdmin || historyActionBusy) return;
    setHistoryActionBusy(true);
    setErrorMsg(null);
    try {
      await restoreScheduleSnapshot({
        snapshot: snap,
        existingMeetings: meetings,
        boardDatesToReplace: boardMeetings.map((m) => m.date),
        replaceCurrentAll: replaceAll,
        actorEmail,
      });
      setRestoreConfirmSnap(null);
      setHistoryOpen(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al volver a traer el cronograma.');
    } finally {
      setHistoryActionBusy(false);
    }
  };

  const handleDeleteSnapshot = async (snap: ScheduleSnapshot) => {
    if (!isAdmin || historyActionBusy) return;
    setHistoryActionBusy(true);
    setErrorMsg(null);
    try {
      await deleteScheduleSnapshot(snap.id, snap.label, actorEmail);
      setConfirmDeleteSnapId(null);
      if (expandedSnapshotId === snap.id) {
        setExpandedSnapshotId(null);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo eliminar del archivador.');
    } finally {
      setHistoryActionBusy(false);
    }
  };

  const openEditModal = (m: MeetingRecord) => {
    setEditingMeeting(JSON.parse(JSON.stringify(m)) as MeetingRecord);
    setAddPersonId(people[0]?.id || '');
    setAddType('');
    setErrorMsg(null);
  };

  const openExtraModal = (presetDate?: string) => {
    setExtraDate(presetDate || meetings[0]?.date || getTodayIso());
    setExtraPersonId(people[0]?.id || '');
    setExtraType('');
    setExtraQueue([]);
    setErrorMsg(null);
    setExtraModalOpen(true);
  };

  const handleAddToExtraQueue = (e: React.FormEvent) => {
    e.preventDefault();
    const pid = extraPersonId || people[0]?.id;
    const p = pid ? peopleById.get(pid) : null;
    if (!extraDate || !p || !extraType.trim()) {
      setErrorMsg('Selecciona fecha, integrante y describe la asignación extra.');
      return;
    }
    setErrorMsg(null);
    setExtraQueue((prev) => [
      ...prev,
      {
        id: `ext-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        date: extraDate,
        personId: p.id,
        personName: p.name,
        assignmentType: extraType.trim(),
      },
    ]);
    setExtraType('');
  };

  const handleSaveExtraModal = async () => {
    // Allow saving either queued items OR the currently filled single form if queue is empty
    let itemsToCommit = [...extraQueue];
    if (itemsToCommit.length === 0) {
      const pid = extraPersonId || people[0]?.id;
      const p = pid ? peopleById.get(pid) : null;
      if (!extraDate || !p || !extraType.trim()) {
        setErrorMsg('Agrega al menos una asignación extra antes de guardar.');
        return;
      }
      itemsToCommit = [
        {
          id: `ext-${Date.now()}`,
          date: extraDate,
          personId: p.id,
          personName: p.name,
          assignmentType: extraType.trim(),
        },
      ];
    }

    setSaving(true);
    setErrorMsg(null);
    try {
      const grouped = new Map<string, typeof itemsToCommit>();
      for (const item of itemsToCommit) {
        const list = grouped.get(item.date) || [];
        list.push(item);
        grouped.set(item.date, list);
      }

      const batchPayload = Array.from(grouped.entries()).map(([date, list]) => {
        const existing = meetingByDate.get(date);
        const newAdditionals: AdditionalAssignment[] = list.map((item, idx) => ({
          id: `${date}-m-${Date.now()}-${idx}`,
          personId: item.personId,
          personName: item.personName,
          assignmentType: item.assignmentType,
          source: 'manual',
        }));

        return {
          meeting: {
            id: date,
            date,
            title: existing?.title || '',
            isSpecial: existing?.isSpecial || false,
            assignments:
              existing?.assignments ||
              activeTasks.map((t) => ({
                taskId: t.id,
                personId: null,
                locked: false,
                manualOverride: false,
                reason: 'Pendiente de asignación técnica',
              })),
            additionalAssignments: [
              ...(existing?.additionalAssignments || []),
              ...newAdditionals,
            ],
            isPublic: true,
          },
          exists: Boolean(existing),
        };
      });

      await saveBatchMeetings(
        batchPayload,
        'assignment_edit',
        `Asignación extra agregada manualmente (${itemsToCommit.length} registro(s)).`,
        actorEmail
      );
      const hasPendingDate = batchPayload.some(
        (item) => !isScheduleBoardMeeting(item.meeting)
      );
      setExtraModalOpen(false);
      setExtraQueue([]);
      setExtraType('');
      if (hasPendingDate) {
        setExportSuccess(
          'Asignación extra guardada; se mostrará en el cronograma cuando confirmes la fecha desde el Generador.'
        );
        setTimeout(() => setExportSuccess(null), 4200);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al guardar asignación extra.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEditedMeeting = async () => {
    if (!editingMeeting || !isAdmin) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const exists = meetings.some((m) => m.date === editingMeeting.date);
      await saveSingleMeeting(
        {
          id: editingMeeting.date,
          date: editingMeeting.date,
          title: editingMeeting.title,
          isSpecial: editingMeeting.isSpecial,
          assignments: editingMeeting.assignments,
          additionalAssignments: editingMeeting.additionalAssignments,
          isPublic: true,
        },
        exists,
        'assignment_edit',
        `Edición manual de asignaciones para el ${formatFullDateEs(editingMeeting.date)}.`,
        actorEmail
      );
      setEditingMeeting(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al guardar cambios.');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateBlankMeeting = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !newDate) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const exists = meetings.some((m) => m.date === newDate);
      if (exists) {
        setErrorMsg('Ya existe una reunión registrada en esa fecha.');
        setSaving(false);
        return;
      }
      const initialAssignments: TechnicalAssignment[] = activeTasks.map((t) => ({
        taskId: t.id,
        personId: null,
        locked: false,
        manualOverride: false,
        reason: 'Reunión creada manualmente',
      }));
      await saveSingleMeeting(
        {
          id: newDate,
          date: newDate,
          title: newTitle.trim(),
          isSpecial: Boolean(newTitle.trim()),
          assignments: initialAssignments,
          additionalAssignments: [],
          isPublic: true,
        },
        false,
        'assignment_edit',
        `Reunión agregada manualmente (${formatFullDateEs(newDate)}).`,
        actorEmail
      );
      setNewMeetingModal(false);
      setNewTitle('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al crear reunión.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteMeeting = async (date: string) => {
    if (!isAdmin) return;
    setSaving(true);
    try {
      await deleteMeetingRecord(date, actorEmail);
      setEditingMeeting(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al eliminar reunión.');
    } finally {
      setSaving(false);
    }
  };

  const updateEditingTaskAssignment = (taskId: string, personId: string | null) => {
    if (!editingMeeting) return;
    const nextAssignments = [...editingMeeting.assignments];
    const idx = nextAssignments.findIndex((a) => a.taskId === taskId);
    const personName = personId ? peopleById.get(personId)?.name || '' : '';
    const updated: TechnicalAssignment = {
      taskId,
      personId,
      locked: idx >= 0 ? nextAssignments[idx].locked : true,
      manualOverride: true,
      reason: personId
        ? `Asignación manual por administrador (${personName})`
        : 'Sin asignar manualmente',
    };
    if (idx >= 0) {
      nextAssignments[idx] = updated;
    } else {
      nextAssignments.push(updated);
    }
    setEditingMeeting({ ...editingMeeting, assignments: nextAssignments });
  };

  const toggleEditingLock = (taskId: string) => {
    if (!editingMeeting) return;
    const next = editingMeeting.assignments.map((a) =>
      a.taskId === taskId ? { ...a, locked: !a.locked } : a
    );
    setEditingMeeting({ ...editingMeeting, assignments: next });
  };

  const addAdditionalToEditing = () => {
    const pid = addPersonId || people[0]?.id;
    if (!editingMeeting || !pid || !addType.trim()) return;
    const p = peopleById.get(pid);
    if (!p) return;
    const item: AdditionalAssignment = {
      id: `${editingMeeting.date}-m-${Date.now()}`,
      personId: p.id,
      personName: p.name,
      assignmentType: addType.trim(),
      source: 'manual',
    };
    setEditingMeeting({
      ...editingMeeting,
      additionalAssignments: [...editingMeeting.additionalAssignments, item],
    });
    setAddType('');
  };

  const removeAdditionalFromEditing = (id: string) => {
    if (!editingMeeting) return;
    setEditingMeeting({
      ...editingMeeting,
      additionalAssignments: editingMeeting.additionalAssignments.filter((a) => a.id !== id),
    });
  };

  const renderHistoryAndClearModals = () => (
    <>
      {/* Clear Schedule Confirmation Modal */}
      {clearModalOpen && isAdmin && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !saving && setClearModalOpen(false)}
        >
          <div
            className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-5 sm:p-6 shadow-xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-lg font-bold text-slate-900">Borrar cronograma</h3>
                <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                  Actualmente hay {boardMeetings.length} reuniones publicadas.
                </p>
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={() => setClearModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {errorMsg && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700">
                {errorMsg}
              </div>
            )}

            <div className="space-y-2.5">
              <div className="text-xs font-semibold text-slate-700">
                ¿Qué deseas hacer con el cronograma actual?
              </div>

              <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 hover:bg-slate-50 cursor-pointer">
                <input
                  type="radio"
                  name="clearMode"
                  checked={clearMode === 'delete_all'}
                  onChange={() => setClearMode('delete_all')}
                  className="mt-0.5"
                />
                <div className="text-xs">
                  <div className="font-semibold text-slate-900">
                    Borrar todo el cronograma
                  </div>
                  <p className="text-slate-500 mt-0.5">
                    Elimina todas las fechas actuales para iniciar un período nuevo desde cero.
                  </p>
                </div>
              </label>

              <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 hover:bg-slate-50 cursor-pointer">
                <input
                  type="radio"
                  name="clearMode"
                  checked={clearMode === 'clear_tech_only'}
                  onChange={() => setClearMode('clear_tech_only')}
                  className="mt-0.5"
                />
                <div className="text-xs">
                  <div className="font-semibold text-slate-900">
                    Borrar solo asignaciones técnicas
                  </div>
                  <p className="text-slate-500 mt-0.5">
                    Limpia Video, Audio y Plataforma, pero conserva las fechas y las asignaciones extras importadas.
                  </p>
                </div>
              </label>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={archiveBeforeClear}
                  onChange={(e) => setArchiveBeforeClear(e.target.checked)}
                />
                Guardar en el archivador antes de borrar (sigue contando en estadísticas)
              </label>

              {archiveBeforeClear && (
                <div className="space-y-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">
                      Nombre en el archivador
                    </label>
                    <input
                      type="text"
                      maxLength={120}
                      value={archiveLabel}
                      onChange={(e) => setArchiveLabel(e.target.value)}
                      placeholder="Ej: Noviembre - Diciembre"
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 bg-white text-xs text-slate-900"
                    />
                  </div>
                  <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={archivePublic}
                      onChange={(e) => setArchivePublic(e.target.checked)}
                    />
                    Visible para integrantes (usuarios no administradores)
                  </label>
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={saving}
                onClick={() => setClearModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleConfirmClearSchedule}
                className="px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 cursor-pointer disabled:opacity-60 inline-flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {saving
                  ? 'Procesando...'
                  : clearMode === 'delete_all'
                    ? 'Confirmar borrado'
                    : 'Limpiar técnicas'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Schedule Archive (Archivador) Modal */}
      {historyOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
          onClick={() => setHistoryOpen(false)}
        >
          <div
            className="bg-white border border-slate-200 rounded-2xl max-w-4xl w-full max-h-[90vh] flex flex-col shadow-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50/70">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
                  <Archive className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-base sm:text-lg font-bold text-slate-900 truncate">
                    Archivador de cronogramas
                  </h3>
                  <p className="text-xs text-slate-500 tabular-nums">
                    {snapshots.length} {snapshots.length === 1 ? 'cronograma archivado' : 'cronogramas archivados'}
                    {isAdmin
                      ? ` · ${snapshots.filter((s) => s.isPublic).length} visibles para integrantes`
                      : ''}{' '}
                    · Solo lectura · Siguen contando en Estadísticas
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setHistoryOpen(false)}
                className="p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
                aria-label="Cerrar archivador"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 sm:p-5 overflow-y-auto space-y-4">
              {errorMsg && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700">
                  {errorMsg}
                </div>
              )}

              {exportSuccess && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-800 flex items-center gap-2">
                  <Check className="w-4 h-4 shrink-0" />
                  <span>{exportSuccess}</span>
                </div>
              )}

              {isAdmin && boardMeetings.length > 0 && (
                <form
                  onSubmit={handleSaveManualSnapshot}
                  className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                    <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 shrink-0">
                      <Archive className="w-4 h-4 text-slate-500" />
                      Archivar cronograma actual:
                    </div>
                    <input
                      type="text"
                      maxLength={120}
                      value={manualSnapLabel}
                      onChange={(e) => setManualSnapLabel(e.target.value)}
                      placeholder={buildDefaultRangeLabel()}
                      className="flex-1 h-9 px-3 rounded-lg border border-slate-200 bg-white text-xs text-slate-900"
                    />
                    <button
                      type="submit"
                      disabled={historyActionBusy}
                      className="h-9 px-3.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 whitespace-nowrap cursor-pointer disabled:opacity-60"
                    >
                      {historyActionBusy ? 'Archivando...' : 'Archivar cronograma'}
                    </button>
                  </div>
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-5">
                    <label className="flex items-center gap-2 text-xs text-slate-700 font-medium cursor-pointer">
                      <input
                        type="checkbox"
                        checked={manualSnapPublic}
                        onChange={(e) => setManualSnapPublic(e.target.checked)}
                      />
                      Visible para integrantes (no administradores)
                    </label>
                    <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={clearAfterArchive}
                        onChange={(e) => setClearAfterArchive(e.target.checked)}
                      />
                      Limpiar el tablero actual después de archivar
                    </label>
                  </div>
                </form>
              )}

              {snapshots.length === 0 ? (
                <div className="py-12 text-center border border-dashed border-slate-200 rounded-2xl">
                  <Archive className="w-9 h-9 text-slate-300 mx-auto mb-2.5" />
                  <p className="text-sm font-semibold text-slate-700">
                    El archivador está vacío
                  </p>
                  <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                    Cuando archives un cronograma quedará guardado aquí en modo solo lectura para consultarlo, descargarlo o volverlo a traer, y sus asignaciones seguirán contando en Estadísticas.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {snapshots.map((snap) => {
                    const isExpanded = expandedSnapshotId === snap.id;
                    const snapTasks =
                      snap.tasksSnapshot.length > 0
                        ? [...snap.tasksSnapshot].sort((a, b) => a.order - b.order)
                        : activeTasks;
                    const snapPeopleMap = new Map<string, { id: string; name: string; color: string }>();
                    for (const p of people) snapPeopleMap.set(p.id, { id: p.id, name: p.name, color: p.color });
                    for (const p of snap.peopleSnapshot) snapPeopleMap.set(p.id, p);

                    return (
                      <article
                        key={snap.id}
                        className="border border-slate-200 rounded-2xl overflow-hidden bg-white shadow-2xs transition-colors hover:border-slate-300"
                      >
                        {/* Card Header: Title, Metadata & Visibility / Delete */}
                        <div className="p-4 sm:px-5 sm:py-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <h4 className="text-sm sm:text-base font-bold text-slate-900 tracking-tight truncate">
                                {snap.label}
                              </h4>
                              <span className="px-2 py-0.5 rounded-md bg-slate-100 text-[11px] font-semibold text-slate-600 tabular-nums shrink-0">
                                {snap.meetingCount}{' '}
                                {snap.meetingCount === 1 ? 'reunión' : 'reuniones'}
                              </span>
                            </div>
                            <div className="text-xs text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums">
                              <span className="font-medium text-slate-700">
                                {formatDayMonthEs(snap.dateFrom)} – {formatDayMonthEs(snap.dateTo)}
                              </span>
                              <span>·</span>
                              <span className="inline-flex items-center gap-1">
                                <Lock className="w-3 h-3 text-slate-400" />
                                Solo lectura
                              </span>
                              <span>·</span>
                              <span>{formatSnapshotTimestampEs(snap.createdAt)}</span>
                            </div>
                          </div>

                          {isAdmin && (
                            <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0">
                              <button
                                type="button"
                                role="switch"
                                aria-checked={Boolean(snap.isPublic)}
                                disabled={Boolean(togglingSnapId) || historyActionBusy}
                                onClick={() => handleToggleSnapshotVisibility(snap)}
                                title={
                                  snap.isPublic
                                    ? 'Visible para integrantes. Toca para ocultar a quienes no son administradores.'
                                    : 'Solo admin. Toca para hacerlo visible a quienes no son administradores.'
                                }
                                className={`h-8 px-2.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60 ${
                                  snap.isPublic
                                    ? 'border-emerald-200 bg-emerald-50/80 text-emerald-800 hover:bg-emerald-100/70'
                                    : 'border-slate-200 bg-slate-100 text-slate-600 hover:bg-slate-200/70'
                                }`}
                              >
                                {snap.isPublic ? (
                                  <>
                                    <Eye className="w-3.5 h-3.5 shrink-0" />
                                    <span>
                                      {togglingSnapId === snap.id
                                        ? 'Guardando...'
                                        : 'Visible para integrantes'}
                                    </span>
                                  </>
                                ) : (
                                  <>
                                    <EyeOff className="w-3.5 h-3.5 shrink-0" />
                                    <span>
                                      {togglingSnapId === snap.id
                                        ? 'Guardando...'
                                        : 'Solo admin'}
                                    </span>
                                  </>
                                )}
                              </button>

                              {confirmDeleteSnapId === snap.id ? (
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={historyActionBusy}
                                    onClick={() => handleDeleteSnapshot(snap)}
                                    className="h-8 px-2.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold cursor-pointer"
                                  >
                                    Eliminar
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteSnapId(null)}
                                    className="h-8 px-2 rounded-lg border border-slate-200 text-[11px] text-slate-600 cursor-pointer"
                                  >
                                    No
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteSnapId(snap.id)}
                                  aria-label="Eliminar del archivador"
                                  title="Eliminar del archivador"
                                  className="h-8 w-8 rounded-lg border border-transparent text-slate-400 hover:text-rose-600 hover:border-rose-200 hover:bg-rose-50 flex items-center justify-center cursor-pointer transition-colors"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              )}
                            </div>
                          )}
                        </div>

                        {/* Clean Footer Action Bar */}
                        <div className="px-4 sm:px-5 py-2.5 bg-slate-50/70 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div
                            className={`grid ${isAdmin ? 'grid-cols-3' : 'grid-cols-2'} sm:flex sm:flex-wrap items-center gap-1.5`}
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedSnapshotId(isExpanded ? null : snap.id)
                              }
                              className="h-9 px-2.5 sm:px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-100/70 text-xs font-semibold text-slate-700 inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                            >
                              {isExpanded ? (
                                <>
                                  <ChevronUp className="w-3.5 h-3.5 shrink-0" />
                                  <span>Ocultar</span>
                                </>
                              ) : (
                                <>
                                  <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                                  <span>Detalle</span>
                                </>
                              )}
                            </button>

                            <button
                              type="button"
                              disabled={exportingImage}
                              onClick={() => handleDownloadSnapshotImage(snap)}
                              className="h-9 px-2.5 sm:px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-100/70 text-xs font-semibold text-slate-700 inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60 transition-colors"
                            >
                              <ImageDown className="w-3.5 h-3.5 shrink-0" />
                              <span>Imagen</span>
                            </button>

                            {isAdmin && (
                              <button
                                type="button"
                                disabled={snap.meetings.length === 0}
                                onClick={() => openAdminCalendarModal(snap)}
                                className="h-9 px-2.5 sm:px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-100/70 text-xs font-semibold text-slate-700 inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                              >
                                <CalendarPlus className="w-3.5 h-3.5 shrink-0" />
                                <span>Calendario</span>
                              </button>
                            )}
                          </div>

                          {isAdmin && (
                            <button
                              type="button"
                              disabled={historyActionBusy}
                              onClick={() => {
                                if (boardMeetings.length === 0) {
                                  handleRestoreSnapshot(snap, false);
                                } else {
                                  setReplaceOnRestore(true);
                                  setRestoreConfirmSnap(snap);
                                }
                              }}
                              className="h-9 w-full sm:w-auto px-3.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-60 transition-colors"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              Volver a traer
                            </button>
                          )}
                        </div>

                        {isExpanded && (
                          <div className="border-t border-slate-200 bg-slate-50/40 overflow-x-auto">
                            <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 flex items-center gap-1.5 text-[11px] text-slate-500">
                              <Lock className="w-3 h-3" />
                              Archivo inmutable de solo lectura. Para editarlo, primero vuelve a traerlo al cronograma activo.
                            </div>
                            <table className="w-full border-collapse text-left min-w-[600px]">
                              <thead>
                                <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                                  <th className="py-2.5 px-4 w-36">Fecha</th>
                                  {snapTasks.map((t) => (
                                    <th key={t.id} className="py-2.5 px-2 text-center">
                                      {t.name}
                                    </th>
                                  ))}
                                  <th className="py-2.5 px-4">Asignaciones</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-200 bg-white text-xs">
                                {snap.meetings.map((m) => (
                                  <tr key={m.date} className="align-middle">
                                    <td className="py-2.5 px-4 border-r border-slate-100">
                                      <div className="font-bold text-slate-800">
                                        {formatWeekdayEs(m.date)}
                                      </div>
                                      <div className="text-[11px] text-slate-500 tabular-nums uppercase">
                                        {formatDayMonthEs(m.date)}
                                      </div>
                                    </td>
                                    {snapTasks.map((t) => {
                                      const slot = m.assignments.find((a) => a.taskId === t.id);
                                      const p = slot?.personId ? snapPeopleMap.get(slot.personId) : null;
                                      return (
                                        <td key={t.id} className="py-2 px-2 text-center">
                                          {p ? (
                                            <span
                                              style={{ backgroundColor: p.color }}
                                              className="inline-block w-full max-w-[120px] px-2.5 py-1.5 rounded-lg text-white text-xs font-semibold truncate"
                                            >
                                              {p.name}
                                            </span>
                                          ) : (
                                            <span className="text-[11px] text-slate-400">
                                              Sin asignar
                                            </span>
                                          )}
                                        </td>
                                      );
                                    })}
                                    <td className="py-2.5 px-4">
                                      {m.additionalAssignments.length > 0 && (
                                        <div className="space-y-1">
                                          {m.additionalAssignments.map((add) => (
                                            <div key={add.id} className="text-xs">
                                              <span className="font-semibold text-slate-800">
                                                {add.personName}
                                              </span>
                                              <span className="text-slate-400 mx-1">:</span>
                                              <span className="text-slate-600">
                                                {add.assignmentType}
                                              </span>
                                            </div>
                                          ))}
                                        </div>
                                      )}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Bring Back Confirmation Modal (when current schedule is not empty) */}
      {restoreConfirmSnap && isAdmin && (
        <div
          className="fixed inset-0 z-[60] bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !historyActionBusy && setRestoreConfirmSnap(null)}
        >
          <div
            className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-5 shadow-xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Volver a traer "{restoreConfirmSnap.label}"
                </h3>
                <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                  {restoreConfirmSnap.meetingCount} reuniones ({formatDayMonthEs(restoreConfirmSnap.dateFrom)} – {formatDayMonthEs(restoreConfirmSnap.dateTo)})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRestoreConfirmSnap(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2">
              <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 hover:bg-slate-50 cursor-pointer text-xs">
                <input
                  type="radio"
                  name="restoreMode"
                  checked={replaceOnRestore}
                  onChange={() => setReplaceOnRestore(true)}
                  className="mt-0.5"
                />
                <div>
                  <div className="font-semibold text-slate-900">
                    Reemplazar todo el cronograma actual
                  </div>
                  <p className="text-slate-500 mt-0.5">
                    Quita las fechas actuales del tablero y vuelve a traer exactamente este cronograma archivado.
                  </p>
                </div>
              </label>
              <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 hover:bg-slate-50 cursor-pointer text-xs">
                <input
                  type="radio"
                  name="restoreMode"
                  checked={!replaceOnRestore}
                  onChange={() => setReplaceOnRestore(false)}
                  className="mt-0.5"
                />
                <div>
                  <div className="font-semibold text-slate-900">
                    Combinar con el cronograma actual
                  </div>
                  <p className="text-slate-500 mt-0.5">
                    Vuelve a traer estas fechas sin borrar otras fechas que ya estén en el tablero.
                  </p>
                </div>
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={historyActionBusy}
                onClick={() => setRestoreConfirmSnap(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={historyActionBusy}
                onClick={() => handleRestoreSnapshot(restoreConfirmSnap, replaceOnRestore)}
                className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 cursor-pointer disabled:opacity-60"
              >
                {historyActionBusy ? 'Trayendo...' : 'Volver a traer'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Admin Export Member Calendar Modal */}
      {calendarModalOpen && isAdmin && (
        <div
          className="fixed inset-0 z-[60] bg-slate-900/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setCalendarModalOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Guardar calendario por integrante"
            onClick={(e) => e.stopPropagation()}
            className="bg-white border border-slate-200 rounded-t-3xl sm:rounded-2xl max-w-md w-full max-h-[90vh] flex flex-col overflow-hidden shadow-xl"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h3 className="text-base font-bold text-slate-900">
                  Guardar calendario
                </h3>
                <p className="text-xs text-slate-500 mt-0.5 truncate">
                  {calendarSourceSnapshot
                    ? `Desde archivador: ${calendarSourceSnapshot.label}`
                    : 'Elige el integrante para descargar sus asignaciones técnicas y extras.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCalendarModalOpen(false)}
                aria-label="Cerrar"
                className="min-h-[44px] min-w-[44px] -mr-2 -mt-1 flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                  Integrante
                </label>
                <select
                  aria-label="Elegir integrante para calendario"
                  value={selectedCalendarMember?.key || ''}
                  onChange={(e) => setCalendarTargetKey(e.target.value)}
                  className="min-h-[44px] w-full px-3 rounded-xl border border-slate-200 bg-white text-sm font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-400 cursor-pointer"
                >
                  {adminCalendarOptions.map((opt) => (
                    <option key={opt.key} value={opt.key}>
                      {opt.name} ({opt.events.length}{' '}
                      {opt.events.length === 1 ? 'fecha' : 'fechas'})
                    </option>
                  ))}
                </select>
              </div>

              <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={calendarIncludePast}
                  onChange={(e) => setCalendarIncludePast(e.target.checked)}
                />
                Incluir fechas anteriores del cronograma
              </label>

              {selectedCalendarMember && (
                <div className="border border-slate-200 rounded-xl overflow-hidden bg-slate-50/50">
                  <div className="px-3.5 py-2.5 border-b border-slate-200 bg-white flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-xs font-bold text-slate-900 truncate">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: selectedCalendarMember.color || '#334155' }}
                      />
                      {selectedCalendarMember.name}
                    </span>
                    <span className="text-[11px] font-medium text-slate-500 tabular-nums shrink-0">
                      {selectedCalendarMember.events.length}{' '}
                      {selectedCalendarMember.events.length === 1 ? 'evento' : 'eventos'}
                    </span>
                  </div>

                  {selectedCalendarMember.events.length === 0 ? (
                    <div className="p-4 text-center text-xs text-slate-500">
                      No tiene asignaciones registradas en este rango.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 max-h-56 overflow-y-auto bg-white">
                      {selectedCalendarMember.events.map((ev) => (
                        <div
                          key={ev.date}
                          className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
                        >
                          <span className="font-semibold text-slate-800 shrink-0 tabular-nums">
                            {formatFullDateEs(ev.date)}
                          </span>
                          <span className="text-slate-600 text-right truncate">
                            {[...ev.techRoles, ...ev.extraRoles].join(' + ')}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setCalendarModalOpen(false)}
                className="min-h-[44px] w-full sm:w-auto px-4 rounded-xl border border-slate-200 bg-white text-slate-700 text-sm font-semibold hover:bg-slate-100 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={
                  !selectedCalendarMember || selectedCalendarMember.events.length === 0
                }
                onClick={handleDownloadAdminMemberCalendar}
                className="min-h-[44px] w-full sm:w-auto px-5 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <CalendarPlus className="w-4 h-4" />
                Descargar calendario
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );

  const showViewerIdentityPrompt =
    !isAdmin &&
    (authReady || allowEarlyViewerPrompt) &&
    (viewerIdentity === null || pickingViewerIdentity) &&
    (viewerSelectablePeople.length > 0 || peopleLoading);

  const canDismissViewerModal = Boolean(pickingViewerIdentity && viewerIdentity !== null);

  useEffect(() => {
    if (!showViewerIdentityPrompt || typeof document === 'undefined') return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [showViewerIdentityPrompt]);

  const isDensePeopleGrid = viewerSelectablePeople.length > 10;

  const renderViewerIdentityModal = () =>
    showViewerIdentityPrompt ? (
      <div className="fixed inset-0 z-50 bg-slate-50 overflow-hidden overscroll-none">
        <section
          className="w-full h-dvh bg-slate-50 flex flex-col justify-between px-4 py-4 sm:px-6 sm:py-6 overflow-hidden overscroll-none"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="w-full max-w-xl mx-auto flex items-start justify-between gap-3 shrink-0 pt-1">
            <div className="min-w-0">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 truncate">
                {organizationName || 'Asignaciones AV'}
              </div>
              <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 mt-0.5">
                Selecciona integrante
              </h2>
            </div>
          </div>

          <div className="w-full max-w-xl mx-auto flex-1 min-h-0 flex items-center justify-center py-3 overflow-hidden">
            <div className="w-full max-h-full bg-white border border-slate-200 rounded-2xl shadow-xs p-3 sm:p-4 flex flex-col gap-3 overflow-hidden">
              {viewerSelectablePeople.length === 0 && peopleLoading ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {[1, 2, 3, 4, 5, 6].map((idx) => (
                    <div
                      key={idx}
                      className="min-h-[46px] rounded-xl border border-slate-100 bg-slate-100/80 animate-pulse"
                    />
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 overflow-hidden">
                  {viewerSelectablePeople.map((person) => {
                    const isCurrent =
                      viewerIdentity?.mode === 'person' &&
                      ((person.personId && viewerIdentity.personId === person.personId) ||
                        viewerIdentity.name.trim().toLowerCase() === person.name.trim().toLowerCase());
                    return (
                      <button
                        key={person.key}
                        type="button"
                        onClick={() => selectViewerPerson(person)}
                        className={`${
                          isDensePeopleGrid ? 'min-h-[40px] px-2.5 py-1.5' : 'min-h-[46px] px-3 py-2.5'
                        } rounded-xl border text-left flex items-center justify-between gap-2 transition-all cursor-pointer active:scale-[0.98] ${
                          isCurrent
                            ? 'border-slate-900 bg-slate-900 text-white shadow-xs'
                            : 'border-slate-200 bg-slate-50/70 text-slate-900 hover:bg-white hover:border-slate-300 hover:shadow-2xs'
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <span
                            className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                              isCurrent ? 'ring-2 ring-white/30' : 'border border-black/10'
                            }`}
                            style={{ backgroundColor: person.color || '#334155' }}
                          />
                          <span
                            className={`${
                              isDensePeopleGrid ? 'text-xs sm:text-sm' : 'text-sm'
                            } font-semibold truncate`}
                          >
                            {person.name}
                          </span>
                        </span>
                        {isCurrent && <Check className="w-4 h-4 shrink-0 text-white" />}
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="pt-2.5 border-t border-slate-100 shrink-0">
                <button
                  type="button"
                  onClick={selectViewerAll}
                  className={`w-full min-h-[42px] px-3.5 py-2 rounded-xl border text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                    viewerIdentity?.mode === 'all'
                      ? 'border-slate-900 bg-slate-900 text-white shadow-xs'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Users className="w-4 h-4 shrink-0" />
                  <span>Ver cronograma general</span>
                  {viewerIdentity?.mode === 'all' && <Check className="w-4 h-4 shrink-0" />}
                </button>
              </div>
            </div>
          </div>

          <div className="w-full max-w-xl mx-auto flex flex-col items-center gap-2 shrink-0 pb-1">
            {canDismissViewerModal && (
              <button
                type="button"
                onClick={() => setPickingViewerIdentity(false)}
                className="w-full min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs sm:text-sm font-semibold text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer shadow-2xs"
              >
                Cancelar
              </button>
            )}

            {onAdminSignIn && (
              <button
                type="button"
                disabled={authLoading}
                onClick={onAdminSignIn}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-slate-400 hover:text-slate-600 hover:bg-slate-100/70 transition-colors cursor-pointer disabled:opacity-50"
              >
                <LogIn className="w-3.5 h-3.5" />
                Ingresar como administrador
              </button>
            )}
          </div>
        </section>
      </div>
    ) : null;

  // Loading Skeleton if user selects an option before schedule data finishes arriving in background
  if (sourceMeetings.length === 0 && dataLoading) {
    return (
      <div className="space-y-4">
        {renderViewerIdentityModal()}
        <div className="h-8 w-48 bg-slate-200/70 rounded-lg animate-pulse" />
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-14 bg-slate-100 rounded-xl animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  // Empty State when no published (admin) or archived (non-admin) schedule meetings exist yet
  if (sourceMeetings.length === 0) {
    return (
      <div className="space-y-6">
        {renderViewerIdentityModal()}
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              {isAdmin ? 'Cronograma de Reuniones' : 'Asignaciones'}
            </h1>
            <p className="text-sm text-slate-500 mt-1">
              {isAdmin
                ? 'Distribución técnica y asignaciones individuales del programa.'
                : todayLongLabel}
            </p>
          </div>

          {isAdmin ? (
            <button
              type="button"
              onClick={() => setHistoryOpen(true)}
              className="h-10 px-4 rounded-xl border border-slate-200 bg-white text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Archive className="w-4 h-4" />
              Archivador ({snapshots.length})
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onNavigateTab('microfonistas')}
              className="h-10 px-3.5 rounded-xl border border-slate-200 bg-white text-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-50 shadow-2xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Mic className="w-4 h-4 text-slate-600" />
              Microfonistas
            </button>
          )}
        </div>

        {exportSuccess && (
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-800 inline-flex items-center gap-2">
            <Check className="w-4 h-4" />
            {exportSuccess}
          </div>
        )}

        {!isAdmin ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 max-w-xl mx-auto text-center space-y-3">
            <CalendarPlus className="w-10 h-10 text-slate-400 mx-auto" />
            <h2 className="text-lg font-bold text-slate-900">
              No hay cronogramas disponibles
            </h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              Cuando el administrador habilite un cronograma archivado para el equipo, podrás consultar aquí las próximas reuniones y el historial anterior.
            </p>
            {viewerIdentity !== null && viewerSelectablePeople.length > 0 && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => setPickingViewerIdentity(true)}
                  className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  {viewerIdentity.mode === 'person'
                    ? `Identificado como ${resolvedViewerFocus?.name || viewerIdentity.name} · Cambiar`
                    : 'Elegir integrante'}
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-5">
            <div className="text-center max-w-xl mx-auto space-y-2">
              <h2 className="text-lg font-bold text-slate-900">
                Aún no hay reuniones publicadas
              </h2>
              <p className="text-sm text-slate-500">
                Sigue estos cuatro pasos en orden para armar y publicar el próximo cronograma.
              </p>

              {pendingExtraMeetingsCount > 0 && (
                <div className="mt-3 p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 font-medium">
                  Hay {pendingExtraMeetingsCount}{' '}
                  {pendingExtraMeetingsCount === 1
                    ? 'fecha con asignaciones extras cargadas'
                    : 'fechas con asignaciones extras cargadas'}{' '}
                  (PDF o manual) listas para aplicarse al generar.
                </div>
              )}

              {errorMsg && (
                <p className="mt-2 text-sm text-rose-600 font-medium">{errorMsg}</p>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
              {/* Paso 1: Equipo */}
              <div className="bg-white border border-slate-200 rounded-2xl p-6 flex flex-col items-center text-center shadow-xs">
                <div className="w-28 h-28 mb-4 flex items-center justify-center">
                  <svg viewBox="0 0 120 120" className="w-full h-full" fill="none" aria-hidden="true">
                    <circle cx="60" cy="60" r="50" stroke="#CBD5E1" strokeWidth="1.5" strokeDasharray="5 5" />
                    <circle cx="48" cy="48" r="10" stroke="#334155" strokeWidth="1.75" />
                    <path d="M31 76c0-8.8 7.6-15 17-15s17 6.2 17 15" stroke="#334155" strokeWidth="1.75" strokeLinecap="round" />
                    <circle cx="77" cy="45" r="7" stroke="#4F46E5" strokeWidth="1.6" />
                    <path d="M68 70c1.8-5.3 6.2-8.5 11.5-8.5 5 0 9.2 3 11 8" stroke="#4F46E5" strokeWidth="1.6" strokeLinecap="round" />
                    <rect x="70" y="74" width="22" height="16" rx="4" fill="#EEF2FF" stroke="#4F46E5" strokeWidth="1.5" />
                    <path d="M76 82l3.5 3.5 6.5-6.5" stroke="#4F46E5" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </div>
                <div className="text-[11px] font-semibold text-slate-400 tabular-nums mb-1">
                  Paso 1
                </div>
                <h3 className="text-sm font-bold uppercase tracking-wide text-slate-900">
                  Equipo y disponibilidad
                </h3>
                <p className="text-xs text-slate-500 mt-2 leading-relaxed flex-1">
                  Verifica quiénes están activos, sus tareas habilitadas y sus fechas no disponibles.
                </p>
                <div className="flex items-center justify-center gap-1.5 my-4" aria-hidden="true">
                  <span className="w-2 h-2 rounded-full bg-slate-900" />
                  <span className="w-1.5 h-1.5 rounded-full bg-slate-200" />
                  <span className="w-1.5 h-1.5 rounded-full bg-slate-200" />
                  <span className="w-1.5 h-1.5 rounded-full bg-slate-200" />
                </div>
                <button
                  type="button"
                  onClick={() => onNavigateTab('people')}
                  className="w-full h-10 px-4 rounded-xl border border-slate-200 bg-white text-slate-900 text-xs font-semibold hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Ir a Equipo
                </button>
              </div>

              {/* Paso 2: Configuración */}
              <div className="bg-white border border-slate-200 rounded-2xl p-6 flex flex-col items-center text-center shadow-xs">
                <div className="w-28 h-28 mb-4 flex items-center justify-center">
                  <svg viewBox="0 0 120 120" className="w-full h-full" fill="none" aria-hidden="true">
                    <circle cx="60" cy="60" r="50" stroke="#CBD5E1" strokeWidth="1.5" strokeDasharray="5 5" />
                    <rect x="30" y="34" width="44" height="44" rx="7" stroke="#334155" strokeWidth="1.75" />
                    <path d="M30 47h44" stroke="#334155" strokeWidth="1.75" />
                    <path d="M43 29v9M61 29v9" stroke="#334155" strokeWidth="1.75" strokeLinecap="round" />
                    <rect x="39" y="55" width="8" height="8" rx="2" fill="#EEF2FF" stroke="#4F46E5" strokeWidth="1.5" />
                    <rect x="55" y="55" width="8" height="8" rx="2" stroke="#334155" strokeWidth="1.5" />
                    <circle cx="78" cy="76" r="13" fill="#FFFFFF" stroke="#4F46E5" strokeWidth="1.75" />
                    <circle cx="78" cy="76" r="4.5" stroke="#4F46E5" strokeWidth="1.6" />
                    <path d="M78 60v3.5M78 88.5V92M62 76h3.5M90.5 76H94" stroke="#4F46E5" strokeWidth="1.6" strokeLinecap="round" />
                  </svg>
                </div>
                <div className="text-[11px] font-semibold text-slate-400 tabular-nums mb-1">
                  Paso 2
                </div>
                <h3 className="text-sm font-bold uppercase tracking-wide text-slate-900">
                  Días y tareas
                </h3>
                <p className="text-xs text-slate-500 mt-2 leading-relaxed flex-1">
                  Define los días habituales de reunión, excepciones y columnas técnicas activas.
                </p>
                <div className="flex items-center justify-center gap-1.5 my-4" aria-hidden="true">
                  <span className="w-1.5 h-1.5 rounded-full bg-slate-200" />
                  <span className="w-2 h-2 rounded-full bg-slate-900" />
                  <span className="w-1.5 h-1.5 rounded-full bg-slate-200" />
                  <span className="w-1.5 h-1.5 rounded-full bg-slate-200" />
                </div>
                <button
                  type="button"
                  onClick={() => onNavigateTab('settings')}
                  className="w-full h-10 px-4 rounded-xl border border-slate-200 bg-white text-slate-900 text-xs font-semibold hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Ir a Configuración
                </button>
              </div>

              {/* Paso 3: Asignaciones */}
              <div className="bg-white border border-slate-200 rounded-2xl p-6 flex flex-col items-center text-center shadow-xs">
                <div className="w-28 h-28 mb-4 flex items-center justify-center">
                  <svg viewBox="0 0 120 120" className="w-full h-full" fill="none" aria-hidden="true">
                    <circle cx="60" cy="60" r="50" stroke="#CBD5E1" strokeWidth="1.5" strokeDasharray="5 5" />
                    <path d="M38 30h28l14 14v44a5 5 0 0 1-5 5H38a5 5 0 0 1-5-5V35a5 5 0 0 1 5-5z" stroke="#334155" strokeWidth="1.75" />
                    <path d="M66 30v14h14" stroke="#334155" strokeWidth="1.75" strokeLinejoin="round" />
                    <path d="M43 57h28M43 66h22M43 75h16" stroke="#334155" strokeWidth="1.6" strokeLinecap="round" />
                    <circle cx="80" cy="76" r="13" fill="#EEF2FF" stroke="#4F46E5" strokeWidth="1.75" />
                    <path d="M80 82V70M75 75l5-5 5 5" stroke="#4F46E5" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </div>
                <div className="text-[11px] font-semibold text-slate-400 tabular-nums mb-1">
                  Paso 3
                </div>
                <h3 className="text-sm font-bold uppercase tracking-wide text-slate-900">
                  Asignaciones
                </h3>
                <p className="text-xs text-slate-500 mt-2 leading-relaxed flex-1">
                  Sube el PDF del programa o carga participaciones extras manualmente para evitar cruces el mismo día.
                </p>
                <div className="flex items-center justify-center gap-1.5 my-4" aria-hidden="true">
                  <span className="w-1.5 h-1.5 rounded-full bg-slate-200" />
                  <span className="w-1.5 h-1.5 rounded-full bg-slate-200" />
                  <span className="w-2 h-2 rounded-full bg-slate-900" />
                  <span className="w-1.5 h-1.5 rounded-full bg-slate-200" />
                </div>
                <button
                  type="button"
                  onClick={() => onNavigateTab('pdf')}
                  className="w-full h-10 px-4 rounded-xl border border-slate-200 bg-white text-slate-900 text-xs font-semibold hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Ir a Asignaciones
                </button>
              </div>

              {/* Paso 4: Generador */}
              <div className="bg-white border border-slate-200 rounded-2xl p-6 flex flex-col items-center text-center shadow-xs">
                <div className="w-28 h-28 mb-4 flex items-center justify-center">
                  <svg viewBox="0 0 120 120" className="w-full h-full" fill="none" aria-hidden="true">
                    <circle cx="60" cy="60" r="50" stroke="#CBD5E1" strokeWidth="1.5" strokeDasharray="5 5" />
                    <rect x="29" y="34" width="62" height="50" rx="8" stroke="#334155" strokeWidth="1.75" />
                    <path d="M29 48h62" stroke="#334155" strokeWidth="1.75" />
                    <rect x="37" y="56" width="13" height="8" rx="3" fill="#4F46E5" />
                    <rect x="54" y="56" width="13" height="8" rx="3" fill="#CBD5E1" />
                    <rect x="71" y="56" width="12" height="8" rx="3" fill="#CBD5E1" />
                    <rect x="37" y="69" width="13" height="8" rx="3" fill="#CBD5E1" />
                    <rect x="54" y="69" width="13" height="8" rx="3" fill="#4F46E5" />
                    <rect x="71" y="69" width="12" height="8" rx="3" fill="#CBD5E1" />
                  </svg>
                </div>
                <div className="text-[11px] font-semibold text-slate-400 tabular-nums mb-1">
                  Paso 4
                </div>
                <h3 className="text-sm font-bold uppercase tracking-wide text-slate-900">
                  Generar y publicar
                </h3>
                <p className="text-xs text-slate-500 mt-2 leading-relaxed flex-1">
                  Elige el rango de fechas, revisa la distribución equitativa y guarda para publicarlo aquí.
                </p>
                <div className="flex items-center justify-center gap-1.5 my-4" aria-hidden="true">
                  <span className="w-1.5 h-1.5 rounded-full bg-slate-200" />
                  <span className="w-1.5 h-1.5 rounded-full bg-slate-200" />
                  <span className="w-1.5 h-1.5 rounded-full bg-slate-200" />
                  <span className="w-2 h-2 rounded-full bg-slate-900" />
                </div>
                <button
                  type="button"
                  onClick={() => onNavigateTab('generator')}
                  className="w-full h-10 px-4 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Ir al Generador
                </button>
              </div>
            </div>
          </div>
        )}

        {renderHistoryAndClearModals()}
        {renderViewerIdentityModal()}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header & Controls */}
      <div className="flex flex-col gap-3.5">
        {isAdmin ? (
          <>
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
              <div>
                <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                  Cronograma de Reuniones
                </h1>
                <p className="text-sm text-slate-500 mt-0.5 tabular-nums">
                  {filteredMeetings.length} reuniones · {activeTasks.length} responsabilidades técnicas
                  {pendingExtraMeetingsCount > 0 && (
                    <span className="text-amber-700 font-medium">
                      {' '}
                      · {pendingExtraMeetingsCount}{' '}
                      {pendingExtraMeetingsCount === 1
                        ? 'fecha con extras por generar'
                        : 'fechas con extras por generar'}
                    </span>
                  )}
                </p>
              </div>

              {/* Primary Schedule Actions: Admin only controls */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPersonalMode((prev) => {
                      if (prev) setPersonalFocus(null);
                      return !prev;
                    });
                  }}
                  aria-pressed={personalMode}
                  className={`h-10 px-3.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    personalMode
                      ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
                      : 'border-slate-200 bg-white text-slate-900 hover:bg-slate-50'
                  }`}
                >
                  <User className="w-4 h-4" />
                  Modo personal
                </button>

                <button
                  type="button"
                  disabled={exportingImage || (filteredMeetings.length === 0 && boardMeetings.length === 0)}
                  onClick={handleDownloadCurrentImage}
                  className="h-10 px-3.5 rounded-xl border border-slate-200 bg-white text-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                >
                  <ImageDown className="w-4 h-4" />
                  {exportingImage ? 'Generando imagen...' : 'Descargar imagen'}
                </button>

                <button
                  type="button"
                  disabled={boardMeetings.length === 0 || personalSelectablePeople.length === 0}
                  onClick={() => openAdminCalendarModal(null)}
                  className="h-10 px-3.5 rounded-xl border border-slate-200 bg-white text-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                >
                  <CalendarPlus className="w-4 h-4" />
                  Guardar calendario
                </button>

                <button
                  type="button"
                  onClick={() => setHistoryOpen(true)}
                  className="h-10 px-3.5 rounded-xl border border-slate-200 bg-white text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Archive className="w-4 h-4" />
                  Archivador ({snapshots.length})
                </button>

                <button
                  type="button"
                  onClick={openClearScheduleModal}
                  className="h-10 px-3.5 rounded-xl border border-rose-200 bg-rose-50/70 text-rose-700 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-rose-100/70 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  Borrar cronograma
                </button>
              </div>
            </div>

            {/* Filter & Edit Controls Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              {/* Segmented Period Filter */}
              <div className="inline-flex items-center p-1 bg-slate-200/70 rounded-xl">
                {(
                  [
                    { id: 'upcoming', label: 'Próximas' },
                    { id: 'past', label: 'Anteriores' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setPeriodFilter(opt.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                      periodFilter === opt.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
                <button
                  type="button"
                  onClick={() => openExtraModal()}
                  className="h-10 px-4 rounded-xl border border-slate-200 bg-white text-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <UserPlus className="w-4 h-4" />
                  Asignación extra
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setErrorMsg(null);
                    setNewMeetingModal(true);
                  }}
                  className="h-10 px-4 rounded-xl bg-slate-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  Agregar fecha
                </button>
              </div>
            </div>
          </>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                  Asignaciones
                </h1>
                <p className="text-sm text-slate-500 mt-0.5">
                  {todayLongLabel}
                </p>
              </div>

              <button
                type="button"
                onClick={() => onNavigateTab('microfonistas')}
                className="h-10 px-3.5 rounded-xl border border-slate-200 bg-white text-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-50 shadow-2xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Mic className="w-4 h-4 text-slate-600" />
                Microfonistas
              </button>
            </div>

            <div className="flex items-center justify-between gap-2">
              {viewerIdentity !== null &&
                viewerSelectablePeople.length > 0 && (
                  viewerIdentity.mode === 'person' && resolvedViewerFocus ? (
                    <button
                      type="button"
                      onClick={() => setPickingViewerIdentity(true)}
                      title="Cambiar integrante"
                      className="h-10 px-3 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 inline-flex items-center gap-2 text-xs transition-colors cursor-pointer min-w-0"
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: resolvedViewerFocus.color || '#334155' }}
                      />
                      <span className="font-semibold text-slate-900 truncate">
                        {resolvedViewerFocus.name}
                      </span>
                      <ChevronDown className="w-3.5 h-3.5 text-slate-400 ml-0.5 shrink-0" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setPickingViewerIdentity(true)}
                      className="h-10 px-3.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer shrink-0"
                    >
                      <User className="w-4 h-4" />
                      Elegir integrante
                    </button>
                  )
                )}

              {/* Segmented Period Filter */}
              <div className="h-10 inline-flex items-center p-1 bg-slate-200/70 rounded-xl shrink-0">
                {(
                  [
                    { id: 'upcoming', label: 'Próximas' },
                    { id: 'past', label: 'Anteriores' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setPeriodFilter(opt.id)}
                    className={`h-full px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                      periodFilter === opt.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {isAdmin && personalMode && (
          <div className="bg-white border border-slate-300 rounded-2xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                style={
                  personalFocus?.color
                    ? { backgroundColor: personalFocus.color }
                    : undefined
                }
                className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                  personalFocus?.color ? 'text-white' : 'bg-slate-900 text-white'
                }`}
              >
                <User className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                {personalFocus ? (
                  <>
                    <div className="text-sm font-bold text-slate-900 truncate">
                      Modo personal: {personalFocus.name}
                    </div>
                    <div className="text-xs text-slate-500 tabular-nums">
                      {personalCounts.tech} {personalCounts.tech === 1 ? 'técnica' : 'técnicas'} ·{' '}
                      {personalCounts.extra} {personalCounts.extra === 1 ? 'adicional' : 'adicionales'} destacadas
                    </div>
                  </>
                ) : (
                  <>
                    <div className="text-sm font-bold text-slate-900">
                      Modo personal activado
                    </div>
                    <div className="text-xs text-slate-500">
                      Toca cualquier persona en el cronograma (técnica o adicional) o elígela aquí para destacarla.
                    </div>
                  </>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <select
                value={
                  personalFocus
                    ? personalFocus.personId
                      ? `id:${personalFocus.personId}`
                      : `name:${personalFocus.name.trim().toLowerCase()}`
                    : ''
                }
                onChange={(e) => {
                  const val = e.target.value;
                  if (!val) {
                    setPersonalFocus(null);
                    return;
                  }
                  const found = personalSelectablePeople.find((p) => p.key === val);
                  if (found) {
                    setPersonalFocus({
                      personId: found.personId,
                      name: found.name,
                      color: found.color,
                    });
                  }
                }}
                className="h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-800"
              >
                <option value="">Elegir persona...</option>
                {personalSelectablePeople.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.name}
                  </option>
                ))}
              </select>

              {personalFocus && (
                <button
                  type="button"
                  onClick={() => setPersonalFocus(null)}
                  className="h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Limpiar
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setPersonalMode(false);
                  setPersonalFocus(null);
                }}
                className="h-9 px-3 rounded-xl border border-slate-200 bg-slate-100 text-xs font-semibold text-slate-800 hover:bg-slate-200 inline-flex items-center gap-1 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                Salir
              </button>
            </div>
          </div>
        )}

        {exportSuccess && (
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-800 inline-flex items-center gap-2 self-start">
            <Check className="w-4 h-4" />
            {exportSuccess}
          </div>
        )}
      </div>

      {filteredMeetings.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 text-center text-sm text-slate-500">
          No se encontraron reuniones para el filtro seleccionado.
        </div>
      ) : (
        <>
          {/* Desktop Schedule Table matching reference visual */}
          <div className="hidden md:block bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <th className="py-3.5 px-5 w-44">Fecha</th>
                    {displayedTasks.map((task) => (
                      <th key={task.id} className="py-3.5 px-3 text-center min-w-[144px]">
                        {task.name}
                      </th>
                    ))}
                    <th className="py-3.5 px-5 min-w-[260px]">Asignaciones</th>
                    {isAdmin && <th className="py-3.5 px-3 w-14 text-right">Editar</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredMeetings.map((meeting) => {
                    return (
                    <React.Fragment key={meeting.id}>
                      <tr className="transition-colors align-middle hover:bg-slate-50/60">
                        {/* FECHA */}
                        <td className="py-4 px-5 border-r border-slate-100">
                          <div className="text-[17px] font-bold text-slate-800 leading-tight">
                            {formatWeekdayEs(meeting.date)}
                          </div>
                          <div className="text-xs font-medium text-slate-500 mt-0.5 tabular-nums uppercase">
                            {formatDayMonthEs(meeting.date)}
                          </div>
                        </td>

                        {/* TASK COLUMNS (VIDEO, AUDIO, PLATAFORMA, ...) */}
                        {displayedTasks.map((task) => {
                          const assignment = meeting.assignments.find((a) => a.taskId === task.id);
                          const person = assignment?.personId
                            ? effectivePeopleById.get(assignment.personId)
                            : null;
                          const isTechMatch = person
                            ? matchesPersonalFocus(person.id, person.name)
                            : false;
                          const showPersonColor = !isPersonalActive || isTechMatch;

                          return (
                            <td
                              key={task.id}
                              className="py-3.5 px-3 border-r border-dashed border-slate-100 text-center"
                            >
                              {person ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (!isAdmin) return;
                                    if (personalMode) {
                                      togglePersonalPerson(person.id, person.name, person.color);
                                      return;
                                    }
                                    setSelectedMeeting(meeting);
                                    setSelectedTaskId(task.id);
                                  }}
                                  style={showPersonColor ? { backgroundColor: person.color } : undefined}
                                  className={`w-full max-w-[146px] mx-auto px-3 py-2.5 rounded-lg text-sm font-semibold tracking-tight transition-all inline-flex items-center justify-center gap-1.5 ${
                                    isAdmin ? 'cursor-pointer' : 'cursor-default'
                                  } ${
                                    showPersonColor
                                      ? isAdmin
                                        ? personalMode
                                          ? 'text-white shadow-xs hover:ring-2 hover:ring-slate-900/40 hover:ring-offset-1 active:scale-[0.98]'
                                          : 'text-white shadow-xs hover:opacity-95 active:scale-[0.98]'
                                        : 'text-white shadow-xs'
                                      : isAdmin
                                      ? 'bg-slate-100 text-slate-700 hover:bg-slate-200/80 active:scale-[0.98]'
                                      : 'bg-slate-100 text-slate-700'
                                  }`}
                                  title={
                                    isAdmin
                                      ? personalMode
                                        ? 'Toca para destacar a esta persona'
                                        : 'Ver detalle de asignación'
                                      : undefined
                                  }
                                >
                                  <span className="truncate">{person.name}</span>
                                  {isAdmin && assignment?.locked && (
                                    <Lock className="w-3 h-3 opacity-80 shrink-0" />
                                  )}
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (!isAdmin) return;
                                    openEditModal(meeting);
                                  }}
                                  className={`w-full max-w-[146px] mx-auto px-3 py-2.5 rounded-lg border border-dashed border-amber-300 bg-amber-50/70 text-amber-800 text-xs font-semibold transition-all ${
                                    isAdmin
                                      ? 'hover:bg-amber-100/70 cursor-pointer'
                                      : 'cursor-default'
                                  }`}
                                >
                                  Sin asignar
                                </button>
                              )}
                            </td>
                          );
                        })}

                        {/* ASIGNACIONES ADICIONALES */}
                        <td className="py-3.5 px-5">
                          {(meeting.additionalAssignments.length > 0 || isAdmin) && (
                            <div className="space-y-2">
                              {meeting.additionalAssignments.length > 0 && (
                                <ul className="space-y-2">
                                  {meeting.additionalAssignments.map((add) => {
                                    const isAddMatch = matchesPersonalFocus(add.personId, add.personName);
                                    const addColor =
                                      add.personId && add.personId !== 'unmatched'
                                        ? effectivePeopleById.get(add.personId)?.color
                                        : undefined;
                                    const matchColor = addColor || activeFocus?.color || '#334155';

                                    return (
                                      <li
                                        key={add.id}
                                        onClick={() => {
                                          if (isAdmin && personalMode) {
                                            togglePersonalPerson(
                                              add.personId && add.personId !== 'unmatched'
                                                ? add.personId
                                                : null,
                                              add.personName,
                                              addColor
                                            );
                                          }
                                        }}
                                        className={`flex items-start gap-2 text-[13px] leading-snug transition-all ${
                                          isAdmin && personalMode
                                            ? 'cursor-pointer rounded-lg hover:bg-slate-100 px-2 py-1 -mx-2'
                                            : ''
                                        }`}
                                      >
                                        <UserCheck
                                          className={`w-4 h-4 shrink-0 mt-0.5 ${
                                            isPersonalActive && isAddMatch
                                              ? 'text-slate-700'
                                              : 'text-slate-400'
                                          }`}
                                        />
                                        <div className="min-w-0">
                                          {isPersonalActive && isAddMatch ? (
                                            <span
                                              style={{ backgroundColor: matchColor }}
                                              className="inline-block px-2 py-0.5 rounded-md text-white font-semibold"
                                            >
                                              {add.personName}
                                            </span>
                                          ) : (
                                            <span
                                              className={
                                                isPersonalActive
                                                  ? 'font-medium text-slate-700'
                                                  : 'font-semibold text-slate-800'
                                              }
                                            >
                                              {add.personName}
                                            </span>
                                          )}
                                          <span className="text-slate-400 mx-1.5">:</span>
                                          <span
                                            className={
                                              isPersonalActive && isAddMatch
                                                ? 'font-medium text-slate-800'
                                                : 'text-slate-500'
                                            }
                                          >
                                            {add.assignmentType}
                                          </span>
                                        </div>
                                      </li>
                                    );
                                  })}
                                </ul>
                              )}
                              {isAdmin && (
                                <button
                                  type="button"
                                  onClick={() => openExtraModal(meeting.date)}
                                  className="text-[11px] font-semibold text-slate-500 hover:text-slate-900 inline-flex items-center gap-1 cursor-pointer transition-opacity"
                                >
                                  <Plus className="w-3 h-3" />
                                  Agregar extra
                                </button>
                              )}
                            </div>
                          )}
                        </td>

                        {isAdmin && (
                          <td className="py-3.5 px-3 text-right">
                            <button
                              type="button"
                              onClick={() => openEditModal(meeting)}
                              aria-label={`Editar reunión ${meeting.date}`}
                              className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-all cursor-pointer"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                          </td>
                        )}
                      </tr>
                    </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile-First Cards (< md) */}
          <div className="md:hidden space-y-3.5">
            {filteredMeetings.map((meeting) => {
              return (
              <React.Fragment key={meeting.id}>
                <article className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3.5 shadow-xs transition-all">
                  <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
                    <div>
                      <div className="text-base font-bold text-slate-900">
                        {formatWeekdayEs(meeting.date)}{' '}
                        <span className="text-slate-500 font-medium text-sm tabular-nums uppercase ml-1">
                          · {formatDayMonthEs(meeting.date)}
                        </span>
                      </div>
                    </div>

                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => openEditModal(meeting)}
                        className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 cursor-pointer"
                        aria-label="Editar reunión"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                    )}
                  </div>

                  {/* Technical Tasks Grid */}
                  <div className="grid grid-cols-3 gap-2">
                    {displayedTasks.map((task) => {
                      const assignment = meeting.assignments.find((a) => a.taskId === task.id);
                      const person = assignment?.personId
                        ? effectivePeopleById.get(assignment.personId)
                        : null;
                      const isTechMatch = person
                        ? matchesPersonalFocus(person.id, person.name)
                        : false;
                      const showPersonColor = !isPersonalActive || isTechMatch;

                      return (
                        <div key={task.id} className="space-y-1">
                          <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 text-center truncate">
                            {task.name}
                          </div>
                          {person ? (
                            <button
                              type="button"
                              onClick={() => {
                                if (!isAdmin) return;
                                if (personalMode) {
                                  togglePersonalPerson(person.id, person.name, person.color);
                                  return;
                                }
                                setSelectedMeeting(meeting);
                                setSelectedTaskId(task.id);
                              }}
                              style={showPersonColor ? { backgroundColor: person.color } : undefined}
                              className={`w-full min-h-[44px] px-2 py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1 text-center transition-all ${
                                isAdmin ? 'cursor-pointer' : 'cursor-default'
                              } ${
                                showPersonColor
                                  ? 'text-white shadow-xs'
                                  : isAdmin
                                  ? 'bg-slate-100 text-slate-700 hover:bg-slate-200/80'
                                  : 'bg-slate-100 text-slate-700'
                              }`}
                            >
                              <span className="truncate">{person.name}</span>
                              {isAdmin && assignment?.locked && (
                                <Lock className="w-3 h-3 opacity-80 shrink-0" />
                              )}
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => (isAdmin ? openEditModal(meeting) : undefined)}
                              className={`w-full min-h-[44px] px-2 py-2 rounded-xl border border-dashed border-amber-300 bg-amber-50 text-amber-800 text-[11px] font-semibold ${
                                isAdmin ? 'cursor-pointer' : 'cursor-default'
                              }`}
                            >
                              Sin asignar
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Additional Assignments */}
                  {(meeting.additionalAssignments.length > 0 || isAdmin) && (
                    <div className="pt-2.5 border-t border-slate-100 space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                          Asignaciones adicionales
                        </span>
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => openExtraModal(meeting.date)}
                            className="text-xs font-semibold text-slate-700 hover:text-slate-900 inline-flex items-center gap-1 py-1 px-2 rounded-lg hover:bg-slate-100"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Agregar
                          </button>
                        )}
                      </div>
                      {meeting.additionalAssignments.map((add) => {
                        const isAddMatch = matchesPersonalFocus(add.personId, add.personName);
                        const addColor =
                          add.personId && add.personId !== 'unmatched'
                            ? effectivePeopleById.get(add.personId)?.color
                            : undefined;
                        const matchColor = addColor || activeFocus?.color || '#334155';

                        return (
                          <div
                            key={add.id}
                            onClick={() => {
                              if (isAdmin && personalMode) {
                                togglePersonalPerson(
                                  add.personId && add.personId !== 'unmatched'
                                    ? add.personId
                                    : null,
                                  add.personName,
                                  addColor
                                );
                              }
                            }}
                            className={`flex items-start gap-2 text-xs transition-all ${
                              isAdmin && personalMode
                                ? 'cursor-pointer rounded-lg hover:bg-slate-100 px-2 py-1 -mx-1'
                                : ''
                            }`}
                          >
                            <UserCheck
                              className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                                isPersonalActive && isAddMatch ? 'text-slate-700' : 'text-slate-400'
                              }`}
                            />
                            <div>
                              {isPersonalActive && isAddMatch ? (
                                <span
                                  style={{ backgroundColor: matchColor }}
                                  className="inline-block px-2 py-0.5 rounded-md text-white font-semibold"
                                >
                                  {add.personName}
                                </span>
                              ) : (
                                <span
                                  className={
                                    isPersonalActive
                                      ? 'font-medium text-slate-700'
                                      : 'font-semibold text-slate-800'
                                  }
                                >
                                  {add.personName}
                                </span>
                              )}
                              <span className="text-slate-400 mx-1">:</span>
                              <span
                                className={
                                  isPersonalActive && isAddMatch
                                    ? 'font-medium text-slate-800'
                                    : 'text-slate-600'
                                }
                              >
                                {add.assignmentType}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </article>
              </React.Fragment>
              );
            })}
          </div>
        </>
      )}

      {/* Dedicated Manual Extra Assignment Modal */}
      {extraModalOpen && isAdmin && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setExtraModalOpen(false)}
        >
          <div
            className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-5 sm:p-6 shadow-xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-lg font-bold text-slate-900">
                  Agregar asignaciones extras manualmente
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Registra participaciones del programa para que el generador evite sobrecargar a esa persona ese día.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setExtraModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {errorMsg && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700">
                {errorMsg}
              </div>
            )}

            <form onSubmit={handleAddToExtraQueue} className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Fecha de la reunión
                  </label>
                  <input
                    type="date"
                    required
                    value={extraDate}
                    onChange={(e) => setExtraDate(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Integrante
                  </label>
                  <select
                    value={extraPersonId || people[0]?.id || ''}
                    onChange={(e) => setExtraPersonId(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-sm"
                  >
                    {people.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Responsabilidad / Asignación
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    maxLength={120}
                    value={extraType}
                    onChange={(e) => setExtraType(e.target.value)}
                    placeholder="Ej: Lectura de atalaya, Presidencia..."
                    className="flex-1 h-10 px-3 rounded-xl border border-slate-200 text-sm"
                  />
                  <button
                    type="submit"
                    className="h-10 px-3.5 rounded-xl border border-slate-200 bg-slate-100 hover:bg-slate-200 text-xs font-semibold text-slate-800 whitespace-nowrap cursor-pointer"
                  >
                    + A la lista
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {extraPresets.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setExtraType(preset)}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-medium text-slate-700 cursor-pointer"
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </form>

            {extraQueue.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-slate-100">
                <div className="text-xs font-semibold text-slate-700 tabular-nums">
                  Asignaciones listas para guardar ({extraQueue.length})
                </div>
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl max-h-44 overflow-y-auto">
                  {extraQueue.map((item) => (
                    <div
                      key={item.id}
                      className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                    >
                      <div>
                        <span className="font-semibold text-slate-900 tabular-nums">
                          {formatDayMonthEs(item.date)}
                        </span>
                        <span className="text-slate-400 mx-1">·</span>
                        <span className="font-semibold text-slate-800">{item.personName}</span>
                        <span className="text-slate-400 mx-1">:</span>
                        <span className="text-slate-600">{item.assignmentType}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setExtraQueue((prev) => prev.filter((q) => q.id !== item.id))
                        }
                        className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setExtraModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleSaveExtraModal}
                className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 cursor-pointer disabled:opacity-60"
              >
                {saving ? 'Guardando...' : 'Guardar en cronograma'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reason / Detail Inspection Modal */}
      {selectedMeeting && isAdmin && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => {
            setSelectedMeeting(null);
            setSelectedTaskId(null);
          }}
        >
          <div
            className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-5 shadow-xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Detalle de asignación · {formatFullDateEs(selectedMeeting.date)}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Criterios evaluados por el motor de distribución
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedMeeting(null);
                  setSelectedTaskId(null);
                }}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {(() => {
              const assignment = selectedMeeting.assignments.find(
                (a) => a.taskId === selectedTaskId
              );
              const task = displayedTasks.find((t) => t.id === selectedTaskId);
              const person = assignment?.personId
                ? effectivePeopleById.get(assignment.personId)
                : null;
              if (!assignment || !task) return null;

              const sameDayAdds = selectedMeeting.additionalAssignments.filter(
                (a) => a.personId === person?.id
              );

              return (
                <div className="space-y-3">
                  <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                      {task.name}
                    </span>
                    {person && (
                      <span
                        style={{ backgroundColor: person.color }}
                        className="px-3 py-1.5 rounded-lg text-white text-xs font-semibold"
                      >
                        {person.name}
                      </span>
                    )}
                  </div>

                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                      <Info className="w-4 h-4 text-slate-500" />
                      Motivo de selección
                    </div>
                    <p className="text-sm text-slate-600 leading-relaxed">
                      {assignment.reason || 'Asignación registrada en el cronograma.'}
                    </p>
                  </div>

                  {sameDayAdds.length > 0 && (
                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                      Nota: {person?.name} también figura ese día con{' '}
                      {sameDayAdds.map((a) => a.assignmentType).join(', ')}.
                    </div>
                  )}

                  {isAdmin && (
                    <div className="flex justify-end gap-2 pt-2">
                      <button
                        type="button"
                        onClick={() => {
                          const m = selectedMeeting;
                          setSelectedMeeting(null);
                          setSelectedTaskId(null);
                          openEditModal(m);
                        }}
                        className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 cursor-pointer"
                      >
                        Editar esta reunión
                      </button>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* Admin Edit Meeting Modal */}
      {editingMeeting && isAdmin && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setEditingMeeting(null)}
        >
          <div
            className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-5 sm:p-6 shadow-xl space-y-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-lg font-bold text-slate-900">
                  Editar reunión · {formatFullDateEs(editingMeeting.date)}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                  Fecha ISO: {editingMeeting.date}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingMeeting(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {errorMsg && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700">
                {errorMsg}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Etiqueta o título especial (opcional)
              </label>
              <input
                type="text"
                value={editingMeeting.title}
                onChange={(e) =>
                  setEditingMeeting({ ...editingMeeting, title: e.target.value })
                }
                placeholder="Ej: Visita del superintendente, Asamblea..."
                className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm"
              />
            </div>

            {/* Technical Tasks */}
            <div className="space-y-3">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Responsabilidades técnicas
              </div>
              {activeTasks.map((task) => {
                const current = editingMeeting.assignments.find((a) => a.taskId === task.id);
                const hasConflictSameDay =
                  current?.personId &&
                  editingMeeting.assignments.filter((a) => a.personId === current.personId)
                    .length > 1;
                const hasAdditional =
                  current?.personId &&
                  editingMeeting.additionalAssignments.some(
                    (a) => a.personId === current.personId
                  );

                return (
                  <div key={task.id} className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="w-28 text-sm font-medium text-slate-700 shrink-0">
                        {task.name}
                      </span>
                      <select
                        value={current?.personId || ''}
                        onChange={(e) =>
                          updateEditingTaskAssignment(task.id, e.target.value || null)
                        }
                        className="flex-1 h-10 px-3 rounded-xl border border-slate-200 bg-white text-sm"
                      >
                        <option value="">-- Sin asignar --</option>
                        {people.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                            {!p.active ? ' (Inactivo)' : ''}
                            {p.unavailableDates.includes(editingMeeting.date)
                              ? ' (No disponible)'
                              : ''}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => toggleEditingLock(task.id)}
                        title={current?.locked ? 'Desbloquear celda' : 'Bloquear celda'}
                        className={`h-10 w-10 rounded-xl border flex items-center justify-center shrink-0 cursor-pointer ${
                          current?.locked
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        <Lock className="w-4 h-4" />
                      </button>
                    </div>
                    {hasConflictSameDay && (
                      <p className="text-xs text-rose-600 pl-30">
                        Advertencia: esta persona ya cubre otra tarea técnica este día.
                      </p>
                    )}
                    {hasAdditional && (
                      <p className="text-xs text-amber-700 pl-30">
                        Aviso: esta persona tiene una asignación adicional este día.
                      </p>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Additional Assignments */}
            <div className="space-y-3 pt-2 border-t border-slate-100">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Asignaciones adicionales (Programa)
              </div>

              {editingMeeting.additionalAssignments.length > 0 && (
                <div className="space-y-2">
                  {editingMeeting.additionalAssignments.map((add) => (
                    <div
                      key={add.id}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs"
                    >
                      <div>
                        <span className="font-semibold text-slate-900">{add.personName}</span>
                        <span className="text-slate-400 mx-1.5">:</span>
                        <span className="text-slate-600">{add.assignmentType}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => removeAdditionalFromEditing(add.id)}
                        className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex flex-col sm:flex-row gap-2">
                <select
                  value={addPersonId || people[0]?.id || ''}
                  onChange={(e) => setAddPersonId(e.target.value)}
                  className="h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs sm:w-40"
                >
                  {people.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <datalist id="board-extra-types">
                  {extraPresets.map((opt) => (
                    <option key={opt} value={opt} />
                  ))}
                </datalist>
                <input
                  type="text"
                  list="board-extra-types"
                  value={addType}
                  onChange={(e) => setAddType(e.target.value)}
                  placeholder="Ej: Lectura de atalaya"
                  className="flex-1 h-10 px-3 rounded-xl border border-slate-200 text-xs"
                />
                <button
                  type="button"
                  onClick={addAdditionalToEditing}
                  className="h-10 px-3 rounded-xl border border-slate-200 bg-slate-100 hover:bg-slate-200 text-xs font-semibold text-slate-800 whitespace-nowrap cursor-pointer"
                >
                  + Agregar
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-slate-100">
              <button
                type="button"
                disabled={saving}
                onClick={() => handleDeleteMeeting(editingMeeting.date)}
                className="px-3 py-2 rounded-xl text-xs font-semibold text-rose-600 hover:bg-rose-50 cursor-pointer"
              >
                Eliminar fecha
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditingMeeting(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleSaveEditedMeeting}
                  className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 cursor-pointer disabled:opacity-60"
                >
                  {saving ? 'Guardando...' : 'Guardar cambios'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* New Blank Meeting Modal */}
      {newMeetingModal && isAdmin && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setNewMeetingModal(false)}
        >
          <form
            onSubmit={handleCreateBlankMeeting}
            onClick={(e) => e.stopPropagation()}
            className="bg-white border border-slate-200 rounded-2xl max-w-sm w-full p-5 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Agregar fecha de reunión</h3>
              <button
                type="button"
                onClick={() => setNewMeetingModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {errorMsg && (
              <div className="p-2.5 rounded-xl bg-rose-50 text-xs text-rose-700">{errorMsg}</div>
            )}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Fecha</label>
              <input
                type="date"
                required
                value={newDate}
                onChange={(e) => setNewDate(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Nota o título (opcional)
              </label>
              <input
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Ej: Reunión especial"
                className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setNewMeetingModal(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-60"
              >
                {saving ? 'Creando...' : 'Crear fecha'}
              </button>
            </div>
          </form>
        </div>
      )}

      {renderHistoryAndClearModals()}
      {renderViewerIdentityModal()}
    </div>
  );
};
