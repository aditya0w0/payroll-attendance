import 'package:material_ui/material_ui.dart';
import 'core/api_client.dart';
import 'services/auth_service.dart';
import 'services/attendance_service.dart';
import 'services/update_service.dart';
import 'screens/login_screen.dart';
import 'screens/home_shell.dart';
import 'theme/apple_hig.dart';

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
  static final ThemeData _lightTheme = buildAppleHigTheme(Brightness.light);
  static final ThemeData _darkTheme = buildAppleHigTheme(Brightness.dark);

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
      _attendance.invalidateAttendanceCaches();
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
      title: 'AiraPay',
      debugShowCheckedModeBanner: false,
      themeMode: ThemeMode.system,
      theme: _lightTheme,
      darkTheme: _darkTheme,
      builder: (context, child) {
        if (child == null) return const SizedBox.shrink();
        return MaterialUiCompatibilityBridge(child: child);
      },
      home: _booting
          ? const Scaffold(
              body: Center(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    CircularProgressIndicator.adaptive(),
                    SizedBox(height: 12),
                    Text('Memuat sesi AiraPay...'),
                  ],
                ),
              ),
            )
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
