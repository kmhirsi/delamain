<?php
if (function_exists('\pcov\start') && PHP_SAPI !== 'cli') {
    \pcov\start();
    register_shutdown_function(function () {
        \pcov\stop();
        $files = \pcov\collect(\pcov\all);
        $lines = [];
        foreach ($files as $file => $hits) {
            $lines[$file] = count(array_filter($hits, fn ($h) => $h > 0));
        }
        $uri = $_SERVER['REQUEST_URI'] ?? '';
        @file_put_contents('/cov/' . sprintf('%.6f', microtime(true)) . '-' . getmypid() . '.json', json_encode(['uri' => $uri, 'files' => $lines]));
    });
}
