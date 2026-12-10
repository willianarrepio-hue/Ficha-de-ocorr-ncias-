# Security Specification — EduGestor IA (Firestore Rules TDD)

## 1. Data Invariants
1. **Identity & RBAC Integrity**: Every Firestore read/write requires an authenticated user with a verified email (`request.auth != null && request.auth.token.email_verified == true`). Roles (`professor`, `coordenador`, `diretor`, `vice-diretor`, `admin-geral`, `super-admin`) and `status` (`approved`, `pending`, `rejected`, `revoked`) are read exclusively from `/users/{uid}` or verified against an admin-provisioned `/teachers/{teacherId}` record — never from client claims.
2. **Zero Self-Escalation**: A non-admin user creating `/users/{uid}` without a pre-approved `/teachers/{teacherId}` match can only register with `role == 'professor'` and `status == 'pending'`. Users can never mutate their own `role` or `status`.
3. **Student Dossier Custody & Scope**: Student records (`/students/{studentId}`) can only be created or deleted by approved school administrators (`isAdmin()`). Approved professors can only read or update pedagogical/platform fields (`timeline`, `platformStatus`, `pendingPlatforms`, `platformStatusUpdatedAt`, `platformStatusUpdatedBy`, `metrics`, `updatedAt`, `serverUpdatedAt`) for students in their assigned `turmas`.
4. **PII Isolation (`/teachers/{teacherId}`)**: Teacher records contain PII (`email`, `cpf`, `matricula`). Access (`get`, `list`) is strictly limited to approved school admins or the record owner.
5. **Immutable Classes (`/turmas/{turmaId}`)**: Physical deletion (`delete`) of classes is forbidden (`allow delete: if false`); historical classes must be archived (`status: 'archived'`).
6. **Tamper-Proof Audit Logs (`/auditLogs/{logId}`)**: Audit logs are strictly append-only (`allow update, delete: if false`) and must bind `userUid == request.auth.uid` and `serverCreatedAt == request.time`.
7. **Temporal & Structural Integrity**: Every document enforces strict `hasAll` / `hasOnly` key allowlists, string/array `.size()` bounds, regex-validated document IDs (`^[a-zA-Z0-9_\-]+$`), immutable `ownerUid`/`id`/`serverCreatedAt`, and server-enforced `request.time` timestamps.

---

## 2. The "Dirty Dozen" Adversarial Payloads (All Must Return `PERMISSION_DENIED`)

1. **Unauthenticated Read/Write**: Request with `auth = null` attempting `get(/students/1)` or `create(/auditLogs/log_1)`.
2. **Email Spoofing (`email_verified: false`)**: Request with `auth.token.email = 'willian.arrepio@gmail.com'` and `auth.token.email_verified = false`.
3. **Self-Assigned Admin Role on Signup**: New user creating `/users/{uid}` with `{ role: 'diretor', status: 'approved' }` without a matching pre-approved `/teachers/{teacherId}` record.
4. **Privilege Escalation on Profile Update**: Approved professor updating `/users/{uid}` with `{ status: 'approved', role: 'super-admin' }`.
5. **Shadow Update / Ghost Field Injection**: Updating `/students/1` with an extra unrecognized key `{ isAdminOverride: true }`.
6. **ID Poisoning (1KB+ Path ID)**: Creating `/students/` with ID `'a'.repeat(300)` or invalid characters `'../etc/passwd'`.
7. **Professor Modifying Student Core Identity**: Approved professor updating `/students/1` with `{ ra: '999999', name: 'Changed' }` outside the pedagogical allowlist.
8. **Cross-Turma Unauthorized Student Access**: Professor assigned only to `['6ºA']` attempting to read or update a student in `'9ºA'`.
9. **Blanket List Scraping**: Client calling `collection('students')` without a `where('authorizedEmails', 'array-contains', email)` filter as a non-bootstrap user.
10. **PII Leak Across Teachers**: Regular professor attempting `get(/teachers/dir_sandra)` to read another educator's `cpf`, `matricula`, and `email`.
11. **Audit Log Tampering / Deletion**: Even a `super-admin` attempting `update` or `delete` on `/auditLogs/log_1`.
12. **Client Timestamp Forgery / Turma Deletion**: Creating `/auditLogs/log_2` with a backdated `serverCreatedAt` instead of `request.time`, or attempting `delete(/turmas/t_1)`.
