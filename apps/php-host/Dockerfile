# syntax=docker/dockerfile:1

# ============================================================================
# Stage 1: Install production PHP Composer dependencies (phpmyadmin/sql-parser)
# ============================================================================
FROM composer:2 AS vendor
WORKDIR /build
COPY composer.json composer.lock ./
RUN composer install \
    --no-dev \
    --prefer-dist \
    --no-interaction \
    --no-progress \
    --optimize-autoloader \
    --classmap-authoritative

# ============================================================================
# Stage 2: Hardened non-root PHP-FPM + Nginx sidecar (no Composer in runtime)
# ============================================================================
FROM php:8.3-fpm-alpine AS runner

RUN apk add --no-cache nginx wget \
    && docker-php-ext-install -j"$(nproc)" pdo_mysql opcache \
    && addgroup -S moiradi && adduser -S moiradi -G moiradi \
    && mkdir -p /app /var/www/legacy /data/legacy-plugins /tmp/moiradi-tpl-cache /tmp/nginx/body /tmp/nginx/fastcgi \
    && chown -R moiradi:moiradi /app /tmp/moiradi-tpl-cache /tmp/nginx

WORKDIR /app

# Install hardened php.ini + container open_basedir confinement
COPY php.ini /usr/local/etc/php/conf.d/98-moiradi-hardening.ini
RUN printf '%s\n' \
    'open_basedir = /app:/var/www/legacy:/data/legacy-plugins:/tmp/moiradi-tpl-cache' \
    > /usr/local/etc/php/conf.d/99-moiradi-basedir.ini

# Install non-root PHP-FPM pool & Nginx internal RPC proxy configs
COPY docker/php-fpm.conf /etc/moiradi/php-fpm.conf
COPY docker/nginx.conf /etc/nginx/nginx.conf
COPY --chmod=0755 docker/entrypoint.sh /usr/local/bin/moiradi-php-entrypoint

# Remove default PHP-FPM pool configs so only the non-root moiradi pool runs
RUN rm -f /usr/local/etc/php-fpm.d/www.conf /usr/local/etc/php-fpm.d/www.conf.default /usr/local/etc/php-fpm.d/docker.conf

# Copy application code and pre-built vendor directory
COPY --chown=moiradi:moiradi bridge.php composer.json composer.lock ./
COPY --chown=moiradi:moiradi lib ./lib
COPY --chown=moiradi:moiradi shim ./shim
COPY --from=vendor --chown=moiradi:moiradi /build/vendor ./vendor

ENV MOIRADI_LEGACY_ROOT=/var/www/legacy
ENV PHP_CACHE_DIR=/tmp/moiradi-tpl-cache
ENV LEGACY_TABLE_PREFIX=pre_

USER moiradi
EXPOSE 9000

HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
    CMD wget -q -O /dev/null http://127.0.0.1:9000/healthz || exit 1

ENTRYPOINT ["/usr/local/bin/moiradi-php-entrypoint"]
