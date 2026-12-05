# ADR 003: graceful shutdown + readiness + rolling deploy

- তারিখ: 2026-12-05 (EP 02 পার্ট ৪)
- অবস্থা: গৃহীত

## প্রেক্ষাপট
তিনটা app একসাথে নতুন করে চালু করলে (৬টা loop একটানা request পাঠাচ্ছিল) ৫২৫টা সফল, ২,৮৫৮টা 502, টানা প্রায় ১৩ সেকেন্ড। কারণ:
- Node container-এ PID 1, SIGTERM handler নেই → `docker stop` ১০.৩ সেকেন্ড পর SIGKILL (exit 137), চলতি POST পায় 502।
- Nginx জানে না কোন server বন্ধ হচ্ছে; container নতুন হলে IP বদলায়।
- নতুন container রেডি হওয়ার আগেই traffic পেতে পারে।

## বিকল্প
1. **Blue-green**: পুরো নতুন সেট চালু করে Nginx `proxy_pass` বদলে reload। rollback দ্রুত, কিন্তু কিছু সময় দ্বিগুণ container।
2. **Rolling + graceful shutdown**: একটা একটা করে বদলানো, প্রতিটা healthy হলে পরেরটা।
3. **Canary**: নতুন version-কে `weight` দিয়ে অল্প traffic। rollout-এর ধরন, rolling/blue-green-এর সাথে মিলিয়ে ব্যবহার করা যায়।

## সিদ্ধান্ত
বিকল্প ২ (`deploy.sh`), canary দরকার হলে `weight` দিয়ে হাতে।
- app: `/health/live` (হালকা) আর `/health/ready` (shutting down বা Redis না থাকলে 503)। SIGTERM-এ `shuttingDown = true`, `server.close()`, `redis.quit()`, `exit(0)`।
- compose: `stop_grace_period: 30s` (আমাদের সবচেয়ে লম্বা request-এর চেয়ে বড়)।
- Dockerfile: HEALTHCHECK প্রতি ২ সেকেন্ডে `/health/ready`।
- Nginx: `resolver 127.0.0.11 valid=5s` + প্রতিটা server-এ `resolve` (ফ্রি nginx-এ 1.27.3 থেকে), `fail_timeout=5s`।
- `deploy.sh`: প্রতিটা app healthy হওয়ার পর `sleep 5`।

## ফলাফল
- deploy ১৭ সেকেন্ড, ৯৩২টা request, সবগুলো 200।
- প্রথম চেষ্টায় `fail_timeout=10s` আর sleep ছাড়া ৯৮৫টা 502 ("no live upstreams"): একটা server-এর fail penalty শেষ হওয়ার আগেই বাকি দুটোও বদলাতে গিয়েছিলাম। শিক্ষা: deploy-এর প্রতিটা ধাপের মাঝে LB-র penalty/DNS সময়ের চেয়ে বেশি অপেক্ষা।
- ফ্রি Nginx readiness পড়ে না (active health check নেই); শুধু deploy script আর Docker পড়ে। Kubernetes/AWS-এ গেলে LB নিজেই পড়বে।
- readiness-এ Redis চেক মানে Redis পড়লে সব app একসাথে not-ready। LB active check করলে তখন কেউ থাকবে না; এটা জেনেশুনে রাখা।
