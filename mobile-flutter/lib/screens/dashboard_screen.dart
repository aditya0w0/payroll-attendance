import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import '../services/auth_service.dart';
import '../services/attendance_service.dart';
import '../services/update_service.dart';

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
  String? _error;

  final _idr = NumberFormat.currency(locale: 'id_ID', symbol: 'Rp ', decimalDigits: 0);

  @override
  void initState() {
    super.initState();
    _load();
  }

  bool _isOfflineCache = false;

  Future<void> _load() async {
    // Instant stale-while-revalidate: paint cached dashboard in <10ms on slow/bad connections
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
          content: Text('Passkey pemulihan aktif! Jika aplikasi terhapus, Anda bisa masuk kembali dengan 1 ketukan.'),
        ),
      );
      await _load();
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Gagal mengaktifkan Passkey: $e')),
      );
    } finally {
      if (mounted) setState(() => _enrollingPasskey = false);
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
    final security = (_data?['security'] as Map<String, dynamic>?) ?? {};
    final hasPasskey = security['hasPasskey'] == true;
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
          if (_isOfflineCache) ...[
            Card(
              color: Colors.orange.withValues(alpha: 0.14),
              child: const Padding(
                padding: EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                child: Row(
                  children: [
                    Icon(Icons.wifi_off_rounded, size: 16, color: Colors.orange),
                    SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        'Koneksi lambat / offline — menampilkan data terakhir. Tarik ke bawah untuk menyegarkan.',
                        style: TextStyle(fontSize: 12),
                      ),
                    ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 10),
          ],
          if (widget.updateInfo?.hasUpdate == true && widget.onOpenSettings != null) ...[
            Card(
              color: Theme.of(context).colorScheme.primaryContainer,
              child: ListTile(
                leading: const Icon(Icons.system_update_rounded),
                title: Text(
                  'Pembaruan AiraPay v${widget.updateInfo!.latestVersion} Tersedia',
                  style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13.5),
                ),
                subtitle: const Text('Ketuk untuk mengunduh & memasang update otomatis.'),
                trailing: const Icon(Icons.chevron_right),
                onTap: widget.onOpenSettings,
              ),
            ),
            const SizedBox(height: 12),
          ],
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
          const SizedBox(height: 12),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: hasPasskey
                  ? const Row(
                      children: [
                        Icon(Icons.verified_user_rounded, color: Color(0xFF16A34A), size: 22),
                        SizedBox(width: 10),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text('Passkey Pemulihan Aktif',
                                  style: TextStyle(fontWeight: FontWeight.w700, fontSize: 13.5)),
                              SizedBox(height: 2),
                              Text(
                                'Jika aplikasi terhapus tidak sengaja, Anda bisa masuk kembali langsung dengan Passkey.',
                                style: TextStyle(fontSize: 12),
                              ),
                            ],
                          ),
                        ),
                      ],
                    )
                  : Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Row(
                          children: [
                            Icon(Icons.fingerprint_rounded, size: 22),
                            SizedBox(width: 8),
                            Expanded(
                              child: Text('Aktifkan Passkey Pemulihan',
                                  style: TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
                            ),
                          ],
                        ),
                        const SizedBox(height: 6),
                        const Text(
                          'Simpan Passkey perangkat ini agar Anda tetap bisa masuk kembali tanpa minta kode ke Admin jika aplikasi tidak sengaja terhapus.',
                          style: TextStyle(fontSize: 12.5),
                        ),
                        const SizedBox(height: 12),
                        SizedBox(
                          width: double.infinity,
                          height: 44,
                          child: OutlinedButton.icon(
                            onPressed: _enrollingPasskey ? null : _enrollPasskey,
                            icon: _enrollingPasskey
                                ? const SizedBox(
                                    width: 16,
                                    height: 16,
                                    child: CircularProgressIndicator(strokeWidth: 2),
                                  )
                                : const Icon(Icons.key_rounded, size: 18),
                            label: Text(_enrollingPasskey ? 'Menyimpan Passkey...' : 'Aktifkan Passkey Sekarang'),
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
