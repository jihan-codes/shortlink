# ShortLink — System Design সিরিজের প্রজেক্ট

একটা URL shortener। সিরিজের প্রতিটা পর্বে যা শিখি, এখানে অ্যাপ্লাই করি।

## এখন পর্যন্ত (EP 02, Load Balancer পার্ট ৩)
- **HTTPS**: Nginx-এ SSL termination, port 80 থেকে `301` redirect, HTTP/2। কেন: [`docs/adr/002-ssl-termination-at-lb.md`](docs/adr/002-ssl-termination-at-lb.md)।
- **Forwarded header**: Nginx পাঠায় `Host`, `X-Real-IP`, `X-Forwarded-For`, `X-Forwarded-Proto`। app-এ `app.set('trust proxy', 1)`। ছোট লিংক এখন সঠিক: `https://localhost:8443/<code>`।
- **Path routing**: `/static/` সরাসরি Nginx disk থেকে (`static/style.css`), Node পর্যন্ত যায় না।
- **Host routing**: `admin.localhost` → শুধু app3 (`upstream admin`)। ডেমোর জন্য app3-কে "admin service" ধরা।
- **Cookie sticky** (কমেন্টে): `hash $cookie_sid consistent;` চালু করলে একই `sid` cookie সবসময় একই server-এ। ShortLink stateless (Redis), তাই ডিফল্টে বন্ধ।
- পার্ট ২ থেকে: Redis shared store ([`docs/adr/001-shared-store-redis.md`](docs/adr/001-shared-store-redis.md))।

`app/server.js`:
- `GET /` → `{ app, server }`
- `GET /health` → `{ status: "ok" }`
- `GET /whoami` → `{ server, ip, protocol, host }` (header ঠিক আছে কিনা দেখার জন্য)
- `POST /shorten?url=...` → `{ short, server }`
- `GET /:code` → 302 redirect, না পেলে 404

## চালানো
প্রথমবার local certificate বানান (self-signed, শুধু টেস্টের জন্য, `certs/` git-এ নেই):
```bash
mkdir -p certs
openssl req -x509 -newkey rsa:2048 -nodes -days 365 \
  -keyout certs/shortlink.key -out certs/shortlink.crt \
  -subj "/CN=localhost" -addext "subjectAltName=DNS:localhost"
```
তারপর:
```bash
docker compose up -d --build
curl -sI http://localhost:8080/                       # 301 -> https://localhost:8443/
curl -sk https://localhost:8443/                      # Round Robin: app1, app2, app3
curl -sk -X POST "https://localhost:8443/shorten?url=https://github.com/jihan-codes/shortlink"
curl -sk https://localhost:8443/whoami                # protocol https, আসল client IP
curl -skI https://localhost:8443/static/style.css     # শুধু server: nginx, x-powered-by নেই
for i in 1 2 3; do curl -sk https://admin.localhost:8443/; echo; done   # সব app3
docker compose down
```
`-k` লাগে কারণ cert self-signed। `admin.localhost` বেশিরভাগ সিস্টেমে নিজে থেকেই 127.0.0.1-এ যায়; না গেলে `curl --resolve admin.localhost:8443:127.0.0.1 ...`।

## পরীক্ষা
- **Cookie sticky**: `nginx.conf`-এ `hash $cookie_sid consistent;` আনকমেন্ট করে `docker compose restart nginx`, তারপর
  `for c in rafi rafi rafi nila nila mitu; do curl -sk -b sid=$c https://localhost:8443/; echo; done`। একই নাম সবসময় একই server।
- **L4 (stream)**: Nginx-এর `stream {}` block দিয়ে TCP proxy করলে Round Robin চলে, কিন্তু Nginx URL/header/cookie দেখে না, আর app দেখে Nginx-এর IP।

## জেনেশুনে রাখা দুর্বলতা (পরের পার্টে)
- Deploy বা restart-এর সময় চলতি request fail (502): health check, graceful shutdown, rolling deploy আসছে **পার্ট ৪**-এ।
- Timeout, retry-এর ঝুঁকি, 502/503/504, global load balancing: **পার্ট ৫**।
- Redis একটাই কপি, volume নেই: স্থায়ী database EP 03-এ।

## নোট
- Nginx-এর `sticky cookie` directive শুধু Nginx Plus-এ; ফ্রি ভার্সনে `hash $cookie_... consistent`।
- `location` মিলানো: সবচেয়ে লম্বা prefix জেতে, তাই `/static/...` যায় disk-এ, বাকি সব `location /`-এ।
- `proxy_set_header` না দিলে Nginx ডিফল্টে `Host: $proxy_host` (upstream নাম) পাঠায়।
