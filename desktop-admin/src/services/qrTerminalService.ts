import { getTransport, type ITransport } from "@/core/transport";
import type { QrChallengeResponse } from "@/domain/models";

export interface KioskDisplayTokenItem {
  id: string;
  label: string;
  codePrefix: string;
  branchId?: string | null;
  isActive: boolean;
  lastSeenAt?: string | null;
  createdAt: string;
  revokedAt?: string | null;
  branch?: { id: string; name: string } | null;
}

export interface CreatedKioskDisplayResponse {
  success: boolean;
  display: KioskDisplayTokenItem;
  token: string;
  kioskUrl: string;
  pairingPayload: string;
}

export class QrTerminalService {
  constructor(private readonly transport: ITransport = getTransport()) {}

  getActiveChallenge(): Promise<QrChallengeResponse> {
    return this.transport.request<QrChallengeResponse>({
      method: "GET",
      path: "/api/qr/active",
    });
  }

  async listDisplayTokens(): Promise<KioskDisplayTokenItem[]> {
    const res = await this.transport.request<{ tokens: KioskDisplayTokenItem[] }>({
      method: "GET",
      path: "/api/owner/kiosk-tokens",
    });
    return res.tokens ?? [];
  }

  createDisplayToken(input: {
    label: string;
    branchId?: string | null;
  }): Promise<CreatedKioskDisplayResponse> {
    return this.transport.request<CreatedKioskDisplayResponse>({
      method: "POST",
      path: "/api/owner/kiosk-tokens",
      body: input,
    });
  }

  revokeDisplayToken(id: string): Promise<{ success: boolean }> {
    return this.transport.request<{ success: boolean }>({
      method: "DELETE",
      path: `/api/owner/kiosk-tokens?id=${encodeURIComponent(id)}`,
    });
  }
}

export const qrTerminalService = new QrTerminalService();
