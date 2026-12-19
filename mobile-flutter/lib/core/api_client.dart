import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;
import 'config.dart';

class ApiException implements Exception {
  final int statusCode;
  final String message;
  final String? code;
  final Map<String, dynamic> body;

  ApiException({
    required this.statusCode,
    required this.message,
    this.code,
    this.body = const {},
  });

  bool get isTransientNetworkError =>
      statusCode == 0 || statusCode == 408 || statusCode == 429 || statusCode >= 500;

  @override
  String toString() => message;
}

class ApiClient {
  static const _tokenKey = 'airapay_session_token';
  static const _fpKey = 'airapay_device_fingerprint';
  static const _updateChannelKey = 'airapay_update_channel';
  static const _passkeyCredIdKey = 'airapay_passkey_cred_id';
  static const _lastIdentifierKey = 'airapay_last_user_identifier';

  final FlutterSecureStorage _storage;
  final http.Client _http;
  final Future<void> Function(Duration) _sleep;
  void Function()? onUnauthorized;

  // In-memory hot cache avoids Android Keystore IPC decryption on every HTTP request
  String? _cachedToken;
  bool _tokenLoaded = false;
  String? _cachedFingerprint;

  ApiClient({
    FlutterSecureStorage? storage,
    http.Client? httpClient,
    Future<void> Function(Duration)? sleep,
  })  : _storage = storage ?? const FlutterSecureStorage(),
        _http = httpClient ?? http.Client(),
        _sleep = sleep ?? Future.delayed;

  static bool isRetryableStatus(int status) =>
      status == 408 || status == 429 || status == 502 || status == 503 || status == 504;

  static Duration retryDelayForAttempt(int attempt) {
    switch (attempt) {
      case 0:
        return const Duration(milliseconds: 300);
      case 1:
        return const Duration(milliseconds: 800);
      default:
        return const Duration(milliseconds: 1500);
    }
  }

  Future<String?> getToken() async {
    if (_tokenLoaded) return _cachedToken;
    _cachedToken = await _storage.read(key: _tokenKey);
    _tokenLoaded = true;
    return _cachedToken;
  }

  Future<void> saveToken(String token) async {
    _cachedToken = token;
    _tokenLoaded = true;
    await _storage.write(key: _tokenKey, value: token);
  }

  Future<void> clearToken() async {
    _cachedToken = null;
    _tokenLoaded = true;
    await _storage.delete(key: _tokenKey);
  }

  Future<String?> getLastPasskeyCredentialId() async {
    try {
      final v = await _storage.read(key: _passkeyCredIdKey);
      return (v != null && v.trim().isNotEmpty) ? v.trim() : null;
    } catch (_) {
      return null;
    }
  }

  Future<void> saveLastPasskeyCredentialId(String? credentialId) async {
    final clean = credentialId?.trim();
    if (clean == null || clean.isEmpty || clean.endsWith('...')) return;
    try {
      await _storage.write(key: _passkeyCredIdKey, value: clean);
    } catch (_) {}
  }

  Future<String?> getLastUserIdentifier() async {
    try {
      final v = await _storage.read(key: _lastIdentifierKey);
      return (v != null && v.trim().isNotEmpty) ? v.trim() : null;
    } catch (_) {
      return null;
    }
  }

  Future<void> saveLastUserIdentifier(String? identifier) async {
    final clean = identifier?.trim();
    if (clean == null || clean.isEmpty) return;
    try {
      await _storage.write(key: _lastIdentifierKey, value: clean);
    } catch (_) {}
  }

  Future<String> getUpdateChannel() async {
    try {
      final raw = await _storage.read(key: _updateChannelKey);
      return raw == 'beta' ? 'beta' : 'stable';
    } catch (_) {
      return 'stable';
    }
  }

  Future<void> setUpdateChannel(String channel) async {
    final clean = channel == 'beta' ? 'beta' : 'stable';
    try {
      await _storage.write(key: _updateChannelKey, value: clean);
    } catch (_) {}
  }

  /// Generates and persists a stable hardware-scoped device fingerprint in
  /// Android Keystore / iOS Keychain so single-device binding remains intact.
  Future<String> getOrCreateDeviceFingerprint() async {
    if (_cachedFingerprint != null && _cachedFingerprint!.isNotEmpty) {
      return _cachedFingerprint!;
    }
    final existing = await _storage.read(key: _fpKey);
    if (existing != null && existing.isNotEmpty) {
      _cachedFingerprint = existing;
      return existing;
    }

    final rng = Random.secure();
    final bytes = List<int>.generate(24, (_) => rng.nextInt(256));
    final generated = 'fl_${base64UrlEncode(bytes).replaceAll('=', '')}';
    await _storage.write(key: _fpKey, value: generated);
    _cachedFingerprint = generated;
    return generated;
  }

  Future<Map<String, dynamic>> request(
    String method,
    String path, {
    Map<String, dynamic>? body,
    bool authenticated = true,
  }) async {
    final upper = method.toUpperCase();
    final isGet = upper == 'GET';
    final maxAttempts = isGet ? 3 : 1;
    final perAttemptTimeout = isGet ? const Duration(seconds: 8) : const Duration(seconds: 12);

    final uri = Uri.parse('${AppConfig.apiBaseUrl}$path');
    final headers = <String, String>{
      'Accept': 'application/json',
      'Accept-Encoding': 'gzip',
      if (!isGet) 'Content-Type': 'application/json',
      'X-Client-Auth': 'bearer',
      'User-Agent': 'AiraPayEmployeeFlutter/1.0',
    };

    if (authenticated) {
      final token = await getToken();
      if (token != null && token.isNotEmpty) {
        headers['Authorization'] = 'Bearer $token';
      }
    }

    final encodedBody = body != null ? jsonEncode(body) : null;

    for (var attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        late http.Response response;
        switch (upper) {
          case 'GET':
            response = await _http.get(uri, headers: headers).timeout(perAttemptTimeout);
            break;
          case 'POST':
            response = await _http
                .post(uri, headers: headers, body: encodedBody)
                .timeout(perAttemptTimeout);
            break;
          default:
            throw ApiException(statusCode: 400, message: 'Unsupported HTTP method: $method');
        }

        if (isGet && isRetryableStatus(response.statusCode) && attempt + 1 < maxAttempts) {
          await _sleep(retryDelayForAttempt(attempt));
          continue;
        }

        Map<String, dynamic> decoded = {};
        if (response.body.trim().isNotEmpty) {
          try {
            final parsed = jsonDecode(response.body);
            if (parsed is Map<String, dynamic>) decoded = parsed;
          } catch (_) {}
        }

        if (response.statusCode == 401 && authenticated) {
          await clearToken();
          onUnauthorized?.call();
        }

        if (response.statusCode >= 400) {
          final rawError = decoded['error']?.toString();
          final rawMessage = decoded['message']?.toString();
          final inferredCode = decoded['code']?.toString() ??
              (rawError != null && RegExp(r'^[A-Z0-9_]+$').hasMatch(rawError) ? rawError : null);
          final displayMsg = (rawMessage != null && rawMessage.trim().isNotEmpty)
              ? rawMessage.trim()
              : (rawError != null && rawError.trim().isNotEmpty && rawError != inferredCode)
                  ? rawError.trim()
                  : 'Permintaan gagal (kode ${response.statusCode}).';
          throw ApiException(
            statusCode: response.statusCode,
            message: displayMsg,
            code: inferredCode,
            body: decoded,
          );
        }

        return decoded;
      } on ApiException {
        rethrow;
      } on TimeoutException {
        if (isGet && attempt + 1 < maxAttempts) {
          await _sleep(retryDelayForAttempt(attempt));
          continue;
        }
        throw ApiException(
          statusCode: 408,
          code: 'NETWORK_TIMEOUT',
          message: 'Koneksi ke server lambat atau timeout. Periksa sinyal Wi-Fi/seluler lalu coba lagi.',
        );
      } on SocketException {
        if (isGet && attempt + 1 < maxAttempts) {
          await _sleep(retryDelayForAttempt(attempt));
          continue;
        }
        throw ApiException(
          statusCode: 0,
          code: 'NETWORK_OFFLINE',
          message: 'Tidak ada koneksi internet. Pastikan Wi-Fi atau data seluler aktif.',
        );
      } on http.ClientException {
        if (isGet && attempt + 1 < maxAttempts) {
          await _sleep(retryDelayForAttempt(attempt));
          continue;
        }
        throw ApiException(
          statusCode: 0,
          code: 'NETWORK_INTERRUPTED',
          message: 'Koneksi terputus saat menghubungi server. Coba lagi sebentar.',
        );
      }
    }

    throw ApiException(
      statusCode: 0,
      code: 'NETWORK_OFFLINE',
      message: 'Gagal terhubung ke server setelah beberapa percobaan.',
    );
  }
}
