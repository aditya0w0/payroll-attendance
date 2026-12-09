import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import '../services/attendance_service.dart';

class DashboardScreen extends StatefulWidget {
  final AttendanceService attendance;
  final VoidCallback onOpenScan;

  const DashboardScreen({
    super.key,
    required this.attendance,
    required this.onOpenScan,
  });

  @override
  State<DashboardScreen> createState() => _DashboardScreenState();
}

class _DashboardScreenState extends State<DashboardScreen> {
  Map<String, dynamic>? _data;
  bool _loading = true;
  String? _error;

  final _idr = NumberFormat.currency(locale: 'id_ID', symbol: 'Rp ', decimalDigits: 0);

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await widget.attendance.getDashboard();
      if (mounted) setState(() => _data = res);
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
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

    final emp = (_data?['employee'] as Map<String, dynamic>?) ?? {};
    final shift = (emp['shift'] as Map<String, dynamic>?) ?? {};
    final today = (_data?['today'] as Map<String, dynamic>?) ?? {};
    final state = today['state']?.toString() ?? 'NOT_CHECKED_IN';
    final active = today['activeRecord'] as Map<String, dynamic>?;

    final statusLabel = state == 'COMPLETED'
        ? 'Shift Hari Ini Selesai'
        : state == 'CHECKED_IN'
            ? 'Sedang Bekerja (Checked-In)'
            : 'Belum Check-In';

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Card(
            child: Padding(
              padding: const EdgeInsets.all(18),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(emp['fullName']?.toString() ?? 'Karyawan',
                      style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700)),
                  const SizedBox(height: 4),
                  Text('${emp['employeeId'] ?? ''} • ${shift['name'] ?? ''} (${shift['startTime'] ?? ''} - ${shift['endTime'] ?? ''})',
                      style: Theme.of(context).textTheme.bodySmall),
                  const Divider(height: 24),
                  Text(statusLabel, style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 15)),
                  if (active != null) ...[
                    const SizedBox(height: 8),
                    Text('Check-In: ${active['checkInTime'] ?? '--'}'),
                    if (active['checkOutTime'] != null && active['checkOutTime'] != '--')
                      Text('Check-Out: ${active['checkOutTime']}'),
                    const SizedBox(height: 6),
                    Text('Estimasi Upah: ${_idr.format(active['netDailyEarnings'] ?? 0)}',
                        style: const TextStyle(fontWeight: FontWeight.w700, color: Color(0xFF16A34A))),
                  ],
                  const SizedBox(height: 16),
                  if (state != 'COMPLETED')
                    SizedBox(
                      width: double.infinity,
                      height: 48,
                      child: FilledButton.icon(
                        onPressed: widget.onOpenScan,
                        icon: const Icon(Icons.qr_code_scanner),
                        label: Text(state == 'CHECKED_IN' ? 'Pindai QR Check-Out' : 'Pindai QR Check-In'),
                      ),
                    ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}
