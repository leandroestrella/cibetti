<?php
/**
 * Cibetti — recipe image receiver for cPanel hosting.
 *
 * Stores the photo a signed-in cook attaches to a recipe, so the picture lives
 * on infrastructure you control instead of an external link that rots. It is
 * called ONLY by the backend (server/) (never the browser directly), which
 * holds the shared secret and has already checked the sign-in — so this
 * endpoint just verifies the secret, validates the image, and writes the file.
 *
 * Setup (see cpanel/README.md):
 *   1. Copy this file into the cibetti docroot as `upload-image.php`.
 *   2. Set UPLOAD_SECRET below (or via the RECIPE_IMAGE_UPLOAD_SECRET env var)
 *      to a long random string; put the SAME value in the worker's
 *      `IMAGE_UPLOAD_SECRET` secret.
 *   3. The photos land in `recipe-images/<id>.<ext>` next to this script and are
 *      served at `https://<your-host>/recipe-images/<id>.<ext>`.
 *
 * Request: POST multipart/form-data
 *   header  X-Upload-Secret: <secret>
 *   field   id:   the recipe id (Artusi number, e.g. PRI-RIS-043)
 *   file    file: the image (jpeg/png/webp)
 * Response: JSON { "ok": true, "url": "https://.../recipe-images/<id>.<ext>" }
 */

header('Content-Type: application/json');

// The secret: prefer an env var so it need not be edited into this file.
$SECRET = getenv('RECIPE_IMAGE_UPLOAD_SECRET') ?: 'REPLACE_WITH_A_LONG_RANDOM_SECRET';
$MAX_BYTES = 10 * 1024 * 1024; // 10 MB
$ALLOWED = array('image/jpeg' => 'jpg', 'image/png' => 'png', 'image/webp' => 'webp');

function fail($code, $msg) {
  http_response_code($code);
  echo json_encode(array('ok' => false, 'error' => $msg));
  exit;
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') fail(405, 'POST only');

// Constant-time secret check.
$given = isset($_SERVER['HTTP_X_UPLOAD_SECRET']) ? $_SERVER['HTTP_X_UPLOAD_SECRET'] : '';
if ($SECRET === 'REPLACE_WITH_A_LONG_RANDOM_SECRET' || !hash_equals($SECRET, $given)) {
  fail(401, 'bad secret');
}

// Recipe id → safe filename (Artusi numbers are [A-Z0-9-], e.g. PRI-RIS-043).
$id = isset($_POST['id']) ? trim($_POST['id']) : '';
// No dots: with one, the stored name could read as `x.php.jpg`, which some servers run as a script.
if (!preg_match('/^[A-Za-z0-9_-]{1,64}$/D', $id)) fail(400, 'bad id');

if (!isset($_FILES['file']) || $_FILES['file']['error'] !== UPLOAD_ERR_OK) fail(400, 'no file');
if ($_FILES['file']['size'] > $MAX_BYTES) fail(413, 'too large');

$tmp = $_FILES['file']['tmp_name'];

// Validate it is really an image (not a script with an image name).
$info = @getimagesize($tmp);
if ($info === false) fail(415, 'not an image');
$mime = $info['mime'];
if (!isset($ALLOWED[$mime])) fail(415, 'unsupported type');
$ext = $ALLOWED[$mime];

$dir = __DIR__ . '/recipe-images';
if (!is_dir($dir) && !mkdir($dir, 0755, true)) fail(500, 'mkdir failed');

// Note: we deliberately do NOT drop an .htaccess here. On cPanel (PHP-FPM/CGI)
// directives like `php_flag` are invalid in .htaccess and return HTTP 500 for the
// whole folder. Script execution is already prevented upstream: every upload is
// verified as a real image (getimagesize) and stored with a forced image
// extension, so a disguised script can never land here as executable.

// Drop any prior variant for this id so a re-upload never leaves a stale file.
foreach ($ALLOWED as $e) {
  $old = $dir . '/' . $id . '.' . $e;
  if (is_file($old)) @unlink($old);
}

$dest = $dir . '/' . $id . '.' . $ext;
if (!move_uploaded_file($tmp, $dest)) fail(500, 'write failed');
@chmod($dest, 0644);

// Absolute URL of the stored file, derived from this script's own location.
$scheme = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') ? 'https' : 'http';
$host = $_SERVER['HTTP_HOST'];
$base = rtrim(str_replace('\\', '/', dirname($_SERVER['SCRIPT_NAME'])), '/');
$url = $scheme . '://' . $host . $base . '/recipe-images/' . $id . '.' . $ext;

echo json_encode(array('ok' => true, 'url' => $url));
