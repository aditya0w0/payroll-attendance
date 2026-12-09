import { NextResponse } from "next/server";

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

function compareSemver(a: string, b: string): number {
  const pa = a.split(".").map((n) => parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/**
 * GET /api/mobile/latest
 * Returns the latest published Android Employee APK metadata from aditya0w0/airapay-releases
 * so the Flutter native app can check, download, and install in-place OTA updates cleanly.
 */
export async function GET() {
  try {
    const res = await fetch(
      `https://api.github.com/repos/${RELEASES_REPO}/releases?per_page=20`,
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
      .filter((r) => !r.draft && !r.prerelease && /^android-v\d+\.\d+\.\d+/.test(r.tag_name))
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
      return NextResponse.json({ available: false }, { status: 404 });
    }

    return NextResponse.json(
      {
        available: true,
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
