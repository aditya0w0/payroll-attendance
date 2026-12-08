import { getTransport, type ITransport } from "@/core/transport";
import type { UpdateInfo, UpdateProgress } from "@/domain/models";

export class UpdateService {
  constructor(private readonly transport: ITransport = getTransport()) {}

  get isSupported(): boolean {
    return this.transport.isNativeDesktop;
  }

  check(): Promise<UpdateInfo> {
    return this.transport.checkForUpdate();
  }

  downloadAndInstall(autoRelaunch = false): Promise<boolean> {
    return this.transport.downloadAndInstallUpdate(autoRelaunch);
  }

  relaunch(): Promise<void> {
    return this.transport.relaunchApp();
  }

  subscribeProgress(cb: (progress: UpdateProgress) => void): Promise<() => void> {
    return this.transport.onUpdateProgress(cb);
  }
}

export const updateService = new UpdateService();
