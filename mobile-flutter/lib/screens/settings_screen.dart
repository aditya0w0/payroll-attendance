import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:geolocator/geolocator.dart';
import 'package:permission_handler/permission_handler.dart';
import '../services/attendance_service.dart';
import '../services/auth_service.dart';
import '../services/update_service.dart';
import '../services/wifi_hardware_service.dart';

class SettingsScreen extends StatefulWidget {
  final AuthService auth;
  final AttendanceService attendance;
  final UpdateService updater;
  final MobileUpdateInfo? initialUpdate;
  final ValueChanged<MobileUpdateInfo?> onUpdateStateChanged;
  final VoidCallback onSignedOut;

  const SettingsScreen({
    super.key,
    required this.auth,
    required this.attendance,
    required this.updater,
    required this.initialUpdate,
    required this.onUpdateStateChanged,
    required this.onSignedOut,
  });

  @override
  State<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends State<SettingsScreen> {
  String _version = '1.0.6';
  MobileUpdateInfo? _updateInfo;
  bool _checkingUpdate = false;
  bool _downloading = false;
  double _downloadProgress = 0;
  String? _updateStatus;

  bool _cameraGranted = false;
  bool _locationGranted = false;
  bool _gpsEnabled = false;
  bool _hasPasskey = false;
  bool _enrollingPasskey = false;
  WifiHardwareSnapshot? _wifi;

  @override
  void initState() {
    super.initState();
    _updateInfo = widget.initialUpdate;
    _loadStatus();
  }

  Future<void> _loadStatus() async {
    final ver = await widget.updater.getInstalledVersion();
    final cam = await Permission.camera.status;
    final loc = await Permission.locationWhenInUse.status;
    final gps = await Geolocator.isLocationServiceEnabled();
    final wifi = await widget.attendance.captureWifiHardware();
    final dash = await widget.attendance.getDashboard().catchError((_) => <String, dynamic>{});
    final hasPk = (dash['security'] as Map<String, dynamic>?)?['hasPasskey'] == true;

    if (!mounted) return;
    setState(() {
      _version = ver;
      _cameraGranted = cam.isGranted;
      _locationGranted = loc.isGranted;
      _gpsEnabled = gps;
      _wifi = wifi;
      _hasPasskey = hasPk;
    });
  }

  Future<void> _checkForUpdates() async {
    setState(() {
      _checkingUpdate = true;
      _updateStatus = null;
    });
    try {
      final info = await widget.updater.checkForUpdate();
      widget.onUpdateStateChanged(info);
      if (!mounted) return;
      setState(() {
        _updateInfo = info;
        _updateStatus = info.hasUpdate
            ? 'Pembaruan v${info.latestVersion} tersedia!'
            : 'Aplikasi sudah versi terbaru (v${info.currentVersion}).';
      });
    } catch (e) {
      if (!mounted) return;
      setState(() => _updateStatus = 'Gagal cek pembaruan: $e');
    } finally {
      if (mounted) setState(() => _checkingUpdate = false);
    }
  }

  Future<void> _downloadAndInstall() async {
    final info = _updateInfo;
    if (info == null || !info.hasUpdate) return;
    setState(() {
      _downloading = true;
      _downloadProgress = 0;
      _updateStatus = 'Mengunduh AiraPay v${info.latestVersion}...';
    });
    try {
      await widget.updater.downloadAndInstall(
        info: info,
        onProgress: (p) {
          if (mounted) setState(() => _downloadProgress = p);
        },
      );
      if (!mounted) return;
      setState(() => _updateStatus = 'Installer dibuka — ketuk Pasang untuk memperbarui aplikasi.');
    } catch (e) {
      if (!mounted) return;
      setState(() => _updateStatus = e.toString());
    } finally {
      if (mounted) setState(() => _downloading = false);
    }
  }

  Future<void> _enrollPasskey() async {
    setState(() => _enrollingPasskey = true);
    try {
      await widget.auth.enrollPasskey();
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Passkey pemulihan berhasil diaktifkan!')),
      );
      await _loadStatus();
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(e.toString())),
      );
    } finally {
      if (mounted) setState(() => _enrollingPasskey = false);
    }
  }

  Future<void> _requestCamera() async {
    final status = await Permission.camera.request();
    if (status.isPermanentlyDenied) await openAppSettings();
    await _loadStatus();
  }

  Future<void> _requestLocation() async {
    final status = await Permission.locationWhenInUse.request();
    if (status.isPermanentlyDenied) {
      await openAppSettings();
    } else if (!(await Geolocator.isLocationServiceEnabled())) {
      await Geolocator.openLocationSettings();
    }
    await _loadStatus();
  }

  @override
  Widget build(BuildContext context) {
    final info = _updateInfo;
    final hasUpdate = info?.hasUpdate == true;

    return RefreshIndicator(
      onRefresh: _loadStatus,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          // 1. In-App Android OTA Update Card
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      const Icon(Icons.system_update_rounded, size: 22),
                      const SizedBox(width: 8),
                      const Expanded(
                        child: Text(
                          'Pembaruan Aplikasi (OTA)',
                          style: TextStyle(fontWeight: FontWeight.w700, fontSize: 15),
                        ),
                      ),
                      Chip(
                        label: Text('v$_version', style: const TextStyle(fontSize: 12)),
                        visualDensity: VisualDensity.compact,
                      ),
                    ],
                  ),
                  if (_updateStatus != null) ...[
                    const SizedBox(height: 8),
                    Text(_updateStatus!, style: const TextStyle(fontSize: 12.5)),
                  ],
                  if (hasUpdate && info!.notes.isNotEmpty) ...[
                    const SizedBox(height: 8),
                    Text(
                      info.notes,
                      style: Theme.of(context).textTheme.bodySmall,
                    ),
                  ],
                  if (_downloading) ...[
                    const SizedBox(height: 12),
                    LinearProgressIndicator(value: _downloadProgress > 0 ? _downloadProgress : null),
                    const SizedBox(height: 4),
                    Text(
                      '${(_downloadProgress * 100).round()}%',
                      style: Theme.of(context).textTheme.bodySmall,
                    ),
                  ],
                  const SizedBox(height: 12),
                  Row(
                    children: [
                      Expanded(
                        child: OutlinedButton.icon(
                          onPressed: (_checkingUpdate || _downloading) ? null : _checkForUpdates,
                          icon: _checkingUpdate
                              ? const SizedBox(
                                  width: 16,
                                  height: 16,
                                  child: CircularProgressIndicator(strokeWidth: 2),
                                )
                              : const Icon(Icons.refresh, size: 18),
                          label: const Text('Cek Pembaruan'),
                        ),
                      ),
                      if (hasUpdate) ...[
                        const SizedBox(width: 10),
                        Expanded(
                          child: FilledButton.icon(
                            onPressed: _downloading ? null : _downloadAndInstall,
                            icon: const Icon(Icons.download_rounded, size: 18),
                            label: Text('Pasang v${info!.latestVersion}'),
                          ),
                        ),
                      ],
                    ],
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 12),

          // 2. Permissions & Hardware Diagnostics Card
          Card(
            child: Column(
              children: [
                ListTile(
                  leading: Icon(
                    _cameraGranted ? Icons.check_circle : Icons.camera_alt_outlined,
                    color: _cameraGranted ? const Color(0xFF16A34A) : Colors.orange,
                  ),
                  title: const Text('Izin Kamera (Scan QR)'),
                  subtitle: Text(_cameraGranted ? 'Aktif' : 'Belum diizinkan'),
                  trailing: _cameraGranted
                      ? null
                      : TextButton(onPressed: _requestCamera, child: const Text('Izinkan')),
                ),
                const Divider(height: 1),
                ListTile(
                  leading: Icon(
                    (_locationGranted && _gpsEnabled) ? Icons.check_circle : Icons.location_off,
                    color: (_locationGranted && _gpsEnabled) ? const Color(0xFF16A34A) : Colors.orange,
                  ),
                  title: const Text('Izin Lokasi & GPS (Absensi + BSSID)'),
                  subtitle: Text(
                    !_locationGranted
                        ? 'Izin lokasi belum diberikan'
                        : !_gpsEnabled
                            ? 'GPS perangkat mati'
                            : 'Aktif & Siap',
                  ),
                  trailing: (_locationGranted && _gpsEnabled)
                      ? null
                      : TextButton(onPressed: _requestLocation, child: const Text('Aktifkan')),
                ),
                const Divider(height: 1),
                ListTile(
                  leading: const Icon(Icons.wifi),
                  title: const Text('Wi-Fi Hardware BSSID'),
                  subtitle: Text(
                    _wifi?.hasWifiBssid == true
                        ? '${_wifi?.wifiSsid ?? "Wi-Fi"} • ${_wifi!.wifiBssid}'
                        : 'Tidak terdeteksi (pastikan terhubung Wi-Fi & izin Lokasi aktif)',
                  ),
                  trailing: _wifi?.hasWifiBssid == true
                      ? IconButton(
                          icon: const Icon(Icons.copy, size: 18),
                          onPressed: () async {
                            await Clipboard.setData(ClipboardData(text: _wifi!.wifiBssid!));
                            if (!context.mounted) return;
                            ScaffoldMessenger.of(context).showSnackBar(
                              SnackBar(content: Text('BSSID disalin: ${_wifi!.wifiBssid}')),
                            );
                          },
                        )
                      : null,
                ),
              ],
            ),
          ),
          const SizedBox(height: 12),

          // 3. Passkey Recovery Card
          Card(
            child: ListTile(
              leading: Icon(
                _hasPasskey ? Icons.verified_user_rounded : Icons.fingerprint_rounded,
                color: _hasPasskey ? const Color(0xFF16A34A) : null,
              ),
              title: Text(_hasPasskey ? 'Passkey Pemulihan Aktif' : 'Aktifkan Passkey Pemulihan'),
              subtitle: Text(
                _hasPasskey
                    ? 'Akun dapat dipulihkan langsung jika aplikasi tidak sengaja terhapus.'
                    : 'Simpan Passkey di Google Password Manager / perangkat ini.',
              ),
              trailing: _hasPasskey
                  ? null
                  : TextButton(
                      onPressed: _enrollingPasskey ? null : _enrollPasskey,
                      child: Text(_enrollingPasskey ? 'Memproses...' : 'Aktifkan'),
                    ),
            ),
          ),
          const SizedBox(height: 16),

          // 4. Sign Out
          SizedBox(
            height: 46,
            child: OutlinedButton.icon(
              onPressed: () async {
                await widget.auth.logout();
                widget.onSignedOut();
              },
              icon: const Icon(Icons.logout_rounded),
              label: const Text('Keluar dari Akun'),
            ),
          ),
        ],
      ),
    );
  }
}
