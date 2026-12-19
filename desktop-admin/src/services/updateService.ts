import { getTransport, type ITransport } from "@/core/transport";
import type { UpdateChannel, UpdateInfo, UpdateProgress } from "@/domain/models";

export class UpdateService {
  constructor(private readonly transport: ITransport = getTransport()) {}

  get isSupported(): boolean {
    return this.transport.isNativeDesktop;
  }

  check(channel: UpdateChannel = "stable"): Promise<UpdateInfo> {
    return this.transport.checkForUpdate(channel);
  }

  downloadAndInstall(autoRelaunch = false, channel: UpdateChannel = "stable"): Promise<boolean> {
    return this.transport.downloadAndInstallUpdate(autoRelaunch, channel);
  }

  relaunch(): Promise<void> {
    return this.transport.relaunchApp();
  }

  subscribeProgress(cb: (progress: UpdateProgress) => void): Promise<() => void> {
    return this.transport.onUpdateProgress(cb);
  }
}

export const updateService = new UpdateService();
