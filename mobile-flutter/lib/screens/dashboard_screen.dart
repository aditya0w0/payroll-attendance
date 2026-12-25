import 'package:material_ui/material_ui.dart';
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
  bool _isOfflineCache = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load({bool forceRefresh = false}) async {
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
      final res = await widget.attendance.getDashboard(useMemoryTtl: !forceRefresh);
      if (mounted) {
        setState(() {
          _data = res;
          _isOfflineCache = res['_offlineCache'] == true;
        });
      }
    } catch (e) {
      if (mounted && _data == null) {
        setState(() => _error = friendlyErrorMessage(e));
      } else if (mounted) {
        setState(() => _isOfflineCache = true);
      }
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  final _idr = NumberFormat.currency(locale: 'id_ID', symbol: 'Rp ', decimalDigits: 0);

  String _formatIdr(num value) => _idr.format(value);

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
      return Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const CircularProgressIndicator.adaptive(),
            const SizedBox(height: 12),
            Text('Memuat presensi hari ini...', style: TextStyle(fontSize: 13, color: p.muted)),
          ],
        ),
      );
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
                const SizedBox(height: 10),
                Text(
                  'Gagal Memuat Data Presensi',
                  textAlign: TextAlign.center,
                  style: TextStyle(color: p.ink, fontSize: 15, fontWeight: FontWeight.w600),
                ),
                const SizedBox(height: 6),
                Text(
                  _error!,
                  textAlign: TextAlign.center,
                  style: TextStyle(color: p.muted, fontSize: 13),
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
    final active = today['activeRecord'] as Map<String, dynamic>?;
    final rawState = today['state']?.toString() ?? 'NOT_CHECKED_IN';
    final state = (active?['status']?.toString().toUpperCase() == 'EXCEPTION')
        ? 'EXCEPTION'
        : rawState;
    final shiftDateStr = today['shiftDate']?.toString() ?? '';
    final nowLocal = DateTime.now();
    final localTodayIso =
        '${nowLocal.year.toString().padLeft(4, '0')}-${nowLocal.month.toString().padLeft(2, '0')}-${nowLocal.day.toString().padLeft(2, '0')}';
    final isStaleCachedDay =
        _isOfflineCache && shiftDateStr.isNotEmpty && shiftDateStr.compareTo(localTodayIso) < 0;
    final fullName = emp['fullName']?.toString() ?? 'Karyawan';
    final empCode = emp['employeeId']?.toString() ?? '';
    final shiftName = cleanShiftName(shift['name']?.toString());
    final shiftTime = '${shift['startTime'] ?? '--:--'} - ${shift['endTime'] ?? '--:--'}';
    final lateMins = (active?['lateMinutes'] as num?)?.toInt() ?? 0;

    final Color statusColor = state == 'COMPLETED'
        ? p.green
        : state == 'EXCEPTION'
            ? p.red
            : state == 'CHECKED_IN'
                ? p.accent
                : p.orange;
    final Color statusTint = state == 'COMPLETED'
        ? p.greenTint
        : state == 'EXCEPTION'
            ? p.redTint
            : state == 'CHECKED_IN'
                ? p.accentTint
                : p.orangeTint;
    final String statusLabel = state == 'COMPLETED'
        ? 'Shift Selesai'
        : state == 'EXCEPTION'
            ? 'Perlu Tinjauan'
            : state == 'CHECKED_IN'
                ? 'Sedang Bekerja'
                : 'Belum Absen Masuk';

    return RefreshIndicator.adaptive(
      onRefresh: () => _load(forceRefresh: true),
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
                      'Mode luring, menampilkan data terakhir. Tarik ke bawah untuk menyegarkan.',
                      style: TextStyle(fontSize: 12, color: p.ink, fontWeight: FontWeight.w500),
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 12),
          ],

          if (widget.updateInfo?.hasUpdate == true && widget.onOpenSettings != null) ...[
            Semantics(
              button: true,
              label: 'Pembaruan versi ${widget.updateInfo!.latestVersion}, ketuk untuk memasang',
              child: Material(
                color: Colors.transparent,
                child: InkWell(
                  borderRadius: BorderRadius.circular(16),
                  onTap: widget.onOpenSettings,
                  child: HigCard(
                    padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                    color: p.accentTint,
                    borderColor: p.accent.withValues(alpha: 0.28),
                    child: Row(
                      children: [
                        HigIconBadge(icon: Icons.system_update_rounded, color: p.accentSolid, size: 32),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                'Pembaruan ${formatVersionTag(widget.updateInfo!.latestVersion)}',
                                style: TextStyle(
                                  fontSize: 13.5,
                                  fontWeight: FontWeight.w600,
                                  color: p.ink,
                                ),
                              ),
                              const SizedBox(height: 1),
                              Text(
                                'Ketuk untuk memasang.',
                                style: TextStyle(fontSize: 12, color: p.ink),
                              ),
                            ],
                          ),
                        ),
                        Icon(Icons.chevron_right_rounded, color: p.accent, size: 20),
                      ],
                    ),
                  ),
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
                    borderRadius: BorderRadius.circular(12),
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
                      if (empCode.isNotEmpty) ...[
                        const SizedBox(height: 2),
                        Text(
                          empCode,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontSize: 12.5,
                            color: p.muted,
                            fontFeatures: const [FontFeature.tabularFigures()],
                          ),
                        ),
                      ],
                    ],
                  ),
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
                  children: [
                    Expanded(
                      child: Text(
                        isStaleCachedDay
                            ? 'Presensi ${formatShortIndoDate(shiftDateStr)}'
                            : 'Presensi Hari Ini',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 13,
                          fontWeight: FontWeight.w600,
                          color: p.muted,
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    HigPillBadge(
                      label: statusLabel,
                      color: statusColor,
                      background: statusTint,
                    ),
                  ],
                ),
                const SizedBox(height: 12),
                Text(
                  shiftName,
                  style: TextStyle(
                    fontSize: 22,
                    fontWeight: FontWeight.w700,
                    letterSpacing: -0.5,
                    color: p.ink,
                  ),
                ),
                const SizedBox(height: 3),
                Text(
                  lateMins > 0
                      ? '$shiftTime · Terlambat ${formatLateDuration(lateMins)}'
                      : shiftTime,
                  style: TextStyle(
                    fontSize: 13,
                    color: lateMins > 0 ? p.orange : p.muted,
                    fontWeight: lateMins > 0 ? FontWeight.w600 : FontWeight.w400,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
                const SizedBox(height: 18),
                Row(
                  children: [
                    Expanded(
                      child: _TimeTile(
                        label: 'Masuk',
                        value: extractClockTime(active?['checkInTime']),
                        icon: Icons.login_rounded,
                        color: p.green,
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: _TimeTile(
                        label: 'Pulang',
                        value: extractClockTime(active?['checkOutTime']),
                        icon: Icons.logout_rounded,
                        color: p.accent,
                      ),
                    ),
                  ],
                ),
                if (!isStaleCachedDay && state == 'NOT_CHECKED_IN') ...[
                  if (today['checkInStatus']?.toString() == 'TOO_EARLY' &&
                      (today['earliestCheckInTime']?.toString().isNotEmpty ?? false)) ...[
                    const SizedBox(height: 14),
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
                      decoration: BoxDecoration(
                        color: p.orangeTint,
                        borderRadius: BorderRadius.circular(11),
                        border: Border.all(color: p.orange.withValues(alpha: 0.28)),
                      ),
                      child: Row(
                        children: [
                          Icon(Icons.schedule_rounded, size: 16, color: p.orange),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              'Absen masuk dibuka mulai pukul ${today['earliestCheckInTime']}.',
                              style: TextStyle(
                                fontSize: 12,
                                fontWeight: FontWeight.w600,
                                color: p.ink,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ] else if (today['checkInStatus']?.toString() == 'SHIFT_ENDED') ...[
                    const SizedBox(height: 14),
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
                      decoration: BoxDecoration(
                        color: p.surfaceAlt,
                        borderRadius: BorderRadius.circular(11),
                        border: Border.all(color: p.separator),
                      ),
                      child: Row(
                        children: [
                          Icon(Icons.event_busy_rounded, size: 16, color: p.muted),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              'Shift hari ini sudah berakhir (${shift['endTime'] ?? '--:--'}).',
                              style: TextStyle(
                                fontSize: 12,
                                fontWeight: FontWeight.w500,
                                color: p.muted,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ],
                if (!isStaleCachedDay &&
                    state == 'COMPLETED' &&
                    active?['netDailyEarnings'] is num) ...[
                  const SizedBox(height: 16),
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
                        Row(
                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                          children: [
                            Text(
                              'Upah Final Hari Ini',
                              style: TextStyle(
                                fontSize: 12.5,
                                fontWeight: FontWeight.w600,
                                color: p.muted,
                              ),
                            ),
                            if ((active?['lateDeduction'] as num?) != null &&
                                (active!['lateDeduction'] as num) > 0)
                              Text(
                                'Potongan -${_formatIdr(active['lateDeduction'] as num)}',
                                style: TextStyle(
                                  fontSize: 11.5,
                                  fontWeight: FontWeight.w600,
                                  color: p.red,
                                  fontFeatures: const [FontFeature.tabularFigures()],
                                ),
                              ),
                          ],
                        ),
                        const SizedBox(height: 4),
                        Text(
                          _formatIdr(active!['netDailyEarnings'] as num),
                          style: TextStyle(
                            fontSize: 22,
                            fontWeight: FontWeight.w800,
                            letterSpacing: -0.5,
                            color: p.green,
                            fontFeatures: const [FontFeature.tabularFigures()],
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
                if (state != 'COMPLETED' && state != 'EXCEPTION' || isStaleCachedDay) ...[
                  const SizedBox(height: 18),
                  SizedBox(
                    width: double.infinity,
                    height: 50,
                    child: FilledButton.icon(
                      onPressed: widget.onOpenScan,
                      icon: const Icon(Icons.qr_code_scanner_rounded, size: 20),
                      label: Text(
                        (!isStaleCachedDay && state == 'CHECKED_IN')
                            ? 'Pindai QR Pulang'
                            : 'Pindai QR Masuk',
                      ),
                    ),
                  ),
                ],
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
