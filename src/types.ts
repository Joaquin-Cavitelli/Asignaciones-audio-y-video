import type { Timestamp } from 'firebase/firestore';

export interface TaskDefinition {
  id: string;
  name: string;
  order: number;
  active: boolean;
  isPublic: boolean;
  createdAt?: Timestamp | unknown;
  updatedAt?: Timestamp | unknown;
}

export interface TeamPerson {
  id: string;
  name: string;
  color: string;
  active: boolean;
  joinedAt: string; // YYYY-MM-DD
  enabledTaskIds: string[];
  unavailableDates: string[]; // YYYY-MM-DD[]
  aliases: string[];
  workloadPercent?: number; // 100 | 75 | 50 | 25
  workloadNote?: string;
  isPublic: boolean;
  createdAt?: Timestamp | unknown;
  updatedAt?: Timestamp | unknown;
}

export interface MicrofonistaPerson {
  id: string;
  name: string;
  group: string;
  order: number;
  notes?: string;
  isPublic: boolean;
  createdAt?: Timestamp | unknown;
  updatedAt?: Timestamp | unknown;
}

export interface TechnicalAssignment {
  taskId: string;
  personId: string | null;
  locked: boolean;
  manualOverride: boolean;
  reason: string;
}

export interface AdditionalAssignment {
  id: string;
  personId: string;
  personName: string;
  assignmentType: string;
  source: 'pdf' | 'manual';
}

export interface MeetingRecord {
  id: string; // YYYY-MM-DD
  date: string; // YYYY-MM-DD
  title: string;
  isSpecial: boolean;
  assignments: TechnicalAssignment[];
  additionalAssignments: AdditionalAssignment[];
  isPublic: boolean;
  createdAt?: Timestamp | unknown;
  updatedAt?: Timestamp | unknown;
}

export interface GeneralSettings {
  habitualDays: number[]; // 0=Dom..6=Sáb
  meetingTime: string; // HH:MM
  organizationName: string;
  extraAssignmentTypes?: string[];
  isPublic: boolean;
  updatedAt?: Timestamp | unknown;
}

export interface MeetingException {
  id: string;
  date: string; // YYYY-MM-DD
  type: 'cancel' | 'special';
  label: string;
  isPublic: boolean;
  createdAt?: Timestamp | unknown;
  updatedAt?: Timestamp | unknown;
}

export type AuditActionType =
  | 'schedule_generate'
  | 'assignment_edit'
  | 'pdf_import'
  | 'person_change'
  | 'config_change'
  | 'seed_data'
  | 'schedule_archive'
  | 'schedule_clear';

export interface AuditLog {
  id: string;
  action: AuditActionType;
  summary: string;
  actorEmail: string;
  affectedDates: string[];
  createdAt?: Timestamp | unknown;
}

export interface RegisteredUser {
  id: string;
  uid: string;
  email: string;
  displayName: string;
  photoURL: string;
  createdAt?: Timestamp | unknown;
  lastLoginAt?: Timestamp | unknown;
}

export interface AdminUserRecord {
  id: string;
  email: string;
  role: 'admin';
  createdAt?: Timestamp | unknown;
}

export interface SnapshotTaskRef {
  id: string;
  name: string;
  order: number;
}

export interface SnapshotPersonRef {
  id: string;
  name: string;
  color: string;
}

export interface SnapshotMeetingEntry {
  date: string;
  title: string;
  isSpecial: boolean;
  assignments: TechnicalAssignment[];
  additionalAssignments: AdditionalAssignment[];
}

export interface ScheduleSnapshot {
  id: string;
  label: string;
  reason: 'archived_before_clear' | 'manual_snapshot';
  clearMode: 'delete_all' | 'clear_tech_only' | 'none';
  dateFrom: string;
  dateTo: string;
  meetingCount: number;
  actorEmail: string;
  tasksSnapshot: SnapshotTaskRef[];
  peopleSnapshot: SnapshotPersonRef[];
  meetings: SnapshotMeetingEntry[];
  isPublic: boolean;
  createdAt?: Timestamp | unknown;
}

export interface ParsedPdfAssignment {
  id: string;
  rawPersonName: string;
  matchedPersonId: string | null;
  confidence: 'high' | 'medium' | 'low';
  assignmentType: string;
  section?: string;
  omitted?: boolean;
}

export interface ParsedPdfMeeting {
  id: string;
  date: string;
  rawDateLabel: string;
  meetingTitle: string;
  meetingKind: 'midweek' | 'weekend';
  additionalAssignments: ParsedPdfAssignment[];
}

export interface CandidateEvaluation {
  personId: string;
  personName: string;
  color: string;
  hasAdditionalAssignment: boolean;
  additionalLabels: string[];
  totalTechCount: number;
  taskCount: number;
  daysSinceLastTech: number | null;
  sameTaskAsLastTime: boolean;
  workedPreviousMeeting: boolean;
  score: number;
}

export interface GeneratedSlotResult {
  date: string;
  taskId: string;
  personId: string | null;
  locked: boolean;
  manualOverride: boolean;
  reason: string;
  conflict: boolean;
  candidates: CandidateEvaluation[];
}

export interface PersonStats {
  personId: string;
  totalTech: number;
  perTask: Record<string, number>;
  totalAdditional: number;
  lastTechDate: string | null;
  lastTaskId: string | null;
  recentHistory: Array<{
    date: string;
    kind: 'tech' | 'additional';
    label: string;
    taskId?: string;
  }>;
}
