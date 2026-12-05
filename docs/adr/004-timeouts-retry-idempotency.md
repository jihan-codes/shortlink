# ADR 004: timeout, retry আর idempotency key

- তারিখ: 2026-12-05 (EP 02 পার্ট ৫)
- অবস্থা: গৃহীত

## প্রেক্ষাপট
একটা app আটকে গেলে (`docker compose pause app1`) Nginx-এর ডিফল্ট setting-এ:
- GET: ৬০.০৭ সেকেন্ড অপেক্ষা (`proxy_read_timeout` ডিফল্ট 60s), তারপর আরেকটা server-এ retry করে 200।
- POST: ৬০.০১ সেকেন্ড পর 504। POST ডিফল্টে retry হয় না (non-idempotent)।
- timeout ছোট করার পর POST 504 পেল ৩ সেকেন্ডে, কিন্তু app1 ছেড়ে দেওয়ার পর link ঠিকই তৈরি হলো। Client error দেখল, অথচ কাজ হয়ে গেছে।
- `proxy_next_upstream ... non_idempotent` দিলে একটা POST থেকে ২টা link তৈরি হলো।

## বিকল্প
1. ডিফল্ট রাখা: ধীর server-এ user ৬০ সেকেন্ড আটকে থাকে।
2. ছোট timeout + সব request retry (`non_idempotent`): দ্রুত, কিন্তু duplicate write।
3. ছোট timeout + শুধু idempotent request retry + POST-এ `Idempotency-Key`: client নিরাপদে আবার পাঠাতে পারে, server একবারই কাজ করে।

## সিদ্ধান্ত
বিকল্প ৩।
- Nginx: `proxy_connect_timeout 1s`, `proxy_send_timeout 5s`, `proxy_read_timeout 3s` (আমাদের সবচেয়ে ধীর আসল endpoint-এর চেয়ে বড়), `proxy_next_upstream error timeout`, `proxy_next_upstream_tries 2`।
- app: `POST /shorten`-এ `Idempotency-Key` header থাকলে Redis-এ `SET idem:<key> pending NX EX 86400`। key আগে থেকে থাকলে: এখনো `pending` হলে 409, শেষ হলে আগের response (200)।
- upstream `keepalive 16` + `keepalive_timeout 4s` (Node-এর ডিফল্ট 5s-এর আগে Nginx নিজে বন্ধ করে)।
- `/shorten`-এ `limit_req` 5 r/s, burst 5, status 429।
- access log-এ `$upstream_addr`, `$upstream_response_time`, `$upstream_connect_time`।

## ফলাফল
- আটকে থাকা app থাকলেও GET ৩.০১৬ সেকেন্ডে 200 (log: `upstream=172.18.0.4:3000, 172.18.0.3:3000 time=3.005, 0.001`)।
- `non_idempotent` + `Idempotency-Key`: request দুই server-এ গেলেও link একটাই।
- keepalive ছাড়া ৩০০ request-এ ২৮১টা TIME_WAIT socket, keepalive-এ ১২টা ESTABLISHED।
- একসাথে ১৫টা POST: ৬টা 201, ৯টা 429।

## জেনেশুনে রাখা দুর্বলতা
- `pending` অবস্থায় app crash করলে key ২৪ ঘণ্টা `pending` থেকে যায়, client 409 পেতে থাকে। Production-এ `pending`-এর TTL ছোট রাখুন (যেমন request timeout-এর কয়েক গুণ), বা error হলে key মুছে দিন।
- একই key দিয়ে অন্য body পাঠালে আগের response ফেরত আসে; production-এ body-র hash রেখে mismatch হলে 422 দেওয়া ভালো।
- retry-এর সংখ্যা Nginx-এ সীমিত (২), কিন্তু client নিজেও retry করলে মোট চাপ গুণ হয়ে বাড়ে। Client-এ exponential backoff + jitter দরকার।
