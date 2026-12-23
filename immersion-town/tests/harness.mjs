// Loads the game's browser scripts into a Node vm context with stub browser globals.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function makeStorage(map) {
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    clear: () => map.clear(),
    key: (i) => [...map.keys()][i] ?? null,
    get length() { return map.size; },
  };
}

function stubElement() {
  const el = {
    style: {}, dataset: {}, children: [], classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute() {}, getAttribute: () => null, removeAttribute() {},
    appendChild(c) { this.children.push(c); return c; }, append() {}, prepend() {}, remove() {},
    addEventListener() {}, removeEventListener() {}, querySelector: () => null, querySelectorAll: () => [],
    click() {}, focus() {}, blur() {},
    textContent: '', innerHTML: '', value: '',
  };
  return el;
}

/**
 * Run browser scripts (paths relative to immersion-town/) in one vm context.
 * @param {string[]} files
 * @param {{storage?: Map<string,string>, session?: Map<string,string>, search?: string, globals?: object}} [opts]
 *   globals: extra or replacement window properties (e.g. fake SpeechRecognition, MediaRecorder)
 * @returns {{IT: any, storage: Map<string,string>, session: Map<string,string>, window: any}}
 */
export function loadBrowserScripts(files, opts = {}) {
  const storage = opts.storage || new Map();
  const session = opts.session || new Map();
  const search = opts.search || '';
  const window = {
    isSecureContext: false,
    localStorage: makeStorage(storage),
    sessionStorage: makeStorage(session),
    location: { search, hash: '', hostname: 'localhost', href: `http://localhost:8765/immersion-town/${search}`, pathname: '/immersion-town/' },
    navigator: { userAgent: 'node-test', language: 'en-US' },
    document: {
      createElement: stubElement, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
      addEventListener() {}, body: stubElement(), documentElement: stubElement(),
    },
    addEventListener() {}, removeEventListener() {},
    setTimeout, clearTimeout, setInterval, clearInterval,
    URL: class extends URL { static createObjectURL() { return 'blob:test'; } static revokeObjectURL() {} },
    URLSearchParams,
    Blob: globalThis.Blob,
    console,
  };
  Object.assign(window, opts.globals || {});
  window.window = window;
  window.self = window;
  window.globalThis = window;
  const ctx = vm.createContext(window);
  for (const f of files) {
    const code = readFileSync(path.join(ROOT, f), 'utf8');
    vm.runInContext(code, ctx, { filename: f });
  }
  return { IT: window.IT, storage, session, window };
}
