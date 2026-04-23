/**
 * TheSatTrack TLE Proxy Server
 * Run this alongside your static files to serve live CelesTrak TLE data
 * without CORS issues.
 *
 * Usage:
 *   npm install express node-fetch cors
 *   node proxy-server.js
 *
 * The app automatically tries same-origin endpoints such as /tle/active
 * before falling back to CelesTrak directly.
 */

const express  = require('express');
const cors     = require('cors');
const https    = require('https');
const app      = express();

app.use(cors());

// In-memory TLE cache (refresh every 2 hours)
const TLE_CACHE = {};
const CACHE_TTL = 2 * 60 * 60 * 1000; // 2 hours

async function fetchTLE(group) {
  const url = `https://celestrak.org/NORAD/elements/gp.php?GROUP=${encodeURIComponent(group.toUpperCase())}&FORMAT=tle`;
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'User-Agent': 'TheSatTrack/1.0' } }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        if (res.statusCode !== 200) {
          reject(new Error(`CelesTrak returned HTTP ${res.statusCode}: ${data.slice(0, 160)}`));
          return;
        }
        resolve(data);
      });
    }).on('error', reject);
  });
}

app.get('/tle/:group', async (req, res) => {
  const group = req.params.group.replace(/[^a-zA-Z0-9_-]/g, '');
  const now   = Date.now();

  // Return cached data if fresh
  if (TLE_CACHE[group] && now - TLE_CACHE[group].ts < CACHE_TTL) {
    console.log(`[CACHE HIT] ${group}`);
    res.set('Content-Type', 'text/plain');
    res.set('X-Cache', 'HIT');
    return res.send(TLE_CACHE[group].data);
  }

  try {
    console.log(`[FETCH] CelesTrak GP GROUP=${group.toUpperCase()}`);
    const data = await fetchTLE(group);
    if (!data.includes('\n1 ') || !data.includes('\n2 ')) {
      throw new Error('CelesTrak response was not TLE data');
    }
    TLE_CACHE[group] = { data, ts: now };
    res.set('Content-Type', 'text/plain');
    res.set('X-Cache', 'MISS');
    res.send(data);
  } catch (err) {
    console.error(`[ERROR] ${group}:`, err.message);
    // Return stale cache if available
    if (TLE_CACHE[group]) {
      res.set('X-Cache', 'STALE');
      return res.send(TLE_CACHE[group].data);
    }
    res.status(502).json({ error: 'Failed to fetch TLE data', group });
  }
});

// Health check
app.get('/health', (req, res) => res.json({ status: 'ok', cached: Object.keys(TLE_CACHE) }));

// Serve static files.
app.use(express.static(__dirname));

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  console.log(`TheSatTrack running on http://localhost:${PORT}`);
  console.log(`TLE endpoints: http://localhost:${PORT}/tle/active`);
  console.log(`               http://localhost:${PORT}/tle/cosmos-1408-debris`);
  console.log(`               http://localhost:${PORT}/tle/fengyun-1c-debris`);
});
