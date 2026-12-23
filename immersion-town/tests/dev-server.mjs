// Local dev server: serves the repo root on http://localhost:8765 and answers POST /mock-chat
// through ai-proxy/worker.js with a fake Workers AI binding (no network, no API key).
// Run: node immersion-town/tests/dev-server.mjs   (then open http://localhost:8765/immersion-town/)
// To point the game at the mock: localStorage['immersionTown.aiEndpoint'] = 'http://localhost:8765/mock-chat'
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
const PORT = Number(process.env.PORT) || 8765;
const ORIGIN = `http://localhost:${PORT}`;

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.tmx': 'application/xml; charset=utf-8',
  '.tsx': 'application/xml; charset=utf-8', '.xml': 'application/xml; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.woff2': 'font/woff2', '.ico': 'image/x-icon',
};

// Fake env.AI: the guard model says "safe" unless the text contains "UNSAFE_TEST";
// the chat model echoes a short tourist reply. FAKE_AI_FAIL=1 makes every call throw.
export const fakeAI = {
  calls: [],
  async run(model, input) {
    fakeAI.calls.push({ model, input });
    if (process.env.FAKE_AI_FAIL === '1') throw new Error('fake AI down');
    const msgs = (input && input.messages) || [];
    const last = msgs.length ? String(msgs[msgs.length - 1].content || '') : '';
    if (/guard/i.test(model)) {
      const all = msgs.map((m) => m.content).join(' ');
      return /UNSAFE_TEST/.test(all) ? { response: { safe: false, categories: ['S1'] } } : { response: { safe: true, categories: [] } };
    }
    const turn = msgs.filter((m) => m.role === 'user').length;
    return { response: `Thanks for telling me that (turn ${turn}). Can you say a bit more about "${last.slice(0, 30)}"?` };
  },
};

// Re-import worker.js whenever the file changes, so edits show up without restarting the server.
const WORKER_FILE = path.join(REPO, 'immersion-town', 'ai-proxy', 'worker.js');
async function getWorker() {
  const { mtimeMs } = await stat(WORKER_FILE);
  return (await import(`${pathToFileURL(WORKER_FILE).href}?v=${mtimeMs}`)).default;
}

async function mockChat(req, res) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = Buffer.concat(chunks);
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
  if (!headers.get('origin')) headers.set('origin', ORIGIN);
  const request = new Request(`${ORIGIN}/mock-chat`, { method: req.method, headers, body: req.method === 'POST' ? body : undefined });
  const env = { AI: fakeAI, ALLOWED_ORIGINS: ORIGIN };
  const ctx = { waitUntil() {}, passThroughOnException() {} };
  const out = await (await getWorker()).fetch(request, env, ctx);
  const outHeaders = {};
  out.headers.forEach((v, k) => { outHeaders[k] = v; });
  res.writeHead(out.status, outHeaders);
  res.end(Buffer.from(await out.arrayBuffer()));
}

async function serveFile(req, res) {
  const url = new URL(req.url, ORIGIN);
  let file = path.normalize(path.join(REPO, decodeURIComponent(url.pathname)));
  if (!file.startsWith(REPO)) { res.writeHead(403); return res.end('forbidden'); }
  try {
    const s = await stat(file);
    if (s.isDirectory()) file = path.join(file, 'index.html');
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
  } catch (e) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('not found');
  }
}

export function startServer(port = PORT) {
  const server = http.createServer((req, res) => {
    const p = new URL(req.url, ORIGIN).pathname;
    const run = p === '/mock-chat' ? mockChat(req, res) : serveFile(req, res);
    run.catch((e) => { res.writeHead(500); res.end(String(e && e.message)); });
  });
  return new Promise((resolve) => server.listen(port, () => resolve(server)));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startServer().then(() => console.log(`Immersion Town dev server: ${ORIGIN}/immersion-town/`));
}
