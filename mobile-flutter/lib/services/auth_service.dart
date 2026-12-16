import 'dart:io';
import 'package:credential_manager/credential_manager.dart';
import 'package:device_info_plus/device_info_plus.dart';
import 'package:local_auth/local_auth.dart';
import '../core/api_client.dart';

class AuthService {
  final ApiClient api;
  final LocalAuthentication _localAuth = LocalAuthentication();
  final CredentialManager _credentialManager = CredentialManager();
  bool _cmInitialized = false;

  AuthService(this.api);

  Future<void> _ensureCredentialManagerReady() async {
    if (_cmInitialized) return;
    if (_credentialManager.isSupportedPlatform) {
      await _credentialManager.init(preferImmediatelyAvailableCredentials: false);
    }
    _cmInitialized = true;
  }

  Future<String> _resolveDeviceName() async {
    final info = DeviceInfoPlugin();
    try {
      if (Platform.isIOS) {
        final ios = await info.iosInfo;
        return '${ios.name} (${ios.utsname.machine})';
      }
      if (Platform.isAndroid) {
        final android = await info.androidInfo;
        return '${android.brand} ${android.model}';
      }
    } catch (_) {}
    return 'AiraPay Mobile';
  }

  String _resolvePlatformName() {
    if (Platform.isAndroid) return 'Android';
    if (Platform.isIOS) return 'iOS';
    return 'Mobile';
  }

  Future<bool> hasSession() async {
    final token = await api.getToken();
    if (token == null || token.isEmpty) return false;
    try {
      await api.request('GET', '/api/auth/me');
      return true;
    } on ApiException catch (e) {
      // Only revoke local session on explicit auth rejection; keep token on 5xx / transient errors
      if (e.statusCode == 401 || e.statusCode == 403) {
        await api.clearToken();
        return false;
      }
      return true;
    } catch (_) {
      // Offline / DNS / SocketException / TimeoutException: preserve existing paired session
      return true;
    }
  }

  /// Passwordless Employee Pairing, Store Join Registration & Phone-Switch Login.
  /// - If the scanned QR / typed code is a Store Join Code (Organization.joinCode) and [fullName] is null,
  ///   returns `{ requiresProfile: true, joinCode, organization, shifts }` without saving a token yet.
  /// - Otherwise saves the issued Bearer session token and returns the auth response.
  Future<Map<String, dynamic>> pairWithCode(
    String rawCodeOrQr, {
    String? fullName,
    String? position,
    String? shiftId,
  }) async {
    final clean = rawCodeOrQr.trim();
    if (clean.isEmpty) {
      throw ApiException(statusCode: 400, message: 'Masukkan kode login atau pindai QR dari Admin.');
    }

    final fp = await api.getOrCreateDeviceFingerprint();
    final deviceName = await _resolveDeviceName();
    final res = await api.request(
      'POST',
      '/api/auth/pair',
      authenticated: false,
      body: {
        'code': clean,
        'deviceFingerprint': fp,
        'deviceName': deviceName,
        'platform': _resolvePlatformName(),
        if (fullName != null && fullName.trim().isNotEmpty) 'fullName': fullName.trim(),
        if (position != null && position.trim().isNotEmpty) 'position': position.trim(),
        if (shiftId != null && shiftId.trim().isNotEmpty) 'shiftId': shiftId.trim(),
      },
    );

    if (res['requiresProfile'] == true) {
      return res;
    }

    final token = res['token']?.toString();
    if (token == null || token.isEmpty) {
      throw ApiException(statusCode: 500, message: 'Server tidak mengembalikan token sesi.');
    }
    await api.saveToken(token);
    return res;
  }

  static Map<String, dynamic> buildPasskeyCreationPayload(
    Map<String, dynamic> rawOptions, {
    bool includePlatformAttachment = true,
  }) {
    final authSel = Map<String, dynamic>.from(
      (rawOptions['authenticatorSelection'] as Map<String, dynamic>?) ?? {},
    );
    if (includePlatformAttachment) {
      authSel['authenticatorAttachment'] = authSel['authenticatorAttachment'] ?? 'platform';
    } else {
      authSel.remove('authenticatorAttachment');
    }
    authSel['requireResidentKey'] = true;
    authSel['residentKey'] = 'required';
    // Google Android Credential Manager recommends `preferred` so devices with PIN/Pattern or
    // Class-2 biometrics don't reject creation with CreateCredentialNoCreateOptionException;
    // Android still enforces screen-lock verification and sets UV=true during creation.
    authSel['userVerification'] = 'preferred';

    return <String, dynamic>{
      ...rawOptions,
      'timeout': rawOptions['timeout'] ?? 60000,
      'attestation': rawOptions['attestation'] ?? 'none',
      'pubKeyCredParams': const [
        {'type': 'public-key', 'alg': -7},
        {'type': 'public-key', 'alg': -257},
      ],
      'excludeCredentials': rawOptions['excludeCredentials'] ?? const [],
      'authenticatorSelection': authSel,
    };
  }

  static bool isNoCreateOptionError(CredentialException e) {
    final combined = '${e.message} ${e.details ?? ''}'.toLowerCase();
    return combined.contains('no create option') || combined.contains('nocreateoption');
  }

  /// Enrolls a native FIDO2 Passkey in Android Credential Manager / iOS Keychain
  /// so the employee can recover their account in 1 tap if they accidentally delete the app.
  Future<Map<String, dynamic>> enrollPasskey() async {
    await _ensureCredentialManagerReady();
    if (!_credentialManager.isSupportedPlatform) {
      throw ApiException(statusCode: 400, message: 'Perangkat ini tidak mendukung Passkey native.');
    }

    final rawOptions = await api.request('GET', '/api/auth/webauthn/register-options');
    final primaryOptions = CredentialCreationOptions.fromJson(
      buildPasskeyCreationPayload(rawOptions, includePlatformAttachment: true),
    );

    late final PublicKeyCredential publicKeyCredential;
    try {
      publicKeyCredential = await _credentialManager.savePasskeyCredentials(
        request: primaryOptions,
      );
    } on CredentialException catch (e) {
      if (e.code == 601 || e.code == 301) {
        throw ApiException(statusCode: 400, message: 'Pembuatan Passkey dibatalkan.');
      }

      // Some Android 14+ third-party password managers (Bitwarden, 1Password, Samsung Pass)
      // reject `authenticatorAttachment: "platform"`. Retry once without attachment restriction.
      if (isNoCreateOptionError(e)) {
        try {
          final relaxedOptions = CredentialCreationOptions.fromJson(
            buildPasskeyCreationPayload(rawOptions, includePlatformAttachment: false),
          );
          publicKeyCredential = await _credentialManager.savePasskeyCredentials(
            request: relaxedOptions,
          );
        } on CredentialException catch (retryErr) {
          if (retryErr.code == 601 || retryErr.code == 301) {
            throw ApiException(statusCode: 400, message: 'Pembuatan Passkey dibatalkan.');
          }
          if (isNoCreateOptionError(retryErr)) {
            throw ApiException(
              statusCode: 400,
              message:
                  'Penyedia Passkey tidak tersedia di HP ini. Pastikan: (1) Kunci layar (PIN/Sidik Jari) aktif, (2) Akun Google sudah login & Google Password Manager aktif di Pengaturan → Sandi, kunci sandi & akun, (3) Google Play Services sudah diperbarui.',
            );
          }
          final detail = retryErr.details?.toString();
          throw ApiException(
            statusCode: 400,
            message:
                'Passkey error (${retryErr.code}): ${detail != null && detail.isNotEmpty ? detail : retryErr.message}',
          );
        }
      } else {
        final detail = e.details?.toString();
        throw ApiException(
          statusCode: 400,
          message: 'Passkey error (${e.code}): ${detail != null && detail.isNotEmpty ? detail : e.message}',
        );
      }
    }

    final fp = await api.getOrCreateDeviceFingerprint();
    final deviceName = await _resolveDeviceName();
    final payload = Map<String, dynamic>.from(publicKeyCredential.toJson());

    return api.request(
      'POST',
      '/api/auth/webauthn/register-verify',
      body: {
        'response': payload,
        'deviceFingerprint': fp,
        'deviceName': deviceName,
      },
    );
  }

  /// Usernameless 1-tap Passkey recovery login (for accidental app uninstall/reinstall on same phone).
  Future<Map<String, dynamic>> loginWithPasskey() async {
    await _ensureCredentialManagerReady();
    if (!_credentialManager.isSupportedPlatform) {
      throw ApiException(
        statusCode: 400,
        message: 'Passkey tidak didukung di perangkat ini. Minta kode login ke Admin.',
      );
    }

    final optionsRes = await api.request(
      'POST',
      '/api/auth/webauthn/login-options',
      authenticated: false,
      body: {},
    );
    final challenge = optionsRes['challenge']?.toString();
    final rpId = optionsRes['rpId']?.toString();
    if (challenge == null || challenge.isEmpty || rpId == null || rpId.isEmpty) {
      throw ApiException(statusCode: 500, message: 'Gagal memuat tantangan Passkey dari server.');
    }

    late final Credentials credentials;
    try {
      credentials = await _credentialManager.getCredentials(
        passKeyOption: CredentialLoginOptions(
          challenge: challenge,
          rpId: rpId,
          userVerification: 'required',
          conditionalUI: false,
        ),
        fetchOptions: FetchOptionsAndroid(
          passKey: true,
          passwordCredential: false,
          googleCredential: false,
        ),
      );
    } on CredentialException catch (e) {
      if (e.code == 201 || e.code == 601) {
        throw ApiException(statusCode: 400, message: 'Login Passkey dibatalkan.');
      }
      if (e.code == 202) {
        throw ApiException(
          statusCode: 404,
          message: 'Tidak ada Passkey AiraPay tersimpan di perangkat ini. Gunakan Kode Login dari Admin.',
        );
      }
      final detail = e.details?.toString();
      throw ApiException(
        statusCode: 400,
        message: 'Passkey error (${e.code}): ${detail != null && detail.isNotEmpty ? detail : e.message}',
      );
    }

    final passkeyCred = credentials.publicKeyCredential;
    if (passkeyCred == null) {
      throw ApiException(
        statusCode: 404,
        message: 'Tidak ada Passkey AiraPay tersimpan di perangkat ini. Gunakan Kode Login dari Admin.',
      );
    }

    final fp = await api.getOrCreateDeviceFingerprint();
    final deviceName = await _resolveDeviceName();
    final verifyRes = await api.request(
      'POST',
      '/api/auth/webauthn/login-verify',
      authenticated: false,
      body: {
        'response': passkeyCred.toJson(),
        'deviceFingerprint': fp,
        'deviceName': deviceName,
      },
    );

    final token = verifyRes['token']?.toString();
    if (token == null || token.isEmpty) {
      throw ApiException(statusCode: 500, message: 'Verifikasi Passkey berhasil, namun token sesi kosong.');
    }
    await api.saveToken(token);
    return verifyRes;
  }

  Future<bool> verifyLocalBiometric() async {
    try {
      final supported = await _localAuth.isDeviceSupported();
      final canCheck = await _localAuth.canCheckBiometrics;
      if (!supported || !canCheck) return true;
      return await _localAuth.authenticate(
        localizedReason: 'Verifikasi identitas Anda untuk presensi AiraPay',
        biometricOnly: false,
        persistAcrossBackgrounding: true,
      );
    } catch (_) {
      return true;
    }
  }

  Future<void> logout() async {
    try {
      await api.request('POST', '/api/auth/logout');
    } catch (_) {}
    await api.clearToken();
  }
}
