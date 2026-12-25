import 'dart:convert';

class KioskPairingInput {
  final String serverUrl;
  final String token;
  final String? label;

  const KioskPairingInput({
    required this.serverUrl,
    required this.token,
    this.label,
  });
}

const String kDefaultKioskServerUrl = String.fromEnvironment(
  'API_BASE_URL',
  defaultValue: 'https://airapay-app.vercel.app',
);

/// Parses a Kiosk Display pairing payload from:
/// 1. Pairing QR JSON (`{"type":"AIRAPAY_KIOSK_PAIR","serverUrl":"...","token":"ksk_...","label":"..."}`)
/// 2. Full Web Kiosk URL (`https://.../kiosk?token=ksk_...`)
/// 3. Raw kiosk display token (`ksk_...`)
KioskPairingInput? parseKioskPairingInput(
  String raw, {
  String fallbackServerUrl = kDefaultKioskServerUrl,
}) {
  final trimmed = raw.trim();
  if (trimmed.isEmpty) return null;

  if (trimmed.startsWith('{')) {
    try {
      final decoded = jsonDecode(trimmed);
      if (decoded is Map<String, dynamic>) {
        final token = decoded['token']?.toString().trim() ?? '';
        if (token.startsWith('ksk_') && token.length >= 20) {
          final srv = decoded['serverUrl']?.toString().trim();
          final normalizedServer = (srv != null && srv.startsWith('http'))
              ? srv.replaceAll(RegExp(r'/+$'), '')
              : fallbackServerUrl.replaceAll(RegExp(r'/+$'), '');
          return KioskPairingInput(
            serverUrl: normalizedServer,
            token: token,
            label: decoded['label']?.toString().trim(),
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
      );
    }
    return null;
  }

  if (trimmed.startsWith('ksk_') && trimmed.length >= 20) {
    return KioskPairingInput(
      serverUrl: fallbackServerUrl.replaceAll(RegExp(r'/+$'), ''),
      token: trimmed,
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
