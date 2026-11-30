# ADR 001: লিংক রাখব Redis-এ, অ্যাপ থাকবে stateless

- তারিখ: 2026-11-30 (EP 02 পার্ট ২)
- অবস্থা: গৃহীত

## প্রেক্ষাপট
পার্ট ১-এ প্রতিটা অ্যাপ কপি লিংক রাখত নিজের মেমোরির `Map`-এ। Load Balancer Round Robin করে, তাই app1-এ বানানো লিংক app2/app3-তে গেলে **404**। কপি restart হলেও সব লিংক মুছে যায়।

## বিকল্প
1. **Sticky session (`ip_hash`)**: একই IP সবসময় একই server-এ।
   - সমস্যা: সেই server থামলে বা restart হলে লিংক হারায় (আবার 404)। Nginx IPv4-এর প্রথম ৩টা অংশ দিয়ে hash করে, তাই একই NAT-এর পেছনের সব user একটাই server-এ গিয়ে পড়ে। bug লুকায়, ঠিক করে না।
2. **Shared store (Redis)**: সব কপি একই জায়গা থেকে পড়ে আর লেখে।

## সিদ্ধান্ত
বিকল্প ২। লিংক থাকবে Redis-এ (`link:<code>` key), অ্যাপ কপিগুলো stateless। Load Balancer যেকোনো algorithm চালাতে পারে।

## ফলাফল
- যেকোনো কপি যেকোনো লিংক redirect করতে পারে; অ্যাপ restart করলেও লিংক থাকে।
- নতুন dependency: Redis। `redis.on('error', ...)` না থাকলে Redis restart হলে সব অ্যাপ crash করে (Nginx 502)।
- এখনো দুর্বলতা: Redis একটাই (single point of failure), আর volume ছাড়া Redis container নতুন করে উঠলে সব লিংক উধাও। স্থায়ী database আসবে EP 03-এ।
