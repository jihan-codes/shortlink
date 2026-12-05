const express = require('express');
const { createClient } = require('redis');

const app = express();
app.set('trust proxy', 1);
const NAME = process.env.NAME || 'app';
const VERSION = process.env.VERSION || 'v1';
const redis = createClient({ url: process.env.REDIS_URL });
redis.on('error', (err) => console.error('redis error:', err.message));
let shuttingDown = false;

// liveness: is the process alive? (if not, restart it)
app.get('/health/live', (req, res) => {
  res.json({ status: 'ok' });
});

// readiness: can it serve traffic right now? (if not, send no traffic)
app.get('/health/ready', (req, res) => {
  if (shuttingDown) return res.status(503).json({ status: 'shutting down' });
  if (!redis.isReady) return res.status(503).json({ status: 'redis down' });
  res.json({ status: 'ready' });
});

app.get('/', (req, res) => {
  res.json({ app: 'ShortLink', server: NAME, version: VERSION });
});

app.all('/slow', async (req, res) => {
  const ms = Number(req.query.ms) || 3000;
  await new Promise((r) => setTimeout(r, ms));
  res.json({ server: NAME, took: ms });
});

app.get('/whoami', (req, res) => {
  res.json({ server: NAME, ip: req.ip, protocol: req.protocol, host: req.get('host') });
});

app.post('/shorten', async (req, res) => {
  const longUrl = req.query.url;
  if (!longUrl) return res.status(400).json({ error: 'url is required' });

  // Idempotency-Key: same key = same answer, the link is created only once
  const key = req.get('Idempotency-Key');
  if (key) {
    const isNew = await redis.set(`idem:${key}`, 'pending', { NX: true, EX: 86400 });
    if (!isNew) {
      const saved = await redis.get(`idem:${key}`);
      if (saved === 'pending') return res.status(409).json({ error: 'in progress' });
      return res.status(200).json(JSON.parse(saved));
    }
  }

  const code = Math.random().toString(36).slice(2, 8);
  await redis.set(`link:${code}`, longUrl);
  const body = { short: `${req.protocol}://${req.get('host')}/${code}`, server: NAME };
  if (key) await redis.set(`idem:${key}`, JSON.stringify(body), { EX: 86400 });
  res.status(201).json(body);
});

app.get('/:code', async (req, res) => {
  const longUrl = await redis.get(`link:${req.params.code}`);
  if (!longUrl) return res.status(404).json({ error: 'link not found', server: NAME });
  res.redirect(longUrl);
});

redis.connect().then(() => {
  const server = app.listen(3000, () => console.log(`${NAME} ${VERSION} listening on 3000`));

  process.on('SIGTERM', () => {
    console.log(`${NAME}: SIGTERM, finishing in-flight requests`);
    shuttingDown = true;
    server.close(async () => {
      await redis.quit();
      console.log(`${NAME}: all requests done, bye`);
      process.exit(0);
    });
  });
});
