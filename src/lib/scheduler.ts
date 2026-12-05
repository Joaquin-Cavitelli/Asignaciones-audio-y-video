import { diffDaysIso, getTodayIso } from './dateUtils';
import type {
  AdditionalAssignment,
  CandidateEvaluation,
  GeneratedSlotResult,
  MeetingRecord,
  PersonStats,
  ScheduleSnapshot,
  TaskDefinition,
  TeamPerson,
} from '../types';

export const TEAM_COLOR_PALETTE = [
  '#271D5C', // Indigo profundo
  '#285C5E', // Verde petróleo
  '#219685', // Verde esmeralda
  '#182B49', // Azul marino
  '#554F86', // Violeta pizarra
  '#4A7C9B', // Azul acero
  '#2B7BB9', // Azul océano
  '#7A3E48', // Borgoña sobrio
  '#4D6B53', // Verde salvia oscuro
  '#8C5327', // Bronce tostado
  '#3D4856', // Gris pizarra
  '#5B3A6E', // Ciruela oscuro
];

export function normalizeWorkloadPercent(val: number | undefined): 25 | 50 | 75 | 100 {
  if (val === 25 || val === 50 || val === 75 || val === 100) return val;
  return 100;
}

function getCapacityFactor(person: TeamPerson): number {
  return normalizeWorkloadPercent(person.workloadPercent) / 100;
}

export function mergeMeetingsWithArchivedSnapshots(
  activeMeetings: MeetingRecord[],
  snapshots: ScheduleSnapshot[]
): { combinedMeetings: MeetingRecord[]; archivedOnlyDates: Set<string> } {
  const byDate = new Map<string, MeetingRecord>();
  for (const m of activeMeetings) {
    if (m.date) {
      byDate.set(m.date, m);
    }
  }

  const archivedOnlyDates = new Set<string>();
  for (const snap of snapshots) {
    for (const entry of snap.meetings || []) {
      if (!entry.date || byDate.has(entry.date)) continue;
      byDate.set(entry.date, {
        id: entry.date,
        date: entry.date,
        title: entry.title || '',
        isSpecial: Boolean(entry.isSpecial),
        assignments: entry.assignments || [],
        additionalAssignments: entry.additionalAssignments || [],
        isPublic: true,
      });
      archivedOnlyDates.add(entry.date);
    }
  }

  const combinedMeetings = Array.from(byDate.values()).sort((a, b) =>
    a.date.localeCompare(b.date)
  );
  return { combinedMeetings, archivedOnlyDates };
}

export function isScheduleBoardMeeting(meeting: MeetingRecord): boolean {
  if (!meeting.assignments || meeting.assignments.length === 0) {
    return false;
  }
  const hasAnyAssignedTech = meeting.assignments.some((a) => Boolean(a.personId));
  if (hasAnyAssignedTech) return true;

  return meeting.assignments.some(
    (a) =>
      a.locked ||
      a.manualOverride ||
      Boolean(a.reason && a.reason !== 'Pendiente de asignación técnica')
  );
}

export function computePersonStatsMap(
  people: TeamPerson[],
  meetings: MeetingRecord[],
  tasks: TaskDefinition[],
  filter?: { startDate?: string; endDate?: string }
): Map<string, PersonStats> {
  const statsMap = new Map<string, PersonStats>();

  for (const p of people) {
    const perTask: Record<string, number> = {};
    for (const t of tasks) {
      perTask[t.id] = 0;
    }
    statsMap.set(p.id, {
      personId: p.id,
      totalTech: 0,
      perTask,
      totalAdditional: 0,
      lastTechDate: null,
      lastTaskId: null,
      recentHistory: [],
    });
  }

  const sortedMeetings = [...meetings]
    .filter((m) => {
      if (filter?.startDate && m.date < filter.startDate) return false;
      if (filter?.endDate && m.date > filter.endDate) return false;
      return true;
    })
    .sort((a, b) => a.date.localeCompare(b.date));

  const taskNameById = new Map(tasks.map((t) => [t.id, t.name]));

  for (const m of sortedMeetings) {
    for (const a of m.assignments) {
      if (!a.personId) continue;
      const st = statsMap.get(a.personId);
      if (!st) continue;
      st.totalTech += 1;
      st.perTask[a.taskId] = (st.perTask[a.taskId] || 0) + 1;
      st.lastTechDate = m.date;
      st.lastTaskId = a.taskId;
      st.recentHistory.push({
        date: m.date,
        kind: 'tech',
        label: taskNameById.get(a.taskId) || a.taskId,
        taskId: a.taskId,
      });
    }

    for (const add of m.additionalAssignments) {
      if (!add.personId) continue;
      const st = statsMap.get(add.personId);
      if (!st) continue;
      st.totalAdditional += 1;
      st.recentHistory.push({
        date: m.date,
        kind: 'additional',
        label: add.assignmentType,
      });
    }
  }

  for (const st of statsMap.values()) {
    st.recentHistory.sort((a, b) => b.date.localeCompare(a.date));
  }

  return statsMap;
}

interface BaselineEntry {
  totalTech: number;
  perTask: Record<string, number>;
  techEvents: Array<{ date: string; taskId: string }>;
}

interface RunningPersonState {
  totalTech: number;
  perTask: Record<string, number>;
  batchTotal: number;
  batchPerTask: Record<string, number>;
  lastTechDate: string | null;
  lastTaskId: string | null;
  lastMeetingIndex: number | null;
}

function buildBaselineMap(
  people: TeamPerson[],
  historicalMeetings: MeetingRecord[],
  targetDatesSet: Set<string>,
  tasks: TaskDefinition[]
): Map<string, BaselineEntry> {
  const map = new Map<string, BaselineEntry>();
  for (const p of people) {
    const perTask: Record<string, number> = {};
    for (const t of tasks) {
      perTask[t.id] = 0;
    }
    map.set(p.id, {
      totalTech: 0,
      perTask,
      techEvents: [],
    });
  }

  const baselineMeetings = [...historicalMeetings]
    .filter((m) => !targetDatesSet.has(m.date))
    .sort((a, b) => a.date.localeCompare(b.date));

  for (const m of baselineMeetings) {
    for (const a of m.assignments) {
      if (!a.personId) continue;
      const entry = map.get(a.personId);
      if (!entry) continue;
      entry.totalTech += 1;
      entry.perTask[a.taskId] = (entry.perTask[a.taskId] || 0) + 1;
      entry.techEvents.push({ date: m.date, taskId: a.taskId });
    }
  }

  return map;
}

function createInitialRunningState(
  people: TeamPerson[],
  baselineMap: Map<string, BaselineEntry>,
  tasks: TaskDefinition[],
  firstTargetDate: string | undefined,
  preservedSlots: ScheduleDraftSlot[]
): Map<string, RunningPersonState> {
  const state = new Map<string, RunningPersonState>();

  for (const p of people) {
    const base = baselineMap.get(p.id);
    const perTask: Record<string, number> = {};
    const batchPerTask: Record<string, number> = {};
    for (const t of tasks) {
      perTask[t.id] = base?.perTask[t.id] || 0;
      batchPerTask[t.id] = 0;
    }

    // Only treat baseline events strictly before the first target date as "last tech date"
    const priorEvents = (base?.techEvents || []).filter(
      (ev) => !firstTargetDate || ev.date < firstTargetDate
    );
    const lastEv = priorEvents.length > 0 ? priorEvents[priorEvents.length - 1] : null;

    state.set(p.id, {
      totalTech: base?.totalTech || 0,
      perTask,
      batchTotal: 0,
      batchPerTask,
      lastTechDate: lastEv?.date || null,
      lastTaskId: lastEv?.taskId || null,
      lastMeetingIndex: null,
    });
  }

  // Pre-count ALL locked/manual tasks anywhere in the schedule BEFORE evaluating date 0,
  // so earlier dates know about tasks already fixed later in the schedule.
  for (const slot of preservedSlots) {
    if (!(slot.locked || slot.manualOverride) || !slot.personId) continue;
    const st = state.get(slot.personId);
    if (!st) continue;
    st.totalTech += 1;
    st.perTask[slot.taskId] = (st.perTask[slot.taskId] || 0) + 1;
    st.batchTotal += 1;
    st.batchPerTask[slot.taskId] = (st.batchPerTask[slot.taskId] || 0) + 1;
  }

  return state;
}

function isPersonEligibleOnSlot(
  person: TeamPerson,
  date: string,
  taskId: string,
  sameDayAssignedPersonIds: Set<string>,
  additionalPersonIdsOnDate: Set<string>
): boolean {
  if (!person.active) return false;
  if (!person.enabledTaskIds.includes(taskId)) return false;
  if (person.unavailableDates.includes(date)) return false;
  const todayIso = getTodayIso();
  if (date >= todayIso && person.joinedAt && person.joinedAt > date) return false;
  if (sameDayAssignedPersonIds.has(person.id)) return false;
  if (additionalPersonIdsOnDate.has(person.id)) return false;
  return true;
}

function evaluateCandidatesForSlot(
  date: string,
  meetingIndex: number,
  task: TaskDefinition,
  allTasks: TaskDefinition[],
  eligiblePeople: TeamPerson[],
  sameDayAssignedPersonIds: Set<string>,
  additionalPersonIdsOnDate: Set<string>,
  runningState: Map<string, RunningPersonState>
): CandidateEvaluation[] {
  const activeTaskIds = allTasks.map((t) => t.id);
  const eligiblePool: Array<{
    person: TeamPerson;
    st: RunningPersonState;
    totalTechCount: number;
    taskCount: number;
    batchTotalCount: number;
    batchTaskCount: number;
    effBatchTask: number;
    effCumTask: number;
    effBatchTotal: number;
    effCumTotal: number;
    personalTaskGap: number;
  }> = [];

  for (const person of eligiblePeople) {
    if (
      !isPersonEligibleOnSlot(
        person,
        date,
        task.id,
        sameDayAssignedPersonIds,
        additionalPersonIdsOnDate
      )
    ) {
      continue;
    }

    const st = runningState.get(person.id) || {
      totalTech: 0,
      perTask: {},
      batchTotal: 0,
      batchPerTask: {},
      lastTechDate: null,
      lastTaskId: null,
      lastMeetingIndex: null,
    };

    const totalTechCount = st.totalTech;
    const taskCount = st.perTask[task.id] || 0;
    const batchTotalCount = st.batchTotal;
    const batchTaskCount = st.batchPerTask[task.id] || 0;

    const cap = getCapacityFactor(person);
    const effBatchTask = batchTaskCount / cap;
    const effBatchTotal = batchTotalCount / cap;
    const effCumTask = (taskCount - batchTaskCount) + effBatchTask;
    const effCumTotal = (totalTechCount - batchTotalCount) + effBatchTotal;

    const enabledIds = activeTaskIds.filter((id) => person.enabledTaskIds.includes(id));
    let personalTaskGap = 0;
    if (enabledIds.length > 1) {
      const enabledCounts = enabledIds.map((id) => st.perTask[id] || 0);
      const minPersonalTask = Math.min(...enabledCounts);
      personalTaskGap = Math.max(0, taskCount - minPersonalTask);
    }

    eligiblePool.push({
      person,
      st,
      totalTechCount,
      taskCount,
      batchTotalCount,
      batchTaskCount,
      effBatchTask,
      effCumTask,
      effBatchTotal,
      effCumTotal,
      personalTaskGap,
    });
  }

  if (eligiblePool.length === 0) return [];

  const minEffBatchTask = Math.min(...eligiblePool.map((e) => e.effBatchTask));
  const minEffCumTask = Math.min(...eligiblePool.map((e) => e.effCumTask));
  const minEffBatchTotal = Math.min(...eligiblePool.map((e) => e.effBatchTotal));
  const minEffCumTotal = Math.min(...eligiblePool.map((e) => e.effCumTotal));

  const evaluations: CandidateEvaluation[] = eligiblePool.map((entry) => {
    const {
      person,
      st,
      totalTechCount,
      taskCount,
      effBatchTask,
      effCumTask,
      effBatchTotal,
      effCumTotal,
      personalTaskGap,
    } = entry;
    const daysSinceLastTech =
      st.lastTechDate && st.lastTechDate < date ? diffDaysIso(st.lastTechDate, date) : null;
    const sameTaskAsLastTime = st.lastTaskId === task.id;
    const workedPreviousMeeting =
      st.lastMeetingIndex !== null && meetingIndex - st.lastMeetingIndex === 1;

    const batchTaskGap = effBatchTask - minEffBatchTask;
    const cumTaskGap = effCumTask - minEffCumTask;
    const batchTotalGap = effBatchTotal - minEffBatchTotal;
    const cumTotalGap = effCumTotal - minEffCumTotal;

    const taskEquityScore =
      cumTaskGap * 24 +
      cumTaskGap * cumTaskGap * 9 +
      batchTaskGap * 6 +
      batchTaskGap * batchTaskGap * 2 +
      personalTaskGap * 10 +
      personalTaskGap * personalTaskGap * 3;
    const totalEquityScore =
      cumTotalGap * 26 +
      cumTotalGap * cumTotalGap * 10 +
      batchTotalGap * 12 +
      batchTotalGap * batchTotalGap * 4;
    const rotationPenalty = sameTaskAsLastTime ? 4 : 0;
    const consecutivePenalty = workedPreviousMeeting ? 3 : 0;
    const recencyBonus =
      daysSinceLastTech === null ? -6 : -Math.min(Math.max(daysSinceLastTech, 0), 60) * 0.08;

    const score = Number(
      (
        taskEquityScore +
        totalEquityScore +
        rotationPenalty +
        consecutivePenalty +
        recencyBonus
      ).toFixed(2)
    );

    return {
      personId: person.id,
      personName: person.name,
      color: person.color,
      hasAdditionalAssignment: false,
      additionalLabels: [],
      totalTechCount,
      taskCount,
      daysSinceLastTech,
      sameTaskAsLastTime,
      workedPreviousMeeting,
      score,
    };
  });

  evaluations.sort((a, b) => {
    if (a.score !== b.score) return a.score - b.score;
    return a.personName.localeCompare(b.personName);
  });

  return evaluations;
}

function buildSelectionReason(
  chosen: CandidateEvaluation,
  allCandidates: CandidateEvaluation[],
  taskName: string,
  person?: TeamPerson
): string {
  const parts: string[] = [];

  if (!chosen.hasAdditionalAssignment) {
    parts.push('Sin otras asignaciones ese día');
  } else {
    parts.push(
      `Tiene asignación adicional ese día (${chosen.additionalLabels.join(', ')}), seleccionado por falta de alternativas libres`
    );
  }

  parts.push(`${chosen.totalTechCount} participaciones técnicas en historial y cronograma`);
  parts.push(`${chosen.taskCount} veces en ${taskName}`);

  const pct = normalizeWorkloadPercent(person?.workloadPercent);
  if (pct < 100) {
    parts.push(`disponibilidad ajustada al ${pct}%`);
  }

  if (chosen.daysSinceLastTech === null) {
    parts.push('sin participación técnica previa a esta fecha');
  } else {
    parts.push(`última participación hace ${chosen.daysSinceLastTech} días`);
  }

  if (!chosen.sameTaskAsLastTime) {
    parts.push('rotación favorable de tarea');
  } else if (allCandidates.length > 1) {
    parts.push('repitió tarea por menor carga acumulada');
  }

  return parts.join(' · ');
}

export interface ScheduleDraftSlot {
  date: string;
  taskId: string;
  personId: string | null;
  locked: boolean;
  manualOverride: boolean;
  reason: string;
}

export interface GenerateScheduleInput {
  dates: string[];
  tasks: TaskDefinition[];
  people: TeamPerson[];
  enabledPersonIds: string[];
  existingMeetings: MeetingRecord[];
  historicalBaselineMeetings?: MeetingRecord[];
  preservedSlots?: ScheduleDraftSlot[];
}

function pickOptimalTaskMatchingForDate(
  unlockedTasks: TaskDefinition[],
  candidatesByTaskId: Map<string, CandidateEvaluation[]>
): Map<string, CandidateEvaluation | null> {
  const result = new Map<string, CandidateEvaluation | null>();
  if (unlockedTasks.length === 0) return result;

  const ordered = [...unlockedTasks].sort((a, b) => {
    const ca = candidatesByTaskId.get(a.id)?.length || 0;
    const cb = candidatesByTaskId.get(b.id)?.length || 0;
    return ca - cb;
  });

  if (ordered.length > 5) {
    const used = new Set<string>();
    for (const t of ordered) {
      const candidates = candidatesByTaskId.get(t.id) || [];
      const chosen = candidates.find((c) => !used.has(c.personId)) || null;
      if (chosen) used.add(chosen.personId);
      result.set(t.id, chosen);
    }
    return result;
  }

  const maxBranch = ordered.length + 4;
  let bestAssignedCount = -1;
  let bestTotalScore = Infinity;
  let bestMap = new Map<string, CandidateEvaluation | null>();

  const currentMap = new Map<string, CandidateEvaluation | null>();
  const used = new Set<string>();

  const dfs = (idx: number, assignedCount: number, scoreSum: number) => {
    const remaining = ordered.length - idx;
    if (assignedCount + remaining < bestAssignedCount) return;

    if (idx === ordered.length) {
      if (
        assignedCount > bestAssignedCount ||
        (assignedCount === bestAssignedCount && scoreSum < bestTotalScore)
      ) {
        bestAssignedCount = assignedCount;
        bestTotalScore = scoreSum;
        bestMap = new Map(currentMap);
      }
      return;
    }

    const task = ordered[idx];
    const candidates = (candidatesByTaskId.get(task.id) || [])
      .filter((c) => !used.has(c.personId))
      .slice(0, maxBranch);

    for (const c of candidates) {
      used.add(c.personId);
      currentMap.set(task.id, c);
      dfs(idx + 1, assignedCount + 1, scoreSum + c.score);
      used.delete(c.personId);
    }

    if (candidates.length === 0 || assignedCount + remaining - 1 >= bestAssignedCount) {
      currentMap.set(task.id, null);
      dfs(idx + 1, assignedCount, scoreSum);
    }
  };

  dfs(0, 0, 0);
  return bestMap;
}

interface GridCell {
  date: string;
  dateIndex: number;
  taskId: string;
  taskIndex: number;
  personId: string | null;
  locked: boolean;
  manualOverride: boolean;
  reason: string;
}

function computeGlobalScheduleCost(
  grid: GridCell[][],
  sortedDates: string[],
  tasks: TaskDefinition[],
  eligiblePeople: TeamPerson[],
  baselineMap: Map<string, BaselineEntry>
): number {
  const batchTotal = new Map<string, number>();
  const batchPerTask = new Map<string, Record<string, number>>();
  const lastAssigned = new Map<
    string,
    { dateIndex: number; taskId: string; date: string }
  >();

  for (const p of eligiblePeople) {
    batchTotal.set(p.id, 0);
    const map: Record<string, number> = {};
    for (const t of tasks) map[t.id] = 0;
    batchPerTask.set(p.id, map);

    const base = baselineMap.get(p.id);
    if (base && base.techEvents.length > 0 && sortedDates.length > 0) {
      const prior = base.techEvents.filter((ev) => ev.date < sortedDates[0]);
      if (prior.length > 0) {
        const last = prior[prior.length - 1];
        lastAssigned.set(p.id, { dateIndex: -10, taskId: last.taskId, date: last.date });
      }
    }
  }

  let unassignedPenalty = 0;
  let rotationAndRestPenalty = 0;

  for (let dIdx = 0; dIdx < grid.length; dIdx++) {
    const row = grid[dIdx];
    for (let tIdx = 0; tIdx < row.length; tIdx++) {
      const cell = row[tIdx];
      if (!cell.personId) {
        unassignedPenalty += 10000;
        continue;
      }

      if (batchTotal.has(cell.personId)) {
        batchTotal.set(cell.personId, (batchTotal.get(cell.personId) || 0) + 1);
        const pt = batchPerTask.get(cell.personId)!;
        pt[cell.taskId] = (pt[cell.taskId] || 0) + 1;
      }

      const prev = lastAssigned.get(cell.personId);
      if (prev) {
        if (prev.taskId === cell.taskId) {
          rotationAndRestPenalty += 4;
        }
        if (prev.dateIndex >= 0 && dIdx - prev.dateIndex === 1) {
          rotationAndRestPenalty += 3;
        }
        const gapDays = diffDaysIso(prev.date, cell.date);
        rotationAndRestPenalty -= Math.min(Math.max(gapDays, 0), 60) * 0.04;
      } else {
        rotationAndRestPenalty -= 2;
      }
      lastAssigned.set(cell.personId, {
        dateIndex: dIdx,
        taskId: cell.taskId,
        date: cell.date,
      });
    }
  }

  // Per-task equity across eligible people for each task (cumulative total general + current batch)
  let taskEquityCost = 0;
  for (const task of tasks) {
    const qualified = eligiblePeople.filter((p) => p.enabledTaskIds.includes(task.id));
    if (qualified.length <= 1) continue;

    const effBatchCounts = qualified.map((p) => {
      const rawBatch = batchPerTask.get(p.id)?.[task.id] || 0;
      return rawBatch / getCapacityFactor(p);
    });
    const effCumCounts = qualified.map((p, idx) => {
      const baseCount = baselineMap.get(p.id)?.perTask[task.id] || 0;
      return baseCount + effBatchCounts[idx];
    });
    const minBatch = Math.min(...effBatchCounts);
    const minCum = Math.min(...effCumCounts);

    for (let i = 0; i < qualified.length; i++) {
      const bg = effBatchCounts[i] - minBatch;
      const cg = effCumCounts[i] - minCum;
      taskEquityCost += cg * 24 + cg * cg * 9 + bg * 6 + bg * bg * 2;
    }
  }

  // Within-person task distribution equity (balances Video/Audio/Plataforma per individual in Total general)
  let personalTaskBalanceCost = 0;
  for (const p of eligiblePeople) {
    const enabledTasksForPerson = tasks.filter((t) => p.enabledTaskIds.includes(t.id));
    if (enabledTasksForPerson.length <= 1) continue;

    const cumCounts = enabledTasksForPerson.map((t) => {
      const baseCount = baselineMap.get(p.id)?.perTask[t.id] || 0;
      const batchCount = batchPerTask.get(p.id)?.[t.id] || 0;
      return baseCount + batchCount;
    });
    const mean = cumCounts.reduce((acc, v) => acc + v, 0) / cumCounts.length;
    for (const c of cumCounts) {
      const diff = c - mean;
      personalTaskBalanceCost += diff * diff * 12;
    }
  }

  // Total technical equity across all active selected people (cumulative total general + current batch)
  let totalEquityCost = 0;
  if (eligiblePeople.length > 1) {
    const effBatchTotals = eligiblePeople.map((p) => {
      const rawTotal = batchTotal.get(p.id) || 0;
      return rawTotal / getCapacityFactor(p);
    });
    const effCumTotals = eligiblePeople.map((p, idx) => {
      const baseTotal = baselineMap.get(p.id)?.totalTech || 0;
      return baseTotal + effBatchTotals[idx];
    });
    const minBatchTotal = Math.min(...effBatchTotals);
    const minCumTotal = Math.min(...effCumTotals);

    for (let i = 0; i < eligiblePeople.length; i++) {
      const btg = effBatchTotals[i] - minBatchTotal;
      const ctg = effCumTotals[i] - minCumTotal;
      totalEquityCost += ctg * 26 + ctg * ctg * 10 + btg * 12 + btg * btg * 4;
    }
  }

  return Number(
    (
      unassignedPenalty +
      taskEquityCost +
      personalTaskBalanceCost +
      totalEquityCost +
      rotationAndRestPenalty
    ).toFixed(4)
  );
}

function buildSlotStateExcludingCell(
  targetDateIndex: number,
  targetTaskId: string,
  targetDate: string,
  grid: GridCell[][],
  people: TeamPerson[],
  tasks: TaskDefinition[],
  baselineMap: Map<string, BaselineEntry>
): Map<string, RunningPersonState> {
  const state = new Map<string, RunningPersonState>();

  for (const p of people) {
    const base = baselineMap.get(p.id);
    const perTask: Record<string, number> = {};
    const batchPerTask: Record<string, number> = {};
    for (const t of tasks) {
      perTask[t.id] = base?.perTask[t.id] || 0;
      batchPerTask[t.id] = 0;
    }

    const priorBase = (base?.techEvents || []).filter((ev) => ev.date < targetDate);
    const lastBase = priorBase.length > 0 ? priorBase[priorBase.length - 1] : null;

    state.set(p.id, {
      totalTech: base?.totalTech || 0,
      perTask,
      batchTotal: 0,
      batchPerTask,
      lastTechDate: lastBase?.date || null,
      lastTaskId: lastBase?.taskId || null,
      lastMeetingIndex: null,
    });
  }

  // Count ALL other assignments across the entire schedule (past & future dates!)
  for (let dIdx = 0; dIdx < grid.length; dIdx++) {
    for (const cell of grid[dIdx]) {
      if (dIdx === targetDateIndex && cell.taskId === targetTaskId) continue;
      if (!cell.personId) continue;
      const st = state.get(cell.personId);
      if (!st) continue;

      st.totalTech += 1;
      st.perTask[cell.taskId] = (st.perTask[cell.taskId] || 0) + 1;
      st.batchTotal += 1;
      st.batchPerTask[cell.taskId] = (st.batchPerTask[cell.taskId] || 0) + 1;

      if (dIdx < targetDateIndex) {
        if (!st.lastTechDate || cell.date >= st.lastTechDate) {
          st.lastTechDate = cell.date;
          st.lastTaskId = cell.taskId;
        }
        st.lastMeetingIndex = dIdx;
      }
    }
  }

  return state;
}

export function generateScheduleProposal(input: GenerateScheduleInput): GeneratedSlotResult[] {
  const sortedDates = [...input.dates].sort((a, b) => a.localeCompare(b));
  const targetDatesSet = new Set(sortedDates);
  const eligiblePeople = input.people.filter((p) => input.enabledPersonIds.includes(p.id));
  const peopleById = new Map(input.people.map((p) => [p.id, p]));
  const meetingByDate = new Map(input.existingMeetings.map((m) => [m.date, m]));
  const baselineMap = buildBaselineMap(
    input.people,
    input.historicalBaselineMeetings || input.existingMeetings,
    targetDatesSet,
    input.tasks
  );
  const preservedList = input.preservedSlots || [];
  const runningState = createInitialRunningState(
    input.people,
    baselineMap,
    input.tasks,
    sortedDates[0],
    preservedList
  );

  const preservedMap = new Map<string, ScheduleDraftSlot>();
  for (const s of preservedList) {
    preservedMap.set(`${s.date}::${s.taskId}`, s);
  }

  const additionalsByDate = new Map<string, Set<string>>();
  for (const date of sortedDates) {
    const adds = meetingByDate.get(date)?.additionalAssignments || [];
    additionalsByDate.set(date, new Set(adds.map((a) => a.personId)));
  }

  const grid: GridCell[][] = [];

  // Pass 1: Chronological constructive matching with pre-counted locked/manual slots
  sortedDates.forEach((date, meetingIndex) => {
    const additionalSet = additionalsByDate.get(date) || new Set<string>();
    const sameDayAssigned = new Set<string>();

    for (const task of input.tasks) {
      const preserved = preservedMap.get(`${date}::${task.id}`);
      if (preserved && (preserved.locked || preserved.manualOverride) && preserved.personId) {
        sameDayAssigned.add(preserved.personId);
        const st = runningState.get(preserved.personId);
        if (st) {
          // Counts were already pre-added in createInitialRunningState; only update recency trackers
          st.lastTechDate = date;
          st.lastTaskId = task.id;
          st.lastMeetingIndex = meetingIndex;
        }
      }
    }

    const unlockedTasks: TaskDefinition[] = [];
    const candidatesByTaskId = new Map<string, CandidateEvaluation[]>();

    for (const task of input.tasks) {
      const preserved = preservedMap.get(`${date}::${task.id}`);
      if (preserved && (preserved.locked || preserved.manualOverride)) continue;

      unlockedTasks.push(task);
      const candidates = evaluateCandidatesForSlot(
        date,
        meetingIndex,
        task,
        input.tasks,
        eligiblePeople,
        sameDayAssigned,
        additionalSet,
        runningState
      );
      candidatesByTaskId.set(task.id, candidates);
    }

    const optimalChoices = pickOptimalTaskMatchingForDate(unlockedTasks, candidatesByTaskId);
    const row: GridCell[] = [];

    input.tasks.forEach((task, tIdx) => {
      const preserved = preservedMap.get(`${date}::${task.id}`);
      if (preserved && (preserved.locked || preserved.manualOverride)) {
        const person = preserved.personId ? peopleById.get(preserved.personId) : null;
        row.push({
          date,
          dateIndex: meetingIndex,
          taskId: task.id,
          taskIndex: tIdx,
          personId: preserved.personId,
          locked: preserved.locked,
          manualOverride: preserved.manualOverride,
          reason:
            preserved.reason ||
            (person ? `Asignación fijada manualmente (${person.name})` : 'Celda bloqueada sin integrante'),
        });
        return;
      }

      const winner = optimalChoices.get(task.id) || null;
      if (winner) {
        sameDayAssigned.add(winner.personId);
        const st = runningState.get(winner.personId);
        if (st) {
          st.totalTech += 1;
          st.perTask[task.id] = (st.perTask[task.id] || 0) + 1;
          st.batchTotal += 1;
          st.batchPerTask[task.id] = (st.batchPerTask[task.id] || 0) + 1;
          st.lastTechDate = date;
          st.lastTaskId = task.id;
          st.lastMeetingIndex = meetingIndex;
        }
      }

      row.push({
        date,
        dateIndex: meetingIndex,
        taskId: task.id,
        taskIndex: tIdx,
        personId: winner?.personId || null,
        locked: false,
        manualOverride: false,
        reason: '',
      });
    });

    grid.push(row);
  });

  // Pass 2: Global lookahead rebalancing across the entire schedule
  // Ensures tasks assigned later in the schedule (whether unlocked or locked) rebalance earlier dates.
  let currentCost = computeGlobalScheduleCost(
    grid,
    sortedDates,
    input.tasks,
    eligiblePeople,
    baselineMap
  );

  const maxPasses = 24;
  for (let pass = 0; pass < maxPasses; pass++) {
    let improved = false;

    // 2a. Try single-slot reassignments
    for (let dIdx = 0; dIdx < grid.length; dIdx++) {
      const date = sortedDates[dIdx];
      const additionalSet = additionalsByDate.get(date) || new Set<string>();
      const row = grid[dIdx];

      for (let tIdx = 0; tIdx < row.length; tIdx++) {
        const cell = row[tIdx];
        if (cell.locked || cell.manualOverride) continue;

        const sameDayOthers = new Set<string>();
        for (let k = 0; k < row.length; k++) {
          if (k !== tIdx && row[k].personId) {
            sameDayOthers.add(row[k].personId!);
          }
        }

        const origPersonId = cell.personId;
        let bestPersonId = origPersonId;
        let bestCost = currentCost;

        for (const candidate of eligiblePeople) {
          if (candidate.id === origPersonId) continue;
          if (
            !isPersonEligibleOnSlot(
              candidate,
              date,
              cell.taskId,
              sameDayOthers,
              additionalSet
            )
          ) {
            continue;
          }

          cell.personId = candidate.id;
          const nextCost = computeGlobalScheduleCost(
            grid,
            sortedDates,
            input.tasks,
            eligiblePeople,
            baselineMap
          );
          if (nextCost < bestCost - 1e-4) {
            bestCost = nextCost;
            bestPersonId = candidate.id;
          }
        }

        if (bestPersonId !== origPersonId) {
          cell.personId = bestPersonId;
          currentCost = bestCost;
          improved = true;
        } else {
          cell.personId = origPersonId;
        }
      }
    }

    // 2b. Try same-date swaps (e.g. Video <-> Audio on the same meeting)
    for (let dIdx = 0; dIdx < grid.length; dIdx++) {
      const row = grid[dIdx];
      for (let i = 0; i < row.length; i++) {
        if (row[i].locked || row[i].manualOverride || !row[i].personId) continue;
        for (let j = i + 1; j < row.length; j++) {
          if (row[j].locked || row[j].manualOverride || !row[j].personId) continue;

          const p1 = peopleById.get(row[i].personId!);
          const p2 = peopleById.get(row[j].personId!);
          if (!p1 || !p2) continue;
          if (!p1.enabledTaskIds.includes(row[j].taskId)) continue;
          if (!p2.enabledTaskIds.includes(row[i].taskId)) continue;

          const orig1 = row[i].personId;
          const orig2 = row[j].personId;
          row[i].personId = orig2;
          row[j].personId = orig1;

          const nextCost = computeGlobalScheduleCost(
            grid,
            sortedDates,
            input.tasks,
            eligiblePeople,
            baselineMap
          );
          if (nextCost < currentCost - 1e-4) {
            currentCost = nextCost;
            improved = true;
          } else {
            row[i].personId = orig1;
            row[j].personId = orig2;
          }
        }
      }
    }

    // 2c. Try cross-date swaps between two unlocked slots
    const unlockedCells: GridCell[] = [];
    for (const row of grid) {
      for (const c of row) {
        if (!c.locked && !c.manualOverride && c.personId) {
          unlockedCells.push(c);
        }
      }
    }

    for (let a = 0; a < unlockedCells.length; a++) {
      for (let b = a + 1; b < unlockedCells.length; b++) {
        const c1 = unlockedCells[a];
        const c2 = unlockedCells[b];
        if (c1.dateIndex === c2.dateIndex) continue;
        if (!c1.personId || !c2.personId || c1.personId === c2.personId) continue;

        const p1 = peopleById.get(c1.personId);
        const p2 = peopleById.get(c2.personId);
        if (!p1 || !p2) continue;

        const sameDay1 = new Set(
          grid[c1.dateIndex]
            .filter((x) => x.taskId !== c1.taskId && x.personId)
            .map((x) => x.personId!)
        );
        const sameDay2 = new Set(
          grid[c2.dateIndex]
            .filter((x) => x.taskId !== c2.taskId && x.personId)
            .map((x) => x.personId!)
        );
        const add1 = additionalsByDate.get(c1.date) || new Set<string>();
        const add2 = additionalsByDate.get(c2.date) || new Set<string>();

        if (!isPersonEligibleOnSlot(p2, c1.date, c1.taskId, sameDay1, add1)) continue;
        if (!isPersonEligibleOnSlot(p1, c2.date, c2.taskId, sameDay2, add2)) continue;

        const orig1 = c1.personId;
        const orig2 = c2.personId;
        c1.personId = orig2;
        c2.personId = orig1;

        const nextCost = computeGlobalScheduleCost(
          grid,
          sortedDates,
          input.tasks,
          eligiblePeople,
          baselineMap
        );
        if (nextCost < currentCost - 1e-4) {
          currentCost = nextCost;
          improved = true;
        } else {
          c1.personId = orig1;
          c2.personId = orig2;
        }
      }
    }

    if (!improved) break;
  }

  // Final pass: Emit results with full schedule-aware candidate rankings and reasons
  const results: GeneratedSlotResult[] = [];
  for (let dIdx = 0; dIdx < grid.length; dIdx++) {
    const row = grid[dIdx];
    const date = sortedDates[dIdx];
    const additionalSet = additionalsByDate.get(date) || new Set<string>();

    for (let tIdx = 0; tIdx < row.length; tIdx++) {
      const cell = row[tIdx];
      const task = input.tasks[tIdx];
      const sameDayOthers = new Set(
        row.filter((x) => x.taskId !== cell.taskId && x.personId).map((x) => x.personId!)
      );

      const slotState = buildSlotStateExcludingCell(
        dIdx,
        cell.taskId,
        date,
        grid,
        input.people,
        input.tasks,
        baselineMap
      );

      const candidates = evaluateCandidatesForSlot(
        date,
        dIdx,
        task,
        input.tasks,
        eligiblePeople,
        sameDayOthers,
        additionalSet,
        slotState
      );

      if (cell.locked || cell.manualOverride) {
        results.push({
          date,
          taskId: cell.taskId,
          personId: cell.personId,
          locked: cell.locked,
          manualOverride: cell.manualOverride,
          reason: cell.reason,
          conflict: !cell.personId,
          candidates: candidates.slice(0, 5),
        });
        continue;
      }

      if (!cell.personId) {
        results.push({
          date,
          taskId: cell.taskId,
          personId: null,
          locked: false,
          manualOverride: false,
          reason:
            'Sin candidatos libres: los integrantes habilitados tienen asignación extra ese día, están inactivos o no disponibles.',
          conflict: true,
          candidates: [],
        });
        continue;
      }

      const chosenCandidate =
        candidates.find((c) => c.personId === cell.personId) || candidates[0];
      const chosenPerson = peopleById.get(cell.personId);

      results.push({
        date,
        taskId: cell.taskId,
        personId: cell.personId,
        locked: false,
        manualOverride: false,
        reason: chosenCandidate
          ? buildSelectionReason(chosenCandidate, candidates, task.name, chosenPerson)
          : 'Asignado para equilibrar la carga del cronograma.',
        conflict: false,
        candidates: candidates.slice(0, 5),
      });
    }
  }

  return results;
}

export function regenerateSingleSlot(
  targetDate: string,
  targetTaskId: string,
  currentSlots: GeneratedSlotResult[],
  input: Omit<GenerateScheduleInput, 'preservedSlots'>
): GeneratedSlotResult[] {
  const currentCell = currentSlots.find(
    (s) => s.date === targetDate && s.taskId === targetTaskId
  );

  const preservedSlots: ScheduleDraftSlot[] = currentSlots
    .filter((s) => !(s.date === targetDate && s.taskId === targetTaskId))
    .map((s) => ({
      date: s.date,
      taskId: s.taskId,
      personId: s.personId,
      locked: true,
      manualOverride: s.manualOverride,
      reason: s.reason,
    }));

  const regenerated = generateScheduleProposal({
    ...input,
    preservedSlots,
  });

  const lockByKey = new Map(
    currentSlots.map((s) => [
      `${s.date}::${s.taskId}`,
      { locked: s.locked, manualOverride: s.manualOverride },
    ])
  );

  return regenerated.map((slot) => {
    if (slot.date === targetDate && slot.taskId === targetTaskId) {
      if (
        currentCell?.personId &&
        slot.personId === currentCell.personId &&
        slot.candidates.length > 1
      ) {
        const alt = slot.candidates.find((c) => c.personId !== currentCell.personId);
        if (alt) {
          const taskName =
            input.tasks.find((t) => t.id === targetTaskId)?.name || targetTaskId;
          const altPerson = input.people.find((p) => p.id === alt.personId);
          return {
            ...slot,
            personId: alt.personId,
            locked: false,
            manualOverride: false,
            reason: `${buildSelectionReason(alt, slot.candidates, taskName, altPerson)} (alternativa sugerida al regenerar)`,
          };
        }
      }
      return { ...slot, locked: false, manualOverride: false };
    }
    const orig = lockByKey.get(`${slot.date}::${slot.taskId}`);
    return orig ? { ...slot, locked: orig.locked, manualOverride: orig.manualOverride } : slot;
  });
}
