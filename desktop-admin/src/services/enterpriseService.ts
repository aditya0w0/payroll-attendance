import { getTransport, type ITransport } from "@/core/transport";
import type {
  AdminAccessInfo,
  AdminRole,
  AdminScopeType,
  BranchItem,
  DelegatedAdminItem,
  FranchiseJoinedItem,
  FranchiseNetworkItem,
  FranchiseReportResponse,
  OwnerAccountItem,
  PartnerLicenseSummary,
  SubTenantSummary,
  TenantLicenseKeyItem,
} from "@/domain/models";

export class AccessService {
  constructor(private readonly transport: ITransport = getTransport()) {}

  async get(): Promise<{ access: AdminAccessInfo; branches: Array<{ id: string; name: string; code: string; isDefault: boolean }> }> {
    return this.transport.request({
      method: "GET",
      path: "/api/owner/access",
    });
  }
}

export class BranchService {
  constructor(private readonly transport: ITransport = getTransport()) {}

  async list(): Promise<BranchItem[]> {
    const res = await this.transport.request<{ branches: BranchItem[] }>({
      method: "GET",
      path: "/api/owner/branches",
    });
    return res.branches;
  }

  async create(input: { name: string; code?: string; address?: string | null }): Promise<BranchItem> {
    const res = await this.transport.request<{ branch: BranchItem }>({
      method: "POST",
      path: "/api/owner/branches",
      body: input,
    });
    return res.branch;
  }

  async update(id: string, input: { name?: string; address?: string | null; isActive?: boolean }): Promise<BranchItem> {
    const res = await this.transport.request<{ branch: BranchItem }>({
      method: "PATCH",
      path: `/api/owner/branches/${id}`,
      body: input,
    });
    return res.branch;
  }

  async remove(id: string): Promise<void> {
    await this.transport.request({
      method: "DELETE",
      path: `/api/owner/branches/${id}`,
    });
  }
}

export class AdminAccessService {
  constructor(private readonly transport: ITransport = getTransport()) {}

  async list(): Promise<{ owners: OwnerAccountItem[]; admins: DelegatedAdminItem[] }> {
    return this.transport.request({
      method: "GET",
      path: "/api/owner/admins",
    });
  }

  async create(input: {
    email: string;
    name?: string;
    password?: string;
    role: Exclude<AdminRole, "OWNER">;
    scopeType: AdminScopeType;
    branchIds: string[];
    permissions?: string[];
  }): Promise<DelegatedAdminItem> {
    const res = await this.transport.request<{ admin: DelegatedAdminItem }>({
      method: "POST",
      path: "/api/owner/admins",
      body: input,
    });
    return res.admin;
  }

  async update(
    id: string,
    input: {
      role?: Exclude<AdminRole, "OWNER">;
      scopeType?: AdminScopeType;
      branchIds?: string[];
      permissions?: string[];
      status?: "ACTIVE" | "SUSPENDED" | "REVOKED";
    }
  ): Promise<DelegatedAdminItem> {
    const res = await this.transport.request<{ admin: DelegatedAdminItem }>({
      method: "PATCH",
      path: `/api/owner/admins/${id}`,
      body: input,
    });
    return res.admin;
  }

  async remove(id: string): Promise<void> {
    await this.transport.request({
      method: "DELETE",
      path: `/api/owner/admins/${id}`,
    });
  }
}

export class PartnerLicenseService {
  constructor(private readonly transport: ITransport = getTransport()) {}

  async activate(activationCode: string): Promise<{ success: boolean }> {
    return this.transport.request({
      method: "POST",
      path: "/api/owner/partner/activate",
      body: { activationCode },
    });
  }

  async getOverview(): Promise<{
    issuerMode: "PLATFORM_OWNER" | "PARTNER";
    partnerLicense: PartnerLicenseSummary;
    keys: TenantLicenseKeyItem[];
    subTenants: SubTenantSummary[];
  }> {
    return this.transport.request({
      method: "GET",
      path: "/api/owner/partner/overview",
    });
  }

  async generateKey(input: {
    label?: string;
    targetTenantType: "STANDARD" | "PARTNER" | "PLATFORM_OWNER";
    planCode: "STARTER" | "STANDARD" | "PRO" | "ENTERPRISE";
    maxEmployees: number;
    partnerMaxSubTenants?: number;
    partnerMaxSeatPool?: number;
    durationDays: number;
    keyExpiresInDays: number;
  }): Promise<{ key: TenantLicenseKeyItem; plaintextKey: string }> {
    return this.transport.request({
      method: "POST",
      path: "/api/owner/partner/keys",
      body: input,
    });
  }

  async revokeKey(id: string): Promise<void> {
    await this.transport.request({
      method: "POST",
      path: `/api/owner/partner/keys/${id}/revoke`,
    });
  }

  async provisionSubTenant(input: {
    licenseKey: string;
    businessName: string;
    ownerEmail: string;
    ownerName?: string;
    password?: string;
  }): Promise<{ success: boolean; subTenant: SubTenantSummary }> {
    return this.transport.request({
      method: "POST",
      path: "/api/owner/partner/sub-tenants",
      body: input,
    });
  }

  async updateSubTenant(
    id: string,
    input: {
      licenseStatus?: "ACTIVE" | "SUSPENDED" | "EXPIRED";
      extendDays?: number;
      maxEmployees?: number;
    }
  ): Promise<{ subTenant: SubTenantSummary }> {
    return this.transport.request({
      method: "PATCH",
      path: `/api/owner/partner/sub-tenants/${id}`,
      body: input,
    });
  }
}

export class FranchiseService {
  constructor(private readonly transport: ITransport = getTransport()) {}

  async list(): Promise<{
    ownedNetworks: FranchiseNetworkItem[];
    joinedMemberships: FranchiseJoinedItem[];
  }> {
    return this.transport.request({
      method: "GET",
      path: "/api/owner/franchise",
    });
  }

  async create(input: { name: string; description?: string }): Promise<{ network: { id: string; name: string; code: string } }> {
    return this.transport.request({
      method: "POST",
      path: "/api/owner/franchise",
      body: input,
    });
  }

  async join(input: { code: string; shareAggregateMetrics: boolean }): Promise<void> {
    await this.transport.request({
      method: "POST",
      path: "/api/owner/franchise/join",
      body: input,
    });
  }

  async updateMembership(
    id: string,
    input: { shareAggregateMetrics?: boolean; status?: "ACTIVE" | "REVOKED" }
  ): Promise<void> {
    await this.transport.request({
      method: "PATCH",
      path: `/api/owner/franchise/members/${id}`,
      body: input,
    });
  }

  async getReport(networkId?: string): Promise<FranchiseReportResponse> {
    const query = networkId ? `?networkId=${encodeURIComponent(networkId)}` : "";
    return this.transport.request({
      method: "GET",
      path: `/api/owner/franchise/report${query}`,
    });
  }
}

export const accessService = new AccessService();
export const branchService = new BranchService();
export const adminAccessService = new AdminAccessService();
export const partnerLicenseService = new PartnerLicenseService();
export const franchiseService = new FranchiseService();
