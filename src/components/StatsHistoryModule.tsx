import React, { useMemo, useState } from 'react';
import { BarChart3, Clock, Filter, History, RotateCcw } from 'lucide-react';
import {
  diffDaysIso,
  formatDayMonthEs,
  formatFullDateEs,
  getTodayIso,
} from '../lib/dateUtils';
import { computePersonStatsMap, normalizeWorkloadPercent } from '../lib/scheduler';
import type { AuditLog, MeetingRecord, TaskDefinition, TeamPerson } from '../types';

interface StatsHistoryModuleProps {
  people: TeamPerson[];
  tasks: TaskDefinition[];
  meetings: MeetingRecord[];
  currentMeetings?: MeetingRecord[];
  archivedOnlyDates?: Set<string>;
  archivedCount?: number;
  auditLogs: AuditLog[];
  isAdmin: boolean;
}

const TASK_CHART_COLORS = [
  '#334155', // Slate 700
  '#5A7B96', // Azul pizarra apagado
  '#648374', // Salvia grisáceo
  '#7D7190', // Malva pizarra
  '#9A8165', // Arena tostada
  '#64748B', // Slate 500
  '#586E65', // Oliva suave
  '#84666E', // Ciruela apagado
];

function formatRecencyLabel(lastDate: string | null, todayIso: string): string {
  if (!lastDate) return 'Sin turnos';
  const diff = diffDaysIso(lastDate, todayIso);
  if (diff === 0) return 'Hoy';
  if (diff === 1) return 'Hace 1 día';
  if (diff > 1) return `Hace ${diff} días`;
  const ahead = Math.abs(diff);
  return ahead === 1 ? 'En 1 día' : `En ${ahead} días`;
}

export const StatsHistoryModule: React.FC<StatsHistoryModuleProps> = ({
  people,
  tasks,
  meetings,
  currentMeetings,
  archivedOnlyDates,
  archivedCount = 0,
  auditLogs,
  isAdmin,
}) => {
  const activeScheduleMeetings = currentMeetings ?? meetings;
  const [dataScope, setDataScope] = useState<'current' | 'all'>(() =>
    activeScheduleMeetings.length > 0 ? 'current' : 'all'
  );
  const [subTab, setSubTab] = useState<'stats' | 'history' | 'audit'>('stats');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [filterPersonId, setFilterPersonId] = useState('all');
  const [filterTaskId, setFilterTaskId] = useState('all');
  const [barChartMode, setBarChartMode] = useState<'stacked' | 'total'>('stacked');
  const [tableSort, setTableSort] = useState<'tech' | 'combined' | 'additional' | 'name'>('tech');

  const todayIso = useMemo(() => getTodayIso(), []);

  const sourceMeetings = useMemo(
    () => (dataScope === 'current' ? activeScheduleMeetings : meetings),
    [dataScope, activeScheduleMeetings, meetings]
  );

  const sortedTasks = useMemo(
    () => [...tasks].sort((a, b) => a.order - b.order),
    [tasks]
  );

  const taskColorMap = useMemo(() => {
    const map = new Map<string, string>();
    sortedTasks.forEach((t, idx) => {
      map.set(t.id, TASK_CHART_COLORS[idx % TASK_CHART_COLORS.length]);
    });
    return map;
  }, [sortedTasks]);

  const peopleById = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const taskById = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);

  const hasActiveFilters =
    Boolean(startDate) ||
    Boolean(endDate) ||
    filterPersonId !== 'all' ||
    filterTaskId !== 'all';

  const resetFilters = () => {
    setStartDate('');
    setEndDate('');
    setFilterPersonId('all');
    setFilterTaskId('all');
  };

  const filteredMeetings = useMemo(() => {
    return [...sourceMeetings]
      .filter((m) => {
        if (startDate && m.date < startDate) return false;
        if (endDate && m.date > endDate) return false;
        return true;
      })
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [sourceMeetings, startDate, endDate]);

  const statsMap = useMemo(
    () =>
      computePersonStatsMap(people, sourceMeetings, tasks, {
        startDate: startDate || undefined,
        endDate: endDate || undefined,
      }),
    [people, sourceMeetings, tasks, startDate, endDate]
  );

  const visiblePeople = useMemo(() => {
    return people
      .filter((p) => (filterPersonId === 'all' ? true : p.id === filterPersonId))
      .sort((a, b) => {
        const sa = statsMap.get(a.id);
        const sb = statsMap.get(b.id);
        if (tableSort === 'name') {
          return a.name.localeCompare(b.name, 'es');
        }
        if (tableSort === 'additional') {
          const diff = (sb?.totalAdditional || 0) - (sa?.totalAdditional || 0);
          return diff !== 0 ? diff : (sb?.totalTech || 0) - (sa?.totalTech || 0);
        }
        if (tableSort === 'combined') {
          const totA = (sa?.totalTech || 0) + (sa?.totalAdditional || 0);
          const totB = (sb?.totalTech || 0) + (sb?.totalAdditional || 0);
          return totB !== totA ? totB - totA : (sb?.totalTech || 0) - (sa?.totalTech || 0);
        }
        const techA =
          filterTaskId === 'all' ? sa?.totalTech || 0 : sa?.perTask[filterTaskId] || 0;
        const techB =
          filterTaskId === 'all' ? sb?.totalTech || 0 : sb?.perTask[filterTaskId] || 0;
        return techB !== techA ? techB - techA : a.name.localeCompare(b.name, 'es');
      });
  }, [people, filterPersonId, filterTaskId, statsMap, tableSort]);

  const analytics = useMemo(() => {
    let totalTechAssigned = 0;
    let totalTechUnassigned = 0;
    let totalAdditional = 0;
    let totalAdditionalPdf = 0;
    let totalAdditionalManual = 0;

    for (const m of filteredMeetings) {
      for (const a of m.assignments) {
        if (filterTaskId !== 'all' && filterTaskId !== 'additional' && a.taskId !== filterTaskId) {
          continue;
        }
        if (a.personId) {
          if (filterPersonId === 'all' || a.personId === filterPersonId) {
            totalTechAssigned += 1;
          }
        } else if (filterPersonId === 'all') {
          totalTechUnassigned += 1;
        }
      }

      if (filterTaskId === 'all' || filterTaskId === 'additional') {
        for (const add of m.additionalAssignments) {
          if (filterPersonId !== 'all' && add.personId !== filterPersonId) continue;
          totalAdditional += 1;
          if (add.source === 'pdf') {
            totalAdditionalPdf += 1;
          } else {
            totalAdditionalManual += 1;
          }
        }
      }
    }

    const totalTechSlots = totalTechAssigned + totalTechUnassigned;
    const coveragePct =
      totalTechSlots > 0 ? Math.round((totalTechAssigned / totalTechSlots) * 100) : 0;

    // Equity & capacity-weighted expected share across active people
    const activePeople = people.filter((p) => p.active);
    const totalCapacity = activePeople.reduce(
      (sum, p) => sum + normalizeWorkloadPercent(p.workloadPercent) / 100,
      0
    );
    const totalActiveTech = activePeople.reduce(
      (sum, p) => sum + (statsMap.get(p.id)?.totalTech || 0),
      0
    );
    const avgTechPerActive = activePeople.length > 0 ? totalActiveTech / activePeople.length : 0;

    const normalizedLoads = activePeople.map((p) => {
      const cap = normalizeWorkloadPercent(p.workloadPercent) / 100;
      const actual = statsMap.get(p.id)?.totalTech || 0;
      return cap > 0 ? actual / cap : actual;
    });

    let equityIndex: number | null = null;
    let spread = 0;
    if (activePeople.length > 1 && totalActiveTech > 0) {
      const mean =
        normalizedLoads.reduce((acc, v) => acc + v, 0) / normalizedLoads.length;
      const variance =
        normalizedLoads.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0) /
        normalizedLoads.length;
      const stdDev = Math.sqrt(variance);
      const cv = mean > 0 ? stdDev / mean : 0;
      equityIndex = Math.max(0, Math.min(100, Math.round((1 - Math.min(cv, 1)) * 100)));

      const counts = activePeople.map((p) => statsMap.get(p.id)?.totalTech || 0);
      spread = Math.max(...counts) - Math.min(...counts);
    }

    const workloadComparisons = activePeople
      .filter((p) => (filterPersonId === 'all' ? true : p.id === filterPersonId))
      .map((p) => {
        const workload = normalizeWorkloadPercent(p.workloadPercent);
        const cap = workload / 100;
        const actual = statsMap.get(p.id)?.totalTech || 0;
        const expected = totalCapacity > 0 ? totalActiveTech * (cap / totalCapacity) : 0;
        const diff = actual - expected;
        const lastTechDate = statsMap.get(p.id)?.lastTechDate || null;
        return {
          person: p,
          workload,
          actual,
          expected,
          diff,
          lastTechDate,
        };
      })
      .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));

    const firstDate = filteredMeetings[0]?.date || null;
    const lastDate = filteredMeetings[filteredMeetings.length - 1]?.date || null;

    return {
      totalTechAssigned,
      totalTechUnassigned,
      totalTechSlots,
      coveragePct,
      totalAdditional,
      totalAdditionalPdf,
      totalAdditionalManual,
      activeCount: activePeople.length,
      avgTechPerActive,
      equityIndex,
      spread,
      workloadComparisons,
      firstDate,
      lastDate,
    };
  }, [
    filteredMeetings,
    filterTaskId,
    filterPersonId,
    people,
    statsMap,
  ]);

  const maxBarValue = useMemo(() => {
    let max = 1;
    for (const p of visiblePeople) {
      const st = statsMap.get(p.id);
      const val =
        barChartMode === 'stacked'
          ? filterTaskId === 'all'
            ? st?.totalTech || 0
            : st?.perTask[filterTaskId] || 0
          : (st?.totalTech || 0) + (st?.totalAdditional || 0);
      if (val > max) max = val;
    }
    return max;
  }, [visiblePeople, statsMap, barChartMode, filterTaskId]);

  const historyRows = useMemo(() => {
    const rows: Array<{
      date: string;
      personId: string;
      personName: string;
      personColor: string;
      category: 'tech' | 'additional';
      taskId?: string;
      label: string;
      reason: string;
    }> = [];

    const descMeetings = [...filteredMeetings].sort((a, b) =>
      b.date.localeCompare(a.date)
    );

    for (const m of descMeetings) {
      for (const a of m.assignments) {
        if (!a.personId) continue;
        if (filterPersonId !== 'all' && a.personId !== filterPersonId) continue;
        if (filterTaskId !== 'all' && a.taskId !== filterTaskId) continue;
        const p = peopleById.get(a.personId);
        if (!p) continue;
        rows.push({
          date: m.date,
          personId: p.id,
          personName: p.name,
          personColor: p.color,
          category: 'tech',
          taskId: a.taskId,
          label: taskById.get(a.taskId)?.name || a.taskId,
          reason: a.reason,
        });
      }

      if (filterTaskId === 'all' || filterTaskId === 'additional') {
        for (const add of m.additionalAssignments) {
          if (filterPersonId !== 'all' && add.personId !== filterPersonId) continue;
          const p = peopleById.get(add.personId);
          rows.push({
            date: m.date,
            personId: add.personId,
            personName: p?.name || add.personName,
            personColor: p?.color || '#475569',
            category: 'additional',
            label: add.assignmentType,
            reason: add.source === 'pdf' ? 'Importado desde PDF' : 'Cargado manualmente',
          });
        }
      }
    }

    return rows;
  }, [filteredMeetings, filterPersonId, filterTaskId, peopleById, taskById]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Estadísticas e Historial
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            {dataScope === 'current'
              ? `Mostrando el cronograma abierto actualmente (${activeScheduleMeetings.length} ${
                  activeScheduleMeetings.length === 1 ? 'reunión' : 'reuniones'
                }).`
              : `Vista general acumulada (${meetings.length} ${
                  meetings.length === 1 ? 'reunión' : 'reuniones'
                }${
                  archivedCount > 0
                    ? `, incluye ${archivedCount} ${
                        archivedCount === 1 ? 'archivado' : 'archivados'
                      }`
                    : ''
                }).`}
          </p>
        </div>

        <div className="inline-flex items-center p-1 bg-slate-200/70 rounded-xl self-start">
          <button
            type="button"
            onClick={() => setSubTab('stats')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
              subTab === 'stats'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5" />
            Equidad y Gráficos
          </button>
          <button
            type="button"
            onClick={() => setSubTab('history')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
              subTab === 'history'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            Historial
          </button>
          {isAdmin && (
            <button
              type="button"
              onClick={() => setSubTab('audit')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                subTab === 'audit'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              Auditoría
            </button>
          )}
        </div>
      </div>

      {/* Filters & Scope Bar */}
      {subTab !== 'audit' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
            <div className="inline-flex items-center p-1 bg-slate-100 rounded-xl self-start">
              <button
                type="button"
                onClick={() => setDataScope('current')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors tabular-nums ${
                  dataScope === 'current'
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Cronograma actual ({activeScheduleMeetings.length})
              </button>
              <button
                type="button"
                onClick={() => setDataScope('all')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors tabular-nums ${
                  dataScope === 'all'
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Total general ({meetings.length})
              </button>
            </div>

            <span className="text-xs text-slate-500">
              {dataScope === 'current'
                ? 'Solo contabiliza las fechas visibles hoy en Cronograma.'
                : 'Incluye el cronograma actual y todos los cronogramas archivados.'}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                Desde fecha
              </label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                Hasta fecha
              </label>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                Integrante
              </label>
              <select
                value={filterPersonId}
                onChange={(e) => setFilterPersonId(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 bg-white text-xs"
              >
                <option value="all">Todos los integrantes</option>
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                Tipo de tarea
              </label>
              <select
                value={filterTaskId}
                onChange={(e) => setFilterTaskId(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 bg-white text-xs"
              >
                <option value="all">Todas las tareas</option>
                {sortedTasks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
                {subTab === 'history' && (
                  <option value="additional">Asignaciones adicionales</option>
                )}
              </select>
            </div>
          </div>

          {hasActiveFilters && (
            <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs text-slate-500">
              <span className="tabular-nums">
                Mostrando datos filtrados ({filteredMeetings.length}{' '}
                {filteredMeetings.length === 1 ? 'reunión' : 'reuniones'})
              </span>
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1.5 font-semibold text-slate-700 hover:text-slate-900 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Limpiar filtros
              </button>
            </div>
          )}
        </div>
      )}

      {/* TAB 1: Stats, Charts & Equity Comparison */}
      {subTab === 'stats' && (
        <div className="space-y-6">
          {dataScope === 'current' && activeScheduleMeetings.length === 0 && (
            <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-slate-900">
                  No hay un cronograma abierto actualmente
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  Publica un cronograma desde el Generador o cambia a la vista acumulada para consultar datos históricos.
                </p>
              </div>
              {meetings.length > 0 && (
                <button
                  type="button"
                  onClick={() => setDataScope('all')}
                  className="px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Ver Total general ({meetings.length})
                </button>
              )}
            </div>
          )}

          {/* KPI Summary Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-2xl p-5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Reuniones analizadas
              </div>
              <div className="text-3xl font-bold tracking-tight text-slate-900 tabular-nums mt-2">
                {filteredMeetings.length}
              </div>
              <div className="text-xs text-slate-500 mt-1.5 tabular-nums">
                {analytics.firstDate && analytics.lastDate
                  ? `${formatDayMonthEs(analytics.firstDate)} — ${formatDayMonthEs(
                      analytics.lastDate
                    )}`
                  : 'Sin reuniones en el período'}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Asignaciones técnicas
              </div>
              <div className="flex items-baseline gap-2 mt-2">
                <span className="text-3xl font-bold tracking-tight text-slate-900 tabular-nums">
                  {analytics.totalTechAssigned}
                </span>
                {filterPersonId === 'all' && analytics.totalTechSlots > 0 && (
                  <span className="text-sm font-medium text-slate-400 tabular-nums">
                    / {analytics.totalTechSlots} puestos
                  </span>
                )}
              </div>
              <div className="text-xs text-slate-500 mt-1.5 tabular-nums">
                {filterPersonId === 'all'
                  ? analytics.totalTechSlots > 0
                    ? `${analytics.coveragePct}% cubiertas · ${analytics.totalTechUnassigned} sin asignar`
                    : 'Sin puestos registrados'
                  : `${peopleById.get(filterPersonId)?.name || 'Integrante'} seleccionado`}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Asignaciones adicionales
              </div>
              <div className="text-3xl font-bold tracking-tight text-slate-900 tabular-nums mt-2">
                {analytics.totalAdditional}
              </div>
              <div className="text-xs text-slate-500 mt-1.5 tabular-nums">
                {analytics.totalAdditional > 0
                  ? `${analytics.totalAdditionalPdf} por PDF · ${analytics.totalAdditionalManual} manuales`
                  : 'Sin participaciones adicionales'}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Equidad del equipo activo
              </div>
              <div className="flex items-baseline gap-2 mt-2">
                <span className="text-3xl font-bold tracking-tight text-slate-900 tabular-nums">
                  {analytics.equityIndex !== null ? `${analytics.equityIndex}%` : '—'}
                </span>
                <span className="text-xs font-medium text-slate-500 tabular-nums">
                  {analytics.activeCount > 0
                    ? `${analytics.avgTechPerActive.toFixed(1)} prom.`
                    : ''}
                </span>
              </div>
              <div className="text-xs text-slate-500 mt-1.5 tabular-nums">
                {analytics.equityIndex !== null
                  ? `Brecha máx-mín: ${analytics.spread} ${
                      analytics.spread === 1 ? 'turno' : 'turnos'
                    }`
                  : 'Requiere al menos 2 activos con turnos'}
              </div>
            </div>
          </div>

          {/* Chart 1: Stacked Participation by Member & Task */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Participación por integrante
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {barChartMode === 'stacked'
                    ? 'Desglose apilado por tarea técnica realizada y asignaciones del programa.'
                    : 'Comparación directa del volumen total entre tareas técnicas y adicionales.'}
                </p>
              </div>

              <div className="inline-flex items-center p-1 bg-slate-100 rounded-xl self-start">
                <button
                  type="button"
                  onClick={() => setBarChartMode('stacked')}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer ${
                    barChartMode === 'stacked'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Por tarea técnica
                </button>
                <button
                  type="button"
                  onClick={() => setBarChartMode('total')}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer ${
                    barChartMode === 'total'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Técnicas + Extras
                </button>
              </div>
            </div>

            {/* Chart Legend */}
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-600 pb-1">
              {barChartMode === 'stacked' ? (
                sortedTasks
                  .filter((t) => filterTaskId === 'all' || t.id === filterTaskId)
                  .map((t) => (
                    <div key={t.id} className="inline-flex items-center gap-1.5">
                      <span
                        className="w-2.5 h-2.5 rounded-xs shrink-0"
                        style={{ backgroundColor: taskColorMap.get(t.id) }}
                      />
                      <span className="font-medium text-slate-700">{t.name}</span>
                    </div>
                  ))
              ) : (
                <>
                  <div className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-slate-700 shrink-0" />
                    <span className="font-medium text-slate-700">Tareas técnicas</span>
                  </div>
                  <div className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-[#87A0B2] shrink-0" />
                    <span className="font-medium text-slate-700">Asignaciones adicionales</span>
                  </div>
                </>
              )}
            </div>

            {visiblePeople.length === 0 ? (
              <div className="py-8 text-center text-sm text-slate-500">
                No hay integrantes para mostrar.
              </div>
            ) : (
              <div className="space-y-3">
                {visiblePeople.map((p) => {
                  const st = statsMap.get(p.id);
                  const techTotal =
                    filterTaskId === 'all'
                      ? st?.totalTech || 0
                      : st?.perTask[filterTaskId] || 0;
                  const extraTotal = st?.totalAdditional || 0;
                  const barTotal =
                    barChartMode === 'stacked' ? techTotal : techTotal + extraTotal;

                  return (
                    <div key={p.id} className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: p.color }}
                          />
                          <span className="font-semibold text-slate-800 truncate">
                            {p.name}
                          </span>
                          {!p.active && (
                            <span className="text-[11px] text-slate-400">(Inactivo)</span>
                          )}
                        </div>
                        <span className="tabular-nums text-slate-600 font-medium shrink-0">
                          {techTotal} técnicas · {extraTotal} adicionales
                        </span>
                      </div>

                      <div className="h-3.5 bg-slate-100 rounded-full overflow-hidden flex gap-0.5">
                        {barChartMode === 'stacked' ? (
                          sortedTasks
                            .filter((t) => filterTaskId === 'all' || t.id === filterTaskId)
                            .map((t) => {
                              const count = st?.perTask[t.id] || 0;
                              if (count === 0) return null;
                              const segWidth = (count / maxBarValue) * 100;
                              return (
                                <div
                                  key={t.id}
                                  title={`${p.name} — ${t.name}: ${count}`}
                                  style={{
                                    width: `${segWidth}%`,
                                    backgroundColor: taskColorMap.get(t.id),
                                  }}
                                  className="h-full transition-all first:rounded-l-full last:rounded-r-full"
                                />
                              );
                            })
                        ) : (
                          <>
                            {techTotal > 0 && (
                              <div
                                title={`${p.name} — Técnicas: ${techTotal}`}
                                style={{
                                  width: `${(techTotal / maxBarValue) * 100}%`,
                                }}
                                className="h-full bg-slate-700 transition-all first:rounded-l-full last:rounded-r-full"
                              />
                            )}
                            {extraTotal > 0 && (
                              <div
                                title={`${p.name} — Adicionales: ${extraTotal}`}
                                style={{
                                  width: `${(extraTotal / maxBarValue) * 100}%`,
                                }}
                                className="h-full bg-[#87A0B2] transition-all first:rounded-l-full last:rounded-r-full"
                              />
                            )}
                          </>
                        )}
                        {barTotal === 0 && <div className="h-full w-0" />}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Fairness vs Configured Workload */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Balance según carga configurada
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Compara los turnos técnicos reales contra la meta proporcional al % de carga de cada integrante activo.
              </p>
            </div>

            {analytics.workloadComparisons.length === 0 ? (
              <div className="py-8 text-center text-sm text-slate-500">
                No hay integrantes activos para comparar.
              </div>
            ) : (
              <div className="space-y-3">
                {analytics.workloadComparisons.map((item) => {
                  const maxRef = Math.max(item.actual, item.expected, 1);
                  const actualPct = (item.actual / maxRef) * 100;
                  const expectedPct = (item.expected / maxRef) * 100;
                  const roundedDiff = Number(item.diff.toFixed(1));
                  const diffText =
                    Math.abs(roundedDiff) < 0.3
                      ? 'En meta'
                      : roundedDiff > 0
                      ? `+${roundedDiff}`
                      : `${roundedDiff}`;

                  return (
                    <div key={item.person.id} className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: item.person.color }}
                          />
                          <span className="font-semibold text-slate-800 truncate">
                            {item.person.name}
                          </span>
                          <span className="text-[11px] text-slate-400 tabular-nums">
                            ({item.workload}%)
                          </span>
                        </div>
                        <div className="flex items-center gap-2.5 tabular-nums shrink-0">
                          <span className="text-slate-500">
                            {item.actual} real / {item.expected.toFixed(1)} meta
                          </span>
                          <span
                            className={`font-semibold ${
                              Math.abs(roundedDiff) < 0.3
                                ? 'text-emerald-700'
                                : roundedDiff > 0
                                ? 'text-indigo-700'
                                : 'text-amber-700'
                            }`}
                          >
                            {diffText}
                          </span>
                        </div>
                      </div>

                      <div className="relative h-2.5 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all"
                          style={{
                            width: `${actualPct}%`,
                            backgroundColor: item.person.color,
                          }}
                        />
                        {item.expected > 0 && (
                          <div
                            title={`Meta esperada: ${item.expected.toFixed(1)}`}
                            style={{ left: `calc(${Math.min(expectedPct, 99)}% - 1px)` }}
                            className="absolute top-0 bottom-0 w-0.5 bg-slate-900/70"
                          />
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Detailed Stats Table */}
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Detalle completo por integrante
                </h2>
                <p className="text-xs text-slate-500">
                  Resumen numérico de puestos técnicos, asignaciones adicionales y recencia.
                </p>
              </div>
              <div className="flex items-center gap-2 text-xs">
                <span className="text-slate-500">Ordenar:</span>
                <select
                  value={tableSort}
                  onChange={(e) =>
                    setTableSort(
                      e.target.value as 'tech' | 'combined' | 'additional' | 'name'
                    )
                  }
                  className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700"
                >
                  <option value="tech">Más técnicas</option>
                  <option value="combined">Total general</option>
                  <option value="additional">Más adicionales</option>
                  <option value="name">Alfabético</option>
                </select>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <th className="py-3 px-4">Integrante</th>
                    <th className="py-3 px-4 text-right">Carga</th>
                    <th className="py-3 px-4 text-right">Total Técnicas</th>
                    {sortedTasks.map((t) => (
                      <th key={t.id} className="py-3 px-4 text-right">
                        {t.name}
                      </th>
                    ))}
                    <th className="py-3 px-4 text-right">Adicionales</th>
                    <th className="py-3 px-4 text-right">Total Gral.</th>
                    <th className="py-3 px-4">Última técnica</th>
                    <th className="py-3 px-4">Recencia</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {visiblePeople.map((p) => {
                    const st = statsMap.get(p.id);
                    const totalTech = st?.totalTech || 0;
                    const totalAdd = st?.totalAdditional || 0;
                    const combined = totalTech + totalAdd;
                    return (
                      <tr key={p.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4">
                          <span
                            style={{ backgroundColor: p.color }}
                            className="inline-block px-3 py-1 rounded-md text-white text-xs font-semibold"
                          >
                            {p.name}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right text-xs font-medium text-slate-600 tabular-nums">
                          {p.active ? `${normalizeWorkloadPercent(p.workloadPercent)}%` : 'Inactivo'}
                        </td>
                        <td className="py-3 px-4 text-right font-bold text-slate-900 tabular-nums">
                          {totalTech}
                        </td>
                        {sortedTasks.map((t) => (
                          <td
                            key={t.id}
                            className="py-3 px-4 text-right text-slate-700 tabular-nums"
                          >
                            {st?.perTask[t.id] || 0}
                          </td>
                        ))}
                        <td className="py-3 px-4 text-right text-slate-700 tabular-nums">
                          {totalAdd}
                        </td>
                        <td className="py-3 px-4 text-right font-semibold text-slate-900 tabular-nums">
                          {combined}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600 tabular-nums whitespace-nowrap">
                          {st?.lastTechDate ? formatFullDateEs(st.lastTechDate) : 'Sin registros'}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-500 tabular-nums whitespace-nowrap">
                          {formatRecencyLabel(st?.lastTechDate || null, todayIso)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: Detailed Assignment History */}
      {subTab === 'history' && (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          {historyRows.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              <Filter className="w-8 h-8 text-slate-300 mx-auto mb-2" />
              No se encontraron participaciones con los filtros seleccionados.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {historyRows.map((row, idx) => (
                <div
                  key={idx}
                  className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      style={{ backgroundColor: row.personColor }}
                      className="px-2.5 py-1 rounded-md text-white text-xs font-semibold shrink-0"
                    >
                      {row.personName}
                    </span>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 truncate">
                        {row.category === 'tech'
                          ? `Tarea técnica: ${row.label}`
                          : `Programa: ${row.label}`}
                      </div>
                      <div className="text-xs text-slate-500 truncate">{row.reason}</div>
                    </div>
                  </div>
                  <div className="text-xs font-medium text-slate-600 tabular-nums shrink-0 text-right">
                    <div>{formatFullDateEs(row.date)}</div>
                    {archivedOnlyDates?.has(row.date) && (
                      <div className="text-[11px] text-slate-400">En archivador</div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Audit Logs */}
      {subTab === 'audit' && isAdmin && (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          {auditLogs.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No hay registros en el historial de cambios todavía.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {auditLogs.map((log) => (
                <div
                  key={log.id}
                  className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div>
                    <div className="text-sm font-semibold text-slate-900">{log.summary}</div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      Realizado por {log.actorEmail}
                      {log.affectedDates.length > 0 &&
                        ` · ${log.affectedDates.length} fecha(s) afectadas`}
                    </div>
                  </div>
                  <span className="text-xs text-slate-400 font-mono shrink-0">
                    {log.action}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
