import { NextResponse } from "next/server";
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
 * GET /api/kiosk/latest
 * Returns the latest published Zulkan QR Kiosk Android APK metadata from aditya0w0/airapay-releases.
 */
export async function GET() {
  try {
    const res = await fetch(
      `https://api.github.com/repos/${RELEASES_REPO}/releases?per_page=25`,
      {
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": "airapay-kiosk-ota",
        },
        next: { revalidate: 60 },
      }
    );

    if (!res.ok) {
      return NextResponse.json(
        { error: "Gagal memeriksa rilis Kiosk terbaru saat ini." },
        { status: 502 }
      );
    }

    const releases = (await res.json()) as GitHubRelease[];
    const kioskReleases = (Array.isArray(releases) ? releases : [])
      .filter((r) => {
        if (r.draft || r.prerelease) return false;
        if (!/^kiosk-v\d+\.\d+\.\d+$/.test(r.tag_name)) return false;
        return true;
      })
      .map((r) => {
        const version = r.tag_name.replace(/^kiosk-v/, "");
        const apk = (r.assets || []).find((a) => a.name.endsWith(".apk"));
        const sha = (r.assets || []).find((a) => a.name.endsWith(".sha256"));
        return { release: r, version, apk, sha };
      })
      .filter((item) => Boolean(item.apk))
      .sort((a, b) => compareSemver(b.version, a.version));

    const latest = kioskReleases[0];
    if (!latest || !latest.apk) {
      return NextResponse.json({ available: false }, { status: 404 });
    }

    return NextResponse.json(
      {
        available: true,
        version: latest.version,
        tag: latest.release.tag_name,
        name: latest.release.name || `Zulkan QR Kiosk v${latest.version}`,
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
  } catch (error) {
    console.error("Kiosk latest release lookup error:", error);
    return NextResponse.json(
      { error: "Gagal memeriksa pembaruan Kiosk." },
      { status: 500 }
    );
  }
}
