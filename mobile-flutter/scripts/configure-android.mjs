import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const flutterRoot = path.resolve(__dirname, "..");
const repoRoot = path.resolve(flutterRoot, "..");
const androidRoot = path.join(flutterRoot, "android");

if (!fs.existsSync(androidRoot)) {
  console.error("Missing mobile-flutter/android directory. Run `flutter create . --platforms=android` first.");
  process.exit(1);
}

// 1. Patch AndroidManifest.xml with Camera, Location, Wi-Fi BSSID & Biometrics permissions + App Label
const manifestPath = path.join(androidRoot, "app", "src", "main", "AndroidManifest.xml");
let manifest = fs.readFileSync(manifestPath, "utf8");

const permissions = [
  "android.permission.INTERNET",
  "android.permission.CAMERA",
  "android.permission.ACCESS_FINE_LOCATION",
  "android.permission.ACCESS_COARSE_LOCATION",
  "android.permission.ACCESS_WIFI_STATE",
  "android.permission.ACCESS_NETWORK_STATE",
  "android.permission.USE_BIOMETRIC",
  "android.permission.USE_FINGERPRINT",
];

const missingPermissions = permissions
  .filter((perm) => !manifest.includes(perm))
  .map((perm) => `    <uses-permission android:name="${perm}" />`);

if (!manifest.includes("android.hardware.camera")) {
  missingPermissions.push('    <uses-feature android:name="android.hardware.camera" android:required="false" />');
}

if (missingPermissions.length > 0) {
  manifest = manifest.replace(
    "<application",
    `${missingPermissions.join("\n")}\n    <application`
  );
}

manifest = manifest.replace(/android:label="[^"]*"/, 'android:label="AiraPay"');
fs.writeFileSync(manifestPath, manifest, "utf8");
console.log("Patched AndroidManifest.xml permissions & app label.");

// 2. Patch MainActivity.kt (or .java) to extend FlutterFragmentActivity (required by local_auth BiometricPrompt)
function walkFiles(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...walkFiles(full));
    else results.push(full);
  }
  return results;
}

const mainSrcFiles = walkFiles(path.join(androidRoot, "app", "src", "main"));
const mainActivity = mainSrcFiles.find((f) => /MainActivity\.(kt|java)$/.test(f));
if (mainActivity) {
  let content = fs.readFileSync(mainActivity, "utf8");
  content = content
    .replaceAll("io.flutter.embedding.android.FlutterActivity", "io.flutter.embedding.android.FlutterFragmentActivity")
    .replace(/\bFlutterActivity\b/g, "FlutterFragmentActivity");
  fs.writeFileSync(mainActivity, content, "utf8");
  console.log(`Patched ${path.relative(flutterRoot, mainActivity)} -> FlutterFragmentActivity.`);
}

// 3. Ensure minSdk >= 23 in build.gradle.kts / build.gradle (required by mobile_scanner, local_auth & secure_storage)
const gradleKtsPath = path.join(androidRoot, "app", "build.gradle.kts");
const gradleGroovyPath = path.join(androidRoot, "app", "build.gradle");
const gradlePath = fs.existsSync(gradleKtsPath) ? gradleKtsPath : gradleGroovyPath;

if (fs.existsSync(gradlePath)) {
  let gradle = fs.readFileSync(gradlePath, "utf8");
  gradle = gradle
    .replace(/minSdk\s*=\s*flutter\.minSdkVersion/g, "minSdk = 23")
    .replace(/minSdkVersion\s+flutter\.minSdkVersion/g, "minSdkVersion 23")
    .replace(/minSdk\s*=\s*(?:19|20|21|22)\b/g, "minSdk = 23")
    .replace(/minSdkVersion\s+(?:19|20|21|22)\b/g, "minSdkVersion 23");
  fs.writeFileSync(gradlePath, gradle, "utf8");
  console.log(`Patched ${path.relative(flutterRoot, gradlePath)} -> minSdk 23.`);
}

// 4. Replace default Flutter launcher icons with AiraPay branded icon
const resDir = path.join(androidRoot, "app", "src", "main", "res");
const icon512 = path.join(repoRoot, "public", "icons", "icon-512.png");
const icon192 = path.join(repoRoot, "public", "icons", "icon-192.png");
const sourceIcon = fs.existsSync(icon512) ? icon512 : icon192;

if (fs.existsSync(sourceIcon) && fs.existsSync(resDir)) {
  let replaced = 0;
  for (const entry of fs.readdirSync(resDir, { withFileTypes: true })) {
    if (entry.isDirectory() && entry.name.startsWith("mipmap-")) {
      const target = path.join(resDir, entry.name, "ic_launcher.png");
      if (fs.existsSync(target)) {
        fs.copyFileSync(sourceIcon, target);
        replaced++;
      }
    }
  }
  console.log(`Applied AiraPay launcher icon across ${replaced} Android mipmap directories.`);
}
