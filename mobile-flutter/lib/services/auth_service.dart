import 'dart:convert';
import 'dart:io';
import 'package:credential_manager/credential_manager.dart';
import 'package:device_info_plus/device_info_plus.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:local_auth/local_auth.dart';
import '../core/api_client.dart';

class AuthService {
  static const MethodChannel _nativePasskeyChannel = MethodChannel('airapay/passkey');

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
      final me = await api.request('GET', '/api/auth/me');
      final user = me['user'];
      if (user is Map) {
        final hint = (user['email'] ?? user['username'])?.toString();
        await api.saveLastUserIdentifier(hint);
      }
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
    final user = res['user'];
    if (user is Map) {
      final hint = (user['email'] ?? user['username'] ?? user['employeeId'])?.toString();
      await api.saveLastUserIdentifier(hint);
    }
    return res;
  }

  static Map<String, dynamic> buildPasskeyCreationPayload(
    Map<String, dynamic> rawOptions, {
    bool includePlatformAttachment = true,
    String userVerification = 'preferred',
  }) {
    final rawRp = (rawOptions['rp'] as Map?) ?? const {};
    final rawUser = (rawOptions['user'] as Map?) ?? const {};
    final rawExclude = (rawOptions['excludeCredentials'] as List?) ?? const [];

    final authSel = <String, dynamic>{
      'residentKey': 'required',
      'requireResidentKey': true,
      'userVerification': userVerification,
    };
    if (includePlatformAttachment) {
      authSel['authenticatorAttachment'] = 'platform';
    }

    final excludeList = rawExclude
        .whereType<Map>()
        .where((e) => e['id'] != null && e['id'].toString().isNotEmpty)
        .map(
          (e) => <String, dynamic>{
            'id': e['id'].toString(),
            'type': (e['type'] ?? 'public-key').toString(),
          },
        )
        .toList();

    return <String, dynamic>{
      'challenge': rawOptions['challenge'].toString(),
      'rp': <String, dynamic>{
        'name': (rawRp['name'] ?? 'AiraPay Attendance').toString(),
        'id': rawRp['id'].toString(),
      },
      'user': <String, dynamic>{
        'id': rawUser['id'].toString(),
        'name': (rawUser['name'] ?? '').toString(),
        'displayName': (rawUser['displayName'] ?? rawUser['name'] ?? 'Karyawan').toString(),
      },
      'pubKeyCredParams': const [
        {'type': 'public-key', 'alg': -7},
        {'type': 'public-key', 'alg': -257},
      ],
      'timeout': rawOptions['timeout'] is int ? rawOptions['timeout'] : 180000,
      'attestation': 'none',
      'excludeCredentials': excludeList,
      'authenticatorSelection': authSel,
    };
  }

  static bool isNoCreateOptionError(CredentialException e) {
    final combined = '${e.message} ${e.details ?? ''}'.toLowerCase();
    return combined.contains('no create option') || combined.contains('nocreateoption');
  }

  static String formatNativeDiagnostics(PlatformException e, {String? rpId}) {
    final parts = <String>[e.code];
    final details = e.details;
    if (details is Map) {
      final cls = details['exceptionClass']?.toString();
      final fidoErr = details['fidoError']?.toString();
      final dom = details['domError']?.toString();
      final sdk = details['sdkInt']?.toString();
      final dev = details['device']?.toString();
      final gms = details['gmsStatus']?.toString();
      if (cls != null && cls.isNotEmpty) parts.add(cls);
      if (fidoErr != null && fidoErr.isNotEmpty) parts.add('FIDO=$fidoErr');
      if (dom != null && dom.isNotEmpty) parts.add('DOM=$dom');
      if (sdk != null && sdk.isNotEmpty) parts.add('API $sdk${dev != null && dev.isNotEmpty ? ' $dev' : ''}');
      if (gms != null && gms.isNotEmpty) parts.add('GMS=$gms');
    }
    if (rpId != null && rpId.isNotEmpty) parts.add('rp=$rpId');
    return parts.join(' | ');
  }

  Future<void> openPasskeySettings() async {
    if (!Platform.isAndroid) return;
    try {
      await _nativePasskeyChannel.invokeMethod('openCredentialSettings');
    } catch (_) {}
  }

  Future<Map<String, dynamic>> _createAndroidPasskeyNative(
    Map<String, dynamic> rawOptions,
  ) async {
    final rpId = ((rawOptions['rp'] as Map?)?['id'])?.toString();
    // Always enforce platform authenticator so Android binds to this phone / Google Password Manager
    // and never falls back to cross-platform ("Other device" / USB security key).
    // Native MainActivity automatically falls back from Jetpack CredentialManager (Tier 1)
    // to direct GMS Fido2ApiClient (Tier 2) on OEM ROMs with broken AOSP CredentialManagerService.
    final payload = buildPasskeyCreationPayload(
      rawOptions,
      includePlatformAttachment: true,
      userVerification: 'required',
    );
    try {
      final responseJson = await _nativePasskeyChannel.invokeMethod<String>(
        'createPasskey',
        {'requestJson': jsonEncode(payload)},
      );
      if (responseJson == null || responseJson.isEmpty) {
        throw ApiException(statusCode: 500, message: 'Respons Passkey dari Android kosong.');
      }
      return Map<String, dynamic>.from(jsonDecode(responseJson) as Map);
    } on PlatformException catch (e) {
      if (e.code == 'CANCELLED') {
        throw ApiException(statusCode: 400, message: 'Pembuatan Passkey dibatalkan.');
      }
      final diag = formatNativeDiagnostics(e, rpId: rpId);
      debugPrint('AiraPay Passkey create error: $diag');
      if (e.code == 'NO_CREATE_OPTION' || e.code == 'PROVIDER_CONFIG') {
        throw ApiException(
          statusCode: 400,
          code: 'PASSKEY_NO_CREATE_OPTION',
          message:
              'Google Password Manager belum aktif sebagai layanan Passkey di HP ini. Aktifkan kunci layar dan layanan Google di Pengaturan perangkat.',
        );
      }
      throw ApiException(
        statusCode: 400,
        message: 'Gagal membuat Passkey di perangkat ini. Pastikan kunci layar dan biometrik aktif.',
      );
    }
  }

  /// Enrolls a native FIDO2 Passkey in Android Credential Manager / iOS Keychain
  /// so the employee can recover their account in 1 tap if they accidentally delete the app.
  Future<Map<String, dynamic>> enrollPasskey() async {
    final rawOptions = await api.request('GET', '/api/auth/webauthn/register-options');

    late final Map<String, dynamic> payload;
    if (Platform.isAndroid) {
      payload = await _createAndroidPasskeyNative(rawOptions);
    } else {
      await _ensureCredentialManagerReady();
      if (!_credentialManager.isSupportedPlatform) {
        throw ApiException(statusCode: 400, message: 'Perangkat ini tidak mendukung Passkey native.');
      }
      final creationOptions = CredentialCreationOptions.fromJson(
        buildPasskeyCreationPayload(rawOptions, includePlatformAttachment: true),
      );
      try {
        final publicKeyCredential = await _credentialManager.savePasskeyCredentials(
          request: creationOptions,
        );
        payload = Map<String, dynamic>.from(publicKeyCredential.toJson());
      } on CredentialException catch (e) {
        if (e.code == 601 || e.code == 301) {
          throw ApiException(statusCode: 400, message: 'Pembuatan Passkey dibatalkan.');
        }
        final detail = e.details?.toString();
        throw ApiException(
          statusCode: 400,
          message: 'Passkey error (${e.code}): ${detail != null && detail.isNotEmpty ? detail : e.message}',
        );
      }
    }

    final fp = await api.getOrCreateDeviceFingerprint();
    final deviceName = await _resolveDeviceName();

    final verifyRes = await api.request(
      'POST',
      '/api/auth/webauthn/register-verify',
      body: {
        'response': payload,
        'deviceFingerprint': fp,
        'deviceName': deviceName,
      },
    );

    await api.saveLastPasskeyCredentialId(payload['id']?.toString());
    final rawUser = rawOptions['user'];
    if (rawUser is Map) {
      await api.saveLastUserIdentifier(rawUser['name']?.toString());
    }
    return verifyRes;
  }

  /// Usernameless or allowList-assisted 1-tap Passkey login (works after logout or reinstall,
  /// including OEM Android ROMs that use direct GMS Fido2ApiClient).
  Future<Map<String, dynamic>> loginWithPasskey({String? identifier}) async {
    final fp = await api.getOrCreateDeviceFingerprint();
    final cachedIdentifier = await api.getLastUserIdentifier();
    final effectiveIdentifier = (identifier != null && identifier.trim().isNotEmpty)
        ? identifier.trim()
        : cachedIdentifier;
    final cachedCredId = await api.getLastPasskeyCredentialId();

    Map<String, dynamic> optionsRes;
    try {
      optionsRes = await api.request(
        'POST',
        '/api/auth/webauthn/login-options',
        authenticated: false,
        body: {
          if (effectiveIdentifier != null && effectiveIdentifier.isNotEmpty)
            'identifier': effectiveIdentifier,
          if (fp.isNotEmpty) 'deviceFingerprint': fp,
        },
      );
    } on ApiException catch (e) {
      // If a stale cached identifier returned 404 (not user-entered), fall back to discoverable options
      if (e.statusCode == 404 && (identifier == null || identifier.trim().isEmpty)) {
        optionsRes = await api.request(
          'POST',
          '/api/auth/webauthn/login-options',
          authenticated: false,
          body: {},
        );
      } else {
        rethrow;
      }
    }

    final challenge = optionsRes['challenge']?.toString();
    final rpId = optionsRes['rpId']?.toString();
    if (challenge == null || challenge.isEmpty || rpId == null || rpId.isEmpty) {
      throw ApiException(statusCode: 500, message: 'Gagal memuat tantangan Passkey dari server.');
    }

    final rawAllow = (optionsRes['allowCredentials'] as List?) ?? const [];
    final allowCredentials = rawAllow
        .whereType<Map>()
        .where((e) => e['id'] != null && e['id'].toString().trim().isNotEmpty)
        .map(
          (e) => <String, dynamic>{
            'id': e['id'].toString().trim(),
            'type': (e['type'] ?? 'public-key').toString(),
            'transports': e['transports'] is List && (e['transports'] as List).isNotEmpty
                ? e['transports']
                : const ['internal'],
          },
        )
        .toList();

    if (allowCredentials.isEmpty && cachedCredId != null && cachedCredId.isNotEmpty) {
      allowCredentials.add(<String, dynamic>{
        'id': cachedCredId,
        'type': 'public-key',
        'transports': const ['internal'],
      });
    }

    late final Map<String, dynamic> responsePayload;
    if (Platform.isAndroid) {
      final getJson = jsonEncode({
        'challenge': challenge,
        'rpId': rpId,
        'timeout': 180000,
        'userVerification': 'required',
        if (allowCredentials.isNotEmpty) 'allowCredentials': allowCredentials,
      });
      try {
        final rawResp = await _nativePasskeyChannel.invokeMethod<String>(
          'getPasskey',
          {'requestJson': getJson},
        );
        if (rawResp == null || rawResp.isEmpty) {
          throw ApiException(
            statusCode: 404,
            message: 'Tidak ada Passkey AiraPay tersimpan di perangkat ini. Gunakan Kode Login dari Admin.',
          );
        }
        responsePayload = Map<String, dynamic>.from(jsonDecode(rawResp) as Map);
      } on PlatformException catch (e) {
        if (e.code == 'CANCELLED') {
          throw ApiException(statusCode: 400, message: 'Login Passkey dibatalkan.');
        }
        if (e.code == 'NEEDS_IDENTIFIER') {
          throw ApiException(
            statusCode: 404,
            code: 'PASSKEY_NEEDS_IDENTIFIER',
            message: 'Masukkan email atau username akun Anda untuk memanggil Passkey perangkat ini.',
          );
        }
        if (e.code == 'NO_CREDENTIAL') {
          if (allowCredentials.isEmpty) {
            throw ApiException(
              statusCode: 404,
              code: 'PASSKEY_NEEDS_IDENTIFIER',
              message: 'Masukkan email atau username akun Anda untuk memanggil Passkey perangkat ini.',
            );
          }
          throw ApiException(
            statusCode: 404,
            message: 'Tidak ada Passkey AiraPay tersimpan di perangkat ini. Gunakan Kode Login dari Admin.',
          );
        }
        final diag = formatNativeDiagnostics(e, rpId: rpId);
        debugPrint('AiraPay Passkey get error: $diag');
        throw ApiException(
          statusCode: 400,
          message: 'Gagal memverifikasi Passkey di perangkat ini. Coba lagi atau gunakan Kode Login dari Admin.',
        );
      }
    } else {
      await _ensureCredentialManagerReady();
      if (!_credentialManager.isSupportedPlatform) {
        throw ApiException(
          statusCode: 400,
          message: 'Passkey tidak didukung di perangkat ini. Minta kode login ke Admin.',
        );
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
      responsePayload = Map<String, dynamic>.from(passkeyCred.toJson());
    }

    final deviceName = await _resolveDeviceName();
    final verifyRes = await api.request(
      'POST',
      '/api/auth/webauthn/login-verify',
      authenticated: false,
      body: {
        if (effectiveIdentifier != null && effectiveIdentifier.isNotEmpty)
          'identifier': effectiveIdentifier,
        'response': responsePayload,
        'deviceFingerprint': fp,
        'deviceName': deviceName,
      },
    );

    final token = verifyRes['token']?.toString();
    if (token == null || token.isEmpty) {
      throw ApiException(statusCode: 500, message: 'Verifikasi Passkey berhasil, namun token sesi kosong.');
    }
    await api.saveToken(token);
    await api.saveLastPasskeyCredentialId(responsePayload['id']?.toString());
    final user = verifyRes['user'];
    if (user is Map) {
      await api.saveLastUserIdentifier((user['email'] ?? user['username'])?.toString());
    }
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
