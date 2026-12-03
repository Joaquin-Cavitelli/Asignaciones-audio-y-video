import React, { useMemo, useState } from 'react';
import {
  CalendarOff,
  History,
  Pencil,
  Plus,
  Trash2,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import { formatFullDateEs, getTodayIso } from '../lib/dateUtils';
import { deletePerson, savePerson } from '../lib/firestoreService';
import {
  computePersonStatsMap,
  normalizeWorkloadPercent,
  TEAM_COLOR_PALETTE,
} from '../lib/scheduler';
import type { MeetingRecord, TaskDefinition, TeamPerson } from '../types';

interface PeopleModuleProps {
  people: TeamPerson[];
  tasks: TaskDefinition[];
  meetings: MeetingRecord[];
  isAdmin: boolean;
  actorEmail: string;
}

export const PeopleModule: React.FC<PeopleModuleProps> = ({
  people,
  tasks,
  meetings,
  isAdmin,
  actorEmail,
}) => {
  const [editingPerson, setEditingPerson] = useState<TeamPerson | null>(null);
  const [isNewPerson, setIsNewPerson] = useState(false);
  const [historyPerson, setHistoryPerson] = useState<TeamPerson | null>(null);
  const [newUnavailableDate, setNewUnavailableDate] = useState('');
  const [aliasesText, setAliasesText] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const sortedTasks = useMemo(
    () => [...tasks].sort((a, b) => a.order - b.order),
    [tasks]
  );

  const statsMap = useMemo(
    () => computePersonStatsMap(people, meetings, tasks),
    [people, meetings, tasks]
  );

  const openCreateModal = () => {
    const nextColor = TEAM_COLOR_PALETTE[people.length % TEAM_COLOR_PALETTE.length];
    setIsNewPerson(true);
    setEditingPerson({
      id: `p-${Date.now().toString(36)}`,
      name: '',
      color: nextColor,
      active: true,
      joinedAt: getTodayIso(),
      enabledTaskIds: sortedTasks.filter((t) => t.active).map((t) => t.id),
      unavailableDates: [],
      aliases: [],
      workloadPercent: 100,
      workloadNote: '',
      isPublic: true,
    });
    setAliasesText('');
    setNewUnavailableDate('');
    setErrorMsg(null);
  };

  const openEditModal = (person: TeamPerson) => {
    setIsNewPerson(false);
    setEditingPerson({
      ...person,
      enabledTaskIds: [...person.enabledTaskIds],
      unavailableDates: [...person.unavailableDates],
      aliases: [...person.aliases],
      workloadPercent: normalizeWorkloadPercent(person.workloadPercent),
      workloadNote: person.workloadNote || '',
    });
    setAliasesText(person.aliases.join(', '));
    setNewUnavailableDate('');
    setErrorMsg(null);
  };

  const handleToggleActive = async (person: TeamPerson) => {
    if (!isAdmin) return;
    try {
      await savePerson({ ...person, active: !person.active }, false, actorEmail);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo cambiar el estado.');
    }
  };

  const handleSavePerson = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPerson || !isAdmin || saving) return;
    if (!editingPerson.name.trim()) {
      setErrorMsg('El nombre es obligatorio.');
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    try {
      const parsedAliases = aliasesText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      await savePerson(
        {
          ...editingPerson,
          name: editingPerson.name.trim(),
          aliases: parsedAliases,
        },
        isNewPerson,
        actorEmail
      );
      setEditingPerson(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al guardar integrante.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (person: TeamPerson) => {
    if (!isAdmin || saving) return;
    setSaving(true);
    try {
      await deletePerson(person, actorEmail);
      setEditingPerson(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al eliminar.');
    } finally {
      setSaving(false);
    }
  };

  const addUnavailableDate = () => {
    if (!editingPerson || !newUnavailableDate) return;
    if (!editingPerson.unavailableDates.includes(newUnavailableDate)) {
      setEditingPerson({
        ...editingPerson,
        unavailableDates: [...editingPerson.unavailableDates, newUnavailableDate].sort(),
      });
    }
    setNewUnavailableDate('');
  };

  const removeUnavailableDate = (date: string) => {
    if (!editingPerson) return;
    setEditingPerson({
      ...editingPerson,
      unavailableDates: editingPerson.unavailableDates.filter((d) => d !== date),
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Integrantes del Equipo
          </h1>
          <p className="text-sm text-slate-500 mt-1 tabular-nums">
            {people.filter((p) => p.active).length} activos · {people.length} registrados en total
          </p>
        </div>

        {isAdmin && (
          <button
            type="button"
            onClick={openCreateModal}
            className="h-10 px-4 rounded-xl bg-slate-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-800 cursor-pointer whitespace-nowrap self-start sm:self-auto"
          >
            <Plus className="w-4 h-4" />
            Agregar integrante
          </button>
        )}
      </div>

      {errorMsg && !editingPerson && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700">
          {errorMsg}
        </div>
      )}

      {people.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center">
          <p className="text-sm text-slate-600">
            No hay integrantes registrados todavía.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {people.map((person) => (
              <article
                key={person.id}
                className={`bg-white border border-slate-200 rounded-2xl p-5 flex flex-col gap-3.5 ${
                  !person.active ? 'opacity-70' : ''
                }`}
              >
                <div className="space-y-3.5">
                  {/* Top Identity */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        style={{ backgroundColor: person.color }}
                        className="px-3.5 py-2 rounded-lg text-white text-sm font-semibold truncate"
                      >
                        {person.name}
                      </span>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => setHistoryPerson(person)}
                        title="Ver historial"
                        className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                      >
                        <History className="w-4 h-4" />
                      </button>
                      {isAdmin && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleToggleActive(person)}
                            title={person.active ? 'Desactivar temporalmente' : 'Reactivar'}
                            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                          >
                            {person.active ? (
                              <UserCheck className="w-4 h-4 text-emerald-600" />
                            ) : (
                              <UserX className="w-4 h-4 text-slate-400" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(person)}
                            title="Editar integrante"
                            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Metadata line (No pills) */}
                  <div className="text-xs text-slate-500 flex flex-wrap items-center gap-1.5 tabular-nums">
                    <span
                      className={
                        person.active ? 'text-emerald-700 font-semibold' : 'text-slate-500 font-medium'
                      }
                    >
                      {person.active ? 'Activo' : 'Inactivo'}
                    </span>
                    {normalizeWorkloadPercent(person.workloadPercent) < 100 && (
                      <>
                        <span>·</span>
                        <span className="text-amber-700 font-semibold">
                          Carga: {normalizeWorkloadPercent(person.workloadPercent)}%
                        </span>
                      </>
                    )}
                    {person.unavailableDates.length > 0 && (
                      <>
                        <span>·</span>
                        <span className="text-amber-700 font-medium">
                          {person.unavailableDates.length} fecha(s) no disp.
                        </span>
                      </>
                    )}
                  </div>

                  {/* Enabled Tasks */}
                  <div className="text-xs text-slate-600">
                    <span className="font-semibold text-slate-800">Habilitado en: </span>
                    {person.enabledTaskIds.length > 0
                      ? sortedTasks
                          .filter((t) => person.enabledTaskIds.includes(t.id))
                          .map((t) => t.name)
                          .join(', ')
                      : 'Ninguna tarea'}
                  </div>
                </div>
              </article>
          ))}
        </div>
      )}

      {/* Create / Edit Modal */}
      {editingPerson && isAdmin && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setEditingPerson(null)}
        >
          <form
            onSubmit={handleSavePerson}
            onClick={(e) => e.stopPropagation()}
            className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-5 sm:p-6 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h3 className="text-lg font-bold text-slate-900">
                {isNewPerson ? 'Agregar integrante' : `Editar a ${editingPerson.name}`}
              </h3>
              <button
                type="button"
                onClick={() => setEditingPerson(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {errorMsg && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700">
                {errorMsg}
              </div>
            )}

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nombre visible
                </label>
                <input
                  type="text"
                  required
                  maxLength={60}
                  value={editingPerson.name}
                  onChange={(e) =>
                    setEditingPerson({ ...editingPerson, name: e.target.value })
                  }
                  placeholder="Ej: Thomas C"
                  className="w-full h-9 px-3 rounded-xl border border-slate-200 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nombres alternativos / alias para PDFs (separados por coma)
                </label>
                <input
                  type="text"
                  value={aliasesText}
                  onChange={(e) => setAliasesText(e.target.value)}
                  placeholder="Ej: Tomás C., Thomas Castro"
                  className="w-full h-9 px-3 rounded-xl border border-slate-200 text-sm"
                />
              </div>
            </div>

            {/* Signature Color Picker */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Color identificador en la tabla
              </label>
              <div className="flex flex-wrap items-center gap-2">
                {TEAM_COLOR_PALETTE.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => setEditingPerson({ ...editingPerson, color: hex })}
                    style={{ backgroundColor: hex }}
                    className={`w-7 h-7 rounded-lg cursor-pointer transition-transform ${
                      editingPerson.color.toUpperCase() === hex.toUpperCase()
                        ? 'ring-2 ring-offset-2 ring-slate-900 scale-105'
                        : 'opacity-85 hover:opacity-100'
                    }`}
                  />
                ))}
                <input
                  type="color"
                  value={editingPerson.color}
                  onChange={(e) =>
                    setEditingPerson({ ...editingPerson, color: e.target.value })
                  }
                  className="w-8 h-7 rounded border border-slate-200 cursor-pointer"
                />
              </div>
            </div>

            {/* Workload Percentage Selector */}
            <div className="min-h-[46px] px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800 whitespace-nowrap">
                Disponibilidad
              </span>
              <div className="grid grid-cols-4 gap-1.5 shrink-0">
                {(
                  [
                    { val: 100, label: '100%', sub: 'Normal' },
                    { val: 75, label: '75%', sub: 'Reducida' },
                    { val: 50, label: '50%', sub: 'Mitad' },
                    { val: 25, label: '25%', sub: 'Mínima' },
                  ] as const
                ).map((opt) => {
                  const selected =
                    normalizeWorkloadPercent(editingPerson.workloadPercent) === opt.val;
                  return (
                    <button
                      key={opt.val}
                      type="button"
                      title={`${opt.label} — ${opt.sub}`}
                      onClick={() =>
                        setEditingPerson({
                          ...editingPerson,
                          workloadPercent: opt.val,
                          workloadNote: '',
                        })
                      }
                      className={`h-7 px-2.5 rounded-lg border text-center transition-colors cursor-pointer ${
                        selected
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <span className="text-xs font-bold tabular-nums">{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Enabled Tasks */}
            <div>
              <div className="text-xs font-semibold text-slate-700 mb-1.5">
                Tareas habilitadas
              </div>
              <div className="flex flex-wrap gap-2">
                {sortedTasks.map((t) => {
                  const checked = editingPerson.enabledTaskIds.includes(t.id);
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() =>
                        setEditingPerson({
                          ...editingPerson,
                          enabledTaskIds: checked
                            ? editingPerson.enabledTaskIds.filter((id) => id !== t.id)
                            : [...editingPerson.enabledTaskIds, t.id],
                        })
                      }
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                        checked
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-600 border-slate-200'
                      }`}
                    >
                      {t.name}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Unavailable Dates */}
            <div className="space-y-2 pt-2 border-t border-slate-100">
              <div className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                <CalendarOff className="w-3.5 h-3.5 text-slate-500" />
                Fechas de no disponibilidad
              </div>
              <div className="flex gap-2">
                <input
                  type="date"
                  value={newUnavailableDate}
                  onChange={(e) => setNewUnavailableDate(e.target.value)}
                  className="flex-1 h-10 px-3 rounded-xl border border-slate-200 text-sm"
                />
                <button
                  type="button"
                  onClick={addUnavailableDate}
                  className="h-10 px-3 rounded-xl border border-slate-200 bg-slate-100 text-xs font-semibold hover:bg-slate-200 cursor-pointer"
                >
                  Agregar fecha
                </button>
              </div>
              {editingPerson.unavailableDates.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {editingPerson.unavailableDates.map((d) => (
                    <span
                      key={d}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 tabular-nums"
                    >
                      {d}
                      <button
                        type="button"
                        onClick={() => removeUnavailableDate(d)}
                        className="text-amber-700 hover:text-rose-700 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-slate-100">
              {!isNewPerson ? (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleDelete(editingPerson)}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-xl text-xs font-semibold text-rose-600 hover:bg-rose-50 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Eliminar
                </button>
              ) : (
                <div />
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditingPerson(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 cursor-pointer disabled:opacity-60"
                >
                  {saving ? 'Guardando...' : 'Guardar integrante'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Individual History Modal */}
      {historyPerson && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setHistoryPerson(null)}
        >
          <div
            className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full max-h-[85vh] overflow-y-auto p-5 shadow-xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-3">
                <span
                  style={{ backgroundColor: historyPerson.color }}
                  className="px-3 py-1.5 rounded-lg text-white text-sm font-semibold"
                >
                  {historyPerson.name}
                </span>
                <span className="text-xs text-slate-500">Historial completo</span>
              </div>
              <button
                type="button"
                onClick={() => setHistoryPerson(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {(() => {
              const st = statsMap.get(historyPerson.id);
              if (!st) return null;
              return (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center p-3 rounded-xl bg-slate-50 border border-slate-200 tabular-nums">
                    <div>
                      <div className="text-[11px] text-slate-500">Total técnicas</div>
                      <div className="text-lg font-bold text-slate-900">{st.totalTech}</div>
                    </div>
                    {sortedTasks.map((t) => (
                      <div key={t.id}>
                        <div className="text-[11px] text-slate-500">{t.name}</div>
                        <div className="text-lg font-bold text-slate-800">
                          {st.perTask[t.id] || 0}
                        </div>
                      </div>
                    ))}
                    <div>
                      <div className="text-[11px] text-slate-500">Adicionales</div>
                      <div className="text-lg font-bold text-slate-800">
                        {st.totalAdditional}
                      </div>
                    </div>
                  </div>

                  {st.recentHistory.length === 0 ? (
                    <p className="text-sm text-slate-500 text-center py-4">
                      Sin participaciones registradas aún.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
                      {st.recentHistory.map((item, idx) => (
                        <div
                          key={idx}
                          className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs"
                        >
                          <span className="font-medium text-slate-800 tabular-nums">
                            {formatFullDateEs(item.date)}
                          </span>
                          <span
                            className={
                              item.kind === 'tech'
                                ? 'font-semibold text-slate-900'
                                : 'text-slate-500'
                            }
                          >
                            {item.kind === 'tech' ? `Técnica: ${item.label}` : item.label}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        </div>
      )}
    </div>
  );
};
