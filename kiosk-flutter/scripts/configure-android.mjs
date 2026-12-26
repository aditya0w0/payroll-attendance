import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const flutterRoot = path.resolve(__dirname, "..");
const repoRoot = path.resolve(flutterRoot, "..");
const androidRoot = path.join(flutterRoot, "android");

if (!fs.existsSync(androidRoot)) {
  console.error("Missing kiosk-flutter/android directory. Run `flutter create . --platforms=android` first.");
  process.exit(1);
}

// 1. Patch AndroidManifest.xml with Internet, Camera & WakeLock permissions + App Label
const manifestPath = path.join(androidRoot, "app", "src", "main", "AndroidManifest.xml");
let manifest = fs.readFileSync(manifestPath, "utf8");

const permissions = [
  "android.permission.INTERNET",
  "android.permission.CAMERA",
  "android.permission.WAKE_LOCK",
  "android.permission.REQUEST_INSTALL_PACKAGES",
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

manifest = manifest.replace(/android:label="[^"]*"/, 'android:label="Zulkan QR Kiosk"');
if (manifest.includes("android:allowBackup=")) {
  manifest = manifest.replace(/android:allowBackup="[^"]*"/, 'android:allowBackup="false"');
} else {
  manifest = manifest.replace("<application", '<application\n        android:allowBackup="false"');
}
fs.writeFileSync(manifestPath, manifest, "utf8");

// 2. Ensure minSdk >= 24 (required by mobile_scanner v7 & flutter_secure_storage v11)
//    and configure permanent release keystore signing when android/key.properties is present.
const gradleKtsPath = path.join(androidRoot, "app", "build.gradle.kts");
const gradleGroovyPath = path.join(androidRoot, "app", "build.gradle");
const gradlePath = fs.existsSync(gradleKtsPath) ? gradleKtsPath : gradleGroovyPath;
const keyPropsPath = path.join(androidRoot, "key.properties");

if (fs.existsSync(gradlePath)) {
  let gradle = fs.readFileSync(gradlePath, "utf8");
  gradle = gradle
    .replace(/minSdk\s*=\s*flutter\.minSdkVersion/g, "minSdk = 24")
    .replace(/minSdkVersion\s+flutter\.minSdkVersion/g, "minSdkVersion 24")
    .replace(/minSdk\s*=\s*(?:19|20|21|22|23)\b/g, "minSdk = 24")
    .replace(/minSdkVersion\s+(?:19|20|21|22|23)\b/g, "minSdkVersion 24");

  if (gradlePath === gradleKtsPath && fs.existsSync(keyPropsPath) && !gradle.includes("keystoreProperties")) {
    const imports = `import java.util.Properties\nimport java.io.FileInputStream\n\n`;
    const propsLoader = `val keystoreProperties = Properties()\nval keystorePropertiesFile = rootProject.file("key.properties")\nif (keystorePropertiesFile.exists()) {\n    keystoreProperties.load(FileInputStream(keystorePropertiesFile))\n}\n\n`;
    gradle = imports + gradle.replace("android {", `${propsLoader}android {`);

    const releaseSigningBlock = `    signingConfigs {\n        create("release") {\n            keyAlias = keystoreProperties.getProperty("keyAlias")\n            keyPassword = keystoreProperties.getProperty("keyPassword")\n            storeFile = file(keystoreProperties.getProperty("storeFile"))\n            storePassword = keystoreProperties.getProperty("storePassword")\n        }\n    }\n\n    buildTypes {`;
    gradle = gradle.replace("    buildTypes {", releaseSigningBlock);
    gradle = gradle.replace(
      /signingConfig\s*=\s*signingConfigs\.getByName\("debug"\)/g,
      'signingConfig = signingConfigs.getByName("release")'
    );
    console.log("Configured permanent release keystore signing in android/app/build.gradle.kts.");
  }

  fs.writeFileSync(gradlePath, gradle, "utf8");
  console.log(`Patched ${path.relative(flutterRoot, gradlePath)} -> minSdk 24.`);
}

// 3. Use thin unbundled GMS ML Kit barcode client in mobile_scanner v7
const gradlePropsPath = path.join(androidRoot, "gradle.properties");
if (fs.existsSync(gradlePropsPath)) {
  let props = fs.readFileSync(gradlePropsPath, "utf8");
  if (!props.includes("dev.steenbakker.mobile_scanner.useUnbundled")) {
    props = props.trimEnd() + "\ndev.steenbakker.mobile_scanner.useUnbundled=true\n";
    fs.writeFileSync(gradlePropsPath, props, "utf8");
  }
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

// 5. Remove boilerplate Flutter counter widget_test.dart generated by `flutter create .`
const defaultWidgetTest = path.join(flutterRoot, "test", "widget_test.dart");
if (fs.existsSync(defaultWidgetTest)) {
  const content = fs.readFileSync(defaultWidgetTest, "utf8");
  if (content.includes("const MyApp()") || content.includes("Counter increments smoke test")) {
    fs.unlinkSync(defaultWidgetTest);
    console.log("Removed boilerplate test/widget_test.dart generated by flutter create.");
  }
}

console.log("Configured AiraPay QR Kiosk Android manifest, minSdk 24, icons & signing.");
