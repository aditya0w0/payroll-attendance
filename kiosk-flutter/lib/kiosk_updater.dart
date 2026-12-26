import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:http/http.dart' as http;
import 'package:open_filex/open_filex.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:path_provider/path_provider.dart';
import 'package:permission_handler/permission_handler.dart';

class KioskUpdateInfo {
  final String currentVersion;
  final String latestVersion;
  final bool hasUpdate;
  final String? downloadUrl;
  final String? sha256Url;
  final String? fileName;
  final String notes;
  final int sizeBytes;

  const KioskUpdateInfo({
    required this.currentVersion,
    required this.latestVersion,
    required this.hasUpdate,
    this.downloadUrl,
    this.sha256Url,
    this.fileName,
    this.notes = '',
    this.sizeBytes = 0,
  });
}

class KioskUpdateService {
  static const _githubReleasesApiUrl =
      'https://api.github.com/repos/aditya0w0/airapay-releases/releases?per_page=25';

  static List<int> _parseCore(String raw) {
    final cleaned = raw.trim().replaceFirst(RegExp(r'^(kiosk-)?v', caseSensitive: false), '');
    final core = cleaned.split('+').first.split('-').first;
    final parts = core.split('.');
    return List<int>.generate(
      3,
      (i) => i < parts.length ? (int.tryParse(parts[i]) ?? 0) : 0,
    );
  }

  /// Returns > 0 if [a] > [b], < 0 if [a] < [b], 0 if equal.
  static int compareSemver(String a, String b) {
    final pa = _parseCore(a);
    final pb = _parseCore(b);
    for (var i = 0; i < 3; i++) {
      if (pa[i] != pb[i]) return pa[i].compareTo(pb[i]);
    }
    return 0;
  }

  static String? parseSha256Text(String raw) {
    final m = RegExp(r'\b([a-fA-F0-9]{64})\b').firstMatch(raw);
    return m?.group(1)?.toLowerCase();
  }

  Future<String> getInstalledVersion() async {
    try {
      final info = await PackageInfo.fromPlatform();
      return info.version;
    } catch (_) {
      return '1.0.3';
    }
  }

  Future<Map<String, dynamic>?> _fetchLatestFromGitHub() async {
    final client = http.Client();
    try {
      final res = await client
          .get(
            Uri.parse(_githubReleasesApiUrl),
            headers: const {
              'Accept': 'application/vnd.github+json',
              'User-Agent': 'ZulkanKioskFlutter/1.0',
            },
          )
          .timeout(const Duration(seconds: 12));
      if (res.statusCode < 200 || res.statusCode >= 300) return null;

      final decoded = jsonDecode(res.body);
      if (decoded is! List) return null;

      Map<String, dynamic>? best;
      String? bestVersion;

      for (final item in decoded) {
        if (item is! Map<String, dynamic>) continue;
        if (item['draft'] == true || item['prerelease'] == true) continue;
        final tag = item['tag_name']?.toString() ?? '';
        if (!RegExp(r'^kiosk-v\d+\.\d+\.\d+$').hasMatch(tag)) continue;
        final ver = tag.replaceFirst('kiosk-v', '');
        final assets = item['assets'];
        if (assets is! List) continue;

        Map<String, dynamic>? apk;
        Map<String, dynamic>? sha;
        for (final rawAsset in assets) {
          if (rawAsset is! Map<String, dynamic>) continue;
          final name = rawAsset['name']?.toString() ?? '';
          if (apk == null && name.endsWith('.apk')) apk = rawAsset;
          if (sha == null && name.endsWith('.sha256')) sha = rawAsset;
        }
        if (apk == null) continue;

        if (bestVersion == null || compareSemver(ver, bestVersion) > 0) {
          bestVersion = ver;
          best = {
            'version': ver,
            'downloadUrl': apk['browser_download_url']?.toString(),
            'fileName': apk['name']?.toString(),
            'sizeBytes': apk['size'] ?? 0,
            'sha256Url': sha?['browser_download_url']?.toString(),
            'notes': item['body']?.toString() ?? '',
          };
        }
      }
      return best;
    } catch (_) {
      return null;
    } finally {
      client.close();
    }
  }

  Future<KioskUpdateInfo> checkForUpdate({required String serverUrl}) async {
    final current = await getInstalledVersion();
    Map<String, dynamic>? res;

    final client = http.Client();
    try {
      final apiRes = await client
          .get(
            Uri.parse('${serverUrl.replaceAll(RegExp(r'/+$'), '')}/api/kiosk/latest'),
            headers: const {'Accept': 'application/json'},
          )
          .timeout(const Duration(seconds: 10));
      if (apiRes.statusCode >= 200 && apiRes.statusCode < 300) {
        final parsed = jsonDecode(apiRes.body);
        if (parsed is Map<String, dynamic> && parsed['available'] == true) {
          res = parsed;
        }
      }
    } catch (_) {
      // Fall back to GitHub Releases directly below.
    } finally {
      client.close();
    }

    res ??= await _fetchLatestFromGitHub();
    if (res == null) {
      return KioskUpdateInfo(
        currentVersion: current,
        latestVersion: current,
        hasUpdate: false,
      );
    }

    final latest = res['version']?.toString() ?? current;
    final downloadUrl = res['downloadUrl']?.toString();
    final hasUpdate =
        downloadUrl != null && downloadUrl.isNotEmpty && compareSemver(latest, current) > 0;

    return KioskUpdateInfo(
      currentVersion: current,
      latestVersion: latest,
      hasUpdate: hasUpdate,
      downloadUrl: downloadUrl,
      sha256Url: res['sha256Url']?.toString(),
      fileName: res['fileName']?.toString() ?? 'Zulkan-QR-Kiosk-v$latest.apk',
      notes: res['notes']?.toString() ?? '',
      sizeBytes: (res['sizeBytes'] as num?)?.toInt() ?? 0,
    );
  }

  Future<void> downloadAndInstall({
    required KioskUpdateInfo info,
    required void Function(double progress) onProgress,
  }) async {
    final url = info.downloadUrl;
    if (url == null || url.isEmpty) {
      throw Exception('Tautan update tidak tersedia.');
    }

    if (Platform.isAndroid) {
      try {
        final perm = await Permission.requestInstallPackages.status;
        if (!perm.isGranted) {
          await Permission.requestInstallPackages.request();
        }
      } catch (_) {}
    }

    final client = http.Client();
    try {
      String? expectedSha256;
      if (info.sha256Url != null && info.sha256Url!.isNotEmpty) {
        try {
          final shaRes =
              await client.get(Uri.parse(info.sha256Url!)).timeout(const Duration(seconds: 15));
          if (shaRes.statusCode >= 200 && shaRes.statusCode < 300) {
            expectedSha256 = parseSha256Text(shaRes.body);
          }
        } catch (_) {}
      }

      final req = http.Request('GET', Uri.parse(url));
      final streamed = await client.send(req).timeout(const Duration(seconds: 45));
      if (streamed.statusCode >= 400) {
        throw Exception('Gagal mengunduh APK (HTTP ${streamed.statusCode}).');
      }

      final total = streamed.contentLength ?? info.sizeBytes;
      final dir = await getTemporaryDirectory();
      final safeName = (info.fileName ?? 'Zulkan-QR-Kiosk-update.apk')
          .replaceAll(RegExp(r'[^a-zA-Z0-9._-]'), '_');
      final file = File('${dir.path}/$safeName');
      final sink = file.openWrite();

      var received = 0;
      var lastPct = -1;
      await for (final chunk in streamed.stream) {
        sink.add(chunk);
        received += chunk.length;
        if (total > 0) {
          final pct = ((received / total) * 100).floor().clamp(0, 100);
          if (pct != lastPct) {
            lastPct = pct;
            onProgress(received / total);
          }
        }
      }
      await sink.flush();
      await sink.close();
      onProgress(1.0);

      if (expectedSha256 != null) {
        final actualSha = (await sha256.bind(file.openRead()).first).toString().toLowerCase();
        if (actualSha != expectedSha256) {
          try {
            await file.delete();
          } catch (_) {}
          throw Exception('Verifikasi SHA-256 APK gagal. Coba unduh ulang.');
        }
      }

      final openRes = await OpenFilex.open(
        file.path,
        type: 'application/vnd.android.package-archive',
      );
      if (openRes.type != ResultType.done) {
        throw Exception(
          openRes.message.isNotEmpty
              ? 'Gagal membuka installer: ${openRes.message}'
              : 'Izinkan "Pasang aplikasi tidak dikenal" di pengaturan Android.',
        );
      }
    } finally {
      client.close();
    }
  }
}
