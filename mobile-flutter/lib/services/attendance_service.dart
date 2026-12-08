import 'dart:convert';
import 'package:geolocator/geolocator.dart';
import '../core/api_client.dart';

class AttendanceService {
  final ApiClient api;

  AttendanceService(this.api);

  Future<Map<String, dynamic>> getDashboard() {
    return api.request('GET', '/api/employee/dashboard');
  }

  Future<Map<String, dynamic>> getHistory() {
    return api.request('GET', '/api/employee/history');
  }

  /// Acquires high-accuracy GPS AND checks OS-level mock location flag
  /// (`position.isMocked` on Android/iOS) to feed AiraPay's anti-spoofing backend.
  Future<Position> acquireVerifiedGps() async {
    final enabled = await Geolocator.isLocationServiceEnabled();
    if (!enabled) {
      throw ApiException(statusCode: 400, message: 'Aktifkan GPS / Layanan Lokasi perangkat Anda.');
    }

    var perm = await Geolocator.checkPermission();
    if (perm == LocationPermission.denied) {
      perm = await Geolocator.requestPermission();
    }
    if (perm == LocationPermission.denied || perm == LocationPermission.deniedForever) {
      throw ApiException(
        statusCode: 403,
        message: 'Izin lokasi diperlukan untuk verifikasi area kerja AiraPay.',
      );
    }

    return Geolocator.getCurrentPosition(
      locationSettings: const LocationSettings(
        accuracy: LocationAccuracy.high,
        timeLimit: Duration(seconds: 15),
      ),
    );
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

  Future<Map<String, dynamic>> submitQrScan({
    required String rawQrValue,
    Position? position,
    bool forceEarlyCheckout = false,
    String? earlyCheckoutReason,
  }) async {
    final fp = await api.getOrCreateDeviceFingerprint();
    final token = extractCleanToken(rawQrValue);
    final payload = <String, dynamic>{
      'token': token,
      'deviceFingerprint': fp,
      if (position != null) ...{
        'latitude': position.latitude,
        'longitude': position.longitude,
        'accuracy': position.accuracy < 0.5 ? 0.5 : double.parse(position.accuracy.toStringAsFixed(1)),
        'isMockLocation': position.isMocked,
      },
      'timezoneSource': 'INTERNET',
    };

    if (forceEarlyCheckout && earlyCheckoutReason != null && earlyCheckoutReason.trim().isNotEmpty) {
      payload['forceEarlyCheckout'] = true;
      payload['earlyCheckoutReason'] = earlyCheckoutReason.trim();
    }

    return api.request('POST', '/api/qr/scan', body: payload);
  }
}
