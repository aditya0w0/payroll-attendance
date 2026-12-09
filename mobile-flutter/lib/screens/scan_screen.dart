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
  MobileScannerController? _scanner;
  int _scannerInstanceKey = 0;
  bool _checkingPermission = true;
  bool _cameraGranted = false;
  bool _cameraPermanentlyDenied = false;
  bool _locationGranted = false;
  bool _locationPermanentlyDenied = false;
  bool _locationServiceEnabled = true;
  Position? _cachedPosition;
  bool _torchOn = false;
  bool _submitting = false;
  String? _statusMessage;
  String? _pendingEarlyReason;
  DateTime? _lastAttemptAt;
  String? _lastAttemptToken;
  WifiHardwareSnapshot? _wifiSnapshot;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _initPermissionsAndMountScanner();
  }

  MobileScannerController _createController() {
    return MobileScannerController(
      autoStart: true,
      formats: const [BarcodeFormat.qrCode],
      detectionSpeed: DetectionSpeed.normal,
    );
  }

  /// Requests Camera first, then Location SEQUENTIALLY so Android never drops
  /// the second runtime permission dialog, then mounts MobileScanner cleanly.
  Future<void> _initPermissionsAndMountScanner() async {
    if (mounted) {
      setState(() {
        _checkingPermission = true;
        _cameraPermanentlyDenied = false;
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
          _cameraGranted = false;
          _cameraPermanentlyDenied = camStatus.isPermanentlyDenied;
        });
        return;
      }

      // Request Location permission sequentially AFTER Camera dialog closes
      await _requestLocationPermission(promptUser: true);
      if (!mounted) return;

      final prev = _scanner;
      _scanner = _createController();
      if (prev != null) {
        unawaited(prev.dispose());
      }

      setState(() {
        _checkingPermission = false;
        _cameraGranted = true;
        _torchOn = false;
        _scannerInstanceKey++;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _checkingPermission = false;
        _cameraGranted = false;
        _statusMessage = 'Gagal memeriksa izin perangkat: $e';
      });
    }
  }

  Future<void> _requestLocationPermission({bool promptUser = true}) async {
    try {
      var locStatus = await Permission.locationWhenInUse.status;
      if (!locStatus.isGranted && promptUser && !locStatus.isPermanentlyDenied) {
        locStatus = await Permission.locationWhenInUse.request();
      }
      final serviceOn = await Geolocator.isLocationServiceEnabled();
      if (!mounted) return;
      setState(() {
        _locationGranted = locStatus.isGranted;
        _locationPermanentlyDenied = locStatus.isPermanentlyDenied;
        _locationServiceEnabled = serviceOn;
      });

      await _refreshWifiHardware();
      if (locStatus.isGranted && serviceOn) {
        unawaited(_warmUpGps());
      }
    } catch (_) {}
  }

  Future<void> _warmUpGps() async {
    try {
      final last = await Geolocator.getLastKnownPosition();
      if (last != null && mounted && _cachedPosition == null) {
        setState(() => _cachedPosition = last);
      }
      final fresh = await Geolocator.getCurrentPosition(
        locationSettings: const LocationSettings(
          accuracy: LocationAccuracy.high,
          timeLimit: Duration(seconds: 10),
        ),
      );
      if (mounted) {
        setState(() => _cachedPosition = fresh);
      }
    } catch (_) {}
  }

  Future<void> _restartCamera() async {
    await _initPermissionsAndMountScanner();
  }

  Future<void> _toggleTorch() async {
    final ctrl = _scanner;
    if (ctrl == null) return;
    try {
      await ctrl.toggleTorch();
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
    final ctrl = _scanner;
    if (!_cameraGranted || ctrl == null) return;
    if (state == AppLifecycleState.inactive || state == AppLifecycleState.paused) {
      unawaited(ctrl.stop().catchError((_) {}));
    } else if (state == AppLifecycleState.resumed && mounted) {
      unawaited(_requestLocationPermission(promptUser: false));
      unawaited(ctrl.start().catchError((_) {}));
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    final ctrl = _scanner;
    _scanner = null;
    if (ctrl != null) {
      unawaited(ctrl.dispose());
    }
    super.dispose();
  }

  Future<void> _handleBarcode(BarcodeCapture capture) async {
    if (_submitting) return;
    final raw = capture.barcodes.isEmpty ? null : capture.barcodes.first.rawValue;
    if (raw == null || raw.trim().isEmpty) return;

    // 3.5s anti-spam cooldown so 30fps camera frames never fire duplicate scans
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
      _statusMessage = 'Memverifikasi lokasi GPS & Wi-Fi kantor...';
    });

    try {
      // No biometric/fingerprint gate on QR scan: phone is already hardware-bound,
      // and avoiding the OS fingerprint popup ensures 15s dynamic QR tokens never expire mid-scan.
      Position? pos;
      try {
        // Use freshly warmed position if < 12 seconds old for instant check-in, otherwise fetch fresh GPS
        final cached = _cachedPosition;
        if (cached != null && DateTime.now().difference(cached.timestamp).inSeconds <= 12) {
          pos = cached;
        } else {
          pos = await widget.attendance.acquireVerifiedGps();
          if (mounted) setState(() => _cachedPosition = pos);
        }
      } catch (gpsErr) {
        // Check if workspace actually requires GPS geofencing before failing closed
        final dash = await widget.attendance.getDashboard().catchError((_) => <String, dynamic>{});
        final enforceGeo = (dash['security'] as Map<String, dynamic>?)?['enforceGeofence'] != false;
        if (enforceGeo) {
          await _requestLocationPermission(promptUser: false);
          rethrow;
        }
      }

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
            Text('Menyiapkan kamera & lokasi GPS...', style: TextStyle(color: Colors.white70, fontSize: 13)),
          ],
        ),
      );
    }

    if (!_cameraGranted || _scanner == null) {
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
                onPressed: _cameraPermanentlyDenied ? openAppSettings : _initPermissionsAndMountScanner,
                icon: Icon(_cameraPermanentlyDenied ? Icons.settings : Icons.camera_alt),
                label: Text(_cameraPermanentlyDenied ? 'Buka Pengaturan' : 'Izinkan Kamera'),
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
          key: ValueKey('mobile_scanner_$_scannerInstanceKey'),
          controller: _scanner!,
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
            ? 'Wi-Fi LAN: ${wifi!.localLanIp}'
            : 'Seluler / Non-Wi-Fi';

    final gpsReady = _locationGranted && _locationServiceEnabled;
    final gpsLabel = !gpsReady
        ? (!_locationGranted ? 'Izin Lokasi belum aktif' : 'GPS perangkat mati')
        : _cachedPosition != null
            ? 'GPS Siap (±${_cachedPosition!.accuracy.round()}m)'
            : 'Mencari sinyal GPS...';

    return Column(
      children: [
        Container(
          width: double.infinity,
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
          color: Theme.of(context).colorScheme.surfaceContainerHighest,
          child: Column(
            children: [
              Row(
                children: [
                  Icon(
                    gpsReady ? Icons.gps_fixed : Icons.location_off,
                    size: 16,
                    color: gpsReady ? const Color(0xFF16A34A) : Colors.orange,
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      gpsLabel,
                      style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w500),
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                  if (!gpsReady)
                    TextButton(
                      onPressed: _locationPermanentlyDenied
                          ? openAppSettings
                          : (!_locationServiceEnabled
                              ? Geolocator.openLocationSettings
                              : () => _requestLocationPermission(promptUser: true)),
                      style: TextButton.styleFrom(
                        visualDensity: VisualDensity.compact,
                        padding: const EdgeInsets.symmetric(horizontal: 8),
                      ),
                      child: Text(
                        _locationPermanentlyDenied
                            ? 'Pengaturan'
                            : (!_locationServiceEnabled ? 'Aktifkan GPS' : 'Izinkan Lokasi'),
                        style: const TextStyle(fontSize: 12),
                      ),
                    ),
                ],
              ),
              Row(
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
                    tooltip: 'Segarkan Wi-Fi & GPS',
                    icon: const Icon(Icons.refresh, size: 16),
                    visualDensity: VisualDensity.compact,
                    onPressed: () => _requestLocationPermission(promptUser: false),
                  ),
                ],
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
                    onPressed: _cameraGranted ? _toggleTorch : null,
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
