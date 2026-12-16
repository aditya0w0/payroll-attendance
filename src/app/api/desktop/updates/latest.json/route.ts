import { NextRequest, NextResponse } from "next/server";
import { compareSemver } from "@/lib/semver";

export const dynamic = "force-dynamic";

const RELEASES_REPO = "aditya0w0/airapay-releases";

interface GitHubAsset {
  name: string;
  browser_download_url: string;
}

interface GitHubRelease {
  tag_name: string;
  name?: string;
  body?: string | null;
  draft?: boolean;
  prerelease?: boolean;
  published_at?: string;
  html_url?: string;
  assets?: GitHubAsset[];
}

/**
 * GET /api/desktop/updates/latest.json?channel=stable|beta
 * Serves channel-aware Tauri v2 updater manifest from aditya0w0/airapay-releases.
 */
export async function GET(req: NextRequest) {
  try {
    const channelParam = req.nextUrl?.searchParams?.get("channel")?.toLowerCase();
    const channel: "stable" | "beta" = channelParam === "beta" ? "beta" : "stable";

    const res = await fetch(
      `https://api.github.com/repos/${RELEASES_REPO}/releases?per_page=25`,
      {
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": "airapay-desktop-ota",
        },
        next: { revalidate: 60 },
      }
    );

    if (!res.ok) {
      return NextResponse.json(
        { error: "Unable to query desktop releases right now." },
        { status: 502 }
      );
    }

    const releases = (await res.json()) as GitHubRelease[];
    const desktopReleases = (Array.isArray(releases) ? releases : [])
      .filter((r) => {
        if (r.draft) return false;
        if (!/^v\d+\.\d+\.\d+/.test(r.tag_name)) return false;
        const version = r.tag_name.replace(/^v/, "");
        const isBeta = Boolean(r.prerelease) || version.includes("-");
        if (channel === "stable" && isBeta) return false;
        return true;
      })
      .map((r) => ({
        release: r,
        version: r.tag_name.replace(/^v/, ""),
      }))
      .sort((a, b) => compareSemver(b.version, a.version));

    const latest = desktopReleases[0];
    if (!latest) {
      return new NextResponse(null, { status: 204 });
    }

    const assets = latest.release.assets || [];
    const manifestAsset = assets.find((a) => a.name === "latest.json");
    if (manifestAsset) {
      const mRes = await fetch(manifestAsset.browser_download_url, {
        headers: { "User-Agent": "airapay-desktop-ota" },
        next: { revalidate: 60 },
      });
      if (mRes.ok) {
        const parsed = await mRes.json();
        return NextResponse.json(
          {
            ...parsed,
            channel,
            releaseUrl: latest.release.html_url || null,
          },
          {
            status: 200,
            headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300" },
          }
        );
      }
    }

    const winExe = assets.find((a) => a.name.endsWith("-setup.exe"));
    const macArm = assets.find((a) => a.name.endsWith("_aarch64.dmg"));
    const macX64 = assets.find((a) => a.name.endsWith("_x64.dmg"));

    return NextResponse.json(
      {
        version: latest.version,
        channel,
        notes: (latest.release.body || "").trim(),
        pub_date: latest.release.published_at || new Date().toISOString(),
        releaseUrl: latest.release.html_url || null,
        platforms: {},
        installers: {
          "windows-x86_64": winExe?.browser_download_url || null,
          "darwin-aarch64": macArm?.browser_download_url || null,
          "darwin-x86_64": macX64?.browser_download_url || null,
        },
      },
      {
        status: 200,
        headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300" },
      }
    );
  } catch (error: unknown) {
    console.error("Failed to serve desktop OTA manifest:", error);
    return NextResponse.json(
      { error: "Failed to load desktop update manifest" },
      { status: 500 }
    );
  }
}
