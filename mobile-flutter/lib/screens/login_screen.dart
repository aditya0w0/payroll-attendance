import 'package:material_ui/material_ui.dart';
import 'package:mobile_scanner/mobile_scanner.dart';
import 'package:permission_handler/permission_handler.dart';
import '../core/api_client.dart';
import '../services/auth_service.dart';
import '../theme/apple_hig.dart';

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
  bool _busy = false;
  bool _passkeyBusy = false;
  String? _error;

  final _codeCtrl = TextEditingController();

  @override
  void dispose() {
    _codeCtrl.dispose();
    super.dispose();
  }

  Future<void> _submitCode([String? overrideCode]) async {
    final raw = (overrideCode ?? _codeCtrl.text).trim();
    if (raw.length < 3) {
      setState(() => _error = 'Masukkan kode toko / kode login dari Admin atau pindai QR.');
      return;
    }

    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final res = await widget.auth.pairWithCode(raw);
      if (!mounted) return;
      if (res['requiresProfile'] == true) {
        setState(() => _busy = false);
        await _promptNewEmployeeRegistration(res);
        return;
      }
      widget.onAuthenticated();
    } catch (e) {
      if (mounted) setState(() => _error = friendlyErrorMessage(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _promptNewEmployeeRegistration(Map<String, dynamic> storeInfo) async {
    final joinCode = storeInfo['joinCode']?.toString() ?? '';
    final org = (storeInfo['organization'] as Map<String, dynamic>?) ?? {};
    final orgName = org['name']?.toString() ?? 'Toko AiraPay';
    final shifts = (storeInfo['shifts'] as List<dynamic>? ?? [])
        .whereType<Map<String, dynamic>>()
        .toList();

    final nameCtrl = TextEditingController();
    final posCtrl = TextEditingController();
    String? selectedShiftId = shifts.isNotEmpty ? shifts.first['id']?.toString() : null;
    String? dialogError;
    bool submitting = false;

    final joined = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) {
        return StatefulBuilder(
          builder: (ctx, setModalState) {
            return SafeArea(
              top: false,
              child: SingleChildScrollView(
                padding: EdgeInsets.fromLTRB(
                  20,
                  20,
                  20,
                  MediaQuery.of(ctx).viewInsets.bottom + 24,
                ),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(
                      'Daftar Karyawan Baru',
                      style: Theme.of(ctx).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w700),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      joinCode.isNotEmpty
                          ? 'Bergabung ke $orgName ($joinCode) tanpa kata sandi.'
                          : 'Bergabung ke $orgName tanpa kata sandi.',
                      style: Theme.of(ctx).textTheme.bodySmall,
                    ),
                    const SizedBox(height: 16),
                    if (dialogError != null)
                      Container(
                        margin: const EdgeInsets.only(bottom: 12),
                        padding: const EdgeInsets.all(10),
                        decoration: BoxDecoration(
                          color: Theme.of(ctx).colorScheme.errorContainer,
                          borderRadius: BorderRadius.circular(12),
                        ),
                        child: Text(
                          dialogError!,
                          style: TextStyle(
                            color: Theme.of(ctx).colorScheme.onErrorContainer,
                            fontSize: 12.5,
                          ),
                        ),
                      ),
                    TextField(
                      controller: nameCtrl,
                      textCapitalization: TextCapitalization.words,
                      autofocus: true,
                      decoration: const InputDecoration(
                        labelText: 'Nama Lengkap',
                        hintText: 'Masukkan nama lengkap Anda',
                      ),
                    ),
                    const SizedBox(height: 12),
                    TextField(
                      controller: posCtrl,
                      textCapitalization: TextCapitalization.words,
                      decoration: const InputDecoration(
                        labelText: 'Posisi (opsional)',
                        hintText: 'Jabatan atau divisi kerja',
                      ),
                    ),
                    if (shifts.length > 1) ...[
                      const SizedBox(height: 12),
                      DropdownButtonFormField<String>(
                        isExpanded: true,
                        initialValue: selectedShiftId,
                        decoration: const InputDecoration(
                          labelText: 'Shift Kerja',
                        ),
                        items: shifts
                            .map(
                              (s) {
                                final sName = cleanShiftName(s['name']?.toString());
                                final start = s['startTime']?.toString().trim() ?? '';
                                final end = s['endTime']?.toString().trim() ?? '';
                                final label = (start.isNotEmpty && end.isNotEmpty)
                                    ? '$sName ($start - $end)'
                                    : sName;
                                return DropdownMenuItem<String>(
                                  value: s['id']?.toString(),
                                  child: Text(label, overflow: TextOverflow.ellipsis),
                                );
                              },
                            )
                            .toList(),
                        onChanged: (v) => setModalState(() => selectedShiftId = v),
                      ),
                    ],
                    const SizedBox(height: 18),
                    SizedBox(
                      height: 48,
                      child: FilledButton(
                        onPressed: submitting
                            ? null
                            : () async {
                                if (nameCtrl.text.trim().length < 2) {
                                  setModalState(() => dialogError = 'Masukkan nama lengkap minimal 2 karakter.');
                                  return;
                                }
                                setModalState(() {
                                  submitting = true;
                                  dialogError = null;
                                });
                                try {
                                  await widget.auth.pairWithCode(
                                    joinCode,
                                    fullName: nameCtrl.text.trim(),
                                    position: posCtrl.text.trim(),
                                    shiftId: selectedShiftId,
                                  );
                                  if (ctx.mounted) Navigator.pop(ctx, true);
                                } catch (e) {
                                  setModalState(() {
                                    submitting = false;
                                    dialogError = friendlyErrorMessage(e);
                                  });
                                }
                              },
                        child: submitting
                            ? const SizedBox(
                                width: 20,
                                height: 20,
                                child: CircularProgressIndicator(strokeWidth: 2),
                              )
                            : const Text('Gabung & Masuk'),
                      ),
                    ),
                  ],
                ),
              ),
            );
          },
        );
      },
    );

    nameCtrl.dispose();
    posCtrl.dispose();

    if (joined == true && mounted) {
      widget.onAuthenticated();
    }
  }

  Future<void> _scanPairingQr() async {
    var camStatus = await Permission.camera.status;
    if (!camStatus.isGranted) {
      camStatus = await Permission.camera.request();
    }
    if (!mounted) return;
    if (!camStatus.isGranted) {
      setState(() {
        _error = camStatus.isPermanentlyDenied
            ? 'Izin kamera ditolak permanen. Buka Pengaturan aplikasi untuk mengaktifkan kamera.'
            : 'Izin kamera diperlukan untuk memindai QR Login dari Admin.';
      });
      return;
    }

    final scannerCtrl = MobileScannerController(
      formats: const [BarcodeFormat.qrCode],
    );
    String? scanned;
    try {
      scanned = await showModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) {
        bool handled = false;
        return SizedBox(
          height: MediaQuery.of(ctx).size.height * 0.72,
          child: Column(
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 14, 8, 8),
                child: Row(
                  children: [
                    const Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            'Pindai QR Login dari Admin',
                            style: TextStyle(fontWeight: FontWeight.w700, fontSize: 16),
                          ),
                          SizedBox(height: 2),
                          Text(
                            'Arahkan ke QR Karyawan di aplikasi AiraPay Admin',
                            style: TextStyle(fontSize: 12),
                          ),
                        ],
                      ),
                    ),
                    IconButton(
                      tooltip: 'Tutup pemindai QR',
                      icon: const Icon(Icons.close),
                      onPressed: () => Navigator.pop(ctx),
                    ),
                  ],
                ),
              ),
              Expanded(
                child: Stack(
                  fit: StackFit.expand,
                  children: [
                    MobileScanner(
                      controller: scannerCtrl,
                      onDetect: (capture) {
                        if (handled || capture.barcodes.isEmpty) return;
                        final val = capture.barcodes.first.rawValue;
                        if (val != null && val.trim().isNotEmpty) {
                          handled = true;
                          Navigator.pop(ctx, val.trim());
                        }
                      },
                      errorBuilder: (BuildContext context, MobileScannerException error) {
                        return Center(
                          child: Padding(
                            padding: const EdgeInsets.all(24),
                            child: Text(
                              formatScannerErrorCode(error.errorCode.name),
                              textAlign: TextAlign.center,
                            ),
                          ),
                        );
                      },
                    ),
                    IgnorePointer(
                      child: LayoutBuilder(
                        builder: (context, constraints) {
                          final boxSize =
                              (constraints.biggest.shortestSide * 0.65).clamp(140.0, 220.0);
                          return Center(
                            child: Container(
                              width: boxSize,
                              height: boxSize,
                              decoration: BoxDecoration(
                                border: Border.all(
                                  color: Colors.white.withValues(alpha: 0.85),
                                  width: 2.5,
                                ),
                                borderRadius: BorderRadius.circular(16),
                              ),
                            ),
                          );
                        },
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        );
      },
    );
    } finally {
      scannerCtrl.dispose();
    }

    if (scanned != null && mounted) {
      await _submitCode(scanned);
    }
  }

  Future<void> _loginPasskey([String? identifier]) async {
    setState(() {
      _passkeyBusy = true;
      _error = null;
    });
    try {
      await widget.auth.loginWithPasskey(identifier: identifier);
      if (mounted) widget.onAuthenticated();
    } on ApiException catch (e) {
      if (!mounted) return;
      if (e.code == 'PASSKEY_NEEDS_IDENTIFIER' && (identifier == null || identifier.trim().isEmpty)) {
        setState(() => _passkeyBusy = false);
        final entered = await _promptPasskeyIdentifier();
        if (entered != null && entered.isNotEmpty && mounted) {
          await _loginPasskey(entered);
        }
        return;
      }
      setState(() => _error = e.message);
    } catch (e) {
      if (mounted) {
        setState(() => _error = e.toString());
      }
    } finally {
      if (mounted) setState(() => _passkeyBusy = false);
    }
  }

  Future<String?> _promptPasskeyIdentifier() async {
    final ctrl = TextEditingController();
    String? err;
    final res = await showModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) {
        return StatefulBuilder(
          builder: (ctx, setModalState) {
            return SafeArea(
              top: false,
              child: SingleChildScrollView(
                padding: EdgeInsets.fromLTRB(
                  20,
                  20,
                  20,
                  MediaQuery.of(ctx).viewInsets.bottom + 24,
                ),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(
                      'Identitas Akun Passkey',
                      style: Theme.of(ctx).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      'Masukkan email, username, atau ID karyawan untuk memuat Passkey perangkat ini.',
                      style: Theme.of(ctx).textTheme.bodySmall,
                    ),
                    const SizedBox(height: 14),
                    TextField(
                      controller: ctrl,
                      autofocus: true,
                      keyboardType: TextInputType.emailAddress,
                      decoration: InputDecoration(
                        labelText: 'Email / Username / ID Karyawan',
                        hintText: 'email@domain.com atau EMP-001',
                        errorText: err,
                      ),
                      onSubmitted: (_) {
                        final v = ctrl.text.trim();
                        if (v.length < 2) {
                          setModalState(() => err = 'Masukkan email, username, atau ID karyawan.');
                        } else {
                          Navigator.pop(ctx, v);
                        }
                      },
                    ),
                    const SizedBox(height: 14),
                    SizedBox(
                      height: 48,
                      child: FilledButton.icon(
                        onPressed: () {
                          final v = ctrl.text.trim();
                          if (v.length < 2) {
                            setModalState(() => err = 'Masukkan email, username, atau ID karyawan.');
                            return;
                          }
                          Navigator.pop(ctx, v);
                        },
                        icon: const Icon(Icons.fingerprint_rounded, size: 20),
                        label: const Text('Lanjutkan dengan Passkey'),
                      ),
                    ),
                  ],
                ),
              ),
            );
          },
        );
      },
    );
    ctrl.dispose();
    return res;
  }

  @override
  Widget build(BuildContext context) {
    final p = HigPalette.of(context);
    final anyBusy = _busy || _passkeyBusy;

    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(22),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 400),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Center(
                    child: Container(
                      width: 60,
                      height: 60,
                      alignment: Alignment.center,
                      decoration: BoxDecoration(
                        color: p.accentSolid,
                        borderRadius: BorderRadius.circular(16),
                      ),
                      child: const Icon(Icons.shield_rounded, color: Colors.white, size: 30),
                    ),
                  ),
                  const SizedBox(height: 16),
                  Text(
                    'AiraPay Presensi',
                    textAlign: TextAlign.center,
                    style: TextStyle(
                      fontSize: 25,
                      fontWeight: FontWeight.w700,
                      letterSpacing: -0.5,
                      color: p.ink,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    'Masuk tanpa kata sandi · QR, Kode, atau Passkey',
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 13, color: p.muted),
                  ),
                  const SizedBox(height: 24),

                  if (_error != null)
                    Container(
                      margin: const EdgeInsets.only(bottom: 16),
                      padding: const EdgeInsets.all(13),
                      decoration: BoxDecoration(
                        color: p.redTint,
                        borderRadius: BorderRadius.circular(14),
                        border: Border.all(color: p.red.withValues(alpha: 0.25)),
                      ),
                      child: Text(
                        _error!,
                        style: TextStyle(color: p.red, fontSize: 13, fontWeight: FontWeight.w500),
                      ),
                    ),

                  HigCard(
                    padding: const EdgeInsets.all(18),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        SizedBox(
                          height: 50,
                          child: FilledButton.icon(
                            onPressed: anyBusy ? null : _scanPairingQr,
                            icon: const Icon(Icons.qr_code_scanner_rounded, size: 20),
                            label: const Text('Pindai QR Login dari Admin'),
                          ),
                        ),
                        const SizedBox(height: 16),
                        Row(
                          children: [
                            Expanded(child: Divider(color: p.separator)),
                            Padding(
                              padding: const EdgeInsets.symmetric(horizontal: 12),
                              child: Text(
                                'atau masukkan kode',
                                style: TextStyle(fontSize: 12, color: p.muted),
                              ),
                            ),
                            Expanded(child: Divider(color: p.separator)),
                          ],
                        ),
                        const SizedBox(height: 14),
                        TextField(
                          controller: _codeCtrl,
                          enabled: !anyBusy,
                          textCapitalization: TextCapitalization.characters,
                          textAlign: TextAlign.center,
                          style: TextStyle(
                            fontSize: 18,
                            fontWeight: FontWeight.w700,
                            letterSpacing: 2.2,
                            color: p.ink,
                          ),
                          decoration: const InputDecoration(
                            labelText: 'Kode Toko / Kode Login Admin',
                            hintText: 'AIRA-1234 atau K7M4-9P2X',
                          ),
                          onSubmitted: (_) => _submitCode(),
                        ),
                        const SizedBox(height: 12),
                        SizedBox(
                          height: 46,
                          child: OutlinedButton(
                            onPressed: anyBusy ? null : () => _submitCode(),
                            child: _busy
                                ? const SizedBox(
                                    width: 18,
                                    height: 18,
                                    child: CircularProgressIndicator.adaptive(strokeWidth: 2),
                                  )
                                : const Text('Masuk dengan Kode'),
                          ),
                        ),
                      ],
                    ),
                  ),

                  const SizedBox(height: 14),
                  SizedBox(
                    height: 48,
                    child: OutlinedButton.icon(
                      onPressed: anyBusy ? null : _loginPasskey,
                      icon: _passkeyBusy
                          ? const SizedBox(
                              width: 18,
                              height: 18,
                              child: CircularProgressIndicator.adaptive(strokeWidth: 2),
                            )
                          : Icon(Icons.fingerprint_rounded, color: p.accent),
                      label: const Text('Pulihkan dengan Passkey'),
                    ),
                  ),
                  const SizedBox(height: 14),
                  Text(
                    'Aplikasi terhapus tidak sengaja? Gunakan Passkey.\nGanti HP baru? Minta Kode Ganti HP ke Admin.',
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 12, color: p.muted, height: 1.45),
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
