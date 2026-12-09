import 'package:flutter/material.dart';
import 'core/api_client.dart';
import 'services/auth_service.dart';
import 'services/attendance_service.dart';
import 'services/update_service.dart';
import 'screens/login_screen.dart';
import 'screens/home_shell.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const AiraPayEmployeeApp());
}

class AiraPayEmployeeApp extends StatefulWidget {
  const AiraPayEmployeeApp({super.key});

  @override
  State<AiraPayEmployeeApp> createState() => _AiraPayEmployeeAppState();
}

class _AiraPayEmployeeAppState extends State<AiraPayEmployeeApp> {
  final ApiClient _api = ApiClient();
  late final AuthService _auth = AuthService(_api);
  late final AttendanceService _attendance = AttendanceService(_api);
  late final UpdateService _updater = UpdateService(_api);

  bool _booting = true;
  bool _authenticated = false;

  @override
  void initState() {
    super.initState();
    _api.onUnauthorized = () {
      if (mounted) {
        setState(() => _authenticated = false);
      }
    };
    _bootstrap();
  }

  Future<void> _bootstrap() async {
    final ok = await _auth.hasSession();
    if (mounted) {
      setState(() {
        _authenticated = ok;
        _booting = false;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'AiraPay Employee',
      debugShowCheckedModeBanner: false,
      themeMode: ThemeMode.system,
      theme: ThemeData(
        useMaterial3: true,
        colorSchemeSeed: const Color(0xFF0071E3),
        brightness: Brightness.light,
        scaffoldBackgroundColor: const Color(0xFFF5F5F7),
      ),
      darkTheme: ThemeData(
        useMaterial3: true,
        colorSchemeSeed: const Color(0xFF0A84FF),
        brightness: Brightness.dark,
        scaffoldBackgroundColor: const Color(0xFF0B0F19),
      ),
      home: _booting
          ? const Scaffold(body: Center(child: CircularProgressIndicator()))
          : _authenticated
              ? HomeShell(
                  auth: _auth,
                  attendance: _attendance,
                  updater: _updater,
                  onSignedOut: () => setState(() => _authenticated = false),
                )
              : LoginScreen(
                  auth: _auth,
                  onAuthenticated: () => setState(() => _authenticated = true),
                ),
    );
  }
}
