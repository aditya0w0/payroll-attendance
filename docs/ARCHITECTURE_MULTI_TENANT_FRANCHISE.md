# AiraPay — Multi-Tenant, Organizational Hierarchy & Franchise Architecture Plan

## 1. Approved Architecture Decisions

- **Phase 0 (Clean Baseline):** Selectively revert the earlier Ed25519 / API-Key Management draft while preserving unrelated repository files.
- **Sub-Tenant Onboarding (Both Flows):**
  1. **Self-Service (`/activate-license`):** Buyer enters a valid resale license key, registers their company, and creates their initial Owner account.
  2. **Partner-Provisioned:** Partner creates a new Sub-Tenant through their dashboard and sends an invitation to the customer's designated Owner.
  - Both flows MUST invoke the same backend tenant provisioning and atomic license redemption service to prevent duplicate redemption or inconsistent state.
- **Partner Access After Activation (Permanent While Active):**
  - Once a Partner Owner activates their Partner License Code, License Key Management remains accessible without an additional per-session PIN as long as `PartnerLicense.status === "ACTIVE"` and not expired.
  - Suspended, revoked, or expired Partner Licenses immediately lose access to Partner Key Management via server-side authorization checks.
- **Branding:** Update admin header branding from `CyberGuard` to `AiraPay` without unnecessarily redesigning unrelated UI components.

---

## 2. Current Single-Tenant Coupling Audit

The current AiraPay codebase assumes a single organization in PostgreSQL. Before implementing Sub-Tenants, Branches, or Partner Licenses, these exact single-tenant assumptions must be refactored:

| Area | Current Implementation | Multi-Tenant & Branch Refactor Target |
| :--- | :--- | :--- |
| **Tenant Root** | No `Tenant` or `Branch` table; `User` has no `tenantId` | Add `Tenant` (isolation root) and `Branch` (operational unit) with mandatory `tenantId` FKs |
| **Office Geofence & WiFi** | `prisma.officeConfig.findFirst({ orderBy: { createdAt: "desc" } })` in `src/app/api/owner/office-config/route.ts` and `src/lib/attendance-scan-handler.ts` | Scope `OfficeConfig` to `tenantId` and `branchId` |
| **QR Attendance Terminal** | Global `QRChallenge` in `src/lib/qr.ts` | Bind `QRChallenge` to `tenantId` and `branchId`; reject cross-tenant and unauthorized branch scans |
| **Unique Constraints** | `EmployeeProfile.employeeId @unique`, `PayrollPeriod @@unique([year, month])`, `AuditLog.sequenceNumber @unique` | Composite uniques: `@@unique([tenantId, employeeId])`, `@@unique([tenantId, year, month])`, `@@unique([tenantId, sequenceNumber])` |
| **Audit Hash Chain** | Single global `pg_advisory_xact_lock(74839201)` and single sequence chain in `src/lib/audit.ts` | Per-tenant advisory lock (`hashtext(tenantId)`) and independent per-tenant SHA-256 + Ed25519 hash chain |
| **Owner API Queries** | `/api/owner/*` queries full tables without tenant or branch filters | Enforce server-derived `tenantId` on all queries and `branchId` scope on branch-scoped operations |

---

## 3. Organizational Hierarchy & Two-Dimensional Authorization

```text
Platform Admin
  └── Company / Organization (Tenant)
       ├── Owner
       ├── Organization Manager
       ├── Regional / Area Manager
       ├── Branch A
       │    ├── Branch Manager
       │    ├── Supervisor
       │    └── Employees
       ├── Branch B
       │    ├── Branch Manager
       │    └── Employees
       └── Branch C
```

### Role vs. Scope Separation

Authorization MUST NOT rely on an explosion of hardcoded roles. Separate authorization into two dimensions:

- **Role / Permissions:** What can the user do?
- **Scope:** Where can the user do it (`ORGANIZATION`, `SELECTED_BRANCHES`, or `SINGLE_BRANCH`)?

### Role Matrix

| Role | Default Scope | Capabilities & Restrictions |
| :--- | :--- | :--- |
| **Owner** | Organization-wide | Full control of the tenant, all branches, managers, employees, payroll, attendance, settings, and partner licenses (if `PARTNER` tenant). Cannot be demoted or removed by delegated managers. |
| **Organization Manager** | Organization-wide (or restricted) | Manages assigned organizational operations per granular permissions. Cannot access platform-level or reseller Key Management. |
| **Regional / Area Manager** | Multiple assigned branches | Manages only explicitly assigned branches. Zero access to unassigned branches. |
| **Branch Manager** | Single assigned branch | Manages employees, attendance, shifts, and branch-level operations within assigned branch per permissions. |
| **Supervisor** | Single or selected branches | Restricted operational permissions (e.g., attendance monitoring and corrections). |
| **Employee** | Self only | Personal attendance and employee portal (`/employee`) only. |

---

## 4. Branch Architecture

A `Tenant` owns zero or more `Branch` entities (Head Office can be represented as a standard branch when physical attendance tracking is required, while organization-wide permissions never depend on having a Head Office branch).

Requirements:
- Every `Branch` belongs to exactly one `Tenant`.
- Employees can be assigned to a specific `Branch`.
- Geofence coordinates, radius, and office WiFi IP configuration support branch-level overrides/configs.
- QR terminals (`QRChallenge`) bind strictly to `(tenantId, branchId)`.
- `AttendanceRecord` records the `branchId` where attendance occurred.
- Branch-scoped managers can never query or mutate another branch's data.
- Owners retain consolidated organization-wide payroll and reporting with optional branch filtering.

---

## 5. Franchise Architecture (Separate from Branches)

Company-owned branches and franchise businesses are distinct models:

- **Branches:** Owned and operated by a single `Tenant`.
- **Franchisees:** Independently operated `Tenant` entities, each with its own Owner, managers, employees, payroll, attendance, devices, and audit logs.

```text
Franchise Network
  ├── Franchisor (Tenant)
  ├── Franchise A (Independent Tenant)
  │    ├── Owner A
  │    ├── Manager A
  │    └── Employees
  ├── Franchise B (Independent Tenant)
  │    ├── Owner B
  │    └── Employees
  └── Franchise C (Independent Tenant)
```

Isolation rules:
- Modeled separately via `FranchiseNetwork` and `FranchiseMembership` (never reuse `parentPartnerId`, which represents commercial reseller licensing only).
- A single `Tenant` may independently hold both a commercial reseller relationship (`parentPartnerId`) and a `FranchiseMembership`.
- Franchisors receive ONLY explicitly authorized aggregate metrics and franchise metadata (e.g., headcount counts, aggregate attendance rates).
- Franchisors MUST NOT receive access to individual employee salaries, detailed attendance records, device fingerprints, or internal tenant audit logs.

---

## 6. Database & Guard Architecture (PostgreSQL / Prisma)

Core models to introduce/extend:
- `Tenant`: Security and operational isolation boundary (`type`: `PLATFORM | PARTNER | STANDARD`, `status`, `parentPartnerId`, `planCode`, `maxEmployees`, `licenseExpiresAt`).
- `Branch`: Physical/operational branch belonging to one `Tenant`.
- `User`: Authenticated identity scoped to `Tenant` (with `TenantMembership` if multi-tenant identity is required).
- `RoleAssignment` + `RoleBranchScope` + `AdminPermission`: Two-dimensional RBAC (`Role` + `Scope` + granular permission flags).
- `PartnerLicense`: Reseller activation code hash, status (`PENDING_ACTIVATION | ACTIVE | SUSPENDED | REVOKED | EXPIRED`), sub-tenant quota, seat pool quota, expiry.
- `TenantLicenseKey`: Resale license keys generated by Partners (`keyHash`, `keyPrefix`, `planCode`, `maxEmployees`, `durationDays`, `status`, `redeemedByTenantId`).
- `FranchiseNetwork` & `FranchiseMembership`: Independent franchise network relationships and explicit aggregate-reporting consent flags.

### Reusable Server-Side Guards

Never trust client-supplied `tenantId`, `branchId`, role, or permission values:
- `requireTenantPermission(req, permission)`
- `requireBranchAccess(req, branchId)`
- `requireActivePartnerLicense(req)`

Privilege escalation invariants:
- Delegated managers cannot escalate their own permissions, expand their own branch scope, modify Owner accounts, access another Tenant, or access Partner Key Management.
- Normal (`STANDARD`) tenants see zero Partner Key Management UI or endpoints; all Partner APIs independently enforce server-side `PARTNER` tenant + active `PartnerLicense`.

---

## 7. Partner Reseller Licensing

- **Platform Admin:** Creates `PartnerLicense` records, defines sub-tenant and total employee seat quotas, and issues one-time Partner Activation Codes (stored as SHA-256 hash).
- **Partner Owner:**
  - Activates the Partner License via the activation code.
  - Generates and revokes `TenantLicenseKey` resale keys within atomic PostgreSQL quota transactions (`SELECT ... FOR UPDATE` / conditional updates).
  - Views provisioned Sub-Tenant license/billing metadata (name, status, seat count vs limit, plan, expiry) and suspends/renews sub-tenant licenses.
  - Never accesses a Sub-Tenant's operational payroll, attendance, or employee PII.

---

## 8. Phased Implementation Roadmap

### Phase 0 — Clean Baseline
- Inspect repository state (`git status`, `git diff`).
- Selectively revert only the previous Ed25519 / API-Key draft.
- Preserve unrelated workspace files.

### Phase 1 — Multi-Tenant & Branch Foundation
- Introduce `Tenant` and `Branch` models.
- Add `tenantId` (and `branchId` where applicable) to tenant-owned tables with safe backward-compatible migrations.
- Refactor `/api/owner/*`, `/api/employee/*`, and `/api/qr/*` to enforce server-derived `tenantId` and `branchId`.
- Convert audit hash chains and unique constraints to per-tenant isolation.
- Update header branding from `CyberGuard` to `AiraPay`.

### Phase 2 — Organizational Management
- Implement Owner + delegated Manager role assignments with `ORGANIZATION` / `SELECTED_BRANCHES` / `SINGLE_BRANCH` scopes and granular permissions.
- Implement `requireTenantPermission` and `requireBranchAccess` guards.
- Build `/owner/admins` management UI for normal and partner tenants.
- Enforce anti-escalation rules.

### Phase 3 — Partner Licensing
- Implement `PartnerLicense` and `TenantLicenseKey`.
- Implement Partner License activation (visible strictly to `PARTNER` tenants; completely absent for `STANDARD` tenants).
- Implement atomic quota allocation and shared provisioning/redemption service for both `/activate-license` (self-service) and Partner-provisioned sub-tenant onboarding.
- Build Partner License Key Management dashboard.

### Phase 4 — Franchise Network
- Introduce `FranchiseNetwork` and `FranchiseMembership`.
- Build authorized aggregate reporting endpoints and franchisor overview UI.
- Enforce strict franchise privacy boundaries (no individual salaries, attendance rows, devices, or audit logs).

### Phase 5 — Security & Verification
- Unit & security regression suites:
  - Cross-tenant isolation tests
  - Cross-branch access tests
  - Manager privilege escalation tests
  - Franchise privacy boundary tests
  - Concurrent license redemption & quota race-condition tests
- Verification: Prisma schema/migration checks, `npm run typecheck`, `npm run test:unit`, and `npm run build`.
