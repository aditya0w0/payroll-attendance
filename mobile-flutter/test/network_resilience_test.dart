import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:geolocator/geolocator.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:airapay_employee/core/api_client.dart';
import 'package:airapay_employee/services/attendance_service.dart';
import 'package:airapay_employee/services/auth_service.dart';
import 'package:airapay_employee/services/update_service.dart';
import 'package:airapay_employee/services/wifi_hardware_service.dart';

class _MemoryApiClient extends ApiClient {
  int getCount = 0;
  int postCount = 0;
  Future<Map<String, dynamic>> Function(String method, String path, Map<String, dynamic>? body)? handler;

  _MemoryApiClient({this.handler});

  @override
  Future<String?> getToken() async => 'tok_live';

  @override
  Future<String> getOrCreateDeviceFingerprint() async => 'fp_bad_net_test';

  @override
  Future<Map<String, dynamic>> request(
    String method,
    String path, {
    Map<String, dynamic>? body,
    bool authenticated = true,
  }) async {
    if (method == 'GET') getCount++;
    if (method == 'POST') postCount++;
    if (handler != null) return handler!(method, path, body);
    return {'success': true};
  }
}

void main() {
  group('ApiClient bad-connection retry & resilience', () {
    test('retries transient 503 and SocketException on GET and succeeds on 3rd attempt', () async {
      var attempts = 0;
      final mockHttp = MockClient((req) async {
        attempts++;
        if (attempts == 1) {
          throw const SocketException('Temporary Wi-Fi drop');
        }
        if (attempts == 2) {
          return http.Response('{"error":"Bad Gateway"}', 502);
        }
        return http.Response('{"ok":true,"attempt":3}', 200);
      });

      final client = ApiClient(
        httpClient: mockHttp,
        sleep: (_) async {},
      );

      final res = await client.request('GET', '/api/employee/dashboard', authenticated: false);
      expect(attempts, 3);
      expect(res['ok'], true);
      expect(res['attempt'], 3);
    });

    test('never retries non-idempotent POST requests on timeout and surfaces NETWORK_TIMEOUT', () async {
      var attempts = 0;
      final mockHttp = MockClient((req) async {
        attempts++;
        throw TimeoutException('Slow 4G timeout');
      });

      final client = ApiClient(
        httpClient: mockHttp,
        sleep: (_) async {},
      );

      await expectLater(
        client.request('POST', '/api/qr/scan', authenticated: false, body: {'token': 'qr_1'}),
        throwsA(
          isA<ApiException>()
              .having((e) => e.statusCode, 'statusCode', 408)
              .having((e) => e.code, 'code', 'NETWORK_TIMEOUT'),
        ),
      );
      expect(attempts, 1);
    });
  });

  group('AttendanceService lost-response recovery & offline cache', () {
    test('reconciles lost-response timeout on POST /api/qr/scan when server already recorded CHECK_IN', () async {
      var dashboardCalls = 0;
      final api = _MemoryApiClient(
        handler: (method, path, body) async {
          if (method == 'GET' && path == '/api/employee/dashboard') {
            dashboardCalls++;
            if (dashboardCalls == 1) {
              return {
                'today': {'state': 'NOT_CHECKED_IN'},
              };
            }
            return {
              'today': {'state': 'CHECKED_IN'},
            };
          }
          if (method == 'POST' && path == '/api/qr/scan') {
            throw ApiException(
              statusCode: 408,
              code: 'NETWORK_TIMEOUT',
              message: 'Koneksi timeout',
            );
          }
          return {};
        },
      );

      final svc = AttendanceService(api);
      // Seed previous state before scan
      await svc.getDashboard();

      final result = await svc.submitQrScan(
        rawQrValue: 'qr_live_1',
        position: Position(
          longitude: 109.658312,
          latitude: -6.930549,
          timestamp: DateTime.now(),
          accuracy: 10.0,
          altitude: 0,
          altitudeAccuracy: 0,
          heading: 0,
          headingAccuracy: 0,
          speed: 0,
          speedAccuracy: 0,
        ),
        wifi: const WifiHardwareSnapshot(wifiBssid: 'aa:bb:cc:11:22:33'),
      );

      expect(result['success'], true);
      expect(result['recoveredFromTimeout'], true);
      expect(result['action'], 'CHECK_IN');
    });

    test('falls back to cached dashboard when device loses internet after initial load', () async {
      var failNetwork = false;
      final api = _MemoryApiClient(
        handler: (method, path, body) async {
          if (failNetwork) {
            throw ApiException(statusCode: 0, code: 'NETWORK_OFFLINE', message: 'Offline');
          }
          return {
            'today': {'state': 'CHECKED_IN'},
            'employee': {'fullName': 'Aditya'},
          };
        },
      );

      final svc = AttendanceService(api);
      final online = await svc.getDashboard();
      expect(online['_offlineCache'], isNull);

      failNetwork = true;
      final offline = await svc.getDashboard();
      expect(offline['_offlineCache'], true);
      expect((offline['employee'] as Map)['fullName'], 'Aditya');
    });

    test('markPasskeyEnrolled immediately flips cached hasPasskey to true and expires 15s TTL', () async {
      var calls = 0;
      final api = _MemoryApiClient(
        handler: (method, path, body) async {
          calls++;
          return {
            'security': {'hasPasskey': calls >= 2},
            'today': {'state': 'NOT_CHECKED_IN'},
          };
        },
      );

      final svc = AttendanceService(api);
      final initial = await svc.getDashboard(useMemoryTtl: true);
      expect((initial['security'] as Map)['hasPasskey'], false);
      expect(calls, 1);

      // Within 15s TTL, memory cache returns without hitting network
      final cachedBefore = await svc.getDashboard(useMemoryTtl: true);
      expect((cachedBefore['security'] as Map)['hasPasskey'], false);
      expect(calls, 1);

      // After passkey enrollment succeeds, cached state flips immediately AND TTL is expired
      svc.markPasskeyEnrolled();
      final cachedImmediately = await svc.getCachedDashboard();
      expect((cachedImmediately!['security'] as Map)['hasPasskey'], true);

      final refreshed = await svc.getDashboard(useMemoryTtl: true);
      expect((refreshed['security'] as Map)['hasPasskey'], true);
      expect(calls, 2);
    });

    test('reconciles cold-start timeout scan via server checkInAtIso without prior cache', () {
      final scanStarted = DateTime.utc(2026, 12, 16, 1, 0, 0);
      final recovered = AttendanceService.reconcileTimedOutScan(
        previousDashboard: null,
        liveDashboard: {
          'today': {
            'shiftDate': '2026-12-16',
            'state': 'CHECKED_IN',
            'activeRecord': {
              'checkInAtIso': '2026-12-16T01:00:02.000Z',
            },
          },
        },
        scanStartedAtUtc: scanStarted,
      );
      expect(recovered, isNotNull);
      expect(recovered!['recoveredFromTimeout'], true);
      expect(recovered['action'], 'CHECK_IN');
    });

    test('does NOT falsely recover on cold-start when activeRecord is hours old', () {
      final scanStarted = DateTime.utc(2026, 12, 16, 5, 0, 0);
      final recovered = AttendanceService.reconcileTimedOutScan(
        previousDashboard: null,
        liveDashboard: {
          'today': {
            'shiftDate': '2026-12-16',
            'state': 'CHECKED_IN',
            'activeRecord': {
              'checkInAtIso': '2026-12-16T01:00:02.000Z',
            },
          },
        },
        scanStartedAtUtc: scanStarted,
      );
      expect(recovered, isNull);
    });

    test('prevents cross-day stale cache false-positive when server punch timestamp is old', () {
      final scanStarted = DateTime.utc(2026, 12, 16, 1, 0, 0);
      final recovered = AttendanceService.reconcileTimedOutScan(
        previousDashboard: {
          'today': {'shiftDate': '2026-12-15', 'state': 'COMPLETED'},
        },
        liveDashboard: {
          'today': {
            'shiftDate': '2026-12-16',
            'state': 'CHECKED_IN',
            'activeRecord': {
              'checkInAtIso': '2026-12-15T20:00:00.000Z',
            },
          },
        },
        scanStartedAtUtc: scanStarted,
      );
      expect(recovered, isNull);
    });
  });

  group('UpdateService OTA APK SHA-256 verification', () {
    test('parses sha256sum sidecar text and verifies matching vs corrupted APK bytes', () {
      const samplePayload = 'AiraPay-Employee-Release-Binary-Payload';
      // SHA-256 of samplePayload
      const expectedHash = 'd35eae1ed6a3f5da14fdedea39f68d7e54fb9c9540d15ac40afc6772762ae51b';
      final parsed = UpdateService.parseSha256Text('$expectedHash  AiraPay-Employee-v1.0.6.apk\n');
      expect(parsed, expectedHash);
      expect(UpdateService.parseSha256Text('invalid-checksum'), isNull);

      final bytes = utf8.encode(samplePayload);
      expect(UpdateService.verifyBytesSha256(bytes, expectedHash), true);
      expect(UpdateService.verifyBytesSha256(utf8.encode('corrupted'), expectedHash), false);
    });

    test('compares SemVer 2.0 beta prereleases strictly (1.0.7 > 1.0.7-beta.2 > 1.0.7-beta.1 > 1.0.6)', () {
      expect(UpdateService.compareSemver('1.0.7-beta.1', '1.0.6') > 0, true);
      expect(UpdateService.compareSemver('1.0.7-beta.2', '1.0.7-beta.1') > 0, true);
      expect(UpdateService.compareSemver('1.0.7', '1.0.7-beta.2') > 0, true);
      expect(UpdateService.compareSemver('1.0.6', '1.0.7-beta.1') < 0, true);
      expect(UpdateService.compareSemver('1.0.7-beta.1+8', '1.0.7-beta.1') == 0, true);
    });
  });

  group('AuthService Android Credential Manager Passkey options', () {
    test('enforces platform authenticator by default and omits extra WebAuthn keys cleanly', () {
      final raw = <String, dynamic>{
        'challenge': 'abc123',
        'rp': {'id': 'airapay-app.vercel.app', 'name': 'AiraPay Attendance'},
        'user': {'id': 'dXNlcg', 'name': 'budi@toko.id', 'displayName': 'Budi'},
        'extensions': {'credProps': true},
        'hints': [],
        'authenticatorSelection': {
          'authenticatorAttachment': 'platform',
          'userVerification': 'required',
        },
      };

      final cleanDefault = AuthService.buildPasskeyCreationPayload(raw);
      final encodedDefault = jsonEncode(cleanDefault);
      expect(encodedDefault.contains('extensions'), false);
      expect(encodedDefault.contains('hints'), false);
      final defaultSel = cleanDefault['authenticatorSelection'] as Map<String, dynamic>;
      expect(defaultSel['authenticatorAttachment'], 'platform');
      expect(defaultSel['residentKey'], 'required');
      expect(defaultSel['requireResidentKey'], true);
      expect(defaultSel['userVerification'], 'preferred');

      final strictUv = AuthService.buildPasskeyCreationPayload(
        raw,
        includePlatformAttachment: true,
        userVerification: 'required',
      );
      final strictSel = strictUv['authenticatorSelection'] as Map<String, dynamic>;
      expect(strictSel['authenticatorAttachment'], 'platform');
      expect(strictSel['userVerification'], 'required');
    });

    test('detects CreateCredentialNoCreateOptionException across message/details variants', () {
      expect(
        AuthService.isNoCreateOptionMessage('Create failed', 'No create option available'),
        true,
      );
      expect(
        AuthService.isNoCreateOptionMessage('User cancelled', null),
        false,
      );
    });
  });
}
