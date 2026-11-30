# ShortLink — System Design সিরিজের প্রজেক্ট

একটা URL shortener। সিরিজের প্রতিটা পর্বে যা শিখি, এখানে অ্যাপ্লাই করি।

## এখন পর্যন্ত (EP 02, Load Balancer পার্ট ২)
- পার্ট ১-এর ৪০৪ bug ঠিক: লিংক এখন থাকে **Redis**-এ, তাই অ্যাপ কপিগুলো stateless। কেন এই সিদ্ধান্ত: [`docs/adr/001-shared-store-redis.md`](docs/adr/001-shared-store-redis.md)।
- `app/server.js` — Express 5 + `redis` (node-redis)। `REDIS_URL` থেকে connect করে, আগে connect তারপর `listen`।
  - `GET /` → `{ app, server }`
  - `GET /health` → `{ status: "ok" }`
  - `POST /shorten?url=...` → ছোট লিংক (`SET link:<code>`)
  - `GET /:code` → 302 redirect (`GET link:<code>`), না পেলে 404
  - `redis.on('error', ...)` জরুরি: না থাকলে Redis restart হলে সব অ্যাপ crash করে।
- `app/package.json` — dependency: `express` (v5), `redis` (v5)।
- `app/Dockerfile` — পার্ট ১-এর মতোই।
- `docker-compose.yml` — নতুন `redis` সার্ভিস (`redis:7-alpine`, বাইরে কোনো port খোলা না)। app1-3 পায় `REDIS_URL: redis://redis:6379` আর `depends_on: redis`।
- `nginx.conf` — Round Robin (ডিফল্ট)। কমেন্টে রাখা আছে `least_conn`, `ip_hash` আর `weight=3`, পরীক্ষা করার জন্য।

## চালানো
```bash
docker compose up -d --build
curl -s -X POST "localhost:8080/shorten?url=https://github.com/jihan-codes/shortlink"
for i in 1 2 3 4 5 6; do curl -s -o /dev/null -w "%{http_code} " localhost:8080/<code>; done   # 302 x6
docker compose exec redis redis-cli get link:<code>
docker compose restart app1 app2 app3          # তবুও 302
docker compose down
```

## Algorithm নিয়ে পরীক্ষা
- **Weighted Round Robin**: `nginx.conf`-এ app1-এর লাইনে `weight=3` দিন, তারপর `docker compose restart nginx`। 100 request-এ app1 ≈ 60, app2 ≈ 20, app3 ≈ 20।
- **Least Connections**: upstream-এ `least_conn;` চালু করুন। `docker compose pause app1` দিয়ে app1 আটকে রাখুন, কয়েকটা লম্বা request ব্যাকগ্রাউন্ডে চালু রাখুন (`curl -m 15 localhost:8080 &`), তারপর `curl -m 3` দিয়ে ৬টা request। Round Robin-এ কিছু timeout হয়, `least_conn`-এ সবগুলো app2/app3-তে যায়। শেষে `docker compose unpause app1`।
- **IP Hash**: `ip_hash;` চালু করলে 404 লুকায়, কিন্তু app1 stop/restart করলে আবার 404। এই কারণেই আমরা Redis বেছে নিয়েছি।

## জেনেশুনে রাখা দুর্বলতা (পরের পর্বে)
- Redis একটাই কপি: Redis থামলে request আটকে যায়।
- Redis-এ volume নেই: `docker compose down` করে আবার `up` দিলে সব লিংক উধাও। স্থায়ী database আসবে EP 03-এ।
- Deploy-এর সময় চলতি request কেন fail করে, L4 vs L7, SSL, connection draining: পার্ট ৩-এ।

## নোট
- `zone shortlink 64k;` না দিলে Nginx-এর প্রতিটা worker নিজের মতো Round Robin করে, তখন ক্রম এলোমেলো দেখায়।
- Nginx (ফ্রি ভার্সন) নিজে `/health` কল করে না; আসল request ফেইল হলে server-কে `fail_timeout` সময়ের জন্য বাদ দেয় (passive)। Active health check আছে Nginx Plus, HAProxy আর ক্লাউড Load Balancer-এ। Dockerfile-এর `HEALTHCHECK` শুধু Docker-এর জন্য, Nginx সেটা দেখে না।
- `depends_on` শুধু চালু হওয়ার ক্রম ঠিক করে, অ্যাপ "রেডি" কিনা সেটার অপেক্ষা করে না।
- Nginx শুরুতেই `app1/app2/app3` নাম থেকে IP বের করে রাখে। কন্টেইনার আবার চালু হয়ে নতুন IP পেলে Nginx reload লাগতে পারে (নতুন Nginx-এ `resolve` প্যারামিটার আছে, পরে দেখাব)।
