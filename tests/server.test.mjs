import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createAppServer } = require('../server.js');

function request(server, method, path, body = null) {
  return new Promise((resolve, reject) => {
    const addr = server.address();
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: addr.port,
        path,
        method,
        headers: body ? { 'Content-Type': 'application/json' } : {},
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );
    req.on('error', reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

test('server serves static files, protects internal files, and validates API payloads', async () => {
  const server = createAppServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    const home = await request(server, 'GET', '/');
    assert.equal(home.status, 200);
    assert.match(home.headers['content-type'], /text\/html/);
    assert.ok(home.body.includes('PowderForge'));

    const js = await request(server, 'GET', '/src/main.js');
    assert.equal(js.status, 200);
    assert.match(js.headers['content-type'], /text\/javascript/);

    const blockedDb = await request(server, 'GET', '/db.js');
    assert.equal(blockedDb.status, 403);

    const blockedServer = await request(server, 'GET', '/server.js');
    assert.equal(blockedServer.status, 403);

    const badSave = await request(server, 'POST', '/api/saves', { title: '' });
    assert.equal(badSave.status, 400);
    const parsedBad = JSON.parse(badSave.body);
    assert.equal(parsedBad.ok, false);

    const notFound = await request(server, 'GET', '/does-not-exist');
    assert.equal(notFound.status, 404);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
