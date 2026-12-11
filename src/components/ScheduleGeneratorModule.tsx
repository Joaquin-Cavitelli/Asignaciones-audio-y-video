import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  Lock,
  RefreshCw,
  Save,
  ShieldAlert,
  Sparkles,
  Unlock,
  UserCheck,
  X,
} from 'lucide-react';
import {
  addDaysIso,
  computeMeetingDatesInRange,
  formatDayMonthEs,
  formatFullDateEs,
  formatWeekdayEs,
  getTodayIso,
} from '../lib/dateUtils';
import { saveBatchMeetings } from '../lib/firestoreService';
import {
  computePersonStatsMap,
  generateScheduleProposal,
  normalizeWorkloadPercent,
  regenerateSingleSlot,
} from '../lib/scheduler';
import type {
  GeneralSettings,
  GeneratedSlotResult,
  MeetingException,
  MeetingRecord,
  TaskDefinition,
  TeamPerson,
} from '../types';

interface ScheduleGeneratorModuleProps {
  settings: GeneralSettings | null;
  exceptions: MeetingException[];
  tasks: TaskDefinition[];
  people: TeamPerson[];
  meetings: MeetingRecord[];
  historicalMeetings?: MeetingRecord[];
  isAdmin: boolean;
  actorEmail: string;
  onSuccessNavigate: () => void;
}

export const ScheduleGeneratorModule: React.FC<ScheduleGeneratorModuleProps> = ({
  settings,
  exceptions,
  tasks,
  people,
  meetings,
  historicalMeetings,
  isAdmin,
  actorEmail,
  onSuccessNavigate,
}) => {
  const today = getTodayIso();
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(addDaysIso(today, 30));

  const activeTasks = useMemo(
    () => tasks.filter((t) => t.active).sort((a, b) => a.order - b.order),
    [tasks]
  );

  const [excludedDates, setExcludedDates] = useState<Set<string>>(new Set());
  const [draftSlots, setDraftSlots] = useState<GeneratedSlotResult[]>([]);
  const [inspectedSlot, setInspectedSlot] = useState<GeneratedSlotResult | null>(null);
  const [editingSlotRef, setEditingSlotRef] = useState<{
    date: string;
    taskId: string;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const selectedTasks = activeTasks;
  const selectedTaskIds = useMemo(
    () => activeTasks.map((t) => t.id),
    [activeTasks]
  );
  const enabledPersonIds = useMemo(
    () => people.filter((p) => p.active).map((p) => p.id),
    [people]
  );

  const habitualDays = settings?.habitualDays || [4, 6];

  const candidateMeetings = useMemo(
    () => computeMeetingDatesInRange(startDate, endDate, habitualDays, exceptions),
    [startDate, endDate, habitualDays, exceptions]
  );

  const includedMeetings = useMemo(
    () => candidateMeetings.filter((m) => !excludedDates.has(m.date)),
    [candidateMeetings, excludedDates]
  );

  const pastIncludedCount = useMemo(
    () => includedMeetings.filter((m) => m.date < today).length,
    [includedMeetings, today]
  );

  const peopleById = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const meetingByDate = useMemo(() => new Map(meetings.map((m) => [m.date, m])), [meetings]);
  const activeModalSlot = useMemo(() => {
    if (!editingSlotRef) return null;
    return (
      draftSlots.find(
        (s) => s.date === editingSlotRef.date && s.taskId === editingSlotRef.taskId
      ) || null
    );
  }, [editingSlotRef, draftSlots]);
  const baselineSourceMeetings = historicalMeetings || meetings;

  const targetDateSetForBaseline = useMemo(() => {
    const dates =
      draftSlots.length > 0
        ? draftSlots.map((s) => s.date)
        : includedMeetings.map((m) => m.date);
    return new Set(dates);
  }, [draftSlots, includedMeetings]);

  const baselineStats = useMemo(() => {
    const filteredBaseline = baselineSourceMeetings.filter(
      (m) => !targetDateSetForBaseline.has(m.date)
    );
    return computePersonStatsMap(people, filteredBaseline, tasks);
  }, [people, baselineSourceMeetings, targetDateSetForBaseline, tasks]);

  // Live equity analysis on current draft
  const equityAnalysis = useMemo(() => {
    const draftCounts = new Map<string, number>();
    const draftPerTask = new Map<string, Record<string, number>>();
    for (const p of people) {
      draftCounts.set(p.id, 0);
      draftPerTask.set(p.id, {});
    }
    let unassignedCount = 0;
    let sameDayConflicts = 0;
    let additionalOverlapCount = 0;

    const byDate = new Map<string, GeneratedSlotResult[]>();
    for (const s of draftSlots) {
      const list = byDate.get(s.date) || [];
      list.push(s);
      byDate.set(s.date, list);
      if (s.personId) {
        draftCounts.set(s.personId, (draftCounts.get(s.personId) || 0) + 1);
        const perTaskMap = draftPerTask.get(s.personId) || {};
        perTaskMap[s.taskId] = (perTaskMap[s.taskId] || 0) + 1;
        draftPerTask.set(s.personId, perTaskMap);

        const existingM = meetingByDate.get(s.date);
        if (existingM?.additionalAssignments.some((a) => a.personId === s.personId)) {
          additionalOverlapCount += 1;
        }
      } else {
        unassignedCount += 1;
      }
    }

    for (const slots of byDate.values()) {
      const seen = new Set<string>();
      for (const s of slots) {
        if (!s.personId) continue;
        if (seen.has(s.personId)) sameDayConflicts += 1;
        seen.add(s.personId);
      }
    }

    const activeSelectedPeople = people.filter((p) => enabledPersonIds.includes(p.id));
    const counts = activeSelectedPeople.map((p) => draftCounts.get(p.id) || 0);
    const min = counts.length ? Math.min(...counts) : 0;
    const max = counts.length ? Math.max(...counts) : 0;

    const taskRanges = selectedTasks.map((t) => {
      const eligibleForTask = activeSelectedPeople.filter((p) =>
        p.enabledTaskIds.includes(t.id)
      );
      const taskCounts = eligibleForTask.map(
        (p) => draftPerTask.get(p.id)?.[t.id] || 0
      );
      return {
        taskId: t.id,
        taskName: t.name,
        min: taskCounts.length ? Math.min(...taskCounts) : 0,
        max: taskCounts.length ? Math.max(...taskCounts) : 0,
      };
    });

    return {
      draftCounts,
      draftPerTask,
      taskRanges,
      unassignedCount,
      sameDayConflicts,
      additionalOverlapCount,
      spread: max - min,
      min,
      max,
    };
  }, [draftSlots, people, enabledPersonIds, meetingByDate, selectedTasks]);

  if (!isAdmin) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center max-w-xl mx-auto">
        <ShieldAlert className="w-10 h-10 text-slate-400 mx-auto mb-3" />
        <h2 className="text-lg font-bold text-slate-900">Acceso restringido a Administrador</h2>
        <p className="text-sm text-slate-600 mt-2">
          Inicia sesión como administrador para generar y confirmar nuevos cronogramas inteligentes.
        </p>
      </div>
    );
  }

  const handleGenerate = (preserveLocked: boolean) => {
    setErrorMsg(null);
    setSuccessMsg(null);

    if (includedMeetings.length === 0) {
      setErrorMsg('No hay fechas de reunión seleccionadas en ese rango.');
      return;
    }
    if (selectedTasks.length === 0) {
      setErrorMsg('No hay tareas técnicas activas. Actívalas desde Configuración.');
      return;
    }
    if (enabledPersonIds.length === 0) {
      setErrorMsg('No hay integrantes activos. Actívalos desde el módulo Equipo.');
      return;
    }

    const preservedSlots = preserveLocked
      ? draftSlots
          .filter((s) => s.locked || s.manualOverride)
          .map((s) => ({
            date: s.date,
            taskId: s.taskId,
            personId: s.personId,
            locked: s.locked,
            manualOverride: s.manualOverride,
            reason: s.reason,
          }))
      : undefined;

    const generated = generateScheduleProposal({
      dates: includedMeetings.map((m) => m.date),
      tasks: selectedTasks,
      people,
      enabledPersonIds,
      existingMeetings: meetings,
      historicalBaselineMeetings: baselineSourceMeetings,
      preservedSlots,
    });

    setDraftSlots(generated);
  };

  const handleRegenerateCell = (date: string, taskId: string) => {
    const next = regenerateSingleSlot(date, taskId, draftSlots, {
      dates: includedMeetings.map((m) => m.date),
      tasks: selectedTasks,
      people,
      enabledPersonIds,
      existingMeetings: meetings,
      historicalBaselineMeetings: baselineSourceMeetings,
    });
    setDraftSlots(next);
  };

  const handleManualCellChange = (date: string, taskId: string, personId: string | null) => {
    const person = personId ? peopleById.get(personId) : null;
    setDraftSlots((prev) =>
      prev.map((s) => {
        if (s.date !== date || s.taskId !== taskId) return s;
        return {
          ...s,
          personId,
          locked: true,
          manualOverride: true,
          conflict: !personId,
          reason: person
            ? `Modificado manualmente (${person.name}) — bloqueado ante regeneración`
            : 'Sin asignar manualmente',
        };
      })
    );
  };

  const handleToggleLock = (date: string, taskId: string) => {
    setDraftSlots((prev) =>
      prev.map((s) =>
        s.date === date && s.taskId === taskId ? { ...s, locked: !s.locked } : s
      )
    );
  };

  const handleConfirmSave = async () => {
    if (draftSlots.length === 0 || saving) return;
    setSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const targetInfoMap = new Map(includedMeetings.map((m) => [m.date, m]));
      const slotsByDate = new Map<string, GeneratedSlotResult[]>();
      for (const s of draftSlots) {
        const arr = slotsByDate.get(s.date) || [];
        arr.push(s);
        slotsByDate.set(s.date, arr);
      }

      const batchItems = Array.from(slotsByDate.entries()).map(([date, slots]) => {
        const existing = meetingByDate.get(date);
        const info = targetInfoMap.get(date);

        // Preserve any assignments for tasks not in this generation batch
        const preservedOtherTasks = (existing?.assignments || []).filter(
          (a) => !selectedTaskIds.includes(a.taskId)
        );

        const newAssignments = [
          ...preservedOtherTasks,
          ...slots.map((s) => ({
            taskId: s.taskId,
            personId: s.personId,
            locked: s.locked,
            manualOverride: s.manualOverride,
            reason: s.reason,
          })),
        ];

        return {
          meeting: {
            id: date,
            date,
            title: existing?.title || info?.title || '',
            isSpecial: existing?.isSpecial || info?.isSpecial || false,
            assignments: newAssignments,
            additionalAssignments: existing?.additionalAssignments || [],
            isPublic: true,
          },
          exists: Boolean(existing),
        };
      });

      await saveBatchMeetings(
        batchItems,
        'schedule_generate',
        `Cronograma generado y confirmado (${batchItems.length} reuniones: ${startDate} a ${endDate}).`,
        actorEmail
      );

      setSuccessMsg(
        `Cronograma confirmado: ${batchItems.length} reuniones guardadas sin alterar fechas históricas.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al guardar cronograma.');
    } finally {
      setSaving(false);
    }
  };

  const toggleDateInclusion = (date: string) => {
    setExcludedDates((prev) => {
      const next = new Set(prev);
      if (next.has(date)) next.delete(date);
      else next.add(date);
      return next;
    });
  };

  const draftDates = useMemo(
    () => Array.from(new Set(draftSlots.map((s) => s.date))).sort(),
    [draftSlots]
  );

  const pastDraftCount = useMemo(
    () => draftDates.filter((d) => d < today).length,
    [draftDates, today]
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Generador Inteligente de Cronogramas
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          Equilibra la propuesta según el total de tareas técnicas de cada integrante (sin sumar su cantidad total de asignaciones extras) y evita cruces en el mismo día.
        </p>
      </div>

      {/* Configuration Panel */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-5">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Fecha inicial
            </label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm tabular-nums"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Fecha final
            </label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm tabular-nums"
            />
          </div>

          <div className="flex items-end">
            <button
              type="button"
              onClick={() => handleGenerate(false)}
              className="w-full h-10 px-4 rounded-xl bg-slate-900 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <Sparkles className="w-4 h-4" />
              Generar propuesta
            </button>
          </div>
        </div>

        {/* Dates in Range */}
        <div className="pt-3 border-t border-slate-100 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-700">
              Fechas de reunión incluidas ({includedMeetings.length} de {candidateMeetings.length})
              {pastIncludedCount > 0 && (
                <span className="text-amber-700 font-medium">
                  {' '}
                  · Incluye {pastIncludedCount}{' '}
                  {pastIncludedCount === 1 ? 'fecha que ya pasó' : 'fechas que ya pasaron'}
                </span>
              )}
            </span>
            <span className="text-slate-500">Haz clic para incluir o excluir una fecha</span>
          </div>
          {candidateMeetings.length === 0 ? (
            <p className="text-xs text-amber-700">
              No hay reuniones habituales o especiales en el rango seleccionado.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {candidateMeetings.map((m) => {
                const isExcluded = excludedDates.has(m.date);
                const isPast = m.date < today;
                const hasAdditionals =
                  (meetingByDate.get(m.date)?.additionalAssignments.length || 0) > 0;
                return (
                  <button
                    key={m.date}
                    type="button"
                    onClick={() => toggleDateInclusion(m.date)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer tabular-nums ${
                      isExcluded
                        ? 'bg-slate-50 text-slate-400 border-slate-200 line-through'
                        : isPast
                          ? 'bg-amber-50/70 text-slate-800 border-amber-300 hover:border-amber-500'
                          : 'bg-white text-slate-800 border-slate-300 hover:border-slate-500'
                    }`}
                  >
                    {formatWeekdayEs(m.date).slice(0, 3)} {formatDayMonthEs(m.date)}
                    {m.isSpecial ? ` (${m.title})` : ''}
                    {hasAdditionals && !isExcluded ? ' · Extras' : ''}
                    {isPast && (
                      <span className="ml-1.5 text-[10px] font-semibold text-amber-700">
                        · Ya pasó
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-sm text-rose-700 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {successMsg && (
        <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            <span className="font-medium">{successMsg}</span>
          </div>
          <button
            type="button"
            onClick={onSuccessNavigate}
            className="px-4 py-2 rounded-lg bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 cursor-pointer whitespace-nowrap"
          >
            Ir al Cronograma
          </button>
        </div>
      )}

      {/* Proposal Review & Equity */}
      {draftSlots.length > 0 && (
        <div className="space-y-5">
          {/* Action Toolbar */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-4 text-xs">
              <span className="font-bold text-slate-900 text-sm">
                Propuesta lista ({draftDates.length} reuniones)
              </span>
              {pastDraftCount > 0 && (
                <span className="text-amber-700 font-semibold">
                  · {pastDraftCount}{' '}
                  {pastDraftCount === 1 ? 'fecha ya pasó' : 'fechas ya pasaron'}
                </span>
              )}
              {equityAnalysis.unassignedCount > 0 && (
                <span className="text-rose-700 font-semibold">
                  · {equityAnalysis.unassignedCount} sin candidato disponible
                </span>
              )}
              {equityAnalysis.sameDayConflicts > 0 && (
                <span className="text-rose-700 font-semibold">
                  · {equityAnalysis.sameDayConflicts} conflicto(s) el mismo día
                </span>
              )}
              {equityAnalysis.additionalOverlapCount > 0 && (
                <span className="text-amber-700 font-semibold">
                  · {equityAnalysis.additionalOverlapCount} con asignación adicional ese día
                </span>
              )}
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center gap-2 w-full sm:w-auto">
              <button
                type="button"
                onClick={() => handleGenerate(true)}
                className="min-h-[44px] sm:h-10 w-full sm:w-auto justify-center px-3.5 rounded-xl border border-slate-200 bg-white text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-50 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Regenerar no bloqueadas
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleConfirmSave}
                className="min-h-[44px] sm:h-10 w-full sm:w-auto justify-center px-4 rounded-xl bg-slate-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-800 cursor-pointer disabled:opacity-60"
              >
                <Save className="w-3.5 h-3.5" />
                {saving ? 'Guardando...' : 'Confirmar y guardar cronograma'}
              </button>
            </div>
          </div>

          {/* Mobile Proposal Cards (< md) matching Cronograma Final */}
          <div className="md:hidden space-y-3.5">
            {draftDates.map((date) => {
              const additionals = meetingByDate.get(date)?.additionalAssignments || [];
              const dateSlots = draftSlots.filter((s) => s.date === date);
              const gridColsClass =
                selectedTasks.length === 1
                  ? 'grid-cols-1'
                  : selectedTasks.length === 2
                  ? 'grid-cols-2'
                  : 'grid-cols-3';

              const duplicatePeopleOnDate = new Set<string>();
              const seenPeopleOnDate = new Set<string>();
              for (const s of dateSlots) {
                if (!s.personId) continue;
                if (seenPeopleOnDate.has(s.personId)) duplicatePeopleOnDate.add(s.personId);
                seenPeopleOnDate.add(s.personId);
              }
              const addOverlapPeopleOnDate = new Set<string>();
              for (const s of dateSlots) {
                if (s.personId && additionals.some((a) => a.personId === s.personId)) {
                  addOverlapPeopleOnDate.add(s.personId);
                }
              }

              return (
                <article
                  key={date}
                  className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3.5 shadow-xs transition-all"
                >
                  <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
                    <div className="text-base font-bold text-slate-900">
                      {formatWeekdayEs(date)}{' '}
                      <span className="text-slate-500 font-medium text-sm tabular-nums uppercase ml-1">
                        · {formatDayMonthEs(date)}
                      </span>
                    </div>
                    {date < today && (
                      <span className="text-xs font-semibold text-amber-700 shrink-0">
                        Ya pasó
                      </span>
                    )}
                  </div>

                  {/* Technical Tasks Grid (matching ScheduleBoard) */}
                  <div className={`grid ${gridColsClass} gap-2`}>
                    {selectedTasks.map((task) => {
                      const slot = dateSlots.find((s) => s.taskId === task.id);
                      if (!slot) return null;
                      const person = slot.personId ? peopleById.get(slot.personId) : null;
                      const hasDuplicate = Boolean(
                        slot.personId && duplicatePeopleOnDate.has(slot.personId)
                      );
                      const hasAddOverlap = Boolean(
                        slot.personId && addOverlapPeopleOnDate.has(slot.personId)
                      );

                      return (
                        <div key={task.id} className="space-y-1 min-w-0">
                          <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 text-center truncate">
                            {task.name}
                          </div>
                          {person ? (
                            <button
                              type="button"
                              onClick={() =>
                                setEditingSlotRef({ date, taskId: task.id })
                              }
                              style={{ backgroundColor: person.color }}
                              className={`w-full min-h-[44px] px-2 py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1 text-center text-white shadow-xs cursor-pointer active:scale-[0.98] transition-transform ${
                                hasDuplicate
                                  ? 'ring-2 ring-rose-500 ring-offset-1'
                                  : hasAddOverlap
                                  ? 'ring-2 ring-amber-400 ring-offset-1'
                                  : ''
                              }`}
                            >
                              <span className="truncate">{person.name}</span>
                              {slot.locked && (
                                <Lock className="w-3 h-3 opacity-80 shrink-0" />
                              )}
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                setEditingSlotRef({ date, taskId: task.id })
                              }
                              className="w-full min-h-[44px] px-2 py-2 rounded-xl border border-dashed border-amber-300 bg-amber-50 text-amber-800 text-[11px] font-semibold cursor-pointer active:scale-[0.98] transition-transform"
                            >
                              Sin asignar
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {(duplicatePeopleOnDate.size > 0 ||
                    addOverlapPeopleOnDate.size > 0 ||
                    dateSlots.some((s) => !s.personId)) && (
                    <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] font-medium">
                      {duplicatePeopleOnDate.size > 0 && (
                        <span className="text-rose-600">Doble tarea ese día</span>
                      )}
                      {addOverlapPeopleOnDate.size > 0 && (
                        <span className="text-amber-700">Con asignación adicional</span>
                      )}
                      {dateSlots.some((s) => !s.personId) && (
                        <span className="text-rose-600">Falta asignar integrante</span>
                      )}
                    </div>
                  )}

                  {/* Additional Assignments */}
                  {additionals.length > 0 && (
                    <div className="pt-2.5 border-t border-slate-100 space-y-1.5">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        Asignaciones adicionales
                      </div>
                      <div className="space-y-1">
                        {additionals.map((a) => (
                          <div key={a.id} className="flex items-start gap-2 text-xs">
                            <UserCheck className="w-3.5 h-3.5 shrink-0 mt-0.5 text-slate-400" />
                            <div>
                              <span className="font-semibold text-slate-800">
                                {a.personName}
                              </span>
                              <span className="text-slate-400 mx-1">:</span>
                              <span className="text-slate-600">{a.assignmentType}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>

          {/* Interactive Proposal Table (Desktop >= md) */}
          <div className="hidden md:block bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <th className="py-3 px-4 w-36">Fecha</th>
                    {selectedTasks.map((t) => (
                      <th key={t.id} className="py-3 px-3 text-center min-w-[180px]">
                        {t.name}
                      </th>
                    ))}
                    <th className="py-3 px-4 min-w-[200px]">Asignaciones extras</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {draftDates.map((date) => {
                    const additionals = meetingByDate.get(date)?.additionalAssignments || [];
                    const dateSlots = draftSlots.filter((s) => s.date === date);

                    return (
                      <tr key={date} className="align-top">
                        <td className="py-3.5 px-4 border-r border-slate-100">
                          <div className="text-sm font-bold text-slate-900">
                            {formatWeekdayEs(date)}
                          </div>
                          <div className="text-xs text-slate-500 tabular-nums uppercase">
                            {formatDayMonthEs(date)}
                          </div>
                          {date < today && (
                            <span className="mt-1 inline-block text-[10px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded">
                              Ya pasó
                            </span>
                          )}
                        </td>

                        {selectedTasks.map((task) => {
                          const slot = dateSlots.find((s) => s.taskId === task.id);
                          if (!slot) return <td key={task.id} />;
                          const person = slot.personId ? peopleById.get(slot.personId) : null;
                          const hasDuplicateSameDay =
                            slot.personId &&
                            dateSlots.filter((s) => s.personId === slot.personId).length > 1;
                          const hasAddSameDay =
                            slot.personId &&
                            additionals.some((a) => a.personId === slot.personId);

                          return (
                            <td
                              key={task.id}
                              className="py-3 px-2.5 border-r border-dashed border-slate-100"
                            >
                              <div className="space-y-1.5">
                                <div className="flex items-center gap-1">
                                  <select
                                    value={slot.personId || ''}
                                    onChange={(e) =>
                                      handleManualCellChange(
                                        date,
                                        task.id,
                                        e.target.value || null
                                      )
                                    }
                                    style={
                                      person
                                        ? { backgroundColor: person.color, color: '#ffffff' }
                                        : undefined
                                    }
                                    className={`flex-1 h-9 px-2.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                                      person
                                        ? 'border-transparent'
                                        : 'border-amber-300 bg-amber-50 text-amber-900'
                                    }`}
                                  >
                                    <option value="" className="text-slate-900 bg-white">
                                      -- Sin asignar --
                                    </option>
                                    {people.map((p) => {
                                      const addOnDay = additionals.some(
                                        (a) => a.personId === p.id
                                      );
                                      const unavail = p.unavailableDates.includes(date);
                                      return (
                                        <option
                                          key={p.id}
                                          value={p.id}
                                          className="text-slate-900 bg-white"
                                        >
                                          {p.name}
                                          {addOnDay ? ' (Tiene asignación)' : ''}
                                          {unavail ? ' (No disp.)' : ''}
                                        </option>
                                      );
                                    })}
                                  </select>

                                  <button
                                    type="button"
                                    onClick={() => handleToggleLock(date, task.id)}
                                    title={slot.locked ? 'Desbloquear' : 'Bloquear'}
                                    className={`h-9 w-8 rounded-lg border flex items-center justify-center shrink-0 cursor-pointer ${
                                      slot.locked
                                        ? 'bg-slate-900 text-white border-slate-900'
                                        : 'bg-white text-slate-400 border-slate-200 hover:text-slate-700'
                                    }`}
                                  >
                                    {slot.locked ? (
                                      <Lock className="w-3.5 h-3.5" />
                                    ) : (
                                      <Unlock className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                </div>

                                <div className="flex items-center justify-between text-[11px] px-0.5">
                                  <button
                                    type="button"
                                    onClick={() => handleRegenerateCell(date, task.id)}
                                    className="text-slate-500 hover:text-slate-900 inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <RefreshCw className="w-3 h-3" />
                                    Regenerar
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setInspectedSlot(slot)}
                                    className="text-slate-500 hover:text-slate-900 inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <Info className="w-3 h-3" />
                                    Motivo
                                  </button>
                                </div>

                                {hasDuplicateSameDay && (
                                  <div className="text-[11px] text-rose-600 font-medium">
                                    Doble tarea ese día
                                  </div>
                                )}
                                {hasAddSameDay && (
                                  <div className="text-[11px] text-amber-700 font-medium">
                                    Con asignación adicional
                                  </div>
                                )}
                                {!slot.personId && (
                                  <div className="text-[11px] text-rose-600 font-medium">
                                    Sin disponibilidad
                                  </div>
                                )}
                              </div>
                            </td>
                          );
                        })}

                        <td className="py-3.5 px-4 text-xs text-slate-600 space-y-1">
                          {additionals.length > 0 ? (
                            additionals.map((a) => (
                              <div key={a.id}>
                                <span className="font-semibold text-slate-800">
                                  {a.personName}:
                                </span>{' '}
                                {a.assignmentType}
                              </div>
                            ))
                          ) : (
                            <span className="text-slate-400">Ninguna</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Equity Verification Panel */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Verificación de equidad de la propuesta
                </h3>
                <p className="text-xs text-slate-500">
                  Equidad calculada únicamente sobre el total de tareas técnicas (no se contabiliza el total de asignaciones extras).
                </p>
              </div>
              <div className="text-xs font-semibold text-slate-700 tabular-nums space-y-0.5 lg:text-right">
                <div>
                  Rango total en este período: {equityAnalysis.min} – {equityAnalysis.max} tareas (diferencia{' '}
                  {equityAnalysis.spread})
                </div>
                {equityAnalysis.taskRanges.length > 0 && (
                  <div className="text-[11px] font-medium text-slate-500">
                    Por tarea:{' '}
                    {equityAnalysis.taskRanges
                      .map((tr) => `${tr.taskName}: ${tr.min}–${tr.max}`)
                      .join(' · ')}
                  </div>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {people
                .filter((p) => enabledPersonIds.includes(p.id))
                .map((p) => {
                  const base = baselineStats.get(p.id)?.totalTech || 0;
                  const proposed = equityAnalysis.draftCounts.get(p.id) || 0;
                  const perTask = equityAnalysis.draftPerTask.get(p.id) || {};
                  const pct = normalizeWorkloadPercent(p.workloadPercent);
                  return (
                    <div
                      key={p.id}
                      className="p-3.5 rounded-xl border border-slate-200 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className="w-3 h-7 rounded-md shrink-0"
                            style={{ backgroundColor: p.color }}
                          />
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-slate-900 truncate">
                              {p.name}
                            </div>
                            <div className="text-xs text-slate-500 tabular-nums">
                              Téc. previas: {base} · Total téc.: {base + proposed}
                              {pct < 100 && (
                                <span className="text-amber-700 font-semibold ml-1">
                                  · Carga {pct}%
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                        <div className="text-lg font-bold text-slate-900 tabular-nums">
                          +{proposed}
                        </div>
                      </div>
                      <div className="pt-2 border-t border-slate-100 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-600 tabular-nums">
                        {selectedTasks.map((t) => (
                          <span key={t.id}>
                            {t.name}: <strong className="text-slate-900">{perTask[t.id] || 0}</strong>
                          </span>
                        ))}
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>
        </div>
      )}

      {/* Mobile Card Slot Edit & Reason Modal */}
      {activeModalSlot && (() => {
        const slot = activeModalSlot;
        const slotTask = tasks.find((t) => t.id === slot.taskId);
        const slotPerson = slot.personId ? peopleById.get(slot.personId) : null;
        const additionals = meetingByDate.get(slot.date)?.additionalAssignments || [];
        const dateSlots = draftSlots.filter((s) => s.date === slot.date);
        const hasDuplicateSameDay = Boolean(
          slot.personId &&
            dateSlots.filter((s) => s.personId === slot.personId).length > 1
        );
        const hasAddSameDay = Boolean(
          slot.personId && additionals.some((a) => a.personId === slot.personId)
        );

        return (
          <div
            className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
            onClick={() => setEditingSlotRef(null)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Editar asignación de propuesta"
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-lg max-h-[90vh] bg-white border border-slate-200 rounded-t-3xl sm:rounded-2xl shadow-xl flex flex-col overflow-hidden"
            >
              <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3 shrink-0">
                <div className="min-w-0">
                  <h3 className="text-base font-bold text-slate-900">
                    {slotTask?.name || 'Asignación'}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5 capitalize">
                    {formatFullDateEs(slot.date)}
                    {slot.date < today && (
                      <span className="text-amber-700 font-semibold"> · Ya pasó</span>
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingSlotRef(null)}
                  aria-label="Cerrar"
                  className="min-h-[44px] min-w-[44px] -mr-2 -mt-1 flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-5 overflow-y-auto space-y-4">
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                    Integrante asignado
                  </label>
                  <select
                    aria-label={`${slotTask?.name || 'Tarea'} para ${formatFullDateEs(slot.date)}`}
                    value={slot.personId || ''}
                    onChange={(e) =>
                      handleManualCellChange(
                        slot.date,
                        slot.taskId,
                        e.target.value || null
                      )
                    }
                    style={
                      slotPerson
                        ? { backgroundColor: slotPerson.color, color: '#ffffff' }
                        : undefined
                    }
                    className={`min-h-[44px] w-full px-3 rounded-xl text-sm font-semibold border cursor-pointer ${
                      slotPerson
                        ? 'border-transparent shadow-xs'
                        : 'border-dashed border-amber-300 bg-amber-50 text-amber-900'
                    }`}
                  >
                    <option value="" className="text-slate-900 bg-white">
                      -- Sin asignar --
                    </option>
                    {people.map((p) => {
                      const addOnDay = additionals.some((a) => a.personId === p.id);
                      const unavail = p.unavailableDates.includes(slot.date);
                      return (
                        <option
                          key={p.id}
                          value={p.id}
                          className="text-slate-900 bg-white"
                        >
                          {p.name}
                          {addOnDay ? ' (Tiene asignación)' : ''}
                          {unavail ? ' (No disp.)' : ''}
                        </option>
                      );
                    })}
                  </select>
                </div>

                {(hasDuplicateSameDay || hasAddSameDay || !slot.personId) && (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs font-medium space-y-0.5">
                    {hasDuplicateSameDay && (
                      <div className="text-rose-700">Doble tarea ese día</div>
                    )}
                    {hasAddSameDay && (
                      <div className="text-amber-800">Con asignación adicional ese día</div>
                    )}
                    {!slot.personId && (
                      <div className="text-rose-700">Sin candidato disponible</div>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => handleToggleLock(slot.date, slot.taskId)}
                    className={`min-h-[44px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                      slot.locked
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {slot.locked ? (
                      <>
                        <Unlock className="w-3.5 h-3.5" />
                        Desbloquear
                      </>
                    ) : (
                      <>
                        <Lock className="w-3.5 h-3.5" />
                        Bloquear
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => handleRegenerateCell(slot.date, slot.taskId)}
                    className="min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Regenerar
                  </button>
                </div>

                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                    <Info className="w-3.5 h-3.5 text-slate-500" />
                    Motivo de selección
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">{slot.reason}</p>
                </div>

                {slot.candidates.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Candidatos evaluados (menor puntaje = prioridad)
                    </div>
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                      {slot.candidates.map((c, idx) => (
                        <div
                          key={c.personId}
                          className="p-3 flex items-center justify-between gap-3 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 flex items-center gap-2">
                              <span className="tabular-nums text-slate-400">#{idx + 1}</span>
                              <span
                                className="w-2.5 h-2.5 rounded-xs shrink-0"
                                style={{ backgroundColor: c.color }}
                              />
                              <span className="truncate">{c.personName}</span>
                            </div>
                            <div className="text-slate-500 mt-0.5 tabular-nums">
                              Total: {c.totalTechCount} · En esta tarea: {c.taskCount} ·{' '}
                              {c.hasAdditionalAssignment
                                ? `Con asignación (${c.additionalLabels.join(', ')})`
                                : 'Libre ese día'}
                            </div>
                          </div>
                          <span className="font-mono font-semibold text-slate-700 tabular-nums shrink-0">
                            {c.score}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end shrink-0">
                <button
                  type="button"
                  onClick={() => setEditingSlotRef(null)}
                  className="min-h-[44px] w-full sm:w-auto px-5 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 cursor-pointer"
                >
                  Listo
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Selection Reason & Candidates Modal (Desktop Table) */}
      {inspectedSlot && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setInspectedSlot(null)}
        >
          <div
            className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full p-5 shadow-xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Explicación del motor inteligente
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {formatFullDateEs(inspectedSlot.date)} ·{' '}
                  {tasks.find((t) => t.id === inspectedSlot.taskId)?.name}
                  {inspectedSlot.date < today && (
                    <span className="text-amber-700 font-semibold"> · Fecha pasada (ya pasó)</span>
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectedSlot(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-700">
              {inspectedSlot.reason}
            </div>

            {inspectedSlot.candidates.length > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Ranking de candidatos evaluados (menor puntaje = mayor prioridad)
                </div>
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                  {inspectedSlot.candidates.map((c, idx) => (
                    <div
                      key={c.personId}
                      className="p-3 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 flex items-center gap-2">
                          <span className="tabular-nums text-slate-400">#{idx + 1}</span>
                          <span
                            className="w-2.5 h-2.5 rounded-xs shrink-0"
                            style={{ backgroundColor: c.color }}
                          />
                          <span>{c.personName}</span>
                        </div>
                        <div className="text-slate-500 mt-0.5 tabular-nums">
                          Total: {c.totalTechCount} · En esta tarea: {c.taskCount} ·{' '}
                          {c.hasAdditionalAssignment
                            ? `Con asignación (${c.additionalLabels.join(', ')})`
                            : 'Libre ese día'}
                        </div>
                      </div>
                      <span className="font-mono font-semibold text-slate-700 tabular-nums">
                        {c.score}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
