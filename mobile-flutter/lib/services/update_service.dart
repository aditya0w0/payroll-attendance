import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:isolate';
import 'package:crypto/crypto.dart';
import 'package:http/http.dart' as http;
import 'package:open_filex/open_filex.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:path_provider/path_provider.dart';
import 'package:permission_handler/permission_handler.dart';
import '../core/api_client.dart';

class MobileUpdateInfo {
  final String currentVersion;
  final String latestVersion;
  final String channel;
  final bool hasUpdate;
  final String? downloadUrl;
  final String? sha256Url;
  final String? fileName;
  final String notes;
  final int sizeBytes;

  const MobileUpdateInfo({
    required this.currentVersion,
    required this.latestVersion,
    this.channel = 'stable',
    required this.hasUpdate,
    this.downloadUrl,
    this.sha256Url,
    this.fileName,
    this.notes = '',
    this.sizeBytes = 0,
  });
}

class UpdateService {
  static const _releasesApiUrl =
      'https://api.github.com/repos/aditya0w0/airapay-releases/releases?per_page=25';

  final ApiClient api;

  UpdateService(this.api);

  static String? parseSha256Text(String raw) {
    final match = RegExp(r'\b([a-fA-F0-9]{64})\b').firstMatch(raw.trim());
    return match?.group(1)?.toLowerCase();
  }

  static bool verifyBytesSha256(List<int> bytes, String expectedHex) {
    final actual = sha256.convert(bytes).toString().toLowerCase();
    return actual == expectedHex.trim().toLowerCase();
  }

  /// SemVer 2.0 comparator:
  /// `1.0.7 > 1.0.7-beta.2 > 1.0.7-beta.1 > 1.0.6`
  static int compareSemver(String a, String b) {
    final aNoBuild = a.trim().replaceFirst(RegExp(r'^[vV]+'), '').split('+').first;
    final bNoBuild = b.trim().replaceFirst(RegExp(r'^[vV]+'), '').split('+').first;

    final aDash = aNoBuild.indexOf('-');
    final bDash = bNoBuild.indexOf('-');

    final aCoreStr = aDash >= 0 ? aNoBuild.substring(0, aDash) : aNoBuild;
    final bCoreStr = bDash >= 0 ? bNoBuild.substring(0, bDash) : bNoBuild;
    final aPre = aDash >= 0 ? aNoBuild.substring(aDash + 1).split('.') : const <String>[];
    final bPre = bDash >= 0 ? bNoBuild.substring(bDash + 1).split('.') : const <String>[];

    final pa = aCoreStr.split('.').map((s) => int.tryParse(s) ?? 0).toList();
    final pb = bCoreStr.split('.').map((s) => int.tryParse(s) ?? 0).toList();
    final len = pa.length > pb.length ? pa.length : pb.length;
    for (var i = 0; i < len; i++) {
      final da = i < pa.length ? pa[i] : 0;
      final db = i < pb.length ? pb[i] : 0;
      if (da != db) return da - db;
    }

    if (aPre.isEmpty && bPre.isEmpty) return 0;
    if (aPre.isEmpty) return 1;
    if (bPre.isEmpty) return -1;

    final preLen = aPre.length > bPre.length ? aPre.length : bPre.length;
    for (var i = 0; i < preLen; i++) {
      if (i >= aPre.length) return -1;
      if (i >= bPre.length) return 1;
      final sa = aPre[i];
      final sb = bPre[i];
      final na = int.tryParse(sa);
      final nb = int.tryParse(sb);
      if (na != null && nb != null) {
        if (na != nb) return na - nb;
      } else {
        final cmp = sa.compareTo(sb);
        if (cmp != 0) return cmp;
      }
    }
    return 0;
  }

  Future<String> getChannel() => api.getUpdateChannel();

  Future<void> setChannel(String channel) => api.setUpdateChannel(channel);

  Future<String> getInstalledVersion() async {
    try {
      final info = await PackageInfo.fromPlatform();
      return info.version;
    } catch (_) {
      return '1.0.10';
    }
  }

  Future<Map<String, dynamic>?> _fetchLatestFromGitHub(String channel) async {
    final client = http.Client();
    try {
      final res = await client.get(
        Uri.parse(_releasesApiUrl),
        headers: const {
          'Accept': 'application/vnd.github+json',
          'User-Agent': 'AiraPayEmployeeFlutter/1.0',
        },
      ).timeout(const Duration(seconds: 10));
      if (res.statusCode < 200 || res.statusCode >= 300) return null;

      final decoded = jsonDecode(res.body);
      if (decoded is! List) return null;

      final candidates = <Map<String, dynamic>>[];
      for (final raw in decoded) {
        if (raw is! Map<String, dynamic>) continue;
        if (raw['draft'] == true) continue;
        final tag = raw['tag_name']?.toString() ?? '';
        if (!tag.startsWith('android-v')) continue;
        final ver = tag.substring('android-v'.length);
        final isBeta = raw['prerelease'] == true || ver.contains('-');
        if (channel == 'stable' && isBeta) continue;

        final assets = (raw['assets'] as List<dynamic>? ?? []).whereType<Map<String, dynamic>>();
        Map<String, dynamic>? apk;
        Map<String, dynamic>? sha;
        for (final asset in assets) {
          final name = asset['name']?.toString() ?? '';
          if (name.endsWith('.apk')) apk = asset;
          if (name.endsWith('.sha256')) sha = asset;
        }
        if (apk == null) continue;
        candidates.add({
          'version': ver,
          'downloadUrl': apk['browser_download_url']?.toString(),
          'fileName': apk['name']?.toString(),
          'sizeBytes': (apk['size'] as num?)?.toInt() ?? 0,
          'sha256Url': sha?['browser_download_url']?.toString(),
          'notes': (raw['body']?.toString() ?? '').trim(),
        });
      }

      if (candidates.isEmpty) return null;
      candidates.sort(
        (a, b) => compareSemver(b['version'].toString(), a['version'].toString()),
      );
      return candidates.first;
    } catch (_) {
      return null;
    } finally {
      client.close();
    }
  }

  Future<MobileUpdateInfo> checkForUpdate({String? channelOverride}) async {
    final current = await getInstalledVersion();
    final channel = channelOverride ?? await getChannel();

    Map<String, dynamic>? res;
    if (channel == 'beta') {
      // Query GitHub releases directly for Beta so prereleases work immediately regardless of backend deploy state
      res = await _fetchLatestFromGitHub('beta');
    }
    if (res == null) {
      try {
        res = await api.request('GET', '/api/mobile/latest?channel=$channel', authenticated: false);
      } on ApiException catch (e) {
        if (e.statusCode == 404 && e.body['available'] == false) {
          return MobileUpdateInfo(
            currentVersion: current,
            latestVersion: current,
            channel: channel,
            hasUpdate: false,
          );
        }
        // Fallback directly to public airapay-releases GitHub API if backend is rate-limited (502) or unreachable
        res = await _fetchLatestFromGitHub(channel);
        if (res == null) rethrow;
      } catch (_) {
        res = await _fetchLatestFromGitHub(channel);
        if (res == null) rethrow;
      }
    }

    final latest = res['version']?.toString() ?? current;
    final downloadUrl = res['downloadUrl']?.toString();
    final isBetaTag = latest.contains('-');
    final allowedByChannel = channel == 'beta' || !isBetaTag;
    final hasUpdate = allowedByChannel &&
        downloadUrl != null &&
        downloadUrl.isNotEmpty &&
        compareSemver(latest, current) > 0;

    return MobileUpdateInfo(
      currentVersion: current,
      latestVersion: latest,
      channel: channel,
      hasUpdate: hasUpdate,
      downloadUrl: downloadUrl,
      sha256Url: res['sha256Url']?.toString(),
      fileName: res['fileName']?.toString() ?? 'AiraPay-Employee-v$latest.apk',
      notes: res['notes']?.toString() ?? '',
      sizeBytes: (res['sizeBytes'] as num?)?.toInt() ?? 0,
    );
  }

  /// Downloads the permanently release-signed APK, verifies SHA-256 integrity
  /// when a `.sha256` sidecar is published, and launches Android PackageInstaller.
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
      String? expectedSha256;
      final shaUrl = info.sha256Url;
      if (shaUrl != null && shaUrl.isNotEmpty) {
        try {
          final shaRes = await client.get(Uri.parse(shaUrl)).timeout(const Duration(seconds: 15));
          if (shaRes.statusCode >= 200 && shaRes.statusCode < 300) {
            expectedSha256 = parseSha256Text(shaRes.body);
          }
        } catch (_) {}
      }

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
      final safeName = (info.fileName ?? 'AiraPay-Employee-update.apk')
          .replaceAll(RegExp(r'[^a-zA-Z0-9._-]'), '_');
      final file = File('${dir.path}/$safeName');
      final sink = file.openWrite();

      var received = 0;
      var lastReportedPct = -1;
      await for (final chunk in streamed.stream) {
        sink.add(chunk);
        received += chunk.length;
        if (total > 0) {
          final progress = (received / total).clamp(0.0, 1.0);
          final pct = (progress * 50).floor(); // Throttle UI rebuilds to max 50 ticks (every 2%)
          if (pct != lastReportedPct) {
            lastReportedPct = pct;
            onProgress(progress);
          }
        }
      }
      await sink.flush();
      await sink.close();

      if (expectedSha256 != null) {
        final filePath = file.path;
        final actualHex = await Isolate.run(() async {
          final digest = await sha256.bind(File(filePath).openRead()).first;
          return digest.toString().toLowerCase();
        });
        if (actualHex != expectedSha256) {
          try {
            await file.delete();
          } catch (_) {}
          throw ApiException(
            statusCode: 422,
            code: 'APK_CHECKSUM_MISMATCH',
            message:
                'File update APK korup atau tidak cocok checksum SHA-256. Silakan coba unduh ulang.',
          );
        }
      }

      onProgress(1.0);

      final result = await OpenFilex.open(
        file.path,
        type: 'application/vnd.android.package-archive',
      );
      if (result.type != ResultType.done) {
        final reason = switch (result.type) {
          ResultType.permissionDenied =>
            'Izin pemasangan aplikasi ditolak. Aktifkan izin "Pasang aplikasi tak dikenal" untuk AiraPay.',
          ResultType.fileNotFound => 'File pemasangan APK tidak ditemukan. Silakan unduh ulang.',
          ResultType.noAppToOpen => 'Perangkat tidak menemukan pemasang paket Android.',
          _ => 'Gagal membuka pemasang Android. Pastikan izin "Pasang aplikasi tak dikenal" aktif.',
        };
        throw ApiException(statusCode: 500, message: reason);
      }
    } on ApiException {
      rethrow;
    } on TimeoutException {
      throw ApiException(
        statusCode: 408,
        message: 'Unduhan APK kehabisan waktu. Coba lagi saat koneksi stabil.',
      );
    } on SocketException {
      throw ApiException(
        statusCode: 0,
        message: 'Tidak ada koneksi internet saat mengunduh pembaruan.',
      );
    } on http.ClientException {
      throw ApiException(
        statusCode: 0,
        message: 'Koneksi terputus saat mengunduh pembaruan. Silakan coba lagi.',
      );
    } finally {
      client.close();
    }
  }
}
