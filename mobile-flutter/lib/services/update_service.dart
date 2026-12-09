import 'dart:io';
import 'package:http/http.dart' as http;
import 'package:open_filex/open_filex.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:path_provider/path_provider.dart';
import 'package:permission_handler/permission_handler.dart';
import '../core/api_client.dart';

class MobileUpdateInfo {
  final String currentVersion;
  final String latestVersion;
  final bool hasUpdate;
  final String? downloadUrl;
  final String? fileName;
  final String notes;
  final int sizeBytes;

  const MobileUpdateInfo({
    required this.currentVersion,
    required this.latestVersion,
    required this.hasUpdate,
    this.downloadUrl,
    this.fileName,
    this.notes = '',
    this.sizeBytes = 0,
  });
}

class UpdateService {
  final ApiClient api;

  UpdateService(this.api);

  static int compareSemver(String a, String b) {
    final pa = a.split('+').first.split('.').map((s) => int.tryParse(s) ?? 0).toList();
    final pb = b.split('+').first.split('.').map((s) => int.tryParse(s) ?? 0).toList();
    final len = pa.length > pb.length ? pa.length : pb.length;
    for (var i = 0; i < len; i++) {
      final da = i < pa.length ? pa[i] : 0;
      final db = i < pb.length ? pb[i] : 0;
      if (da != db) return da - db;
    }
    return 0;
  }

  Future<String> getInstalledVersion() async {
    try {
      final info = await PackageInfo.fromPlatform();
      return info.version;
    } catch (_) {
      return '1.0.6';
    }
  }

  Future<MobileUpdateInfo> checkForUpdate() async {
    final current = await getInstalledVersion();
    final res = await api.request('GET', '/api/mobile/latest', authenticated: false);
    final latest = res['version']?.toString() ?? current;
    final downloadUrl = res['downloadUrl']?.toString();
    final hasUpdate = downloadUrl != null &&
        downloadUrl.isNotEmpty &&
        compareSemver(latest, current) > 0;

    return MobileUpdateInfo(
      currentVersion: current,
      latestVersion: latest,
      hasUpdate: hasUpdate,
      downloadUrl: downloadUrl,
      fileName: res['fileName']?.toString() ?? 'AiraPay-Employee-v$latest.apk',
      notes: res['notes']?.toString() ?? '',
      sizeBytes: (res['sizeBytes'] as num?)?.toInt() ?? 0,
    );
  }

  /// Downloads the permanently release-signed APK and launches Android's native PackageInstaller.
  Future<void> downloadAndInstall({
    required MobileUpdateInfo info,
    required void Function(double progress) onProgress,
  }) async {
    final url = info.downloadUrl;
    if (url == null || url.isEmpty) {
      throw ApiException(statusCode: 400, message: 'Tautan unduhan update tidak tersedia.');
    }

    if (Platform.isAndroid) {
      try {
        final installPerm = await Permission.requestInstallPackages.status;
        if (!installPerm.isGranted) {
          await Permission.requestInstallPackages.request();
        }
      } catch (_) {}
    }

    final client = http.Client();
    try {
      final req = http.Request('GET', Uri.parse(url));
      final streamed = await client.send(req).timeout(const Duration(seconds: 45));
      if (streamed.statusCode >= 400) {
        throw ApiException(
          statusCode: streamed.statusCode,
          message: 'Gagal mengunduh APK (HTTP ${streamed.statusCode}).',
        );
      }

      final total = streamed.contentLength ?? info.sizeBytes;
      final dir = await getTemporaryDirectory();
      final safeName = (info.fileName ?? 'AiraPay-Employee-update.apk').replaceAll(RegExp(r'[^a-zA-Z0-9._-]'), '_');
      final file = File('${dir.path}/$safeName');
      final sink = file.openWrite();

      var received = 0;
      await for (final chunk in streamed.stream) {
        sink.add(chunk);
        received += chunk.length;
        if (total > 0) {
          onProgress((received / total).clamp(0.0, 1.0));
        }
      }
      await sink.flush();
      await sink.close();
      onProgress(1.0);

      final result = await OpenFilex.open(
        file.path,
        type: 'application/vnd.android.package-archive',
      );
      if (result.type != ResultType.done) {
        throw ApiException(
          statusCode: 500,
          message: 'Gagal membuka installer Android: ${result.message}. Pastikan izin "Pasang aplikasi tak dikenal" aktif untuk AiraPay.',
        );
      }
    } finally {
      client.close();
    }
  }
}
