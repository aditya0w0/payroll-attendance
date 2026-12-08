import { getTransport, type ITransport } from "@/core/transport";
import type { QrChallengeResponse } from "@/domain/models";

export class QrTerminalService {
  constructor(private readonly transport: ITransport = getTransport()) {}

  getActiveChallenge(): Promise<QrChallengeResponse> {
    return this.transport.request<QrChallengeResponse>({
      method: "GET",
      path: "/api/qr/active",
    });
  }
}

export const qrTerminalService = new QrTerminalService();
