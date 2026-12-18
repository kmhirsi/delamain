FROM node:22-bookworm AS assets
WORKDIR /app
COPY src/ ./
RUN npm install --no-audit --no-fund && npm run build

FROM php:8.4-cli-bookworm
ADD https://github.com/mlocati/docker-php-extension-installer/releases/latest/download/install-php-extensions /usr/local/bin/
RUN chmod +x /usr/local/bin/install-php-extensions && apt-get update && apt-get install -y --no-install-recommends iproute2 unzip git procps && rm -rf /var/lib/apt/lists/* \
 && install-php-extensions pdo_mysql redis gd intl zip bcmath pcntl exif pcov @composer
WORKDIR /app
COPY src/ ./
COPY --from=assets /app/public/build ./public/build
RUN composer install --optimize-autoloader --no-interaction --no-scripts \
 && cp .env.example .env && php artisan package:discover --ansi
COPY walk/cov-prepend.php /opt/walk/cov-prepend.php
COPY walk/setup.sh /opt/walk/setup.sh
COPY walk/seed-user.php /opt/walk/seed-user.php
RUN printf 'pcov.enabled=1\npcov.directory=/app\npcov.exclude="~/vendor/~"\nauto_prepend_file=/opt/walk/cov-prepend.php\nmemory_limit=512M\n' > /usr/local/etc/php/conf.d/zz-walk.ini \
 && mkdir -p /cov && chmod 777 /cov
EXPOSE 8000
CMD ["php", "artisan", "serve", "--host=0.0.0.0", "--port=8000", "--no-reload"]
