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
import 'kiosk_updater.dart';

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
  final _labelCtrl = TextEditingController(text: 'Tablet Lobby');
  final _pinCtrl = TextEditingController();
  final _tokenCtrl = TextEditingController();
  final _updater = KioskUpdateService();
  late final TextEditingController _serverCtrl;

  _PairMode _mode = _PairMode.ownerLogin;
  bool _obscurePassword = true;
  bool _showServerField = false;
  bool _scanning = false;
  bool _submitting = false;
  String? _error;
  String _installedVersion = '';
  KioskUpdateInfo? _availableUpdate;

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
    _loadVersionAndCheckUpdate();
  }

  Future<void> _loadVersionAndCheckUpdate() async {
    final ver = await _updater.getInstalledVersion();
    if (mounted) setState(() => _installedVersion = ver);
    try {
      final info = await _updater.checkForUpdate(serverUrl: normalizeServerUrl(_serverCtrl.text));
      if (mounted && info.hasUpdate) {
        setState(() => _availableUpdate = info);
      }
    } catch (_) {}
  }

  Future<void> _openOtaDialog() async {
    await showDialog<void>(
      context: context,
      builder: (_) => _KioskUpdateDialog(
        serverUrl: normalizeServerUrl(_serverCtrl.text),
        initialUpdate: _availableUpdate,
      ),
    );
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
      setState(() => _error = 'PIN harus 4 sampai 6 digit angka.');
      return '__INVALID__';
    }
    return raw;
  }

  Future<void> _submitOwnerLogin({String? selectedBranchId}) async {
    if (_submitting) return;
    final identifier = _identifierCtrl.text.trim();
    final password = _passwordCtrl.text;
    if (identifier.isEmpty || password.isEmpty) {
      setState(() => _error = 'Masukkan email/username dan password.');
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
        if (mounted) setState(() => _error = 'Token kiosk dari server tidak valid.');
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
      if (mounted) setState(() => _error = 'Gagal terhubung ke server: $e');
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
      setState(() => _error = 'Token atau QR Pairing tidak valid.');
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
                    'Pilih Cabang',
                    style: TextStyle(fontSize: 20, fontWeight: FontWeight.w700),
                  ),
                  Text(
                    _pendingOrgName,
                    style: TextStyle(fontSize: 13, color: Colors.white.withValues(alpha: 0.6)),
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
                borderRadius: BorderRadius.circular(14),
                side: BorderSide(color: const Color(0xFF0A84FF).withValues(alpha: 0.35)),
              ),
              tileColor: const Color(0xFF0A84FF).withValues(alpha: 0.12),
              leading: const Icon(Icons.business_rounded, color: Color(0xFF64D2FF)),
              title: const Text('Semua Cabang', style: TextStyle(fontWeight: FontWeight.w600)),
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
                borderRadius: BorderRadius.circular(14),
                side: BorderSide(color: Colors.white.withValues(alpha: 0.12)),
              ),
              tileColor: Colors.white.withValues(alpha: 0.04),
              leading: const Icon(Icons.storefront_rounded, color: Color(0xFF30D158)),
              title: Text(branch.name, style: const TextStyle(fontWeight: FontWeight.w600)),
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
          title: const Text('Pindai QR Pairing'),
          backgroundColor: Colors.black,
        ),
        body: MobileScanner(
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
      );
    }

    return Scaffold(
      body: Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(24),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 460),
            child: Container(
              padding: const EdgeInsets.all(24),
              decoration: BoxDecoration(
                color: const Color(0xFF16161A),
                borderRadius: BorderRadius.circular(24),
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
                            width: 56,
                            height: 56,
                            decoration: BoxDecoration(
                              color: const Color(0xFF0A84FF),
                              borderRadius: BorderRadius.circular(16),
                            ),
                            child: const Icon(Icons.qr_code_2_rounded, size: 32, color: Colors.white),
                          ),
                        ),
                        const SizedBox(height: 14),
                        const Text(
                          'Zulkan Kiosk',
                          textAlign: TextAlign.center,
                          style: TextStyle(fontSize: 24, fontWeight: FontWeight.w700),
                        ),
                        const SizedBox(height: 18),
                        SegmentedButton<_PairMode>(
                          segments: const [
                            ButtonSegment<_PairMode>(
                              value: _PairMode.ownerLogin,
                              icon: Icon(Icons.login_rounded, size: 18),
                              label: Text('Login Admin'),
                            ),
                            ButtonSegment<_PairMode>(
                              value: _PairMode.qrOrToken,
                              icon: Icon(Icons.qr_code_scanner_rounded, size: 18),
                              label: Text('QR / Token'),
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
                        const SizedBox(height: 18),
                        if (_mode == _PairMode.ownerLogin) ...[
                          TextField(
                            controller: _identifierCtrl,
                            keyboardType: TextInputType.emailAddress,
                            textInputAction: TextInputAction.next,
                            decoration: InputDecoration(
                              labelText: 'Email / Username',
                              prefixIcon: const Icon(Icons.person_outline_rounded),
                              filled: true,
                              fillColor: Colors.black.withValues(alpha: 0.35),
                              border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
                            ),
                          ),
                          const SizedBox(height: 12),
                          TextField(
                            controller: _passwordCtrl,
                            obscureText: _obscurePassword,
                            textInputAction: TextInputAction.next,
                            onSubmitted: (_) => _submitOwnerLogin(),
                            decoration: InputDecoration(
                              labelText: 'Password',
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
                              border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
                            ),
                          ),
                          const SizedBox(height: 12),
                          TextField(
                            controller: _labelCtrl,
                            decoration: InputDecoration(
                              labelText: 'Nama Terminal',
                              prefixIcon: const Icon(Icons.tablet_android_rounded),
                              filled: true,
                              fillColor: Colors.black.withValues(alpha: 0.35),
                              border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
                            ),
                          ),
                        ] else ...[
                          SizedBox(
                            height: 48,
                            child: FilledButton.icon(
                              onPressed: _submitting ? null : () => setState(() => _scanning = true),
                              icon: const Icon(Icons.qr_code_scanner_rounded),
                              label: const Text(
                                'Pindai QR Pairing',
                                style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600),
                              ),
                            ),
                          ),
                          const SizedBox(height: 12),
                          TextField(
                            controller: _tokenCtrl,
                            decoration: InputDecoration(
                              labelText: 'Token Display (ksk_...)',
                              prefixIcon: const Icon(Icons.key_rounded),
                              filled: true,
                              fillColor: Colors.black.withValues(alpha: 0.35),
                              border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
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
                            labelText: 'PIN Kiosk 4-6 Digit (Opsional)',
                            prefixIcon: const Icon(Icons.pin_outlined),
                            filled: true,
                            fillColor: Colors.black.withValues(alpha: 0.35),
                            border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
                          ),
                        ),
                        const SizedBox(height: 6),
                        Row(
                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                          children: [
                            TextButton(
                              onPressed: _openOtaDialog,
                              child: Text(
                                _availableUpdate != null
                                    ? 'Update v${_availableUpdate!.latestVersion}'
                                    : _installedVersion.isNotEmpty
                                        ? 'v$_installedVersion · Cek Update'
                                        : 'Cek Update',
                                style: TextStyle(
                                  fontSize: 12.5,
                                  color: _availableUpdate != null
                                      ? const Color(0xFF30D158)
                                      : Colors.white.withValues(alpha: 0.55),
                                ),
                              ),
                            ),
                            TextButton(
                              onPressed: () =>
                                  setState(() => _showServerField = !_showServerField),
                              child: Text(
                                _showServerField ? 'Tutup Server' : 'Server',
                                style: TextStyle(
                                  fontSize: 12.5,
                                  color: Colors.white.withValues(alpha: 0.55),
                                ),
                              ),
                            ),
                          ],
                        ),
                        if (_showServerField) ...[
                          TextField(
                            controller: _serverCtrl,
                            decoration: InputDecoration(
                              labelText: 'URL Server',
                              filled: true,
                              fillColor: Colors.black.withValues(alpha: 0.35),
                              border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
                            ),
                            style: const TextStyle(fontSize: 13),
                          ),
                          const SizedBox(height: 8),
                        ],
                        if (_error != null) ...[
                          const SizedBox(height: 8),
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
                        const SizedBox(height: 14),
                        SizedBox(
                          height: 48,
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
                                    _mode == _PairMode.ownerLogin ? 'Hubungkan' : 'Pasang Token',
                                    style: const TextStyle(
                                      fontSize: 15,
                                      fontWeight: FontWeight.w600,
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
  final KioskUpdateService _updater = KioskUpdateService();
  Timer? _tickTimer;
  Timer? _otaTimer;

  String? _qrToken;
  DateTime? _expiresAt;
  int _totalTtl = 15;
  int _secondsLeft = 15;
  Duration _clockOffset = Duration.zero;
  String _workspaceLabel = 'Zulkan';
  String _displayLabel = '';
  String _timezone = 'Asia/Jakarta';
  String _clockText = '--:--:--';
  String? _error;
  bool _revoked = false;
  bool _fetching = false;
  DateTime _lastPollAt = DateTime.fromMillisecondsSinceEpoch(0);
  KioskUpdateInfo? _availableUpdate;

  @override
  void initState() {
    super.initState();
    SystemChrome.setEnabledSystemUIMode(SystemUiMode.immersiveSticky);
    WakelockPlus.enable().catchError((_) {});
    _fetchQr();
    _checkOtaSilent();
    _tickTimer = Timer.periodic(const Duration(seconds: 1), (_) => _onTick());
    _otaTimer = Timer.periodic(const Duration(hours: 6), (_) => _checkOtaSilent());
  }

  @override
  void dispose() {
    _tickTimer?.cancel();
    _otaTimer?.cancel();
    _client.close();
    WakelockPlus.disable().catchError((_) {});
    super.dispose();
  }

  Future<void> _checkOtaSilent() async {
    try {
      final info = await _updater.checkForUpdate(serverUrl: widget.serverUrl);
      if (mounted) {
        setState(() => _availableUpdate = info.hasUpdate ? info : null);
      }
    } catch (_) {}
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
            : 'HTTP ${res.statusCode}';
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
          _error = 'Menyambungkan ulang...';
        });
      }
    } finally {
      _fetching = false;
    }
  }

  Future<void> _openAdminSheet() async {
    final action = await showModalBottomSheet<String>(
      context: context,
      backgroundColor: const Color(0xFF16161A),
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (ctx) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 12, 20, 20),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Center(
                child: Container(
                  width: 36,
                  height: 4,
                  margin: const EdgeInsets.only(bottom: 16),
                  decoration: BoxDecoration(
                    color: Colors.white.withValues(alpha: 0.2),
                    borderRadius: BorderRadius.circular(999),
                  ),
                ),
              ),
              Text(
                _displayLabel.isNotEmpty ? '$_workspaceLabel · $_displayLabel' : _workspaceLabel,
                style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700),
              ),
              const SizedBox(height: 14),
              ListTile(
                contentPadding: const EdgeInsets.symmetric(horizontal: 12),
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                tileColor: Colors.white.withValues(alpha: 0.05),
                leading: const Icon(Icons.system_update_alt_rounded, color: Color(0xFF30D158)),
                title: const Text('Update Aplikasi (OTA)', style: TextStyle(fontWeight: FontWeight.w600)),
                subtitle: Text(
                  _availableUpdate != null
                      ? 'Versi baru v${_availableUpdate!.latestVersion} tersedia'
                      : 'Cek versi terbaru dari server',
                  style: TextStyle(
                    fontSize: 12.5,
                    color: _availableUpdate != null
                        ? const Color(0xFF30D158)
                        : Colors.white.withValues(alpha: 0.6),
                  ),
                ),
                trailing: const Icon(Icons.chevron_right_rounded),
                onTap: () => Navigator.of(ctx).pop('ota'),
              ),
              const SizedBox(height: 10),
              ListTile(
                contentPadding: const EdgeInsets.symmetric(horizontal: 12),
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                tileColor: Colors.red.withValues(alpha: 0.1),
                leading: const Icon(Icons.logout_rounded, color: Color(0xFFFF453A)),
                title: const Text(
                  'Ganti Akun / Putuskan Kiosk',
                  style: TextStyle(fontWeight: FontWeight.w600, color: Color(0xFFFF6961)),
                ),
                subtitle: Text(
                  'Verifikasi PIN atau Password Admin',
                  style: TextStyle(fontSize: 12.5, color: Colors.white.withValues(alpha: 0.6)),
                ),
                trailing: const Icon(Icons.chevron_right_rounded, color: Color(0xFFFF6961)),
                onTap: () => Navigator.of(ctx).pop('unpair'),
              ),
            ],
          ),
        ),
      ),
    );

    if (!mounted || action == null) return;

    if (action == 'ota') {
      await showDialog<void>(
        context: context,
        builder: (_) => _KioskUpdateDialog(
          serverUrl: widget.serverUrl,
          initialUpdate: _availableUpdate,
        ),
      );
      unawaited(_checkOtaSilent());
      return;
    }

    if (action == 'unpair') {
      final unlocked = await showDialog<bool>(
        context: context,
        barrierDismissible: true,
        builder: (_) => _UnlockKioskDialog(
          serverUrl: widget.serverUrl,
          kioskToken: widget.kioskToken,
          savedPin: widget.kioskPin,
        ),
      );
      if (unlocked == true) {
        await widget.onUnpair();
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final size = MediaQuery.sizeOf(context);
    final isLandscape = size.width > size.height;
    final qrBoxSize = isLandscape
        ? math.min(size.height * 0.78, math.min(size.width * 0.54, 680.0))
        : math.min(size.width * 0.84, math.min(size.height * 0.48, 520.0));
    final progress = (_secondsLeft / math.max(1, _totalTtl)).clamp(0.0, 1.0);
    final accentColor = _secondsLeft <= 4 ? const Color(0xFFFF9F0A) : const Color(0xFF0A84FF);

    final qrCard = Container(
      width: qrBoxSize,
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(28),
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          SizedBox(
            width: qrBoxSize,
            height: qrBoxSize,
            child: Padding(
              padding: EdgeInsets.all(math.max(18.0, qrBoxSize * 0.055)),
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
                          color: Colors.black.withValues(alpha: 0.86),
                          borderRadius: BorderRadius.circular(18),
                        ),
                        padding: const EdgeInsets.all(24),
                        child: Column(
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            Icon(
                              _revoked ? Icons.lock_outline_rounded : Icons.sync_rounded,
                              size: 40,
                              color: _revoked ? const Color(0xFFFF453A) : const Color(0xFF0A84FF),
                            ),
                            const SizedBox(height: 12),
                            Text(
                              _revoked
                                  ? 'Kiosk Dicabut'
                                  : _error ?? 'Memperbarui QR...',
                              textAlign: TextAlign.center,
                              style: const TextStyle(
                                fontSize: 18,
                                fontWeight: FontWeight.w700,
                                color: Colors.white,
                              ),
                            ),
                            if (_revoked) ...[
                              const SizedBox(height: 16),
                              FilledButton(
                                onPressed: widget.onUnpair,
                                child: const Text('Ganti Akun'),
                              ),
                            ],
                          ],
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ),
          LinearProgressIndicator(
            value: progress,
            minHeight: 5,
            backgroundColor: Colors.black.withValues(alpha: 0.08),
            valueColor: AlwaysStoppedAnimation<Color>(accentColor),
          ),
        ],
      ),
    );

    final infoBlock = Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: isLandscape ? CrossAxisAlignment.start : CrossAxisAlignment.center,
      children: [
        Text(
          'Pindai Presensi',
          textAlign: isLandscape ? TextAlign.left : TextAlign.center,
          style: TextStyle(
            fontSize: size.shortestSide >= 600 ? 36 : 26,
            fontWeight: FontWeight.w700,
            letterSpacing: -0.5,
            color: Colors.white,
          ),
        ),
        const SizedBox(height: 14),
        FittedBox(
          fit: BoxFit.scaleDown,
          child: Row(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.baseline,
            textBaseline: TextBaseline.alphabetic,
            children: [
              Text(
                '$_clockText ${shortTzLabel(_timezone)}',
                style: TextStyle(
                  fontSize: size.shortestSide >= 600 ? 32 : 24,
                  fontWeight: FontWeight.w600,
                  color: Colors.white.withValues(alpha: 0.92),
                  fontFeatures: const [FontFeature.tabularFigures()],
                ),
              ),
              const SizedBox(width: 14),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                decoration: BoxDecoration(
                  color: accentColor.withValues(alpha: 0.16),
                  borderRadius: BorderRadius.circular(8),
                ),
                child: Text(
                  '${_secondsLeft}s',
                  style: TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.w700,
                    color: accentColor,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
              ),
            ],
          ),
        ),
        if (_displayLabel.isNotEmpty) ...[
          const SizedBox(height: 10),
          Text(
            _displayLabel,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(
              fontSize: 13,
              color: Colors.white.withValues(alpha: 0.45),
            ),
          ),
        ],
      ],
    );

    return Scaffold(
      body: SafeArea(
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 12, 16, 4),
              child: Row(
                children: [
                  Container(
                    width: 8,
                    height: 8,
                    decoration: BoxDecoration(
                      color: _error == null ? const Color(0xFF30D158) : const Color(0xFFFF9F0A),
                      shape: BoxShape.circle,
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Text(
                      _workspaceLabel,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 15,
                        fontWeight: FontWeight.w600,
                        color: Colors.white.withValues(alpha: 0.85),
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Material(
                    color: Colors.white.withValues(alpha: 0.08),
                    shape: const CircleBorder(),
                    clipBehavior: Clip.antiAlias,
                    child: InkWell(
                      onTap: _openAdminSheet,
                      child: SizedBox(
                        width: 44,
                        height: 44,
                        child: Stack(
                          alignment: Alignment.center,
                          children: [
                            Icon(
                              Icons.lock_outline_rounded,
                              size: 20,
                              color: Colors.white.withValues(alpha: 0.78),
                            ),
                            if (_availableUpdate != null)
                              Positioned(
                                top: 9,
                                right: 9,
                                child: Container(
                                  width: 8,
                                  height: 8,
                                  decoration: const BoxDecoration(
                                    color: Color(0xFF30D158),
                                    shape: BoxShape.circle,
                                  ),
                                ),
                              ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
            Expanded(
              child: Center(
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 12),
                  child: isLandscape
                      ? Row(
                          mainAxisAlignment: MainAxisAlignment.center,
                          crossAxisAlignment: CrossAxisAlignment.center,
                          children: [
                            qrCard,
                            const SizedBox(width: 44),
                            Flexible(child: infoBlock),
                          ],
                        )
                      : Column(
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            qrCard,
                            const SizedBox(height: 28),
                            infoBlock,
                          ],
                        ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _KioskUpdateDialog extends StatefulWidget {
  final String serverUrl;
  final KioskUpdateInfo? initialUpdate;

  const _KioskUpdateDialog({
    required this.serverUrl,
    this.initialUpdate,
  });

  @override
  State<_KioskUpdateDialog> createState() => _KioskUpdateDialogState();
}

class _KioskUpdateDialogState extends State<_KioskUpdateDialog> {
  final _updater = KioskUpdateService();
  KioskUpdateInfo? _info;
  bool _checking = false;
  bool _downloading = false;
  double _progress = 0;
  String? _error;

  @override
  void initState() {
    super.initState();
    _info = widget.initialUpdate;
    if (_info == null) {
      _check();
    }
  }

  Future<void> _check() async {
    setState(() {
      _checking = true;
      _error = null;
    });
    try {
      final result = await _updater.checkForUpdate(serverUrl: widget.serverUrl);
      if (mounted) setState(() => _info = result);
    } catch (e) {
      if (mounted) setState(() => _error = 'Gagal memeriksa update: $e');
    } finally {
      if (mounted) setState(() => _checking = false);
    }
  }

  Future<void> _install() async {
    final target = _info;
    if (target == null || !target.hasUpdate || _downloading) return;
    setState(() {
      _downloading = true;
      _progress = 0;
      _error = null;
    });
    try {
      await _updater.downloadAndInstall(
        info: target,
        onProgress: (p) {
          if (mounted) setState(() => _progress = p);
        },
      );
      if (mounted) Navigator.of(context).pop();
    } catch (e) {
      if (mounted) {
        setState(() => _error = e.toString().replaceFirst('Exception: ', ''));
      }
    } finally {
      if (mounted) setState(() => _downloading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final info = _info;
    return AlertDialog(
      title: const Text('Update Kiosk'),
      content: SizedBox(
        width: 360,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (_checking)
              const Padding(
                padding: EdgeInsets.symmetric(vertical: 16),
                child: Row(
                  children: [
                    SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2)),
                    SizedBox(width: 12),
                    Text('Memeriksa versi terbaru...'),
                  ],
                ),
              )
            else if (info != null && info.hasUpdate) ...[
              Text(
                'Versi v${info.latestVersion} tersedia (terpasang v${info.currentVersion}).',
                style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600),
              ),
              if (info.notes.isNotEmpty) ...[
                const SizedBox(height: 8),
                Text(
                  info.notes,
                  maxLines: 4,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: 12.5, color: Colors.white.withValues(alpha: 0.7)),
                ),
              ],
              if (_downloading) ...[
                const SizedBox(height: 14),
                LinearProgressIndicator(value: _progress > 0 ? _progress : null),
                const SizedBox(height: 6),
                Text(
                  'Mengunduh ${(_progress * 100).round()}%',
                  style: TextStyle(fontSize: 12, color: Colors.white.withValues(alpha: 0.7)),
                ),
              ],
            ] else if (info != null) ...[
              Text(
                'Sudah versi terbaru (v${info.currentVersion}).',
                style: const TextStyle(fontSize: 14),
              ),
            ],
            if (_error != null) ...[
              const SizedBox(height: 10),
              Text(
                _error!,
                style: const TextStyle(fontSize: 12.5, color: Color(0xFFFF8A80)),
              ),
            ],
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: _downloading ? null : () => Navigator.of(context).pop(),
          child: const Text('Tutup'),
        ),
        if (!_checking && (info == null || !info.hasUpdate))
          FilledButton(
            onPressed: _checking ? null : _check,
            child: const Text('Cek Ulang'),
          ),
        if (!_checking && info != null && info.hasUpdate)
          FilledButton(
            onPressed: _downloading ? null : _install,
            child: Text(_downloading ? 'Mengunduh...' : 'Pasang Update'),
          ),
      ],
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
        setState(() => _error = 'PIN salah.');
      }
      return;
    }

    final password = _passwordCtrl.text;
    if (password.isEmpty) {
      setState(() => _error = 'Masukkan password akun Admin.');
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
          : 'Password salah (HTTP ${res.statusCode}).';
      if (mounted) setState(() => _error = msg);
    } catch (e) {
      if (mounted) setState(() => _error = 'Gagal memverifikasi: $e');
    } finally {
      if (mounted) setState(() => _verifying = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('Ganti Akun Kiosk'),
      content: SizedBox(
        width: 360,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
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
                  labelText: 'Password Owner / Admin',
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
                    _useOwnerPassword ? 'Pakai PIN Kiosk' : 'Pakai Password Admin',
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
              : const Text('Putuskan'),
        ),
      ],
    );
  }
}
