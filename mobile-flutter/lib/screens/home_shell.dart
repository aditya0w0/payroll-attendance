import 'package:material_ui/material_ui.dart';
import '../services/auth_service.dart';
import '../services/attendance_service.dart';
import '../services/update_service.dart';
import '../theme/apple_hig.dart';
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
    if (_index == 1) return;
    setState(() {
      _scanSession++;
      _index = 1;
    });
  }

  void _openSettings() {
    if (_index == 3) return;
    setState(() => _index = 3);
  }

  void _handleScanCompleted() {
    setState(() {
      _dashboardVersion++;
      _index = 0;
    });
  }

  String get _title {
    switch (_index) {
      case 0:
        return 'Beranda';
      case 1:
        return 'Pindai QR';
      case 2:
        return 'Riwayat';
      default:
        return 'Pengaturan';
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = HigPalette.of(context);
    final hasUpdate = _updateInfo?.hasUpdate == true;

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
      body = HistoryScreen(
        key: ValueKey('hist_$_dashboardVersion'),
        attendance: widget.attendance,
      );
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

    return Scaffold(
      appBar: AppBar(
        titleSpacing: 20,
        title: Row(
          children: [
            Container(
              width: 28,
              height: 28,
              decoration: BoxDecoration(
                color: p.accentSolid,
                borderRadius: BorderRadius.circular(8),
              ),
              alignment: Alignment.center,
              child: const Icon(Icons.shield_rounded, color: Colors.white, size: 16),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Text(
                _title,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
            ),
          ],
        ),
      ),
      body: body,
      bottomNavigationBar: HigFrostedBar(
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 60),
          child: Row(
            children: [
              _TabItem(
                icon: Icons.house_outlined,
                activeIcon: Icons.house_rounded,
                label: 'Beranda',
                active: _index == 0,
                onTap: () => setState(() => _index = 0),
              ),
              _TabItem(
                icon: Icons.qr_code_scanner_rounded,
                activeIcon: Icons.qr_code_scanner_rounded,
                label: 'Pindai',
                active: _index == 1,
                onTap: _openScanner,
              ),
              _TabItem(
                icon: Icons.receipt_long_outlined,
                activeIcon: Icons.receipt_long_rounded,
                label: 'Riwayat',
                active: _index == 2,
                onTap: () => setState(() => _index = 2),
              ),
              _TabItem(
                icon: Icons.tune_outlined,
                activeIcon: Icons.tune_rounded,
                label: 'Pengaturan',
                active: _index == 3,
                showDot: hasUpdate,
                onTap: () => setState(() => _index = 3),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _TabItem extends StatelessWidget {
  final IconData icon;
  final IconData activeIcon;
  final String label;
  final bool active;
  final bool showDot;
  final VoidCallback onTap;

  const _TabItem({
    required this.icon,
    required this.activeIcon,
    required this.label,
    required this.active,
    this.showDot = false,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final p = HigPalette.of(context);
    final color = active ? p.accent : p.subtle;
    return Expanded(
      child: Semantics(
        button: true,
        selected: active,
        label: showDot ? '$label, pembaruan tersedia' : label,
        child: Material(
          color: Colors.transparent,
          child: InkWell(
            onTap: onTap,
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 8, horizontal: 4),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Stack(
                    clipBehavior: Clip.none,
                    children: [
                      Icon(active ? activeIcon : icon, size: 23, color: color),
                      if (showDot)
                        Positioned(
                          right: -4,
                          top: -2,
                          child: Container(
                            width: 8,
                            height: 8,
                            decoration: BoxDecoration(
                              color: p.redSolid,
                              shape: BoxShape.circle,
                            ),
                          ),
                        ),
                    ],
                  ),
                  const SizedBox(height: 3),
                  Text(
                    label,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      fontSize: 11,
                      fontWeight: active ? FontWeight.w600 : FontWeight.w500,
                      color: color,
                      letterSpacing: -0.1,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
