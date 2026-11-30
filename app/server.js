const express = require('express');
const { createClient } = require('redis');

const app = express();
const NAME = process.env.NAME || 'app';
const redis = createClient({ url: process.env.REDIS_URL });
redis.on('error', (err) => console.error('redis error:', err.message));

app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

app.get('/', (req, res) => {
  res.json({ app: 'ShortLink', server: NAME });
});

app.post('/shorten', async (req, res) => {
  const longUrl = req.query.url;
  if (!longUrl) return res.status(400).json({ error: 'url is required' });
  const code = Math.random().toString(36).slice(2, 8);
  await redis.set(`link:${code}`, longUrl);
  res.status(201).json({ short: `localhost:8080/${code}`, server: NAME });
});

app.get('/:code', async (req, res) => {
  const longUrl = await redis.get(`link:${req.params.code}`);
  if (!longUrl) return res.status(404).json({ error: 'link not found', server: NAME });
  res.redirect(longUrl);
});

redis.connect().then(() => {
  app.listen(3000, () => console.log(`${NAME} listening on 3000`));
});
