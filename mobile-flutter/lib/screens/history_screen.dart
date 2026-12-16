import 'package:flutter/material.dart';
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

  Future<void> _load() async {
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
      final res = await widget.attendance.getHistory();
      if (mounted) {
        setState(() {
          _records = (res['records'] as List<dynamic>?) ?? [];
          _summary = (res['summary'] as Map<String, dynamic>?) ?? {};
        });
      }
    } catch (e) {
      if (mounted && _records.isEmpty) {
        setState(() => _error = e.toString());
      }
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = HigPalette.of(context);

    if (_loading) return const Center(child: CircularProgressIndicator.adaptive());
    if (_error != null) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: HigCard(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(_error!, textAlign: TextAlign.center, style: TextStyle(color: p.muted)),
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
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(18, 8, 18, 28),
        children: [
          // Apple Wallet-style Earnings Summary Card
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
                      Text(
                        _idr.format(_summary['totalEarned'] ?? 0),
                        style: TextStyle(
                          fontSize: 24,
                          fontWeight: FontWeight.w700,
                          letterSpacing: -0.6,
                          color: p.green,
                          fontFeatures: const [FontFeature.tabularFigures()],
                        ),
                      ),
                    ],
                  ),
                ),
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
                    style: TextStyle(fontSize: 14, fontWeight: FontWeight.w600, color: p.muted),
                  ),
                ],
              ),
            )
          else
            HigGroupedSection(
              children: _records.map((raw) {
                final r = raw as Map<String, dynamic>;
                final lateMins = (r['lateMinutes'] as num?)?.toInt() ?? 0;
                final lateDed = (r['lateDeduction'] as num?)?.toInt() ?? 0;
                final shiftName = (r['shift']?['name'] ?? '').toString().split('—').first.trim();
                final statusMeta = formatAttendanceStatus(r['status']?.toString() ?? '');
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

                return Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.center,
                    children: [
                      Container(
                        width: 10,
                        height: 10,
                        decoration: BoxDecoration(color: badgeColor, shape: BoxShape.circle),
                      ),
                      const SizedBox(width: 14),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Text(
                                  r['shiftDate']?.toString() ?? '--',
                                  style: TextStyle(
                                    fontSize: 14.5,
                                    fontWeight: FontWeight.w600,
                                    color: p.ink,
                                    fontFeatures: const [FontFeature.tabularFigures()],
                                  ),
                                ),
                                const SizedBox(width: 8),
                                HigPillBadge(
                                  label: statusMeta.label,
                                  color: badgeColor,
                                  background: badgeBg,
                                ),
                              ],
                            ),
                            const SizedBox(height: 4),
                            Text(
                              lateMins > 0
                                  ? '$shiftName · Terlambat ${lateMins}m (-${_idr.format(lateDed)})'
                                  : '$shiftName · Tepat waktu',
                              style: TextStyle(fontSize: 12, color: p.muted),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(width: 8),
                      Text(
                        _idr.format(r['netDailyEarnings'] ?? 0),
                        style: TextStyle(
                          fontSize: 14.5,
                          fontWeight: FontWeight.w700,
                          color: p.ink,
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
