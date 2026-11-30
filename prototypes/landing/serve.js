/* CODR landing — tiny static dev server (no dependencies).
   Why: i18n.js loads the JSON files with fetch(), which does not work from file://.
   Usage (from prototypes/landing):  node serve.js        → http://localhost:8080
                                     PORT=3000 node serve.js
   Dev only: binds to localhost, sends no-store, serves only files inside this folder. */
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const PORT = Number(process.env.PORT) || 8080;
const TYPES = {

  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};

const send = (res, status, body, type = 'text/plain; charset=utf-8') => {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(body);
};

http.createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');

  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); }
  catch { return send(res, 400, 'Bad request'); }

  if (pathname === '/favicon.ico') { res.writeHead(204); return res.end(); }

  let file = path.join(ROOT, pathname);
  if (file !== ROOT && !file.startsWith(ROOT + path.sep)) return send(res, 403, 'Forbidden');

  fs.stat(file, (err, stat) => {
    if (!err && stat.isDirectory()) file = path.join(file, 'index.html');
    fs.readFile(file, (readErr, data) => {
      if (readErr) {
        /* A missing PAGE (no extension or .html) answers 404 with the styled 404.html; <base href="/"> keeps its relative
           asset/link paths working at any depth (/a/b/c). A missing asset (css/js/json…) stays a plain 404. */
        const ext = path.extname(pathname).toLowerCase();
        if (ext !== '' && ext !== '.html') return send(res, 404, 'Not found');
        return fs.readFile(path.join(ROOT, '404.html'), 'utf8', (e, page) => {
          if (e) return send(res, 404, 'Not found');
          send(res, 404, req.method === 'HEAD' ? '' : page.replace('<head>', '<head>\n<base href="/">'), TYPES['.html']);
        });
      }
      send(res, 200, req.method === 'HEAD' ? '' : data, TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream');
    });
  });
}).listen(PORT, '127.0.0.1', () => console.log(`CODR landing dev server: http://localhost:${PORT}`));
