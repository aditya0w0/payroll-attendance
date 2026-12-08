import 'dart:io';
import 'package:device_info_plus/device_info_plus.dart';
import 'package:local_auth/local_auth.dart';
import '../core/api_client.dart';

class AuthService {
  final ApiClient api;
  final LocalAuthentication _localAuth = LocalAuthentication();

  AuthService(this.api);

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

  Future<bool> hasSession() async {
    final token = await api.getToken();
    if (token == null || token.isEmpty) return false;
    try {
      await api.request('GET', '/api/auth/me');
      return true;
    } catch (_) {
      await api.clearToken();
      return false;
    }
  }

  Future<Map<String, dynamic>> login({
    required String identifier,
    required String password,
  }) async {
    final fp = await api.getOrCreateDeviceFingerprint();
    final deviceName = await _resolveDeviceName();
    final res = await api.request(
      'POST',
      '/api/auth/login',
      authenticated: false,
      body: {
        'identifier': identifier.trim(),
        'password': password,
        'deviceFingerprint': fp,
        'deviceName': deviceName,
      },
    );
    if (res['requiresWebAuthn'] == true) {
      throw ApiException(
        statusCode: 403,
        code: 'REQUIRES_WEBAUTHN',
        message:
            'Akun ini terikat Passkey web (${res['boundDeviceName'] ?? 'Perangkat Resmi'}). Masuk melalui PWA browser atau minta Owner mereset pengikatan perangkat.',
      );
    }
    final token = res['token']?.toString();
    if (token == null || token.isEmpty) {
      throw ApiException(statusCode: 500, message: 'Server tidak mengembalikan token sesi.');
    }
    await api.saveToken(token);
    return res;
  }

  Future<Map<String, dynamic>> joinWithStoreCode({
    required String joinCode,
    required String fullName,
    required String username,
    required String email,
    required String password,
  }) async {
    final cleanEmail = email.trim().toLowerCase();
    final cleanUsername = username.trim().isNotEmpty
        ? username.trim().toLowerCase()
        : cleanEmail.split('@').first.replaceAll(RegExp(r'[^a-z0-9._-]'), '').padRight(3, '0');
    await api.request(
      'POST',
      '/api/join',
      authenticated: false,
      body: {
        'joinCode': joinCode.trim().toUpperCase(),
        'fullName': fullName.trim(),
        'username': cleanUsername,
        'email': cleanEmail,
        'password': password,
      },
    );
    // Automatically sign in to bind this physical device and obtain a Bearer token
    return login(identifier: cleanEmail, password: password);
  }

  Future<bool> verifyLocalBiometric() async {
    try {
      final supported = await _localAuth.isDeviceSupported();
      final canCheck = await _localAuth.canCheckBiometrics;
      if (!supported || !canCheck) return true;
      return await _localAuth.authenticate(
        localizedReason: 'Verifikasi identitas Anda untuk presensi AiraPay',
        options: const AuthenticationOptions(biometricOnly: false, stickyAuth: true),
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
