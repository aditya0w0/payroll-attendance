import 'dart:async';
import 'dart:convert';
import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';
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
      title: 'Zulkan QR Kiosk',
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
  static const _keyPin = 'airapay_kiosk_pin_v1';

  String? _token;
  String? _kioskPin;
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
      final pin = await _storage.read(key: _keyPin);
      if (mounted) {
        setState(() {
          _token = (token != null && token.trim().isNotEmpty) ? token.trim() : null;
          _kioskPin = (pin != null && isValidKioskPin(pin)) ? pin.trim() : null;
          if (server != null && server.trim().isNotEmpty) {
            _serverUrl = normalizeServerUrl(server);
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
    if (input.kioskPin != null && isValidKioskPin(input.kioskPin!)) {
      await _storage.write(key: _keyPin, value: input.kioskPin!.trim());
    } else {
      await _storage.delete(key: _keyPin);
    }
    if (mounted) {
      setState(() {
        _token = input.token;
        _serverUrl = input.serverUrl;
        _kioskPin = (input.kioskPin != null && isValidKioskPin(input.kioskPin!))
            ? input.kioskPin!.trim()
            : null;
      });
    }
  }

  Future<void> _clearPairing() async {
    await _storage.delete(key: _keyToken);
    await _storage.delete(key: _keyPin);
    if (mounted) {
      setState(() {
        _token = null;
        _kioskPin = null;
      });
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
      kioskPin: _kioskPin,
      onUnpair: _clearPairing,
    );
  }
}

enum _PairMode { ownerLogin, qrOrToken }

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
  final _identifierCtrl = TextEditingController();
  final _passwordCtrl = TextEditingController();
  final _labelCtrl = TextEditingController(text: 'Tablet Kiosk Lobby');
  final _pinCtrl = TextEditingController();
  final _tokenCtrl = TextEditingController();
  late final TextEditingController _serverCtrl;

  _PairMode _mode = _PairMode.ownerLogin;
  bool _obscurePassword = true;
  bool _showServerField = false;
  bool _scanning = false;
  bool _submitting = false;
  String? _error;

  // Multi-branch selection step when Owner manages >= 2 branches
  List<KioskBranchOption>? _pendingBranches;
  bool _allowAllBranches = false;
  String _pendingOrgName = '';

  @override
  void initState() {
    super.initState();
    _serverCtrl = TextEditingController(text: widget.initialServerUrl);
    SystemChrome.setEnabledSystemUIMode(SystemUiMode.edgeToEdge);
    WakelockPlus.disable().catchError((_) {});
  }

  @override
  void dispose() {
    _identifierCtrl.dispose();
    _passwordCtrl.dispose();
    _labelCtrl.dispose();
    _pinCtrl.dispose();
    _tokenCtrl.dispose();
    _serverCtrl.dispose();
    super.dispose();
  }

  String? _validatedOptionalPin() {
    final raw = _pinCtrl.text.trim();
    if (raw.isEmpty) return null;
    if (!isValidKioskPin(raw)) {
      setState(() {
        _error = 'PIN Kiosk harus berupa 4 sampai 6 digit angka (atau kosongkan).';
      });
      return '__INVALID__';
    }
    return raw;
  }

  Future<void> _submitOwnerLogin({String? selectedBranchId}) async {
    if (_submitting) return;
    final identifier = _identifierCtrl.text.trim();
    final password = _passwordCtrl.text;
    if (identifier.isEmpty || password.isEmpty) {
      setState(() => _error = 'Masukkan email/username dan password akun Owner/Admin.');
      return;
    }

    final pin = _validatedOptionalPin();
    if (pin == '__INVALID__') return;

    final serverUrl = normalizeServerUrl(_serverCtrl.text);
    setState(() {
      _submitting = true;
      _error = null;
    });

    try {
      final payload = <String, dynamic>{
        'identifier': identifier,
        'password': password,
        if (_labelCtrl.text.trim().length >= 2) 'label': _labelCtrl.text.trim(),
        'branchId': ?selectedBranchId,
      };

      final res = await http
          .post(
            Uri.parse('$serverUrl/api/kiosk/pair-login'),
            headers: const {'Content-Type': 'application/json'},
            body: jsonEncode(payload),
          )
          .timeout(const Duration(seconds: 12));

      final body = jsonDecode(res.body);
      if (res.statusCode < 200 || res.statusCode >= 300) {
        final msg = (body is Map && body['error'] != null)
            ? body['error'].toString()
            : 'Login gagal (HTTP ${res.statusCode}).';
        if (mounted) setState(() => _error = msg);
        return;
      }

      if (body is! Map<String, dynamic>) {
        if (mounted) setState(() => _error = 'Respons server tidak valid.');
        return;
      }

      if (body['status'] == 'SELECT_BRANCH') {
        final rawBranches = (body['branches'] as List<dynamic>? ?? [])
            .whereType<Map<String, dynamic>>()
            .map(KioskBranchOption.fromJson)
            .where((b) => b.id.isNotEmpty)
            .toList();
        if (mounted) {
          setState(() {
            _pendingBranches = rawBranches;
            _allowAllBranches = body['allowAllBranches'] == true;
            _pendingOrgName = body['organizationName']?.toString() ?? 'Zulkan';
          });
        }
        return;
      }

      final token = body['token']?.toString().trim() ?? '';
      if (!token.startsWith('ksk_')) {
        if (mounted) setState(() => _error = 'Server tidak mengembalikan token kiosk yang valid.');
        return;
      }

      await widget.onPaired(
        KioskPairingInput(
          serverUrl: serverUrl,
          token: token,
          label: (body['display'] is Map) ? body['display']['label']?.toString() : null,
          kioskPin: pin,
        ),
      );
    } catch (e) {
      if (mounted) {
        setState(() => _error = 'Gagal terhubung ke server: $e');
      }
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  Future<void> _submitRawToken(String raw) async {
    if (_submitting) return;
    final pin = _validatedOptionalPin();
    if (pin == '__INVALID__') return;

    final parsed = parseKioskPairingInput(
      raw,
      fallbackServerUrl: normalizeServerUrl(_serverCtrl.text),
      kioskPin: pin,
    );
    if (parsed == null) {
      setState(() {
        _error =
            'Token atau QR Kiosk tidak valid. Buat token dari Desktop Admin → Terminal QR → Layar QR Terpisah.';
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

  Widget _buildBranchPickerCard() {
    final branches = _pendingBranches ?? const [];
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            IconButton(
              onPressed: _submitting
                  ? null
                  : () => setState(() {
                        _pendingBranches = null;
                        _error = null;
                      }),
              icon: const Icon(Icons.arrow_back_rounded),
            ),
            const SizedBox(width: 6),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text(
                    'Pilih Cabang Display',
                    style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800),
                  ),
                  Text(
                    _pendingOrgName,
                    style: TextStyle(fontSize: 13, color: Colors.white.withValues(alpha: 0.65)),
                  ),
                ],
              ),
            ),
          ],
        ),
        const SizedBox(height: 16),
        if (_allowAllBranches)
          Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: ListTile(
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(16),
                side: BorderSide(color: const Color(0xFF0A84FF).withValues(alpha: 0.4)),
              ),
              tileColor: const Color(0xFF0A84FF).withValues(alpha: 0.12),
              leading: const Icon(Icons.business_rounded, color: Color(0xFF64D2FF)),
              title: const Text(
                'Semua Cabang (Workspace Utama)',
                style: TextStyle(fontWeight: FontWeight.w700),
              ),
              subtitle: const Text('Menampilkan QR aktif seluruh perusahaan'),
              trailing: _submitting
                  ? const SizedBox(
                      width: 20,
                      height: 20,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : const Icon(Icons.chevron_right_rounded),
              onTap: _submitting ? null : () => _submitOwnerLogin(selectedBranchId: '__ALL__'),
            ),
          ),
        ...branches.map(
          (branch) => Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: ListTile(
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(16),
                side: BorderSide(color: Colors.white.withValues(alpha: 0.12)),
              ),
              tileColor: Colors.white.withValues(alpha: 0.05),
              leading: const Icon(Icons.storefront_rounded, color: Color(0xFF30D158)),
              title: Text(branch.name, style: const TextStyle(fontWeight: FontWeight.w700)),
              subtitle: branch.address != null && branch.address!.isNotEmpty
                  ? Text(branch.address!, maxLines: 1, overflow: TextOverflow.ellipsis)
                  : null,
              trailing: const Icon(Icons.chevron_right_rounded),
              onTap: _submitting ? null : () => _submitOwnerLogin(selectedBranchId: branch.id),
            ),
          ),
        ),
      ],
    );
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
                    _submitRawToken(raw);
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
                  'Arahkan kamera ke QR Pairing Display di Zulkan Admin Desktop → Terminal QR.',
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
            constraints: const BoxConstraints(maxWidth: 500),
            child: Container(
              padding: const EdgeInsets.all(28),
              decoration: BoxDecoration(
                color: const Color(0xFF16161A),
                borderRadius: BorderRadius.circular(28),
                border: Border.all(color: Colors.white.withValues(alpha: 0.1)),
              ),
              child: _pendingBranches != null
                  ? _buildBranchPickerCard()
                  : Column(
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
                        const SizedBox(height: 16),
                        const Text(
                          'Zulkan QR Kiosk',
                          textAlign: TextAlign.center,
                          style: TextStyle(fontSize: 26, fontWeight: FontWeight.w800),
                        ),
                        const SizedBox(height: 6),
                        Text(
                          'Hubungkan tablet ini ke akun perusahaan untuk menampilkan QR absensi secara penuh 24/7.',
                          textAlign: TextAlign.center,
                          style: TextStyle(
                            fontSize: 13.5,
                            color: Colors.white.withValues(alpha: 0.68),
                            height: 1.4,
                          ),
                        ),
                        const SizedBox(height: 20),
                        SegmentedButton<_PairMode>(
                          segments: const [
                            ButtonSegment<_PairMode>(
                              value: _PairMode.ownerLogin,
                              icon: Icon(Icons.login_rounded, size: 18),
                              label: Text('Login Owner'),
                            ),
                            ButtonSegment<_PairMode>(
                              value: _PairMode.qrOrToken,
                              icon: Icon(Icons.qr_code_scanner_rounded, size: 18),
                              label: Text('QR / Token Admin'),
                            ),
                          ],
                          selected: {_mode},
                          onSelectionChanged: (next) {
                            setState(() {
                              _mode = next.first;
                              _error = null;
                            });
                          },
                        ),
                        const SizedBox(height: 20),
                        if (_mode == _PairMode.ownerLogin) ...[
                          TextField(
                            controller: _identifierCtrl,
                            keyboardType: TextInputType.emailAddress,
                            textInputAction: TextInputAction.next,
                            decoration: InputDecoration(
                              labelText: 'Email atau Username Owner / Admin',
                              prefixIcon: const Icon(Icons.person_outline_rounded),
                              filled: true,
                              fillColor: Colors.black.withValues(alpha: 0.35),
                              border: OutlineInputBorder(borderRadius: BorderRadius.circular(14)),
                            ),
                          ),
                          const SizedBox(height: 12),
                          TextField(
                            controller: _passwordCtrl,
                            obscureText: _obscurePassword,
                            textInputAction: TextInputAction.next,
                            onSubmitted: (_) => _submitOwnerLogin(),
                            decoration: InputDecoration(
                              labelText: 'Password Akun',
                              prefixIcon: const Icon(Icons.lock_outline_rounded),
                              suffixIcon: IconButton(
                                onPressed: () =>
                                    setState(() => _obscurePassword = !_obscurePassword),
                                icon: Icon(
                                  _obscurePassword
                                      ? Icons.visibility_outlined
                                      : Icons.visibility_off_outlined,
                                ),
                              ),
                              filled: true,
                              fillColor: Colors.black.withValues(alpha: 0.35),
                              border: OutlineInputBorder(borderRadius: BorderRadius.circular(14)),
                            ),
                          ),
                          const SizedBox(height: 12),
                          TextField(
                            controller: _labelCtrl,
                            decoration: InputDecoration(
                              labelText: 'Nama Layar (mis. Tablet Lobby Depan)',
                              prefixIcon: const Icon(Icons.tablet_android_rounded),
                              filled: true,
                              fillColor: Colors.black.withValues(alpha: 0.35),
                              border: OutlineInputBorder(borderRadius: BorderRadius.circular(14)),
                            ),
                          ),
                        ] else ...[
                          SizedBox(
                            height: 52,
                            child: FilledButton.icon(
                              onPressed: _submitting ? null : () => setState(() => _scanning = true),
                              icon: const Icon(Icons.qr_code_scanner_rounded),
                              label: const Text(
                                'Pindai QR Pairing dari Desktop Admin',
                                style: TextStyle(fontSize: 15, fontWeight: FontWeight.w700),
                              ),
                            ),
                          ),
                          const SizedBox(height: 14),
                          TextField(
                            controller: _tokenCtrl,
                            decoration: InputDecoration(
                              labelText: 'Atau Tempel Token Display (ksk_...)',
                              prefixIcon: const Icon(Icons.key_rounded),
                              filled: true,
                              fillColor: Colors.black.withValues(alpha: 0.35),
                              border: OutlineInputBorder(borderRadius: BorderRadius.circular(14)),
                            ),
                            style: const TextStyle(fontFamily: 'monospace', fontSize: 13.5),
                          ),
                        ],
                        const SizedBox(height: 12),
                        TextField(
                          controller: _pinCtrl,
                          keyboardType: TextInputType.number,
                          obscureText: true,
                          maxLength: 6,
                          inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                          decoration: InputDecoration(
                            counterText: '',
                            labelText: 'PIN Buka Kunci Kiosk 4–6 Digit (Opsional)',
                            helperText:
                                'Jika dikosongkan, keluar/ganti akun tetap aman memakai Password Owner.',
                            helperMaxLines: 2,
                            prefixIcon: const Icon(Icons.pin_outlined),
                            filled: true,
                            fillColor: Colors.black.withValues(alpha: 0.35),
                            border: OutlineInputBorder(borderRadius: BorderRadius.circular(14)),
                          ),
                        ),
                        const SizedBox(height: 8),
                        Align(
                          alignment: Alignment.centerRight,
                          child: TextButton.icon(
                            onPressed: () => setState(() => _showServerField = !_showServerField),
                            icon: Icon(
                              _showServerField ? Icons.expand_less : Icons.tune_rounded,
                              size: 16,
                            ),
                            label: Text(
                              _showServerField ? 'Sembunyikan URL Server' : 'Atur URL Server',
                              style: const TextStyle(fontSize: 12.5),
                            ),
                          ),
                        ),
                        if (_showServerField) ...[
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
                          const SizedBox(height: 8),
                        ],
                        if (_error != null) ...[
                          const SizedBox(height: 10),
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
                          height: 50,
                          child: FilledButton(
                            onPressed: _submitting
                                ? null
                                : () {
                                    if (_mode == _PairMode.ownerLogin) {
                                      _submitOwnerLogin();
                                    } else {
                                      _submitRawToken(_tokenCtrl.text);
                                    }
                                  },
                            child: _submitting
                                ? const SizedBox(
                                    width: 22,
                                    height: 22,
                                    child: CircularProgressIndicator(
                                      strokeWidth: 2.2,
                                      color: Colors.white,
                                    ),
                                  )
                                : Text(
                                    _mode == _PairMode.ownerLogin
                                        ? 'Login & Kunci Layar QR'
                                        : 'Hubungkan Token Display',
                                    style: const TextStyle(
                                      fontSize: 15,
                                      fontWeight: FontWeight.w700,
                                    ),
                                  ),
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
  final String? kioskPin;
  final Future<void> Function() onUnpair;

  const GiantQrDisplayScreen({
    super.key,
    required this.serverUrl,
    required this.kioskToken,
    required this.kioskPin,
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
  String _workspaceLabel = 'Zulkan QR Kiosk';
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

  Future<void> _openProtectedUnpairDialog() async {
    final unlocked = await showDialog<bool>(
      context: context,
      barrierDismissible: true,
      builder: (ctx) => _UnlockKioskDialog(
        serverUrl: widget.serverUrl,
        kioskToken: widget.kioskToken,
        savedPin: widget.kioskPin,
      ),
    );
    if (unlocked == true) {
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
                        child: const Text('Hubungkan Ulang / Ganti Akun'),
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
            'Buka Zulkan Employee di HP Anda lalu arahkan kamera ke kode QR di layar ini.',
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
              'Terminal: $_displayLabel · Tahan ikon gembok untuk buka kunci / ganti akun',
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
                onLongPress: _openProtectedUnpairDialog,
                child: Tooltip(
                  message: 'Tahan ikon gembok untuk keluar / ganti akun (butuh PIN/Password Owner)',
                  child: Container(
                    width: 44,
                    height: 44,
                    decoration: BoxDecoration(
                      color: Colors.white.withValues(alpha: 0.08),
                      shape: BoxShape.circle,
                    ),
                    child: Icon(
                      Icons.lock_outline_rounded,
                      size: 19,
                      color: Colors.white.withValues(alpha: 0.5),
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

class _UnlockKioskDialog extends StatefulWidget {
  final String serverUrl;
  final String kioskToken;
  final String? savedPin;

  const _UnlockKioskDialog({
    required this.serverUrl,
    required this.kioskToken,
    required this.savedPin,
  });

  @override
  State<_UnlockKioskDialog> createState() => _UnlockKioskDialogState();
}

class _UnlockKioskDialogState extends State<_UnlockKioskDialog> {
  final _pinCtrl = TextEditingController();
  final _passwordCtrl = TextEditingController();
  late bool _useOwnerPassword;
  bool _verifying = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _useOwnerPassword = widget.savedPin == null;
  }

  @override
  void dispose() {
    _pinCtrl.dispose();
    _passwordCtrl.dispose();
    super.dispose();
  }

  Future<void> _verifyAndUnlock() async {
    if (_verifying) return;

    if (!_useOwnerPassword) {
      if (_pinCtrl.text.trim() == widget.savedPin) {
        Navigator.of(context).pop(true);
      } else {
        setState(() => _error = 'PIN Kiosk salah. Coba lagi atau gunakan Password Owner.');
      }
      return;
    }

    final password = _passwordCtrl.text;
    if (password.isEmpty) {
      setState(() => _error = 'Masukkan password akun Owner/Admin.');
      return;
    }

    setState(() {
      _verifying = true;
      _error = null;
    });

    try {
      final res = await http
          .post(
            Uri.parse('${widget.serverUrl}/api/kiosk/verify-unpair'),
            headers: {
              'Content-Type': 'application/json',
              'x-kiosk-token': widget.kioskToken,
            },
            body: jsonEncode({'password': password, 'revoke': true}),
          )
          .timeout(const Duration(seconds: 10));

      final body = jsonDecode(res.body);
      if (res.statusCode >= 200 && res.statusCode < 300 && body is Map && body['verified'] == true) {
        if (mounted) Navigator.of(context).pop(true);
        return;
      }

      final msg = (body is Map && body['error'] != null)
          ? body['error'].toString()
          : 'Password tidak cocok (HTTP ${res.statusCode}).';
      if (mounted) setState(() => _error = msg);
    } catch (e) {
      if (mounted) setState(() => _error = 'Gagal memverifikasi ke server: $e');
    } finally {
      if (mounted) setState(() => _verifying = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('Buka Kunci / Ganti Akun Kiosk'),
      content: SizedBox(
        width: 380,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              _useOwnerPassword
                  ? 'Masukkan Password akun Owner/Admin untuk memutuskan layar QR ini.'
                  : 'Masukkan PIN Kiosk (4–6 digit) yang diatur saat pairing.',
              style: TextStyle(fontSize: 13.5, color: Colors.white.withValues(alpha: 0.72)),
            ),
            const SizedBox(height: 14),
            if (!_useOwnerPassword)
              TextField(
                controller: _pinCtrl,
                autofocus: true,
                obscureText: true,
                maxLength: 6,
                keyboardType: TextInputType.number,
                inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                onSubmitted: (_) => _verifyAndUnlock(),
                decoration: const InputDecoration(
                  counterText: '',
                  labelText: 'PIN Kiosk',
                  border: OutlineInputBorder(),
                ),
              )
            else
              TextField(
                controller: _passwordCtrl,
                autofocus: true,
                obscureText: true,
                onSubmitted: (_) => _verifyAndUnlock(),
                decoration: const InputDecoration(
                  labelText: 'Password Akun Owner / Admin',
                  border: OutlineInputBorder(),
                ),
              ),
            if (_error != null) ...[
              const SizedBox(height: 10),
              Text(
                _error!,
                style: const TextStyle(fontSize: 12.5, color: Color(0xFFFF8A80)),
              ),
            ],
            if (widget.savedPin != null) ...[
              const SizedBox(height: 8),
              Align(
                alignment: Alignment.centerLeft,
                child: TextButton(
                  onPressed: _verifying
                      ? null
                      : () => setState(() {
                            _useOwnerPassword = !_useOwnerPassword;
                            _error = null;
                          }),
                  child: Text(
                    _useOwnerPassword
                        ? 'Gunakan PIN Kiosk saja'
                        : 'Lupa PIN? Verifikasi dengan Password Owner',
                    style: const TextStyle(fontSize: 12.5),
                  ),
                ),
              ),
            ],
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: _verifying ? null : () => Navigator.of(context).pop(false),
          child: const Text('Batal'),
        ),
        FilledButton(
          onPressed: _verifying ? null : _verifyAndUnlock,
          child: _verifying
              ? const SizedBox(
                  width: 18,
                  height: 18,
                  child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                )
              : const Text('Buka & Putuskan'),
        ),
      ],
    );
  }
}
