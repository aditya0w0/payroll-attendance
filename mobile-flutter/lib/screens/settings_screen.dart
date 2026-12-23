import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import 'package:geolocator/geolocator.dart';
import 'package:permission_handler/permission_handler.dart';
import '../core/api_client.dart';
import '../services/attendance_service.dart';
import '../services/auth_service.dart';
import '../services/update_service.dart';
import '../services/wifi_hardware_service.dart';
import '../theme/apple_hig.dart';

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
  String _version = '';
  bool _signingOut = false;
  String _channel = 'stable';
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

  Future<void> _loadStatus({bool forceRefresh = false}) async {
    final results = await Future.wait<dynamic>([
      widget.updater.getInstalledVersion(),
      widget.updater.getChannel(),
      Permission.camera.status,
      Permission.locationWhenInUse.status,
      Geolocator.isLocationServiceEnabled(),
      widget.attendance.captureWifiHardware(),
      widget.attendance
          .getDashboard(useMemoryTtl: !forceRefresh)
          .catchError((_) => <String, dynamic>{}),
    ]);

    final ver = results[0] as String;
    final savedChannel = results[1] as String;
    final cam = results[2] as PermissionStatus;
    final loc = results[3] as PermissionStatus;
    final gps = results[4] as bool;
    final wifi = results[5] as WifiHardwareSnapshot;
    final dash = results[6] as Map<String, dynamic>;
    final security = dash['security'];
    final hasPk = security is Map ? security['hasPasskey'] == true : _hasPasskey;

    if (!mounted) return;
    setState(() {
      _version = ver;
      _channel = savedChannel;
      _cameraGranted = cam.isGranted;
      _locationGranted = loc.isGranted;
      _gpsEnabled = gps;
      _wifi = wifi;
      _hasPasskey = hasPk;
    });
  }

  Future<void> _switchChannel(String next) async {
    if (next == _channel) return;
    setState(() {
      _channel = next;
      _updateStatus = null;
    });
    await widget.updater.setChannel(next);
    await _checkForUpdates(channelOverride: next);
  }

  Future<void> _checkForUpdates({String? channelOverride}) async {
    final targetChannel = channelOverride ?? _channel;
    setState(() {
      _checkingUpdate = true;
      _updateStatus = null;
    });
    try {
      final info = await widget.updater.checkForUpdate(channelOverride: targetChannel);
      widget.onUpdateStateChanged(info);
      if (!mounted) return;
      setState(() {
        _updateInfo = info;
        _updateStatus = info.hasUpdate
            ? 'Pembaruan ${targetChannel == 'beta' ? 'Beta' : 'Stabil'} ${formatVersionTag(info.latestVersion)} tersedia!'
            : 'Aplikasi sudah versi terbaru (${formatVersionTag(info.currentVersion)}).';
      });
    } catch (e) {
      if (!mounted) return;
      setState(() => _updateStatus = 'Gagal cek pembaruan: ${friendlyErrorMessage(e)}');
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
      _updateStatus = 'Mengunduh AiraPay ${formatVersionTag(info.latestVersion)}...';
    });
    try {
      await widget.updater.downloadAndInstall(
        info: info,
        onProgress: (p) {
          if (mounted) setState(() => _downloadProgress = p);
        },
      );
      if (!mounted) return;
      setState(() => _updateStatus = 'Installer dibuka. Ketuk Pasang untuk melanjutkan.');
    } catch (e) {
      if (!mounted) return;
      setState(() => _updateStatus = friendlyErrorMessage(e));
    } finally {
      if (mounted) setState(() => _downloading = false);
    }
  }

  Future<void> _enrollPasskey() async {
    setState(() => _enrollingPasskey = true);
    try {
      await widget.auth.enrollPasskey();
      widget.attendance.markPasskeyEnrolled();
      if (!mounted) return;
      setState(() {
        _hasPasskey = true;
        _enrollingPasskey = false;
      });
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Passkey pemulihan berhasil diaktifkan!')),
      );
      await _loadStatus(forceRefresh: true);
    } catch (e) {
      if (!mounted) return;
      final isNoOption = e is ApiException && e.code == 'PASSKEY_NO_CREATE_OPTION';
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          duration: Duration(seconds: isNoOption ? 10 : 5),
          content: Text(friendlyErrorMessage(e)),
          action: isNoOption
              ? SnackBarAction(
                  label: 'Pengaturan',
                  onPressed: () => widget.auth.openPasskeySettings(),
                )
              : null,
        ),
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
    final p = HigPalette.of(context);
    final info = _updateInfo;
    final hasUpdate = info?.hasUpdate == true;

    return RefreshIndicator.adaptive(
      onRefresh: () => _loadStatus(forceRefresh: true),
      child: ListView(
        padding: const EdgeInsets.fromLTRB(18, 8, 18, 32),
        children: [
          const HigSectionHeader('Pembaruan Aplikasi'),
          HigCard(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Wrap(
                  spacing: 12,
                  runSpacing: 10,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  alignment: WrapAlignment.spaceBetween,
                  children: [
                    Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        HigIconBadge(icon: Icons.system_update_rounded, color: p.accentSolid, size: 32),
                        const SizedBox(width: 12),
                        Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              'Versi',
                              style: TextStyle(fontSize: 14, fontWeight: FontWeight.w600, color: p.ink),
                            ),
                            Text(
                              _version.isNotEmpty ? formatVersionTag(_version) : 'Memuat...',
                              style: TextStyle(
                                fontSize: 12.5,
                                color: p.muted,
                                fontFeatures: const [FontFeature.tabularFigures()],
                              ),
                            ),
                          ],
                        ),
                      ],
                    ),
                    HigSegmentedControl<String>(
                      value: _channel,
                      enabled: !_checkingUpdate && !_downloading,
                      options: const [
                        (value: 'stable', label: 'Stabil'),
                        (value: 'beta', label: 'Beta'),
                      ],
                      onChanged: (next) => _switchChannel(next),
                    ),
                  ],
                ),
                if (_updateStatus != null) ...[
                  const SizedBox(height: 10),
                  Container(
                    width: double.infinity,
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
                    decoration: BoxDecoration(
                      color: hasUpdate ? p.accentTint : p.surfaceAlt,
                      borderRadius: BorderRadius.circular(10),
                    ),
                    child: Text(
                      _updateStatus!,
                      style: TextStyle(
                        fontSize: 12.5,
                        color: hasUpdate ? p.accent : p.ink,
                        fontWeight: FontWeight.w500,
                      ),
                    ),
                  ),
                ],
                if (hasUpdate && info!.notes.isNotEmpty) ...[
                  const SizedBox(height: 8),
                  Text(
                    cleanReleaseNotes(info.notes),
                    style: TextStyle(fontSize: 12, color: p.muted, height: 1.4),
                  ),
                ],
                if (_downloading) ...[
                  const SizedBox(height: 12),
                  ClipRRect(
                    borderRadius: BorderRadius.circular(99),
                    child: LinearProgressIndicator(
                      minHeight: 6,
                      value: _downloadProgress > 0 ? _downloadProgress : null,
                      color: p.accent,
                      backgroundColor: p.pill,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    '${(_downloadProgress * 100).round()}%',
                    style: TextStyle(
                      fontSize: 11.5,
                      color: p.muted,
                      fontFeatures: const [FontFeature.tabularFigures()],
                    ),
                  ),
                ],
                const SizedBox(height: 14),
                Row(
                  children: [
                    Expanded(
                      child: OutlinedButton(
                        onPressed: (_checkingUpdate || _downloading) ? null : _checkForUpdates,
                        child: Text(_checkingUpdate ? 'Memeriksa...' : 'Cek Pembaruan'),
                      ),
                    ),
                    if (hasUpdate) ...[
                      const SizedBox(width: 10),
                      Expanded(
                        child: FilledButton(
                          onPressed: _downloading ? null : _downloadAndInstall,
                          child: Text('Pasang ${formatVersionTag(info!.latestVersion)}'),
                        ),
                      ),
                    ],
                  ],
                ),
              ],
            ),
          ),

          const SizedBox(height: 22),
          const HigSectionHeader('Izin Perangkat'),
          HigGroupedSection(
            children: [
              _SettingsRow(
                icon: Icons.camera_alt_rounded,
                iconColor: _cameraGranted ? p.greenSolid : p.orangeSolid,
                title: 'Kamera',
                subtitle: _cameraGranted ? 'Aktif' : 'Belum diizinkan',
                trailing: _cameraGranted
                    ? Icon(Icons.check_circle_rounded, color: p.green, size: 20)
                    : TextButton(onPressed: _requestCamera, child: const Text('Izinkan')),
              ),
              _SettingsRow(
                icon: Icons.my_location_rounded,
                iconColor: (_locationGranted && _gpsEnabled) ? p.greenSolid : p.orangeSolid,
                title: 'Lokasi & GPS',
                subtitle: !_locationGranted
                    ? 'Belum diizinkan'
                    : !_gpsEnabled
                        ? 'GPS mati'
                        : 'Aktif',
                trailing: (_locationGranted && _gpsEnabled)
                    ? Icon(Icons.check_circle_rounded, color: p.green, size: 20)
                    : TextButton(onPressed: _requestLocation, child: const Text('Aktifkan')),
              ),
              _SettingsRow(
                icon: Icons.wifi_rounded,
                iconColor: (_wifi?.hasWifiBssid == true || _wifi?.hasLocalLanIp == true)
                    ? p.accentSolid
                    : p.subtle,
                title: 'Wi-Fi Kantor',
                subtitle: _wifi?.hasWifiBssid == true
                    ? '${_wifi?.wifiSsid ?? "Wi-Fi"} · ${_wifi!.wifiBssid}'
                    : _wifi?.hasLocalLanIp == true
                        ? 'Wi-Fi LAN · ${_wifi!.localLanIp}'
                        : 'Belum terdeteksi',
                trailing: _wifi?.hasWifiBssid == true
                    ? IconButton(
                        tooltip: 'Salin BSSID',
                        icon: Icon(Icons.copy_rounded, size: 18, color: p.muted),
                        onPressed: () async {
                          await Clipboard.setData(ClipboardData(text: _wifi!.wifiBssid!));
                          if (!context.mounted) return;
                          ScaffoldMessenger.of(context).showSnackBar(
                            SnackBar(content: Text('Disalin: ${_wifi!.wifiBssid}')),
                          );
                        },
                      )
                    : null,
              ),
            ],
          ),

          const SizedBox(height: 22),
          const HigSectionHeader('Keamanan'),
          HigGroupedSection(
            children: [
              _SettingsRow(
                icon: _hasPasskey ? Icons.verified_user_rounded : Icons.fingerprint_rounded,
                iconColor: _hasPasskey ? p.greenSolid : p.accentSolid,
                title: 'Passkey',
                subtitle: _hasPasskey ? 'Aktif' : 'Belum aktif',
                trailing: _hasPasskey
                    ? Icon(Icons.check_circle_rounded, color: p.green, size: 20)
                    : TextButton(
                        onPressed: _enrollingPasskey ? null : _enrollPasskey,
                        child: Text(_enrollingPasskey ? 'Proses...' : 'Aktifkan'),
                      ),
              ),
            ],
          ),

          const SizedBox(height: 24),
          SizedBox(
            width: double.infinity,
            height: 48,
            child: OutlinedButton.icon(
              style: OutlinedButton.styleFrom(
                foregroundColor: p.red,
                side: BorderSide(color: p.red),
              ),
              onPressed: _signingOut
                  ? null
                  : () async {
                      final confirm = await showDialog<bool>(
                        context: context,
                        builder: (ctx) => AlertDialog(
                          title: const Text('Keluar dari Akun?'),
                          content: const Text(
                            'Anda perlu masuk kembali menggunakan QR, kode, atau Passkey untuk presensi.',
                          ),
                          actions: [
                            TextButton(
                              onPressed: () => Navigator.pop(ctx, false),
                              child: const Text('Batal'),
                            ),
                            FilledButton(
                              style: FilledButton.styleFrom(backgroundColor: p.redSolid),
                              onPressed: () => Navigator.pop(ctx, true),
                              child: const Text('Keluar'),
                            ),
                          ],
                        ),
                      );
                      if (confirm != true || !mounted) return;
                      setState(() => _signingOut = true);
                      try {
                        await widget.auth.logout();
                        widget.attendance.invalidateAttendanceCaches();
                        if (mounted) widget.onSignedOut();
                      } finally {
                        if (mounted) setState(() => _signingOut = false);
                      }
                    },
              icon: const Icon(Icons.logout_rounded, size: 18),
              label: Text(_signingOut ? 'Keluar...' : 'Keluar dari Akun'),
            ),
          ),
        ],
      ),
    );
  }
}

class _SettingsRow extends StatelessWidget {
  final IconData icon;
  final Color iconColor;
  final String title;
  final String subtitle;
  final Widget? trailing;

  const _SettingsRow({
    required this.icon,
    required this.iconColor,
    required this.title,
    required this.subtitle,
    this.trailing,
  });

  @override
  Widget build(BuildContext context) {
    final p = HigPalette.of(context);
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      child: Row(
        children: [
          HigIconBadge(icon: icon, color: iconColor),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  style: TextStyle(fontSize: 14, fontWeight: FontWeight.w600, color: p.ink),
                ),
                const SizedBox(height: 2),
                Text(
                  subtitle,
                  style: TextStyle(fontSize: 12, color: p.muted),
                ),
              ],
            ),
          ),
          if (trailing != null) trailing!,
        ],
      ),
    );
  }
}
