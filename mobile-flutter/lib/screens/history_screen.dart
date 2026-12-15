import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import '../services/attendance_service.dart';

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
    // Instant stale-while-revalidate: paint cached history immediately on slow/bad connections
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
    if (_loading) return const Center(child: CircularProgressIndicator());
    if (_error != null) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(_error!, textAlign: TextAlign.center),
              const SizedBox(height: 12),
              FilledButton(onPressed: _load, child: const Text('Coba Lagi')),
            ],
          ),
        ),
      );
    }
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Text('Total Hari Selesai', style: TextStyle(fontSize: 12)),
                      Text('${_summary['totalCompletedDays'] ?? 0} hari',
                          style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
                    ],
                  ),
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.end,
                    children: [
                      const Text('Total Upah Bersih', style: TextStyle(fontSize: 12)),
                      Text(_idr.format(_summary['totalEarned'] ?? 0),
                          style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700, color: Color(0xFF16A34A))),
                    ],
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 12),
          if (_records.isEmpty)
            const Padding(
              padding: EdgeInsets.all(32),
              child: Center(child: Text('Belum ada riwayat presensi.')),
            )
          else
            ..._records.map((raw) {
              final r = raw as Map<String, dynamic>;
              final lateMins = (r['lateMinutes'] as num?)?.toInt() ?? 0;
              final lateDed = (r['lateDeduction'] as num?)?.toInt() ?? 0;
              final subtitleParts = <String>[
                '${r['shift']?['name'] ?? ''}',
                if (lateMins > 0) 'Terlambat ${lateMins}m (-${_idr.format(lateDed)})' else 'Tepat Waktu',
              ];
              return Card(
                margin: const EdgeInsets.only(bottom: 10),
                child: ListTile(
                  title: Text('${r['shiftDate'] ?? '--'} • ${r['status'] ?? ''}'),
                  subtitle: Text(subtitleParts.join(' • ')),
                  trailing: Text(
                    _idr.format(r['netDailyEarnings'] ?? 0),
                    style: const TextStyle(fontWeight: FontWeight.w700),
                  ),
                ),
              );
            }),
        ],
      ),
    );
  }
}
