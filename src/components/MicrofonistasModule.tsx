import React, { useMemo, useState } from 'react';
import {
  Check,
  Download,
  GripVertical,
  Mic,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import {
  deleteMicrofonista,
  MICROFONISTA_GROUPS,
  reorderMicrofonistasBatch,
  saveMicrofonista,
  seedDefaultMicrofonistas,
} from '../lib/firestoreService';
import {
  exportMicrofonistasAsPng,
  groupMicrofonistasForView,
} from '../lib/microfonistasImageExport';
import type { MicrofonistaPerson } from '../types';

interface MicrofonistasModuleProps {
  microfonistas: MicrofonistaPerson[];
  isAdmin: boolean;
  actorEmail: string;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export const MicrofonistasModule: React.FC<MicrofonistasModuleProps> = ({
  microfonistas,
  isAdmin,
  actorEmail,
}) => {
  // Per-group quick inline add state
  const [newNameByGroup, setNewNameByGroup] = useState<Record<string, string>>({});

  // Inline edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [editingGroup, setEditingGroup] = useState('Prioridad');
  const [editingNotes, setEditingNotes] = useState('');

  // Drag-and-drop state (HTML5 desktop + touch pointer fallback)
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [draggingGroup, setDraggingGroup] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);

  // Optional modal for creating a new custom group
  const [customModalOpen, setCustomModalOpen] = useState(false);
  const [customGroupName, setCustomGroupName] = useState('');
  const [customPersonName, setCustomPersonName] = useState('');
  const [customNotes, setCustomNotes] = useState('');

  const [deleteTarget, setDeleteTarget] = useState<MicrofonistaPerson | null>(null);
  const [saving, setSaving] = useState(false);
  const [exportingImage, setExportingImage] = useState(false);
  const [exportSuccess, setExportSuccess] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const groupedAll = useMemo(() => groupMicrofonistasForView(microfonistas), [microfonistas]);

  const knownGroups = useMemo(() => {
    const set = new Set<string>(MICROFONISTA_GROUPS);
    for (const item of microfonistas) {
      if (item.group?.trim()) set.add(item.group.trim());
    }
    return Array.from(set);
  }, [microfonistas]);

  // Always show base groups ('Prioridad', 'Ministeriales')
  const displayGroups = useMemo(() => {
    if (microfonistas.length === 0) return [];

    const existingMap = new Map(groupedAll.map((g) => [g.group, g.items]));
    return knownGroups.map((group) => ({
      group,
      items: existingMap.get(group) || [],
    }));
  }, [groupedAll, knownGroups, microfonistas.length]);

  const buildPersonId = (name: string) =>
    `mic-${name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '')}-${Date.now().toString(36).slice(-4)}`;

  const handleQuickAdd = async (e: React.FormEvent, groupName: string) => {
    e.preventDefault();
    if (!isAdmin || saving) return;

    const cleanName = (newNameByGroup[groupName] || '').trim().slice(0, 60);
    if (!cleanName) return;

    const sameGroupItems = microfonistas.filter(
      (m) => m.group.trim().toLowerCase() === groupName.toLowerCase()
    );
    const maxOrder = sameGroupItems.reduce((max, item) => Math.max(max, item.order ?? 0), 0);

    setSaving(true);
    setErrorMsg(null);
    try {
      await saveMicrofonista(
        {
          id: buildPersonId(cleanName),
          name: cleanName,
          group: groupName,
          order: maxOrder + 1,
          notes: '',
          isPublic: true,
        },
        true,
        actorEmail
      );
      setNewNameByGroup((prev) => ({ ...prev, [groupName]: '' }));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo agregar el microfonista.');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateCustomGroupEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || saving) return;
    const cleanGroup = customGroupName.trim().slice(0, 40);
    const cleanName = customPersonName.trim().slice(0, 60);
    if (!cleanGroup || !cleanName) {
      setErrorMsg('Completá el nombre del grupo y de la persona.');
      return;
    }

    const sameGroupItems = microfonistas.filter(
      (m) => m.group.trim().toLowerCase() === cleanGroup.toLowerCase()
    );
    const maxOrder = sameGroupItems.reduce((max, item) => Math.max(max, item.order ?? 0), 0);

    setSaving(true);
    setErrorMsg(null);
    try {
      await saveMicrofonista(
        {
          id: buildPersonId(cleanName),
          name: cleanName,
          group: cleanGroup,
          order: maxOrder + 1,
          notes: customNotes.trim().slice(0, 80),
          isPublic: true,
        },
        true,
        actorEmail
      );
      setCustomModalOpen(false);
      setCustomGroupName('');
      setCustomPersonName('');
      setCustomNotes('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo guardar el registro.');
    } finally {
      setSaving(false);
    }
  };

  const startEditing = (person: MicrofonistaPerson) => {
    setEditingId(person.id);
    setEditingName(person.name);
    setEditingGroup(person.group);
    setEditingNotes(person.notes ?? '');
    setErrorMsg(null);
  };

  const handleSaveInlineEdit = async (person: MicrofonistaPerson) => {
    if (!isAdmin || saving) return;
    const cleanName = editingName.trim().slice(0, 60);
    const cleanGroup = editingGroup.trim().slice(0, 40) || person.group;
    if (!cleanName) {
      setErrorMsg('El nombre no puede estar vacío.');
      return;
    }

    const sameGroup = cleanGroup.toLowerCase() === person.group.trim().toLowerCase();
    const targetOrder = sameGroup
      ? person.order
      : microfonistas
          .filter((m) => m.group.trim().toLowerCase() === cleanGroup.toLowerCase())
          .reduce((max, item) => Math.max(max, item.order ?? 0), 0) + 1;

    setSaving(true);
    setErrorMsg(null);
    try {
      await saveMicrofonista(
        {
          id: person.id,
          name: cleanName,
          group: cleanGroup,
          order: targetOrder,
          notes: editingNotes.trim().slice(0, 80),
          isPublic: true,
        },
        false,
        actorEmail
      );
      setEditingId(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo actualizar el microfonista.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!isAdmin || saving || !deleteTarget) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      await deleteMicrofonista(deleteTarget, actorEmail);
      if (editingId === deleteTarget.id) setEditingId(null);
      setDeleteTarget(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo eliminar el registro.');
    } finally {
      setSaving(false);
    }
  };

  const commitReorder = async (
    groupItems: MicrofonistaPerson[],
    sourceId: string,
    targetId: string
  ) => {
    if (!isAdmin || saving || sourceId === targetId) return;
    const fromIdx = groupItems.findIndex((item) => item.id === sourceId);
    const toIdx = groupItems.findIndex((item) => item.id === targetId);
    if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return;

    const reordered = [...groupItems];
    const [moved] = reordered.splice(fromIdx, 1);
    reordered.splice(toIdx, 0, moved);

    const updates = reordered.map((item, idx) => ({
      id: item.id,
      order: idx + 1,
    }));

    setSaving(true);
    setErrorMsg(null);
    try {
      await reorderMicrofonistasBatch(updates, actorEmail);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo reordenar la lista.');
    } finally {
      setSaving(false);
    }
  };

  const clearDragState = () => {
    setDraggingId(null);
    setDraggingGroup(null);
    setDragOverId(null);
  };

  // Touch drag fallback on the grip handle for mobile/tablet screens
  const handleTouchStart = (person: MicrofonistaPerson) => {
    if (!isAdmin || editingId !== null || saving) return;
    setDraggingId(person.id);
    setDraggingGroup(person.group);
    setDragOverId(person.id);
  };

  const handleTouchMove = (e: React.TouchEvent, groupName: string) => {
    if (!draggingId || draggingGroup !== groupName) return;
    const touch = e.touches[0];
    if (!touch) return;
    const el = document.elementFromPoint(touch.clientX, touch.clientY);
    const row = el?.closest('[data-mic-id]') as HTMLElement | null;
    if (row && row.dataset.micGroup === groupName && row.dataset.micId) {
      if (dragOverId !== row.dataset.micId) {
        setDragOverId(row.dataset.micId);
      }
    }
  };

  const handleTouchEnd = async (groupItems: MicrofonistaPerson[], groupName: string) => {
    if (draggingId && draggingGroup === groupName && dragOverId && dragOverId !== draggingId) {
      await commitReorder(groupItems, draggingId, dragOverId);
    }
    clearDragState();
  };

  const handleSeedDefaults = async () => {
    if (!isAdmin || saving) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      await seedDefaultMicrofonistas(actorEmail);
      if (typeof window !== 'undefined') {
        window.localStorage.setItem('microfonistas_seeded_v1', '1');
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudieron cargar los datos iniciales.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadImage = async () => {
    if (exportingImage || microfonistas.length === 0) return;
    setExportingImage(true);
    setErrorMsg(null);
    try {
      await exportMicrofonistasAsPng({
        microfonistas,
        fileName: 'microfonistas.png',
      });
      setExportSuccess('Imagen PNG descargada');
      setTimeout(() => setExportSuccess(null), 2600);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo generar la imagen.');
    } finally {
      setExportingImage(false);
    }
  };

  const canDragRows = isAdmin && editingId === null && !saving;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Microfonistas
          </h1>
        </div>

        {isAdmin && microfonistas.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => {
                setErrorMsg(null);
                setCustomModalOpen(true);
              }}
              className="h-10 px-4 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Nuevo grupo
            </button>
          </div>
        )}
      </div>

      {exportSuccess && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl px-4 py-2.5 text-xs font-medium inline-flex items-center gap-2">
          <Check className="w-4 h-4 text-emerald-600" />
          {exportSuccess}
        </div>
      )}

      {errorMsg && !customModalOpen && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700">
          {errorMsg}
        </div>
      )}

      {/* Empty state */}
      {microfonistas.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-3">
          <Mic className="w-9 h-9 text-slate-400 mx-auto" />
          <div className="text-base font-bold text-slate-900">
            No hay microfonistas cargados
          </div>
          <p className="text-sm text-slate-500 max-w-md mx-auto">
            {isAdmin
              ? 'Podés cargar la lista predeterminada (Prioridad y Ministeriales) o crear un grupo manualmente.'
              : 'El administrador todavía no ha cargado el listado de disponibles.'}
          </p>
          {isAdmin && (
            <div className="pt-2 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                disabled={saving}
                onClick={handleSeedDefaults}
                className="h-10 px-4 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
              >
                <RotateCcw className="w-4 h-4" />
                Cargar lista predeterminada
              </button>
              <button
                type="button"
                onClick={() => setCustomModalOpen(true)}
                className="h-10 px-4 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 inline-flex items-center gap-2 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Agregar manualmente
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
          {displayGroups.map((g) => {
            const isPriorityGroup = g.group.trim().toLowerCase() === 'prioridad';
            return (
              <section
                key={g.group}
                className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-xs space-y-4"
              >
                {/* Card Header */}
                <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-100">
                  <h2 className="text-base font-bold tracking-tight text-slate-900">
                    {g.group}
                  </h2>
                  <span className="text-xs font-medium text-slate-500 tabular-nums whitespace-nowrap">
                    {g.items.length} {g.items.length === 1 ? 'disponible' : 'disponibles'}
                    {canDragRows && g.items.length > 1 ? ' · Arrastrá para ordenar' : ''}
                  </span>
                </div>

                {/* Member Cards Grid */}
                {g.items.length === 0 ? (
                  <div className="py-4 text-xs text-slate-500">
                    No hay integrantes en {g.group}. Agregá uno abajo.
                  </div>
                ) : (
                  <div className={isAdmin ? 'space-y-2' : 'grid grid-cols-2 gap-2.5'}>
                    {g.items.map((person, idx) => {
                      const isEditing = editingId === person.id;
                      const isDragging = draggingId === person.id;
                      const isDropTarget =
                        draggingGroup === g.group &&
                        dragOverId === person.id &&
                        draggingId !== person.id;
                      const draggingIdx = draggingId
                        ? g.items.findIndex((i) => i.id === draggingId)
                        : -1;
                      const dropPosition =
                        isDropTarget && draggingIdx !== -1 && idx < draggingIdx ? 'top' : 'bottom';

                      if (!isAdmin) {
                        return (
                          <div
                            key={person.id}
                            className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-2.5 flex items-center gap-2.5 min-w-0"
                          >
                            <span
                              className={`w-8 h-8 rounded-lg text-xs font-bold flex items-center justify-center shrink-0 ${
                                isPriorityGroup
                                  ? 'bg-slate-900 text-white'
                                  : 'bg-white border border-slate-200 text-slate-700'
                              }`}
                            >
                              {getInitials(person.name)}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="text-sm font-semibold text-slate-900 truncate leading-tight">
                                {person.name}
                              </div>
                              {person.notes && (
                                <div className="text-[11px] text-slate-500 truncate mt-0.5">
                                  {person.notes}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      }

                      return (
                        <div
                          key={person.id}
                          data-mic-id={person.id}
                          data-mic-group={g.group}
                          draggable={canDragRows && !isEditing}
                          onDragStart={(e) => {
                            if (!canDragRows || isEditing) {
                              e.preventDefault();
                              return;
                            }
                            e.dataTransfer.effectAllowed = 'move';
                            e.dataTransfer.setData('text/plain', person.id);
                            setDraggingId(person.id);
                            setDraggingGroup(g.group);
                            setDragOverId(person.id);
                          }}
                          onDragOver={(e) => {
                            if (draggingGroup !== g.group || !draggingId) return;
                            e.preventDefault();
                            e.dataTransfer.dropEffect = 'move';
                            if (dragOverId !== person.id) {
                              setDragOverId(person.id);
                            }
                          }}
                          onDrop={async (e) => {
                            e.preventDefault();
                            if (draggingGroup === g.group && draggingId) {
                              await commitReorder(g.items, draggingId, person.id);
                            }
                            clearDragState();
                          }}
                          onDragEnd={clearDragState}
                          className={`rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-3 transition-colors ${
                            isDragging
                              ? 'opacity-50 border-slate-300 bg-slate-100'
                              : isDropTarget
                              ? dropPosition === 'top'
                                ? 'border-slate-300 bg-slate-100/80 shadow-[inset_0_2px_0_0_#0f172a]'
                                : 'border-slate-300 bg-slate-100/80 shadow-[inset_0_-2px_0_0_#0f172a]'
                              : isEditing
                              ? 'border-slate-300 bg-slate-50'
                              : 'border-slate-200/80 bg-slate-50/60 hover:bg-slate-50'
                          }`}
                        >
                          {isEditing ? (
                            <div className="flex-1 flex flex-wrap items-center gap-2">
                              <input
                                type="text"
                                maxLength={60}
                                value={editingName}
                                onChange={(e) => setEditingName(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    handleSaveInlineEdit(person);
                                  } else if (e.key === 'Escape') {
                                    setEditingId(null);
                                  }
                                }}
                                placeholder="Nombre..."
                                className="flex-1 min-w-[160px] h-9 px-3 rounded-lg border border-slate-300 bg-white text-sm"
                                autoFocus
                              />
                              <select
                                value={editingGroup}
                                onChange={(e) => setEditingGroup(e.target.value)}
                                className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700"
                              >
                                {knownGroups.map((opt) => (
                                  <option key={opt} value={opt}>
                                    {opt}
                                  </option>
                                ))}
                              </select>
                              <input
                                type="text"
                                maxLength={80}
                                value={editingNotes}
                                onChange={(e) => setEditingNotes(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    handleSaveInlineEdit(person);
                                  } else if (e.key === 'Escape') {
                                    setEditingId(null);
                                  }
                                }}
                                placeholder="Nota opcional"
                                className="w-36 h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs"
                              />
                              <button
                                type="button"
                                disabled={saving || !editingName.trim()}
                                onClick={() => handleSaveInlineEdit(person)}
                                className="h-9 px-3 rounded-lg bg-slate-900 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                              >
                                <Check className="w-3.5 h-3.5" />
                                Guardar
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingId(null)}
                                className="h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-slate-500 hover:text-slate-800 cursor-pointer"
                                aria-label="Cancelar edición"
                              >
                                <X className="w-4 h-4" />
                              </button>
                            </div>
                          ) : (
                            <>
                              <div className="flex items-center gap-2.5 min-w-0">
                                {canDragRows && (
                                  <span
                                    onTouchStart={() => handleTouchStart(person)}
                                    onTouchMove={(e) => handleTouchMove(e, g.group)}
                                    onTouchEnd={() => handleTouchEnd(g.items, g.group)}
                                    title="Arrastrar para reordenar"
                                    aria-label={`Arrastrar a ${person.name}`}
                                    className="touch-none p-1 -ml-1 text-slate-300 hover:text-slate-600 cursor-grab active:cursor-grabbing shrink-0"
                                  >
                                    <GripVertical className="w-4 h-4" />
                                  </span>
                                )}
                                <span
                                  className={`w-7 h-7 rounded-lg text-[11px] font-bold flex items-center justify-center shrink-0 ${
                                    isPriorityGroup
                                      ? 'bg-slate-900 text-white'
                                      : 'bg-white border border-slate-200 text-slate-700'
                                  }`}
                                >
                                  {getInitials(person.name)}
                                </span>
                                <div className="min-w-0 flex-1">
                                  <div className="text-sm font-semibold text-slate-900 truncate leading-tight">
                                    {person.name}
                                  </div>
                                  {person.notes && (
                                    <div className="text-[11px] text-slate-500 truncate mt-0.5">
                                      {person.notes}
                                    </div>
                                  )}
                                </div>
                              </div>

                              <div className="flex items-center gap-0.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => startEditing(person)}
                                  className="p-2 rounded-lg text-slate-400 hover:text-slate-900 hover:bg-white transition-colors cursor-pointer"
                                  title="Editar nombre"
                                  aria-label={`Editar a ${person.name}`}
                                >
                                  <Pencil className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={() => setDeleteTarget(person)}
                                  className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer disabled:opacity-40"
                                  title="Eliminar"
                                  aria-label={`Eliminar a ${person.name}`}
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            </>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Inline Add Form per Group */}
                {isAdmin && (
                  <form
                    onSubmit={(e) => handleQuickAdd(e, g.group)}
                    className="pt-2 border-t border-slate-100 flex gap-2"
                  >
                    <input
                      type="text"
                      maxLength={60}
                      value={newNameByGroup[g.group] || ''}
                      onChange={(e) =>
                        setNewNameByGroup((prev) => ({
                          ...prev,
                          [g.group]: e.target.value,
                        }))
                      }
                      placeholder={`Agregar a ${g.group}...`}
                      className="flex-1 h-10 px-3 rounded-xl border border-slate-200 bg-white text-sm"
                    />
                    <button
                      type="submit"
                      disabled={saving || !(newNameByGroup[g.group] || '').trim()}
                      className="h-10 px-4 rounded-xl bg-slate-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-800 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      <Plus className="w-4 h-4" />
                      Agregar
                    </button>
                  </form>
                )}
              </section>
            );
          })}
        </div>
      )}

      {microfonistas.length > 0 && (
        <div className="flex flex-col items-center sm:items-start gap-2 pt-1">
          <button
            type="button"
            disabled={exportingImage}
            onClick={handleDownloadImage}
            className="w-full sm:w-auto min-h-[44px] px-5 rounded-xl border border-slate-200 bg-white text-slate-900 text-xs font-semibold inline-flex items-center justify-center gap-2 hover:bg-slate-50 shadow-xs transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
          >
            <Download className="w-4 h-4" />
            {exportingImage ? 'Generando imagen...' : 'Descargar imagen'}
          </button>
        </div>
      )}

      {/* Modal for adding to a new custom group */}
      {customModalOpen && isAdmin && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setCustomModalOpen(false)}
        >
          <form
            onSubmit={handleCreateCustomGroupEntry}
            onClick={(e) => e.stopPropagation()}
            className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-5 sm:p-6 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h3 className="text-lg font-bold text-slate-900">
                Agregar con nuevo grupo
              </h3>
              <button
                type="button"
                onClick={() => setCustomModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Cerrar"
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
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Nombre del grupo
              </label>
              <input
                type="text"
                required
                maxLength={40}
                value={customGroupName}
                onChange={(e) => setCustomGroupName(e.target.value)}
                placeholder="Ej: Suplentes"
                className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Nombre y apellido
              </label>
              <input
                type="text"
                required
                maxLength={60}
                value={customPersonName}
                onChange={(e) => setCustomPersonName(e.target.value)}
                placeholder="Ej: Juan Perez"
                className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Nota opcional
              </label>
              <input
                type="text"
                maxLength={80}
                value={customNotes}
                onChange={(e) => setCustomNotes(e.target.value)}
                placeholder="Ej: Solo fines de semana"
                className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setCustomModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
              >
                {saving ? 'Guardando...' : 'Agregar'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && isAdmin && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setDeleteTarget(null)}
        >
          <div
            className="bg-white border border-slate-200 rounded-2xl max-w-sm w-full p-5 shadow-xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-1.5">
              <h3 className="text-base font-bold text-slate-900">
                Eliminar microfonista
              </h3>
              <p className="text-sm text-slate-600">
                ¿Querés quitar a <span className="font-semibold text-slate-900">{deleteTarget.name}</span> del grupo{' '}
                <span className="font-semibold text-slate-900">{deleteTarget.group}</span>?
              </p>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleConfirmDelete}
                className="px-3.5 py-2 rounded-xl bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 disabled:opacity-60 cursor-pointer"
              >
                {saving ? 'Eliminando...' : 'Eliminar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
