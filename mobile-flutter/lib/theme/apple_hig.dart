import 'dart:async';
import 'dart:io';
import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import '../core/api_client.dart';

/// Unified Apple Human Interface Guidelines (iOS / macOS HIG) design system
/// matching AiraPay Admin Desktop (`hig.css`) with WCAG AA verified contrast.
class HigPalette {
  final Color canvas;
  final Color surface;
  final Color surfaceAlt;
  final Color border;
  final Color controlBorder;
  final Color separator;
  final Color ink;
  final Color muted;
  final Color subtle;
  final Color accent;
  final Color accentSolid;
  final Color accentTint;
  final Color green;
  final Color greenSolid;
  final Color greenTint;
  final Color orange;
  final Color orangeSolid;
  final Color orangeTint;
  final Color red;
  final Color redSolid;
  final Color redTint;
  final Color pill;

  const HigPalette({
    required this.canvas,
    required this.surface,
    required this.surfaceAlt,
    required this.border,
    required this.controlBorder,
    required this.separator,
    required this.ink,
    required this.muted,
    required this.subtle,
    required this.accent,
    required this.accentSolid,
    required this.accentTint,
    required this.green,
    required this.greenSolid,
    required this.greenTint,
    required this.orange,
    required this.orangeSolid,
    required this.orangeTint,
    required this.red,
    required this.redSolid,
    required this.redTint,
    required this.pill,
  });

  static const light = HigPalette(
    canvas: Color(0xFFF2F2F7),
    surface: Color(0xFFFFFFFF),
    surfaceAlt: Color(0xFFF9F9FB),
    border: Color(0x1F000000),
    controlBorder: Color(0xFF8E8E93),
    separator: Color(0x14000000),
    ink: Color(0xFF1D1D1F),
    muted: Color(0xFF59595E),
    subtle: Color(0xFF636368),
    accent: Color(0xFF0062C4),
    accentSolid: Color(0xFF0062C4),
    accentTint: Color(0x1A0071E3),
    green: Color(0xFF167934),
    greenSolid: Color(0xFF167934),
    greenTint: Color(0x1F34C759),
    orange: Color(0xFFA65100),
    orangeSolid: Color(0xFFA65100),
    orangeTint: Color(0x1FFF9500),
    red: Color(0xFFC5221F),
    redSolid: Color(0xFFC5221F),
    redTint: Color(0x1FFF3B30),
    pill: Color(0x14000000),
  );

  static const dark = HigPalette(
    canvas: Color(0xFF000000),
    surface: Color(0xFF1C1C1E),
    surfaceAlt: Color(0xFF2C2C2E),
    border: Color(0x24FFFFFF),
    controlBorder: Color(0xFF6E6E73),
    separator: Color(0x1AFFFFFF),
    ink: Color(0xFFF5F5F7),
    muted: Color(0xFFAEAEB2),
    subtle: Color(0xFF98989D),
    accent: Color(0xFF409CFF),
    accentSolid: Color(0xFF0066CC),
    accentTint: Color(0x2E0A84FF),
    green: Color(0xFF30D158),
    greenSolid: Color(0xFF167934),
    greenTint: Color(0x2E30D158),
    orange: Color(0xFFFF9F0A),
    orangeSolid: Color(0xFFA65100),
    orangeTint: Color(0x2EFF9F0A),
    red: Color(0xFFFF6961),
    redSolid: Color(0xFFC5221F),
    redTint: Color(0x2EFF453A),
    pill: Color(0x1AFFFFFF),
  );

  static HigPalette of(BuildContext context) {
    return Theme.of(context).brightness == Brightness.dark ? dark : light;
  }
}

ThemeData buildAppleHigTheme(Brightness brightness) {
  final p = brightness == Brightness.dark ? HigPalette.dark : HigPalette.light;
  final scheme = ColorScheme.fromSeed(
    seedColor: p.accent,
    brightness: brightness,
    primary: p.accent,
    surface: p.surface,
    error: p.red,
  );

  return ThemeData(
    useMaterial3: true,
    brightness: brightness,
    colorScheme: scheme,
    scaffoldBackgroundColor: p.canvas,
    dividerColor: p.separator,
    appBarTheme: AppBarTheme(
      backgroundColor: p.canvas,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      scrolledUnderElevation: 0,
      centerTitle: false,
      foregroundColor: p.ink,
      titleTextStyle: TextStyle(
        color: p.ink,
        fontSize: 22,
        fontWeight: FontWeight.w700,
        letterSpacing: -0.4,
      ),
    ),
    cardTheme: CardThemeData(
      color: p.surface,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      margin: EdgeInsets.zero,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: BorderSide(color: p.border, width: 0.75),
      ),
    ),
    bottomSheetTheme: BottomSheetThemeData(
      backgroundColor: p.surface,
      surfaceTintColor: Colors.transparent,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(16)),
      ),
    ),
    dialogTheme: DialogThemeData(
      backgroundColor: p.surface,
      surfaceTintColor: Colors.transparent,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        backgroundColor: p.accentSolid,
        foregroundColor: Colors.white,
        elevation: 0,
        minimumSize: const Size(0, 48),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
        textStyle: const TextStyle(
          fontSize: 15,
          fontWeight: FontWeight.w600,
          letterSpacing: -0.2,
        ),
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        foregroundColor: p.ink,
        side: BorderSide(color: p.controlBorder, width: 1),
        minimumSize: const Size(0, 46),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
        textStyle: const TextStyle(
          fontSize: 14.5,
          fontWeight: FontWeight.w600,
          letterSpacing: -0.15,
        ),
      ),
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: p.surfaceAlt,
      contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 14),
      border: OutlineInputBorder(
        borderRadius: BorderRadius.circular(12),
        borderSide: BorderSide(color: p.controlBorder),
      ),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(12),
        borderSide: BorderSide(color: p.controlBorder),
      ),
      focusedBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(12),
        borderSide: BorderSide(color: p.accent, width: 1.5),
      ),
    ),
    snackBarTheme: SnackBarThemeData(
      behavior: SnackBarBehavior.floating,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
    ),
  );
}

class HigCard extends StatelessWidget {
  final Widget child;
  final EdgeInsetsGeometry padding;
  final Color? color;
  final Color? borderColor;

  const HigCard({
    super.key,
    required this.child,
    this.padding = const EdgeInsets.all(18),
    this.color,
    this.borderColor,
  });

  @override
  Widget build(BuildContext context) {
    final p = HigPalette.of(context);
    return Container(
      decoration: BoxDecoration(
        color: color ?? p.surface,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: borderColor ?? p.border, width: 0.75),
      ),
      padding: padding,
      child: child,
    );
  }
}

class HigSectionHeader extends StatelessWidget {
  final String title;
  const HigSectionHeader(this.title, {super.key});

  @override
  Widget build(BuildContext context) {
    final p = HigPalette.of(context);
    return Padding(
      padding: const EdgeInsets.fromLTRB(6, 0, 6, 8),
      child: Text(
        title.toUpperCase(),
        style: TextStyle(
          fontSize: 11.5,
          fontWeight: FontWeight.w600,
          letterSpacing: 0.6,
          color: p.muted,
        ),
      ),
    );
  }
}

class HigGroupedSection extends StatelessWidget {
  final List<Widget> children;
  final double dividerIndent;
  const HigGroupedSection({super.key, required this.children, this.dividerIndent = 56});

  @override
  Widget build(BuildContext context) {
    final p = HigPalette.of(context);
    final items = <Widget>[];
    for (var i = 0; i < children.length; i++) {
      items.add(children[i]);
      if (i < children.length - 1) {
        items.add(
          Divider(height: 0.75, thickness: 0.75, indent: dividerIndent, color: p.separator),
        );
      }
    }
    return Container(
      decoration: BoxDecoration(
        color: p.surface,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: p.border, width: 0.75),
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(children: items),
    );
  }
}

class HigIconBadge extends StatelessWidget {
  final IconData icon;
  final Color color;
  final double size;

  const HigIconBadge({
    super.key,
    required this.icon,
    required this.color,
    this.size = 30,
  });

  @override
  Widget build(BuildContext context) {
    final fg = color.computeLuminance() > 0.35 ? const Color(0xFF1D1D1F) : Colors.white;
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        color: color,
        borderRadius: BorderRadius.circular(8),
      ),
      alignment: Alignment.center,
      child: Icon(icon, color: fg, size: size * 0.56),
    );
  }
}

class HigPillBadge extends StatelessWidget {
  final String label;
  final Color color;
  final Color background;
  final bool showDot;

  const HigPillBadge({
    super.key,
    required this.label,
    required this.color,
    required this.background,
    this.showDot = false,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration: BoxDecoration(
        color: background,
        borderRadius: BorderRadius.circular(999),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (showDot) ...[
            Container(
              width: 6,
              height: 6,
              decoration: BoxDecoration(color: color, shape: BoxShape.circle),
            ),
            const SizedBox(width: 6),
          ],
          Text(
            label,
            style: TextStyle(
              fontSize: 11.5,
              fontWeight: FontWeight.w600,
              color: color,
              letterSpacing: -0.1,
            ),
          ),
        ],
      ),
    );
  }
}

class HigSegmentedControl<T> extends StatelessWidget {
  final T value;
  final List<({T value, String label})> options;
  final ValueChanged<T> onChanged;
  final bool enabled;

  const HigSegmentedControl({
    super.key,
    required this.value,
    required this.options,
    required this.onChanged,
    this.enabled = true,
  });

  @override
  Widget build(BuildContext context) {
    final p = HigPalette.of(context);
    return Opacity(
      opacity: enabled ? 1.0 : 0.5,
      child: Container(
        padding: const EdgeInsets.all(3),
        decoration: BoxDecoration(
          color: p.pill,
          borderRadius: BorderRadius.circular(10),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            for (var i = 0; i < options.length; i++) ...[
              if (i > 0) const SizedBox(width: 2),
              Semantics(
                button: true,
                enabled: enabled,
                selected: options[i].value == value,
                child: Material(
                  color: Colors.transparent,
                  child: InkWell(
                    borderRadius: BorderRadius.circular(8),
                    onTap: enabled ? () => onChanged(options[i].value) : null,
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(minHeight: 38),
                      child: AnimatedContainer(
                        duration: const Duration(milliseconds: 160),
                        curve: Curves.easeOut,
                        alignment: Alignment.center,
                        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                        decoration: BoxDecoration(
                          color: options[i].value == value ? p.surface : Colors.transparent,
                          borderRadius: BorderRadius.circular(8),
                          boxShadow: options[i].value == value
                              ? [
                                  BoxShadow(
                                    color: Colors.black.withValues(alpha: 0.08),
                                    blurRadius: 4,
                                    offset: const Offset(0, 1),
                                  ),
                                ]
                              : null,
                        ),
                        child: Text(
                          options[i].label,
                          style: TextStyle(
                            fontSize: 12.5,
                            fontWeight:
                                options[i].value == value ? FontWeight.w600 : FontWeight.w500,
                            color: options[i].value == value ? p.ink : p.muted,
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class HigFrostedBar extends StatelessWidget {
  final Widget child;
  const HigFrostedBar({super.key, required this.child});

  @override
  Widget build(BuildContext context) {
    final p = HigPalette.of(context);
    return Container(
      decoration: BoxDecoration(
        color: p.surface,
        border: Border(top: BorderSide(color: p.separator, width: 0.75)),
      ),
      child: SafeArea(top: false, child: child),
    );
  }
}

({String label, bool isGood, bool isWarn, bool isBad}) formatAttendanceStatus(String raw) {
  switch (raw.toUpperCase()) {
    case 'COMPLETED':
      return (label: 'Tepat Waktu', isGood: true, isWarn: false, isBad: false);
    case 'LATE_COMPLETED':
      return (label: 'Terlambat', isGood: false, isWarn: true, isBad: false);
    case 'CHECKED_IN':
      return (label: 'Sedang Bekerja', isGood: false, isWarn: false, isBad: false);
    case 'EXCEPTION':
      return (label: 'Perlu Tinjauan', isGood: false, isWarn: false, isBad: true);
    case 'ABSENT':
      return (label: 'Tidak Hadir', isGood: false, isWarn: false, isBad: true);
    default:
      return (label: 'Tidak Diketahui', isGood: false, isWarn: false, isBad: false);
  }
}

/// Strips redundant schedule suffixes like "(08:00 - 17:00)" or "— ..." from shift names
/// so the shift hours are never displayed multiple times on the same screen.
String cleanShiftName(String? raw) {
  final base = (raw ?? '').split('—').first.trim();
  final stripped = base
      .replaceAll(RegExp(r'\s*\(\s*\d{1,2}[:.]\d{2}\s*[-–]\s*\d{1,2}[:.]\d{2}\s*\)\s*$'), '')
      .trim();
  return stripped.isNotEmpty ? stripped : 'Shift';
}

/// Extracts only HH:mm clock time from API values such as "16 Dec 2026, 10:25",
/// "10:25", or ISO timestamps so today's check-in/out tiles never repeat the date.
String extractClockTime(dynamic raw) {
  if (raw == null) return '--:--';
  final s = raw.toString().trim();
  if (s.isEmpty || s == '--' || s == '--:--') return '--:--';
  final parsedIso = DateTime.tryParse(s);
  if (parsedIso != null) {
    final local = parsedIso.toLocal();
    final hh = local.hour.toString().padLeft(2, '0');
    final mm = local.minute.toString().padLeft(2, '0');
    return '$hh:$mm';
  }
  final match = RegExp(r'(\d{1,2}:\d{2})(?::\d{2})?').firstMatch(s);
  if (match != null) {
    final parts = match.group(1)!.split(':');
    return '${parts[0].padLeft(2, '0')}:${parts[1]}';
  }
  return s;
}

String formatLateDuration(int minutes) {
  if (minutes <= 0) return '0m';
  if (minutes < 60) return '${minutes}m';
  final h = minutes ~/ 60;
  final m = minutes % 60;
  return m == 0 ? '${h}j' : '${h}j ${m}m';
}

String formatShortIndoDate(String? isoDate) {
  if (isoDate == null || isoDate.trim().isEmpty) return '--';
  final m = RegExp(r'^(\d{4})-(\d{2})-(\d{2})').firstMatch(isoDate.trim());
  if (m == null) return isoDate.trim();
  const months = [
    '',
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'Mei',
    'Jun',
    'Jul',
    'Agu',
    'Sep',
    'Okt',
    'Nov',
    'Des',
  ];
  final year = m.group(1)!;
  final monthIdx = int.tryParse(m.group(2)!) ?? 0;
  final day = int.tryParse(m.group(3)!) ?? 0;
  if (monthIdx < 1 || monthIdx > 12 || day < 1) return isoDate.trim();
  return '$day ${months[monthIdx]} $year';
}

String formatVersionTag(String? raw) {
  final clean = (raw ?? '').trim().replaceFirst(RegExp(r'^[vV]+'), '');
  return clean.isEmpty ? '' : 'v$clean';
}

String formatDistanceLabel(int meters) {
  if (meters >= 1000) {
    final km = (meters / 1000).toStringAsFixed(1).replaceAll('.', ',');
    return '$km km';
  }
  return '${meters}m';
}

String formatScannerErrorCode(String codeName) {
  switch (codeName) {
    case 'permissionDenied':
      return 'Izin kamera ditolak. Aktifkan izin kamera di pengaturan perangkat.';
    case 'unsupported':
      return 'Kamera tidak didukung pada perangkat ini.';
    case 'controllerAlreadyInitialized':
    case 'controllerUninitialized':
      return 'Kamera sedang dimuat ulang. Ketuk Coba Lagi.';
    default:
      return 'Kamera gagal dibuka. Ketuk Coba Lagi atau masukkan kode secara manual.';
  }
}

String friendlyErrorMessage(Object error, {String fallback = 'Terjadi kendala. Silakan coba lagi.'}) {
  if (error is ApiException) {
    final msg = error.message.trim();
    if (msg.isNotEmpty) return msg;
  }
  if (error is TimeoutException) {
    return 'Koneksi ke server kehabisan waktu. Coba lagi saat sinyal stabil.';
  }
  if (error is SocketException) {
    return 'Tidak ada koneksi internet. Periksa Wi-Fi atau data seluler Anda.';
  }
  if (error is PlatformException) {
    final msg = (error.message ?? '').trim();
    if (msg.isNotEmpty && !msg.contains('[')) return msg;
    return fallback;
  }
  final raw = error.toString().trim();
  if (raw.isEmpty ||
      raw.startsWith('Instance of') ||
      raw.startsWith('FormatException') ||
      raw.startsWith('TypeError') ||
      raw.startsWith('PlatformException') ||
      raw.startsWith('SocketException') ||
      raw.startsWith('ClientException')) {
    return fallback;
  }
  return raw.replaceFirst(RegExp(r'^(Exception|ApiException):\s*'), '');
}

String cleanReleaseNotes(String raw) {
  return raw
      .replaceAll(RegExp(r'^#{1,6}\s*', multiLine: true), '')
      .replaceAll('**', '')
      .replaceAll('`', '')
      .trim();
}
