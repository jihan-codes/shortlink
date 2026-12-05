# ShortLink — System Design সিরিজের প্রজেক্ট

একটা URL shortener। সিরিজের প্রতিটা পর্বে যা শিখি, এখানে অ্যাপ্লাই করি।

## এখন পর্যন্ত (EP 02, Load Balancer পার্ট ৪: zero-downtime deploy)
- **Graceful shutdown**: SIGTERM পেলে app নতুন connection নেওয়া বন্ধ করে, চলতি request শেষ করে, তারপর `exit(0)`। কেন: [`docs/adr/003-graceful-shutdown-rolling-deploy.md`](docs/adr/003-graceful-shutdown-rolling-deploy.md)।
- **Liveness vs readiness**: `/health/live` (process বেঁচে আছে কিনা), `/health/ready` (shutting down বা Redis না থাকলে 503)। Dockerfile-এর HEALTHCHECK `/health/ready` দেখে।
- **`stop_grace_period: 30s`** প্রতিটা app-এ (Docker-এর ডিফল্ট মাত্র ১০ সেকেন্ড)।
- **`deploy.sh`**: rolling deploy, একবারে একটা app, healthy হলে পরেরটা।
- **Nginx**: `resolve` (container-এর নতুন IP নিজে খুঁজে নেয়), `fail_timeout=5s`, কমেন্টে `backup`, `down`, `max_conns`।
- `GET/POST /slow?ms=...`: ইচ্ছে করে ধীর request, deploy-এর সময় চলতি request টেস্ট করার জন্য।
- আগের পার্ট থেকে: HTTPS + forwarded header ([ADR 002](docs/adr/002-ssl-termination-at-lb.md)), Redis shared store ([ADR 001](docs/adr/001-shared-store-redis.md))।

## চালানো
প্রথমবার local certificate (পার্ট ৩-এর মতো):
```bash
mkdir -p certs
openssl req -x509 -newkey rsa:2048 -nodes -days 365 \
  -keyout certs/shortlink.key -out certs/shortlink.crt \
  -subj "/CN=localhost" -addext "subjectAltName=DNS:localhost"
docker compose up -d --build
```

## পরীক্ষা
```bash
# graceful shutdown: চলতি ১৫ সেকেন্ডের POST শেষ হয়, তারপর app বন্ধ
for i in 1 2 3; do curl -sk -w " %{http_code}\n" -X POST "https://localhost:8443/slow?ms=15000" & done
sleep 1; docker compose restart app1; wait          # তিনটাই 200

# readiness
docker compose stop redis
docker compose exec app1 wget -qO- localhost:3000/health/live     # ok
docker compose exec app1 wget -qO- localhost:3000/health/ready    # 503
docker compose start redis

# rolling deploy (আরেকটা terminal-এ একটানা request চালিয়ে রাখুন)
./deploy.sh
```
- **Canary**: `nginx.conf`-এ app1 `weight=5`, app2 `weight=4`, app3-এর environment-এ `VERSION: v2`, তারপর `docker compose up -d app3 && docker compose restart nginx`। ১০০ request-এ v2 ≈ ১০টা।
- **Backup**: app3-এর লাইনে `backup` দিন; app1, app2 থামালে সব request app3-এ।

## আসল রানের সংখ্যা (৫ ডিসেম্বর ২০২৬)
| | আগে | পরে |
|---|---|---|
| `docker compose stop app1` | ১০.৩ সেকেন্ড, exit 137 | ০.২৮ সেকেন্ড, exit 0 |
| restart-এর সময় চলতি POST | 502 | 200 |
| deploy-এর সময় request | ৫২৫ সফল, ২,৮৫৮টা 502 (১৩ সেকেন্ড) | ৯৩২টা, সবগুলো 200 |

## জেনেশুনে রাখা দুর্বলতা (পরের পার্টে)
- ধীর server, timeout, retry-এর বিপদ, 502/503/504: **পার্ট ৫**।
- ফ্রি Nginx-এ active health check নেই, `slow_start` নেই (Nginx Plus)।
- Redis একটাই কপি, volume নেই: স্থায়ী database EP 03-এ।
