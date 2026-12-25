import { getTransport, type ITransport } from "@/core/transport";
import type { AppConfig, AuthSession } from "@/domain/models";

export class AuthService {
  constructor(private readonly transport: ITransport = getTransport()) {}

  get isNativeDesktop(): boolean {
    return this.transport.isNativeDesktop;
  }

  getConfig(): Promise<AppConfig> {
    return this.transport.getConfig();
  }

  saveConfig(config: AppConfig): Promise<AppConfig> {
    return this.transport.saveConfig(config);
  }

  restoreSession(): Promise<AuthSession> {
    return this.transport.restoreSession();
  }

  loginWithGoogle(): Promise<AuthSession> {
    return this.transport.loginWithGoogle();
  }

  activateOwner(activationToken: string, activationCode: string): Promise<AuthSession> {
    return this.transport.activateOwner(activationToken, activationCode);
  }

  loginWithCredentials(identifier: string, password: string): Promise<AuthSession> {
    return this.transport.loginWithCredentials(identifier, password);
  }

  logout(): Promise<void> {
    return this.transport.logout();
  }

  setPassword(newPassword: string): Promise<{ success: boolean; message?: string }> {
    return this.transport.request({
      method: "POST",
      path: "/api/owner/password",
      body: { newPassword },
    });
  }
}

export const authService = new AuthService();
