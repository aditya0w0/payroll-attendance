import { getTransport, type ITransport } from "@/core/transport";
import type { DeviceRegistrationItem, DeviceUnlockRequestItem } from "@/domain/models";

export interface DevicesResponse {
  devices: DeviceRegistrationItem[];
  unlockRequests: DeviceUnlockRequestItem[];
}

export class DeviceService {
  constructor(private readonly transport: ITransport = getTransport()) {}

  list(): Promise<DevicesResponse> {
    return this.transport.request<DevicesResponse>({
      method: "GET",
      path: "/api/owner/devices",
    });
  }

  approveRequest(requestId: string): Promise<{ success: boolean }> {
    return this.transport.request({
      method: "POST",
      path: "/api/owner/devices",
      body: { action: "APPROVE_UNLOCK", requestId },
    });
  }

  rejectRequest(requestId: string, reason?: string): Promise<{ success: boolean }> {
    return this.transport.request({
      method: "POST",
      path: "/api/owner/devices",
      body: { action: "REJECT_UNLOCK", requestId, reason },
    });
  }

  resetDevice(userId: string, reason?: string): Promise<{ success: boolean }> {
    return this.transport.request({
      method: "POST",
      path: "/api/owner/devices",
      body: { action: "RESET_DEVICE", userId, reason },
    });
  }

  revokeAccess(userId: string, reason?: string): Promise<{ success: boolean }> {
    return this.transport.request({
      method: "POST",
      path: "/api/owner/devices",
      body: { action: "REVOKE_ACCESS", userId, reason },
    });
  }
}

export const deviceService = new DeviceService();
