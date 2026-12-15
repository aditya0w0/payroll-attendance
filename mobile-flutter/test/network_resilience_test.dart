import 'dart:async';
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:geolocator/geolocator.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:airapay_employee/core/api_client.dart';
import 'package:airapay_employee/services/attendance_service.dart';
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
  });
}
