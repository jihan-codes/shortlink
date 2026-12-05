# ShortLink — System Design সিরিজের প্রজেক্ট

একটা URL shortener। সিরিজের প্রতিটা পর্বে যা শিখি, এখানে অ্যাপ্লাই করি।

## এখন পর্যন্ত (EP 02, Load Balancer পার্ট ৫: timeout, retry, idempotency)
- **Timeout**: `proxy_connect_timeout 1s`, `proxy_send_timeout 5s`, `proxy_read_timeout 3s` (ডিফল্ট 60s)। কেন: [`docs/adr/004-timeouts-retry-idempotency.md`](docs/adr/004-timeouts-retry-idempotency.md)।
- **Retry**: `proxy_next_upstream error timeout`, `proxy_next_upstream_tries 2`। POST ডিফল্টে retry হয় না।
- **Idempotency-Key**: `POST /shorten`-এ একই key দিলে link একবারই তৈরি হয়, পরের বার আগের response (200), কাজ চলতে থাকলে 409।
- **Keepalive**: upstream-এ `keepalive 16`, `keepalive_timeout 4s`, সাথে `proxy_http_version 1.1` আর খালি `Connection` header।
- **Rate limit**: `/shorten`-এ প্রতি IP 5 request/সেকেন্ড, burst 5, বেশি হলে 429।
- **Access log**: কোন upstream, কত সময়, connect কত সময় (`log_format upstream`)।
- আগের পার্ট থেকে: graceful shutdown + rolling deploy ([ADR 003](docs/adr/003-graceful-shutdown-rolling-deploy.md)), HTTPS ([ADR 002](docs/adr/002-ssl-termination-at-lb.md)), Redis shared store ([ADR 001](docs/adr/001-shared-store-redis.md))।

## চালানো
প্রথমবার local certificate:
```bash
mkdir -p certs
openssl req -x509 -newkey rsa:2048 -nodes -days 365 \
  -keyout certs/shortlink.key -out certs/shortlink.crt \
  -subj "/CN=localhost" -addext "subjectAltName=DNS:localhost"
docker compose up -d --build
```

## পরীক্ষা
```bash
# timeout + retry: একটা app আটকে দিন
docker compose pause app1
for i in 1 2 3; do curl -sk -o /dev/null -w "%{http_code} %{time_total}s\n" https://localhost:8443/; done
docker compose exec nginx tail -3 /var/log/nginx/access.log      # দুইটা upstream দেখা যাবে
docker compose unpause app1

# idempotency key: দুইবার পাঠালে একই link
curl -sk -X POST -H "Idempotency-Key: abc123" "https://localhost:8443/shorten?url=https://example.com"
curl -sk -X POST -H "Idempotency-Key: abc123" "https://localhost:8443/shorten?url=https://example.com"

# rate limit: ১৫টা একসাথে → কিছু 201, বাকি 429
for i in $(seq 15); do curl -sk -o /dev/null -w "%{http_code}\n" -X POST "https://localhost:8443/shorten?url=https://example.com" & done; wait
```

## আসল রানের সংখ্যা (৫ ডিসেম্বর ২০২৬, app1 paused)
| | ডিফল্ট setting | পার্ট ৫-এর setting |
|---|---|---|
| GET | ৬০.০৭ সেকেন্ড, তারপর 200 | ৩.০১৬ সেকেন্ড, 200 |
| POST | ৬০.০১ সেকেন্ড, 504 | ৩.০ সেকেন্ড, 504 (কিন্তু link পরে তৈরি হয়ে যায়) |
| POST + `non_idempotent` | | ২টা link |
| POST + `non_idempotent` + Idempotency-Key | | ১টা link |
| ৩০০ request-এর socket | ২৮১টা TIME_WAIT | ১২টা ESTABLISHED (keepalive) |

## 502 vs 503 vs 504 (Nginx-এ যা দেখেছি)
- **502**: upstream connection ভেঙেছে বা কাউকে পাওয়া যায়নি ("no live upstreams", "upstream prematurely closed")।
- **503**: `limit_req`-এর ডিফল্ট status (আমরা 429 করেছি), বা app নিজে 503 দিলে (readiness)।
- **504**: upstream সময়মতো উত্তর দেয়নি (connect বা read timeout)।

## জেনেশুনে রাখা দুর্বলতা
- `pending` key-এর TTL ২৪ ঘণ্টা; app crash করলে client 409 পেতে থাকবে। ADR 004 দেখুন।
- Redis একটাই কপি, volume নেই: স্থায়ী database (Postgres) আসবে পরের পর্বে।
