import 'dart:convert';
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

  @override
  String toString() => message;
}

class ApiClient {
  static const _tokenKey = 'airapay_session_token';
  static const _fpKey = 'airapay_device_fingerprint';

  final FlutterSecureStorage _storage = const FlutterSecureStorage();
  final http.Client _http = http.Client();
  void Function()? onUnauthorized;

  Future<String?> getToken() => _storage.read(key: _tokenKey);

  Future<void> saveToken(String token) =>
      _storage.write(key: _tokenKey, value: token);

  Future<void> clearToken() => _storage.delete(key: _tokenKey);

  /// Generates and persists a stable hardware-scoped device fingerprint in
  /// Android Keystore / iOS Keychain so single-device binding remains intact.
  Future<String> getOrCreateDeviceFingerprint() async {
    final existing = await _storage.read(key: _fpKey);
    if (existing != null && existing.isNotEmpty) return existing;

    final rng = Random.secure();
    final bytes = List<int>.generate(24, (_) => rng.nextInt(256));
    final generated = 'fl_${base64UrlEncode(bytes).replaceAll('=', '')}';
    await _storage.write(key: _fpKey, value: generated);
    return generated;
  }

  Future<Map<String, dynamic>> request(
    String method,
    String path, {
    Map<String, dynamic>? body,
    bool authenticated = true,
  }) async {
    final uri = Uri.parse('${AppConfig.apiBaseUrl}$path');
    final headers = <String, String>{
      'Accept': 'application/json',
      'Content-Type': 'application/json',
      'X-Client-Auth': 'bearer',
      'User-Agent': 'AiraPayEmployeeFlutter/1.0',
    };

    if (authenticated) {
      final token = await getToken();
      if (token != null && token.isNotEmpty) {
        headers['Authorization'] = 'Bearer $token';
      }
    }

    late http.Response response;
    switch (method.toUpperCase()) {
      case 'GET':
        response = await _http.get(uri, headers: headers).timeout(const Duration(seconds: 15));
        break;
      case 'POST':
        response = await _http
            .post(uri, headers: headers, body: body != null ? jsonEncode(body) : null)
            .timeout(const Duration(seconds: 15));
        break;
      default:
        throw ApiException(statusCode: 400, message: 'Unsupported HTTP method: $method');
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
      throw ApiException(
        statusCode: response.statusCode,
        message: (decoded['message'] ?? decoded['error'] ?? 'Request failed (${response.statusCode})')
            .toString(),
        code: decoded['code']?.toString(),
        body: decoded,
      );
    }

    return decoded;
  }
}
