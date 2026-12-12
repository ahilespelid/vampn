# vampn backend: Laravel + Octane на FrankenPHP, PHP 8.5. Образ vampn:image, контейнер vampn (server/docker-compose.yml).
FROM composer:2 AS vendor
WORKDIR /app
COPY composer.json composer.lock ./
RUN composer install --no-dev --no-scripts --no-autoloader --prefer-dist --no-interaction --ignore-platform-req=ext-*

FROM dunglas/frankenphp:1-php8.5-trixie
ARG APP_UID=61000
ARG APP_GID=61000
RUN install-php-extensions pdo_mysql intl zip opcache pcntl bcmath \
 && groupadd -g ${APP_GID} app 2>/dev/null || true \
 && useradd -u ${APP_UID} -g ${APP_GID} -M -d /app app 2>/dev/null || true
ENV XDG_CONFIG_HOME=/app/storage/caddy/config XDG_DATA_HOME=/app/storage/caddy/data OCTANE_SERVER=frankenphp
WORKDIR /app
COPY --from=vendor /app/vendor ./vendor
COPY --from=vendor /usr/bin/composer /usr/bin/composer
COPY . .
RUN rm -f .env && composer dump-autoload --optimize --no-dev \
 && php artisan filament:assets \
 && mkdir -p storage/caddy/config storage/caddy/data storage/framework/cache storage/framework/sessions storage/framework/views storage/logs bootstrap/cache \
 && chown -R ${APP_UID}:${APP_GID} storage bootstrap/cache public
USER ${APP_UID}:${APP_GID}
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD curl -fsS http://127.0.0.1:8000/health || exit 1
CMD ["php", "artisan", "octane:frankenphp", "--host=0.0.0.0", "--port=8000", "--workers=24", "--max-requests=2000", "--log-level=warning"]
