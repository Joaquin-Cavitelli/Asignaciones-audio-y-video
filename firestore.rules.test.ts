/**
 * Security rules test suite specification for Smart Meeting Scheduler.
 * Covers the Dirty Dozen adversarial payloads defined in security_spec.md.
 */

export const DIRTY_DOZEN_CASES = [
  {
    name: 'Unauthenticated create on /people/p1',
    path: 'people/p1',
    operation: 'create',
    auth: null,
    expected: 'PERMISSION_DENIED',
  },
  {
    name: 'Unverified admin email spoof on /tasks/t1',
    path: 'tasks/t1',
    operation: 'create',
    auth: { uid: 'spoof-1', email: 'joakindel95@gmail.com', email_verified: false },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: 'Self-privilege escalation on /admins/attacker',
    path: 'admins/attacker',
    operation: 'create',
    auth: { uid: 'attacker', email: 'attacker@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: 'Shadow field injection on /people/p1',
    path: 'people/p1',
    operation: 'create',
    auth: { uid: 'admin', email: 'joakindel95@gmail.com', email_verified: true },
    payloadExtra: { isSuperUser: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: 'Client timestamp forgery on /meetings/2026-12-01',
    path: 'meetings/2026-12-01',
    operation: 'create',
    auth: { uid: 'admin', email: 'joakindel95@gmail.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: 'Immutable createdAt mutation on /meetings/2026-12-01',
    path: 'meetings/2026-12-01',
    operation: 'update',
    auth: { uid: 'admin', email: 'joakindel95@gmail.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: 'Audit log tampering on /auditLogs/log1',
    path: 'auditLogs/log1',
    operation: 'delete',
    auth: { uid: 'admin', email: 'joakindel95@gmail.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: 'Invalid document ID poisoning on /people/invalid!id',
    path: 'people/invalid!id',
    operation: 'create',
    auth: { uid: 'admin', email: 'joakindel95@gmail.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: 'Array bomb on /people/p1 unavailableDates',
    path: 'people/p1',
    operation: 'create',
    auth: { uid: 'admin', email: 'joakindel95@gmail.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: 'Invalid hex color on /people/p1',
    path: 'people/p1',
    operation: 'create',
    auth: { uid: 'admin', email: 'joakindel95@gmail.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: 'Invalid ISO date format on /meetingExceptions/ex1',
    path: 'meetingExceptions/ex1',
    operation: 'create',
    auth: { uid: 'admin', email: 'joakindel95@gmail.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: 'Blanket list on /auditLogs by non-admin',
    path: 'auditLogs',
    operation: 'list',
    auth: { uid: 'viewer', email: 'viewer@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
];
