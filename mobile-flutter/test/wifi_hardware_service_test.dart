import 'package:flutter_test/flutter_test.dart';
import 'package:airapay_employee/services/wifi_hardware_service.dart';

void main() {
  group('WifiHardwareService', () {
    test('normalizes hyphenated and unpadded iOS BSSIDs', () {
      expect(WifiHardwareService.normalizeBssid('AA-BB-CC-11-22-33'), 'aa:bb:cc:11:22:33');
      expect(WifiHardwareService.normalizeBssid('a:b:c:1:2:3'), '0a:0b:0c:01:02:03');
    });

    test('rejects Android placeholder and invalid BSSIDs', () {
      expect(WifiHardwareService.normalizeBssid('02:00:00:00:00:00'), isNull);
      expect(WifiHardwareService.normalizeBssid('00:00:00:00:00:00'), isNull);
      expect(WifiHardwareService.normalizeBssid('ff:ff:ff:ff:ff:ff'), isNull);
      expect(WifiHardwareService.normalizeBssid('not-a-mac'), isNull);
    });

    test('cleans quoted Android SSIDs and filters unknown SSIDs', () {
      expect(WifiHardwareService.cleanSsid('"Kantor-5G"'), 'Kantor-5G');
      expect(WifiHardwareService.cleanSsid('<unknown ssid>'), isNull);
    });
  });
}
