#!/bin/sh
set -eu

mkdir -p /tmp/moiradi-tpl-cache /tmp/nginx/body /tmp/nginx/fastcgi /tmp/nginx/proxy /tmp/nginx/uwsgi /tmp/nginx/scgi

php-fpm -F -y /etc/moiradi/php-fpm.conf &
FPM_PID=$!

# Wait briefly for PHP-FPM Unix socket to appear
i=0
while [ ! -S /tmp/php-fpm.sock ] && [ "$i" -lt 50 ]; do
    i=$((i + 1))
    sleep 0.1
done

nginx -e /dev/stderr -g 'daemon off;' &
NGINX_PID=$!

shutdown() {
    kill -TERM "$NGINX_PID" "$FPM_PID" 2>/dev/null || true
    wait "$NGINX_PID" 2>/dev/null || true
    wait "$FPM_PID" 2>/dev/null || true
    exit 0
}

trap shutdown TERM INT

# Exit cleanly if either process dies unexpectedly so Docker restarts the container
while kill -0 "$FPM_PID" 2>/dev/null && kill -0 "$NGINX_PID" 2>/dev/null; do
    sleep 1
done

shutdown
