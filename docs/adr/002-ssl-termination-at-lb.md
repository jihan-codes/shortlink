# ADR 002: HTTPS শেষ হবে Load Balancer-এ (SSL termination)

- তারিখ: 2026-12-05 (EP 02 পার্ট ৩)
- অবস্থা: গৃহীত

## প্রেক্ষাপট
ShortLink এখনো শুধু HTTP-তে চলে, browser "Not secure" দেখায়। একই WiFi-তে কেউ থাকলে request পড়তে পারে। আরেকটা bug: app ছোট লিংক বানায় `http://shortlink/<code>` দিয়ে, কারণ Nginx app-কে নিজের upstream নাম (`Host: shortlink`) আর `http` পাঠায়। এই লিংক কোথাও খোলে না।

## বিকল্প
1. **SSL termination**: Nginx-এ TLS শেষ, ভেতরে plain HTTP। cert একটাই জায়গায়, Nginx L7 থাকে (path/host/cookie routing চলে)।
2. **SSL passthrough** (`stream` + `ssl_preread`): Nginx decrypt করে না, শুধু SNI দেখে TCP পাঠায়। তখন প্রতিটা app-এ cert লাগবে, আর L7 routing হারাই।
3. **Re-encryption**: Nginx decrypt করে, তারপর app-এর সাথেও TLS। ভেতরের network বিশ্বাস করা না গেলে (payment, health data) দরকার; বেশি CPU আর সব app-এ cert।

## সিদ্ধান্ত
বিকল্প ১। Nginx `listen 443 ssl; http2 on;`, port 80 থেকে `301` redirect HTTPS-এ। Nginx app-কে পাঠায় `Host`, `X-Real-IP`, `X-Forwarded-For`, `X-Forwarded-Proto`। Express-এ `app.set('trust proxy', 1)` যাতে `req.protocol` আর `req.ip` এই header থেকে আসে।

## ফলাফল
- ছোট লিংক এখন `https://localhost:8443/<code>`, `/whoami`-তে আসল client IP আর `https`।
- Local-এ self-signed cert (`certs/`, git-এ নেই)। browser warning দেবে, curl-এ `-k` লাগে।
- Production-এ: Let's Encrypt (certbot, auto renew) বা AWS ACM, আর HSTS header।
- `trust proxy` শুধু তখনই নিরাপদ যখন app-এ সরাসরি বাইরে থেকে ঢোকা যায় না (আমাদের app-এর port বাইরে খোলা নেই)। না হলে যে কেউ নকল `X-Forwarded-For` পাঠাতে পারে।
- Nginx থেকে app পর্যন্ত traffic encrypted না: একই Docker network-এ ঠিক আছে, আলাদা মেশিনে গেলে বিকল্প ৩ ভাবতে হবে।
