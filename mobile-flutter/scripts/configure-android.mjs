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
  "android.permission.REQUEST_INSTALL_PACKAGES",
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

// Harden Android backup policy so session tokens / offline caches are never backed up to ADB/cloud
if (manifest.includes("android:allowBackup=")) {
  manifest = manifest.replace(/android:allowBackup="[^"]*"/, 'android:allowBackup="false"');
} else {
  manifest = manifest.replace("<application", '<application\n        android:allowBackup="false"');
}

// Add Digital Asset Links meta-data inside <application> for Android Credential Manager Passkeys across all OEMs
if (!manifest.includes('android:name="asset_statements"')) {
  manifest = manifest.replace(
    "</application>",
    '        <meta-data android:name="asset_statements" android:resource="@string/asset_statements" />\n    </application>'
  );
}

fs.writeFileSync(manifestPath, manifest, "utf8");
console.log("Patched AndroidManifest.xml permissions, asset_statements & app label.");

// Write res/values/strings.xml with Digital Asset Links include statement
const valuesDir = path.join(androidRoot, "app", "src", "main", "res", "values");
fs.mkdirSync(valuesDir, { recursive: true });
const stringsXmlPath = path.join(valuesDir, "strings.xml");
const assetStatementValue = `[{"include": "https://airapay-app.vercel.app/.well-known/assetlinks.json"}]`;
const stringsXml = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="asset_statements" translatable="false">${assetStatementValue.replaceAll('"', '\\"')}</string>
</resources>
`;
fs.writeFileSync(stringsXmlPath, stringsXml, "utf8");
console.log("Wrote res/values/strings.xml with Digital Asset Links statement.");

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

// 3. Ensure minSdk >= 24 (required by local_auth v3, mobile_scanner v7 & flutter_secure_storage v11)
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

  // Write ProGuard / R8 keep rules for Jetpack Credential Manager & Google Play Services Passkeys.
  // Without these rules, R8 release shrinking obfuscates androidx.credentials.CredentialManager and
  // strips reflective Play Services provider hooks, causing CreateCredentialNoCreateOptionException
  // ("No create option available") on release APKs.
  const proguardPath = path.join(androidRoot, "app", "proguard-rules.pro");
  const proguardRules = `# Keep Jetpack Credential Manager & Google Play Services Passkey provider classes from R8 stripping
-if class androidx.credentials.CredentialManager
-keep class androidx.credentials.playservices.** {
    *;
}
-keep class androidx.credentials.** { *; }
-keep class com.google.android.libraries.identity.googleid.** { *; }
-keep class com.google.android.gms.fido.** { *; }
-keep class com.google.android.gms.auth.api.identity.** { *; }
-keep class com.smkwinner.cred_manager.** { *; }
-keepattributes *Annotation*, Signature, InnerClasses, EnclosingMethod
`;
  fs.writeFileSync(proguardPath, proguardRules, "utf8");

  if (!gradle.includes("proguard-rules.pro")) {
    if (gradlePath === gradleKtsPath) {
      gradle = gradle.replace(
        /(release\s*\{)/,
        `$1\n            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")`
      );
    } else {
      gradle = gradle.replace(
        /(release\s*\{)/,
        `$1\n            proguardFiles getDefaultProguardFile('proguard-android-optimize.txt'), 'proguard-rules.pro'`
      );
    }
    console.log("Attached proguard-rules.pro for Android Credential Manager Passkeys.");
  }

  // Ensure Credential Manager Play Services auth bridge is explicitly present in app dependencies
  if (!gradle.includes("credentials-play-services-auth")) {
    const depBlock =
      gradlePath === gradleKtsPath
        ? `\ndependencies {\n    implementation("androidx.credentials:credentials:1.6.0")\n    implementation("androidx.credentials:credentials-play-services-auth:1.6.0")\n}\n`
        : `\ndependencies {\n    implementation "androidx.credentials:credentials:1.6.0"\n    implementation "androidx.credentials:credentials-play-services-auth:1.6.0"\n}\n`;
    gradle = gradle.trimEnd() + "\n" + depBlock;
    console.log("Added explicit androidx.credentials + play-services-auth dependencies.");
  }

  fs.writeFileSync(gradlePath, gradle, "utf8");
  console.log(`Patched ${path.relative(flutterRoot, gradlePath)} -> minSdk 24 + Passkey ProGuard rules.`);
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
