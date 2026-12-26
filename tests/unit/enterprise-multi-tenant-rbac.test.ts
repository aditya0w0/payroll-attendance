import crypto from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  getCurrentUserMock,
  recordTransactionalAuditLogMock,
  recordAuditLogMock,
  prismaMock,
  txMock,
} = vi.hoisted(() => {
  const tx = {
    $executeRaw: vi.fn(),
    partnerLicense: {
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      updateMany: vi.fn(),
    },
    tenantLicenseKey: {
      findUnique: vi.fn(),
      updateMany: vi.fn(),
      update: vi.fn(),
    },
    organization: {
      create: vi.fn(),
      update: vi.fn(),
    },
    user: {
      findUnique: vi.fn(),
      create: vi.fn(),
    },
    branch: {
      findFirst: vi.fn(),
      create: vi.fn(),
    },
    deductionPolicy: {
      create: vi.fn(),
    },
    shift: {
      create: vi.fn(),
    },
    officeConfig: {
      create: vi.fn(),
    },
    auditLog: {
      findFirst: vi.fn(),
      create: vi.fn(),
    },
    auditOutbox: {
      create: vi.fn(),
    },
  };

  return {
    getCurrentUserMock: vi.fn(),
    recordTransactionalAuditLogMock: vi.fn(),
    recordAuditLogMock: vi.fn(),
    txMock: tx,
    prismaMock: {
      organization: {
        findUnique: vi.fn(),
        findFirst: vi.fn(),
        findMany: vi.fn(),
        update: vi.fn(),
      },
      partnerLicense: {
        findFirst: vi.fn(),
        findUnique: vi.fn(),
      },
      tenantLicenseKey: {
        findFirst: vi.fn(),
        findMany: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
      },
      adminRoleAssignment: {
        findFirst: vi.fn(),
        findMany: vi.fn(),
        findUnique: vi.fn(),
      },
      branch: {
        findFirst: vi.fn(),
        findMany: vi.fn(),
        count: vi.fn(),
        create: vi.fn(),
        delete: vi.fn(),
        groupBy: vi.fn(),
      },
      franchiseNetwork: {
        findFirst: vi.fn(),
        findMany: vi.fn(),
        findUnique: vi.fn(),
      },
      employeeProfile: {
        groupBy: vi.fn(),
        count: vi.fn(),
      },
      attendanceRecord: {
        groupBy: vi.fn(),
      },
      $transaction: vi.fn(async (cb: (t: typeof tx) => Promise<unknown>) => cb(tx)),
    },
  };
});

vi.mock("@/lib/auth", () => ({
  getCurrentUser: getCurrentUserMock,
}));
vi.mock("@/lib/db", () => ({
  prisma: prismaMock,
}));
vi.mock("@/lib/audit", async () => {
  const actual = await vi.importActual<typeof import("@/lib/audit")>("@/lib/audit");
  return {
    ...actual,
    recordAuditLog: recordAuditLogMock,
    recordTransactionalAuditLog: recordTransactionalAuditLogMock,
  };
});

import {
  assertNoPrivilegeEscalation,
  canAccessBranch,
  checkEmployeeSeatQuota,
  checkOrganizationLicense,
  hasPermission,
  isConfiguredPlatformOwnerEmail,
  requireActiveLicenseIssuer,
  requireActivePartnerLicense,
  requireBranchAccess,
  type ResolvedAdminAccess,
} from "@/lib/rbac";
import {
  generatePartnerActivationCode,
  generateTenantLicenseKeyCode,
  hashLicenseCode,
  LicenseError,
  redeemTenantLicenseKeyAtomic,
} from "@/lib/licensing";
import { resetSigningKeysCacheForTesting } from "@/lib/audit-crypto";
import { GET as getFranchiseReport } from "@/app/api/owner/franchise/report/route";
import { GET as getPartnerOverview } from "@/app/api/owner/partner/overview/route";
import { POST as createPartnerKey } from "@/app/api/owner/partner/keys/route";
import { PATCH as patchSubTenant } from "@/app/api/owner/partner/sub-tenants/[id]/route";

describe("Multi-tenant, 2D RBAC, Partner Licensing & Franchise security regressions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const kp = crypto.generateKeyPairSync("ed25519");
    process.env.AUDIT_SIGNING_PRIVATE_KEY = kp.privateKey
      .export({ type: "pkcs8", format: "pem" })
      .toString();
    process.env.AUDIT_SIGNING_PUBLIC_KEY = kp.publicKey
      .export({ type: "spki", format: "pem" })
      .toString();
    resetSigningKeysCacheForTesting();
  });

  describe("2D RBAC & Anti-Privilege Escalation", () => {
    const branchManager: ResolvedAdminAccess = {
      userId: "mgr_1",
      email: "mgr@shop.com",
      username: "mgr1",
      organizationId: "org_a",
      role: "BRANCH_MANAGER",
      scopeType: "SINGLE_BRANCH",
      permissions: ["DASHBOARD_VIEW", "ATTENDANCE_VIEW", "EMPLOYEES_MANAGE"],
      branchIds: ["br_1"],
      isOwner: false,
      isPlatformOwner: false,
      tenantType: "STANDARD",
      licenseStatus: "ACTIVE",
      partnerLicenseId: null,
      partnerStatus: "NONE",
    };

    const orgManager: ResolvedAdminAccess = {
      ...branchManager,
      role: "ORG_MANAGER",
      scopeType: "ORGANIZATION",
      permissions: [
        "DASHBOARD_VIEW",
        "ATTENDANCE_VIEW",
        "EMPLOYEES_MANAGE",
        "ADMINS_MANAGE",
        "BRANCHES_MANAGE",
      ],
      branchIds: null,
    };

    it("enforces cross-branch isolation for SINGLE_BRANCH and SELECTED_BRANCHES managers", () => {
      expect(canAccessBranch(branchManager, "br_1")).toBe(true);
      expect(canAccessBranch(branchManager, "br_2")).toBe(false);
      expect(canAccessBranch(branchManager, null)).toBe(false);

      const denied = requireBranchAccess(branchManager, "br_2");
      expect(denied.ok).toBe(false);
      if (!denied.ok) {
        expect(denied.response.status).toBe(403);
      }
    });

    it("blocks managers from delegating OWNER role, granting PARTNER_LICENSES_MANAGE, or escalating rank/scope", () => {
      // Cannot assign OWNER
      expect(
        assertNoPrivilegeEscalation(orgManager, {
          role: "OWNER",
          scopeType: "ORGANIZATION",
          permissions: ["DASHBOARD_VIEW"],
          branchIds: [],
        }).ok
      ).toBe(false);

      // Cannot modify existing OWNER
      expect(
        assertNoPrivilegeEscalation(orgManager, {
          role: "BRANCH_MANAGER",
          scopeType: "SINGLE_BRANCH",
          permissions: ["DASHBOARD_VIEW"],
          branchIds: ["br_1"],
          existingTargetRole: "OWNER",
        }).ok
      ).toBe(false);

      // Cannot grant PARTNER_LICENSES_MANAGE
      expect(
        assertNoPrivilegeEscalation(orgManager, {
          role: "BRANCH_MANAGER",
          scopeType: "SINGLE_BRANCH",
          permissions: ["DASHBOARD_VIEW", "PARTNER_LICENSES_MANAGE"],
          branchIds: ["br_1"],
        }).ok
      ).toBe(false);

      // Cannot assign role equal or higher than self
      expect(
        assertNoPrivilegeEscalation(orgManager, {
          role: "ORG_MANAGER",
          scopeType: "ORGANIZATION",
          permissions: ["DASHBOARD_VIEW"],
          branchIds: [],
        }).ok
      ).toBe(false);

      // Cannot expand scope outside own branch list
      expect(
        assertNoPrivilegeEscalation(branchManager, {
          role: "SUPERVISOR",
          scopeType: "SINGLE_BRANCH",
          permissions: ["DASHBOARD_VIEW"],
          branchIds: ["br_999"],
        }).ok
      ).toBe(false);

      // Cannot grant permission self doesn't hold
      expect(
        assertNoPrivilegeEscalation(branchManager, {
          role: "SUPERVISOR",
          scopeType: "SINGLE_BRANCH",
          permissions: ["PAYROLL_MANAGE"],
          branchIds: ["br_1"],
        }).ok
      ).toBe(false);
    });

    it("blocks STANDARD tenant owners and non-active PARTNER owners from Partner Key Management", async () => {
      const standardOwner: ResolvedAdminAccess = {
        ...orgManager,
        role: "OWNER",
        isOwner: true,
        tenantType: "STANDARD",
        partnerStatus: "NONE",
      };
      expect(hasPermission(standardOwner, "PARTNER_LICENSES_MANAGE")).toBe(false);

      getCurrentUserMock.mockResolvedValue({
        user: { id: "u_std", username: "std_owner", role: "OWNER", organizationId: "org_std" },
      });
      prismaMock.organization.findUnique.mockResolvedValue({
        id: "org_std",
        tenantType: "STANDARD",
        licenseStatus: "ACTIVE",
        licenseExpiresAt: null,
      });

      const req = new Request("http://localhost/api/owner/partner/overview");
      const guard = await requireActivePartnerLicense(req);
      expect(guard.ok).toBe(false);
      if (!guard.ok) expect(guard.response.status).toBe(403);

      const res = await getPartnerOverview(req);
      expect(res.status).toBe(403);
    });

    it("blocks Partner from updating a sub-tenant that belongs to a different partner", async () => {
      getCurrentUserMock.mockResolvedValue({
        user: { id: "u_p1", username: "partner1", role: "OWNER", organizationId: "org_p1" },
      });
      prismaMock.organization.findUnique.mockResolvedValue({
        id: "org_p1",
        tenantType: "PARTNER",
        licenseStatus: "ACTIVE",
        licenseExpiresAt: null,
      });
      prismaMock.partnerLicense.findFirst.mockResolvedValue({
        id: "pl_1",
        status: "ACTIVE",
        expiresAt: null,
      });
      prismaMock.organization.findFirst.mockResolvedValue(null);

      const res = await patchSubTenant(
        new Request("http://localhost/api/owner/partner/sub-tenants/org_other", {
          method: "PATCH",
          body: JSON.stringify({ licenseStatus: "SUSPENDED" }),
        }),
        { params: Promise.resolve({ id: "org_other" }) }
      );
      expect(res.status).toBe(404);
    });

    it("grants PLATFORM_OWNER unlimited key-issuer authority without needing a PartnerLicense row", async () => {
      getCurrentUserMock.mockResolvedValue({
        user: { id: "u_buyer", email: "buyer@airapay.id", username: "buyer", role: "OWNER", organizationId: "org_buyer" },
      });
      prismaMock.organization.findUnique.mockResolvedValue({
        id: "org_buyer",
        tenantType: "PLATFORM_OWNER",
        licenseStatus: "ACTIVE",
        licenseExpiresAt: null,
        parentPartnerOrgId: null,
      });

      const issuer = await requireActiveLicenseIssuer(
        new Request("http://localhost/api/owner/partner/overview")
      );
      expect(issuer.ok).toBe(true);
      if (issuer.ok) {
        expect(issuer.isPlatformOwner).toBe(true);
        expect(issuer.partnerLicenseId).toBeNull();
      }
    });

    it("enforces suspended/expired workspace license and maxEmployees seat quota", async () => {
      prismaMock.organization.findUnique.mockResolvedValueOnce({
        tenantType: "STANDARD",
        licenseStatus: "SUSPENDED",
        licenseExpiresAt: null,
        maxEmployees: 25,
      });
      const susp = await checkOrganizationLicense("org_susp");
      expect(susp.ok).toBe(false);
      if (!susp.ok) expect(susp.status).toBe("SUSPENDED");

      prismaMock.organization.findUnique.mockResolvedValueOnce({
        tenantType: "STANDARD",
        licenseStatus: "ACTIVE",
        licenseExpiresAt: new Date(Date.now() - 60_000),
        maxEmployees: 25,
      });
      const exp = await checkOrganizationLicense("org_exp");
      expect(exp.ok).toBe(false);
      if (!exp.ok) expect(exp.status).toBe("EXPIRED");

      prismaMock.organization.findUnique.mockResolvedValueOnce({
        tenantType: "STANDARD",
        licenseStatus: "ACTIVE",
        licenseExpiresAt: null,
        maxEmployees: 5,
      });
      prismaMock.employeeProfile.count.mockResolvedValueOnce(5);
      const full = await checkEmployeeSeatQuota("org_full");
      expect(full.ok).toBe(false);
      if (!full.ok) expect(full.response.status).toBe(403);

      // Platform owner has unlimited seats
      prismaMock.organization.findUnique.mockResolvedValueOnce({
        tenantType: "PLATFORM_OWNER",
        licenseStatus: "ACTIVE",
        licenseExpiresAt: null,
        maxEmployees: 5,
      });
      const unlimited = await checkEmployeeSeatQuota("org_platform");
      expect(unlimited.ok).toBe(true);
    });

    it("recognizes only configured env PLATFORM_OWNER_EMAILS with no hardcoded dev backdoor", () => {
      const prev = process.env.PLATFORM_OWNER_EMAILS;
      try {
        delete process.env.PLATFORM_OWNER_EMAILS;
        expect(isConfiguredPlatformOwnerEmail("onlyhentai545@gmail.com")).toBe(false);
        expect(isConfiguredPlatformOwnerEmail("random-client@example.com")).toBe(false);

        process.env.PLATFORM_OWNER_EMAILS = "buyer@company.com, SecondOwner@Company.com ";
        expect(isConfiguredPlatformOwnerEmail("buyer@company.com")).toBe(true);
        expect(isConfiguredPlatformOwnerEmail("BUYER@COMPANY.COM")).toBe(true);
        expect(isConfiguredPlatformOwnerEmail("secondowner@company.com")).toBe(true);
        expect(isConfiguredPlatformOwnerEmail("random-client@example.com")).toBe(false);
      } finally {
        if (prev === undefined) {
          delete process.env.PLATFORM_OWNER_EMAILS;
        } else {
          process.env.PLATFORM_OWNER_EMAILS = prev;
        }
      }
    });

    it("blocks PARTNER reseller from issuing PLATFORM_OWNER Master Owner keys", async () => {
      getCurrentUserMock.mockResolvedValue({
        user: { id: "u_reseller", email: "reseller@example.com", username: "reseller", role: "OWNER", organizationId: "org_reseller" },
      });
      prismaMock.organization.findUnique.mockResolvedValue({
        id: "org_reseller",
        tenantType: "PARTNER",
        licenseStatus: "ACTIVE",
        licenseExpiresAt: null,
        parentPartnerOrgId: "org_buyer",
      });
      prismaMock.partnerLicense.findFirst.mockResolvedValue({
        id: "pl_reseller",
        status: "ACTIVE",
        expiresAt: null,
      });

      const res = await createPartnerKey(
        new Request("http://localhost/api/owner/partner/keys", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            targetTenantType: "PLATFORM_OWNER",
            planCode: "ENTERPRISE",
            maxEmployees: 0,
            durationDays: 0,
          }),
        })
      );
      expect(res.status).toBe(403);
    });
  });

  describe("Partner Licensing atomic redemption & race conditions", () => {
    it("hashes normalized codes deterministically and generates prefixed unambiguous keys", () => {
      const k = generateTenantLicenseKeyCode();
      expect(k.raw).toMatch(/^AIRA-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/);
      expect(k.hash).toBe(hashLicenseCode(`  ${k.raw.toLowerCase()}  `));

      const p = generatePartnerActivationCode();
      expect(p.raw).toMatch(/^PART-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/);
      expect(p.prefix).toContain("••••");
    });

    it("rejects concurrent double-redemption when conditional updateMany returns count 0", async () => {
      const k = generateTenantLicenseKeyCode();
      txMock.tenantLicenseKey.findUnique.mockResolvedValue({
        id: "key_1",
        partnerLicenseId: "pl_1",
        keyHash: k.hash,
        keyPrefix: k.prefix,
        planCode: "STANDARD",
        maxEmployees: 25,
        durationDays: 365,
        status: "AVAILABLE",
        expiresAt: new Date(Date.now() + 86_400_000),
        partnerLicense: {
          id: "pl_1",
          organizationId: "org_partner",
          status: "ACTIVE",
          maxSubTenants: 10,
          usedSubTenants: 2,
          maxSeatPool: 250,
          allocatedSeats: 50,
          expiresAt: null,
        },
      });
      txMock.user.findUnique.mockResolvedValue(null);
      txMock.tenantLicenseKey.updateMany.mockResolvedValue({ count: 0 }); // lost race!

      await expect(
        redeemTenantLicenseKeyAtomic({
          licenseKey: k.raw,
          businessName: "Toko Race",
          ownerEmail: "race@example.com",
          mode: "SELF_SERVICE",
        })
      ).rejects.toThrow(LicenseError);
    });

    it("rejects redemption when partner seat pool quota would be exceeded", async () => {
      const k = generateTenantLicenseKeyCode();
      txMock.tenantLicenseKey.findUnique.mockResolvedValue({
        id: "key_2",
        partnerLicenseId: "pl_1",
        keyHash: k.hash,
        keyPrefix: k.prefix,
        planCode: "PRO",
        maxEmployees: 50,
        durationDays: 365,
        status: "AVAILABLE",
        expiresAt: null,
        partnerLicense: {
          id: "pl_1",
          organizationId: "org_partner",
          status: "ACTIVE",
          maxSubTenants: 10,
          usedSubTenants: 2,
          maxSeatPool: 100,
          allocatedSeats: 80, // only 20 left < 50 requested
          expiresAt: null,
        },
      });

      await expect(
        redeemTenantLicenseKeyAtomic({
          licenseKey: k.raw,
          businessName: "Toko Overquota",
          ownerEmail: "over@example.com",
          mode: "SELF_SERVICE",
        })
      ).rejects.toThrow(/seat pool quota exceeded/i);
    });

    it("rejects redemption when partner license is suspended", async () => {
      const k = generateTenantLicenseKeyCode();
      txMock.tenantLicenseKey.findUnique.mockResolvedValue({
        id: "key_3",
        partnerLicenseId: "pl_susp",
        keyHash: k.hash,
        keyPrefix: k.prefix,
        planCode: "STANDARD",
        maxEmployees: 10,
        durationDays: 365,
        status: "AVAILABLE",
        expiresAt: null,
        partnerLicense: {
          id: "pl_susp",
          organizationId: "org_partner",
          status: "SUSPENDED",
          maxSubTenants: 10,
          usedSubTenants: 0,
          maxSeatPool: 100,
          allocatedSeats: 0,
          expiresAt: null,
        },
      });

      await expect(
        redeemTenantLicenseKeyAtomic({
          licenseKey: k.raw,
          businessName: "Toko Suspended",
          ownerEmail: "susp@example.com",
          mode: "SELF_SERVICE",
        })
      ).rejects.toThrow(/not active/i);
    });
  });

  describe("Franchise privacy boundary (aggregate-only)", () => {
    it("returns strictly aggregate KPIs and excludes non-consenting outlets, salaries, PII, and devices", async () => {
      getCurrentUserMock.mockResolvedValue({
        user: { id: "u_f1", username: "hq", role: "OWNER", organizationId: "org_hq" },
      });
      prismaMock.organization.findUnique.mockResolvedValue({
        id: "org_hq",
        tenantType: "STANDARD",
        licenseStatus: "ACTIVE",
        licenseExpiresAt: null,
      });
      prismaMock.franchiseNetwork.findFirst.mockResolvedValue({
        id: "net_1",
        name: "Kopi Group",
        code: "FRN-KOPI-1234",
        memberships: [
          {
            organizationId: "org_hq",
            status: "ACTIVE",
            shareAggregateMetrics: true,
            organization: { id: "org_hq", name: "HQ Outlet", locationLabel: "Jakarta", timezone: "Asia/Jakarta" },
          },
          {
            organizationId: "org_private",
            status: "ACTIVE",
            shareAggregateMetrics: false,
            organization: { id: "org_private", name: "Private Outlet", locationLabel: "Bandung", timezone: "Asia/Jakarta" },
          },
        ],
      });
      prismaMock.employeeProfile.groupBy.mockResolvedValue([
        { organizationId: "org_hq", _count: { _all: 10 } },
      ]);
      prismaMock.branch.groupBy.mockResolvedValue([
        { organizationId: "org_hq", _count: { _all: 2 } },
      ]);
      const todayKey = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Jakarta",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date());
      prismaMock.attendanceRecord.groupBy.mockResolvedValue([
        { organizationId: "org_hq", shiftDate: todayKey, status: "COMPLETED", _count: { _all: 7 } },
        { organizationId: "org_hq", shiftDate: todayKey, status: "LATE_COMPLETED", _count: { _all: 2 } },
        { organizationId: "org_hq", shiftDate: todayKey, status: "EXCEPTION", _count: { _all: 3 } },
        { organizationId: "org_hq", shiftDate: todayKey, status: "REJECTED", _count: { _all: 2 } },
      ]);

      const res = await getFranchiseReport(new Request("http://localhost/api/owner/franchise/report"));
      expect(res.status).toBe(200);
      const body = await res.json();

      expect(body.privacyMode).toBe("AGGREGATE_ONLY");
      expect(body.summary.totalOutlets).toBe(2);
      expect(body.summary.consentedOutlets).toBe(1);
      expect(body.outlets).toHaveLength(1);
      expect(body.outlets[0].organizationId).toBe("org_hq");
      expect(body.outlets[0].presentToday).toBe(9);
      expect(body.outlets[0].attendanceRatePercent).toBe(90);

      const serialized = JSON.stringify(body).toLowerCase();
      expect(serialized).not.toContain("private outlet");
      expect(serialized).not.toContain("salary");
      expect(serialized).not.toContain("bankaccount");
      expect(serialized).not.toContain("devicefingerprint");
      expect(serialized).not.toContain("auditlog");
    });
  });

  describe("Per-tenant AuditLog hash-chain isolation", () => {
    it("allocates independent sequence numbers and advisory locks per organizationId", async () => {
      const { recordTransactionalAuditLog: realRecordTransactionalAuditLog } =
        await vi.importActual<typeof import("@/lib/audit")>("@/lib/audit");
      txMock.auditLog.findFirst.mockResolvedValue(null);
      txMock.auditLog.create.mockImplementation(async ({ data }) => ({ id: `log_${data.organizationId}`, ...data }));
      txMock.auditOutbox.create.mockResolvedValue({ id: "out_1" });

      const a = await realRecordTransactionalAuditLog(txMock, {
        organizationId: "org_alpha",
        actorRole: "OWNER",
        actorName: "alpha",
        action: "BRANCH_CREATED",
        targetEntity: "BRANCH",
        targetId: "br_a",
      });
      const b = await realRecordTransactionalAuditLog(txMock, {
        organizationId: "org_beta",
        actorRole: "OWNER",
        actorName: "beta",
        action: "BRANCH_CREATED",
        targetEntity: "BRANCH",
        targetId: "br_b",
      });

      expect(a.sequenceNumber).toBe(1);
      expect(b.sequenceNumber).toBe(1);
      expect(a.previousHash).toBe(
        "GENESIS_ANCHOR_0000000000000000000000000000000000000000000000000000000000000000"
      );
      expect(b.previousHash).toBe(a.previousHash);
      expect(a.currentHash).not.toBe(b.currentHash);

      expect(txMock.auditLog.findFirst).toHaveBeenNthCalledWith(1, {
        where: { organizationId: "org_alpha" },
        orderBy: { sequenceNumber: "desc" },
        select: { sequenceNumber: true, currentHash: true },
      });
      expect(txMock.auditLog.findFirst).toHaveBeenNthCalledWith(2, {
        where: { organizationId: "org_beta" },
        orderBy: { sequenceNumber: "desc" },
        select: { sequenceNumber: true, currentHash: true },
      });
    });
  });
});
