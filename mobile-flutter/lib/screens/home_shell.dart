import 'package:flutter/material.dart';
import '../services/auth_service.dart';
import '../services/attendance_service.dart';
import 'dashboard_screen.dart';
import 'scan_screen.dart';
import 'history_screen.dart';

class HomeShell extends StatefulWidget {
  final AuthService auth;
  final AttendanceService attendance;
  final VoidCallback onSignedOut;

  const HomeShell({
    super.key,
    required this.auth,
    required this.attendance,
    required this.onSignedOut,
  });

  @override
  State<HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends State<HomeShell> {
  int _index = 0;
  int _scanSession = 0;
  int _dashboardVersion = 0;

  void _openScanner() {
    setState(() {
      _scanSession++;
      _index = 1;
    });
  }

  void _handleScanCompleted() {
    setState(() {
      _dashboardVersion++;
      _index = 0;
    });
  }

  @override
  Widget build(BuildContext context) {
    Widget body;
    if (_index == 0) {
      body = DashboardScreen(
        key: ValueKey('dash_$_dashboardVersion'),
        auth: widget.auth,
        attendance: widget.attendance,
        onOpenScan: _openScanner,
      );
    } else if (_index == 1) {
      body = ScanScreen(
        key: ValueKey('scan_$_scanSession'),
        auth: widget.auth,
        attendance: widget.attendance,
        onScanCompleted: _handleScanCompleted,
      );
    } else {
      body = HistoryScreen(attendance: widget.attendance);
    }

    return Scaffold(
      appBar: AppBar(
        title: const Text('AiraPay', style: TextStyle(fontWeight: FontWeight.w700)),
        actions: [
          IconButton(
            tooltip: 'Keluar',
            icon: const Icon(Icons.logout_rounded),
            onPressed: () async {
              await widget.auth.logout();
              widget.onSignedOut();
            },
          ),
        ],
      ),
      body: body,
      bottomNavigationBar: NavigationBar(
        selectedIndex: _index,
        onDestinationSelected: (i) {
          if (i == 1) {
            _openScanner();
          } else {
            setState(() => _index = i);
          }
        },
        destinations: const [
          NavigationDestination(icon: Icon(Icons.home_outlined), selectedIcon: Icon(Icons.home), label: 'Beranda'),
          NavigationDestination(icon: Icon(Icons.qr_code_scanner), label: 'Pindai QR'),
          NavigationDestination(icon: Icon(Icons.history), label: 'Riwayat'),
        ],
      ),
    );
  }
}
