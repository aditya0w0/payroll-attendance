import 'dart:ui';
import 'package:flutter/material.dart';

/// Unified Apple Human Interface Guidelines (iOS / macOS HIG) design system
/// matching AiraPay Admin Desktop (`hig.css`).
class HigPalette {
  final Color canvas;
  final Color surface;
  final Color surfaceAlt;
  final Color border;
  final Color separator;
  final Color ink;
  final Color muted;
  final Color subtle;
  final Color accent;
  final Color accentTint;
  final Color green;
  final Color greenTint;
  final Color orange;
  final Color orangeTint;
  final Color red;
  final Color redTint;
  final Color pill;

  const HigPalette({
    required this.canvas,
    required this.surface,
    required this.surfaceAlt,
    required this.border,
    required this.separator,
    required this.ink,
    required this.muted,
    required this.subtle,
    required this.accent,
    required this.accentTint,
    required this.green,
    required this.greenTint,
    required this.orange,
    required this.orangeTint,
    required this.red,
    required this.redTint,
    required this.pill,
  });

  static const light = HigPalette(
    canvas: Color(0xFFF2F2F7),
    surface: Color(0xFFFFFFFF),
    surfaceAlt: Color(0xFFF9F9FB),
    border: Color(0x17000000),
    separator: Color(0x14000000),
    ink: Color(0xFF1D1D1F),
    muted: Color(0xFF6E6E73),
    subtle: Color(0xFF8E8E93),
    accent: Color(0xFF0071E3),
    accentTint: Color(0x1A0071E3),
    green: Color(0xFF28A745),
    greenTint: Color(0x1F34C759),
    orange: Color(0xFFD97706),
    orangeTint: Color(0x1FFF9500),
    red: Color(0xFFD92D20),
    redTint: Color(0x1FFF3B30),
    pill: Color(0x12000000),
  );

  static const dark = HigPalette(
    canvas: Color(0xFF000000),
    surface: Color(0xFF1C1C1E),
    surfaceAlt: Color(0xFF2C2C2E),
    border: Color(0x1FFFFFFF),
    separator: Color(0x1AFFFFFF),
    ink: Color(0xFFF5F5F7),
    muted: Color(0xFFA1A1A6),
    subtle: Color(0xFF636366),
    accent: Color(0xFF0A84FF),
    accentTint: Color(0x290A84FF),
    green: Color(0xFF30D158),
    greenTint: Color(0x2930D158),
    orange: Color(0xFFFF9F0A),
    orangeTint: Color(0x29FF9F0A),
    red: Color(0xFFFF453A),
    redTint: Color(0x29FF453A),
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
        borderRadius: BorderRadius.circular(18),
        side: BorderSide(color: p.border, width: 0.75),
      ),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        backgroundColor: p.accent,
        foregroundColor: Colors.white,
        elevation: 0,
        minimumSize: const Size(0, 48),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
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
        side: BorderSide(color: p.border, width: 1),
        minimumSize: const Size(0, 46),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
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
        borderRadius: BorderRadius.circular(13),
        borderSide: BorderSide(color: p.border),
      ),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(13),
        borderSide: BorderSide(color: p.border),
      ),
      focusedBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(13),
        borderSide: BorderSide(color: p.accent, width: 1.5),
      ),
    ),
    snackBarTheme: SnackBarThemeData(
      behavior: SnackBarBehavior.floating,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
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
        borderRadius: BorderRadius.circular(18),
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
  const HigGroupedSection({super.key, required this.children});

  @override
  Widget build(BuildContext context) {
    final p = HigPalette.of(context);
    final items = <Widget>[];
    for (var i = 0; i < children.length; i++) {
      items.add(children[i]);
      if (i < children.length - 1) {
        items.add(
          Divider(height: 0.75, thickness: 0.75, indent: 56, color: p.separator),
        );
      }
    }
    return Container(
      decoration: BoxDecoration(
        color: p.surface,
        borderRadius: BorderRadius.circular(18),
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
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        color: color,
        borderRadius: BorderRadius.circular(8),
      ),
      alignment: Alignment.center,
      child: Icon(icon, color: Colors.white, size: size * 0.56),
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

  const HigSegmentedControl({
    super.key,
    required this.value,
    required this.options,
    required this.onChanged,
  });

  @override
  Widget build(BuildContext context) {
    final p = HigPalette.of(context);
    return Container(
      padding: const EdgeInsets.all(3),
      decoration: BoxDecoration(
        color: p.pill,
        borderRadius: BorderRadius.circular(10),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: options.map((opt) {
          final selected = opt.value == value;
          return GestureDetector(
            onTap: () => onChanged(opt.value),
            child: AnimatedContainer(
              duration: const Duration(milliseconds: 160),
              curve: Curves.easeOut,
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
              decoration: BoxDecoration(
                color: selected ? p.surface : Colors.transparent,
                borderRadius: BorderRadius.circular(8),
                boxShadow: selected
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
                opt.label,
                style: TextStyle(
                  fontSize: 12.5,
                  fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
                  color: selected ? p.ink : p.muted,
                ),
              ),
            ),
          );
        }).toList(),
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
    final isDark = Theme.of(context).brightness == Brightness.dark;
    return ClipRect(
      child: BackdropFilter(
        filter: ImageFilter.blur(sigmaX: 20, sigmaY: 20),
        child: Container(
          decoration: BoxDecoration(
            color: (isDark ? const Color(0xCC1C1C1E) : const Color(0xD9FFFFFF)),
            border: Border(top: BorderSide(color: p.separator, width: 0.75)),
          ),
          child: SafeArea(top: false, child: child),
        ),
      ),
    );
  }
}

({String label, bool isGood, bool isWarn, bool isBad}) formatAttendanceStatus(String raw) {
  switch (raw.toUpperCase()) {
    case 'COMPLETED':
      return (label: 'Selesai · Tepat Waktu', isGood: true, isWarn: false, isBad: false);
    case 'LATE_COMPLETED':
      return (label: 'Selesai · Terlambat', isGood: false, isWarn: true, isBad: false);
    case 'CHECKED_IN':
      return (label: 'Sedang Bekerja', isGood: false, isWarn: false, isBad: false);
    case 'EXCEPTION':
      return (label: 'Perlu Tinjauan', isGood: false, isWarn: false, isBad: true);
    case 'ABSENT':
      return (label: 'Tidak Hadir', isGood: false, isWarn: false, isBad: true);
    default:
      return (label: raw, isGood: false, isWarn: false, isBad: false);
  }
}
