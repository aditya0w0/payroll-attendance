import 'package:flutter_test/flutter_test.dart';
import 'package:airapay_qr_kiosk/kiosk_parser.dart';
import 'package:airapay_qr_kiosk/kiosk_updater.dart';

void main() {
  group('parseKioskPairingInput', () {
    test('parses pairing QR JSON payload with custom server URL and optional PIN', () {
      const raw =
          '{"type":"AIRAPAY_KIOSK_PAIR","serverUrl":"https://airapay.example.com/","token":"ksk_0123456789abcdef0123456789abcdef","label":"Lobby Tablet"}';
      final parsed = parseKioskPairingInput(raw, kioskPin: '4821');
      expect(parsed, isNotNull);
      expect(parsed!.serverUrl, 'https://airapay.example.com');
      expect(parsed.token, 'ksk_0123456789abcdef0123456789abcdef');
      expect(parsed.label, 'Lobby Tablet');
      expect(parsed.kioskPin, '4821');
    });

    test('parses full /kiosk?token=... URL', () {
      const raw =
          'https://airapay-app.vercel.app/kiosk?token=ksk_abcdef0123456789abcdef0123456789';
      final parsed = parseKioskPairingInput(raw);
      expect(parsed, isNotNull);
      expect(parsed!.serverUrl, 'https://airapay-app.vercel.app');
      expect(parsed.token, 'ksk_abcdef0123456789abcdef0123456789');
      expect(parsed.kioskPin, isNull);
    });

    test('parses raw ksk_ token with fallback server URL', () {
      final parsed = parseKioskPairingInput(
        'ksk_99887766554433221100aabbccddeeff',
        fallbackServerUrl: 'https://custom.local/',
      );
      expect(parsed, isNotNull);
      expect(parsed!.serverUrl, 'https://custom.local');
      expect(parsed.token, 'ksk_99887766554433221100aabbccddeeff');
    });

    test('rejects invalid or short tokens', () {
      expect(parseKioskPairingInput('not-a-token'), isNull);
      expect(parseKioskPairingInput('ksk_short'), isNull);
      expect(parseKioskPairingInput('https://airapay-app.vercel.app/kiosk'), isNull);
    });
  });

  group('PIN and server helpers', () {
    test('validates 4-6 digit numeric kiosk PINs only', () {
      expect(isValidKioskPin('1234'), isTrue);
      expect(isValidKioskPin('123456'), isTrue);
      expect(isValidKioskPin('123'), isFalse);
      expect(isValidKioskPin('1234567'), isFalse);
      expect(isValidKioskPin('12ab'), isFalse);
      expect(isValidKioskPin(''), isFalse);
    });

    test('normalizes server URLs and falls back cleanly', () {
      expect(normalizeServerUrl('https://airapay.id///'), 'https://airapay.id');
      expect(
        normalizeServerUrl('invalid-url', fallback: 'https://fallback.id/'),
        'https://fallback.id',
      );
    });

    test('parses KioskBranchOption from JSON', () {
      final opt = KioskBranchOption.fromJson({
        'id': 'br_1',
        'name': 'Cabang Sudirman',
        'address': 'Jl. Sudirman No. 1',
      });
      expect(opt.id, 'br_1');
      expect(opt.name, 'Cabang Sudirman');
      expect(opt.address, 'Jl. Sudirman No. 1');
    });
  });

  group('Indonesian timezone clock formatting', () {
    test('formats WIB, WITA, and WIT accurately', () {
      final utc = DateTime.utc(2026, 12, 25, 1, 5, 9);
      expect(formatClockHmS(utc, 'Asia/Jakarta'), '08:05:09');
      expect(formatClockHmS(utc, 'Asia/Makassar'), '09:05:09');
      expect(formatClockHmS(utc, 'Asia/Jayapura'), '10:05:09');
      expect(shortTzLabel('Asia/Jakarta'), 'WIB');
      expect(shortTzLabel('Asia/Makassar'), 'WITA');
      expect(shortTzLabel('Asia/Jayapura'), 'WIT');
    });
  });

  group('KioskUpdateService helpers', () {
    test('compares semver versions numerically across kiosk-v prefixes', () {
      expect(KioskUpdateService.compareSemver('1.0.3', '1.0.2'), greaterThan(0));
      expect(KioskUpdateService.compareSemver('kiosk-v1.0.10', '1.0.3'), greaterThan(0));
      expect(KioskUpdateService.compareSemver('1.0.3+4', '1.0.3'), equals(0));
      expect(KioskUpdateService.compareSemver('1.0.2', '1.0.3'), lessThan(0));
    });

    test('extracts sha256 digest from sha256sum sidecar text', () {
      const hash = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
      expect(
        KioskUpdateService.parseSha256Text('$hash  Zulkan-QR-Kiosk-v1.0.3.apk\n'),
        hash,
      );
      expect(KioskUpdateService.parseSha256Text('invalid'), isNull);
    });
  });
}
