#!/bin/sh
# Rolling deploy: one server at a time, next one only after the new one is healthy.
set -e
for app in app1 app2 app3; do
  echo "==> deploying $app"
  docker compose up -d --no-deps --build "$app"
  until [ "$(docker inspect -f '{{.State.Health.Status}}' "$(docker compose ps -q "$app")")" = "healthy" ]; do
    sleep 1
  done
  echo "==> $app is healthy"
  sleep 5   # let Nginx see the new IP (resolver valid=5s) and forget old failures (fail_timeout=5s)
done
echo "deploy done"
