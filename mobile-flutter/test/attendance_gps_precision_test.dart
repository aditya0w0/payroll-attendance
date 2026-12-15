import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:geolocator/geolocator.dart';
import 'package:airapay_employee/core/api_client.dart';
import 'package:airapay_employee/services/attendance_service.dart';
import 'package:airapay_employee/services/wifi_hardware_service.dart';

class _FakeApiClient extends ApiClient {
  String? lastMethod;
  String? lastPath;
  Map<String, dynamic>? lastBody;

  @override
  Future<String> getOrCreateDeviceFingerprint() async => 'fp_test_android_01';

  @override
  Future<Map<String, dynamic>> request(
    String method,
    String path, {
    Map<String, dynamic>? body,
    bool authenticated = true,
  }) async {
    lastMethod = method;
    lastPath = path;
    lastBody = body;
    return {'success': true, 'message': 'Presensi berhasil dicatat.'};
  }
}

Position _pos({
  required double accuracy,
  required DateTime timestamp,
  bool isMocked = false,
  double lat = -6.930549,
  double lng = 109.658312,
}) {
  return Position(
    longitude: lng,
    latitude: lat,
    timestamp: timestamp,
    accuracy: accuracy,
    altitude: 0,
    altitudeAccuracy: 0,
    heading: 0,
    headingAccuracy: 0,
    speed: 0,
    speedAccuracy: 0,
    isMocked: isMocked,
  );
}

void main() {
  group('AttendanceService GPS precision guards', () {
    final now = DateTime(2026, 12, 15, 8, 0, 30);

    test('rejects coarse, stale, or mocked cached positions', () {
      final coarse = _pos(accuracy: 95.0, timestamp: now.subtract(const Duration(seconds: 2)));
      final stale = _pos(accuracy: 10.0, timestamp: now.subtract(const Duration(seconds: 30)));
      final mocked = _pos(accuracy: 5.0, timestamp: now, isMocked: true);
      final good = _pos(accuracy: 14.0, timestamp: now.subtract(const Duration(seconds: 4)));

      expect(AttendanceService.isCachedPositionUsable(coarse, now: now), isFalse);
      expect(AttendanceService.isCachedPositionUsable(stale, now: now), isFalse);
      expect(AttendanceService.isCachedPositionUsable(mocked, now: now), isFalse);
      expect(AttendanceService.isCachedPositionUsable(good, now: now), isTrue);
    });

    test('protects a tight GNSS lock from transient coarse Wi-Fi spikes', () {
      final locked = _pos(accuracy: 10.0, timestamp: now.subtract(const Duration(seconds: 3)));
      final coarseSpike = _pos(accuracy: 110.0, timestamp: now);
      final tighter = _pos(accuracy: 7.5, timestamp: now);
      final freshPrecise = _pos(accuracy: 16.0, timestamp: now);

      expect(AttendanceService.isPositionBetter(locked, coarseSpike, now: now), isFalse);
      expect(AttendanceService.isPositionBetter(locked, tighter, now: now), isTrue);
      expect(AttendanceService.isPositionBetter(locked, freshPrecise, now: now), isTrue);
    });

    test('replaces stale position once older than threshold', () {
      final oldLocked = _pos(accuracy: 8.0, timestamp: now.subtract(const Duration(seconds: 25)));
      final newerCoarse = _pos(accuracy: 48.0, timestamp: now);

      expect(AttendanceService.isPositionBetter(oldLocked, newerCoarse, now: now), isTrue);
    });
  });

  group('AttendanceService.acquireVerifiedGps behavioral stream', () {
    test('blocks Android 12+ Approximate Location with GPS_APPROXIMATE_ONLY', () async {
      final svc = AttendanceService(
        _FakeApiClient(),
        isLocationServiceEnabled: () async => true,
        checkPermission: () async => LocationPermission.whileInUse,
        getLocationAccuracy: () async => LocationAccuracyStatus.reduced,
      );

      await expectLater(
        svc.acquireVerifiedGps(),
        throwsA(
          isA<ApiException>()
              .having((e) => e.statusCode, 'statusCode', 403)
              .having((e) => e.code, 'code', 'GPS_APPROXIMATE_ONLY'),
        ),
      );
    });

    test('refines coarse stream fixes and locks immediately once accuracy <= 25m', () async {
      final controller = StreamController<Position>();
      final now = DateTime.now();

      final svc = AttendanceService(
        _FakeApiClient(),
        isLocationServiceEnabled: () async => true,
        checkPermission: () async => LocationPermission.whileInUse,
        getLocationAccuracy: () async => LocationAccuracyStatus.precise,
        positionStreamFactory: (_) => controller.stream,
      );

      final future = svc.acquireVerifiedGps(
        targetAccuracyMeters: 25.0,
        maxWait: const Duration(seconds: 2),
      );

      controller.add(_pos(accuracy: 120.0, timestamp: now));
      controller.add(_pos(accuracy: 42.0, timestamp: now.add(const Duration(milliseconds: 50))));
      controller.add(_pos(accuracy: 11.5, timestamp: now.add(const Duration(milliseconds: 100))));

      final locked = await future;
      await controller.close();

      expect(locked.accuracy, 11.5);
    });

    test('ignores coarse spike after tighter fix and returns best fix at maxWait', () async {
      final controller = StreamController<Position>();
      final now = DateTime.now();

      final svc = AttendanceService(
        _FakeApiClient(),
        isLocationServiceEnabled: () async => true,
        checkPermission: () async => LocationPermission.whileInUse,
        getLocationAccuracy: () async => LocationAccuracyStatus.precise,
        positionStreamFactory: (_) => controller.stream,
      );

      final future = svc.acquireVerifiedGps(
        targetAccuracyMeters: 20.0,
        maxWait: const Duration(milliseconds: 150),
      );

      controller.add(_pos(accuracy: 32.0, timestamp: now));
      controller.add(_pos(accuracy: 185.0, timestamp: now.add(const Duration(milliseconds: 30))));

      final resolved = await future;
      await controller.close();

      expect(resolved.accuracy, 32.0);
    });

    test('surfaces OS isMocked position immediately for backend anti-cheat logging', () async {
      final controller = StreamController<Position>();
      final svc = AttendanceService(
        _FakeApiClient(),
        isLocationServiceEnabled: () async => true,
        checkPermission: () async => LocationPermission.whileInUse,
        getLocationAccuracy: () async => LocationAccuracyStatus.precise,
        positionStreamFactory: (_) => controller.stream,
      );

      final future = svc.acquireVerifiedGps(maxWait: const Duration(seconds: 2));
      controller.add(_pos(accuracy: 50.0, timestamp: DateTime.now(), isMocked: true));

      final pos = await future;
      await controller.close();

      expect(pos.isMocked, isTrue);
    });

    test('falls back immediately to currentPosition when stream errors without waiting maxWait', () async {
      final fallbackFix = _pos(accuracy: 18.0, timestamp: DateTime.now());
      final svc = AttendanceService(
        _FakeApiClient(),
        isLocationServiceEnabled: () async => true,
        checkPermission: () async => LocationPermission.whileInUse,
        getLocationAccuracy: () async => LocationAccuracyStatus.precise,
        positionStreamFactory: (_) => Stream<Position>.error(Exception('GPS provider reset')),
        currentPositionFactory: (_) async => fallbackFix,
      );

      final sw = Stopwatch()..start();
      final resolved = await svc.acquireVerifiedGps(maxWait: const Duration(seconds: 5));
      sw.stop();

      expect(resolved.accuracy, 18.0);
      expect(sw.elapsedMilliseconds, lessThan(1500));
    });

    test('translates fallback TimeoutException into user-friendly GPS_TIMEOUT (408)', () async {
      final svc = AttendanceService(
        _FakeApiClient(),
        isLocationServiceEnabled: () async => true,
        checkPermission: () async => LocationPermission.whileInUse,
        getLocationAccuracy: () async => LocationAccuracyStatus.precise,
        positionStreamFactory: (_) => Stream<Position>.error(Exception('stream unavailable')),
        currentPositionFactory: (_) async => throw TimeoutException('GPS timeout'),
      );

      await expectLater(
        svc.acquireVerifiedGps(maxWait: const Duration(milliseconds: 50)),
        throwsA(
          isA<ApiException>()
              .having((e) => e.statusCode, 'statusCode', 408)
              .having((e) => e.code, 'code', 'GPS_TIMEOUT'),
        ),
      );
    });

    test('rejects disabled GPS service (400) and permanently denied permission (403)', () async {
      final disabledSvc = AttendanceService(
        _FakeApiClient(),
        isLocationServiceEnabled: () async => false,
      );
      await expectLater(
        disabledSvc.acquireVerifiedGps(),
        throwsA(isA<ApiException>().having((e) => e.statusCode, 'statusCode', 400)),
      );

      final deniedSvc = AttendanceService(
        _FakeApiClient(),
        isLocationServiceEnabled: () async => true,
        checkPermission: () async => LocationPermission.deniedForever,
      );
      await expectLater(
        deniedSvc.acquireVerifiedGps(),
        throwsA(isA<ApiException>().having((e) => e.statusCode, 'statusCode', 403)),
      );
    });
  });

  group('AttendanceService.shouldThrottleQrScan cooldown edge cases', () {
    final t0 = DateTime(2026, 12, 15, 8, 0, 0);

    test('throttles duplicate frames of the SAME token within 3.5s', () {
      expect(
        AttendanceService.shouldThrottleQrScan(
          lastAttemptAt: t0,
          lastAttemptToken: 'qr_token_A',
          incomingToken: 'qr_token_A',
          now: t0.add(const Duration(seconds: 2)),
        ),
        isTrue,
      );
    });

    test('immediately allows a newly rotated QR token even 500ms after a failed attempt', () {
      expect(
        AttendanceService.shouldThrottleQrScan(
          lastAttemptAt: t0,
          lastAttemptToken: 'qr_token_A',
          incomingToken: 'qr_token_B',
          now: t0.add(const Duration(milliseconds: 500)),
        ),
        isFalse,
      );
    });

    test('allows retrying the same token once 3.5s cooldown expires', () {
      expect(
        AttendanceService.shouldThrottleQrScan(
          lastAttemptAt: t0,
          lastAttemptToken: 'qr_token_A',
          incomingToken: 'qr_token_A',
          now: t0.add(const Duration(milliseconds: 3600)),
        ),
        isFalse,
      );
    });
  });

  group('AttendanceService.submitQrScan payload contract', () {
    test('extracts JSON QR token, clamps sub-0.5m accuracy, and forwards Wi-Fi BSSID + early reason', () async {
      final api = _FakeApiClient();
      final svc = AttendanceService(api);

      await svc.submitQrScan(
        rawQrValue: '{"t":"qr_signed_token_123","exp":1799999999}',
        position: _pos(accuracy: 0.1, timestamp: DateTime.now()),
        wifi: const WifiHardwareSnapshot(
          wifiBssid: 'aa:bb:cc:11:22:34',
          wifiSsid: 'Kantor-5G',
          localLanIp: '192.168.1.44',
        ),
        forceEarlyCheckout: true,
        earlyCheckoutReason: 'Izin medis',
      );

      expect(api.lastMethod, 'POST');
      expect(api.lastPath, '/api/qr/scan');
      expect(api.lastBody?['token'], 'qr_signed_token_123');
      expect(api.lastBody?['deviceFingerprint'], 'fp_test_android_01');
      expect(api.lastBody?['accuracy'], 0.5);
      expect(api.lastBody?['isMockLocation'], false);
      expect(api.lastBody?['wifiBssid'], 'aa:bb:cc:11:22:34');
      expect(api.lastBody?['wifiSsid'], 'Kantor-5G');
      expect(api.lastBody?['localLanIp'], '192.168.1.44');
      expect(api.lastBody?['forceEarlyCheckout'], true);
      expect(api.lastBody?['earlyCheckoutReason'], 'Izin medis');
    });
  });
}
