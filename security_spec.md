# Security Specification — Smart Meeting Scheduler

## 1. Data Invariants
1. Only verified administrators (`email_verified == true` and bootstrapped admin email or `/admins/{uid}` document) may create, update, or delete any schedule, team member, task, exception, or configuration document.
2. Audit logs (`/auditLogs/{logId}`) are strictly append-only (`create` by admin only, `update` and `delete` permanently denied) and can only be listed by verified admins.
3. No Personally Identifiable Information (email, phone, address) is stored in public-readable schedule collections (`/people`, `/tasks`, `/settings`, `/meetingExceptions`, `/meetings`).
4. All document IDs must match `^[a-zA-Z0-9_-]+$` and stay within 128 characters.
5. Every string and array field has strict upper bounds, and all `createdAt` / `updatedAt` timestamps must equal `request.time`.
6. Unprivileged users cannot elevate themselves into `/admins/{uid}` or inject shadow fields on any document.
7. Registered Google user profiles (`/registeredUsers/{uid}`) contain PII and are strictly readable only by the profile owner or bootstrapped administrator, and writable only by the matching verified owner (`uid == request.auth.uid` and `email == request.auth.token.email`).

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated Create on `/people/p1`**: Missing `request.auth`.
2. **Unverified Admin Email Spoof on `/tasks/t1`**: `email: "joakindel95@gmail.com"`, `email_verified: false`.
3. **Self-Privilege Escalation on `/admins/{uid}`**: Signed-in non-admin attempts to create `/admins/{uid}` with `role: "admin"`.
4. **Shadow Field Injection on `/people/p1`**: Admin payload includes extra ghost field `isSuperUser: true`.
5. **Client Timestamp Forgery on `/meetings/2026-12-01`**: `createdAt` set to a client-chosen past date instead of `request.time`.
6. **Immutable `createdAt` Mutation on `/meetings/2026-12-01`**: Update modifies `createdAt`.
7. **Audit Log Tampering (`update` / `delete` on `/auditLogs/log1`)**: Even an admin cannot alter or erase historical audit entries.
8. **ID Poisoning on `/people/<200-char-invalid-id!>`**: Fails `isValidId()` regex/length guard.
9. **Array Bomb on `/people/p1`**: `unavailableDates` contains 250 entries (> 200 max) or non-string element at index 0.
10. **Invalid Hex Color on `/people/p1`**: `color: "red"` fails `^#[0-9A-Fa-f]{6}$`.
11. **Invalid Date Format on `/meetingExceptions/ex1`**: `date: "12/01/2026"` fails `YYYY-MM-DD` pattern.
12. **Blanket List of `/auditLogs` or `/registeredUsers` by Non-Admin**: Non-admin attempts `list` query on `/auditLogs` or `/registeredUsers`, or tries to spoof another user's email in `/registeredUsers/{uid}`.
