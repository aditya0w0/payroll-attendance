import { getTransport, type ITransport } from "@/core/transport";
import type { AuditHealthResponse, AuditLogItem } from "@/domain/models";

export interface AuditFilter {
  action?: string;
  query?: string;
  limit?: number;
}

export class AuditService {
  constructor(private readonly transport: ITransport = getTransport()) {}

  async list(filter: AuditFilter = {}): Promise<AuditLogItem[]> {
    const params = new URLSearchParams();
    if (filter.action) params.set("action", filter.action);
    if (filter.query) params.set("query", filter.query);
    if (filter.limit) params.set("limit", String(filter.limit));
    const qs = params.toString();
    const res = await this.transport.request<{ logs: AuditLogItem[] }>({
      method: "GET",
      path: `/api/owner/audit-logs${qs ? `?${qs}` : ""}`,
    });
    return res.logs;
  }

  getHealth(): Promise<AuditHealthResponse> {
    return this.transport.request<AuditHealthResponse>({
      method: "GET",
      path: "/api/owner/audit-logs/health",
    });
  }

  flushOutbox(): Promise<{ flushed?: number; success?: boolean }> {
    return this.transport.request({
      method: "POST",
      path: "/api/owner/audit-logs/flush",
    });
  }

  exportSigned(): Promise<Record<string, unknown>> {
    return this.transport.request<Record<string, unknown>>({
      method: "GET",
      path: "/api/owner/audit-logs/export-signed",
    });
  }
}

export const auditService = new AuditService();
