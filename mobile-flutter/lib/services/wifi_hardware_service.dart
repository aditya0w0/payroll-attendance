import 'package:network_info_plus/network_info_plus.dart';

class WifiHardwareSnapshot {
  final String? wifiBssid;
  final String? wifiSsid;
  final String? localLanIp;

  const WifiHardwareSnapshot({
    this.wifiBssid,
    this.wifiSsid,
    this.localLanIp,
  });

  bool get hasWifiBssid => wifiBssid != null && wifiBssid!.isNotEmpty;
  bool get hasLocalLanIp => localLanIp != null && localLanIp!.isNotEmpty;
}

/// Captures native Wi-Fi Access Point hardware BSSID, SSID, and local LAN IPv4.
///
/// Notes:
/// - Android 8+ requires ACCESS_FINE_LOCATION + Location Services ON to read real BSSID
///   (otherwise returns placeholder "02:00:00:00:00:00" which we filter out).
/// - iOS requires "Access WiFi Information" entitlement + Location permission;
///   unpadded octets (e.g. "a:b:c:1:2:3") are normalized to "0a:0b:0c:01:02:03".
class WifiHardwareService {
  static const _placeholderBssids = {
    '00:00:00:00:00:00',
    '02:00:00:00:00:00',
    'ff:ff:ff:ff:ff:ff',
  };

  final NetworkInfo _info = NetworkInfo();

  static String? normalizeBssid(String? raw) {
    if (raw == null) return null;
    final cleaned = raw.trim().toLowerCase().replaceAll('-', ':');
    if (cleaned.isEmpty) return null;
    final parts = cleaned.split(':');
    if (parts.length != 6) return null;

    final hexRe = RegExp(r'^[0-9a-f]{1,2}$');
    final padded = <String>[];
    for (final octet in parts) {
      if (!hexRe.hasMatch(octet)) return null;
      padded.add(octet.padLeft(2, '0'));
    }

    final normalized = padded.join(':');
    if (_placeholderBssids.contains(normalized)) return null;
    return normalized;
  }

  static String? cleanSsid(String? raw) {
    if (raw == null) return null;
    var trimmed = raw.trim();
    if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
      trimmed = trimmed.substring(1, trimmed.length - 1).trim();
    }
    if (trimmed.isEmpty || trimmed.toLowerCase() == '<unknown ssid>') return null;
    return trimmed;
  }

  Future<WifiHardwareSnapshot> capture() async {
    final results = await Future.wait<String?>([
      _info.getWifiBSSID().catchError((_) => null),
      _info.getWifiName().catchError((_) => null),
      _info.getWifiIP().catchError((_) => null),
    ]);

    final bssid = normalizeBssid(results[0]);
    final ssid = cleanSsid(results[1]);
    String? lanIp;
    final ip = results[2]?.trim();
    if (ip != null && ip.isNotEmpty && ip != '0.0.0.0' && !ip.startsWith('127.')) {
      lanIp = ip;
    }

    return WifiHardwareSnapshot(
      wifiBssid: bssid,
      wifiSsid: ssid,
      localLanIp: lanIp,
    );
  }
}
