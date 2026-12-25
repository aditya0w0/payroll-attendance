import 'package:flutter_test/flutter_test.dart';
import 'package:airapay_qr_kiosk/kiosk_parser.dart';

void main() {
  group('parseKioskPairingInput', () {
    test('parses pairing QR JSON payload cleanly', () {
      const jsonStr =
          '{"type":"AIRAPAY_KIOSK_PAIR","serverUrl":"https://airapay-app.vercel.app/","token":"ksk_0123456789abcdef0123456789abcdef","label":"Tablet Lobby"}';
      final parsed = parseKioskPairingInput(jsonStr);
      expect(parsed, isNotNull);
      expect(parsed!.serverUrl, 'https://airapay-app.vercel.app');
      expect(parsed.token, 'ksk_0123456789abcdef0123456789abcdef');
      expect(parsed.label, 'Tablet Lobby');
    });

    test('parses full /kiosk?token=... URL cleanly', () {
      const url = 'https://airapay-app.vercel.app/kiosk?token=ksk_abcdef0123456789abcdef0123456789';
      final parsed = parseKioskPairingInput(url);
      expect(parsed, isNotNull);
      expect(parsed!.serverUrl, 'https://airapay-app.vercel.app');
      expect(parsed.token, 'ksk_abcdef0123456789abcdef0123456789');
    });

    test('parses raw ksk_ token using fallback server URL', () {
      final parsed = parseKioskPairingInput(
        'ksk_11112222333344445555666677778888',
        fallbackServerUrl: 'https://custom.airapay.id/',
      );
      expect(parsed, isNotNull);
      expect(parsed!.serverUrl, 'https://custom.airapay.id');
      expect(parsed.token, 'ksk_11112222333344445555666677778888');
    });

    test('rejects invalid or short tokens', () {
      expect(parseKioskPairingInput('invalid_token'), isNull);
      expect(parseKioskPairingInput('ksk_short'), isNull);
      expect(parseKioskPairingInput(''), isNull);
    });
  });

  group('clock formatting', () {
    test('formats WIB, WITA, and WIT timestamps accurately', () {
      final utc = DateTime.utc(2026, 12, 25, 1, 30, 5);
      expect(formatClockHmS(utc, 'Asia/Jakarta'), '08:30:05');
      expect(formatClockHmS(utc, 'Asia/Makassar'), '09:30:05');
      expect(formatClockHmS(utc, 'Asia/Jayapura'), '10:30:05');
      expect(shortTzLabel('Asia/Jakarta'), 'WIB');
    });
  });
}
