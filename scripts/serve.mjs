// Tiny static file server for the generated addon in docs/.
// Usage: node scripts/serve.mjs [port]

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', 'docs');
const PORT = Number(process.argv[2] || process.env.PORT || 8787);

const MIME = {
  '.json': 'application/json; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
};

const server = http.createServer((req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    let rel = decodeURIComponent(url.pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    const target = path.resolve(ROOT, `.${rel}`);
    if (target !== ROOT && !target.startsWith(`${ROOT}${path.sep}`)) {
      res.writeHead(403).end('Forbidden');
      return;
    }
    const send = (file) => {
      res.writeHead(200, {
        'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'access-control-allow-origin': '*',
        'cache-control': 'public, max-age=300',
      });
      fs.createReadStream(file).pipe(res);
    };
    fs.stat(target, (err, stat) => {
      if (!err && stat.isDirectory()) {
        const index = path.join(target, 'index.html');
        fs.stat(index, (indexErr, indexStat) => {
          if (indexErr || !indexStat.isFile()) {
            res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
            return;
          }
          send(index);
        });
        return;
      }
      if (err || !stat.isFile()) {
        res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
        return;
      }
      send(target);
    });
  } catch (err) {
    res.writeHead(500, { 'content-type': 'text/plain' }).end(String(err));
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Anime Franchises addon: http://127.0.0.1:${PORT}/manifest.json`);
});
