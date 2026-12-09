import 'package:flutter/material.dart';
import 'package:mobile_scanner/mobile_scanner.dart';
import 'package:permission_handler/permission_handler.dart';
import '../services/auth_service.dart';

class LoginScreen extends StatefulWidget {
  final AuthService auth;
  final VoidCallback onAuthenticated;

  const LoginScreen({
    super.key,
    required this.auth,
    required this.onAuthenticated,
  });

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  bool _joinMode = false;
  bool _busy = false;
  String? _error;

  final _idCtrl = TextEditingController();
  final _passCtrl = TextEditingController();
  final _joinCodeCtrl = TextEditingController();
  final _nameCtrl = TextEditingController();
  final _usernameCtrl = TextEditingController();

  @override
  void dispose() {
    _idCtrl.dispose();
    _passCtrl.dispose();
    _joinCodeCtrl.dispose();
    _nameCtrl.dispose();
    _usernameCtrl.dispose();
    super.dispose();
  }

  String _extractStoreJoinCode(String raw) {
    final trimmed = raw.trim();
    final uri = Uri.tryParse(trimmed);
    if (uri != null && uri.queryParameters['code'] != null && uri.queryParameters['code']!.trim().isNotEmpty) {
      return uri.queryParameters['code']!.trim().toUpperCase();
    }
    return trimmed.toUpperCase();
  }

  Future<void> _scanStoreCodeQr() async {
    var camStatus = await Permission.camera.status;
    if (!camStatus.isGranted) {
      camStatus = await Permission.camera.request();
    }
    if (!mounted) return;
    if (!camStatus.isGranted) {
      setState(() => _error = 'Izin kamera diperlukan untuk memindai QR Kode Toko.');
      return;
    }

    final scanned = await showModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) {
        bool handled = false;
        return SizedBox(
          height: MediaQuery.of(ctx).size.height * 0.65,
          child: Column(
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 14, 8, 8),
                child: Row(
                  children: [
                    const Expanded(
                      child: Text(
                        'Pindai QR Kode Toko',
                        style: TextStyle(fontWeight: FontWeight.w700, fontSize: 16),
                      ),
                    ),
                    IconButton(
                      icon: const Icon(Icons.close),
                      onPressed: () => Navigator.pop(ctx),
                    ),
                  ],
                ),
              ),
              Expanded(
                child: MobileScanner(
                  onDetect: (capture) {
                    if (handled || capture.barcodes.isEmpty) return;
                    final val = capture.barcodes.first.rawValue;
                    if (val != null && val.trim().isNotEmpty) {
                      handled = true;
                      Navigator.pop(ctx, val);
                    }
                  },
                ),
              ),
            ],
          ),
        );
      },
    );

    if (scanned != null && mounted) {
      setState(() {
        _joinMode = true;
        _joinCodeCtrl.text = _extractStoreJoinCode(scanned);
        _error = null;
      });
    }
  }

  Future<void> _submit() async {
    if (_joinMode) {
      if (_joinCodeCtrl.text.trim().length < 3 ||
          _nameCtrl.text.trim().length < 2 ||
          _usernameCtrl.text.trim().length < 3 ||
          !_idCtrl.text.contains('@') ||
          _passCtrl.text.length < 6) {
        setState(() => _error = 'Lengkapi Kode Toko, Nama, Username (min. 3 karakter), Email, dan Password (min. 6 karakter).');
        return;
      }
    } else if (_idCtrl.text.trim().isEmpty || _passCtrl.text.isEmpty) {
      setState(() => _error = 'Masukkan email/username dan password.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      if (_joinMode) {
        await widget.auth.joinWithStoreCode(
          joinCode: _joinCodeCtrl.text,
          fullName: _nameCtrl.text,
          username: _usernameCtrl.text,
          email: _idCtrl.text,
          password: _passCtrl.text,
        );
      } else {
        await widget.auth.login(
          identifier: _idCtrl.text,
          password: _passCtrl.text,
        );
      }
      if (mounted) widget.onAuthenticated();
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(24),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 400),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      Container(
                        width: 48,
                        height: 48,
                        alignment: Alignment.center,
                        decoration: BoxDecoration(
                          color: cs.primary,
                          borderRadius: BorderRadius.circular(14),
                        ),
                        child: const Icon(Icons.verified_user_rounded, color: Colors.white, size: 26),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              'AiraPay Presensi',
                              style: Theme.of(context).textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.w700),
                            ),
                            Text(
                              'Aplikasi Karyawan Native',
                              style: Theme.of(context).textTheme.bodySmall,
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 16),
                  Text(
                    _joinMode
                        ? 'Daftar karyawan baru dengan Kode Toko dari Owner.'
                        : 'Masuk terlebih dahulu untuk membuka kamera Pindai QR absensi & rekap upah harian.',
                    style: Theme.of(context).textTheme.bodySmall,
                  ),
                  const SizedBox(height: 18),
                  SegmentedButton<bool>(
                    segments: const [
                      ButtonSegment(value: false, label: Text('Masuk')),
                      ButtonSegment(value: true, label: Text('Kode Toko')),
                    ],
                    selected: {_joinMode},
                    onSelectionChanged: (s) => setState(() {
                      _joinMode = s.first;
                      _error = null;
                    }),
                  ),
                  const SizedBox(height: 18),
                  if (_error != null)
                    Container(
                      margin: const EdgeInsets.only(bottom: 14),
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: cs.errorContainer,
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: Text(_error!, style: TextStyle(color: cs.onErrorContainer, fontSize: 13)),
                    ),
                  if (_joinMode) ...[
                    TextField(
                      controller: _joinCodeCtrl,
                      textCapitalization: TextCapitalization.characters,
                      decoration: InputDecoration(
                        labelText: 'Kode Toko',
                        hintText: 'Contoh: AIRA-1234',
                        border: const OutlineInputBorder(),
                        suffixIcon: IconButton(
                          tooltip: 'Pindai QR Kode Toko',
                          icon: const Icon(Icons.qr_code_scanner_rounded),
                          onPressed: _busy ? null : _scanStoreCodeQr,
                        ),
                      ),
                    ),
                    const SizedBox(height: 12),
                    TextField(
                      controller: _nameCtrl,
                      decoration: const InputDecoration(
                        labelText: 'Nama Lengkap',
                        border: OutlineInputBorder(),
                      ),
                    ),
                    const SizedBox(height: 12),
                    TextField(
                      controller: _usernameCtrl,
                      decoration: const InputDecoration(
                        labelText: 'Username',
                        hintText: 'Contoh: budi.barista',
                        border: OutlineInputBorder(),
                      ),
                    ),
                    const SizedBox(height: 12),
                  ],
                  TextField(
                    controller: _idCtrl,
                    keyboardType: TextInputType.emailAddress,
                    decoration: InputDecoration(
                      labelText: _joinMode ? 'Email' : 'Email atau Username',
                      border: const OutlineInputBorder(),
                    ),
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: _passCtrl,
                    obscureText: true,
                    decoration: const InputDecoration(
                      labelText: 'Password',
                      border: OutlineInputBorder(),
                    ),
                  ),
                  const SizedBox(height: 20),
                  FilledButton(
                    onPressed: _busy ? null : _submit,
                    style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(48)),
                    child: _busy
                        ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2))
                        : Text(_joinMode ? 'Gabung & Masuk' : 'Masuk'),
                  ),
                  const SizedBox(height: 12),
                  Text(
                    'Kamera Pindai QR absensi akan aktif di tab Pindai QR setelah Anda masuk.',
                    textAlign: TextAlign.center,
                    style: Theme.of(context).textTheme.bodySmall,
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
