<?php
declare(strict_types=1);

/**
 * Tilawa Qaudio Cloud Sync API
 * Single-user authenticated audio storage + metadata manifest for Windows .exe & Android app.
 */

require_once __DIR__ . '/config.php';

function send_no_cache_headers(): void {
    header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
    header('Pragma: no-cache');
    header('Expires: 0');
}

function send_json(int $status, array $payload): void {
    http_response_code($status);
    send_no_cache_headers();
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function read_header_token(): string {
    $candidates = [];
    if (!empty($_SERVER['HTTP_X_API_KEY'])) {
        $candidates[] = trim((string) $_SERVER['HTTP_X_API_KEY']);
    }
    if (!empty($_SERVER['HTTP_AUTHORIZATION'])) {
        $auth = trim((string) $_SERVER['HTTP_AUTHORIZATION']);
        if (stripos($auth, 'Bearer ') === 0) {
            $candidates[] = trim(substr($auth, 7));
        }
    }
    if (function_exists('getallheaders')) {
        $hdrs = getallheaders();
        if (is_array($hdrs)) {
            foreach ($hdrs as $k => $v) {
                $lk = strtolower((string) $k);
                if ($lk === 'x-api-key') {
                    $candidates[] = trim((string) $v);
                } elseif ($lk === 'authorization' && stripos((string) $v, 'Bearer ') === 0) {
                    $candidates[] = trim(substr((string) $v, 7));
                }
            }
        }
    }
    foreach ($candidates as $tok) {
        if ($tok !== '') {
            return $tok;
        }
    }
    return '';
}

function require_auth(): void {
    $configured = defined('QAUDIO_API_TOKEN') ? (string) QAUDIO_API_TOKEN : '';
    if ($configured === '' || $configured === 'REPLACE_WITH_YOUR_SECRET_TOKEN' || strlen($configured) < 8) {
        send_json(500, [
            'ok' => false,
            'error' => 'Server API token is not configured in config.php',
        ]);
    }
    $provided = read_header_token();
    if ($provided === '' || !hash_equals($configured, $provided)) {
        send_json(401, [
            'ok' => false,
            'error' => 'Unauthorized: invalid or missing API token',
        ]);
    }
}

function ensure_storage_ready(): void {
    if (!is_dir(QAUDIO_AUDIO_DIR)) {
        if (!mkdir(QAUDIO_AUDIO_DIR, 0755, true) && !is_dir(QAUDIO_AUDIO_DIR)) {
            send_json(500, ['ok' => false, 'error' => 'Failed to create audio storage directory']);
        }
    }
    $guardHt = QAUDIO_AUDIO_DIR . '/.htaccess';
    if (!file_exists($guardHt)) {
        @file_put_contents($guardHt, "Options -Indexes\n<IfModule mod_authz_core.c>\nRequire all denied\n</IfModule>\n<IfModule !mod_authz_core.c>\nOrder allow,deny\nDeny from all\n</IfModule>\n");
    }
    $guardIdx = QAUDIO_AUDIO_DIR . '/index.php';
    if (!file_exists($guardIdx)) {
        @file_put_contents($guardIdx, "<?php http_response_code(403); exit;\n");
    }
}

function sanitize_tracks_list($rawTracks): array {
    $allowedColors = ['default', 'sage', 'emerald', 'amber', 'sky', 'indigo', 'rose', 'teal'];
    $defaults = [
        ['index' => 0, 'label' => 'مسار ١', 'purpose' => 'standard', 'color' => 'default', 'isBuiltIn' => true],
        ['index' => 1, 'label' => 'مسار ٢', 'purpose' => 'standard', 'color' => 'default', 'isBuiltIn' => true],
        ['index' => 2, 'label' => 'مسار ٣', 'purpose' => 'standard', 'color' => 'default', 'isBuiltIn' => true],
        ['index' => 3, 'label' => 'بصوتي للحفظ', 'purpose' => 'self_voice', 'color' => 'sage', 'isBuiltIn' => true],
    ];
    $byIndex = [];
    foreach ($defaults as $def) {
        $byIndex[$def['index']] = $def;
    }
    if (is_array($rawTracks)) {
        foreach ($rawTracks as $t) {
            if (!is_array($t)) {
                continue;
            }
            $idx = isset($t['index']) && is_numeric($t['index']) ? (int) $t['index'] : -1;
            if ($idx < 0 || $idx > 999) {
                continue;
            }
            $purpose = (($t['purpose'] ?? 'standard') === 'self_voice') ? 'self_voice' : 'standard';
            $colorRaw = strtolower(trim((string) ($t['color'] ?? '')));
            $color = in_array($colorRaw, $allowedColors, true) ? $colorRaw : ($purpose === 'self_voice' ? 'sage' : 'default');
            $label = mb_substr(trim((string) ($t['label'] ?? '')), 0, 48);
            if ($label === '') {
                $label = $byIndex[$idx]['label'] ?? ('مسار ' . ($idx + 1));
            }
            $byIndex[$idx] = [
                'index' => $idx,
                'label' => $label,
                'purpose' => $purpose,
                'color' => $color,
                'isBuiltIn' => isset($byIndex[$idx]['isBuiltIn']) && $byIndex[$idx]['isBuiltIn'] === true,
            ];
        }
    }
    ksort($byIndex);
    return array_values($byIndex);
}

function load_manifest(): array {
    $defaultTracks = sanitize_tracks_list([]);
    if (!file_exists(QAUDIO_MANIFEST_PATH)) {
        return ['version' => 2, 'updatedAt' => gmdate('c'), 'tracks' => $defaultTracks, 'items' => []];
    }
    $raw = @file_get_contents(QAUDIO_MANIFEST_PATH);
    if ($raw === false || trim($raw) === '') {
        return ['version' => 2, 'updatedAt' => gmdate('c'), 'tracks' => $defaultTracks, 'items' => []];
    }
    $decoded = json_decode($raw, true);
    if (!is_array($decoded) || !isset($decoded['items']) || !is_array($decoded['items'])) {
        return ['version' => 2, 'updatedAt' => gmdate('c'), 'tracks' => $defaultTracks, 'items' => []];
    }
    return [
        'version' => 2,
        'updatedAt' => (string) ($decoded['updatedAt'] ?? gmdate('c')),
        'tracks' => sanitize_tracks_list($decoded['tracks'] ?? []),
        'items' => array_values($decoded['items']),
    ];
}

function save_manifest_atomic(array $manifest): void {
    usort($manifest['items'], static function (array $a, array $b): int {
        $sa = (int) ($a['surahNumber'] ?? 0);
        $sb = (int) ($b['surahNumber'] ?? 0);
        if ($sa !== $sb) {
            return $sa <=> $sb;
        }
        $aa = (int) ($a['ayahStart'] ?? 0);
        $ab = (int) ($b['ayahStart'] ?? 0);
        if ($aa !== $ab) {
            return $aa <=> $ab;
        }
        return strcmp((string) ($b['uploadedAt'] ?? ''), (string) ($a['uploadedAt'] ?? ''));
    });

    $manifest['version'] = 2;
    $manifest['tracks'] = sanitize_tracks_list($manifest['tracks'] ?? []);
    $manifest['updatedAt'] = gmdate('c');
    $json = json_encode($manifest, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT);
    if ($json === false) {
        send_json(500, ['ok' => false, 'error' => 'Failed to encode manifest.json']);
    }
    $tmp = QAUDIO_MANIFEST_PATH . '.tmp_' . uniqid('', true);
    if (@file_put_contents($tmp, $json) === false) {
        @unlink($tmp);
        send_json(500, ['ok' => false, 'error' => 'Failed to write manifest.json']);
    }
    if (!@rename($tmp, QAUDIO_MANIFEST_PATH)) {
        @unlink($tmp);
        send_json(500, ['ok' => false, 'error' => 'Failed to commit manifest.json']);
    }
}

function with_manifest_lock(callable $fn) {
    $fp = @fopen(QAUDIO_LOCK_PATH, 'c+');
    if ($fp === false) {
        return $fn();
    }
    try {
        flock($fp, LOCK_EX);
        return $fn();
    } finally {
        flock($fp, LOCK_UN);
        fclose($fp);
    }
}

function sanitize_id(string $raw): string {
    $clean = preg_replace('/[^a-zA-Z0-9_-]/', '_', trim($raw));
    if ($clean === null) {
        return '';
    }
    $clean = trim($clean, '_');
    return substr($clean, 0, 96);
}

function mime_for_ext(string $ext): string {
    switch (strtolower($ext)) {
        case 'opus':
        case 'ogg':
            return 'audio/ogg';
        case 'mp3':
            return 'audio/mpeg';
        case 'm4a':
        case 'aac':
            return 'audio/mp4';
        case 'wav':
            return 'audio/wav';
        case 'webm':
            return 'audio/webm';
        default:
            return 'application/octet-stream';
    }
}

require_auth();
ensure_storage_ready();

$action = isset($_GET['action']) ? strtolower(trim((string) $_GET['action'])) : 'list';
$method = strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? 'GET'));

if ($action === 'ping') {
    $manifest = load_manifest();
    send_json(200, [
        'ok' => true,
        'service' => 'aljami-qaudio',
        'version' => 2,
        'count' => count($manifest['items']),
        'tracks' => $manifest['tracks'],
        'updatedAt' => $manifest['updatedAt'],
    ]);
}

if ($action === 'list') {
    $manifest = load_manifest();
    send_json(200, [
        'ok' => true,
        'version' => 2,
        'updatedAt' => $manifest['updatedAt'],
        'count' => count($manifest['items']),
        'tracks' => $manifest['tracks'],
        'items' => $manifest['items'],
    ]);
}

if ($action === 'save_tracks') {
    if ($method !== 'POST') {
        send_json(405, ['ok' => false, 'error' => 'Method not allowed']);
    }
    $bodyRaw = file_get_contents('php://input');
    $body = is_string($bodyRaw) ? json_decode($bodyRaw, true) : null;
    if (!is_array($body) || !isset($body['tracks']) || !is_array($body['tracks'])) {
        send_json(400, ['ok' => false, 'error' => 'Missing tracks array']);
    }
    $savedTracks = with_manifest_lock(static function () use ($body): array {
        $manifest = load_manifest();
        $manifest['tracks'] = sanitize_tracks_list($body['tracks']);
        save_manifest_atomic($manifest);
        return $manifest['tracks'];
    });
    send_json(200, [
        'ok' => true,
        'tracks' => $savedTracks,
    ]);
}

if ($action === 'download') {
    $id = sanitize_id((string) ($_GET['id'] ?? ''));
    if ($id === '') {
        send_json(400, ['ok' => false, 'error' => 'Missing clip id']);
    }
    $manifest = load_manifest();
    $found = null;
    foreach ($manifest['items'] as $item) {
        if (($item['id'] ?? '') === $id) {
            $found = $item;
            break;
        }
    }
    if ($found === null) {
        send_json(404, ['ok' => false, 'error' => 'Clip not found']);
    }
    $fileName = basename((string) ($found['fileName'] ?? ''));
    $filePath = QAUDIO_AUDIO_DIR . '/' . $fileName;
    if ($fileName === '' || !is_file($filePath)) {
        send_json(404, ['ok' => false, 'error' => 'Audio file missing on server']);
    }

    $size = filesize($filePath);
    if ($size === false) {
        send_json(500, ['ok' => false, 'error' => 'Failed to read audio size']);
    }
    $ext = strtolower(pathinfo($fileName, PATHINFO_EXTENSION));
    $mime = mime_for_ext($ext);

    header('Content-Type: ' . $mime);
    header('Accept-Ranges: bytes');
    header('Content-Disposition: inline; filename="' . $fileName . '"');
    send_no_cache_headers();

    $rangeHeader = isset($_SERVER['HTTP_RANGE']) ? trim((string) $_SERVER['HTTP_RANGE']) : '';
    if ($rangeHeader !== '' && preg_match('/^bytes=(\d*)-(\d*)$/i', $rangeHeader, $m)) {
        $startStr = $m[1];
        $endStr = $m[2];
        $start = $startStr === '' ? 0 : (int) $startStr;
        $end = $endStr === '' ? ($size - 1) : min($size - 1, (int) $endStr);
        if ($startStr === '' && $endStr !== '') {
            $suffix = (int) $endStr;
            $start = max(0, $size - $suffix);
            $end = $size - 1;
        }
        if ($start > $end || $start >= $size) {
            http_response_code(416);
            header('Content-Range: bytes */' . $size);
            exit;
        }
        $length = $end - $start + 1;
        http_response_code(206);
        header("Content-Range: bytes {$start}-{$end}/{$size}");
        header('Content-Length: ' . $length);

        $fh = fopen($filePath, 'rb');
        if ($fh === false) {
            exit;
        }
        fseek($fh, $start);
        $remaining = $length;
        while ($remaining > 0 && !feof($fh)) {
            $chunk = fread($fh, min(65536, $remaining));
            if ($chunk === false || $chunk === '') {
                break;
            }
            echo $chunk;
            $remaining -= strlen($chunk);
        }
        fclose($fh);
        exit;
    }

    http_response_code(200);
    header('Content-Length: ' . $size);
    readfile($filePath);
    exit;
}

if ($action === 'upload') {
    if ($method !== 'POST') {
        send_json(405, ['ok' => false, 'error' => 'Method not allowed']);
    }
    if (!isset($_FILES['audio']) || !is_array($_FILES['audio'])) {
        send_json(400, ['ok' => false, 'error' => 'Missing audio upload field']);
    }
    $upload = $_FILES['audio'];
    if (($upload['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
        send_json(400, ['ok' => false, 'error' => 'Upload failed with PHP error code ' . (int) ($upload['error'] ?? -1)]);
    }

    $metaRaw = (string) ($_POST['meta'] ?? '');
    $meta = json_decode($metaRaw, true);
    if (!is_array($meta)) {
        send_json(400, ['ok' => false, 'error' => 'Invalid or missing JSON meta field']);
    }

    $id = sanitize_id((string) ($meta['id'] ?? ''));
    if ($id === '') {
        $id = 'clip_' . round(microtime(true) * 1000);
    }

    $origExt = strtolower(pathinfo((string) ($upload['name'] ?? ''), PATHINFO_EXTENSION));
    if ($origExt === '') {
        $origExt = strtolower(trim((string) ($meta['extension'] ?? 'opus')));
    }
    $allowedExts = ['opus', 'ogg', 'mp3', 'm4a', 'wav', 'aac', 'webm', 'mp4'];
    if (!in_array($origExt, $allowedExts, true)) {
        send_json(400, ['ok' => false, 'error' => 'Unsupported audio extension']);
    }

    $destName = $id . '.' . $origExt;
    $destPath = QAUDIO_AUDIO_DIR . '/' . $destName;
    $tmpPath = (string) $upload['tmp_name'];

    if (!move_uploaded_file($tmpPath, $destPath)) {
        send_json(500, ['ok' => false, 'error' => 'Failed to save uploaded audio file']);
    }

    $sizeBytes = (int) (filesize($destPath) ?: 0);
    $sha256 = (string) (hash_file('sha256', $destPath) ?: '');

    $surahNumber = max(1, min(114, (int) ($meta['surahNumber'] ?? 1)));
    $ayahStart = max(1, (int) ($meta['ayahStart'] ?? 1));
    $ayahEnd = max($ayahStart, (int) ($meta['ayahEnd'] ?? $ayahStart));
    $kind = (($meta['kind'] ?? 'clip') === 'merged_chain') ? 'merged_chain' : 'clip';

    $rawStyle = strtolower(trim((string) ($meta['recitationStyle'] ?? '')));
    $recitationStyle = in_array($rawStyle, ['murattal', 'mujawwad', 'gold'], true) ? $rawStyle : '';

    $trackIndex = max(0, min(999, (int) ($meta['trackIndex'] ?? 0)));
    $rawPurpose = strtolower(trim((string) ($meta['trackPurpose'] ?? '')));
    $trackPurpose = ($rawPurpose === 'self_voice') ? 'self_voice' : 'standard';
    $trackLabel = mb_substr(trim((string) ($meta['trackLabel'] ?? '')), 0, 48);
    if ($trackLabel === '') {
        $trackLabel = ($trackPurpose === 'self_voice') ? 'بصوتي للحفظ' : ('مسار ' . ($trackIndex + 1));
    }
    $allowedTrackColors = ['default', 'sage', 'emerald', 'amber', 'sky', 'indigo', 'rose', 'teal'];
    $rawTrackColor = strtolower(trim((string) ($meta['trackColor'] ?? '')));
    $trackColor = in_array($rawTrackColor, $allowedTrackColors, true)
        ? $rawTrackColor
        : ($trackPurpose === 'self_voice' ? 'sage' : 'default');

    $entry = [
        'id' => $id,
        'kind' => $kind,
        'surahNumber' => $surahNumber,
        'surahName' => mb_substr(trim((string) ($meta['surahName'] ?? '')), 0, 80),
        'ayahStart' => $ayahStart,
        'ayahEnd' => $ayahEnd,
        'isFullSurah' => (bool) ($meta['isFullSurah'] ?? false),
        'reciter' => mb_substr(trim((string) ($meta['reciter'] ?? 'قارئ غير محدد')), 0, 120),
        'title' => mb_substr(trim((string) ($meta['title'] ?? '')), 0, 200),
        'note' => mb_substr(trim((string) ($meta['note'] ?? '')), 0, 500),
        'trackIndex' => $trackIndex,
        'trackLabel' => $trackLabel,
        'trackPurpose' => $trackPurpose,
        'trackColor' => $trackColor,
        'hifzStatus' => (string) ($meta['hifzStatus'] ?? 'memorizing'),
        'recitationStyle' => $recitationStyle,
        'color' => (string) ($meta['color'] ?? 'emerald'),
        'durationSec' => isset($meta['durationSec']) && is_numeric($meta['durationSec']) ? round((float) $meta['durationSec'], 2) : null,
        'sizeBytes' => $sizeBytes,
        'bitrateKbps' => isset($meta['bitrateKbps']) ? (int) $meta['bitrateKbps'] : 16,
        'extension' => $origExt,
        'fileName' => $destName,
        'sha256' => $sha256,
        'uploadedAt' => gmdate('c'),
    ];
    if (isset($meta['segmentsSummary']) && is_array($meta['segmentsSummary'])) {
        $entry['segmentsSummary'] = array_slice($meta['segmentsSummary'], 0, 50);
    }

    with_manifest_lock(static function () use ($entry, $id, $destName, $trackIndex, $trackLabel, $trackPurpose, $trackColor): void {
        $manifest = load_manifest();
        // Auto-register any new custom track into manifest.tracks so Android discovers it immediately
        $hasTrack = false;
        foreach ($manifest['tracks'] as $ti => $tr) {
            if ((int) ($tr['index'] ?? -1) === $trackIndex) {
                $hasTrack = true;
                $manifest['tracks'][$ti]['label'] = $trackLabel;
                $manifest['tracks'][$ti]['purpose'] = $trackPurpose;
                $manifest['tracks'][$ti]['color'] = $trackColor;
                break;
            }
        }
        if (!$hasTrack) {
            $manifest['tracks'][] = [
                'index' => $trackIndex,
                'label' => $trackLabel,
                'purpose' => $trackPurpose,
                'color' => $trackColor,
                'isBuiltIn' => false,
            ];
        }
        $nextItems = [];
        foreach ($manifest['items'] as $existing) {
            if (($existing['id'] ?? '') === $id) {
                $oldFile = basename((string) ($existing['fileName'] ?? ''));
                if ($oldFile !== '' && $oldFile !== $destName) {
                    @unlink(QAUDIO_AUDIO_DIR . '/' . $oldFile);
                }
                continue;
            }
            $nextItems[] = $existing;
        }
        $nextItems[] = $entry;
        $manifest['items'] = $nextItems;
        save_manifest_atomic($manifest);
    });

    send_json(200, [
        'ok' => true,
        'item' => $entry,
    ]);
}

if ($action === 'delete') {
    if ($method !== 'POST') {
        send_json(405, ['ok' => false, 'error' => 'Method not allowed']);
    }
    $bodyRaw = file_get_contents('php://input');
    $body = is_string($bodyRaw) ? json_decode($bodyRaw, true) : null;
    $id = sanitize_id((string) (($body['id'] ?? null) ?? ($_POST['id'] ?? ($_GET['id'] ?? ''))));
    if ($id === '') {
        send_json(400, ['ok' => false, 'error' => 'Missing clip id']);
    }

    $deleted = with_manifest_lock(static function () use ($id): bool {
        $manifest = load_manifest();
        $found = false;
        $nextItems = [];
        foreach ($manifest['items'] as $existing) {
            if (($existing['id'] ?? '') === $id) {
                $found = true;
                $oldFile = basename((string) ($existing['fileName'] ?? ''));
                if ($oldFile !== '') {
                    @unlink(QAUDIO_AUDIO_DIR . '/' . $oldFile);
                }
                continue;
            }
            $nextItems[] = $existing;
        }
        if ($found) {
            $manifest['items'] = $nextItems;
            save_manifest_atomic($manifest);
        }
        return $found;
    });

    send_json(200, [
        'ok' => true,
        'deleted' => $deleted,
        'id' => $id,
    ]);
}

send_json(400, ['ok' => false, 'error' => 'Unknown action']);
