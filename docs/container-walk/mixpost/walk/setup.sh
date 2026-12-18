#!/bin/sh
set -e
cd /app
sed -i -e 's/^DB_HOST=.*/DB_HOST=mysql/' -e 's/^REDIS_HOST=.*/REDIS_HOST=redis/' -e 's#^APP_URL=.*#APP_URL=http://mixpost-web:8000#' -e 's/^APP_DEBUG=.*/APP_DEBUG=false/' -e 's/^APP_ENV=.*/APP_ENV=local/' .env
grep -q '^DB_PASSWORD=' .env && sed -i 's/^DB_PASSWORD=.*/DB_PASSWORD=walk/' .env || echo 'DB_PASSWORD=walk' >> .env
php artisan key:generate --force
php artisan vendor:publish --tag=mixpost-migrations --force || true
php artisan mixpost:publish-assets --force=true || true
php artisan storage:link || true
php artisan migrate --force
php artisan db:seed --force
php /opt/walk/seed-user.php > /opt/walk/changes.json
php artisan route:list --json > /cov/routes.json 2>/dev/null || true
