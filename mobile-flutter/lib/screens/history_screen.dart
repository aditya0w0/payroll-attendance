import 'package:material_ui/material_ui.dart';
import 'package:intl/intl.dart';
import '../services/attendance_service.dart';
import '../theme/apple_hig.dart';

class HistoryScreen extends StatefulWidget {
  final AttendanceService attendance;

  const HistoryScreen({super.key, required this.attendance});

  @override
  State<HistoryScreen> createState() => _HistoryScreenState();
}

class _HistoryScreenState extends State<HistoryScreen> {
  List<dynamic> _records = [];
  Map<String, dynamic> _summary = {};
  bool _loading = true;
  String? _error;
  final _idr = NumberFormat.currency(locale: 'id_ID', symbol: 'Rp ', decimalDigits: 0);

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load({bool forceRefresh = false}) async {
    if (_records.isEmpty) {
      final cached = await widget.attendance.getCachedHistory();
      if (cached != null && mounted) {
        setState(() {
          _records = (cached['records'] as List<dynamic>?) ?? [];
          _summary = (cached['summary'] as Map<String, dynamic>?) ?? {};
          _loading = false;
        });
      }
    }

    if (_records.isEmpty && mounted) {
      setState(() {
        _loading = true;
        _error = null;
      });
    } else if (mounted) {
      setState(() => _error = null);
    }

    try {
      final res = await widget.attendance.getHistory(useMemoryTtl: !forceRefresh);
      if (mounted) {
        setState(() {
          _records = (res['records'] as List<dynamic>?) ?? [];
          _summary = (res['summary'] as Map<String, dynamic>?) ?? {};
        });
      }
    } catch (e) {
      if (mounted && _records.isEmpty) {
        setState(() => _error = friendlyErrorMessage(e));
      }
    } finally {
      if (mounted) setState(() => _loading = false);
    }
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
            Text('Memuat riwayat presensi...', style: TextStyle(fontSize: 13, color: p.muted)),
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
                  'Gagal Memuat Riwayat',
                  textAlign: TextAlign.center,
                  style: TextStyle(color: p.ink, fontSize: 15, fontWeight: FontWeight.w600),
                ),
                const SizedBox(height: 6),
                Text(_error!, textAlign: TextAlign.center, style: TextStyle(color: p.muted, fontSize: 13)),
                const SizedBox(height: 14),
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

    return RefreshIndicator.adaptive(
      onRefresh: () => _load(forceRefresh: true),
      child: ListView(
        padding: const EdgeInsets.fromLTRB(18, 8, 18, 28),
        children: [
          if (((_summary['totalCompletedDays'] as num?)?.toInt() ?? 0) > 0) ...[
            HigCard(
              padding: const EdgeInsets.all(20),
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('Total Upah Bersih', style: TextStyle(fontSize: 12.5, color: p.muted)),
                        const SizedBox(height: 4),
                        FittedBox(
                          fit: BoxFit.scaleDown,
                          alignment: Alignment.centerLeft,
                          child: Text(
                            _idr.format(_summary['totalEarned'] ?? 0),
                            style: TextStyle(
                              fontSize: 24,
                              fontWeight: FontWeight.w700,
                              letterSpacing: -0.6,
                              color: p.green,
                              fontFeatures: const [FontFeature.tabularFigures()],
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(width: 12),
                  Container(width: 0.75, height: 42, color: p.separator),
                  const SizedBox(width: 16),
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.end,
                    children: [
                      Text('Hari Selesai', style: TextStyle(fontSize: 12.5, color: p.muted)),
                      const SizedBox(height: 4),
                      Text(
                        '${_summary['totalCompletedDays'] ?? 0} hari',
                        style: TextStyle(
                          fontSize: 20,
                          fontWeight: FontWeight.w700,
                          letterSpacing: -0.4,
                          color: p.ink,
                          fontFeatures: const [FontFeature.tabularFigures()],
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),
            const SizedBox(height: 20),
          ],
          const HigSectionHeader('Riwayat Shift & Slip Harian'),

          if (_records.isEmpty)
            HigCard(
              padding: const EdgeInsets.symmetric(vertical: 36, horizontal: 20),
              child: Column(
                children: [
                  Icon(Icons.event_note_rounded, size: 36, color: p.subtle),
                  const SizedBox(height: 10),
                  Text(
                    'Belum ada riwayat presensi.',
                    style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600, color: p.ink),
                  ),
                  const SizedBox(height: 6),
                  Text(
                    'Catat kehadiran lewat tab Pindai untuk mulai melihat rekap shift dan upah harian.',
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 12.5, color: p.muted, height: 1.4),
                  ),
                ],
              ),
            )
          else
            HigGroupedSection(
              dividerIndent: 16,
              children: _records.map((raw) {
                final r = raw as Map<String, dynamic>;
                final lateMins = (r['lateMinutes'] as num?)?.toInt() ?? 0;
                final isEarlyOut = r['isEarlyCheckOut'] == true;
                final earlyMins = (r['earlyCheckOutMinutes'] as num?)?.toInt() ?? 0;
                final rawStatus = (r['status']?.toString() ?? '').toUpperCase();
                final isCompleted = rawStatus == 'COMPLETED' || rawStatus == 'LATE_COMPLETED';
                final isCheckedIn = rawStatus == 'CHECKED_IN';
                final shiftName = cleanShiftName(r['shift']?['name']?.toString());
                final statusMeta = formatAttendanceStatus(rawStatus);
                final Color badgeColor = statusMeta.isGood
                    ? p.green
                    : statusMeta.isWarn
                        ? p.orange
                        : statusMeta.isBad
                            ? p.red
                            : p.accent;
                final Color badgeBg = statusMeta.isGood
                    ? p.greenTint
                    : statusMeta.isWarn
                        ? p.orangeTint
                        : statusMeta.isBad
                            ? p.redTint
                            : p.accentTint;

                final details = <String>[shiftName];
                if (lateMins > 0) details.add('Terlambat ${formatLateDuration(lateMins)}');
                if (isEarlyOut && earlyMins > 0) {
                  details.add('Pulang awal ${formatLateDuration(earlyMins)}');
                }
                final rightLabel = isCompleted
                    ? _idr.format(r['netDailyEarnings'] ?? 0)
                    : isCheckedIn
                        ? 'Berjalan'
                        : rawStatus == 'EXCEPTION'
                            ? 'Ditinjau'
                            : '--';

                return Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.center,
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Wrap(
                              spacing: 8,
                              runSpacing: 4,
                              crossAxisAlignment: WrapCrossAlignment.center,
                              children: [
                                Text(
                                  formatShortIndoDate(r['shiftDate']?.toString()),
                                  style: TextStyle(
                                    fontSize: 14.5,
                                    fontWeight: FontWeight.w600,
                                    color: p.ink,
                                    fontFeatures: const [FontFeature.tabularFigures()],
                                  ),
                                ),
                                HigPillBadge(
                                  label: statusMeta.label,
                                  color: badgeColor,
                                  background: badgeBg,
                                ),
                              ],
                            ),
                            const SizedBox(height: 4),
                            Text(
                              details.join(' · '),
                              style: TextStyle(fontSize: 12.5, color: p.muted),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(width: 10),
                      Text(
                        rightLabel,
                        style: TextStyle(
                          fontSize: isCompleted ? 14.5 : 12.5,
                          fontWeight: isCompleted ? FontWeight.w700 : FontWeight.w500,
                          color: isCompleted ? p.ink : p.muted,
                          fontFeatures: const [FontFeature.tabularFigures()],
                        ),
                      ),
                    ],
                  ),
                );
              }).toList(),
            ),
        ],
      ),
    );
  }
}
