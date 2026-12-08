import { execSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const desktopRoot = path.resolve(__dirname, "..");
const repoRoot = path.resolve(desktopRoot, "..");

const DEFAULT_RELEASES_REPO = "aditya0w0/airapay-releases";

function parseArg(flag, fallback) {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && process.argv[idx + 1]) {
    return process.argv[idx + 1];
  }
  return fallback;
}

function hasFlag(flag) {
  return process.argv.includes(flag);
}

function resolveGitHubToken() {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN.trim();
  if (process.env.GH_TOKEN) return process.env.GH_TOKEN.trim();
  try {
    const out = execSync('printf "protocol=https\\nhost=github.com\\n\\n" | git credential fill', {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    const match = out.match(/^password=(.+)$/m);
    if (match?.[1]) return match[1].trim();
  } catch {
    // Ignore credential helper errors
  }
  return "";
}

async function ghFetch(url, token, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      "User-Agent": "airapay-ota-publisher",
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(options.headers || {}),
    },
  });
  return res;
}

async function ensurePublicReleasesRepo(repoSlug, token) {
  const [owner, repo] = repoSlug.split("/");
  if (!owner || !repo) {
    throw new Error(`Invalid --repo "${repoSlug}". Expected "owner/repo".`);
  }

  const check = await ghFetch(`https://api.github.com/repos/${owner}/${repo}`, token);
  if (check.status === 200) {
    const info = await check.json();
    if (info.private) {
      throw new Error(
        `Repository ${repoSlug} is private! Tauri OTA updates require a public releases-only repo (with zero source code).`
      );
    }
    return;
  }

  if (check.status !== 404) {
    const txt = await check.text();
    throw new Error(`Failed to inspect ${repoSlug} (${check.status}): ${txt}`);
  }

  console.log(`Creating public releases-only repository ${repoSlug}...`);
  const createRes = await ghFetch("https://api.github.com/user/repos", token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: repo,
      description:
        "Signed desktop release artifacts & OTA manifests for AiraPay Admin (binaries only — source code is private).",
      private: false,
      auto_init: true,
      has_issues: false,
      has_projects: false,
      has_wiki: false,
    }),
  });

  if (!createRes.ok) {
    const txt = await createRes.text();
    throw new Error(`Failed to create ${repoSlug} (${createRes.status}): ${txt}`);
  }

  // Brief pause so GitHub finishes initializing the default branch before creating a release
  await new Promise((r) => setTimeout(r, 1500));
  console.log(`Created public repository https://github.com/${repoSlug}`);
}

async function publishToGitHubRelease({ repoSlug, version, notes, archivePath, archiveName, manifestJson, token }) {
  await ensurePublicReleasesRepo(repoSlug, token);

  const tag = `v${version}`;
  let release = null;

  const existingRes = await ghFetch(
    `https://api.github.com/repos/${repoSlug}/releases/tags/${encodeURIComponent(tag)}`,
    token
  );
  if (existingRes.status === 200) {
    release = await existingRes.json();
    console.log(`Updating existing GitHub Release ${tag} on ${repoSlug}...`);
    await ghFetch(`https://api.github.com/repos/${repoSlug}/releases/${release.id}`, token, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: `AiraPay Admin ${tag}`,
        body: notes,
        draft: false,
        prerelease: false,
      }),
    });
  } else {
    console.log(`Creating GitHub Release ${tag} on ${repoSlug}...`);
    const createRes = await ghFetch(`https://api.github.com/repos/${repoSlug}/releases`, token, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        tag_name: tag,
        name: `AiraPay Admin ${tag}`,
        body: notes,
        draft: false,
        prerelease: false,
      }),
    });
    if (!createRes.ok) {
      const txt = await createRes.text();
      throw new Error(`Failed to create GitHub release ${tag} (${createRes.status}): ${txt}`);
    }
    release = await createRes.json();
  }

  const uploadBase = String(release.upload_url).replace(/\{.*$/, "");

  // Delete any existing asset with the same filename before re-uploading
  const assetsRes = await ghFetch(
    `https://api.github.com/repos/${repoSlug}/releases/${release.id}/assets`,
    token
  );
  const existingAssets = assetsRes.ok ? await assetsRes.json() : [];

  async function uploadAsset(name, buffer, contentType) {
    const dup = existingAssets.find((a) => a.name === name);
    if (dup) {
      await ghFetch(`https://api.github.com/repos/${repoSlug}/releases/assets/${dup.id}`, token, {
        method: "DELETE",
      });
    }
    const res = await ghFetch(`${uploadBase}?name=${encodeURIComponent(name)}`, token, {
      method: "POST",
      headers: {
        "Content-Type": contentType,
        "Content-Length": String(buffer.length),
      },
      body: buffer,
    });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`Failed to upload asset ${name} (${res.status}): ${txt}`);
    }
    return res.json();
  }

  console.log(`Uploading ${archiveName} (${(fs.statSync(archivePath).size / 1024 / 1024).toFixed(2)} MB)...`);
  await uploadAsset(archiveName, fs.readFileSync(archivePath), "application/gzip");

  console.log("Uploading latest.json manifest...");
  await uploadAsset("latest.json", Buffer.from(manifestJson, "utf8"), "application/json");

  return {
    releaseUrl: release.html_url,
    manifestUrl: `https://github.com/${repoSlug}/releases/latest/download/latest.json`,
  };
}

async function main() {
  const tauriConfPath = path.join(desktopRoot, "src-tauri", "tauri.conf.json");
  const pkgJsonPath = path.join(desktopRoot, "package.json");
  const cargoTomlPath = path.join(desktopRoot, "src-tauri", "Cargo.toml");
  const tauriConf = JSON.parse(fs.readFileSync(tauriConfPath, "utf8"));
  const pkgJson = JSON.parse(fs.readFileSync(pkgJsonPath, "utf8"));

  if (parseArg("--bump", "") === "patch") {
    const parts = String(tauriConf.version).split(".").map((n) => parseInt(n, 10) || 0);
    while (parts.length < 3) parts.push(0);
    parts[2] += 1;
    const nextVersion = parts.join(".");
    tauriConf.version = nextVersion;
    pkgJson.version = nextVersion;
    fs.writeFileSync(tauriConfPath, `${JSON.stringify(tauriConf, null, 2)}\n`, "utf8");
    fs.writeFileSync(pkgJsonPath, `${JSON.stringify(pkgJson, null, 2)}\n`, "utf8");
    if (fs.existsSync(cargoTomlPath)) {
      const cargo = fs.readFileSync(cargoTomlPath, "utf8");
      const updatedCargo = cargo.replace(/^version\s*=\s*"[^"]+"/m, `version = "${nextVersion}"`);
      fs.writeFileSync(cargoTomlPath, updatedCargo, "utf8");
    }
    console.log(`Bumped version to ${nextVersion}`);
  }

  const version = tauriConf.version;
  const notes = parseArg("--notes", `AiraPay Admin v${version} release`);
  const localOnly = hasFlag("--local");
  const repoSlug = parseArg("--repo", process.env.AIRAPAY_RELEASES_REPO || DEFAULT_RELEASES_REPO);

  const keyPath =
    process.env.TAURI_SIGNING_PRIVATE_KEY_PATH || path.join(os.homedir(), ".tauri", "airapay.key");
  const privateKey =
    process.env.TAURI_SIGNING_PRIVATE_KEY ||
    (fs.existsSync(keyPath) ? fs.readFileSync(keyPath, "utf8").trim() : "");

  if (!privateKey) {
    console.error("Missing TAURI_SIGNING_PRIVATE_KEY and ~/.tauri/airapay.key not found.");
    process.exit(1);
  }

  const ghToken = localOnly ? "" : resolveGitHubToken();
  if (!localOnly && !ghToken) {
    console.error(
      "Missing GitHub token. Set GITHUB_TOKEN (or sign in via git credential helper), or pass --local for local-only staging."
    );
    process.exit(1);
  }

  console.log(`Building signed Intel macOS OTA release for AiraPay Admin v${version}...`);

  const env = {
    ...process.env,
    PATH: `${path.join(os.homedir(), ".cargo", "bin")}:${process.env.PATH || ""}`,
    TAURI_SIGNING_PRIVATE_KEY: privateKey,
    TAURI_SIGNING_PRIVATE_KEY_PASSWORD: process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ?? "",
  };

  execSync("npx tauri build --target x86_64-apple-darwin --bundles app", {
    cwd: desktopRoot,
    env,
    stdio: "inherit",
  });

  const macosBundleDir = path.join(
    desktopRoot,
    "src-tauri",
    "target",
    "x86_64-apple-darwin",
    "release",
    "bundle",
    "macos"
  );

  const tarPath = path.join(macosBundleDir, "AiraPay Admin.app.tar.gz");
  const sigPath = `${tarPath}.sig`;

  if (!fs.existsSync(tarPath) || !fs.existsSync(sigPath)) {
    console.error("Expected updater tarball or .sig file was not generated:", tarPath);
    process.exit(1);
  }

  const signature = fs.readFileSync(sigPath, "utf8").trim();
  const updatesDir = path.join(repoRoot, "public", "updates");
  fs.mkdirSync(updatesDir, { recursive: true });

  const archiveName = `AiraPay-Admin_${version}_x64.app.tar.gz`;
  const destTarPath = path.join(updatesDir, archiveName);
  fs.copyFileSync(tarPath, destTarPath);

  const downloadUrl = localOnly
    ? `${parseArg("--base-url", "http://localhost:3000").replace(/\/+$/, "")}/updates/${archiveName}`
    : `https://github.com/${repoSlug}/releases/download/v${version}/${archiveName}`;

  const manifest = {
    version,
    notes,
    pub_date: new Date().toISOString(),
    platforms: {
      "darwin-x86_64": {
        signature,
        url: downloadUrl,
      },
    },
  };

  const manifestJson = `${JSON.stringify(manifest, null, 2)}\n`;
  const manifestPath = path.join(updatesDir, "latest.json");
  fs.writeFileSync(manifestPath, manifestJson, "utf8");

  if (!localOnly) {
    const published = await publishToGitHubRelease({
      repoSlug,
      version,
      notes,
      archivePath: destTarPath,
      archiveName,
      manifestJson,
      token: ghToken,
    });
    console.log("\nGitHub OTA release published:");
    console.log(`- Release : ${published.releaseUrl}`);
    console.log(`- Manifest: ${published.manifestUrl}`);
    console.log(`- Archive : ${downloadUrl}`);
    console.log(`- Local bridge manifest also updated: ${manifestPath}`);
  } else {
    console.log("\nLocal OTA release artifacts ready:");
    console.log(`- Archive : ${destTarPath}`);
    console.log(`- Manifest: ${manifestPath}`);
    console.log(`- URL     : ${downloadUrl}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
