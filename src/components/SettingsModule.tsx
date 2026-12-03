import React, { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  Check,
  CheckCircle2,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { formatFullDateEs, getWeekdayName } from '../lib/dateUtils';
import { BOOTSTRAPPED_ADMIN_EMAIL } from '../lib/firebase';
import {
  DEFAULT_EXTRA_ASSIGNMENT_TYPES,
  deleteMeetingException,
  deleteTaskDefinition,
  ensureInitialTasksAndSettings,
  grantAdminRole,
  revokeAdminRole,
  saveGeneralSettings,
  saveMeetingException,
  saveTaskDefinition,
} from '../lib/firestoreService';
import type {
  AdminUserRecord,
  GeneralSettings,
  MeetingException,
  RegisteredUser,
  TaskDefinition,
} from '../types';

interface SettingsModuleProps {
  settings: GeneralSettings | null;
  exceptions: MeetingException[];
  tasks: TaskDefinition[];
  isAdmin: boolean;
  isBootstrappedAdmin: boolean;
  actorEmail: string;
  registeredUsers: RegisteredUser[];
  adminUsers: AdminUserRecord[];
}

function formatLastAccess(ts: unknown): string {
  if (!ts || typeof ts !== 'object' || !('toDate' in ts)) return 'Reciente';
  const dateObj = (ts as { toDate: () => Date }).toDate();
  if (!(dateObj instanceof Date) || Number.isNaN(dateObj.getTime())) return 'Reciente';
  return dateObj.toLocaleDateString('es-ES', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const SettingsModule: React.FC<SettingsModuleProps> = ({
  settings,
  exceptions,
  tasks,
  isAdmin,
  isBootstrappedAdmin,
  actorEmail,
  registeredUsers,
  adminUsers,
}) => {
  const [orgName, setOrgName] = useState(
    settings?.organizationName || 'Equipo Técnico de Reuniones'
  );
  const [meetingTime, setMeetingTime] = useState(settings?.meetingTime || '19:30');
  const [habitualDays, setHabitualDays] = useState<number[]>(
    settings?.habitualDays || [4, 6]
  );
  const [extraTypes, setExtraTypes] = useState<string[]>(
    settings?.extraAssignmentTypes?.length
      ? settings.extraAssignmentTypes
      : DEFAULT_EXTRA_ASSIGNMENT_TYPES
  );
  const [newExtraType, setNewExtraType] = useState('');
  const [editingExtraIdx, setEditingExtraIdx] = useState<number | null>(null);
  const [editingExtraValue, setEditingExtraValue] = useState('');

  // Exception form
  const [exDate, setExDate] = useState('');
  const [exType, setExType] = useState<'cancel' | 'special'>('cancel');
  const [exLabel, setExLabel] = useState('');

  // New Task form
  const [newTaskName, setNewTaskName] = useState('');

  // Grant admin form & registered users
  const [newAdminUid, setNewAdminUid] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [userSearch, setUserSearch] = useState('');
  const [busyAdminUid, setBusyAdminUid] = useState<string | null>(null);
  const [brokenAvatarUids, setBrokenAvatarUids] = useState<Record<string, boolean>>({});

  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const combinedUsers = useMemo(() => {
    const adminsByUid = new Map<string, AdminUserRecord>();
    for (const a of adminUsers) {
      adminsByUid.set(a.id, a);
    }

    const merged = new Map<
      string,
      {
        uid: string;
        email: string;
        displayName: string;
        photoURL: string;
        lastLoginAt?: unknown;
        isBootstrapped: boolean;
        isAuthorizedAdmin: boolean;
      }
    >();

    for (const u of registeredUsers) {
      const uid = u.uid || u.id;
      const isBoot = u.email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();
      merged.set(uid, {
        uid,
        email: u.email,
        displayName: u.displayName || u.email.split('@')[0] || 'Usuario',
        photoURL: u.photoURL || '',
        lastLoginAt: u.lastLoginAt ?? u.createdAt,
        isBootstrapped: isBoot,
        isAuthorizedAdmin: isBoot || adminsByUid.has(uid),
      });
    }

    for (const a of adminUsers) {
      if (!merged.has(a.id)) {
        const isBoot = a.email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();
        merged.set(a.id, {
          uid: a.id,
          email: a.email,
          displayName: a.email.split('@')[0] || 'Administrador',
          photoURL: '',
          lastLoginAt: a.createdAt,
          isBootstrapped: isBoot,
          isAuthorizedAdmin: true,
        });
      }
    }

    return Array.from(merged.values()).sort((a, b) => {
      if (a.isBootstrapped !== b.isBootstrapped) return a.isBootstrapped ? -1 : 1;
      if (a.isAuthorizedAdmin !== b.isAuthorizedAdmin) return a.isAuthorizedAdmin ? -1 : 1;
      return a.displayName.localeCompare(b.displayName);
    });
  }, [registeredUsers, adminUsers]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return combinedUsers;
    return combinedUsers.filter(
      (u) =>
        u.displayName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q)
    );
  }, [combinedUsers, userSearch]);

  useEffect(() => {
    if (settings) {
      setOrgName(settings.organizationName);
      setMeetingTime(settings.meetingTime);
      setHabitualDays(settings.habitualDays);
      setExtraTypes(
        settings.extraAssignmentTypes?.length
          ? settings.extraAssignmentTypes
          : DEFAULT_EXTRA_ASSIGNMENT_TYPES
      );
    }
  }, [settings]);

  if (!isAdmin) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center max-w-xl mx-auto">
        <ShieldAlert className="w-10 h-10 text-slate-400 mx-auto mb-3" />
        <h2 className="text-lg font-bold text-slate-900">Acceso restringido a Administrador</h2>
        <p className="text-sm text-slate-600 mt-2">
          {actorEmail
            ? `Iniciaste sesión con Google (${actorEmail}), pero tu cuenta aún no tiene permisos de administrador. El administrador principal ya puede verte en la lista y autorizarte.`
            : 'Inicia sesión con tu cuenta de Google para quedar registrado o acceder como administrador.'}
        </p>
      </div>
    );
  }

  const persistExtraTypes = async (nextTypes: string[], msg: string) => {
    setSaving(true);
    setErrorMsg(null);
    setFeedback(null);
    try {
      await saveGeneralSettings(
        {
          organizationName: orgName,
          meetingTime,
          habitualDays,
          extraAssignmentTypes: nextTypes,
          isPublic: true,
        },
        Boolean(settings),
        actorEmail
      );
      setExtraTypes(nextTypes);
      setFeedback(msg);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al guardar asignaciones por defecto.');
    } finally {
      setSaving(false);
    }
  };

  const handleAddExtraType = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newExtraType.trim().slice(0, 80);
    if (!cleaned) return;
    if (extraTypes.some((t) => t.toLowerCase() === cleaned.toLowerCase())) {
      setErrorMsg('Ese tipo de asignación extra ya existe en la lista.');
      return;
    }
    const next = [...extraTypes, cleaned];
    setNewExtraType('');
    await persistExtraTypes(next, `Asignación por defecto agregada: "${cleaned}".`);
  };

  const handleSaveEditExtraType = async (idx: number) => {
    const cleaned = editingExtraValue.trim().slice(0, 80);
    if (!cleaned) return;
    const duplicate = extraTypes.some(
      (t, i) => i !== idx && t.toLowerCase() === cleaned.toLowerCase()
    );
    if (duplicate) {
      setErrorMsg('Ya existe otro tipo de asignación con ese nombre.');
      return;
    }
    const next = extraTypes.map((t, i) => (i === idx ? cleaned : t));
    setEditingExtraIdx(null);
    setEditingExtraValue('');
    await persistExtraTypes(next, 'Asignación por defecto actualizada.');
  };

  const handleDeleteExtraType = async (idx: number) => {
    const target = extraTypes[idx];
    const next = extraTypes.filter((_, i) => i !== idx);
    await persistExtraTypes(next, `Se eliminó "${target}" de las opciones por defecto.`);
  };

  const handleResetExtraTypes = async () => {
    await persistExtraTypes(
      DEFAULT_EXTRA_ASSIGNMENT_TYPES,
      'Lista de asignaciones extras restablecida a los valores predeterminados.'
    );
  };

  const handleSaveGeneral = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg(null);
    setFeedback(null);
    try {
      await saveGeneralSettings(
        {
          organizationName: orgName,
          meetingTime,
          habitualDays,
          extraAssignmentTypes: extraTypes,
          isPublic: true,
        },
        Boolean(settings),
        actorEmail
      );
      if (tasks.length === 0) {
        await ensureInitialTasksAndSettings(actorEmail);
      }
      setFeedback('Configuración general guardada correctamente.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al guardar configuración.');
    } finally {
      setSaving(false);
    }
  };

  const handleAddException = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!exDate || !exLabel.trim()) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      await saveMeetingException(
        {
          id: `ex-${exDate}`,
          date: exDate,
          type: exType,
          label: exLabel.trim(),
          isPublic: true,
        },
        !exceptions.some((x) => x.id === `ex-${exDate}`),
        actorEmail
      );
      setExDate('');
      setExLabel('');
      setFeedback('Excepción de reunión registrada.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al guardar excepción.');
    } finally {
      setSaving(false);
    }
  };

  const handleAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskName.trim()) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const slug =
        newTaskName
          .trim()
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || `task-${Date.now()}`;
      const id = tasks.some((t) => t.id === slug) ? `${slug}-${Date.now().toString(36)}` : slug;
      const maxOrder = tasks.reduce((m, t) => Math.max(m, t.order), 0);
      await saveTaskDefinition(
        {
          id,
          name: newTaskName.trim(),
          order: maxOrder + 1,
          active: true,
          isPublic: true,
        },
        true,
        actorEmail
      );
      setNewTaskName('');
      setFeedback('Nueva tarea técnica agregada.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al crear tarea.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleTaskActive = async (task: TaskDefinition) => {
    try {
      await saveTaskDefinition({ ...task, active: !task.active }, false, actorEmail);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al actualizar tarea.');
    }
  };

  const handleGrantAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isBootstrappedAdmin || !newAdminUid.trim() || !newAdminEmail.trim()) return;
    setSaving(true);
    setErrorMsg(null);
    setFeedback(null);
    try {
      await grantAdminRole(newAdminUid.trim(), newAdminEmail.trim(), actorEmail);
      setNewAdminUid('');
      setNewAdminEmail('');
      setFeedback('Permiso de administrador otorgado.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al otorgar permiso.');
    } finally {
      setSaving(false);
    }
  };

  const handleAuthorizeRegisteredUser = async (uid: string, email: string, name: string) => {
    if (!isBootstrappedAdmin) return;
    setBusyAdminUid(uid);
    setErrorMsg(null);
    setFeedback(null);
    try {
      await grantAdminRole(uid, email, actorEmail);
      setFeedback(`${name} (${email}) ahora es administrador.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al autorizar administrador.');
    } finally {
      setBusyAdminUid(null);
    }
  };

  const handleRevokeRegisteredUser = async (uid: string, email: string, name: string) => {
    if (!isBootstrappedAdmin) return;
    setBusyAdminUid(uid);
    setErrorMsg(null);
    setFeedback(null);
    try {
      await revokeAdminRole(uid, email, actorEmail);
      setFeedback(`Se quitó el permiso de administrador a ${name} (${email}).`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al revocar permiso.');
    } finally {
      setBusyAdminUid(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Configuración General
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          Administradores, días habituales de reunión, excepciones especiales y catálogo de tareas técnicas.
        </p>
      </div>

      {feedback && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-medium text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      {errorMsg && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700">
          {errorMsg}
        </div>
      )}

      {/* Google Registered Users & Admin Authorization */}
      {isBootstrappedAdmin && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-slate-700" />
                <h2 className="text-base font-bold text-slate-900">
                  Usuarios registrados con Google y Administradores
                </h2>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Cada persona que inicia sesión con Google aparece automáticamente aquí para que puedas autorizarla como administrador con un clic.
              </p>
            </div>
            <div className="text-xs font-semibold text-slate-600 bg-slate-100 px-3 py-1.5 rounded-lg self-start sm:self-auto tabular-nums">
              {combinedUsers.length} {combinedUsers.length === 1 ? 'usuario' : 'usuarios'} ·{' '}
              {combinedUsers.filter((u) => u.isAuthorizedAdmin).length}{' '}
              {combinedUsers.filter((u) => u.isAuthorizedAdmin).length === 1 ? 'admin' : 'admins'}
            </div>
          </div>

          {combinedUsers.length > 4 && (
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Buscar por nombre o correo de Google..."
                className="w-full h-10 pl-9 pr-3 rounded-xl border border-slate-200 text-sm"
              />
            </div>
          )}

          <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
            {filteredUsers.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-slate-500">
                {combinedUsers.length === 0
                  ? 'Todavía no hay otros usuarios registrados con Google. Cuando alguien inicie sesión con su cuenta de Google aparecerá aquí.'
                  : 'No se encontraron usuarios que coincidan con la búsqueda.'}
              </div>
            ) : (
              filteredUsers.map((u) => {
                const isBusy = busyAdminUid === u.uid;
                const showPhoto = Boolean(u.photoURL) && !brokenAvatarUids[u.uid];
                const initial = (u.displayName || u.email || 'U').charAt(0).toUpperCase();
                return (
                  <div
                    key={u.uid}
                    className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {showPhoto ? (
                        <img
                          src={u.photoURL}
                          alt={u.displayName}
                          referrerPolicy="no-referrer"
                          onError={() =>
                            setBrokenAvatarUids((prev) => ({ ...prev, [u.uid]: true }))
                          }
                          className="w-9 h-9 rounded-full object-cover border border-slate-200 shrink-0"
                        />
                      ) : (
                        <div className="w-9 h-9 rounded-full bg-slate-900 text-white text-xs font-bold flex items-center justify-center shrink-0">
                          {initial}
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-slate-900 truncate">
                            {u.displayName}
                          </span>
                          {u.isBootstrapped ? (
                            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-slate-900 text-white">
                              Principal
                            </span>
                          ) : u.isAuthorizedAdmin ? (
                            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200">
                              Administrador
                            </span>
                          ) : (
                            <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-slate-100 text-slate-600">
                              Solo lectura
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 truncate">{u.email}</div>
                        <div className="text-[11px] text-slate-400 tabular-nums mt-0.5">
                          Último acceso: {formatLastAccess(u.lastLoginAt)}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                      {u.isBootstrapped ? (
                        <span className="text-xs font-medium text-slate-400 px-2">
                          Acceso permanente
                        </span>
                      ) : u.isAuthorizedAdmin ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleRevokeRegisteredUser(u.uid, u.email, u.displayName)}
                          className="h-9 px-3.5 rounded-xl border border-rose-200 bg-white text-rose-700 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-rose-50 cursor-pointer disabled:opacity-50"
                        >
                          <ShieldOff className="w-3.5 h-3.5" />
                          {isBusy ? 'Quitando...' : 'Quitar admin'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleAuthorizeRegisteredUser(u.uid, u.email, u.displayName)}
                          className="h-9 px-3.5 rounded-xl bg-slate-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                        >
                          <ShieldCheck className="w-3.5 h-3.5" />
                          {isBusy ? 'Autorizando...' : 'Autorizar como admin'}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <details className="pt-1">
            <summary className="text-xs font-medium text-slate-500 hover:text-slate-800 cursor-pointer select-none">
              ¿Necesitas autorizar manualmente por UID antes de que inicie sesión?
            </summary>
            <form onSubmit={handleGrantAdmin} className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 mt-3">
              <input
                type="text"
                value={newAdminUid}
                onChange={(e) => setNewAdminUid(e.target.value)}
                placeholder="UID de Firebase Auth"
                className="h-10 px-3 rounded-xl border border-slate-200 text-xs font-mono"
              />
              <input
                type="email"
                value={newAdminEmail}
                onChange={(e) => setNewAdminEmail(e.target.value)}
                placeholder="correo@gmail.com"
                className="h-10 px-3 rounded-xl border border-slate-200 text-xs"
              />
              <button
                type="submit"
                disabled={saving || !newAdminUid.trim() || !newAdminEmail.trim()}
                className="h-10 px-4 rounded-xl border border-slate-200 bg-slate-100 text-xs font-semibold text-slate-800 hover:bg-slate-200 cursor-pointer disabled:opacity-50"
              >
                Autorizar manualmente
              </button>
            </form>
          </details>
        </div>
      )}

      {/* General & Habitual Days */}
      <form
        onSubmit={handleSaveGeneral}
        className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-5"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Nombre del equipo o congregación
            </label>
            <input
              type="text"
              required
              maxLength={100}
              value={orgName}
              onChange={(e) => setOrgName(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Horario habitual
            </label>
            <input
              type="time"
              required
              value={meetingTime}
              onChange={(e) => setMeetingTime(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm tabular-nums"
            />
          </div>
        </div>

        <div>
          <div className="text-xs font-semibold text-slate-700 mb-2">
            Días habituales de reunión
          </div>
          <div className="flex flex-wrap gap-2">
            {[1, 2, 3, 4, 5, 6, 0].map((dayIdx) => {
              const selected = habitualDays.includes(dayIdx);
              return (
                <button
                  key={dayIdx}
                  type="button"
                  onClick={() =>
                    setHabitualDays((prev) =>
                      selected ? prev.filter((d) => d !== dayIdx) : [...prev, dayIdx]
                    )
                  }
                  className={`px-3.5 py-2 rounded-xl text-xs font-semibold border cursor-pointer ${
                    selected
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {getWeekdayName(dayIdx)}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="h-10 px-5 rounded-xl bg-slate-900 text-white text-xs font-semibold inline-flex items-center gap-2 hover:bg-slate-800 cursor-pointer disabled:opacity-60"
          >
            <Save className="w-4 h-4" />
            Guardar días habituales
          </button>
        </div>
      </form>

      {/* Tasks Catalog */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
        <div>
          <h2 className="text-base font-bold text-slate-900">Tareas técnicas a cubrir</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Inicialmente Video, Audio y Plataforma. Puedes activar, desactivar o agregar nuevas responsabilidades.
          </p>
        </div>

        <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
          {tasks.map((t) => (
            <div
              key={t.id}
              className="px-4 py-3 flex items-center justify-between gap-3"
            >
              <div>
                <div className="text-sm font-semibold text-slate-900">{t.name}</div>
                <div className="text-xs text-slate-500 tabular-nums">
                  Orden {t.order} · {t.active ? 'Activa' : 'Desactivada'}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleToggleTaskActive(t)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                    t.active
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                      : 'border-slate-200 bg-slate-50 text-slate-600'
                  }`}
                >
                  {t.active ? 'Activa' : 'Inactiva'}
                </button>
                <button
                  type="button"
                  onClick={() => deleteTaskDefinition(t.id, t.name, actorEmail)}
                  className="p-2 text-slate-400 hover:text-rose-600 cursor-pointer"
                  title="Eliminar tarea"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>

        <form onSubmit={handleAddTask} className="flex gap-2">
          <input
            type="text"
            maxLength={40}
            value={newTaskName}
            onChange={(e) => setNewTaskName(e.target.value)}
            placeholder="Nueva tarea (ej: Micrófonos, Acomodador, Zoom)"
            className="flex-1 h-10 px-3 rounded-xl border border-slate-200 text-sm"
          />
          <button
            type="submit"
            disabled={saving || !newTaskName.trim()}
            className="h-10 px-4 rounded-xl bg-slate-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-800 cursor-pointer disabled:opacity-50"
          >
            <Plus className="w-4 h-4" />
            Agregar tarea
          </button>
        </form>
      </div>

      {/* Default Extra Assignment Types */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Asignaciones extras por defecto
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Opciones rápidas disponibles al cargar o editar asignaciones del programa (también puedes escribir cualquier otra manualmente).
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={handleResetExtraTypes}
            className="h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 self-start cursor-pointer disabled:opacity-50"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Restaurar predeterminadas
          </button>
        </div>

        <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
          {extraTypes.length === 0 ? (
            <div className="px-4 py-4 text-xs text-slate-500">
              No hay tipos cargados. Agrega uno nuevo abajo o restaura los predeterminados.
            </div>
          ) : (
            extraTypes.map((typeName, idx) => {
              const isEditing = editingExtraIdx === idx;
              return (
                <div
                  key={`${typeName}-${idx}`}
                  className="px-4 py-2.5 flex items-center justify-between gap-3"
                >
                  {isEditing ? (
                    <div className="flex-1 flex items-center gap-2">
                      <input
                        type="text"
                        maxLength={80}
                        value={editingExtraValue}
                        onChange={(e) => setEditingExtraValue(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleSaveEditExtraType(idx);
                          } else if (e.key === 'Escape') {
                            setEditingExtraIdx(null);
                          }
                        }}
                        className="flex-1 h-9 px-3 rounded-lg border border-slate-300 text-sm"
                        autoFocus
                      />
                      <button
                        type="button"
                        disabled={saving || !editingExtraValue.trim()}
                        onClick={() => handleSaveEditExtraType(idx)}
                        className="h-9 px-3 rounded-lg bg-slate-900 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        <Check className="w-3.5 h-3.5" />
                        Guardar
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingExtraIdx(null)}
                        className="h-9 px-2.5 rounded-lg border border-slate-200 text-slate-500 hover:text-slate-800 cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <>
                      <span className="text-sm font-medium text-slate-800">{typeName}</span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingExtraIdx(idx);
                            setEditingExtraValue(typeName);
                            setErrorMsg(null);
                          }}
                          className="p-2 text-slate-400 hover:text-slate-900 cursor-pointer"
                          title="Editar nombre"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => handleDeleteExtraType(idx)}
                          className="p-2 text-slate-400 hover:text-rose-600 cursor-pointer disabled:opacity-40"
                          title="Eliminar opción"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </>
                  )}
                </div>
              );
            })
          )}
        </div>

        <form onSubmit={handleAddExtraType} className="flex gap-2">
          <input
            type="text"
            maxLength={80}
            value={newExtraType}
            onChange={(e) => setNewExtraType(e.target.value)}
            placeholder="Nueva asignación extra (ej: Conductor de Atalaya, Estudio bíblico)"
            className="flex-1 h-10 px-3 rounded-xl border border-slate-200 text-sm"
          />
          <button
            type="submit"
            disabled={saving || !newExtraType.trim()}
            className="h-10 px-4 rounded-xl bg-slate-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-800 cursor-pointer disabled:opacity-50"
          >
            <Plus className="w-4 h-4" />
            Agregar opción
          </button>
        </form>
      </div>

      {/* Exceptions & Special Meetings */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Calendar className="w-4 h-4 text-slate-600" />
          <h2 className="text-base font-bold text-slate-900">
            Excepciones y reuniones especiales
          </h2>
        </div>

        <form onSubmit={handleAddException} className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
          <input
            type="date"
            required
            value={exDate}
            onChange={(e) => setExDate(e.target.value)}
            className="h-10 px-3 rounded-xl border border-slate-200 text-sm"
          />
          <select
            value={exType}
            onChange={(e) => setExType(e.target.value as 'cancel' | 'special')}
            className="h-10 px-3 rounded-xl border border-slate-200 bg-white text-sm"
          >
            <option value="cancel">Cancelar reunión habitual</option>
            <option value="special">Agregar reunión especial</option>
          </select>
          <input
            type="text"
            required
            maxLength={120}
            value={exLabel}
            onChange={(e) => setExLabel(e.target.value)}
            placeholder="Motivo (ej: Asamblea, Conmemoración)"
            className="h-10 px-3 rounded-xl border border-slate-200 text-sm"
          />
          <button
            type="submit"
            disabled={saving}
            className="h-10 px-4 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 cursor-pointer"
          >
            Guardar excepción
          </button>
        </form>

        {exceptions.length > 0 && (
          <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
            {exceptions.map((ex) => (
              <div
                key={ex.id}
                className="px-4 py-3 flex items-center justify-between gap-3 text-xs"
              >
                <div>
                  <span className="font-bold text-slate-900 tabular-nums">
                    {formatFullDateEs(ex.date)}
                  </span>
                  <span className="text-slate-400 mx-1.5">·</span>
                  <span
                    className={
                      ex.type === 'cancel'
                        ? 'text-rose-700 font-semibold'
                        : 'text-indigo-700 font-semibold'
                    }
                  >
                    {ex.type === 'cancel' ? 'Cancelada' : 'Especial'}
                  </span>
                  <span className="text-slate-400 mx-1.5">·</span>
                  <span className="text-slate-600">{ex.label}</span>
                </div>
                <button
                  type="button"
                  onClick={() => deleteMeetingException(ex, actorEmail)}
                  className="p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
