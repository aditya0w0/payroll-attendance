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
  final _idr = NumberFormat.currency(locale: 'id_ID', symbol: 'Rp ', decimalDigits: 0);

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    try {
      final res = await widget.attendance.getHistory();
      if (mounted) {
        setState(() {
          _records = (res['records'] as List<dynamic>?) ?? [];
          _summary = (res['summary'] as Map<String, dynamic>?) ?? {};
        });
      }
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) return const Center(child: CircularProgressIndicator());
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
              return Card(
                margin: const EdgeInsets.only(bottom: 10),
                child: ListTile(
                  title: Text('${r['shiftDate'] ?? '--'} • ${r['status'] ?? ''}'),
                  subtitle: Text('${r['shift']?['name'] ?? ''}'),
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
