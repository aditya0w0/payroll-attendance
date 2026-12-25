import 'dart:convert';

class KioskPairingInput {
  final String serverUrl;
  final String token;
  final String? label;
  final String? kioskPin;

  const KioskPairingInput({
    required this.serverUrl,
    required this.token,
    this.label,
    this.kioskPin,
  });
}

class KioskBranchOption {
  final String id;
  final String name;
  final String? address;

  const KioskBranchOption({
    required this.id,
    required this.name,
    this.address,
  });

  factory KioskBranchOption.fromJson(Map<String, dynamic> json) {
    return KioskBranchOption(
      id: json['id']?.toString() ?? '',
      name: json['name']?.toString() ?? 'Cabang',
      address: json['address']?.toString(),
    );
  }
}

const String kDefaultKioskServerUrl = String.fromEnvironment(
  'API_BASE_URL',
  defaultValue: 'https://airapay-app.vercel.app',
);

/// Normalizes a server base URL by trimming whitespace and trailing slashes.
String normalizeServerUrl(String raw, {String fallback = kDefaultKioskServerUrl}) {
  final cleaned = raw.trim().replaceAll(RegExp(r'/+$'), '');
  if (cleaned.startsWith('http://') || cleaned.startsWith('https://')) {
    return cleaned;
  }
  return fallback.trim().replaceAll(RegExp(r'/+$'), '');
}

/// Validates an optional 4-to-6 digit numeric Kiosk unlock PIN.
bool isValidKioskPin(String pin) {
  return RegExp(r'^\d{4,6}$').hasMatch(pin.trim());
}

/// Parses a Kiosk Display pairing payload from:
/// 1. Pairing QR JSON (`{"type":"AIRAPAY_KIOSK_PAIR","serverUrl":"...","token":"ksk_...","label":"..."}`)
/// 2. Full Web Kiosk URL (`https://.../kiosk?token=ksk_...`)
/// 3. Raw kiosk display token (`ksk_...`)
KioskPairingInput? parseKioskPairingInput(
  String raw, {
  String fallbackServerUrl = kDefaultKioskServerUrl,
  String? kioskPin,
}) {
  final trimmed = raw.trim();
  if (trimmed.isEmpty) return null;

  final cleanPin = (kioskPin != null && isValidKioskPin(kioskPin)) ? kioskPin.trim() : null;

  if (trimmed.startsWith('{')) {
    try {
      final decoded = jsonDecode(trimmed);
      if (decoded is Map<String, dynamic>) {
        final token = decoded['token']?.toString().trim() ?? '';
        if (token.startsWith('ksk_') && token.length >= 20) {
          final srv = decoded['serverUrl']?.toString().trim() ?? '';
          return KioskPairingInput(
            serverUrl: normalizeServerUrl(srv, fallback: fallbackServerUrl),
            token: token,
            label: decoded['label']?.toString().trim(),
            kioskPin: cleanPin,
          );
        }
      }
    } catch (_) {
      return null;
    }
  }

  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    final uri = Uri.tryParse(trimmed);
    final token = uri?.queryParameters['token']?.trim() ?? '';
    if (uri != null && token.startsWith('ksk_') && token.length >= 20) {
      final origin = '${uri.scheme}://${uri.host}${uri.hasPort ? ':${uri.port}' : ''}';
      return KioskPairingInput(
        serverUrl: origin,
        token: token,
        kioskPin: cleanPin,
      );
    }
    return null;
  }

  if (trimmed.startsWith('ksk_') && trimmed.length >= 20) {
    return KioskPairingInput(
      serverUrl: normalizeServerUrl(fallbackServerUrl),
      token: trimmed,
      kioskPin: cleanPin,
    );
  }

  return null;
}

String formatClockHmS(DateTime utcInstant, String ianaTimezone) {
  final offsetHours = switch (ianaTimezone) {
    'Asia/Makassar' => 8,
    'Asia/Jayapura' => 9,
    _ => 7, // Asia/Jakarta (WIB) default
  };
  final local = utcInstant.toUtc().add(Duration(hours: offsetHours));
  final hh = local.hour.toString().padLeft(2, '0');
  final mm = local.minute.toString().padLeft(2, '0');
  final ss = local.second.toString().padLeft(2, '0');
  return '$hh:$mm:$ss';
}

String shortTzLabel(String ianaTimezone) {
  return switch (ianaTimezone) {
    'Asia/Jakarta' => 'WIB',
    'Asia/Makassar' => 'WITA',
    'Asia/Jayapura' => 'WIT',
    _ => ianaTimezone,
  };
}
