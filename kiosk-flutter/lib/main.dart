import 'dart:async';
import 'dart:convert';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;
import 'package:mobile_scanner/mobile_scanner.dart';
import 'package:qr_flutter/qr_flutter.dart';
import 'package:wakelock_plus/wakelock_plus.dart';

import 'kiosk_parser.dart';

void main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await SystemChrome.setPreferredOrientations(const [
    DeviceOrientation.landscapeLeft,
    DeviceOrientation.landscapeRight,
    DeviceOrientation.portraitUp,
    DeviceOrientation.portraitDown,
  ]);
  runApp(const AiraPayKioskApp());
}

class AiraPayKioskApp extends StatelessWidget {
  const AiraPayKioskApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'AiraPay QR Kiosk',
      debugShowCheckedModeBanner: false,
      theme: ThemeData.dark(useMaterial3: true).copyWith(
        scaffoldBackgroundColor: const Color(0xFF0A0A0C),
        colorScheme: const ColorScheme.dark(
          primary: Color(0xFF0A84FF),
          secondary: Color(0xFF30D158),
          surface: Color(0xFF16161A),
        ),
      ),
      home: const KioskRootScreen(),
    );
  }
}

class KioskRootScreen extends StatefulWidget {
  const KioskRootScreen({super.key});

  @override
  State<KioskRootScreen> createState() => _KioskRootScreenState();
}

class _KioskRootScreenState extends State<KioskRootScreen> {
  static const _storage = FlutterSecureStorage();
  static const _keyToken = 'airapay_kiosk_token_v1';
  static const _keyServer = 'airapay_kiosk_server_v1';

  String? _token;
  String _serverUrl = kDefaultKioskServerUrl;
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _loadSavedPairing();
  }

  Future<void> _loadSavedPairing() async {
    try {
      final token = await _storage.read(key: _keyToken);
      final server = await _storage.read(key: _keyServer);
      if (mounted) {
        setState(() {
          _token = (token != null && token.trim().isNotEmpty) ? token.trim() : null;
          if (server != null && server.trim().isNotEmpty) {
            _serverUrl = server.trim();
          }
          _loading = false;
        });
      }
    } catch (_) {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _savePairing(KioskPairingInput input) async {
    await _storage.write(key: _keyToken, value: input.token);
    await _storage.write(key: _keyServer, value: input.serverUrl);
    if (mounted) {
      setState(() {
        _token = input.token;
        _serverUrl = input.serverUrl;
      });
    }
  }

  Future<void> _clearPairing() async {
    await _storage.delete(key: _keyToken);
    if (mounted) {
      setState(() => _token = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) {
      return const Scaffold(
        body: Center(child: CircularProgressIndicator()),
      );
    }
    if (_token == null) {
      return KioskPairingScreen(
        initialServerUrl: _serverUrl,
        onPaired: _savePairing,
      );
    }
    return GiantQrDisplayScreen(
      serverUrl: _serverUrl,
      kioskToken: _token!,
      onUnpair: _clearPairing,
    );
  }
}

class KioskPairingScreen extends StatefulWidget {
  final String initialServerUrl;
  final Future<void> Function(KioskPairingInput input) onPaired;

  const KioskPairingScreen({
    super.key,
    required this.initialServerUrl,
    required this.onPaired,
  });

  @override
  State<KioskPairingScreen> createState() => _KioskPairingScreenState();
}

class _KioskPairingScreenState extends State<KioskPairingScreen> {
  final _tokenCtrl = TextEditingController();
  late final TextEditingController _serverCtrl;
  String? _error;
  bool _scanning = false;
  bool _submitting = false;

  @override
  void initState() {
    super.initState();
    _serverCtrl = TextEditingController(text: widget.initialServerUrl);
    SystemChrome.setEnabledSystemUIMode(SystemUiMode.edgeToEdge);
    WakelockPlus.disable().catchError((_) {});
  }

  @override
  void dispose() {
    _tokenCtrl.dispose();
    _serverCtrl.dispose();
    super.dispose();
  }

  Future<void> _submitRaw(String raw) async {
    if (_submitting) return;
    final parsed = parseKioskPairingInput(
      raw,
      fallbackServerUrl: _serverCtrl.text.trim().isNotEmpty
          ? _serverCtrl.text.trim()
          : kDefaultKioskServerUrl,
    );
    if (parsed == null) {
      setState(() {
        _error = 'Token atau QR Kiosk tidak valid. Buat token dari menu Terminal QR di AiraPay Admin.';
      });
      return;
    }

    setState(() {
      _submitting = true;
      _error = null;
    });

    try {
      final res = await http
          .get(
            Uri.parse('${parsed.serverUrl}/api/kiosk/qr'),
            headers: {'x-kiosk-token': parsed.token},
          )
          .timeout(const Duration(seconds: 10));
      if (res.statusCode < 200 || res.statusCode >= 300) {
        final body = jsonDecode(res.body);
        final msg = (body is Map && body['error'] != null)
            ? body['error'].toString()
            : 'Token ditolak server (HTTP ${res.statusCode}).';
        if (mounted) {
          setState(() {
            _error = msg;
            _scanning = false;
          });
        }
        return;
      }
      await widget.onPaired(parsed);
    } catch (e) {
      if (mounted) {
        setState(() {
          _error = 'Gagal terhubung ke server: $e';
          _scanning = false;
        });
      }
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_scanning) {
      return Scaffold(
        appBar: AppBar(
          title: const Text('Pindai QR Pairing Kiosk'),
          backgroundColor: Colors.black,
        ),
        body: Stack(
          children: [
            MobileScanner(
              onDetect: (capture) {
                for (final barcode in capture.barcodes) {
                  final raw = barcode.rawValue;
                  if (raw != null && raw.trim().isNotEmpty) {
                    _submitRaw(raw);
                    break;
                  }
                }
              },
            ),
            Align(
              alignment: Alignment.bottomCenter,
              child: Container(
                margin: const EdgeInsets.all(24),
                padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 14),
                decoration: BoxDecoration(
                  color: Colors.black.withValues(alpha: 0.78),
                  borderRadius: BorderRadius.circular(16),
                ),
                child: const Text(
                  'Arahkan kamera ke QR Pairing Display di AiraPay Admin Desktop.',
                  textAlign: TextAlign.center,
                  style: TextStyle(fontSize: 14, color: Colors.white),
                ),
              ),
            ),
          ],
        ),
      );
    }

    return Scaffold(
      body: Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(28),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 480),
            child: Container(
              padding: const EdgeInsets.all(28),
              decoration: BoxDecoration(
                color: const Color(0xFF16161A),
                borderRadius: BorderRadius.circular(28),
                border: Border.all(color: Colors.white.withValues(alpha: 0.1)),
              ),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Center(
                    child: Container(
                      width: 64,
                      height: 64,
                      decoration: BoxDecoration(
                        color: const Color(0xFF0A84FF),
                        borderRadius: BorderRadius.circular(18),
                      ),
                      child: const Icon(Icons.qr_code_2_rounded, size: 36, color: Colors.white),
                    ),
                  ),
                  const SizedBox(height: 18),
                  const Text(
                    'AiraPay QR Kiosk',
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 26, fontWeight: FontWeight.w800),
                  ),
                  const SizedBox(height: 8),
                  Text(
                    'Aplikasi layar QR khusus tablet & monitor kantor. Hubungkan dengan memindai QR Pairing atau tempel Token Display dari AiraPay Admin.',
                    textAlign: TextAlign.center,
                    style: TextStyle(
                      fontSize: 14,
                      color: Colors.white.withValues(alpha: 0.68),
                      height: 1.45,
                    ),
                  ),
                  const SizedBox(height: 24),
                  SizedBox(
                    height: 52,
                    child: FilledButton.icon(
                      onPressed: _submitting ? null : () => setState(() => _scanning = true),
                      icon: const Icon(Icons.qr_code_scanner_rounded),
                      label: const Text(
                        'Pindai QR Pairing dari Admin',
                        style: TextStyle(fontSize: 15, fontWeight: FontWeight.w700),
                      ),
                    ),
                  ),
                  const SizedBox(height: 18),
                  Row(
                    children: [
                      Expanded(child: Divider(color: Colors.white.withValues(alpha: 0.12))),
                      Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 12),
                        child: Text(
                          'atau tempel token manual',
                          style: TextStyle(fontSize: 12, color: Colors.white.withValues(alpha: 0.45)),
                        ),
                      ),
                      Expanded(child: Divider(color: Colors.white.withValues(alpha: 0.12))),
                    ],
                  ),
                  const SizedBox(height: 16),
                  TextField(
                    controller: _tokenCtrl,
                    decoration: InputDecoration(
                      labelText: 'Token Display (ksk_...)',
                      filled: true,
                      fillColor: Colors.black.withValues(alpha: 0.35),
                      border: OutlineInputBorder(borderRadius: BorderRadius.circular(14)),
                    ),
                    style: const TextStyle(fontFamily: 'monospace', fontSize: 13.5),
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: _serverCtrl,
                    decoration: InputDecoration(
                      labelText: 'URL Server',
                      filled: true,
                      fillColor: Colors.black.withValues(alpha: 0.35),
                      border: OutlineInputBorder(borderRadius: BorderRadius.circular(14)),
                    ),
                    style: const TextStyle(fontSize: 13),
                  ),
                  if (_error != null) ...[
                    const SizedBox(height: 14),
                    Container(
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: Colors.red.withValues(alpha: 0.16),
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: Colors.red.withValues(alpha: 0.4)),
                      ),
                      child: Text(
                        _error!,
                        style: const TextStyle(fontSize: 13, color: Color(0xFFFF8A80)),
                      ),
                    ),
                  ],
                  const SizedBox(height: 16),
                  SizedBox(
                    height: 48,
                    child: OutlinedButton(
                      onPressed: _submitting ? null : () => _submitRaw(_tokenCtrl.text),
                      child: _submitting
                          ? const SizedBox(
                              width: 20,
                              height: 20,
                              child: CircularProgressIndicator(strokeWidth: 2),
                            )
                          : const Text('Hubungkan Layar'),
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

class GiantQrDisplayScreen extends StatefulWidget {
  final String serverUrl;
  final String kioskToken;
  final Future<void> Function() onUnpair;

  const GiantQrDisplayScreen({
    super.key,
    required this.serverUrl,
    required this.kioskToken,
    required this.onUnpair,
  });

  @override
  State<GiantQrDisplayScreen> createState() => _GiantQrDisplayScreenState();
}

class _GiantQrDisplayScreenState extends State<GiantQrDisplayScreen> {
  final http.Client _client = http.Client();
  Timer? _tickTimer;

  String? _qrToken;
  DateTime? _expiresAt;
  int _totalTtl = 15;
  int _secondsLeft = 15;
  Duration _clockOffset = Duration.zero;
  String _workspaceLabel = 'AiraPay QR Kiosk';
  String _displayLabel = '';
  String _timezone = 'Asia/Jakarta';
  String _clockText = '--:--:--';
  String? _error;
  bool _revoked = false;
  bool _fetching = false;
  DateTime _lastPollAt = DateTime.fromMillisecondsSinceEpoch(0);

  @override
  void initState() {
    super.initState();
    SystemChrome.setEnabledSystemUIMode(SystemUiMode.immersiveSticky);
    WakelockPlus.enable().catchError((_) {});
    _fetchQr();
    _tickTimer = Timer.periodic(const Duration(seconds: 1), (_) => _onTick());
  }

  @override
  void dispose() {
    _tickTimer?.cancel();
    _client.close();
    WakelockPlus.disable().catchError((_) {});
    super.dispose();
  }

  void _onTick() {
    final now = DateTime.now();
    final syncedNow = now.add(_clockOffset);
    final nextClock = formatClockHmS(syncedNow, _timezone);

    int nextRemaining = _secondsLeft;
    if (_expiresAt != null) {
      final diffMs = _expiresAt!.difference(syncedNow).inMilliseconds;
      nextRemaining = math.max(0, (diffMs / 1000).ceil());
    }

    if (mounted) {
      setState(() {
        _clockText = nextClock;
        _secondsLeft = nextRemaining;
      });
    }

    if (!_fetching && !_revoked) {
      final minGapSecs = _error != null
          ? 5
          : (_qrToken == null || nextRemaining == 0)
              ? 1
              : 3;
      if (now.difference(_lastPollAt).inSeconds >= minGapSecs) {
        _lastPollAt = now;
        _fetchQr();
      }
    }
  }

  Future<void> _fetchQr() async {
    if (_fetching) return;
    _fetching = true;
    try {
      final res = await _client
          .get(
            Uri.parse('${widget.serverUrl}/api/kiosk/qr'),
            headers: {
              'x-kiosk-token': widget.kioskToken,
              'Cache-Control': 'no-cache',
            },
          )
          .timeout(const Duration(seconds: 8));

      final decoded = jsonDecode(res.body);
      if (res.statusCode < 200 || res.statusCode >= 300) {
        final msg = (decoded is Map && decoded['error'] != null)
            ? decoded['error'].toString()
            : 'Server mengembalikan HTTP ${res.statusCode}';
        if (mounted) {
          setState(() {
            _error = msg;
            if (res.statusCode == 401) _revoked = true;
          });
        }
        return;
      }

      if (decoded is! Map<String, dynamic>) return;
      final token = decoded['token']?.toString();
      final issuedAt = DateTime.tryParse(decoded['issuedAt']?.toString() ?? '');
      final expiresAt = DateTime.tryParse(decoded['expiresAt']?.toString() ?? '');
      final serverTime = DateTime.tryParse(decoded['serverTime']?.toString() ?? '');

      if (serverTime != null) {
        _clockOffset = serverTime.difference(DateTime.now());
      }
      final ttl = (issuedAt != null && expiresAt != null)
          ? math.max(5, expiresAt.difference(issuedAt).inSeconds)
          : 15;
      final syncedNow = DateTime.now().add(_clockOffset);
      final remaining = expiresAt != null
          ? math.max(0, (expiresAt.difference(syncedNow).inMilliseconds / 1000).ceil())
          : ttl;

      if (mounted) {
        setState(() {
          _qrToken = token;
          _expiresAt = expiresAt;
          _totalTtl = ttl;
          _secondsLeft = remaining;
          _workspaceLabel = decoded['workspaceLabel']?.toString() ?? _workspaceLabel;
          _displayLabel = decoded['displayLabel']?.toString() ?? _displayLabel;
          _timezone = decoded['timezone']?.toString() ?? _timezone;
          _clockText = formatClockHmS(syncedNow, _timezone);
          _error = null;
          _revoked = false;
        });
      }
    } catch (_) {
      if (mounted) {
        setState(() {
          _error = 'Koneksi internet terputus. Menyambungkan ulang...';
        });
      }
    } finally {
      _fetching = false;
    }
  }

  Future<void> _confirmUnpair() async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Putuskan Display Kiosk?'),
        content: const Text(
          'Tablet ini akan berhenti menampilkan QR sampai dihubungkan kembali dengan Token Display baru.',
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Batal')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Putuskan')),
        ],
      ),
    );
    if (ok == true) {
      await widget.onUnpair();
    }
  }

  @override
  Widget build(BuildContext context) {
    final size = MediaQuery.sizeOf(context);
    final isLandscape = size.width > size.height;
    final qrBoxSize = isLandscape
        ? math.min(size.height * 0.84, math.min(size.width * 0.56, 760.0))
        : math.min(size.width * 0.86, math.min(size.height * 0.56, 680.0));
    final progress = (_secondsLeft / math.max(1, _totalTtl)).clamp(0.0, 1.0);

    final qrCard = Container(
      width: qrBoxSize,
      height: qrBoxSize,
      padding: EdgeInsets.all(math.max(18.0, qrBoxSize * 0.05)),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(32),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: 0.6),
            blurRadius: 48,
            offset: const Offset(0, 20),
          ),
        ],
      ),
      child: Stack(
        alignment: Alignment.center,
        children: [
          if (_qrToken != null && _qrToken!.isNotEmpty)
            QrImageView(
              data: _qrToken!,
              version: QrVersions.auto,
              errorCorrectionLevel: QrErrorCorrectLevel.H,
              backgroundColor: Colors.white,
              eyeStyle: const QrEyeStyle(
                eyeShape: QrEyeShape.square,
                color: Colors.black,
              ),
              dataModuleStyle: const QrDataModuleStyle(
                dataModuleShape: QrDataModuleShape.square,
                color: Colors.black,
              ),
            )
          else
            const CircularProgressIndicator(color: Color(0xFF0A84FF)),
          if (_error != null || (_qrToken != null && _secondsLeft == 0))
            Positioned.fill(
              child: Container(
                decoration: BoxDecoration(
                  color: Colors.black.withValues(alpha: 0.84),
                  borderRadius: BorderRadius.circular(20),
                ),
                padding: const EdgeInsets.all(24),
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Icon(
                      _revoked ? Icons.lock_outline_rounded : Icons.sync_rounded,
                      size: 44,
                      color: _revoked ? const Color(0xFFFF453A) : const Color(0xFF0A84FF),
                    ),
                    const SizedBox(height: 14),
                    Text(
                      _revoked
                          ? 'Display QR Dicabut'
                          : _error != null
                              ? 'Menyambungkan Ulang...'
                              : 'Memperbarui QR...',
                      textAlign: TextAlign.center,
                      style: const TextStyle(
                        fontSize: 22,
                        fontWeight: FontWeight.w700,
                        color: Colors.white,
                      ),
                    ),
                    const SizedBox(height: 8),
                    Text(
                      _error ?? 'Menyiapkan kode QR berikutnya.',
                      textAlign: TextAlign.center,
                      style: TextStyle(
                        fontSize: 15,
                        color: Colors.white.withValues(alpha: 0.75),
                      ),
                    ),
                    if (_revoked) ...[
                      const SizedBox(height: 18),
                      FilledButton(
                        onPressed: widget.onUnpair,
                        child: const Text('Hubungkan Token Baru'),
                      ),
                    ],
                  ],
                ),
              ),
            ),
        ],
      ),
    );

    final infoPanel = ConstrainedBox(
      constraints: const BoxConstraints(maxWidth: 440),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: isLandscape ? CrossAxisAlignment.start : CrossAxisAlignment.center,
        children: [
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
            decoration: BoxDecoration(
              color: const Color(0xFF0A84FF).withValues(alpha: 0.18),
              borderRadius: BorderRadius.circular(999),
              border: Border.all(color: const Color(0xFF0A84FF).withValues(alpha: 0.4)),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  width: 9,
                  height: 9,
                  decoration: BoxDecoration(
                    color: _error == null ? const Color(0xFF30D158) : const Color(0xFFFF9F0A),
                    shape: BoxShape.circle,
                  ),
                ),
                const SizedBox(width: 9),
                Flexible(
                  child: Text(
                    _workspaceLabel,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      fontSize: 15,
                      fontWeight: FontWeight.w700,
                      color: Color(0xFF64D2FF),
                    ),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 18),
          Text(
            'Pindai untuk Presensi',
            textAlign: isLandscape ? TextAlign.left : TextAlign.center,
            style: TextStyle(
              fontSize: size.shortestSide >= 600 ? 40 : 28,
              fontWeight: FontWeight.w800,
              letterSpacing: -0.6,
              color: Colors.white,
            ),
          ),
          const SizedBox(height: 8),
          Text(
            'Buka AiraPay Employee di HP Anda lalu arahkan kamera ke kode QR di layar ini.',
            textAlign: isLandscape ? TextAlign.left : TextAlign.center,
            style: TextStyle(
              fontSize: size.shortestSide >= 600 ? 17 : 14,
              color: Colors.white.withValues(alpha: 0.68),
              height: 1.4,
            ),
          ),
          const SizedBox(height: 24),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 22, vertical: 18),
            decoration: BoxDecoration(
              color: Colors.white.withValues(alpha: 0.06),
              borderRadius: BorderRadius.circular(22),
              border: Border.all(color: Colors.white.withValues(alpha: 0.1)),
            ),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Row(
                  children: [
                    SizedBox(
                      width: 54,
                      height: 54,
                      child: Stack(
                        alignment: Alignment.center,
                        children: [
                          CircularProgressIndicator(
                            value: progress,
                            strokeWidth: 5,
                            backgroundColor: Colors.white.withValues(alpha: 0.14),
                            valueColor: AlwaysStoppedAnimation<Color>(
                              _secondsLeft <= 4
                                  ? const Color(0xFFFF9F0A)
                                  : const Color(0xFF0A84FF),
                            ),
                          ),
                          Text(
                            '${_secondsLeft}s',
                            style: const TextStyle(
                              fontSize: 16,
                              fontWeight: FontWeight.w800,
                              fontFeatures: [FontFeature.tabularFigures()],
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 14),
                    Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'Ganti otomatis',
                          style: TextStyle(
                            fontSize: 12,
                            color: Colors.white.withValues(alpha: 0.55),
                          ),
                        ),
                        const Text(
                          'QR Dinamis',
                          style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700),
                        ),
                      ],
                    ),
                  ],
                ),
                Container(width: 1, height: 42, color: Colors.white.withValues(alpha: 0.12)),
                Column(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [
                    Text(
                      'Waktu server',
                      style: TextStyle(
                        fontSize: 12,
                        color: Colors.white.withValues(alpha: 0.55),
                      ),
                    ),
                    Text(
                      '$_clockText ${shortTzLabel(_timezone)}',
                      style: const TextStyle(
                        fontSize: 22,
                        fontWeight: FontWeight.w800,
                        fontFeatures: [FontFeature.tabularFigures()],
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
          if (_displayLabel.isNotEmpty) ...[
            const SizedBox(height: 14),
            Text(
              'Terminal: $_displayLabel · Tahan ikon kunci di pojok kanan atas untuk keluar',
              textAlign: isLandscape ? TextAlign.left : TextAlign.center,
              style: TextStyle(
                fontSize: 12,
                color: Colors.white.withValues(alpha: 0.42),
              ),
            ),
          ],
        ],
      ),
    );

    return Scaffold(
      body: Stack(
        children: [
          Center(
            child: Padding(
              padding: const EdgeInsets.all(24),
              child: isLandscape
                  ? Row(
                      mainAxisAlignment: MainAxisAlignment.center,
                      crossAxisAlignment: CrossAxisAlignment.center,
                      children: [
                        qrCard,
                        const SizedBox(width: 44),
                        Flexible(child: infoPanel),
                      ],
                    )
                  : Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        qrCard,
                        const SizedBox(height: 28),
                        infoPanel,
                      ],
                    ),
            ),
          ),
          Positioned(
            top: 16,
            right: 16,
            child: SafeArea(
              child: GestureDetector(
                onLongPress: _confirmUnpair,
                child: Tooltip(
                  message: 'Tahan untuk memutuskan display',
                  child: Container(
                    width: 42,
                    height: 42,
                    decoration: BoxDecoration(
                      color: Colors.white.withValues(alpha: 0.08),
                      shape: BoxShape.circle,
                    ),
                    child: Icon(
                      Icons.lock_outline_rounded,
                      size: 18,
                      color: Colors.white.withValues(alpha: 0.45),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
