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

// 2. Patch MainActivity.kt to extend FlutterFragmentActivity (required by local_auth BiometricPrompt)
//    AND register a direct native Jetpack CredentialManager MethodChannel ("airapay/passkey")
//    so Android Passkeys never suffer from third-party plugin JSON serialization bugs
//    (e.g. serializing `"authenticatorAttachment": null` or swallowing CreateCredentialException subtypes).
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
const mainActivity = mainSrcFiles.find((f) => /MainActivity\.kt$/.test(f));
if (mainActivity) {
  const existingContent = fs.readFileSync(mainActivity, "utf8");
  const pkgMatch = existingContent.match(/^package\s+([^\s]+)/m);
  const pkgName = pkgMatch ? pkgMatch[1] : "com.airapay.airapay_employee";

  const nativeMainActivity = `package ${pkgName}

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.util.Base64
import androidx.credentials.CreatePublicKeyCredentialRequest
import androidx.credentials.CreatePublicKeyCredentialResponse
import androidx.credentials.CredentialManager
import androidx.credentials.GetCredentialRequest
import androidx.credentials.GetPublicKeyCredentialOption
import androidx.credentials.PublicKeyCredential
import androidx.credentials.exceptions.CreateCredentialCancellationException
import androidx.credentials.exceptions.CreateCredentialException
import androidx.credentials.exceptions.CreateCredentialNoCreateOptionException
import androidx.credentials.exceptions.CreateCredentialProviderConfigurationException
import androidx.credentials.exceptions.CreateCredentialUnknownException
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.NoCredentialException
import androidx.credentials.exceptions.publickeycredential.CreatePublicKeyCredentialDomException
import androidx.lifecycle.lifecycleScope
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.android.gms.fido.Fido
import com.google.android.gms.fido.common.Transport
import com.google.android.gms.fido.fido2.api.common.Attachment
import com.google.android.gms.fido.fido2.api.common.AttestationConveyancePreference
import com.google.android.gms.fido.fido2.api.common.AuthenticatorAssertionResponse
import com.google.android.gms.fido.fido2.api.common.AuthenticatorAttestationResponse
import com.google.android.gms.fido.fido2.api.common.AuthenticatorErrorResponse
import com.google.android.gms.fido.fido2.api.common.AuthenticatorSelectionCriteria
import com.google.android.gms.fido.fido2.api.common.ErrorCode
import com.google.android.gms.fido.fido2.api.common.PublicKeyCredential as FidoPublicKeyCredential
import com.google.android.gms.fido.fido2.api.common.PublicKeyCredentialCreationOptions
import com.google.android.gms.fido.fido2.api.common.PublicKeyCredentialDescriptor
import com.google.android.gms.fido.fido2.api.common.PublicKeyCredentialParameters
import com.google.android.gms.fido.fido2.api.common.PublicKeyCredentialRequestOptions
import com.google.android.gms.fido.fido2.api.common.PublicKeyCredentialRpEntity
import com.google.android.gms.fido.fido2.api.common.PublicKeyCredentialType
import com.google.android.gms.fido.fido2.api.common.PublicKeyCredentialUserEntity
import com.google.android.gms.fido.fido2.api.common.ResidentKeyRequirement
import io.flutter.embedding.android.FlutterFragmentActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

class MainActivity : FlutterFragmentActivity() {
    companion object {
        private const val PASSKEY_CHANNEL = "airapay/passkey"
        private const val REQ_FIDO2_REGISTER = 41001
        private const val REQ_FIDO2_SIGN = 41002
        private const val PREFS_NAME = "airapay_passkey_prefs"
        private const val KEY_PREFER_FIDO2 = "prefer_fido2"
    }

    private var pendingFidoResult: MethodChannel.Result? = null
    private var pendingFidoAction: String? = null
    private var pendingFidoHadAllowList: Boolean = false

    private fun prefersDirectFido2(): Boolean {
        return getSharedPreferences(PREFS_NAME, MODE_PRIVATE).getBoolean(KEY_PREFER_FIDO2, false)
    }

    private fun setPrefersDirectFido2(value: Boolean) {
        getSharedPreferences(PREFS_NAME, MODE_PRIVATE).edit().putBoolean(KEY_PREFER_FIDO2, value).apply()
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)

        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, PASSKEY_CHANNEL)
            .setMethodCallHandler { call, result ->
                when (call.method) {
                    "createPasskey" -> {
                        val requestJson = call.argument<String>("requestJson")
                        if (requestJson.isNullOrBlank()) {
                            result.error("INVALID_ARG", "requestJson is required", null)
                            return@setMethodCallHandler
                        }
                        handleCreatePasskey(requestJson, result)
                    }
                    "getPasskey" -> {
                        val requestJson = call.argument<String>("requestJson")
                        if (requestJson.isNullOrBlank()) {
                            result.error("INVALID_ARG", "requestJson is required", null)
                            return@setMethodCallHandler
                        }
                        handleGetPasskey(requestJson, result)
                    }
                    "openCredentialSettings" -> {
                        openCredentialProviderSettings()
                        result.success(true)
                    }
                    else -> result.notImplemented()
                }
            }
    }

    private fun gmsStatusCode(): Int {
        return try {
            GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(this)
        } catch (_: Throwable) {
            -1
        }
    }

    private fun base64UrlDecode(value: String): ByteArray {
        return Base64.decode(value, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
    }

    private fun base64UrlEncode(bytes: ByteArray): String {
        return Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
    }

    private fun buildDiagnostics(e: Throwable, type: String? = null, domError: String? = null): Map<String, Any> {
        val map = mutableMapOf<String, Any>(
            "exceptionClass" to e.javaClass.simpleName,
            "errorMessage" to (e.localizedMessage ?: e.message ?: ""),
            "sdkInt" to Build.VERSION.SDK_INT,
            "device" to "\${Build.MANUFACTURER} \${Build.MODEL}",
            "gmsStatus" to gmsStatusCode()
        )
        if (!type.isNullOrBlank()) map["type"] = type
        if (!domError.isNullOrBlank()) map["domError"] = domError
        return map
    }

    private fun buildFidoDiagnostics(fidoError: String, action: String?): Map<String, Any> {
        val map = mutableMapOf<String, Any>(
            "exceptionClass" to "Fido2ApiClient",
            "fidoError" to fidoError,
            "sdkInt" to Build.VERSION.SDK_INT,
            "device" to "\${Build.MANUFACTURER} \${Build.MODEL}",
            "gmsStatus" to gmsStatusCode()
        )
        if (!action.isNullOrBlank()) map["type"] = action
        return map
    }

    private fun handleCreatePasskey(requestJson: String, result: MethodChannel.Result) {
        val credentialManager = CredentialManager.create(this)
        lifecycleScope.launch {
            try {
                // Tier 1: Standard Android Jetpack Credential Manager
                val request = CreatePublicKeyCredentialRequest(requestJson = requestJson)
                val response = credentialManager.createCredential(
                    context = this@MainActivity,
                    request = request
                )
                val pubKeyResponse = response as? CreatePublicKeyCredentialResponse
                if (pubKeyResponse != null) {
                    setPrefersDirectFido2(false)
                    result.success(pubKeyResponse.registrationResponseJson)
                } else {
                    result.error(
                        "UNEXPECTED_RESPONSE",
                        "Unexpected credential response type: \${response.javaClass.simpleName}",
                        null
                    )
                }
            } catch (e: CreateCredentialCancellationException) {
                result.error("CANCELLED", e.errorMessage?.toString() ?: "Cancelled", buildDiagnostics(e, e.type))
            } catch (e: CreateCredentialNoCreateOptionException) {
                // Tier 2: Direct Google Play Services FIDO2 fallback for OEM ROMs (e.g. RedMagic OS / Chinese ROMs)
                // where AOSP CredentialManagerService fails to bind Google Password Manager despite GMS=0.
                if (gmsStatusCode() == ConnectionResult.SUCCESS) {
                    startFido2Register(requestJson, result)
                } else {
                    result.error("NO_CREATE_OPTION", e.errorMessage?.toString() ?: "No create option available", buildDiagnostics(e, e.type))
                }
            } catch (e: CreateCredentialProviderConfigurationException) {
                if (gmsStatusCode() == ConnectionResult.SUCCESS) {
                    startFido2Register(requestJson, result)
                } else {
                    result.error(
                        "PROVIDER_CONFIG",
                        e.errorMessage?.toString() ?: "Credential provider not configured",
                        buildDiagnostics(e, e.type)
                    )
                }
            } catch (e: CreateCredentialUnknownException) {
                if (gmsStatusCode() == ConnectionResult.SUCCESS) {
                    startFido2Register(requestJson, result)
                } else {
                    result.error(
                        "CREATE_ERROR",
                        e.errorMessage?.toString() ?: e.localizedMessage ?: "Create credential failed",
                        buildDiagnostics(e, e.type)
                    )
                }
            } catch (e: CreatePublicKeyCredentialDomException) {
                result.error(
                    "DOM_ERROR",
                    e.errorMessage?.toString() ?: e.domError.type,
                    buildDiagnostics(e, e.type, e.domError.type)
                )
            } catch (e: CreateCredentialException) {
                result.error(
                    "CREATE_ERROR",
                    e.errorMessage?.toString() ?: e.localizedMessage ?: "Create credential failed",
                    buildDiagnostics(e, e.type)
                )
            } catch (e: Throwable) {
                result.error("UNKNOWN", e.localizedMessage ?: e.toString(), buildDiagnostics(e))
            }
        }
    }

    private fun handleGetPasskey(requestJson: String, result: MethodChannel.Result) {
        // Primary on GMS devices: invoke Google Play Services Fido2ApiClient directly.
        // On Android 14/15 OEM ROMs (e.g. RedMagic OS), AOSP CredentialManager.getCredential()
        // intercepts the call and hangs on a "Sign in another way / View options" cross-device pill
        // instead of throwing NoCredentialException, even when the passkey is already saved in GMS.
        if (gmsStatusCode() == ConnectionResult.SUCCESS) {
            startFido2Sign(requestJson, result)
            return
        }

        val credentialManager = CredentialManager.create(this)
        lifecycleScope.launch {
            try {
                val option = GetPublicKeyCredentialOption(requestJson = requestJson)
                val request = GetCredentialRequest.Builder()
                    .addCredentialOption(option)
                    .setPreferImmediatelyAvailableCredentials(true)
                    .build()
                val response = credentialManager.getCredential(
                    context = this@MainActivity,
                    request = request
                )
                val cred = response.credential as? PublicKeyCredential
                if (cred != null) {
                    result.success(cred.authenticationResponseJson)
                } else {
                    result.error(
                        "UNEXPECTED_RESPONSE",
                        "Unexpected credential type: \${response.credential.javaClass.simpleName}",
                        null
                    )
                }
            } catch (e: GetCredentialCancellationException) {
                result.error("CANCELLED", e.errorMessage?.toString() ?: "Cancelled", buildDiagnostics(e, e.type))
            } catch (e: NoCredentialException) {
                result.error("NO_CREDENTIAL", e.errorMessage?.toString() ?: "No credential available", buildDiagnostics(e, e.type))
            } catch (e: GetCredentialException) {
                result.error(
                    "GET_ERROR",
                    e.errorMessage?.toString() ?: e.localizedMessage ?: "Get credential failed",
                    buildDiagnostics(e, e.type)
                )
            } catch (e: Throwable) {
                result.error("UNKNOWN", e.localizedMessage ?: e.toString(), buildDiagnostics(e))
            }
        }
    }

    @Suppress("DEPRECATION")
    private fun startFido2Register(requestJson: String, result: MethodChannel.Result) {
        if (pendingFidoResult != null) {
            result.error("BUSY", "Permintaan Passkey lain sedang berjalan", null)
            return
        }
        try {
            val root = JSONObject(requestJson)
            val rpObj = root.getJSONObject("rp")
            val userObj = root.getJSONObject("user")
            val challengeBytes = base64UrlDecode(root.getString("challenge"))
            val userIdBytes = base64UrlDecode(userObj.getString("id"))
            val timeoutSec = (root.optDouble("timeout", 180000.0) / 1000.0).coerceIn(30.0, 300.0)

            val params = mutableListOf<PublicKeyCredentialParameters>()
            val rawParams = root.optJSONArray("pubKeyCredParams")
            if (rawParams != null && rawParams.length() > 0) {
                for (i in 0 until rawParams.length()) {
                    val item = rawParams.optJSONObject(i) ?: continue
                    val alg = item.optInt("alg", 0)
                    if (alg != 0) {
                        params.add(PublicKeyCredentialParameters(PublicKeyCredentialType.PUBLIC_KEY.toString(), alg))
                    }
                }
            }
            if (params.isEmpty()) {
                params.add(PublicKeyCredentialParameters(PublicKeyCredentialType.PUBLIC_KEY.toString(), -7))
                params.add(PublicKeyCredentialParameters(PublicKeyCredentialType.PUBLIC_KEY.toString(), -257))
            }

            val excludeList = mutableListOf<PublicKeyCredentialDescriptor>()
            val rawExclude = root.optJSONArray("excludeCredentials")
            if (rawExclude != null) {
                for (i in 0 until rawExclude.length()) {
                    val item = rawExclude.optJSONObject(i) ?: continue
                    val idStr = item.optString("id", "")
                    if (idStr.isNotBlank()) {
                        excludeList.add(
                            PublicKeyCredentialDescriptor(
                                PublicKeyCredentialType.PUBLIC_KEY.toString(),
                                base64UrlDecode(idStr),
                                null
                            )
                        )
                    }
                }
            }

            val selection = AuthenticatorSelectionCriteria.Builder()
                .setAttachment(Attachment.PLATFORM)
                .setRequireResidentKey(true)
                .setResidentKeyRequirement(ResidentKeyRequirement.fromString("required"))
                .build()

            val builder = PublicKeyCredentialCreationOptions.Builder()
                .setRp(PublicKeyCredentialRpEntity(rpObj.getString("id"), rpObj.optString("name", "AiraPay Attendance"), null))
                .setUser(
                    PublicKeyCredentialUserEntity(
                        userIdBytes,
                        userObj.optString("name", ""),
                        null,
                        userObj.optString("displayName", userObj.optString("name", "Karyawan"))
                    )
                )
                .setChallenge(challengeBytes)
                .setParameters(params)
                .setTimeoutSeconds(timeoutSec)
                .setAttestationConveyancePreference(AttestationConveyancePreference.NONE)
                .setAuthenticatorSelection(selection)

            if (excludeList.isNotEmpty()) {
                builder.setExcludeList(excludeList)
            }

            pendingFidoResult = result
            pendingFidoAction = "fido2_register"

            Fido.getFido2ApiClient(this)
                .getRegisterPendingIntent(builder.build())
                .addOnSuccessListener { pendingIntent ->
                    try {
                        startIntentSenderForResult(
                            pendingIntent.intentSender,
                            REQ_FIDO2_REGISTER,
                            null,
                            0,
                            0,
                            0,
                            null
                        )
                    } catch (e: Throwable) {
                        val cb = pendingFidoResult
                        pendingFidoResult = null
                        pendingFidoAction = null
                        cb?.error("FIDO2_ERROR", e.localizedMessage ?: e.toString(), buildDiagnostics(e, "FIDO2_LAUNCH_FAILED"))
                    }
                }
                .addOnFailureListener { e ->
                    val cb = pendingFidoResult
                    pendingFidoResult = null
                    pendingFidoAction = null
                    cb?.error("FIDO2_ERROR", e.localizedMessage ?: e.toString(), buildDiagnostics(e, "FIDO2_INTENT_FAILED"))
                }
        } catch (e: Throwable) {
            pendingFidoResult = null
            pendingFidoAction = null
            result.error("FIDO2_ERROR", e.localizedMessage ?: e.toString(), buildDiagnostics(e, "FIDO2_BUILD_FAILED"))
        }
    }

    @Suppress("DEPRECATION")
    private fun startFido2Sign(requestJson: String, result: MethodChannel.Result) {
        if (pendingFidoResult != null) {
            result.error("BUSY", "Permintaan Passkey lain sedang berjalan", null)
            return
        }
        try {
            val root = JSONObject(requestJson)
            val rpId = root.getString("rpId")
            val challengeBytes = base64UrlDecode(root.getString("challenge"))
            val timeoutSec = (root.optDouble("timeout", 180000.0) / 1000.0).coerceIn(30.0, 300.0)

            val allowList = mutableListOf<PublicKeyCredentialDescriptor>()
            val rawAllow = root.optJSONArray("allowCredentials")
            if (rawAllow != null) {
                for (i in 0 until rawAllow.length()) {
                    val item = rawAllow.optJSONObject(i) ?: continue
                    val idStr = item.optString("id", "")
                    if (idStr.isNotBlank()) {
                        allowList.add(
                            PublicKeyCredentialDescriptor(
                                PublicKeyCredentialType.PUBLIC_KEY.toString(),
                                base64UrlDecode(idStr),
                                listOf(Transport.INTERNAL)
                            )
                        )
                    }
                }
            }

            val builder = PublicKeyCredentialRequestOptions.Builder()
                .setRpId(rpId)
                .setChallenge(challengeBytes)
                .setTimeoutSeconds(timeoutSec)

            if (allowList.isNotEmpty()) {
                builder.setAllowList(allowList)
            }

            pendingFidoResult = result
            pendingFidoAction = "fido2_sign"
            pendingFidoHadAllowList = allowList.isNotEmpty()

            Fido.getFido2ApiClient(this)
                .getSignPendingIntent(builder.build())
                .addOnSuccessListener { pendingIntent ->
                    try {
                        startIntentSenderForResult(
                            pendingIntent.intentSender,
                            REQ_FIDO2_SIGN,
                            null,
                            0,
                            0,
                            0,
                            null
                        )
                    } catch (e: Throwable) {
                        val cb = pendingFidoResult
                        pendingFidoResult = null
                        pendingFidoAction = null
                        cb?.error("FIDO2_ERROR", e.localizedMessage ?: e.toString(), buildDiagnostics(e, "FIDO2_LAUNCH_FAILED"))
                    }
                }
                .addOnFailureListener { e ->
                    val cb = pendingFidoResult
                    pendingFidoResult = null
                    pendingFidoAction = null
                    cb?.error("FIDO2_ERROR", e.localizedMessage ?: e.toString(), buildDiagnostics(e, "FIDO2_INTENT_FAILED"))
                }
        } catch (e: Throwable) {
            pendingFidoResult = null
            pendingFidoAction = null
            result.error("FIDO2_ERROR", e.localizedMessage ?: e.toString(), buildDiagnostics(e, "FIDO2_BUILD_FAILED"))
        }
    }

    @Suppress("DEPRECATION")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode != REQ_FIDO2_REGISTER && requestCode != REQ_FIDO2_SIGN) {
            super.onActivityResult(requestCode, resultCode, data)
            return
        }

        val callback = pendingFidoResult
        val action = pendingFidoAction
        val hadAllowList = pendingFidoHadAllowList
        pendingFidoResult = null
        pendingFidoAction = null
        pendingFidoHadAllowList = false
        if (callback == null) return

        if (resultCode == Activity.RESULT_CANCELED) {
            callback.error("CANCELLED", "Passkey dibatalkan", buildFidoDiagnostics("RESULT_CANCELED", action))
            return
        }
        if (data == null) {
            callback.error("FIDO2_ERROR", "Respons FIDO2 kosong (resultCode=\$resultCode)", buildFidoDiagnostics("NULL_DATA", action))
            return
        }

        try {
            val credBytes = data.getByteArrayExtra(Fido.FIDO2_KEY_CREDENTIAL_EXTRA)
            if (credBytes != null) {
                val cred = FidoPublicKeyCredential.deserializeFromBytes(credBytes)
                when (val resp = cred.response) {
                    is AuthenticatorErrorResponse -> {
                        val errCode = resp.errorCode.name
                        val errMsg = resp.errorMessage ?: errCode
                        val lower = errMsg.lowercase()
                        if (resp.errorCode == ErrorCode.NOT_ALLOWED_ERR && (lower.contains("cancel") || lower.contains("abort"))) {
                            callback.error("CANCELLED", errMsg, buildFidoDiagnostics(errCode, action))
                        } else if (requestCode == REQ_FIDO2_SIGN && !hadAllowList && (resp.errorCode == ErrorCode.NOT_ALLOWED_ERR || lower.contains("no credential"))) {
                            callback.error("NEEDS_IDENTIFIER", errMsg, buildFidoDiagnostics(errCode, action))
                        } else if (requestCode == REQ_FIDO2_SIGN && (resp.errorCode == ErrorCode.NOT_ALLOWED_ERR || lower.contains("no credential"))) {
                            callback.error("NO_CREDENTIAL", errMsg, buildFidoDiagnostics(errCode, action))
                        } else {
                            callback.error("FIDO2_ERROR", errMsg, buildFidoDiagnostics(errCode, action))
                        }
                    }
                    is AuthenticatorAttestationResponse -> {
                        setPrefersDirectFido2(true)
                        val rawIdBytes = cred.rawId
                        val credId = if (rawIdBytes != null && rawIdBytes.isNotEmpty()) base64UrlEncode(rawIdBytes) else (cred.id ?: "")
                        val responseObj = JSONObject().apply {
                            put("clientDataJSON", base64UrlEncode(resp.clientDataJSON))
                            put("attestationObject", base64UrlEncode(resp.attestationObject))
                            put("transports", JSONArray().apply { put("internal") })
                        }
                        val json = JSONObject().apply {
                            put("id", credId)
                            put("rawId", credId)
                            put("type", "public-key")
                            put("authenticatorAttachment", "platform")
                            put("response", responseObj)
                            put("clientExtensionResults", JSONObject())
                        }
                        callback.success(json.toString())
                    }
                    is AuthenticatorAssertionResponse -> {
                        val rawIdBytes = cred.rawId
                        val credId = if (rawIdBytes != null && rawIdBytes.isNotEmpty()) base64UrlEncode(rawIdBytes) else (cred.id ?: "")
                        val responseObj = JSONObject().apply {
                            put("clientDataJSON", base64UrlEncode(resp.clientDataJSON))
                            put("authenticatorData", base64UrlEncode(resp.authenticatorData))
                            put("signature", base64UrlEncode(resp.signature))
                            val userHandle = resp.userHandle
                            if (userHandle != null && userHandle.isNotEmpty()) {
                                put("userHandle", base64UrlEncode(userHandle))
                            }
                        }
                        val json = JSONObject().apply {
                            put("id", credId)
                            put("rawId", credId)
                            put("type", "public-key")
                            put("authenticatorAttachment", "platform")
                            put("response", responseObj)
                            put("clientExtensionResults", JSONObject())
                        }
                        callback.success(json.toString())
                    }
                    else -> {
                        callback.error(
                            "FIDO2_ERROR",
                            "Respons FIDO2 tidak dikenali: \${resp?.javaClass?.simpleName}",
                            buildFidoDiagnostics("UNKNOWN_RESPONSE", action)
                        )
                    }
                }
                return
            }

            val errBytes = data.getByteArrayExtra(Fido.FIDO2_KEY_ERROR_EXTRA)
            if (errBytes != null) {
                val errResp = AuthenticatorErrorResponse.deserializeFromBytes(errBytes)
                val errCode = errResp.errorCode.name
                val errMsg = errResp.errorMessage ?: errCode
                callback.error("FIDO2_ERROR", errMsg, buildFidoDiagnostics(errCode, action))
                return
            }

            callback.error("FIDO2_ERROR", "Data FIDO2 tidak ditemukan pada Intent", buildFidoDiagnostics("MISSING_EXTRA", action))
        } catch (e: Throwable) {
            callback.error("FIDO2_ERROR", e.localizedMessage ?: e.toString(), buildDiagnostics(e, "FIDO2_PARSE_ERROR"))
        }
    }

    private fun openCredentialProviderSettings() {
        val intents = mutableListOf<Intent>()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            intents.add(Intent(Settings.ACTION_CREDENTIAL_PROVIDER).apply {
                data = Uri.parse("package:\$packageName")
            })
            intents.add(Intent(Settings.ACTION_CREDENTIAL_PROVIDER))
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            intents.add(Intent(Settings.ACTION_REQUEST_SET_AUTOFILL_SERVICE).apply {
                data = Uri.parse("package:com.google.android.gms")
            })
        }
        intents.add(Intent(Settings.ACTION_SYNC_SETTINGS))
        intents.add(Intent(Settings.ACTION_SETTINGS))

        for (intent in intents) {
            try {
                startActivity(intent)
                return
            } catch (_: Throwable) {
                // Try next settings intent
            }
        }
    }
}
`;
  fs.writeFileSync(mainActivity, nativeMainActivity, "utf8");
  console.log(`Patched ${path.relative(flutterRoot, mainActivity)} -> FlutterFragmentActivity + 2-tier CredentialManager/FIDO2 bridge.`);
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
-keep class com.google.android.gms.fido.** { *; }
-keep class com.google.android.gms.auth.api.identity.** { *; }
-keepattributes *Annotation*, Signature, InnerClasses, EnclosingMethod
`;
  fs.writeFileSync(proguardPath, proguardRules, "utf8");

  if (!gradle.includes("proguard-rules.pro")) {
    if (gradlePath === gradleKtsPath) {
      gradle = gradle.replace(
        /(release\s*\{)/,
        `$1\n            isMinifyEnabled = true\n            isShrinkResources = true\n            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")`
      );
    } else {
      gradle = gradle.replace(
        /(release\s*\{)/,
        `$1\n            minifyEnabled true\n            shrinkResources true\n            proguardFiles getDefaultProguardFile('proguard-android-optimize.txt'), 'proguard-rules.pro'`
      );
    }
    console.log("Enabled R8 minification, resource shrinking & proguard-rules.pro.");
  }

  // Switch mobile_scanner v7 to thin unbundled GMS ML Kit barcode client (saves ~12-24 MB)
  const gradlePropsPath = path.join(androidRoot, "gradle.properties");
  if (fs.existsSync(gradlePropsPath)) {
    let props = fs.readFileSync(gradlePropsPath, "utf8");
    if (!props.includes("dev.steenbakker.mobile_scanner.useUnbundled")) {
      props = props.trimEnd() + "\ndev.steenbakker.mobile_scanner.useUnbundled=true\n";
      fs.writeFileSync(gradlePropsPath, props, "utf8");
      console.log("Configured mobile_scanner to use unbundled GMS ML Kit in android/gradle.properties.");
    }
  }

  // Ensure Credential Manager Play Services auth bridge + direct GMS FIDO2 + lifecycleScope + GMS check are present
  if (!gradle.includes("credentials-play-services-auth")) {
    const depBlock =
      gradlePath === gradleKtsPath
        ? `\ndependencies {\n    implementation("androidx.credentials:credentials:1.6.0")\n    implementation("androidx.credentials:credentials-play-services-auth:1.6.0")\n    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")\n    implementation("com.google.android.gms:play-services-base:18.9.0")\n    implementation("com.google.android.gms:play-services-fido:21.2.0")\n}\n`
        : `\ndependencies {\n    implementation "androidx.credentials:credentials:1.6.0"\n    implementation "androidx.credentials:credentials-play-services-auth:1.6.0"\n    implementation "androidx.lifecycle:lifecycle-runtime-ktx:2.8.7"\n    implementation "com.google.android.gms:play-services-base:18.9.0"\n    implementation "com.google.android.gms:play-services-fido:21.2.0"\n}\n`;
    gradle = gradle.trimEnd() + "\n" + depBlock;
    console.log("Added explicit androidx.credentials + play-services-fido + lifecycle dependencies.");
  } else if (!gradle.includes("play-services-fido")) {
    const fidoDep =
      gradlePath === gradleKtsPath
        ? `\ndependencies {\n    implementation("com.google.android.gms:play-services-fido:21.2.0")\n}\n`
        : `\ndependencies {\n    implementation "com.google.android.gms:play-services-fido:21.2.0"\n}\n`;
    gradle = gradle.trimEnd() + "\n" + fidoDep;
    console.log("Added explicit com.google.android.gms:play-services-fido:21.2.0 dependency.");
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
