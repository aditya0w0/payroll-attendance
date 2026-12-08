import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:geolocator/geolocator.dart';
import 'package:mobile_scanner/mobile_scanner.dart';
import '../core/api_client.dart';
import '../services/auth_service.dart';
import '../services/attendance_service.dart';
import '../services/wifi_hardware_service.dart';

class ScanScreen extends StatefulWidget {
  final AuthService auth;
  final AttendanceService attendance;
  final VoidCallback onScanCompleted;

  const ScanScreen({
    super.key,
    required this.auth,
    required this.attendance,
    required this.onScanCompleted,
  });

  @override
  State<ScanScreen> createState() => _ScanScreenState();
}

class _ScanScreenState extends State<ScanScreen> {
  final MobileScannerController _scanner = MobileScannerController();
  bool _submitting = false;
  String? _statusMessage;
  String? _pendingEarlyReason;
  DateTime? _lastAttemptAt;
  String? _lastAttemptToken;
  WifiHardwareSnapshot? _wifiSnapshot;

  @override
  void initState() {
    super.initState();
    _refreshWifiHardware();
  }

  Future<void> _refreshWifiHardware() async {
    final snap = await widget.attendance.captureWifiHardware();
    if (!mounted) return;
    setState(() => _wifiSnapshot = snap);
  }

  @override
  void dispose() {
    _scanner.dispose();
    super.dispose();
  }

  Future<void> _handleBarcode(BarcodeCapture capture) async {
    if (_submitting) return;
    final raw = capture.barcodes.isEmpty ? null : capture.barcodes.first.rawValue;
    if (raw == null || raw.trim().isEmpty) return;

    // 3.5s anti-spam cooldown so 30fps camera frames never loop biometric/error prompts
    final now = DateTime.now();
    if (_lastAttemptAt != null &&
        now.difference(_lastAttemptAt!) < const Duration(milliseconds: 3500) &&
        (_lastAttemptToken == raw.trim() || _pendingEarlyReason == null)) {
      return;
    }
    _lastAttemptAt = now;
    _lastAttemptToken = raw.trim();

    setState(() {
      _submitting = true;
      _statusMessage = 'Memverifikasi biometrik & lokasi GPS...';
    });

    try {
      final bioOk = await widget.auth.verifyLocalBiometric();
      if (!bioOk) {
        throw ApiException(statusCode: 403, message: 'Verifikasi biometrik dibatalkan.');
      }

      Position? pos;
      try {
        pos = await widget.attendance.acquireVerifiedGps();
      } catch (gpsErr) {
        // Check if workspace actually requires GPS geofencing before failing closed
        final dash = await widget.attendance.getDashboard().catchError((_) => <String, dynamic>{});
        final enforceGeo = (dash['security'] as Map<String, dynamic>?)?['enforceGeofence'] != false;
        if (enforceGeo) rethrow;
      }

      // Re-capture Wi-Fi hardware BSSID after location permission is granted (unlocks Android 8+ BSSID)
      final wifiSnap = await widget.attendance.captureWifiHardware();
      if (mounted) {
        setState(() => _wifiSnapshot = wifiSnap);
      }

      final res = await widget.attendance.submitQrScan(
        rawQrValue: raw,
        position: pos,
        wifi: wifiSnap,
        forceEarlyCheckout: _pendingEarlyReason != null,
        earlyCheckoutReason: _pendingEarlyReason,
      );

      _pendingEarlyReason = null;
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(res['message']?.toString() ?? 'Presensi berhasil dicatat.')),
      );
      widget.onScanCompleted();
    } on ApiException catch (e) {
      if (e.code == 'EARLY_CHECKOUT_RESTRICTED' && mounted) {
        final reason = await _promptEarlyReason(e.message);
        if (reason != null && reason.trim().isNotEmpty && mounted) {
          setState(() {
            _pendingEarlyReason = reason.trim();
            _lastAttemptToken = null;
            _lastAttemptAt = null;
            _statusMessage = 'Alasan tersimpan — arahkan kamera ke QR terbaru untuk Check-Out.';
          });
        }
      } else if (mounted) {
        setState(() => _statusMessage = e.message);
      }
    } catch (e) {
      if (mounted) setState(() => _statusMessage = e.toString());
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  Future<String?> _promptEarlyReason(String promptMessage) async {
    final ctrl = TextEditingController();
    return showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Pulang Lebih Awal'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(promptMessage, style: const TextStyle(fontSize: 13)),
            const SizedBox(height: 12),
            TextField(
              controller: ctrl,
              maxLines: 2,
              decoration: const InputDecoration(
                labelText: 'Alasan wajib diisi',
                border: OutlineInputBorder(),
              ),
            ),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Batal')),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, ctrl.text),
            child: const Text('Simpan & Pindai Ulang'),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final wifi = _wifiSnapshot;
    final wifiLabel = wifi?.hasWifiBssid == true
        ? 'Wi-Fi: ${wifi?.wifiSsid ?? "Terhubung"} • ${wifi!.wifiBssid}'
        : wifi?.hasLocalLanIp == true
            ? 'Wi-Fi LAN: ${wifi!.localLanIp} (izin lokasi diperlukan untuk BSSID)'
            : 'Seluler / Wi-Fi tidak terdeteksi';

    return Column(
      children: [
        Container(
          width: double.infinity,
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
          color: Theme.of(context).colorScheme.surfaceContainerHighest,
          child: Row(
            children: [
              Icon(
                wifi?.hasWifiBssid == true ? Icons.wifi : Icons.wifi_find,
                size: 16,
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  wifiLabel,
                  style: const TextStyle(fontSize: 12),
                  overflow: TextOverflow.ellipsis,
                ),
              ),
              if (wifi?.hasWifiBssid == true)
                IconButton(
                  tooltip: 'Salin BSSID',
                  icon: const Icon(Icons.copy, size: 16),
                  visualDensity: VisualDensity.compact,
                  onPressed: () async {
                    await Clipboard.setData(ClipboardData(text: wifi!.wifiBssid!));
                    if (!context.mounted) return;
                    ScaffoldMessenger.of(context).showSnackBar(
                      SnackBar(content: Text('BSSID disalin: ${wifi.wifiBssid}')),
                    );
                  },
                ),
              IconButton(
                tooltip: 'Segarkan Wi-Fi',
                icon: const Icon(Icons.refresh, size: 16),
                visualDensity: VisualDensity.compact,
                onPressed: _refreshWifiHardware,
              ),
            ],
          ),
        ),
        Expanded(
          child: Stack(
            fit: StackFit.expand,
            children: [
              MobileScanner(controller: _scanner, onDetect: _handleBarcode),
              if (_submitting)
                Container(
                  color: Colors.black54,
                  alignment: Alignment.center,
                  child: const CircularProgressIndicator(color: Colors.white),
                ),
            ],
          ),
        ),
        Container(
          width: double.infinity,
          padding: const EdgeInsets.all(16),
          child: Text(
            _statusMessage ?? 'Arahkan kamera ke QR dinamis di layar Kiosk AiraPay Admin.',
            textAlign: TextAlign.center,
            style: const TextStyle(fontSize: 13),
          ),
        ),
      ],
    );
  }
}
