import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:flutter/foundation.dart';
import 'package:geolocator/geolocator.dart';
import 'package:path_provider/path_provider.dart';
import '../core/api_client.dart';
import 'wifi_hardware_service.dart';

class ClientGeofenceCheck {
  final bool allowed;
  final String? code;
  final String? message;
  final int? distanceMeters;

  const ClientGeofenceCheck({
    required this.allowed,
    this.code,
    this.message,
    this.distanceMeters,
  });
}

class AttendanceService {
  final ApiClient api;
  final WifiHardwareService wifiHardware;
  final Future<bool> Function() _isLocationServiceEnabled;
  final Future<LocationPermission> Function() _checkPermission;
  final Future<LocationPermission> Function() _requestPermission;
  final Future<LocationAccuracyStatus> Function() _getLocationAccuracy;
  final Stream<Position> Function(LocationSettings) _positionStreamFactory;
  final Future<Position> Function(LocationSettings) _currentPositionFactory;

  AttendanceService(
    this.api, {
    WifiHardwareService? wifiHardware,
    Future<bool> Function()? isLocationServiceEnabled,
    Future<LocationPermission> Function()? checkPermission,
    Future<LocationPermission> Function()? requestPermission,
    Future<LocationAccuracyStatus> Function()? getLocationAccuracy,
    Stream<Position> Function(LocationSettings)? positionStreamFactory,
    Future<Position> Function(LocationSettings)? currentPositionFactory,
  })  : wifiHardware = wifiHardware ?? WifiHardwareService(),
        _isLocationServiceEnabled =
            isLocationServiceEnabled ?? Geolocator.isLocationServiceEnabled,
        _checkPermission = checkPermission ?? Geolocator.checkPermission,
        _requestPermission = requestPermission ?? Geolocator.requestPermission,
        _getLocationAccuracy = getLocationAccuracy ?? Geolocator.getLocationAccuracy,
        _positionStreamFactory = positionStreamFactory ??
            ((settings) => Geolocator.getPositionStream(locationSettings: settings)),
        _currentPositionFactory = currentPositionFactory ??
            ((settings) => Geolocator.getCurrentPosition(locationSettings: settings));

  Future<WifiHardwareSnapshot> captureWifiHardware() {
    return wifiHardware.capture();
  }

  static const Duration _memoryCacheTtl = Duration(seconds: 15);
  Map<String, dynamic>? _memoryDashboardCache;
  DateTime? _dashboardFetchedAt;
  Map<String, dynamic>? _memoryHistoryCache;
  DateTime? _historyFetchedAt;

  Future<File?> _cacheFile(String name) async {
    try {
      final dir = await getApplicationSupportDirectory();
      return File('${dir.path}/$name');
    } catch (_) {
      return null;
    }
  }

  Future<void> _writeCache(String name, Map<String, dynamic> data) async {
    try {
      final file = await _cacheFile(name);
      await file?.writeAsString(jsonEncode(data), flush: false);
    } catch (_) {}
  }

  Future<Map<String, dynamic>?> _readCache(String name) async {
    try {
      final file = await _cacheFile(name);
      if (file == null || !await file.exists()) return null;
      final decoded = jsonDecode(await file.readAsString());
      if (decoded is Map<String, dynamic>) return decoded;
    } catch (_) {}
    return null;
  }

  Future<void> invalidateAttendanceCaches() async {
    _memoryDashboardCache = null;
    _dashboardFetchedAt = null;
    _memoryHistoryCache = null;
    _historyFetchedAt = null;
    for (final name in const ['airapay_cache_dashboard.json', 'airapay_cache_history.json']) {
      try {
        final file = await _cacheFile(name);
        if (file != null && await file.exists()) {
          await file.delete();
        }
      } catch (_) {}
    }
  }

  /// Immediately updates cached passkey status and expires the 15s memory TTL
  /// so SettingsScreen reflects enrollment with zero delay.
  void markPasskeyEnrolled() {
    _dashboardFetchedAt = null;
    if (_memoryDashboardCache != null) {
      final copy = Map<String, dynamic>.from(_memoryDashboardCache!);
      final sec = copy['security'] is Map
          ? Map<String, dynamic>.from(copy['security'] as Map)
          : <String, dynamic>{};
      sec['hasPasskey'] = true;
      copy['security'] = sec;
      _memoryDashboardCache = copy;
      unawaited(_writeCache('airapay_cache_dashboard.json', copy));
    }
  }

  Future<Map<String, dynamic>?> getCachedDashboard() async {
    return _memoryDashboardCache ?? await _readCache('airapay_cache_dashboard.json');
  }

  Future<Map<String, dynamic>?> getCachedHistory() async {
    return _memoryHistoryCache ?? await _readCache('airapay_cache_history.json');
  }

  Future<Map<String, dynamic>> getDashboard({
    bool allowStaleFallback = true,
    bool useMemoryTtl = false,
  }) async {
    if (useMemoryTtl &&
        allowStaleFallback &&
        _memoryDashboardCache != null &&
        _dashboardFetchedAt != null &&
        DateTime.now().difference(_dashboardFetchedAt!) < _memoryCacheTtl) {
      return _memoryDashboardCache!;
    }
    try {
      final fresh = await api.request('GET', '/api/employee/dashboard');
      _memoryDashboardCache = fresh;
      _dashboardFetchedAt = DateTime.now();
      unawaited(_writeCache('airapay_cache_dashboard.json', fresh));
      return fresh;
    } on ApiException catch (e) {
      if (!allowStaleFallback || e.statusCode == 401 || e.statusCode == 403) rethrow;
      final cached = await getCachedDashboard();
      if (cached != null) return {...cached, '_offlineCache': true};
      rethrow;
    } catch (_) {
      if (!allowStaleFallback) rethrow;
      final cached = await getCachedDashboard();
      if (cached != null) return {...cached, '_offlineCache': true};
      rethrow;
    }
  }

  Future<Map<String, dynamic>> getHistory({
    bool allowStaleFallback = true,
    bool useMemoryTtl = false,
  }) async {
    if (useMemoryTtl &&
        allowStaleFallback &&
        _memoryHistoryCache != null &&
        _historyFetchedAt != null &&
        DateTime.now().difference(_historyFetchedAt!) < _memoryCacheTtl) {
      return _memoryHistoryCache!;
    }
    try {
      final fresh = await api.request('GET', '/api/employee/history');
      _memoryHistoryCache = fresh;
      _historyFetchedAt = DateTime.now();
      unawaited(_writeCache('airapay_cache_history.json', fresh));
      return fresh;
    } on ApiException catch (e) {
      if (!allowStaleFallback || e.statusCode == 401 || e.statusCode == 403) rethrow;
      final cached = await getCachedHistory();
      if (cached != null) return {...cached, '_offlineCache': true};
      rethrow;
    } catch (_) {
      if (!allowStaleFallback) rethrow;
      final cached = await getCachedHistory();
      if (cached != null) return {...cached, '_offlineCache': true};
      rethrow;
    }
  }

  /// Returns true if a cached GPS fix is fresh, non-mocked, and precise enough
  /// to submit immediately without waiting for a fresh GNSS lock.
  static bool isCachedPositionUsable(
    Position? pos, {
    DateTime? now,
    double maxAccuracyMeters = 35.0,
    int maxAgeSeconds = 15,
  }) {
    if (pos == null) return false;
    if (pos.isMocked) return false;
    if (!pos.accuracy.isFinite || pos.accuracy <= 0 || pos.accuracy > maxAccuracyMeters) {
      return false;
    }
    final reference = now ?? DateTime.now();
    final ageSeconds = reference.difference(pos.timestamp).inSeconds;
    return ageSeconds >= -5 && ageSeconds <= maxAgeSeconds;
  }

  /// Decides whether [candidate] should replace [current] in the live GNSS stream.
  /// Protects a tight GNSS satellite lock (e.g. ±8m) from being clobbered by a
  /// transient coarse Wi-Fi/cell spike (e.g. ±110m).
  static bool isPositionBetter(
    Position? current,
    Position candidate, {
    DateTime? now,
    double preciseThresholdMeters = 35.0,
    int staleAfterSeconds = 15,
  }) {
    if (current == null) return true;
    if (candidate.isMocked) return true;
    if (!candidate.accuracy.isFinite || candidate.accuracy <= 0) return false;

    final reference = now ?? DateTime.now();
    final currentAge = reference.difference(current.timestamp).inSeconds;
    if (currentAge > staleAfterSeconds) return true;

    if (candidate.accuracy <= current.accuracy) return true;

    if (candidate.accuracy <= preciseThresholdMeters &&
        candidate.timestamp.isAfter(current.timestamp)) {
      return true;
    }
    return false;
  }

  /// Pre-flight client-side geofence enforcement before submitting a QR scan.
  /// - When [enforceGeofence] is false, always allows submission without GPS.
  /// - When [position.isMocked] is true, allows submission so the server logs
  ///   CHEATING_ALERT_GPS_SPOOFING and rejects authoritatively.
  /// - When [allowServerWifiTolerance] is true (default), client pre-flight uses
  ///   the server's maximum possible indoor Wi-Fi envelope (150m accuracy, 50m buffer)
  ///   so legitimate indoor employees on Office Public WAN IP are never falsely
  ///   rejected client-side when OS redacts BSSID/LAN IP; the server still applies
  ///   strict configured thresholds whenever Office Wi-Fi does not match.
  static ClientGeofenceCheck evaluateClientGeofence({
    required bool enforceGeofence,
    required Position? position,
    required double? officeLat,
    required double? officeLng,
    required int officeRadiusMeters,
    required int maxGpsAccuracy,
    bool hasWifiSignal = false,
    bool allowServerWifiTolerance = true,
    bool requireConfiguredOfficePin = false,
  }) {
    if (!enforceGeofence) {
      return const ClientGeofenceCheck(allowed: true);
    }
    final bool hasValidOfficePin = officeLat != null &&
        officeLng != null &&
        officeLat.isFinite &&
        officeLng.isFinite &&
        !(officeLat.abs() < 0.0001 && officeLng.abs() < 0.0001);
    if (requireConfiguredOfficePin && !hasValidOfficePin) {
      return const ClientGeofenceCheck(
        allowed: false,
        code: 'OFFICE_LOCATION_NOT_CONFIGURED',
        message:
            'Lokasi kantor belum dikonfigurasi oleh Owner. Hubungi atasan untuk menentukan titik lokasi kantor di pengaturan Admin.',
      );
    }
    if (position == null) {
      return const ClientGeofenceCheck(
        allowed: false,
        code: 'GPS_REQUIRED',
        message: 'Koordinat lokasi GPS wajib aktif saat melakukan presensi.',
      );
    }
    if (position.isMocked) {
      return const ClientGeofenceCheck(allowed: true);
    }

    final bool useIndoorEnvelope = hasWifiSignal || allowServerWifiTolerance;
    final int maxPossibleAccuracy =
        useIndoorEnvelope && maxGpsAccuracy < 150 ? 150 : maxGpsAccuracy;
    if (!position.accuracy.isFinite ||
        position.accuracy <= 0 ||
        position.accuracy > maxPossibleAccuracy) {
      return ClientGeofenceCheck(
        allowed: false,
        code: 'GPS_LOW_ACCURACY',
        message:
            'Sinyal GPS belum akurat (±${position.accuracy.round()}m, batas maksimal ${maxPossibleAccuracy}m). Tunggu beberapa detik hingga sinyal GPS presisi terkunci.',
      );
    }

    if (hasValidOfficePin) {
      final int distanceMeters = Geolocator.distanceBetween(
        position.latitude,
        position.longitude,
        officeLat,
        officeLng,
      ).round();
      final double maxPossibleBuffer = (position.accuracy * 0.5)
          .clamp(0.0, useIndoorEnvelope ? 50.0 : 25.0)
          .toDouble();
      final double effectiveDistance =
          (distanceMeters - maxPossibleBuffer) > 0
              ? (distanceMeters - maxPossibleBuffer)
              : 0.0;
      if (effectiveDistance > officeRadiusMeters) {
        return ClientGeofenceCheck(
          allowed: false,
          code: 'GEO_OUT_OF_BOUNDS',
          distanceMeters: distanceMeters,
          message:
              'Lokasi Anda terdeteksi ${distanceMeters}m dari titik kantor (batas ${officeRadiusMeters}m, akurasi GPS ±${position.accuracy.round()}m). Pastikan Anda berada di area kantor lalu coba lagi.',
        );
      }
      return ClientGeofenceCheck(allowed: true, distanceMeters: distanceMeters);
    }

    return const ClientGeofenceCheck(allowed: true);
  }

  LocationSettings buildHighPrecisionLocationSettings({Duration? timeLimit}) {
    if (!kIsWeb && defaultTargetPlatform == TargetPlatform.android) {
      return AndroidSettings(
        accuracy: LocationAccuracy.high,
        distanceFilter: 2,
        intervalDuration: const Duration(seconds: 2),
        timeLimit: timeLimit,
      );
    }
    if (!kIsWeb && defaultTargetPlatform == TargetPlatform.iOS) {
      return AppleSettings(
        accuracy: LocationAccuracy.high,
        distanceFilter: 2,
        timeLimit: timeLimit,
      );
    }
    return LocationSettings(
      accuracy: LocationAccuracy.high,
      distanceFilter: 2,
      timeLimit: timeLimit,
    );
  }

  /// Checks Android 12+ / iOS 14+ reduced (Approximate) location mode where the OS
  /// intentionally randomizes coordinates by 1–3km even though permission is granted.
  Future<bool> isReducedLocationAccuracy() async {
    try {
      final status = await _getLocationAccuracy();
      return status == LocationAccuracyStatus.reduced;
    } catch (_) {
      return false;
    }
  }

  Stream<Position> watchHighPrecisionGps() {
    return _positionStreamFactory(buildHighPrecisionLocationSettings());
  }

  /// Anti-spam cooldown guard: suppresses duplicate frames of the SAME QR token
  /// within [cooldown], while allowing a newly rotated QR token immediately.
  static bool shouldThrottleQrScan({
    required DateTime? lastAttemptAt,
    required String? lastAttemptToken,
    required String incomingToken,
    DateTime? now,
    Duration cooldown = const Duration(milliseconds: 3500),
  }) {
    if (lastAttemptAt == null || lastAttemptToken == null) return false;
    final ref = now ?? DateTime.now();
    if (ref.difference(lastAttemptAt) >= cooldown) return false;
    return lastAttemptToken == incomingToken.trim();
  }

  /// Streams high-accuracy GNSS fixes (`bestForNavigation`) and locks immediately
  /// once accuracy reaches [targetAccuracyMeters] (default 25m), or returns the
  /// tightest fix observed within [maxWait].
  Future<Position> acquireVerifiedGps({
    double targetAccuracyMeters = 25.0,
    Duration maxWait = const Duration(seconds: 4),
  }) async {
    final enabled = await _isLocationServiceEnabled();
    if (!enabled) {
      throw ApiException(statusCode: 400, message: 'Aktifkan GPS / Layanan Lokasi perangkat Anda.');
    }

    var perm = await _checkPermission();
    if (perm == LocationPermission.denied) {
      perm = await _requestPermission();
    }
    if (perm == LocationPermission.denied || perm == LocationPermission.deniedForever) {
      throw ApiException(
        statusCode: 403,
        message: 'Izin lokasi diperlukan untuk verifikasi area kerja AiraPay.',
      );
    }

    if (await isReducedLocationAccuracy()) {
      throw ApiException(
        statusCode: 403,
        code: 'GPS_APPROXIMATE_ONLY',
        message:
            'HP Anda hanya mengizinkan Lokasi Perkiraan (Approximate). Buka Pengaturan Aplikasi > Izin > Lokasi > aktifkan "Gunakan lokasi tepat / Precise".',
      );
    }

    Position? bestPos;
    final completer = Completer<Position?>();
    StreamSubscription<Position>? sub;
    Timer? timer;

    void finish(Position? value) {
      if (!completer.isCompleted) {
        completer.complete(value);
      }
    }

    try {
      sub = watchHighPrecisionGps().listen(
        (pos) {
          if (isPositionBetter(bestPos, pos)) {
            bestPos = pos;
          }
          if (pos.isMocked || (pos.accuracy > 0 && pos.accuracy <= targetAccuracyMeters)) {
            finish(bestPos);
          }
        },
        onError: (_) {
          // Don't burn the entire maxWait budget if the GNSS stream fails immediately
          finish(bestPos);
        },
      );

      timer = Timer(maxWait, () => finish(bestPos));
      final streamed = await completer.future;
      if (streamed != null) {
        return streamed;
      }
    } finally {
      timer?.cancel();
      await sub?.cancel();
    }

    try {
      return await _currentPositionFactory(
        buildHighPrecisionLocationSettings(
          timeLimit: const Duration(seconds: 5),
        ),
      );
    } on TimeoutException {
      throw ApiException(
        statusCode: 408,
        code: 'GPS_TIMEOUT',
        message:
            'Sinyal GPS belum terkunci (timeout). Tunggu indikator "GPS Presisi" hijau lalu pindai QR terbaru.',
      );
    }
  }

  String extractCleanToken(String raw) {
    final trimmed = raw.trim();
    if (trimmed.startsWith('{') && trimmed.contains('"t"')) {
      try {
        final decoded = jsonDecode(trimmed);
        if (decoded is Map && decoded['t'] is String) {
          return (decoded['t'] as String).trim();
        }
      } catch (_) {}
    }
    return trimmed;
  }

  /// Reconciles whether a timed-out/interrupted `POST /api/qr/scan` actually
  /// committed on the server by comparing pre-scan and post-scan dashboard state
  /// across same-day, cross-day, and cold-start (no prior cache) scenarios.
  static Map<String, dynamic>? reconcileTimedOutScan({
    required Map<String, dynamic>? previousDashboard,
    required Map<String, dynamic> liveDashboard,
    required DateTime scanStartedAtUtc,
  }) {
    final prevToday = previousDashboard?['today'] as Map<String, dynamic>?;
    final liveToday = liveDashboard['today'] as Map<String, dynamic>?;
    if (liveToday == null) return null;

    final prevState = prevToday?['state']?.toString();
    final prevShiftDate = prevToday?['shiftDate']?.toString();
    final nextState = liveToday['state']?.toString();
    final nextShiftDate = liveToday['shiftDate']?.toString();

    if (nextState != 'CHECKED_IN' && nextState != 'COMPLETED') {
      return null;
    }

    final activeRec = liveToday['activeRecord'] as Map<String, dynamic>?;
    final dynamic rawIso = activeRec == null
        ? null
        : (nextState == 'COMPLETED' ? activeRec['checkOutAtIso'] : activeRec['checkInAtIso']);
    final relevantIso = rawIso?.toString();
    final parsedPunchUtc = relevantIso != null ? DateTime.tryParse(relevantIso)?.toUtc() : null;

    final bool punchRecordedDuringScan = parsedPunchUtc != null &&
        !parsedPunchUtc.isBefore(scanStartedAtUtc.subtract(const Duration(seconds: 30))) &&
        !parsedPunchUtc.isAfter(scanStartedAtUtc.add(const Duration(minutes: 2)));

    bool transitioned = false;
    if (prevState != null) {
      final sameShift = prevShiftDate == null || nextShiftDate == null || prevShiftDate == nextShiftDate;
      if (sameShift) {
        transitioned = nextState != prevState;
      } else {
        // Cross-day cache (e.g. yesterday's shift): only confirm if server timestamp proves fresh punch
        // or if server doesn't expose ISO timestamps yet and state transitioned cleanly
        transitioned = parsedPunchUtc != null ? punchRecordedDuringScan : nextState != prevState;
      }
    } else {
      // Cold start (no memory or disk cache before scan): require fresh server ISO timestamp match
      transitioned = punchRecordedDuringScan;
    }

    if (!transitioned) return null;

    return {
      'success': true,
      'recoveredFromTimeout': true,
      'action': nextState == 'COMPLETED' ? 'CHECK_OUT' : 'CHECK_IN',
      'message':
          'Koneksi sempat terputus, tetapi presensi Anda (${nextState == 'COMPLETED' ? 'Check-Out' : 'Check-In'}) sudah tercatat di server!',
    };
  }

  Future<Map<String, dynamic>> submitQrScan({
    required String rawQrValue,
    Position? position,
    WifiHardwareSnapshot? wifi,
    bool forceEarlyCheckout = false,
    String? earlyCheckoutReason,
  }) async {
    final fp = await api.getOrCreateDeviceFingerprint();
    final token = extractCleanToken(rawQrValue);
    final resolvedWifi = wifi ?? await wifiHardware.capture();
    final payload = <String, dynamic>{
      'token': token,
      'deviceFingerprint': fp,
      'clientPlatform': 'FLUTTER_NATIVE',
      if (position != null) ...{
        'latitude': position.latitude,
        'longitude': position.longitude,
        'accuracy': position.accuracy < 0.5 ? 0.5 : double.parse(position.accuracy.toStringAsFixed(1)),
        'isMockLocation': position.isMocked,
      },
      if (resolvedWifi.wifiBssid != null) 'wifiBssid': resolvedWifi.wifiBssid,
      if (resolvedWifi.wifiSsid != null) 'wifiSsid': resolvedWifi.wifiSsid,
      if (resolvedWifi.localLanIp != null) 'localLanIp': resolvedWifi.localLanIp,
      'timezoneSource': 'INTERNET',
    };

    if (forceEarlyCheckout && earlyCheckoutReason != null && earlyCheckoutReason.trim().isNotEmpty) {
      payload['forceEarlyCheckout'] = true;
      payload['earlyCheckoutReason'] = earlyCheckoutReason.trim();
    }

    // Snapshot previous attendance state (RAM or disk cache) & UTC start timestamp before posting
    final previousDashboard = await getCachedDashboard();
    final scanStartedAtUtc = DateTime.now().toUtc();

    try {
      final res = await api.request('POST', '/api/qr/scan', body: payload);
      await invalidateAttendanceCaches();
      return res;
    } on ApiException catch (e) {
      // Lost-response recovery on flaky Wi-Fi/4G: if POST timed out or connection dropped mid-flight,
      // check live dashboard once to see whether the server actually committed the punch.
      if (e.code == 'NETWORK_TIMEOUT' || e.code == 'NETWORK_INTERRUPTED') {
        try {
          final liveDash = await getDashboard(allowStaleFallback: false);
          final recovered = reconcileTimedOutScan(
            previousDashboard: previousDashboard,
            liveDashboard: liveDash,
            scanStartedAtUtc: scanStartedAtUtc,
          );
          if (recovered != null) {
            return recovered;
          }
        } catch (_) {
          // Still offline; rethrow original network error so user knows to retry
        }
      }
      rethrow;
    }
  }
}
