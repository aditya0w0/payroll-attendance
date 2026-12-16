import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import '../services/auth_service.dart';
import '../services/attendance_service.dart';
import '../services/update_service.dart';
import '../theme/apple_hig.dart';

class DashboardScreen extends StatefulWidget {
  final AuthService auth;
  final AttendanceService attendance;
  final MobileUpdateInfo? updateInfo;
  final VoidCallback onOpenScan;
  final VoidCallback? onOpenSettings;

  const DashboardScreen({
    super.key,
    required this.auth,
    required this.attendance,
    this.updateInfo,
    required this.onOpenScan,
    this.onOpenSettings,
  });

  @override
  State<DashboardScreen> createState() => _DashboardScreenState();
}

class _DashboardScreenState extends State<DashboardScreen> {
  Map<String, dynamic>? _data;
  bool _loading = true;
  bool _enrollingPasskey = false;
  bool _isOfflineCache = false;
  String? _error;

  final _idr = NumberFormat.currency(locale: 'id_ID', symbol: 'Rp ', decimalDigits: 0);

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    if (_data == null) {
      final cached = await widget.attendance.getCachedDashboard();
      if (cached != null && mounted) {
        setState(() {
          _data = cached;
          _isOfflineCache = true;
          _loading = false;
        });
      }
    }

    if (_data == null && mounted) {
      setState(() {
        _loading = true;
        _error = null;
      });
    } else if (mounted) {
      setState(() => _error = null);
    }

    try {
      final res = await widget.attendance.getDashboard();
      if (mounted) {
        setState(() {
          _data = res;
          _isOfflineCache = res['_offlineCache'] == true;
        });
      }
    } catch (e) {
      if (mounted && _data == null) {
        setState(() => _error = e.toString());
      } else if (mounted) {
        setState(() => _isOfflineCache = true);
      }
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _enrollPasskey() async {
    setState(() => _enrollingPasskey = true);
    try {
      await widget.auth.enrollPasskey();
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text(
            'Passkey pemulihan aktif! Jika aplikasi terhapus, Anda bisa masuk kembali dengan 1 ketukan.',
          ),
        ),
      );
      await _load();
    } catch (e) {
      if (!mounted) return;
      final isNoOption = e.toString().contains('NO_CREATE_OPTION') ||
          e.toString().contains('PROVIDER_CONFIG');
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          duration: Duration(seconds: isNoOption ? 10 : 5),
          content: Text('Gagal mengaktifkan Passkey: $e'),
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

  String _initialsOf(String name) {
    final parts = name.trim().split(RegExp(r'\s+')).where((s) => s.isNotEmpty).toList();
    if (parts.length >= 2) return '${parts[0][0]}${parts[1][0]}'.toUpperCase();
    if (parts.isEmpty) return 'K';
    return parts[0].substring(0, parts[0].length >= 2 ? 2 : 1).toUpperCase();
  }

  @override
  Widget build(BuildContext context) {
    final p = HigPalette.of(context);

    if (_loading) {
      return const Center(child: CircularProgressIndicator.adaptive());
    }
    if (_error != null) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: HigCard(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(Icons.cloud_off_rounded, size: 36, color: p.muted),
                const SizedBox(height: 12),
                Text(
                  _error!,
                  textAlign: TextAlign.center,
                  style: TextStyle(color: p.muted, fontSize: 13.5),
                ),
                const SizedBox(height: 16),
                SizedBox(
                  width: double.infinity,
                  child: FilledButton(onPressed: _load, child: const Text('Coba Lagi')),
                ),
              ],
            ),
          ),
        ),
      );
    }

    final emp = (_data?['employee'] as Map<String, dynamic>?) ?? {};
    final shift = (emp['shift'] as Map<String, dynamic>?) ?? {};
    final today = (_data?['today'] as Map<String, dynamic>?) ?? {};
    final security = (_data?['security'] as Map<String, dynamic>?) ?? {};
    final hasPasskey = security['hasPasskey'] == true;
    final state = today['state']?.toString() ?? 'NOT_CHECKED_IN';
    final active = today['activeRecord'] as Map<String, dynamic>?;
    final fullName = emp['fullName']?.toString() ?? 'Karyawan';
    final empCode = emp['employeeId']?.toString() ?? '';
    final shiftName = shift['name']?.toString() ?? 'Shift';
    final shiftTime = '${shift['startTime'] ?? '--:--'} – ${shift['endTime'] ?? '--:--'}';
    final dailySalary = (emp['dailySalary'] as num?)?.toInt() ?? 0;

    final Color statusColor = state == 'COMPLETED'
        ? p.green
        : state == 'CHECKED_IN'
            ? p.accent
            : p.orange;
    final Color statusTint = state == 'COMPLETED'
        ? p.greenTint
        : state == 'CHECKED_IN'
            ? p.accentTint
            : p.orangeTint;
    final String statusLabel = state == 'COMPLETED'
        ? 'Shift Selesai'
        : state == 'CHECKED_IN'
            ? 'Sedang Bekerja'
            : 'Belum Check-In';

    return RefreshIndicator.adaptive(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(18, 8, 18, 28),
        children: [
          if (_isOfflineCache) ...[
            HigCard(
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
              color: p.orangeTint,
              borderColor: p.orange.withValues(alpha: 0.25),
              child: Row(
                children: [
                  Icon(Icons.wifi_off_rounded, size: 17, color: p.orange),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Text(
                      'Mode offline — menampilkan data terakhir. Tarik ke bawah untuk sinkron.',
                      style: TextStyle(fontSize: 12, color: p.ink, fontWeight: FontWeight.w500),
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 12),
          ],

          if (widget.updateInfo?.hasUpdate == true && widget.onOpenSettings != null) ...[
            GestureDetector(
              onTap: widget.onOpenSettings,
              child: HigCard(
                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                color: p.accentTint,
                borderColor: p.accent.withValues(alpha: 0.28),
                child: Row(
                  children: [
                    HigIconBadge(icon: Icons.system_update_rounded, color: p.accent, size: 32),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            'Pembaruan v${widget.updateInfo!.latestVersion} Tersedia',
                            style: TextStyle(
                              fontSize: 13.5,
                              fontWeight: FontWeight.w600,
                              color: p.ink,
                            ),
                          ),
                          const SizedBox(height: 1),
                          Text(
                            'Ketuk untuk mengunduh & memasang pembaruan.',
                            style: TextStyle(fontSize: 12, color: p.muted),
                          ),
                        ],
                      ),
                    ),
                    Icon(Icons.chevron_right_rounded, color: p.accent, size: 20),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 12),
          ],

          // Identity Strip
          HigCard(
            padding: const EdgeInsets.all(16),
            child: Row(
              children: [
                Container(
                  width: 44,
                  height: 44,
                  decoration: BoxDecoration(
                    color: p.accentTint,
                    borderRadius: BorderRadius.circular(14),
                  ),
                  alignment: Alignment.center,
                  child: Text(
                    _initialsOf(fullName),
                    style: TextStyle(
                      fontSize: 16,
                      fontWeight: FontWeight.w700,
                      color: p.accent,
                    ),
                  ),
                ),
                const SizedBox(width: 13),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        fullName,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 16,
                          fontWeight: FontWeight.w700,
                          letterSpacing: -0.3,
                          color: p.ink,
                        ),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        '$empCode · $shiftName',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(fontSize: 12.5, color: p.muted),
                      ),
                    ],
                  ),
                ),
                HigPillBadge(
                  label: shiftTime,
                  color: p.muted,
                  background: p.pill,
                ),
              ],
            ),
          ),

          const SizedBox(height: 14),

          // Primary Attendance Hero Card
          HigCard(
            padding: const EdgeInsets.all(20),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Text(
                      'Presensi Hari Ini',
                      style: TextStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.w600,
                        color: p.muted,
                      ),
                    ),
                    HigPillBadge(
                      label: statusLabel,
                      color: statusColor,
                      background: statusTint,
                      showDot: true,
                    ),
                  ],
                ),
                const SizedBox(height: 14),
                Text(
                  active != null
                      ? _idr.format(active['netDailyEarnings'] ?? 0)
                      : _idr.format(dailySalary),
                  style: TextStyle(
                    fontSize: 30,
                    fontWeight: FontWeight.w700,
                    letterSpacing: -0.9,
                    color: active != null ? p.green : p.ink,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  active != null ? 'Estimasi upah bersih hari ini' : 'Tarif upah harian shift Anda',
                  style: TextStyle(fontSize: 12.5, color: p.muted),
                ),
                const SizedBox(height: 18),
                Row(
                  children: [
                    Expanded(
                      child: _TimeTile(
                        label: 'Masuk',
                        value: active?['checkInTime']?.toString() ?? '—',
                        icon: Icons.login_rounded,
                        color: p.green,
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: _TimeTile(
                        label: 'Pulang',
                        value: (active?['checkOutTime'] != null &&
                                active?['checkOutTime'] != '--')
                            ? active!['checkOutTime'].toString()
                            : '—',
                        icon: Icons.logout_rounded,
                        color: p.accent,
                      ),
                    ),
                  ],
                ),
                if (state != 'COMPLETED') ...[
                  const SizedBox(height: 18),
                  SizedBox(
                    width: double.infinity,
                    height: 50,
                    child: FilledButton.icon(
                      onPressed: widget.onOpenScan,
                      icon: const Icon(Icons.qr_code_scanner_rounded, size: 20),
                      label: Text(
                        state == 'CHECKED_IN' ? 'Pindai QR Pulang' : 'Pindai QR Masuk',
                      ),
                    ),
                  ),
                ],
              ],
            ),
          ),

          const SizedBox(height: 20),
          const HigSectionHeader('Keamanan Perangkat'),

          // Compact Apple-style Passkey Row
          HigCard(
            padding: const EdgeInsets.all(16),
            child: hasPasskey
                ? Row(
                    children: [
                      HigIconBadge(icon: Icons.verified_user_rounded, color: p.green, size: 36),
                      const SizedBox(width: 13),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              'Passkey Pemulihan Aktif',
                              style: TextStyle(
                                fontSize: 14,
                                fontWeight: FontWeight.w600,
                                color: p.ink,
                              ),
                            ),
                            const SizedBox(height: 2),
                            Text(
                              'Akun terlindungi — dapat masuk ulang dengan biometrik jika aplikasi terhapus.',
                              style: TextStyle(fontSize: 12, color: p.muted, height: 1.35),
                            ),
                          ],
                        ),
                      ),
                    ],
                  )
                : Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          HigIconBadge(icon: Icons.fingerprint_rounded, color: p.accent, size: 36),
                          const SizedBox(width: 13),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  'Aktifkan Passkey Pemulihan',
                                  style: TextStyle(
                                    fontSize: 14,
                                    fontWeight: FontWeight.w600,
                                    color: p.ink,
                                  ),
                                ),
                                const SizedBox(height: 2),
                                Text(
                                  'Masuk ulang tanpa minta kode Admin jika aplikasi terhapus.',
                                  style: TextStyle(fontSize: 12, color: p.muted),
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 14),
                      SizedBox(
                        width: double.infinity,
                        height: 44,
                        child: OutlinedButton(
                          onPressed: _enrollingPasskey ? null : _enrollPasskey,
                          child: Text(
                            _enrollingPasskey ? 'Mengaktifkan...' : 'Aktifkan Passkey Sekarang',
                          ),
                        ),
                      ),
                    ],
                  ),
          ),
        ],
      ),
    );
  }
}

class _TimeTile extends StatelessWidget {
  final String label;
  final String value;
  final IconData icon;
  final Color color;

  const _TimeTile({
    required this.label,
    required this.value,
    required this.icon,
    required this.color,
  });

  @override
  Widget build(BuildContext context) {
    final p = HigPalette.of(context);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 11),
      decoration: BoxDecoration(
        color: p.surfaceAlt,
        borderRadius: BorderRadius.circular(13),
        border: Border.all(color: p.separator, width: 0.75),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(icon, size: 14, color: color),
              const SizedBox(width: 5),
              Text(
                label,
                style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w600, color: p.muted),
              ),
            ],
          ),
          const SizedBox(height: 5),
          Text(
            value,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(
              fontSize: 13.5,
              fontWeight: FontWeight.w600,
              color: p.ink,
              fontFeatures: const [FontFeature.tabularFigures()],
            ),
          ),
        ],
      ),
    );
  }
}
