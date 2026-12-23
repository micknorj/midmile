import { createReadStream } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const output = fileURLToPath(new URL('../../dist/cloudflare/', import.meta.url));
const types = {
  '.bin': 'application/octet-stream',
  '.json': 'application/json',
  '.mp3': 'audio/mpeg',
  '.webp': 'image/webp',
};

async function indexFiles(prefix = '') {
  for (const entry of await readdir(resolve(output, '.' + (prefix || '/')), { withFileTypes: true })) {
    const url = prefix + '/' + entry.name;
    if (entry.isDirectory()) await indexFiles(url);
    else if (entry.isFile() && url !== '/_headers') files.set(url, resolve(output, '.' + url));
  }
}

const files = new Map();
await indexFiles();

const rules = [];
for (const line of (await readFile(resolve(output, '_headers'), 'utf8')).split(/\r?\n/)) {
  if (line.startsWith('/')) {
    rules.push({ route: line, headers: {} });
  } else if (line.trim()) {
    const colon = line.indexOf(':');
    rules.at(-1).headers[line.slice(0, colon).trim()] = line.slice(colon + 1).trim();
  }
}

createServer((request, response) => {
  const url = new URL(request.url, 'http://127.0.0.1').pathname;
  const file = files.get(url);
  if (!file || !['GET', 'HEAD'].includes(request.method)) {
    response.writeHead(404).end();
    return;
  }

  const headers = { 'Content-Type': types[extname(file)] || 'text/plain; charset=utf-8' };
  for (const rule of rules) {
    if (rule.route.endsWith('*') ? url.startsWith(rule.route.slice(0, -1)) : url === rule.route) {
      Object.assign(headers, rule.headers);
    }
  }
  response.writeHead(200, headers);
  if (request.method === 'HEAD') response.end();
  else createReadStream(file).on('error', () => response.destroy()).pipe(response);
}).listen(8787, '127.0.0.1');
