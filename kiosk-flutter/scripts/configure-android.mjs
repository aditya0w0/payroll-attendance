import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const flutterRoot = path.resolve(__dirname, "..");
const androidRoot = path.join(flutterRoot, "android");

if (!fs.existsSync(androidRoot)) {
  console.error("Missing kiosk-flutter/android directory. Run `flutter create . --platforms=android` first.");
  process.exit(1);
}

const manifestPath = path.join(androidRoot, "app", "src", "main", "AndroidManifest.xml");
let manifest = fs.readFileSync(manifestPath, "utf8");

const permissions = [
  "android.permission.INTERNET",
  "android.permission.CAMERA",
  "android.permission.WAKE_LOCK",
];

const missing = permissions
  .filter((perm) => !manifest.includes(perm))
  .map((perm) => `    <uses-permission android:name="${perm}" />`);

if (!manifest.includes("android.hardware.camera")) {
  missing.push('    <uses-feature android:name="android.hardware.camera" android:required="false" />');
}

if (missing.length > 0) {
  manifest = manifest.replace("<application", `${missing.join("\n")}\n    <application`);
}

manifest = manifest.replace(/android:label="[^"]*"/, 'android:label="AiraPay QR Kiosk"');
if (manifest.includes("android:allowBackup=")) {
  manifest = manifest.replace(/android:allowBackup="[^"]*"/, 'android:allowBackup="false"');
} else {
  manifest = manifest.replace("<application", '<application\n        android:allowBackup="false"');
}
fs.writeFileSync(manifestPath, manifest, "utf8");

// Configure release signing when key.properties is present
const keyPropsPath = path.join(androidRoot, "key.properties");
const gradleKts = path.join(androidRoot, "app", "build.gradle.kts");
if (fs.existsSync(keyPropsPath) && fs.existsSync(gradleKts)) {
  let gradle = fs.readFileSync(gradleKts, "utf8");
  if (!gradle.includes("key.properties")) {
    gradle =
      `import java.util.Properties\nimport java.io.FileInputStream\n\n` +
      `val keystoreProperties = Properties()\n` +
      `val keystorePropertiesFile = rootProject.file("key.properties")\n` +
      `if (keystorePropertiesFile.exists()) {\n` +
      `    keystoreProperties.load(FileInputStream(keystorePropertiesFile))\n` +
      `}\n\n` +
      gradle;
    gradle = gradle.replace(
      "signingConfigs {",
      `signingConfigs {\n        create("release") {\n            keyAlias = keystoreProperties.getProperty("keyAlias")\n            keyPassword = keystoreProperties.getProperty("keyPassword")\n            storeFile = file(keystoreProperties.getProperty("storeFile"))\n            storePassword = keystoreProperties.getProperty("storePassword")\n        }`
    );
    gradle = gradle.replace(
      "signingConfig = signingConfigs.getByName(\"debug\")",
      `signingConfig = if (keystorePropertiesFile.exists()) signingConfigs.getByName("release") else signingConfigs.getByName("debug")`
    );
    fs.writeFileSync(gradleKts, gradle, "utf8");
  }
}

console.log("Configured AiraPay QR Kiosk Android manifest & signing.");
