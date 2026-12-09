import 'package:flutter/material.dart';
import '../services/auth_service.dart';
import '../services/attendance_service.dart';
import '../services/update_service.dart';
import 'dashboard_screen.dart';
import 'scan_screen.dart';
import 'history_screen.dart';
import 'settings_screen.dart';

class HomeShell extends StatefulWidget {
  final AuthService auth;
  final AttendanceService attendance;
  final UpdateService updater;
  final VoidCallback onSignedOut;

  const HomeShell({
    super.key,
    required this.auth,
    required this.attendance,
    required this.updater,
    required this.onSignedOut,
  });

  @override
  State<HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends State<HomeShell> {
  int _index = 0;
  int _scanSession = 0;
  int _dashboardVersion = 0;
  MobileUpdateInfo? _updateInfo;

  @override
  void initState() {
    super.initState();
    _silentUpdateCheck();
  }

  Future<void> _silentUpdateCheck() async {
    try {
      final info = await widget.updater.checkForUpdate();
      if (mounted) setState(() => _updateInfo = info);
    } catch (_) {}
  }

  void _openScanner() {
    setState(() {
      _scanSession++;
      _index = 1;
    });
  }

  void _openSettings() {
    setState(() => _index = 3);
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
        updateInfo: _updateInfo,
        onOpenScan: _openScanner,
        onOpenSettings: _openSettings,
      );
    } else if (_index == 1) {
      body = ScanScreen(
        key: ValueKey('scan_$_scanSession'),
        auth: widget.auth,
        attendance: widget.attendance,
        onScanCompleted: _handleScanCompleted,
      );
    } else if (_index == 2) {
      body = HistoryScreen(attendance: widget.attendance);
    } else {
      body = SettingsScreen(
        auth: widget.auth,
        attendance: widget.attendance,
        updater: widget.updater,
        initialUpdate: _updateInfo,
        onUpdateStateChanged: (info) => setState(() => _updateInfo = info),
        onSignedOut: widget.onSignedOut,
      );
    }

    final hasUpdate = _updateInfo?.hasUpdate == true;

    return Scaffold(
      appBar: AppBar(
        title: const Text('AiraPay', style: TextStyle(fontWeight: FontWeight.w700)),
        actions: [
          if (hasUpdate && _index != 3)
            TextButton.icon(
              onPressed: _openSettings,
              icon: const Icon(Icons.system_update_rounded, size: 18),
              label: Text('v${_updateInfo!.latestVersion}'),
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
        destinations: [
          const NavigationDestination(
            icon: Icon(Icons.home_outlined),
            selectedIcon: Icon(Icons.home),
            label: 'Beranda',
          ),
          const NavigationDestination(
            icon: Icon(Icons.qr_code_scanner),
            label: 'Pindai QR',
          ),
          const NavigationDestination(
            icon: Icon(Icons.history),
            label: 'Riwayat',
          ),
          NavigationDestination(
            icon: Badge(
              isLabelVisible: hasUpdate,
              child: const Icon(Icons.settings_outlined),
            ),
            selectedIcon: Badge(
              isLabelVisible: hasUpdate,
              child: const Icon(Icons.settings),
            ),
            label: 'Pengaturan',
          ),
        ],
      ),
    );
  }
}
