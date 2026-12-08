# AiraPay Employee Mobile (Flutter)

Native Android & iOS client scaffold wired directly to the live AiraPay cloud backend (`https://airapay-app.vercel.app`).

## Features
- **Single-Device Hardware Binding** backed by Android Keystore / iOS Keychain (`flutter_secure_storage`)
- **Native OS Mock-Location Detection** via `geolocator` (`position.isMocked` sent directly to `/api/qr/scan`)
- **Live Dynamic QR Scanner** (`mobile_scanner`) with fresh-QR Early Check-Out flow
- **Biometric Gate** (`local_auth` — Face ID / Touch ID / Android Biometrics)
- **Store Join Code Onboarding** (`/api/join`), Daily Dashboard (`/api/employee/dashboard`), and Attendance History (`/api/employee/history`)

## Setup & Build

1. Install the Flutter SDK (`>= 3.24`) and generate the native `android/` and `ios/` platform wrappers:
   ```bash
   cd mobile-flutter
   flutter create . --platforms=android,ios --org com.airapay --project-name airapay_employee
   flutter pub get
   ```
2. Add Camera & Location permissions:
   - **Android (`android/app/src/main/AndroidManifest.xml`)**: `CAMERA`, `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`, `USE_BIOMETRIC`
   - **iOS (`ios/Runner/Info.plist`)**: `NSCameraUsageDescription`, `NSLocationWhenInUseUsageDescription`, `NSFaceIDUsageDescription`
3. Run or build release binaries:
   ```bash
   # Run against production backend
   flutter run

   # Build release Android APK
   flutter build apk --release

   # Build release iOS IPA (requires Apple Developer signing)
   flutter build ipa --release
   ```
   To target a staging backend, pass `--dart-define=API_BASE_URL=https://your-domain.com`.
