import { NextResponse } from "next/server";
import fs from "fs/promises";
import path from "path";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const manifestPath = path.join(process.cwd(), "public", "updates", "latest.json");
    const raw = await fs.readFile(manifestPath, "utf8");
    const parsed = JSON.parse(raw);

    return NextResponse.json(parsed, {
      status: 200,
      headers: {
        "Cache-Control": "no-store, max-age=0",
      },
    });
  } catch (error: unknown) {
    const err = error as NodeJS.ErrnoException;
    if (err?.code === "ENOENT") {
      // Standard Tauri v2 updater response when no update manifest is published yet
      return new NextResponse(null, {
        status: 204,
        headers: {
          "Cache-Control": "no-store, max-age=0",
        },
      });
    }
    console.error("Failed to serve desktop OTA manifest:", error);
    return NextResponse.json(
      { error: "Failed to load desktop update manifest" },
      { status: 500 }
    );
  }
}
