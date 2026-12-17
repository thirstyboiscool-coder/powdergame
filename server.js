const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');
const pool = require('./db.js');

const PORT = Number(process.env.PORT) || 3000;
const ROOT_DIR = __dirname;
const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MB limit for saves + thumbnails

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

const BLOCKED_PREFIXES = ['/tests', '/.git', '/.github', '/node_modules'];
const BLOCKED_FILES = new Set([
  '/server.js',
  '/db.js',
  '/package.json',
  '/package-lock.json',
  '/.env',
  '/.htaccess',
  '/.gitignore',
  '/README.md',
  '/src/package.json',
]);

let schemaReady = false;

async function ensureSchema() {
  if (schemaReady) return true;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS simulations (
      id INT AUTO_INCREMENT PRIMARY KEY,
      title VARCHAR(80) NOT NULL,
      author VARCHAR(40) NOT NULL DEFAULT 'Anonymous',
      description VARCHAR(240) NOT NULL DEFAULT '',
      tags VARCHAR(120) NOT NULL DEFAULT '',
      width INT NOT NULL,
      height INT NOT NULL,
      particle_count INT NOT NULL DEFAULT 0,
      votes INT NOT NULL DEFAULT 0,
      views INT NOT NULL DEFAULT 0,
      thumbnail MEDIUMTEXT,
      data_json MEDIUMTEXT NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);
  schemaReady = true;
  return true;
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

async function handleApi(req, res, url) {
  const pathname = url.pathname;

  // Health check
  if (req.method === 'GET' && pathname === '/api/health') {
    try {
      await pool.query('SELECT 1');
      await ensureSchema();
      sendJson(res, 200, { ok: true, database: 'connected' });
    } catch (err) {
      sendJson(res, 503, { ok: false, database: 'unavailable', error: err.message });
    }
    return;
  }

  // List community saves
  if (req.method === 'GET' && pathname === '/api/saves') {
    try {
      await ensureSchema();
      const sort = url.searchParams.get('sort') === 'new' ? 'created_at DESC, id DESC' : 'votes DESC, id DESC';
      const q = (url.searchParams.get('q') || '').trim();
      let rows;
      if (q) {
        const like = `%${q}%`;
        [rows] = await pool.query(
          `SELECT id, title, author, description, tags, width, height, particle_count, votes, views, thumbnail, created_at
           FROM simulations
           WHERE title LIKE ? OR author LIKE ? OR tags LIKE ?
           ORDER BY ${sort}
           LIMIT 48`,
          [like, like, like]
        );
      } else {
        [rows] = await pool.query(
          `SELECT id, title, author, description, tags, width, height, particle_count, votes, views, thumbnail, created_at
           FROM simulations
           ORDER BY ${sort}
           LIMIT 48`
        );
      }
      sendJson(res, 200, { ok: true, saves: rows });
    } catch (err) {
      sendJson(res, 503, { ok: false, error: 'Database unavailable', detail: err.message });
    }
    return;
  }

  // Publish new save
  if (req.method === 'POST' && pathname === '/api/saves') {
    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err.message });
      return;
    }

    const title = String(body.title || '').trim().slice(0, 80);
    const author = String(body.author || 'Anonymous').trim().slice(0, 40) || 'Anonymous';
    const description = String(body.description || '').trim().slice(0, 240);
    const tags = String(body.tags || '').trim().slice(0, 120);
    const data = body.data;
    const thumbnail = typeof body.thumbnail === 'string' && body.thumbnail.startsWith('data:image/png;base64,')
      ? body.thumbnail.slice(0, 350000)
      : null;

    if (!title) {
      sendJson(res, 400, { ok: false, error: 'Title is required' });
      return;
    }
    if (!data || data.format !== 'powderforge-v1' || !Array.isArray(data.cells)) {
      sendJson(res, 400, { ok: false, error: 'Invalid simulation payload' });
      return;
    }

    const width = Math.max(16, Math.min(800, Number(data.width) || 320));
    const height = Math.max(16, Math.min(600, Number(data.height) || 200));
    const particleCount = data.cells.length;
    const serialized = JSON.stringify({
      format: 'powderforge-v1',
      width,
      height,
      cells: data.cells,
    });

    try {
      await ensureSchema();
      const [result] = await pool.query(
        `INSERT INTO simulations (title, author, description, tags, width, height, particle_count, thumbnail, data_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [title, author, description, tags, width, height, particleCount, thumbnail, serialized]
      );
      sendJson(res, 201, { ok: true, id: result.insertId });
    } catch (err) {
      sendJson(res, 503, { ok: false, error: 'Failed to save to database', detail: err.message });
    }
    return;
  }

  // Upvote a simulation: POST /api/saves/:id/vote
  const voteMatch = pathname.match(/^\/api\/saves\/(\d+)\/vote$/);
  if (req.method === 'POST' && voteMatch) {
    const id = Number(voteMatch[1]);
    try {
      await ensureSchema();
      const [result] = await pool.query('UPDATE simulations SET votes = votes + 1 WHERE id = ?', [id]);
      if (result.affectedRows === 0) {
        sendJson(res, 404, { ok: false, error: 'Simulation not found' });
        return;
      }
      const [rows] = await pool.query('SELECT votes FROM simulations WHERE id = ?', [id]);
      sendJson(res, 200, { ok: true, id, votes: rows[0]?.votes ?? 0 });
    } catch (err) {
      sendJson(res, 503, { ok: false, error: 'Database unavailable', detail: err.message });
    }
    return;
  }

  // Fetch single simulation: GET /api/saves/:id
  const getMatch = pathname.match(/^\/api\/saves\/(\d+)$/);
  if (req.method === 'GET' && getMatch) {
    const id = Number(getMatch[1]);
    try {
      await ensureSchema();
      const [rows] = await pool.query(
        'SELECT id, title, author, description, tags, width, height, particle_count, votes, views, data_json, created_at FROM simulations WHERE id = ?',
        [id]
      );
      if (!rows.length) {
        sendJson(res, 404, { ok: false, error: 'Simulation not found' });
        return;
      }
      await pool.query('UPDATE simulations SET views = views + 1 WHERE id = ?', [id]);
      const row = rows[0];
      sendJson(res, 200, {
        ok: true,
        save: {
          ...row,
          views: (row.views || 0) + 1,
          data: JSON.parse(row.data_json),
        },
      });
    } catch (err) {
      sendJson(res, 503, { ok: false, error: 'Database unavailable', detail: err.message });
    }
    return;
  }

  sendJson(res, 404, { ok: false, error: 'API route not found' });
}

function serveStatic(req, res, url) {
  let reqPath = decodeURIComponent(url.pathname);
  if (reqPath === '/') reqPath = '/index.html';

  if (BLOCKED_FILES.has(reqPath) || BLOCKED_PREFIXES.some((p) => reqPath === p || reqPath.startsWith(`${p}/`))) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  const resolved = path.resolve(ROOT_DIR, `.${reqPath}`);
  if (!resolved.startsWith(ROOT_DIR)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  fs.stat(resolved, (err, stats) => {
    if (err || !stats.isFile()) {
      const notFoundPath = path.join(ROOT_DIR, '404.html');
      fs.readFile(notFoundPath, (nfErr, nfData) => {
        res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(nfErr ? '404 Not Found' : nfData);
      });
      return;
    }

    const ext = path.extname(resolved).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const cacheControl = ext === '.html' ? 'no-cache, must-revalidate' : 'public, max-age=3600, must-revalidate';

    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': cacheControl,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
    });
    fs.createReadStream(resolved).pipe(res);
  });
}

function createAppServer() {
  return http.createServer((req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    if (url.pathname.startsWith('/api/')) {
      handleApi(req, res, url);
    } else {
      serveStatic(req, res, url);
    }
  });
}

if (require.main === module) {
  const server = createAppServer();
  ensureSchema().catch(() => {
    // Database might not be ready on cold start; API routes retry ensureSchema().
  });
  server.listen(PORT, () => {
    console.log(`PowderForge server running on port ${PORT}`);
  });
}

module.exports = { createAppServer, ensureSchema };
