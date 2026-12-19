<?php
declare(strict_types=1);

/**
 * Private configuration for Tilawa Qaudio sync endpoint.
 * 1. Replace REPLACE_WITH_YOUR_SECRET_TOKEN with a long random secret (e.g. 32+ chars).
 * 2. Keep this file private (.htaccess denies direct access to config.php).
 * 3. Enter the exact same token inside the Windows app (Tilawa -> مزامنة الهاتف)
 *    and your Android Tilawa app settings.
 */
define('QAUDIO_API_TOKEN', 'REPLACE_WITH_YOUR_SECRET_TOKEN');
define('QAUDIO_AUDIO_DIR', __DIR__ . '/files');
define('QAUDIO_MANIFEST_PATH', __DIR__ . '/manifest.json');
define('QAUDIO_LOCK_PATH', __DIR__ . '/manifest.lock');
