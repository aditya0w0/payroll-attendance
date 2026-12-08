import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { createSessionMock, recordAuditLogMock, prismaMock } = vi.hoisted(() => ({
  createSessionMock: vi.fn(),
  recordAuditLogMock: vi.fn(),
  prismaMock: {
    user: {
      findUnique: vi.fn(),
    },
  },
}));

vi.mock("@/lib/auth", () => ({
  createSession: createSessionMock,
}));

vi.mock("@/lib/db", () => ({
  prisma: prismaMock,
}));

vi.mock("@/lib/audit", () => ({
  recordAuditLog: recordAuditLogMock,
}));

import { POST } from "@/app/api/auth/auth0/exchange/route";

describe("POST /api/auth/auth0/exchange", () => {
  const originalEnv = { ...process.env };
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.AUTH0_DOMAIN = "cyberguard.us.auth0.com";
    process.env.AUTH0_CLIENT_ID = "client_abc123";
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    global.fetch = originalFetch;
  });

  it("returns 503 when AUTH0_DOMAIN or AUTH0_CLIENT_ID is missing", async () => {
    delete process.env.AUTH0_DOMAIN;

    const req = new Request("http://localhost:3000/api/auth/auth0/exchange", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ accessToken: "valid_access_token_123" }),
    });

    const res = await POST(req);
    expect(res.status).toBe(503);
    const data = await res.json();
    expect(data.error).toContain("Auth0 is not configured");
  });

  it("returns 403 when Google account email is not verified", async () => {
    global.fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          sub: "google-oauth2|123",
          email: "owner@company.com",
          email_verified: false,
        }),
        { status: 200 }
      )
    ) as unknown as typeof fetch;

    const req = new Request("http://localhost:3000/api/auth/auth0/exchange", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ accessToken: "valid_access_token_123" }),
    });

    const res = await POST(req);
    expect(res.status).toBe(403);
    const data = await res.json();
    expect(data.error).toContain("verified");
  });

  it("returns 403 when user is not an active OWNER", async () => {
    global.fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          sub: "google-oauth2|123",
          email: "staff@company.com",
          email_verified: true,
        }),
        { status: 200 }
      )
    ) as unknown as typeof fetch;

    prismaMock.user.findUnique.mockResolvedValue({
      id: "usr_1",
      email: "staff@company.com",
      username: "staff",
      role: "EMPLOYEE",
      status: "ACTIVE",
      employeeProfile: null,
    });

    const req = new Request("http://localhost:3000/api/auth/auth0/exchange", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ accessToken: "valid_access_token_123" }),
    });

    const res = await POST(req);
    expect(res.status).toBe(403);
    expect(createSessionMock).not.toHaveBeenCalled();
  });

  it("returns 200 with session token and records audit log for active OWNER", async () => {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
    const payload = Buffer.from(
      JSON.stringify({
        iss: "https://cyberguard.us.auth0.com/",
        aud: "client_abc123",
        sub: "google-oauth2|999",
        exp,
      })
    ).toString("base64url");
    const idToken = `${header}.${payload}.sig`;

    global.fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          sub: "google-oauth2|999",
          email: "owner@company.com",
          email_verified: true,
          name: "Adi Owner",
          picture: "https://example.com/avatar.png",
        }),
        { status: 200 }
      )
    ) as unknown as typeof fetch;

    prismaMock.user.findUnique.mockResolvedValue({
      id: "usr_owner",
      email: "owner@company.com",
      username: "owner",
      role: "OWNER",
      status: "ACTIVE",
      organizationId: "org_owner",
      employeeProfile: null,
    });
    createSessionMock.mockResolvedValue("sess_token_xyz");

    const req = new Request("http://localhost:3000/api/auth/auth0/exchange", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        accessToken: "valid_access_token_123",
        idToken,
        deviceName: "MacBook Pro",
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.token).toBe("sess_token_xyz");
    expect(data.user.role).toBe("OWNER");
    expect(createSessionMock).toHaveBeenCalledWith("usr_owner", "tauri_admin_desktop");
    expect(recordAuditLogMock).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: "usr_owner",
        action: "AUTH_AUTH0_GOOGLE_LOGIN",
      })
    );
  });
});
