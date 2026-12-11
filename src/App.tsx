import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { AppShell, type NavTab } from './components/AppShell';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ScheduleBoard } from './components/ScheduleBoard';
import { auth, BOOTSTRAPPED_ADMIN_EMAIL, googleProvider } from './lib/firebase';

const MicrofonistasModule = lazy(() =>
  import('./components/MicrofonistasModule').then((m) => ({ default: m.MicrofonistasModule }))
);
const PdfImportModule = lazy(() =>
  import('./components/PdfImportModule').then((m) => ({ default: m.PdfImportModule }))
);
const PeopleModule = lazy(() =>
  import('./components/PeopleModule').then((m) => ({ default: m.PeopleModule }))
);
const ScheduleGeneratorModule = lazy(() =>
  import('./components/ScheduleGeneratorModule').then((m) => ({ default: m.ScheduleGeneratorModule }))
);
const SettingsModule = lazy(() =>
  import('./components/SettingsModule').then((m) => ({ default: m.SettingsModule }))
);
const StatsHistoryModule = lazy(() =>
  import('./components/StatsHistoryModule').then((m) => ({ default: m.StatsHistoryModule }))
);
import { fetchFastPublicPeople } from './lib/fastPeopleFetch';
import {
  fetchPublicPeopleOnce,
  seedDefaultMicrofonistas,
  subscribeAdmins,
  subscribeAuditLogs,
  subscribeIsAdmin,
  subscribeMicrofonistas,
  subscribePublicCollections,
  subscribeRegisteredUsers,
  subscribeScheduleSnapshots,
  upsertRegisteredUser,
} from './lib/firestoreService';
import { isScheduleBoardMeeting, mergeMeetingsWithArchivedSnapshots } from './lib/scheduler';
import type {
  AdminUserRecord,
  AuditLog,
  GeneralSettings,
  MeetingException,
  MeetingRecord,
  MicrofonistaPerson,
  RegisteredUser,
  ScheduleSnapshot,
  TaskDefinition,
  TeamPerson,
} from './types';

const PUBLIC_CACHE_KEY = 'asignaciones_av_public_cache_v1';

interface PublicBootstrapCache {
  settings: GeneralSettings | null;
  tasks: TaskDefinition[];
  people: TeamPerson[];
  exceptions: MeetingException[];
  meetings: MeetingRecord[];
  snapshots: ScheduleSnapshot[];
  microfonistas: MicrofonistaPerson[];
}

function readPublicCache(): PublicBootstrapCache | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(PUBLIC_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PublicBootstrapCache>;
    if (!Array.isArray(parsed.tasks) && !Array.isArray(parsed.snapshots) && !Array.isArray(parsed.meetings)) {
      return null;
    }
    return {
      settings: parsed.settings ?? null,
      tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
      people: Array.isArray(parsed.people) ? parsed.people : [],
      exceptions: Array.isArray(parsed.exceptions) ? parsed.exceptions : [],
      meetings: Array.isArray(parsed.meetings) ? parsed.meetings : [],
      snapshots: Array.isArray(parsed.snapshots) ? parsed.snapshots : [],
      microfonistas: Array.isArray(parsed.microfonistas) ? parsed.microfonistas : [],
    };
  } catch {
    return null;
  }
}

const WAS_ADMIN_KEY = 'asignaciones_av_was_admin_v1';

function readWasLastAdmin(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(WAS_ADMIN_KEY) === '1';
  } catch {
    return false;
  }
}

const TabLoadingFallback = () => (
  <div className="space-y-4">
    <div className="h-8 w-56 bg-slate-200/70 rounded-lg animate-pulse" />
    <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-3">
      {[1, 2, 3, 4].map((i) => (
        <div key={i} className="h-11 bg-slate-100 rounded-xl animate-pulse" />
      ))}
    </div>
  </div>
);

function MainApp() {
  const initialCache = useMemo(() => readPublicCache(), []);
  const wasLastAdmin = useMemo(() => readWasLastAdmin(), []);
  const [activeTab, setActiveTab] = useState<NavTab>('schedule');
  const [user, setUser] = useState<User | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);

  const [settings, setSettings] = useState<GeneralSettings | null>(initialCache?.settings ?? null);
  const [tasks, setTasks] = useState<TaskDefinition[]>(initialCache?.tasks ?? []);
  const [people, setPeople] = useState<TeamPerson[]>(initialCache?.people ?? []);
  const [exceptions, setExceptions] = useState<MeetingException[]>(initialCache?.exceptions ?? []);
  const [meetings, setMeetings] = useState<MeetingRecord[]>(initialCache?.meetings ?? []);
  const [snapshots, setSnapshots] = useState<ScheduleSnapshot[]>(initialCache?.snapshots ?? []);
  const [microfonistas, setMicrofonistas] = useState<MicrofonistaPerson[]>(
    initialCache?.microfonistas ?? []
  );
  const [peopleLoaded, setPeopleLoaded] = useState(Boolean(initialCache && initialCache.people.length > 0));
  const [snapshotsLoaded, setSnapshotsLoaded] = useState(Boolean(initialCache && initialCache.snapshots.length > 0));
  const [streamsReady, setStreamsReady] = useState(false);
  const [meetingsLoaded, setMeetingsLoaded] = useState(Boolean(initialCache && initialCache.meetings.length > 0));
  const [microfonistasLoaded, setMicrofonistasLoaded] = useState(false);
  const autoSeededMicrosRef = useRef(false);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [registeredUsers, setRegisteredUsers] = useState<RegisteredUser[]>([]);
  const [adminUsers, setAdminUsers] = useState<AdminUserRecord[]>([]);
  const [dataLoaded, setDataLoaded] = useState(Boolean(initialCache));
  const [fatalError, setFatalError] = useState<Error | null>(null);

  if (fatalError) {
    throw fatalError;
  }

  useEffect(() => {
    let unsubAdminDoc: (() => void) | null = null;
    const unsubAuth = onAuthStateChanged(auth, (nextUser) => {
      if (unsubAdminDoc) {
        unsubAdminDoc();
        unsubAdminDoc = null;
      }
      setUser(nextUser);
      if (nextUser) {
        if (nextUser.emailVerified && nextUser.email) {
          upsertRegisteredUser({
            uid: nextUser.uid,
            email: nextUser.email,
            displayName: nextUser.displayName || '',
            photoURL: nextUser.photoURL || '',
          }).catch((err) => {
            console.warn('No se pudo actualizar el registro del usuario en Firestore:', err);
          });
        }
        unsubAdminDoc = subscribeIsAdmin(
          nextUser.uid,
          nextUser.email,
          nextUser.emailVerified,
          (adminStatus) => {
            setIsAdmin(adminStatus);
            setAuthReady(true);
            try {
              window.localStorage.setItem(WAS_ADMIN_KEY, adminStatus ? '1' : '0');
            } catch {
              // ignore
            }
          }
        );
      } else {
        setIsAdmin(false);
        setAuthReady(true);
        try {
          window.localStorage.setItem(WAS_ADMIN_KEY, '0');
        } catch {
          // ignore
        }
      }
    });
    return () => {
      if (unsubAdminDoc) unsubAdminDoc();
      unsubAuth();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let streamsStarted = false;
    let unsubPublic: (() => void) | null = null;
    let unsubMicrofonistas: (() => void) | null = null;

    const startRemainingStreams = () => {
      if (cancelled || streamsStarted) return;
      streamsStarted = true;
      setStreamsReady(true);

      unsubPublic = subscribePublicCollections({
        onSettings: (s) => {
          setSettings(s);
        },
        onTasks: (t) => {
          setTasks(t);
        },
        onPeople: (p) => {
          setPeople(p);
          setPeopleLoaded(true);
        },
        onExceptions: (ex) => {
          setExceptions(ex);
        },
        onMeetings: (m) => {
          setMeetings(m);
          setMeetingsLoaded(true);
          setDataLoaded(true);
        },
        onError: (err) => setFatalError(err),
      });

      unsubMicrofonistas = subscribeMicrofonistas(
        (list) => {
          setMicrofonistas(list);
          setMicrofonistasLoaded(true);
        },
        (err) => setFatalError(err)
      );
    };

    // If we already have cached team members from localStorage, start live sync immediately
    if (initialCache && initialCache.people.length > 0) {
      startRemainingStreams();
      return () => {
        cancelled = true;
        if (unsubPublic) unsubPublic();
        if (unsubMicrofonistas) unsubMicrofonistas();
      };
    }

    // Otherwise load ONLY the team (`people`) first via ultra-fast REST prefetch,
    // then immediately start all remaining schedule & config streams in parallel.
    fetchFastPublicPeople().then((fastList) => {
      if (cancelled) return;
      if (fastList.length > 0) {
        setPeople((prev) => (prev.length > 0 ? prev : fastList));
        setPeopleLoaded(true);
        startRemainingStreams();
        return;
      }

      // Fallback to Firestore SDK query if REST returned empty/failed
      fetchPublicPeopleOnce().then((sdkList) => {
        if (cancelled) return;
        if (sdkList.length > 0) {
          setPeople((prev) => (prev.length > 0 ? prev : sdkList));
        }
        setPeopleLoaded(true);
        startRemainingStreams();
      });
    });

    // Safety fallback so remaining data still starts loading even on slow/offline start
    const fallbackTimer = window.setTimeout(startRemainingStreams, 600);

    return () => {
      cancelled = true;
      window.clearTimeout(fallbackTimer);
      if (unsubPublic) unsubPublic();
      if (unsubMicrofonistas) unsubMicrofonistas();
    };
  }, [initialCache]);

  const snapshotQueryIsAdmin = authReady && isAdmin;

  useEffect(() => {
    if (!streamsReady) return;
    const unsubSnapshots = subscribeScheduleSnapshots(
      snapshotQueryIsAdmin,
      (list) => {
        setSnapshots(list);
        setSnapshotsLoaded(true);
        setDataLoaded(true);
      },
      (err) => setFatalError(err)
    );
    return () => unsubSnapshots();
  }, [streamsReady, snapshotQueryIsAdmin]);

  useEffect(() => {
    if (!dataLoaded || typeof window === 'undefined') return;
    const timer = window.setTimeout(() => {
      try {
        const payload: PublicBootstrapCache = {
          settings,
          tasks,
          people,
          exceptions,
          meetings,
          snapshots: snapshots.filter((s) => s.isPublic),
          microfonistas,
        };
        window.localStorage.setItem(PUBLIC_CACHE_KEY, JSON.stringify(payload));
      } catch {
        // Ignore storage quota / private mode errors
      }
    }, 350);
    return () => window.clearTimeout(timer);
  }, [dataLoaded, settings, tasks, people, exceptions, meetings, snapshots, microfonistas]);

  useEffect(() => {
    if (!authReady || !isAdmin || !microfonistasLoaded) return;
    if (microfonistas.length > 0) {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem('microfonistas_seeded_v1', '1');
      }
      return;
    }
    if (autoSeededMicrosRef.current) return;
    const alreadySeeded =
      typeof window !== 'undefined' &&
      window.localStorage.getItem('microfonistas_seeded_v1') === '1';
    if (alreadySeeded) return;

    autoSeededMicrosRef.current = true;
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('microfonistas_seeded_v1', '1');
    }
    seedDefaultMicrofonistas(user?.email || BOOTSTRAPPED_ADMIN_EMAIL).catch((err) => {
      console.error('Error al cargar microfonistas iniciales:', err);
    });
  }, [authReady, isAdmin, microfonistasLoaded, microfonistas.length, user?.email]);

  useEffect(() => {
    if (!authReady || !isAdmin) {
      setAuditLogs([]);
      return;
    }
    const unsub = subscribeAuditLogs(
      (logs) => setAuditLogs(logs),
      (err) => {
        if (err.message.includes('Missing or insufficient permissions')) {
          setAuditLogs([]);
          return;
        }
        setFatalError(err);
      }
    );
    return () => unsub();
  }, [authReady, isAdmin]);

  const handleSignIn = async () => {
    setAuthLoading(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      console.error('Error al iniciar sesión con Google:', err);
    } finally {
      setAuthLoading(false);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
  };

  const isBootstrappedAdmin = Boolean(
    user?.email &&
      user.emailVerified &&
      user.email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase()
  );

  useEffect(() => {
    if (!authReady || !isBootstrappedAdmin) {
      setRegisteredUsers([]);
      setAdminUsers([]);
      return;
    }
    const unsubUsers = subscribeRegisteredUsers(
      (list) => setRegisteredUsers(list),
      (err) => setFatalError(err)
    );
    const unsubAdmins = subscribeAdmins(
      (list) => setAdminUsers(list),
      (err) => setFatalError(err)
    );
    return () => {
      unsubUsers();
      unsubAdmins();
    };
  }, [authReady, isBootstrappedAdmin]);

  const { combinedMeetings: meetingsWithArchived, archivedOnlyDates } = useMemo(
    () => mergeMeetingsWithArchivedSnapshots(meetings, snapshots),
    [meetings, snapshots]
  );

  const currentBoardMeetings = useMemo(
    () => meetings.filter(isScheduleBoardMeeting),
    [meetings]
  );

  const actorEmail = user?.email || '';
  const orgName = settings?.organizationName || 'Gestor de Reuniones';

  return (
    <AppShell
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      orgName={orgName}
      user={user}
      isAdmin={isAdmin}
      authLoading={authLoading}
      onSignIn={handleSignIn}
      onSignOut={handleSignOut}
    >
      {activeTab === 'schedule' ? (
        <ScheduleBoard
          meetings={meetings}
          snapshots={snapshots}
          people={people}
          tasks={tasks}
          organizationName={orgName}
          meetingTime={settings?.meetingTime}
          extraAssignmentTypes={settings?.extraAssignmentTypes}
          isAdmin={isAdmin}
          authReady={authReady}
          authLoading={authLoading}
          dataLoading={isAdmin ? !meetingsLoaded : !snapshotsLoaded}
          peopleLoading={!peopleLoaded}
          allowEarlyViewerPrompt={!wasLastAdmin}
          onAdminSignIn={handleSignIn}
          actorEmail={actorEmail}
          onNavigateTab={(tab) => setActiveTab(tab)}
        />
      ) : !dataLoaded ? (
        <TabLoadingFallback />
      ) : (
        <Suspense fallback={<TabLoadingFallback />}>
          {activeTab === 'generator' && (
            <ScheduleGeneratorModule
              settings={settings}
              exceptions={exceptions}
              tasks={tasks}
              people={people}
              meetings={meetings}
              historicalMeetings={meetingsWithArchived}
              isAdmin={isAdmin}
              actorEmail={actorEmail}
              onSuccessNavigate={() => setActiveTab('schedule')}
            />
          )}

          {activeTab === 'pdf' && (
            <PdfImportModule
              people={people}
              meetings={meetings}
              tasks={tasks}
              settings={settings}
              isAdmin={isAdmin}
              actorEmail={actorEmail}
              onSuccessNavigate={() => setActiveTab('schedule')}
              onNavigateGenerator={() => setActiveTab('generator')}
            />
          )}

          {activeTab === 'people' && (
            <PeopleModule
              people={people}
              tasks={tasks}
              meetings={meetingsWithArchived}
              isAdmin={isAdmin}
              actorEmail={actorEmail}
            />
          )}

          {activeTab === 'microfonistas' && (
            <MicrofonistasModule
              microfonistas={microfonistas}
              isAdmin={isAdmin}
              actorEmail={actorEmail}
              onBackToSchedule={() => setActiveTab('schedule')}
            />
          )}

          {activeTab === 'stats' && (
            <StatsHistoryModule
              people={people}
              tasks={tasks}
              meetings={meetingsWithArchived}
              currentMeetings={currentBoardMeetings}
              archivedOnlyDates={archivedOnlyDates}
              archivedCount={snapshots.length}
              auditLogs={auditLogs}
              isAdmin={isAdmin}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsModule
              settings={settings}
              exceptions={exceptions}
              tasks={tasks}
              isAdmin={isAdmin}
              isBootstrappedAdmin={isBootstrappedAdmin}
              actorEmail={actorEmail}
              registeredUsers={registeredUsers}
              adminUsers={adminUsers}
            />
          )}
        </Suspense>
      )}
    </AppShell>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <MainApp />
    </ErrorBoundary>
  );
}
