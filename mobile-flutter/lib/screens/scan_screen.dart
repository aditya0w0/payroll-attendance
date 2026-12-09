import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:geolocator/geolocator.dart';
import 'package:mobile_scanner/mobile_scanner.dart';
import 'package:permission_handler/permission_handler.dart';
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

class _ScanScreenState extends State<ScanScreen> with WidgetsBindingObserver {
  late final MobileScannerController _scanner;
  bool _cameraReady = false;
  bool _checkingPermission = true;
  bool _permissionDenied = false;
  bool _permissionPermanentlyDenied = false;
  bool _torchOn = false;
  bool _submitting = false;
  String? _cameraError;
  String? _statusMessage;
  String? _pendingEarlyReason;
  DateTime? _lastAttemptAt;
  String? _lastAttemptToken;
  WifiHardwareSnapshot? _wifiSnapshot;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _scanner = MobileScannerController(
      autoStart: false,
      formats: const [BarcodeFormat.qrCode],
      detectionSpeed: DetectionSpeed.normal,
    );
    _initCameraAndPermissions();
  }

  Future<void> _initCameraAndPermissions() async {
    if (mounted) {
      setState(() {
        _checkingPermission = true;
        _cameraError = null;
        _permissionDenied = false;
        _permissionPermanentlyDenied = false;
      });
    }

    try {
      var camStatus = await Permission.camera.status;
      if (!camStatus.isGranted) {
        camStatus = await Permission.camera.request();
      }

      if (!mounted) return;
      if (!camStatus.isGranted) {
        setState(() {
          _checkingPermission = false;
          _permissionDenied = true;
          _permissionPermanentlyDenied = camStatus.isPermanentlyDenied;
          _cameraReady = false;
        });
        return;
      }

      // Request location permission asynchronously so Android 8+ unlocks Wi-Fi BSSID immediately
      unawaited(_ensureLocationAndRefreshWifi());

      await _startScannerSafe();
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _checkingPermission = false;
        _cameraReady = false;
        _cameraError = 'Gagal memulai kamera: $e';
      });
    }
  }

  Future<void> _ensureLocationAndRefreshWifi() async {
    try {
      final locStatus = await Permission.locationWhenInUse.status;
      if (!locStatus.isGranted && !locStatus.isPermanentlyDenied) {
        await Permission.locationWhenInUse.request();
      }
    } catch (_) {}
    await _refreshWifiHardware();
  }

  Future<void> _startScannerSafe() async {
    try {
      await _scanner.start();
      if (!mounted) return;
      setState(() {
        _checkingPermission = false;
        _cameraReady = true;
        _cameraError = null;
      });
    } on MobileScannerException catch (e) {
      if (!mounted) return;
      setState(() {
        _checkingPermission = false;
        _cameraReady = false;
        _cameraError = e.errorDetails?.message ?? 'Kamera error (${e.errorCode.name})';
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _checkingPermission = false;
        _cameraReady = false;
        _cameraError = 'Gagal membuka kamera: $e';
      });
    }
  }

  Future<void> _restartCamera() async {
    setState(() {
      _checkingPermission = true;
      _cameraError = null;
      _torchOn = false;
    });
    try {
      await _scanner.stop();
    } catch (_) {}
    await Future<void>.delayed(const Duration(milliseconds: 180));
    if (!mounted) return;
    await _initCameraAndPermissions();
  }

  Future<void> _toggleTorch() async {
    try {
      await _scanner.toggleTorch();
      if (!mounted) return;
      setState(() => _torchOn = !_torchOn);
    } catch (_) {}
  }

  Future<void> _refreshWifiHardware() async {
    final snap = await widget.attendance.captureWifiHardware();
    if (!mounted) return;
    setState(() => _wifiSnapshot = snap);
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (_permissionDenied || _checkingPermission) return;
    if (state == AppLifecycleState.inactive || state == AppLifecycleState.paused) {
      unawaited(_scanner.stop().catchError((_) {}));
    } else if (state == AppLifecycleState.resumed && mounted) {
      unawaited(_startScannerSafe());
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    unawaited(_scanner.dispose());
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

  Widget _buildCameraBody(BuildContext context) {
    if (_checkingPermission) {
      return Container(
        color: Colors.black,
        alignment: Alignment.center,
        child: const Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            CircularProgressIndicator(color: Colors.white),
            SizedBox(height: 12),
            Text('Menyiapkan kamera QR...', style: TextStyle(color: Colors.white70, fontSize: 13)),
          ],
        ),
      );
    }

    if (_permissionDenied) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(Icons.camera_alt_outlined, size: 48),
              const SizedBox(height: 12),
              const Text(
                'Izin Kamera Diperlukan',
                style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700),
              ),
              const SizedBox(height: 6),
              const Text(
                'Aktifkan izin kamera agar AiraPay dapat memindai kode QR presensi di layar Kiosk.',
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 13),
              ),
              const SizedBox(height: 16),
              FilledButton.icon(
                onPressed: _permissionPermanentlyDenied ? openAppSettings : _initCameraAndPermissions,
                icon: Icon(_permissionPermanentlyDenied ? Icons.settings : Icons.camera_alt),
                label: Text(_permissionPermanentlyDenied ? 'Buka Pengaturan' : 'Izinkan Kamera'),
              ),
            ],
          ),
        ),
      );
    }

    if (_cameraError != null) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(Icons.error_outline, size: 44, color: Colors.redAccent),
              const SizedBox(height: 12),
              Text(_cameraError!, textAlign: TextAlign.center, style: const TextStyle(fontSize: 13)),
              const SizedBox(height: 16),
              FilledButton.icon(
                onPressed: _restartCamera,
                icon: const Icon(Icons.refresh),
                label: const Text('Muat Ulang Kamera'),
              ),
            ],
          ),
        ),
      );
    }

    return Stack(
      fit: StackFit.expand,
      children: [
        MobileScanner(
          controller: _scanner,
          onDetect: _handleBarcode,
          placeholderBuilder: (BuildContext context) {
            return Container(
              color: Colors.black,
              alignment: Alignment.center,
              child: const CircularProgressIndicator(color: Colors.white),
            );
          },
          errorBuilder: (BuildContext context, MobileScannerException error) {
            return Container(
              color: Colors.black,
              alignment: Alignment.center,
              padding: const EdgeInsets.all(24),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  const Icon(Icons.videocam_off, color: Colors.redAccent, size: 44),
                  const SizedBox(height: 10),
                  Text(
                    'Kamera Error (${error.errorCode.name})',
                    style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w600),
                  ),
                  if (error.errorDetails?.message != null) ...[
                    const SizedBox(height: 6),
                    Text(
                      error.errorDetails!.message!,
                      textAlign: TextAlign.center,
                      style: const TextStyle(color: Colors.white70, fontSize: 12),
                    ),
                  ],
                  const SizedBox(height: 14),
                  FilledButton.icon(
                    onPressed: _restartCamera,
                    icon: const Icon(Icons.refresh),
                    label: const Text('Coba Lagi'),
                  ),
                ],
              ),
            );
          },
        ),
        // Subtle targeting viewfinder
        IgnorePointer(
          child: Center(
            child: Container(
              width: 230,
              height: 230,
              decoration: BoxDecoration(
                border: Border.all(color: Colors.white.withValues(alpha: 0.85), width: 2.5),
                borderRadius: BorderRadius.circular(18),
              ),
            ),
          ),
        ),
        if (_submitting)
          Container(
            color: Colors.black54,
            alignment: Alignment.center,
            child: const CircularProgressIndicator(color: Colors.white),
          ),
      ],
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
        Expanded(child: _buildCameraBody(context)),
        Container(
          width: double.infinity,
          padding: const EdgeInsets.fromLTRB(16, 10, 16, 14),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                _statusMessage ?? 'Arahkan kamera ke QR dinamis di layar Kiosk AiraPay Admin.',
                textAlign: TextAlign.center,
                style: const TextStyle(fontSize: 13),
              ),
              const SizedBox(height: 10),
              Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  OutlinedButton.icon(
                    onPressed: _cameraReady ? _toggleTorch : null,
                    icon: Icon(_torchOn ? Icons.flash_on : Icons.flash_off, size: 18),
                    label: Text(_torchOn ? 'Senter ON' : 'Senter'),
                  ),
                  const SizedBox(width: 10),
                  OutlinedButton.icon(
                    onPressed: _restartCamera,
                    icon: const Icon(Icons.cameraswitch_outlined, size: 18),
                    label: const Text('Muat Ulang Kamera'),
                  ),
                ],
              ),
            ],
          ),
        ),
      ],
    );
  }
}
