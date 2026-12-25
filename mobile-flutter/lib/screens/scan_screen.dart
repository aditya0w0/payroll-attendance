import 'dart:async';
import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import 'package:geolocator/geolocator.dart';
import 'package:intl/intl.dart';
import 'package:mobile_scanner/mobile_scanner.dart';
import 'package:permission_handler/permission_handler.dart';
import '../core/api_client.dart';
import '../services/auth_service.dart';
import '../services/attendance_service.dart';
import '../services/wifi_hardware_service.dart';
import '../theme/apple_hig.dart';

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
  bool _isApproximateLocation = false;
  Position? _cachedPosition;
  StreamSubscription<Position>? _gpsSub;
  double? _officeLat;
  double? _officeLng;
  int _officeRadiusMeters = 50;
  int _maxGpsAccuracy = 80;
  bool _enforceGeofence = true;
  bool _needsBssidLocation = false;
  bool _geofenceMetaLoaded = false;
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

      // Seed geofence policy from cache, then check live server config (capped at 2s)
      // so we don't prompt for GPS when neither geofence nor BSSID fallback needs Location.
      final cachedDash = await widget.attendance.getCachedDashboard();
      if (cachedDash != null && mounted) {
        _applyGeofenceFromDashboard(cachedDash);
      }
      await _loadOfficeGeofenceMeta(forceRefresh: true, manageGps: false)
          .timeout(const Duration(seconds: 2), onTimeout: () => false);
      if (!mounted) return;

      // Request Location permission sequentially AFTER Camera dialog closes when GPS geofence
      // OR Android Wi-Fi BSSID fallback (which requires ACCESS_FINE_LOCATION on Android 8+) is active.
      if (_enforceGeofence || _needsBssidLocation) {
        await _requestLocationPermission(promptUser: true);
      } else {
        await _stopLiveGpsStream();
        await _refreshWifiHardware();
      }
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

  void _applyGeofenceFromDashboard(Map<String, dynamic> dash) {
    final sec = dash['security'];
    if (sec is! Map<String, dynamic> || !mounted) return;
    final geo = sec['officeGeofence'];
    setState(() {
      _geofenceMetaLoaded = true;
      _enforceGeofence = sec['enforceGeofence'] != false;
      _needsBssidLocation = sec['enforceWifiIp'] == true && sec['hasBssidFallback'] == true;
      if (geo is Map<String, dynamic>) {
        final lat = (geo['latitude'] as num?)?.toDouble();
        final lng = (geo['longitude'] as num?)?.toDouble();
        final rad = (geo['radiusMeters'] as num?)?.toInt();
        final maxAcc = (geo['maxGpsAccuracy'] as num?)?.toInt();
        final validPin = lat != null &&
            lng != null &&
            lat.isFinite &&
            lng.isFinite &&
            !(lat.abs() < 0.0001 && lng.abs() < 0.0001);
        _officeLat = validPin ? lat : null;
        _officeLng = validPin ? lng : null;
        if (rad != null && rad > 0) _officeRadiusMeters = rad;
        if (maxAcc != null && maxAcc > 0) _maxGpsAccuracy = maxAcc;
      } else {
        _officeLat = null;
        _officeLng = null;
      }
    });
  }

  Future<bool> _loadOfficeGeofenceMeta({
    bool forceRefresh = false,
    bool manageGps = true,
  }) async {
    try {
      final dash = await widget.attendance.getDashboard(
        allowStaleFallback: !forceRefresh,
        useMemoryTtl: !forceRefresh,
      );
      if (!mounted) return false;
      final prevEnforce = _enforceGeofence;
      final prevNeedsBssid = _needsBssidLocation;
      _applyGeofenceFromDashboard(dash);
      if (manageGps && mounted) {
        final needsLocNow = _enforceGeofence || _needsBssidLocation;
        final neededLocBefore = prevEnforce || prevNeedsBssid;
        if (_enforceGeofence && (!prevEnforce || _gpsSub == null)) {
          unawaited(_requestLocationPermission(promptUser: !prevEnforce));
        } else if (needsLocNow && !neededLocBefore) {
          unawaited(_requestLocationPermission(promptUser: true));
        } else if (!_enforceGeofence) {
          unawaited(_stopLiveGpsStream());
          unawaited(_refreshWifiHardware());
        }
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  Future<void> _requestLocationPermission({bool promptUser = true, bool resetFix = false}) async {
    try {
      var locStatus = await Permission.locationWhenInUse.status;
      if (!locStatus.isGranted && promptUser && !locStatus.isPermanentlyDenied) {
        locStatus = await Permission.locationWhenInUse.request();
      }
      final serviceOn = await Geolocator.isLocationServiceEnabled();
      final reduced = locStatus.isGranted
          ? await widget.attendance.isReducedLocationAccuracy()
          : false;
      if (!mounted) return;
      setState(() {
        _locationGranted = locStatus.isGranted;
        _locationPermanentlyDenied = locStatus.isPermanentlyDenied;
        _locationServiceEnabled = serviceOn;
        _isApproximateLocation = reduced;
        if (resetFix || reduced || !locStatus.isGranted || !serviceOn) {
          _cachedPosition = null;
        }
      });

      await _refreshWifiHardware();
      if (_enforceGeofence && locStatus.isGranted && serviceOn && !reduced) {
        unawaited(_startLiveGpsStream());
      } else {
        await _stopLiveGpsStream();
      }
    } catch (_) {}
  }

  Future<void> _stopLiveGpsStream() async {
    final sub = _gpsSub;
    _gpsSub = null;
    await sub?.cancel();
  }

  Future<void> _startLiveGpsStream() async {
    await _stopLiveGpsStream();
    try {
      // Only pre-seed from OS last known position if it is genuinely fresh & precise (<= 35m)
      final last = await Geolocator.getLastKnownPosition();
      if (mounted &&
          _cachedPosition == null &&
          AttendanceService.isCachedPositionUsable(last, maxAccuracyMeters: 35.0, maxAgeSeconds: 20)) {
        setState(() => _cachedPosition = last);
      }

      if (!mounted) return;
      _gpsSub = widget.attendance.watchHighPrecisionGps().listen(
        (pos) {
          if (!mounted) return;
          final prev = _cachedPosition;
          if (!AttendanceService.isPositionBetter(prev, pos)) return;
          // Skip redundant full-screen setState rebuilds when already tightly locked & stationary
          if (prev != null &&
              !pos.isMocked &&
              prev.accuracy <= 25.0 &&
              pos.accuracy <= 25.0 &&
              pos.timestamp.difference(prev.timestamp).inSeconds < 10) {
            final moved = Geolocator.distanceBetween(
              prev.latitude,
              prev.longitude,
              pos.latitude,
              pos.longitude,
            );
            final accImproved = (prev.accuracy - pos.accuracy).abs() >= 2.0;
            if (moved < 2.0 && !accImproved) {
              _cachedPosition = pos;
              return;
            }
          }
          setState(() => _cachedPosition = pos);
        },
        onError: (_) {},
      );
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
    if (state == AppLifecycleState.inactive || state == AppLifecycleState.paused) {
      unawaited(_stopLiveGpsStream());
      if (_cameraGranted && ctrl != null) {
        unawaited(ctrl.stop().catchError((_) {}));
      }
    } else if (state == AppLifecycleState.resumed && mounted) {
      if (!_cameraGranted) {
        unawaited(_initPermissionsAndMountScanner());
        return;
      }
      unawaited(_loadOfficeGeofenceMeta(forceRefresh: true, manageGps: true));
      if (_enforceGeofence || _needsBssidLocation) {
        unawaited(_requestLocationPermission(promptUser: false));
      } else {
        unawaited(_refreshWifiHardware());
      }
      if (ctrl != null) {
        unawaited(ctrl.start().catchError((_) {}));
      }
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    unawaited(_stopLiveGpsStream());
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

    // 3.5s anti-spam cooldown for the SAME QR token only; rotated new tokens scan immediately
    final now = DateTime.now();
    if (AttendanceService.shouldThrottleQrScan(
      lastAttemptAt: _lastAttemptAt,
      lastAttemptToken: _lastAttemptToken,
      incomingToken: raw,
      now: now,
    )) {
      return;
    }
    _lastAttemptAt = now;
    _lastAttemptToken = raw.trim();

    setState(() {
      _submitting = true;
      _statusMessage = _enforceGeofence
          ? 'Memverifikasi lokasi GPS & Wi-Fi kantor...'
          : 'Memverifikasi QR & jaringan kantor...';
    });

    // Pause camera ML Kit pipeline while verifying & submitting so GPU/battery aren't burned behind scrim
    final ctrl = _scanner;
    if (ctrl != null) {
      unawaited(ctrl.stop().catchError((_) {}));
    }
    var scanSucceeded = false;

    try {
      // Capture local Wi-Fi hardware first (fast OS call)
      final wifiSnap = await widget.attendance.captureWifiHardware();
      if (mounted) {
        setState(() => _wifiSnapshot = wifiSnap);
      }
      final bool hasWifiSignal = wifiSnap.hasWifiBssid || wifiSnap.hasLocalLanIp;

      // No biometric/fingerprint gate on QR scan: phone is already hardware-bound,
      // and avoiding the OS fingerprint popup ensures 15s dynamic QR tokens never expire mid-scan.
      Position? pos;
      if (_enforceGeofence) {
        try {
          // Reuse live GNSS position ONLY when fresh (<= 15s) and genuinely precise (<= 35m)
          final cached = _cachedPosition;
          if (!_isApproximateLocation &&
              AttendanceService.isCachedPositionUsable(
                cached,
                maxAccuracyMeters: 35.0,
                maxAgeSeconds: 15,
              )) {
            pos = cached;
          } else {
            if (mounted) {
              setState(() => _statusMessage = 'Mengunci sinyal GPS presisi...');
            }
            pos = await widget.attendance.acquireVerifiedGps(
              targetAccuracyMeters: 25.0,
              maxWait: const Duration(seconds: 4),
            );
            if (mounted) setState(() => _cachedPosition = pos);
          }
        } catch (gpsErr) {
          // Re-verify live server policy (no stale TTL/offline cache) before failing closed
          final refreshed = await _loadOfficeGeofenceMeta(
            forceRefresh: true,
            manageGps: true,
          );
          if (!refreshed || _enforceGeofence) {
            await _requestLocationPermission(promptUser: false);
            rethrow;
          }
          pos = null;
        }

        if (_enforceGeofence) {
          var check = AttendanceService.evaluateClientGeofence(
            enforceGeofence: _enforceGeofence,
            position: pos,
            officeLat: _officeLat,
            officeLng: _officeLng,
            officeRadiusMeters: _officeRadiusMeters,
            maxGpsAccuracy: _maxGpsAccuracy,
            hasWifiSignal: hasWifiSignal,
            requireConfiguredOfficePin: _geofenceMetaLoaded,
          );
          if (!check.allowed) {
            // Re-check live office config once in case Admin just set or moved the pin,
            // widened the radius, or turned enforceGeofence OFF.
            final refreshed = await _loadOfficeGeofenceMeta(
              forceRefresh: true,
              manageGps: true,
            );
            if (refreshed) {
              check = AttendanceService.evaluateClientGeofence(
                enforceGeofence: _enforceGeofence,
                position: pos,
                officeLat: _officeLat,
                officeLng: _officeLng,
                officeRadiusMeters: _officeRadiusMeters,
                maxGpsAccuracy: _maxGpsAccuracy,
                hasWifiSignal: hasWifiSignal,
                requireConfiguredOfficePin: _geofenceMetaLoaded,
              );
            }
            if (!check.allowed) {
              if (mounted) {
                setState(() => _statusMessage = check.message);
              }
              return;
            }
            if (!_enforceGeofence) {
              pos = null;
            }
          }
        }
      }

      final res = await widget.attendance.submitQrScan(
        rawQrValue: raw,
        position: pos,
        wifi: wifiSnap,
        forceEarlyCheckout: _pendingEarlyReason != null,
        earlyCheckoutReason: _pendingEarlyReason,
      );

      _pendingEarlyReason = null;
      scanSucceeded = true;
      if (!mounted) return;
      final isCheckOut = res['action']?.toString().toUpperCase() == 'CHECK_OUT';
      final payslip = res['payslip'] is Map<String, dynamic>
          ? res['payslip'] as Map<String, dynamic>
          : (res['attendance'] is Map<String, dynamic>
              ? res['attendance'] as Map<String, dynamic>
              : null);
      if (isCheckOut && payslip != null) {
        await _showFinalCheckoutSalaryDialog(payslip);
      } else {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(res['message']?.toString() ?? 'Presensi berhasil dicatat.')),
        );
      }
      if (!mounted) return;
      widget.onScanCompleted();
    } on ApiException catch (e) {
      if (e.code == 'GPS_REQUIRED' ||
          e.code == 'GEO_OUT_OF_BOUNDS' ||
          e.code == 'GPS_LOW_ACCURACY' ||
          e.code == 'OFFICE_LOCATION_NOT_CONFIGURED') {
        unawaited(_loadOfficeGeofenceMeta(forceRefresh: true, manageGps: true));
      }
      if (e.code == 'EARLY_CHECKOUT_RESTRICTED' && mounted) {
        final reason = await _promptEarlyReason(e.message);
        if (reason != null && reason.trim().isNotEmpty && mounted) {
          setState(() {
            _pendingEarlyReason = reason.trim();
            _lastAttemptToken = null;
            _lastAttemptAt = null;
            _statusMessage = 'Alasan tersimpan. Arahkan kamera ke QR terbaru untuk absen pulang.';
          });
        } else if (mounted) {
          setState(() => _statusMessage = null);
        }
      } else if (mounted) {
        setState(() => _statusMessage = e.message);
      }
    } catch (e) {
      if (mounted) setState(() => _statusMessage = friendlyErrorMessage(e));
    } finally {
      if (mounted) {
        setState(() => _submitting = false);
        if (!scanSucceeded && _cameraGranted && _scanner != null) {
          unawaited(_scanner!.start().catchError((_) {}));
        }
      }
    }
  }

  Future<void> _showFinalCheckoutSalaryDialog(Map<String, dynamic> payslip) async {
    final idr = NumberFormat.currency(locale: 'id_ID', symbol: 'Rp ', decimalDigits: 0);
    final gross = (payslip['dailySalary'] as num?)?.toInt() ?? 0;
    final deduction = (payslip['lateDeduction'] as num?)?.toInt() ?? 0;
    final net = (payslip['netDailyEarnings'] as num?)?.toInt() ?? 0;
    final lateMins =
        (payslip['lateDurationMinutes'] as num?)?.toInt() ??
        (payslip['lateMinutes'] as num?)?.toInt() ??
        0;
    final shiftName = cleanShiftName(payslip['shiftName']?.toString());
    final checkIn = extractClockTime(payslip['actualCheckIn']);
    final checkOut = extractClockTime(payslip['actualCheckOut']);
    final p = HigPalette.of(context);

    await showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (ctx) => AlertDialog(
        title: Row(
          children: [
            Icon(Icons.check_circle_rounded, color: p.green, size: 24),
            const SizedBox(width: 10),
            const Expanded(
              child: Text(
                'Absen Pulang Selesai',
                style: TextStyle(fontSize: 17, fontWeight: FontWeight.w700),
              ),
            ),
          ],
        ),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              '$shiftName · $checkIn - $checkOut',
              style: TextStyle(fontSize: 12.5, color: p.muted),
            ),
            const SizedBox(height: 14),
            Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: p.greenTint,
                borderRadius: BorderRadius.circular(14),
                border: Border.all(color: p.green.withValues(alpha: 0.28)),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'Upah Bersih Hari Ini',
                    style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: p.muted),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    idr.format(net),
                    style: TextStyle(
                      fontSize: 24,
                      fontWeight: FontWeight.w800,
                      color: p.green,
                      fontFeatures: const [FontFeature.tabularFigures()],
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 12),
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Text('Upah Kotor Shift', style: TextStyle(fontSize: 12.5, color: p.muted)),
                Text(
                  idr.format(gross),
                  style: TextStyle(
                    fontSize: 12.5,
                    fontWeight: FontWeight.w600,
                    color: p.ink,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
              ],
            ),
            if (deduction > 0 || lateMins > 0) ...[
              const SizedBox(height: 6),
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Text(
                    lateMins > 0
                        ? 'Potongan (Telat ${formatLateDuration(lateMins)})'
                        : 'Potongan',
                    style: TextStyle(fontSize: 12.5, color: p.muted),
                  ),
                  Text(
                    '-${idr.format(deduction)}',
                    style: TextStyle(
                      fontSize: 12.5,
                      fontWeight: FontWeight.w700,
                      color: p.red,
                      fontFeatures: const [FontFeature.tabularFigures()],
                    ),
                  ),
                ],
              ),
            ],
          ],
        ),
        actions: [
          FilledButton(
            onPressed: () => Navigator.of(ctx).pop(),
            child: const Text('Selesai'),
          ),
        ],
      ),
    );
  }

  Future<String?> _promptEarlyReason(String promptMessage) async {
    final ctrl = TextEditingController();
    String? err;
    try {
      return await showDialog<String>(
        context: context,
        builder: (ctx) => StatefulBuilder(
          builder: (ctx, setDialogState) => AlertDialog(
            title: const Text('Pulang Lebih Awal'),
            content: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(promptMessage, style: const TextStyle(fontSize: 13)),
                  const SizedBox(height: 12),
                  TextField(
                    controller: ctrl,
                    maxLines: 2,
                    decoration: InputDecoration(
                      labelText: 'Alasan pulang lebih awal',
                      errorText: err,
                    ),
                    onChanged: (_) {
                      if (err != null) setDialogState(() => err = null);
                    },
                  ),
                ],
              ),
            ),
            actions: [
              TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Batal')),
              FilledButton(
                onPressed: () {
                  final text = ctrl.text.trim();
                  if (text.isEmpty) {
                    setDialogState(() => err = 'Alasan wajib diisi sebelum melanjutkan.');
                    return;
                  }
                  Navigator.pop(ctx, text);
                },
                child: const Text('Simpan & Pindai Ulang'),
              ),
            ],
          ),
        ),
      );
    } finally {
      ctrl.dispose();
    }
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
                  const Text(
                    'Kamera Tidak Tersedia',
                    style: TextStyle(color: Colors.white, fontWeight: FontWeight.w600),
                  ),
                  const SizedBox(height: 6),
                  Text(
                    formatScannerErrorCode(error.errorCode.name),
                    textAlign: TextAlign.center,
                    style: const TextStyle(color: Colors.white70, fontSize: 12.5),
                  ),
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
          child: LayoutBuilder(
            builder: (context, constraints) {
              final boxSize = (constraints.biggest.shortestSide * 0.68).clamp(140.0, 230.0);
              return Center(
                child: Container(
                  width: boxSize,
                  height: boxSize,
                  decoration: BoxDecoration(
                    border: Border.all(color: Colors.white.withValues(alpha: 0.85), width: 2.5),
                    borderRadius: BorderRadius.circular(16),
                  ),
                ),
              );
            },
          ),
        ),
        if (_submitting)
          Container(
            color: Colors.black54,
            alignment: Alignment.center,
            child: const Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                CircularProgressIndicator(color: Colors.white),
                SizedBox(height: 12),
                Text(
                  'Memproses presensi...',
                  style: TextStyle(color: Colors.white, fontSize: 13, fontWeight: FontWeight.w500),
                ),
              ],
            ),
          ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final p = HigPalette.of(context);
    final wifi = _wifiSnapshot;
    final wifiLabel = wifi?.hasWifiBssid == true
        ? 'Wi-Fi: ${wifi?.wifiSsid ?? "Terhubung"} · ${wifi!.wifiBssid}'
        : wifi?.hasLocalLanIp == true
            ? 'Wi-Fi LAN: ${wifi!.localLanIp}'
            : 'Seluler / Non-Wi-Fi';

    final gpsReady = _locationGranted && _locationServiceEnabled && !_isApproximateLocation;
    final pos = _cachedPosition;
    final posAcc = pos?.accuracy.round();
    final int? distanceToOffice =
        (pos != null && _officeLat != null && _officeLng != null)
            ? Geolocator.distanceBetween(
                pos.latitude,
                pos.longitude,
                _officeLat!,
                _officeLng!,
              ).round()
            : null;
    // Do not treat arbitrary Wi-Fi networks (e.g. home/cafe Wi-Fi) as verified office Wi-Fi;
    // use strict configured thresholds on the live indicator while server validates office network.
    final double strictBuffer = pos != null
        ? (pos.accuracy * 0.5).clamp(0, 25).toDouble()
        : 0.0;
    final bool gpsPreciseLocked =
        gpsReady && pos != null && pos.accuracy > 0 && pos.accuracy <= _maxGpsAccuracy;
    final bool outOfOfficeRange = _enforceGeofence &&
        gpsPreciseLocked &&
        distanceToOffice != null &&
        (distanceToOffice - strictBuffer) > _officeRadiusMeters;

    final bool officePinUnconfigured =
        _enforceGeofence && _geofenceMetaLoaded && (_officeLat == null || _officeLng == null);

    final String gpsLabel;
    final Color gpsColor;
    if (!_enforceGeofence) {
      gpsLabel = 'Geofence GPS tidak diwajibkan';
      gpsColor = p.green;
    } else if (officePinUnconfigured) {
      gpsLabel = 'Lokasi kantor belum diatur oleh Owner';
      gpsColor = p.red;
    } else if (!_locationGranted) {
      gpsLabel = 'Izin Lokasi belum aktif';
      gpsColor = p.orange;
    } else if (!_locationServiceEnabled) {
      gpsLabel = 'GPS perangkat mati';
      gpsColor = p.orange;
    } else if (_isApproximateLocation) {
      gpsLabel = 'Lokasi perkiraan aktif. Wajib Lokasi Tepat (Precise).';
      gpsColor = p.red;
    } else if (pos == null) {
      gpsLabel = 'Mengunci sinyal satelit GPS...';
      gpsColor = p.orange;
    } else if (!gpsPreciseLocked) {
      gpsLabel = 'GPS masih kasar (±${posAcc}m), tunggu stabil...';
      gpsColor = p.orange;
    } else if (outOfOfficeRange) {
      gpsLabel =
          'GPS ±${posAcc}m · ${formatDistanceLabel(distanceToOffice)} dari kantor (batas ${formatDistanceLabel(_officeRadiusMeters)})';
      gpsColor = p.red;
    } else if (distanceToOffice != null) {
      gpsLabel = 'GPS Presisi (±${posAcc}m) · ${formatDistanceLabel(distanceToOffice)} dari kantor';
      gpsColor = p.green;
    } else {
      gpsLabel = 'GPS Presisi (±${posAcc}m)';
      gpsColor = p.green;
    }

    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 4, 16, 10),
          child: HigCard(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
            child: Column(
              children: [
                Row(
                  children: [
                    Container(
                      width: 8,
                      height: 8,
                      decoration: BoxDecoration(color: gpsColor, shape: BoxShape.circle),
                    ),
                    const SizedBox(width: 9),
                    Expanded(
                      child: Text(
                        gpsLabel,
                        style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: p.ink),
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                    if (_enforceGeofence && !officePinUnconfigured && !gpsReady)
                      TextButton(
                        onPressed: (_locationPermanentlyDenied || _isApproximateLocation)
                            ? openAppSettings
                            : (!_locationServiceEnabled
                                ? Geolocator.openLocationSettings
                                : () => _requestLocationPermission(promptUser: true)),
                        style: TextButton.styleFrom(
                          minimumSize: const Size(44, 44),
                          padding: const EdgeInsets.symmetric(horizontal: 10),
                        ),
                        child: Text(
                          (_locationPermanentlyDenied || _isApproximateLocation)
                              ? 'Pengaturan'
                              : (!_locationServiceEnabled ? 'Aktifkan GPS' : 'Izinkan'),
                          style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600),
                        ),
                      ),
                  ],
                ),
                const SizedBox(height: 6),
                Divider(height: 0.75, thickness: 0.75, color: p.separator),
                const SizedBox(height: 4),
                Row(
                  children: [
                    Icon(
                      wifi?.hasWifiBssid == true ? Icons.wifi_rounded : Icons.wifi_find_rounded,
                      size: 15,
                      color: wifi?.hasWifiBssid == true ? p.accent : p.muted,
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        wifiLabel,
                        style: TextStyle(fontSize: 12, color: p.muted),
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                    if (wifi?.hasWifiBssid == true)
                      IconButton(
                        tooltip: 'Salin BSSID',
                        icon: Icon(Icons.copy_rounded, size: 17, color: p.muted),
                        onPressed: () async {
                          await Clipboard.setData(ClipboardData(text: wifi!.wifiBssid!));
                          if (!context.mounted) return;
                          ScaffoldMessenger.of(context).showSnackBar(
                            SnackBar(content: Text('BSSID disalin: ${wifi.wifiBssid}')),
                          );
                        },
                      ),
                    const SizedBox(width: 4),
                    IconButton(
                      tooltip: 'Segarkan Wi-Fi & GPS',
                      icon: Icon(Icons.refresh_rounded, size: 18, color: p.muted),
                      onPressed: () async {
                        await _loadOfficeGeofenceMeta(forceRefresh: true, manageGps: false);
                        if (!mounted) return;
                        if (_enforceGeofence || _needsBssidLocation) {
                          unawaited(_requestLocationPermission(promptUser: false, resetFix: _enforceGeofence));
                        } else {
                          unawaited(_stopLiveGpsStream());
                          unawaited(_refreshWifiHardware());
                        }
                      },
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
        Expanded(
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16),
            child: ClipRRect(
              borderRadius: BorderRadius.circular(16),
              child: _buildCameraBody(context),
            ),
          ),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 14),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                _statusMessage ?? 'Arahkan kamera ke kode QR di layar Kiosk Admin.',
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 12.5, color: p.muted, fontWeight: FontWeight.w500),
              ),
              const SizedBox(height: 10),
              Wrap(
                alignment: WrapAlignment.center,
                spacing: 10,
                runSpacing: 8,
                children: [
                  OutlinedButton.icon(
                    onPressed: _cameraGranted ? _toggleTorch : null,
                    icon: Icon(_torchOn ? Icons.flash_on_rounded : Icons.flash_off_rounded, size: 17),
                    label: Text(_torchOn ? 'Senter Aktif' : 'Senter'),
                  ),
                  OutlinedButton.icon(
                    onPressed: _restartCamera,
                    icon: const Icon(Icons.cameraswitch_rounded, size: 17),
                    label: const Text('Segarkan Kamera'),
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
