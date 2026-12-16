import { NextRequest, NextResponse } from "next/server";
import { compareSemver } from "@/lib/semver";

export const dynamic = "force-dynamic";

const RELEASES_REPO = "aditya0w0/airapay-releases";

interface GitHubReleaseAsset {
  name: string;
  size: number;
  browser_download_url: string;
}

interface GitHubRelease {
  tag_name: string;
  name: string;
  body?: string | null;
  draft?: boolean;
  prerelease?: boolean;
  published_at?: string;
  html_url?: string;
  assets?: GitHubReleaseAsset[];
}

/**
 * GET /api/mobile/latest?channel=stable|beta
 * Returns the latest published Android Employee APK metadata from aditya0w0/airapay-releases.
 * - channel=stable (default): strictly excludes prereleases / -beta / -rc tags.
 * - channel=beta: includes prereleases and returns the highest SemVer 2.0 release.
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
          "User-Agent": "airapay-mobile-ota",
        },
        next: { revalidate: 60 },
      }
    );

    if (!res.ok) {
      return NextResponse.json(
        { error: "Unable to query latest mobile release right now." },
        { status: 502 }
      );
    }

    const releases = (await res.json()) as GitHubRelease[];
    const androidReleases = (Array.isArray(releases) ? releases : [])
      .filter((r) => {
        if (r.draft) return false;
        if (!/^android-v\d+\.\d+\.\d+/.test(r.tag_name)) return false;
        const version = r.tag_name.replace(/^android-v/, "");
        const isBeta = Boolean(r.prerelease) || version.includes("-");
        if (channel === "stable" && isBeta) return false;
        return true;
      })
      .map((r) => {
        const version = r.tag_name.replace(/^android-v/, "");
        const apk = (r.assets || []).find((a) => a.name.endsWith(".apk"));
        const sha = (r.assets || []).find((a) => a.name.endsWith(".sha256"));
        return { release: r, version, apk, sha };
      })
      .filter((item) => Boolean(item.apk))
      .sort((a, b) => compareSemver(b.version, a.version));

    const latest = androidReleases[0];
    if (!latest || !latest.apk) {
      return NextResponse.json({ available: false, channel }, { status: 404 });
    }

    return NextResponse.json(
      {
        available: true,
        channel,
        prerelease: Boolean(latest.release.prerelease) || latest.version.includes("-"),
        version: latest.version,
        tag: latest.release.tag_name,
        name: latest.release.name || `AiraPay Employee Android v${latest.version}`,
        notes: (latest.release.body || "").trim(),
        downloadUrl: latest.apk.browser_download_url,
        fileName: latest.apk.name,
        sizeBytes: latest.apk.size,
        sha256Url: latest.sha?.browser_download_url || null,
        releaseUrl: latest.release.html_url || null,
        publishedAt: latest.release.published_at || null,
      },
      {
        headers: {
          "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300",
        },
      }
    );
  } catch (error: any) {
    console.error("Mobile latest release lookup error:", error);
    return NextResponse.json(
      { error: "Failed to check for mobile updates." },
      { status: 500 }
    );
  }
}
