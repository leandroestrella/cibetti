<?php
/**
 * Cibetti — spreadsheet backup cron job.
 *
 * The Google Sheet is the only copy of every recipe and the kitchen. This
 * script exports it to XLSX and keeps dated copies on the cPanel host, in a
 * private/ folder that a deny-all .htaccess keeps off the web.
 *
 * Runs from a cPanel cron job (`php .../backup/run-backup.php`), never over
 * HTTP — the guard below refuses any real web request outright. It checks
 * for $_SERVER['REQUEST_METHOD'] rather than PHP_SAPI === 'cli': some cPanel
 * setups (PHP Selector/MultiPHP) run cron's `php` command through a
 * CGI-flavored binary that reports a SAPI name other than "cli" even for a
 * legitimate cron invocation. REQUEST_METHOD is only ever set by a web server
 * handling an actual HTTP request, so it's the portable signal.
 *
 * Lives in a backup/ subfolder of the docroot, not the docroot root itself:
 * on this hosting a cron script placed directly in a domain's docroot failed
 * every run with a bare "Status: 500" and an empty body, before any of its
 * own code ran, while the same script one folder down worked. The likely
 * cause is the per-domain PHP dispatcher treating the docroot script as a web
 * request. See docs/backups.md.
 *
 * Pulls the sheet FROM Google rather than having Apps Script push it here:
 * a push to a receiving endpoint on this same hosting was blocked by an
 * inbound WAF (a 403 on every request from Google's servers, with no
 * exception configurable from the cPanel account). Here nothing reaches in,
 * so there's nothing for a WAF to block, and no public endpoint at all.
 *
 * Auth: a Google service account, not the app's own OAuth sign-in — an OAuth
 * app left in "Testing" has refresh tokens that expire after 7 days, which
 * would silently stop an unattended job after a week. The service account
 * only needs Viewer access to the one spreadsheet, granted by sharing it with
 * the service account's email like any other collaborator.
 *
 * Config (spreadsheet id, service account credentials, backups directory,
 * retention counts) lives in private/, a sibling of backup/, in a file this
 * repo never holds. The filename is an optional first argument (default
 * cibetti-backup-config.php), so one script serves dev and prod from two
 * cron entries with two config files.
 */

if (isset($_SERVER['REQUEST_METHOD'])) {
    http_response_code(403);
    exit("This script only runs from cron, not the web.\n");
}

$configFilename = isset($argv[1]) && $argv[1] !== '' ? basename($argv[1]) : 'cibetti-backup-config.php';
// private/ is a sibling of the docroot, not of this script — dirname(__DIR__)
// walks up out of backup/ first, so the already-deployed private/ folder
// doesn't need to move just because this script did.
$configPath = dirname(__DIR__) . '/private/' . $configFilename;
if (!is_file($configPath)) {
    fwrite(STDERR, "Backup not configured — missing $configPath\n");
    exit(1);
}
$config = require $configPath;

try {
    $jwt = cibetti_build_service_account_jwt(
        (string) $config['serviceAccountEmail'],
        (string) $config['serviceAccountPrivateKey'],
        'https://www.googleapis.com/auth/drive.readonly',
    );
    $accessToken = cibetti_fetch_access_token($jwt);
    $xlsx = cibetti_export_spreadsheet($accessToken, (string) $config['spreadsheetId']);
} catch (Throwable $e) {
    fwrite(STDERR, 'Backup failed: ' . $e->getMessage() . "\n");
    exit(1);
}

$backupsDir = rtrim((string) $config['backupsDir'], '/');
if (!is_dir($backupsDir) && !mkdir($backupsDir, 0700, true) && !is_dir($backupsDir)) {
    fwrite(STDERR, "Cannot create backups directory: $backupsDir\n");
    exit(1);
}

$filename = 'backup-' . gmdate('Y-m-d_His') . '.xlsx';
$path = $backupsDir . '/' . $filename;

// Write via a temp file + rename so a run that dies mid-write never leaves a
// half-written file for the retention sweep below to count.
$tmpPath = $path . '.part';
if (file_put_contents($tmpPath, $xlsx) === false || !rename($tmpPath, $path)) {
    @unlink($tmpPath);
    fwrite(STDERR, "Failed to write backup file\n");
    exit(1);
}

$dailyKeep = (int) ($config['dailyKeep'] ?? 14);
$monthlyKeep = (int) ($config['monthlyKeep'] ?? 6);
$deleted = cibetti_apply_backup_retention($backupsDir, $dailyKeep, $monthlyKeep);

echo 'Backup stored: ' . $filename . (count($deleted) > 0 ? ' (deleted: ' . implode(', ', $deleted) . ')' : '') . "\n";

/** Base64url — RFC 4648 §5, no padding, used throughout the JWT below. */
function cibetti_base64url_encode(string $data): string
{
    return rtrim(strtr(base64_encode($data), '+/', '-_'), '=');
}

/**
 * Builds and RS256-signs a service-account JWT assertion (RFC 7523) for the
 * given scope, valid for one hour. $privateKeyPem is the PEM string from the
 * service account's downloaded JSON key ("private_key" field).
 */
function cibetti_build_service_account_jwt(string $serviceAccountEmail, string $privateKeyPem, string $scope): string
{
    $now = time();
    $segments = [
        cibetti_base64url_encode(json_encode(['alg' => 'RS256', 'typ' => 'JWT'])),
        cibetti_base64url_encode(json_encode([
            'iss' => $serviceAccountEmail,
            'scope' => $scope,
            'aud' => 'https://oauth2.googleapis.com/token',
            'iat' => $now,
            'exp' => $now + 3600,
        ])),
    ];
    $signingInput = implode('.', $segments);
    $signature = '';
    if (!openssl_sign($signingInput, $signature, $privateKeyPem, 'sha256WithRSAEncryption')) {
        throw new RuntimeException('Failed to sign JWT — check the service account private key in the config file');
    }
    $segments[] = cibetti_base64url_encode($signature);
    return implode('.', $segments);
}

/** Exchanges a signed JWT assertion for a short-lived Google API access token. */
function cibetti_fetch_access_token(string $jwt): string
{
    $ch = curl_init('https://oauth2.googleapis.com/token');
    curl_setopt_array($ch, [
        CURLOPT_POST => true,
        CURLOPT_POSTFIELDS => http_build_query([
            'grant_type' => 'urn:ietf:params:oauth:grant-type:jwt-bearer',
            'assertion' => $jwt,
        ]),
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 30,
    ]);
    $response = curl_exec($ch);
    $status = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $curlError = curl_error($ch);
    curl_close($ch);
    if ($response === false) {
        throw new RuntimeException('Token exchange request failed: ' . $curlError);
    }
    if ($status !== 200) {
        throw new RuntimeException('Token exchange failed: HTTP ' . $status . ' ' . $response);
    }
    $data = json_decode((string) $response, true);
    if (!is_array($data) || !isset($data['access_token'])) {
        throw new RuntimeException('Token exchange response missing access_token: ' . $response);
    }
    return (string) $data['access_token'];
}

/** Exports the given spreadsheet as XLSX via the Drive API, using a Bearer access token. */
function cibetti_export_spreadsheet(string $accessToken, string $spreadsheetId): string
{
    $url = 'https://www.googleapis.com/drive/v3/files/' . rawurlencode($spreadsheetId)
        . '/export?mimeType=' . rawurlencode('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_HTTPHEADER => ['Authorization: Bearer ' . $accessToken],
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 60,
    ]);
    $body = curl_exec($ch);
    $status = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $curlError = curl_error($ch);
    curl_close($ch);
    if ($body === false) {
        throw new RuntimeException('Spreadsheet export request failed: ' . $curlError);
    }
    if ($status !== 200) {
        throw new RuntimeException('Spreadsheet export failed: HTTP ' . $status . ' ' . $body);
    }
    return (string) $body;
}

/**
 * Keeps the most recent $dailyKeep backups unconditionally, then one backup
 * per calendar month for up to $monthlyKeep further months back; deletes
 * everything else. Returns the deleted filenames.
 * @return string[]
 */
function cibetti_apply_backup_retention(string $dir, int $dailyKeep, int $monthlyKeep): array
{
    $files = glob($dir . '/backup-*.xlsx');
    if ($files === false) {
        return [];
    }
    // Filenames are backup-YYYY-MM-DD_HHMMSS.xlsx, so a plain string sort is
    // already newest-first once reversed.
    rsort($files);

    $keep = array_flip(array_slice($files, 0, $dailyKeep));
    $monthsSeen = [];
    foreach (array_slice($files, $dailyKeep) as $file) {
        if (!preg_match('/backup-(\d{4}-\d{2})-\d{2}_\d{6}\.xlsx$/', basename($file), $m)) {
            continue;
        }
        $month = $m[1];
        if (isset($monthsSeen[$month]) || count($monthsSeen) >= $monthlyKeep) {
            continue;
        }
        $monthsSeen[$month] = true;
        $keep[$file] = true;
    }

    $deleted = [];
    foreach ($files as $file) {
        if (!isset($keep[$file])) {
            @unlink($file);
            $deleted[] = basename($file);
        }
    }
    return $deleted;
}
