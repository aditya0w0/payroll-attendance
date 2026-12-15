import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:airapay_employee/core/api_client.dart';
import 'package:airapay_employee/services/auth_service.dart';
import 'package:airapay_employee/services/update_service.dart';

class _StubAuthApiClient extends ApiClient {
  String? storedToken;
  bool clearCalled = false;
  Future<Map<String, dynamic>> Function(String method, String path)? onRequest;

  _StubAuthApiClient({this.storedToken, this.onRequest});

  @override
  Future<String?> getToken() async => storedToken;

  @override
  Future<void> clearToken() async {
    clearCalled = true;
    storedToken = null;
  }

  @override
  Future<Map<String, dynamic>> request(
    String method,
    String path, {
    Map<String, dynamic>? body,
    bool authenticated = true,
  }) async {
    if (onRequest != null) {
      return onRequest!(method, path);
    }
    return {'user': {'id': 'u_1'}};
  }
}

void main() {
  group('AuthService.hasSession offline & revocation edge cases', () {
    test('preserves paired session token when device is offline (SocketException)', () async {
      final api = _StubAuthApiClient(
        storedToken: 'tok_valid_123',
        onRequest: (_, __) async => throw const SocketException('No internet connection'),
      );
      final auth = AuthService(api);

      expect(await auth.hasSession(), isTrue);
      expect(api.clearCalled, isFalse);
      expect(api.storedToken, 'tok_valid_123');
    });

    test('preserves paired session token on transient 503 backend error', () async {
      final api = _StubAuthApiClient(
        storedToken: 'tok_valid_123',
        onRequest: (_, __) async => throw ApiException(statusCode: 503, message: 'Service Unavailable'),
      );
      final auth = AuthService(api);

      expect(await auth.hasSession(), isTrue);
      expect(api.clearCalled, isFalse);
    });

    test('clears local session token on explicit 401 or 403 rejection', () async {
      for (final status in [401, 403]) {
        final api = _StubAuthApiClient(
          storedToken: 'tok_revoked',
          onRequest: (_, __) async => throw ApiException(statusCode: status, message: 'Unauthorized'),
        );
        final auth = AuthService(api);

        expect(await auth.hasSession(), isFalse);
        expect(api.clearCalled, isTrue);
        expect(api.storedToken, isNull);
      }
    });

    test('returns false immediately when no token is saved', () async {
      final api = _StubAuthApiClient(storedToken: null);
      final auth = AuthService(api);

      expect(await auth.hasSession(), isFalse);
      expect(api.clearCalled, isFalse);
    });
  });

  group('UpdateService.compareSemver edge cases', () {
    test('compares multi-digit patch/minor versions numerically and strips +build metadata', () {
      expect(UpdateService.compareSemver('1.0.10', '1.0.9'), greaterThan(0));
      expect(UpdateService.compareSemver('1.0.6+7', '1.0.6'), 0);
      expect(UpdateService.compareSemver('2.0.0', '1.9.99'), greaterThan(0));
      expect(UpdateService.compareSemver('1.0.5', '1.0.6'), lessThan(0));
    });
  });
}
