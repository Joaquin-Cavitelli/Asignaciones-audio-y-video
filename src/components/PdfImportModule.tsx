import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  EyeOff,
  FileText,
  ListFilter,
  Loader2,
  Pencil,
  Plus,
  Search,
  ShieldAlert,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { parsePdfFilesLocally } from '../lib/localPdfParser';
import { normalizePersonText } from '../lib/localPdfRules';
import {
  formatFullDateEs,
  getTodayIso,
  getWeekdayName,
  snapDateToMeetingDay,
} from '../lib/dateUtils';
import {
  DEFAULT_EXTRA_ASSIGNMENT_TYPES,
  saveBatchMeetings,
  saveSingleMeeting,
} from '../lib/firestoreService';
import type {
  AdditionalAssignment,
  GeneralSettings,
  MeetingRecord,
  ParsedPdfMeeting,
  TaskDefinition,
  TeamPerson,
} from '../types';

interface PdfImportModuleProps {
  people: TeamPerson[];
  meetings: MeetingRecord[];
  tasks: TaskDefinition[];
  settings: GeneralSettings | null;
  isAdmin: boolean;
  actorEmail: string;
  onSuccessNavigate: () => void;
  onNavigateGenerator?: () => void;
}

export const PdfImportModule: React.FC<PdfImportModuleProps> = ({
  people,
  meetings,
  tasks,
  settings,
  isAdmin,
  actorEmail,
  onSuccessNavigate,
  onNavigateGenerator,
}) => {
  const [mode, setMode] = useState<'pdf' | 'manual'>('pdf');
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [analyzing, setAnalyzing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [filteredOutCount, setFilteredOutCount] = useState(0);
  const [parsedMeetings, setParsedMeetings] = useState<ParsedPdfMeeting[]>([]);
  const [mergeMode, setMergeMode] = useState<'append' | 'replace_pdf'>('replace_pdf');

  // Manual entry queue state
  const [manualDate, setManualDate] = useState(getTodayIso());
  const [manualPersonId, setManualPersonId] = useState(people[0]?.id || '');
  const [manualType, setManualType] = useState('');
  const [manualQueue, setManualQueue] = useState<
    Array<{ id: string; date: string; personId: string; personName: string; assignmentType: string }>
  >([]);

  // Saved extra assignments management (both PDF + Manual)
  const [savedSearch, setSavedSearch] = useState('');
  const [editingSaved, setEditingSaved] = useState<{
    origDate: string;
    assignmentId: string;
    date: string;
    personId: string;
    assignmentType: string;
    source: 'pdf' | 'manual';
  } | null>(null);

  const habitualDays = useMemo(
    () => (settings?.habitualDays?.length ? settings.habitualDays : [4, 6]),
    [settings?.habitualDays]
  );

  const extraTypeOptions = useMemo(
    () =>
      settings?.extraAssignmentTypes?.length
        ? settings.extraAssignmentTypes
        : DEFAULT_EXTRA_ASSIGNMENT_TYPES,
    [settings?.extraAssignmentTypes]
  );

  const midweekLabel = useMemo(() => {
    const d = habitualDays.find((day) => day >= 1 && day <= 5) ?? 4;
    return getWeekdayName(d);
  }, [habitualDays]);

  const weekendLabel = useMemo(() => {
    const d = habitualDays.find((day) => day === 6 || day === 0) ?? 6;
    return getWeekdayName(d);
  }, [habitualDays]);

  const peopleById = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const existingMeetingByDate = useMemo(
    () => new Map(meetings.map((m) => [m.date, m])),
    [meetings]
  );

  const savedExtraItems = useMemo(() => {
    const q = savedSearch.trim().toLowerCase();
    const flat: Array<{
      date: string;
      assignment: AdditionalAssignment;
    }> = [];
    for (const m of meetings) {
      for (const a of m.additionalAssignments) {
        if (q) {
          const matchesQuery =
            a.personName.toLowerCase().includes(q) ||
            a.assignmentType.toLowerCase().includes(q) ||
            m.date.includes(q) ||
            formatFullDateEs(m.date).toLowerCase().includes(q);
          if (!matchesQuery) continue;
        }
        flat.push({ date: m.date, assignment: a });
      }
    }
    return flat.sort((a, b) => a.date.localeCompare(b.date));
  }, [meetings, savedSearch]);

  const unresolvedCount = useMemo(() => {
    let count = 0;
    for (const m of parsedMeetings) {
      for (const a of m.additionalAssignments) {
        if (!a.omitted && !a.matchedPersonId) count += 1;
      }
    }
    return count;
  }, [parsedMeetings]);

  const invalidDateCount = useMemo(() => {
    return parsedMeetings.filter((m) => !/^\d{4}-\d{2}-\d{2}$/.test(m.date)).length;
  }, [parsedMeetings]);

  const totalIncludedAssignments = useMemo(() => {
    let count = 0;
    for (const m of parsedMeetings) {
      for (const a of m.additionalAssignments) {
        if (!a.omitted && a.matchedPersonId) count += 1;
      }
    }
    return count;
  }, [parsedMeetings]);

  const isPrayerAssignment = (assignmentType: string): boolean => {
    const norm = normalizePersonText(assignmentType);
    return norm.includes('oracion');
  };

  const prayerStats = useMemo(() => {
    let total = 0;
    let active = 0;
    for (const m of parsedMeetings) {
      for (const a of m.additionalAssignments) {
        if (isPrayerAssignment(a.assignmentType)) {
          total += 1;
          if (!a.omitted) active += 1;
        }
      }
    }
    return { total, active };
  }, [parsedMeetings]);

  if (!isAdmin) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center max-w-xl mx-auto">
        <ShieldAlert className="w-10 h-10 text-slate-400 mx-auto mb-3" />
        <h2 className="text-lg font-bold text-slate-900">Acceso restringido a Administrador</h2>
        <p className="text-sm text-slate-600 mt-2">
          Inicia sesión con tu cuenta de administrador para cargar programas PDF o registrar asignaciones extras manualmente.
        </p>
      </div>
    );
  }

  const handleFilesSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(e.target.files || []).filter(
      (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
    );
    if (fileList.length > 5) {
      setErrorMsg('Puedes analizar hasta 5 archivos PDF por lote.');
      setSelectedFiles(fileList.slice(0, 5));
    } else {
      setErrorMsg(null);
      setSelectedFiles(fileList);
    }
    setSuccessMsg(null);
  };

  const handleAnalyzePdfsLocally = async () => {
    if (selectedFiles.length === 0 || analyzing) return;
    if (people.length === 0) {
      setErrorMsg('Primero registra los integrantes en la sección "Equipo" para filtrar el PDF.');
      return;
    }

    setAnalyzing(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    setWarnings([]);
    setFilteredOutCount(0);

    try {
      const result = await parsePdfFilesLocally({
        files: selectedFiles,
        members: people,
        referenceYear: new Date().getFullYear(),
        habitualDays,
        extraAssignmentTypes: extraTypeOptions,
      });

      setParsedMeetings(result.meetings);
      setWarnings(result.warnings);
      setFilteredOutCount(result.filteredOutCount);

      if (result.meetings.length === 0) {
        setErrorMsg(
          result.filteredOutCount > 0
            ? `No se encontraron asignaciones de integrantes del equipo (se omitieron ${result.filteredOutCount} asignaciones de personas externas).`
            : 'No se detectaron fechas ni asignaciones de integrantes del equipo con las reglas estándar en los PDF seleccionados.'
        );
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Error al leer localmente los archivos PDF.'
      );
    } finally {
      setAnalyzing(false);
    }
  };

  const updateMeetingDate = (meetingIdx: number, nextDate: string) => {
    setParsedMeetings((prev) =>
      prev.map((m, i) => (i === meetingIdx ? { ...m, date: nextDate } : m))
    );
  };

  const updateMeetingKind = (meetingIdx: number, nextKind: 'midweek' | 'weekend') => {
    setParsedMeetings((prev) =>
      prev.map((m, i) => {
        if (i !== meetingIdx) return m;
        const snapped = /^\d{4}-\d{2}-\d{2}$/.test(m.date)
          ? snapDateToMeetingDay(m.date, nextKind, habitualDays)
          : m.date;
        return { ...m, meetingKind: nextKind, date: snapped };
      })
    );
  };

  const updateAssignment = (
    meetingIdx: number,
    assignId: string,
    patch: Partial<ParsedPdfMeeting['additionalAssignments'][number]>
  ) => {
    setParsedMeetings((prev) =>
      prev.map((m, i) => {
        if (i !== meetingIdx) return m;
        return {
          ...m,
          additionalAssignments: m.additionalAssignments.map((a) =>
            a.id === assignId ? { ...a, ...patch } : a
          ),
        };
      })
    );
  };

  const handleToggleAllPrayers = () => {
    if (prayerStats.total === 0) return;
    const shouldOmit = prayerStats.active > 0;
    setParsedMeetings((prev) =>
      prev.map((m) => ({
        ...m,
        additionalAssignments: m.additionalAssignments.map((a) =>
          isPrayerAssignment(a.assignmentType) ? { ...a, omitted: shouldOmit } : a
        ),
      }))
    );
  };

  const handleApproveImport = async () => {
    if (unresolvedCount > 0 || invalidDateCount > 0 || saving) return;
    setSaving(true);
    setErrorMsg(null);

    try {
      const activeTasks = tasks.filter((t) => t.active).sort((a, b) => a.order - b.order);
      const batchMap = new Map<
        string,
        {
          date: string;
          title: string;
          isSpecial: boolean;
          assignments: MeetingRecord['assignments'];
          additionalAssignments: AdditionalAssignment[];
          exists: boolean;
        }
      >();

      for (const pm of parsedMeetings) {
        const included = pm.additionalAssignments.filter(
          (a) => !a.omitted && a.matchedPersonId && peopleById.has(a.matchedPersonId)
        );
        if (included.length === 0) continue;

        const existing = existingMeetingByDate.get(pm.date);
        const currentBatchEntry = batchMap.get(pm.date);

        const baseAdditionals: AdditionalAssignment[] = currentBatchEntry
          ? currentBatchEntry.additionalAssignments
          : existing
          ? mergeMode === 'replace_pdf'
            ? existing.additionalAssignments.filter((a) => a.source !== 'pdf')
            : [...existing.additionalAssignments]
          : [];

        const newItems: AdditionalAssignment[] = included.map((a, idx) => {
          const person = peopleById.get(a.matchedPersonId!)!;
          return {
            id: `${pm.date}-pdf-${Date.now()}-${idx}`,
            personId: person.id,
            personName: person.name,
            assignmentType: a.assignmentType.trim() || 'Asignación',
            source: 'pdf',
          };
        });

        batchMap.set(pm.date, {
          date: pm.date,
          title: currentBatchEntry?.title || existing?.title || pm.meetingTitle || '',
          isSpecial: currentBatchEntry?.isSpecial || existing?.isSpecial || false,
          assignments:
            currentBatchEntry?.assignments ||
            existing?.assignments ||
            activeTasks.map((t) => ({
              taskId: t.id,
              personId: null,
              locked: false,
              manualOverride: false,
              reason: 'Pendiente de asignación técnica',
            })),
          additionalAssignments: [...baseAdditionals, ...newItems],
          exists: Boolean(existing),
        });
      }

      const itemsToSave = Array.from(batchMap.values()).map((entry) => ({
        meeting: {
          id: entry.date,
          date: entry.date,
          title: entry.title,
          isSpecial: entry.isSpecial,
          assignments: entry.assignments,
          additionalAssignments: entry.additionalAssignments,
          isPublic: true,
        },
        exists: entry.exists,
      }));

      if (itemsToSave.length === 0) {
        setErrorMsg('No hay asignaciones confirmadas para importar.');
        setSaving(false);
        return;
      }

      await saveBatchMeetings(
        itemsToSave,
        'pdf_import',
        `Importación de PDF aprobada: ${totalIncludedAssignments} asignaciones en ${itemsToSave.length} fechas.`,
        actorEmail
      );

      setSuccessMsg(
        `Importación completada: ${totalIncludedAssignments} asignaciones guardadas en ${itemsToSave.length} fechas. Se mostrarán en el Cronograma cuando confirmes las tareas técnicas desde el Generador.`
      );
      setParsedMeetings([]);
      setSelectedFiles([]);
      setMode('manual');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al guardar la importación.');
    } finally {
      setSaving(false);
    }
  };

  const handleAddManualToQueue = (e: React.FormEvent) => {
    e.preventDefault();
    const personId = manualPersonId || people[0]?.id;
    const person = personId ? peopleById.get(personId) : null;
    if (!manualDate || !person || !manualType.trim()) {
      setErrorMsg('Completa fecha, integrante y descripción de la asignación extra.');
      return;
    }
    setErrorMsg(null);
    setManualQueue((prev) => [
      ...prev,
      {
        id: `mq-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        date: manualDate,
        personId: person.id,
        personName: person.name,
        assignmentType: manualType.trim(),
      },
    ]);
    setManualType('');
  };

  const handleSaveManualQueue = async () => {
    if (manualQueue.length === 0 || saving) return;
    setSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const activeTasks = tasks.filter((t) => t.active).sort((a, b) => a.order - b.order);
      const grouped = new Map<string, typeof manualQueue>();
      for (const item of manualQueue) {
        const list = grouped.get(item.date) || [];
        list.push(item);
        grouped.set(item.date, list);
      }

      const itemsToSave = Array.from(grouped.entries()).map(([date, list]) => {
        const existing = existingMeetingByDate.get(date);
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
        itemsToSave,
        'assignment_edit',
        `Carga manual de ${manualQueue.length} asignación(es) extra en ${itemsToSave.length} fecha(s).`,
        actorEmail
      );

      setSuccessMsg(
        `Se guardaron ${manualQueue.length} asignaciones extras en ${itemsToSave.length} fecha(s). Se mostrarán en el Cronograma cuando confirmes las tareas técnicas desde el Generador.`
      );
      setManualQueue([]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al guardar las asignaciones.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEditedSaved = async () => {
    if (!editingSaved || saving) return;
    const targetPerson = peopleById.get(editingSaved.personId);
    if (!editingSaved.date || !targetPerson || !editingSaved.assignmentType.trim()) {
      setErrorMsg('Completa fecha, integrante y tipo de asignación.');
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    try {
      const origMeeting = existingMeetingByDate.get(editingSaved.origDate);
      if (!origMeeting) {
        setEditingSaved(null);
        setSaving(false);
        return;
      }

      const activeTasks = tasks.filter((t) => t.active).sort((a, b) => a.order - b.order);
      const updatedItem: AdditionalAssignment = {
        id: editingSaved.assignmentId,
        personId: targetPerson.id,
        personName: targetPerson.name,
        assignmentType: editingSaved.assignmentType.trim(),
        source: editingSaved.source,
      };

      if (editingSaved.date === editingSaved.origDate) {
        await saveSingleMeeting(
          {
            id: origMeeting.date,
            date: origMeeting.date,
            title: origMeeting.title,
            isSpecial: origMeeting.isSpecial,
            assignments: origMeeting.assignments,
            additionalAssignments: origMeeting.additionalAssignments.map((a) =>
              a.id === editingSaved.assignmentId ? updatedItem : a
            ),
            isPublic: true,
          },
          true,
          'assignment_edit',
          `Asignación extra actualizada para ${targetPerson.name} (${formatFullDateEs(origMeeting.date)}).`,
          actorEmail
        );
      } else {
        const targetExisting = existingMeetingByDate.get(editingSaved.date);
        await saveBatchMeetings(
          [
            {
              meeting: {
                id: origMeeting.date,
                date: origMeeting.date,
                title: origMeeting.title,
                isSpecial: origMeeting.isSpecial,
                assignments: origMeeting.assignments,
                additionalAssignments: origMeeting.additionalAssignments.filter(
                  (a) => a.id !== editingSaved.assignmentId
                ),
                isPublic: true,
              },
              exists: true,
            },
            {
              meeting: {
                id: editingSaved.date,
                date: editingSaved.date,
                title: targetExisting?.title || '',
                isSpecial: targetExisting?.isSpecial || false,
                assignments:
                  targetExisting?.assignments ||
                  activeTasks.map((t) => ({
                    taskId: t.id,
                    personId: null,
                    locked: false,
                    manualOverride: false,
                    reason: 'Pendiente de asignación técnica',
                  })),
                additionalAssignments: [
                  ...(targetExisting?.additionalAssignments || []),
                  updatedItem,
                ],
                isPublic: true,
              },
              exists: Boolean(targetExisting),
            },
          ],
          'assignment_edit',
          `Asignación extra movida de ${origMeeting.date} a ${editingSaved.date} (${targetPerson.name}).`,
          actorEmail
        );
      }

      setEditingSaved(null);
      setSuccessMsg('Asignación extra modificada correctamente.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al modificar la asignación extra.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSaved = async (date: string, assignmentId: string, personName: string) => {
    if (saving) return;
    const origMeeting = existingMeetingByDate.get(date);
    if (!origMeeting) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      await saveSingleMeeting(
        {
          id: origMeeting.date,
          date: origMeeting.date,
          title: origMeeting.title,
          isSpecial: origMeeting.isSpecial,
          assignments: origMeeting.assignments,
          additionalAssignments: origMeeting.additionalAssignments.filter(
            (a) => a.id !== assignmentId
          ),
          isPublic: true,
        },
        true,
        'assignment_edit',
        `Asignación extra eliminada de ${personName} (${formatFullDateEs(date)}).`,
        actorEmail
      );
      if (editingSaved?.assignmentId === assignmentId) {
        setEditingSaved(null);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al eliminar la asignación extra.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Asignaciones
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Extrae asignaciones del programa desde archivos PDF por reglas o agrégalas manualmente por fecha.
          </p>
        </div>

        <div className="inline-flex items-center p-1 bg-slate-200/70 rounded-xl self-start">
          <button
            type="button"
            onClick={() => {
              setMode('pdf');
              setErrorMsg(null);
            }}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
              mode === 'pdf'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Leer PDF sin IA
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('manual');
              setErrorMsg(null);
            }}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
              mode === 'manual'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Agregar manualmente
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-sm text-rose-700 flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {successMsg && (
        <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="w-5 h-5 shrink-0 text-emerald-600" />
            <span className="font-medium">{successMsg}</span>
          </div>
          <button
            type="button"
            onClick={onNavigateGenerator || onSuccessNavigate}
            className="px-4 py-2 rounded-lg bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 cursor-pointer whitespace-nowrap"
          >
            {onNavigateGenerator ? 'Ir al Generador' : 'Ver en Cronograma'}
          </button>
        </div>
      )}

      <datalist id="extra-assignment-types">
        {extraTypeOptions.map((opt) => (
          <option key={opt} value={opt} />
        ))}
      </datalist>

      {mode === 'manual' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-5">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Cargar asignaciones extras manualmente
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Selecciona una opción configurada o escribe una nueva manualmente y guárdala por fecha.
              </p>
            </div>

            <form onSubmit={handleAddManualToQueue} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Fecha de reunión
                  </label>
                  <input
                    type="date"
                    required
                    value={manualDate}
                    onChange={(e) => setManualDate(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm tabular-nums"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Integrante
                  </label>
                  <select
                    value={manualPersonId || people[0]?.id || ''}
                    onChange={(e) => setManualPersonId(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-sm"
                  >
                    {people.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Asignación / Responsabilidad
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      list="extra-assignment-types"
                      required
                      maxLength={120}
                      value={manualType}
                      onChange={(e) => setManualType(e.target.value)}
                      placeholder="Ej: Lectura de atalaya"
                      className="flex-1 h-10 px-3 rounded-xl border border-slate-200 text-sm"
                    />
                    <button
                      type="submit"
                      className="h-10 px-4 rounded-xl bg-slate-900 text-white text-xs font-semibold inline-flex items-center gap-1 hover:bg-slate-800 cursor-pointer shrink-0"
                    >
                      <Plus className="w-4 h-4" />
                      Añadir
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {extraTypeOptions.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setManualType(preset)}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs text-slate-700 cursor-pointer"
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </form>

            {manualQueue.length > 0 && (
              <div className="pt-4 border-t border-slate-100 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700 tabular-nums">
                    Pendientes por guardar ({manualQueue.length})
                  </span>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleSaveManualQueue}
                    className="h-10 px-4 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 cursor-pointer disabled:opacity-60"
                  >
                    {saving ? 'Guardando...' : 'Guardar asignaciones extras'}
                  </button>
                </div>

                <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
                  {manualQueue.map((item) => (
                    <div
                      key={item.id}
                      className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs"
                    >
                      <div>
                        <span className="font-semibold text-slate-900 tabular-nums">
                          {formatFullDateEs(item.date)}
                        </span>
                        <span className="text-slate-400 mx-1.5">·</span>
                        <span className="font-semibold text-slate-800">{item.personName}</span>
                        <span className="text-slate-400 mx-1.5">:</span>
                        <span className="text-slate-600">{item.assignmentType}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setManualQueue((prev) => prev.filter((q) => q.id !== item.id))
                        }
                        className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Saved Extra Assignments List (PDF + Manual) */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Asignaciones extras guardadas ({savedExtraItems.length})
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Incluye las importadas desde PDF y las cargadas manualmente. Edita o elimina cualquiera cuando sea necesario.
                </p>
              </div>
              <div className="relative min-w-[220px]">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={savedSearch}
                  onChange={(e) => setSavedSearch(e.target.value)}
                  placeholder="Filtrar por persona o fecha..."
                  className="w-full h-9 pl-9 pr-3 rounded-xl border border-slate-200 text-xs"
                />
              </div>
            </div>

            {savedExtraItems.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl">
                No hay asignaciones extras registradas todavía.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                {savedExtraItems.map(({ date, assignment }) => {
                  const isEditing =
                    editingSaved?.origDate === date &&
                    editingSaved?.assignmentId === assignment.id;
                  const personColor = peopleById.get(assignment.personId)?.color || '#334155';

                  return (
                    <div key={`${date}-${assignment.id}`} className="p-3.5 sm:px-4">
                      {isEditing ? (
                        <div className="flex flex-col lg:flex-row lg:items-center gap-2.5">
                          <input
                            type="date"
                            value={editingSaved.date}
                            onChange={(e) =>
                              setEditingSaved({ ...editingSaved, date: e.target.value })
                            }
                            className="h-9 px-2.5 rounded-lg border border-slate-300 text-xs tabular-nums"
                          />
                          <select
                            value={editingSaved.personId}
                            onChange={(e) =>
                              setEditingSaved({ ...editingSaved, personId: e.target.value })
                            }
                            className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs sm:w-44"
                          >
                            {people.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name}
                              </option>
                            ))}
                          </select>
                          <input
                            type="text"
                            list="extra-assignment-types"
                            maxLength={120}
                            value={editingSaved.assignmentType}
                            onChange={(e) =>
                              setEditingSaved({
                                ...editingSaved,
                                assignmentType: e.target.value,
                              })
                            }
                            className="flex-1 h-9 px-3 rounded-lg border border-slate-300 text-xs"
                          />
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={saving}
                              onClick={handleSaveEditedSaved}
                              className="h-9 px-3 rounded-lg bg-slate-900 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              <Check className="w-3.5 h-3.5" />
                              Guardar
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingSaved(null)}
                              className="h-9 px-2.5 rounded-lg border border-slate-200 text-slate-500 hover:text-slate-800 cursor-pointer"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex flex-wrap items-center gap-2 min-w-0 text-xs">
                            <span className="font-semibold text-slate-900 tabular-nums">
                              {formatFullDateEs(date)}
                            </span>
                            <span
                              style={{ backgroundColor: personColor }}
                              className="px-2 py-0.5 rounded-md text-white font-semibold text-[11px]"
                            >
                              {assignment.personName}
                            </span>
                            <span className="text-slate-700 font-medium">
                              {assignment.assignmentType}
                            </span>
                            <span className="text-[11px] uppercase tracking-wider text-slate-400">
                              · {assignment.source === 'pdf' ? 'PDF' : 'Manual'}
                            </span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingSaved({
                                  origDate: date,
                                  assignmentId: assignment.id,
                                  date,
                                  personId: assignment.personId,
                                  assignmentType: assignment.assignmentType,
                                  source: assignment.source,
                                });
                                setErrorMsg(null);
                              }}
                              className="p-2 text-slate-400 hover:text-slate-900 cursor-pointer"
                              title="Editar asignación"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() =>
                                handleDeleteSaved(date, assignment.id, assignment.personName)
                              }
                              className="p-2 text-slate-400 hover:text-rose-600 cursor-pointer disabled:opacity-40"
                              title="Eliminar asignación"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {mode === 'pdf' && (
        <>
          {/* Upload Box */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <label className="flex-1 flex items-center gap-4 p-4 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 hover:bg-slate-100/70 transition-colors cursor-pointer">
                <div className="w-11 h-11 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
                  <Upload className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-900">
                    Seleccionar archivos PDF (máx. 5)
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5 truncate">
                    {selectedFiles.length > 0
                      ? selectedFiles.map((f) => f.name).join(', ')
                      : 'Programas semanales, asignaciones de Atalaya o vida y ministerio'}
                  </div>
                </div>
                <input
                  type="file"
                  accept="application/pdf"
                  multiple
                  onChange={handleFilesSelected}
                  className="hidden"
                />
              </label>

              <button
                type="button"
                disabled={selectedFiles.length === 0 || analyzing}
                onClick={handleAnalyzePdfsLocally}
                className="h-12 px-5 rounded-xl bg-slate-900 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50 shrink-0"
              >
                {analyzing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Leyendo PDF...
                  </>
                ) : (
                  <>
                    <ListFilter className="w-4 h-4" />
                    Leer PDF sin IA
                  </>
                )}
              </button>
            </div>

            <p className="text-xs text-slate-500">
              Analiza el programa al instante en tu navegador usando reglas del formato estándar (Tesoros, Maestros, Vida Cristiana y Fin de semana).
            </p>

            {selectedFiles.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {selectedFiles.map((f, idx) => (
                  <div
                    key={idx}
                    className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-100 text-xs font-medium text-slate-700"
                  >
                    <FileText className="w-3.5 h-3.5 text-slate-500" />
                    <span className="max-w-[200px] truncate">{f.name}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedFiles((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="text-slate-400 hover:text-rose-600 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Review Screen */}
          {parsedMeetings.length > 0 && (
            <div className="space-y-4">
              <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 shadow-xs">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="min-w-0">
                    <h2 className="text-lg font-bold tracking-tight text-slate-900">
                      Revisión previa a la importación
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Lectura por reglas · Solo integrantes del equipo
                    </p>
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 shrink-0">
                    <select
                      aria-label="Modo de importación al cronograma"
                      value={mergeMode}
                      onChange={(e) =>
                        setMergeMode(e.target.value as 'append' | 'replace_pdf')
                      }
                      className="h-10 px-3.5 rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-white text-xs font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-400 transition-colors cursor-pointer"
                    >
                      <option value="replace_pdf">
                        Reemplazar importaciones PDF previas de esas fechas
                      </option>
                      <option value="append">Sumar a asignaciones existentes</option>
                    </select>

                    <button
                      type="button"
                      disabled={unresolvedCount > 0 || invalidDateCount > 0 || saving}
                      onClick={handleApproveImport}
                      className="h-10 px-5 rounded-xl bg-slate-900 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 hover:bg-slate-800 active:scale-[0.99] transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                    >
                      {saving ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          Guardando...
                        </>
                      ) : (
                        <>
                          <Check className="w-4 h-4" />
                          Aprobar e importar al cronograma
                        </>
                      )}
                    </button>
                  </div>
                </div>

                <div className="pt-4 mt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-x-6 gap-y-2.5 text-xs tabular-nums">
                  <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                    <span className="text-slate-500">
                      Reuniones{' '}
                      <strong className="font-semibold text-slate-900 ml-1">
                        {parsedMeetings.length}
                      </strong>
                    </span>
                    <span className="text-slate-500">
                      Confirmadas{' '}
                      <strong className="font-semibold text-emerald-700 ml-1">
                        {totalIncludedAssignments}
                      </strong>
                    </span>
                    {filteredOutCount > 0 && (
                      <span className="text-slate-500">
                        Externas omitidas{' '}
                        <strong className="font-semibold text-slate-700 ml-1">
                          {filteredOutCount}
                        </strong>
                      </span>
                    )}
                    {unresolvedCount > 0 && (
                      <span className="inline-flex items-center gap-1.5 text-amber-700 font-semibold">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        {unresolvedCount}{' '}
                        {unresolvedCount === 1
                          ? 'requiere revisión manual'
                          : 'requieren revisión manual'}
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={prayerStats.total === 0}
                    onClick={handleToggleAllPrayers}
                    className={`h-8 px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                      prayerStats.total > 0 && prayerStats.active === 0
                        ? 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900'
                        : 'border-slate-300 bg-slate-100 text-slate-800 hover:bg-slate-200/70'
                    }`}
                  >
                    {prayerStats.total > 0 && prayerStats.active === 0 ? (
                      <>
                        <Plus className="w-3.5 h-3.5" />
                        Incluir todas las oraciones ({prayerStats.total})
                      </>
                    ) : (
                      <>
                        <EyeOff className="w-3.5 h-3.5" />
                        {prayerStats.active > 0
                          ? `Omitir todas las oraciones (${prayerStats.active})`
                          : 'Incluir todas las oraciones'}
                      </>
                    )}
                  </button>
                </div>
              </div>

              {warnings.length > 0 && (
                <div className="p-4 rounded-2xl bg-amber-50/80 border border-amber-200 text-xs text-amber-900 flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <div className="font-semibold">Observaciones de la lectura</div>
                    {warnings.map((w, i) => (
                      <div key={i} className="text-amber-800">
                        {w}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {parsedMeetings.map((pm, mIdx) => {
                const activeCount = pm.additionalAssignments.filter((a) => !a.omitted).length;
                const meetingUnresolvedCount = pm.additionalAssignments.filter(
                  (a) => !a.omitted && !a.matchedPersonId
                ).length;

                return (
                  <div
                    key={pm.id}
                    className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs"
                  >
                    <div className="px-5 py-4 bg-slate-50/80 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3.5">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                          <h3 className="text-base font-bold tracking-tight text-slate-900 capitalize">
                            {pm.date ? formatFullDateEs(pm.date) : 'Fecha sin confirmar'}
                          </h3>
                          <span className="text-xs font-medium text-slate-500 tabular-nums">
                            · {activeCount}{' '}
                            {activeCount === 1 ? 'asignación' : 'asignaciones'}
                          </span>
                          {meetingUnresolvedCount > 0 && (
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 tabular-nums">
                              · <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                              {meetingUnresolvedCount} por vincular
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5 truncate">
                          Detectado en PDF: &ldquo;{pm.rawDateLabel}&rdquo;
                          {pm.meetingTitle ? ` · ${pm.meetingTitle}` : ''}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                        <select
                          aria-label="Tipo de reunión"
                          value={pm.meetingKind}
                          onChange={(e) =>
                            updateMeetingKind(
                              mIdx,
                              e.target.value as 'midweek' | 'weekend'
                            )
                          }
                          className="h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-400 transition-colors cursor-pointer"
                        >
                          <option value="midweek">Semana ({midweekLabel})</option>
                          <option value="weekend">Fin de semana ({weekendLabel})</option>
                        </select>
                        <input
                          aria-label="Fecha de reunión"
                          type="date"
                          value={pm.date}
                          onChange={(e) => updateMeetingDate(mIdx, e.target.value)}
                          className="h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 tabular-nums focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-400 transition-colors"
                        />
                      </div>
                    </div>

                    <div className="hidden lg:grid lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)_minmax(0,1.15fr)_auto] items-center gap-3 px-5 py-2.5 bg-white border-b border-slate-100 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      <span>Lectura del PDF</span>
                      <span>Integrante del equipo</span>
                      <span>Asignación</span>
                      <span className="w-[78px] text-right">Estado</span>
                    </div>

                    <div className="divide-y divide-slate-100">
                      {pm.additionalAssignments.map((a) => {
                        const needsReview = !a.omitted && !a.matchedPersonId;
                        const matchedPerson = a.matchedPersonId
                          ? peopleById.get(a.matchedPersonId)
                          : undefined;

                        return (
                          <div
                            key={a.id}
                            className={`px-5 py-3.5 grid grid-cols-1 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)_minmax(0,1.15fr)_auto] items-start lg:items-center gap-3 transition-colors ${
                              a.omitted
                                ? 'bg-slate-50/70 opacity-60'
                                : needsReview
                                ? 'bg-amber-50/45'
                                : 'hover:bg-slate-50/60'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 min-w-0">
                                {needsReview ? (
                                  <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                                ) : matchedPerson && !a.omitted ? (
                                  <span
                                    className="w-2.5 h-2.5 rounded-xs shrink-0"
                                    style={{ backgroundColor: matchedPerson.color }}
                                  />
                                ) : (
                                  <span className="w-2.5 h-2.5 rounded-xs bg-slate-300 shrink-0" />
                                )}
                                <span
                                  className={`text-sm font-semibold truncate ${
                                    a.omitted
                                      ? 'line-through text-slate-500'
                                      : 'text-slate-900'
                                  }`}
                                >
                                  {a.rawPersonName}
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs mt-0.5 pl-4.5">
                                <span
                                  className={`font-medium ${
                                    needsReview
                                      ? 'text-amber-700'
                                      : a.omitted
                                      ? 'text-slate-500'
                                      : 'text-emerald-700'
                                  }`}
                                >
                                  {a.omitted
                                    ? 'Omitida'
                                    : needsReview
                                    ? 'Revisar vínculo'
                                    : 'Confirmada'}
                                </span>
                                {a.section && (
                                  <>
                                    <span className="text-slate-300" aria-hidden="true">
                                      ·
                                    </span>
                                    <span className="text-slate-500 truncate">
                                      {a.section}
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>

                            <select
                              aria-label={`Integrante para ${a.rawPersonName}`}
                              disabled={a.omitted}
                              value={a.matchedPersonId || ''}
                              onChange={(e) =>
                                updateAssignment(mIdx, a.id, {
                                  matchedPersonId: e.target.value || null,
                                  confidence: e.target.value ? 'high' : 'low',
                                })
                              }
                              className={`h-9 w-full px-3 rounded-xl border text-xs font-medium focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-400 transition-colors cursor-pointer disabled:cursor-not-allowed disabled:bg-slate-100 ${
                                needsReview
                                  ? 'border-amber-400 bg-white text-amber-950'
                                  : 'border-slate-200 bg-white text-slate-800'
                              }`}
                            >
                              <option value="">-- Vincular integrante --</option>
                              {people.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.name}
                                </option>
                              ))}
                            </select>

                            <input
                              aria-label={`Tipo de asignación para ${a.rawPersonName}`}
                              type="text"
                              list="extra-assignment-types"
                              disabled={a.omitted}
                              value={a.assignmentType}
                              onChange={(e) =>
                                updateAssignment(mIdx, a.id, {
                                  assignmentType: e.target.value,
                                })
                              }
                              placeholder="Tipo de asignación"
                              className="h-9 w-full px-3 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-400 transition-colors disabled:cursor-not-allowed disabled:bg-slate-100"
                            />

                            <div className="flex items-center justify-end lg:w-[78px] shrink-0">
                              <button
                                type="button"
                                onClick={() =>
                                  updateAssignment(mIdx, a.id, { omitted: !a.omitted })
                                }
                                className={`h-9 px-3 rounded-xl border text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                                  a.omitted
                                    ? 'border-slate-300 bg-white text-slate-800 hover:bg-slate-100'
                                    : 'border-slate-200 bg-white text-slate-600 hover:text-rose-700 hover:border-rose-200 hover:bg-rose-50/60'
                                }`}
                              >
                                {a.omitted ? 'Incluir' : 'Omitir'}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
};
