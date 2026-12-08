import { getTransport, type ITransport } from "@/core/transport";
import type { OrganizationInfo } from "@/domain/models";

export interface UpdateOrganizationInput {
  name?: string;
  locationLabel?: string | null;
  timezone?: string;
  regenerateJoinCode?: boolean;
}

export function formatTenantDisplay(name: string, locationLabel?: string | null): string {
  const cleanName = name.trim();
  const cleanLoc = (locationLabel || "").trim();
  return cleanLoc ? `${cleanName} — ${cleanLoc}` : cleanName;
}

export class OrganizationService {
  constructor(private readonly transport: ITransport = getTransport()) {}

  async get(): Promise<OrganizationInfo> {
    const res = await this.transport.request<{ organization: OrganizationInfo }>({
      method: "GET",
      path: "/api/owner/organization",
    });
    return res.organization;
  }

  async update(input: UpdateOrganizationInput): Promise<OrganizationInfo> {
    const res = await this.transport.request<{ organization: OrganizationInfo }>({
      method: "PATCH",
      path: "/api/owner/organization",
      body: input,
    });
    return res.organization;
  }
}

export const organizationService = new OrganizationService();
