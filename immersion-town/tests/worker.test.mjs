import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT } from './harness.mjs';

const W = await import(pathToFileURL(path.join(ROOT, 'ai-proxy', 'worker.js')).href);
const DATA = JSON.parse(readFileSync(path.join(ROOT, 'data/npc-dialogues-v4.json'), 'utf8'));
const ORIGIN = 'https://lexiphoria.github.io';

const body = (over = {}) => ({
  mission: 'q_u6', goalsDone: [], conv: 'conv-abc123',
  messages: [{ role: 'assistant', content: 'Is it the same in Viet Nam?' }, { role: 'user', content: 'No, men can sew too.' }],
  ...over,
});

function fakeAI({ reply = 'That is great! Who does the cooking at your home?', guard = { response: { safe: true, categories: [] } }, guardThrows = false, modelThrows = false } = {}) {
  const calls = [];
  return {
    calls,
    async run(model, input) {
      calls.push({ model, input });
      if (model === W.GUARD) {
        if (guardThrows) throw new Error('guard down');
        return guard;
      }
      if (modelThrows) throw new Error('model down');
      return { response: reply };
    },
  };
}

async function call(b, { ai = fakeAI(), origin = ORIGIN, ip = '1.2.3.4' } = {}) {
  const req = new Request('https://worker.test/', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json', 'CF-Connecting-IP': ip },
    body: typeof b === 'string' ? b : JSON.stringify(b),
  });
  const res = await W.default.fetch(req, { AI: ai });
  let json = null;
  try { json = await res.json(); } catch (e) { /* no body */ }
  return { status: res.status, json, ai };
}

test('fixed model and guard ids', () => {
  assert.equal(W.MODEL, '@cf/meta/llama-3.3-70b-instruct-fp8-fast');
  assert.equal(W.GUARD, '@cf/meta/llama-guard-3-8b');
});

test('missions match the game data (ids, tourists, goal texts)', () => {
  assert.deepEqual(Object.keys(W.MISSIONS), DATA.quests.map((q) => q.id));
  for (const q of DATA.quests) {
    assert.equal(W.MISSIONS[q.id].npc, q.npc, q.id);
    assert.deepEqual(W.MISSIONS[q.id].goals, q.goals.map((g) => g.text), q.id);
  }
});

test('readRequest rejects bad input', () => {
  assert.ok(W.readRequest(body()));
  assert.equal(W.readRequest(body({ mission: 'q_ev' })), null);
  assert.equal(W.readRequest(body({ goalsDone: [4] })), null);
  assert.equal(W.readRequest(body({ goalsDone: [-1] })), null);
  assert.equal(W.readRequest(body({ goalsDone: 'x' })), null);
  assert.equal(W.readRequest(body({ conv: '' })), null);
  assert.equal(W.readRequest(body({ conv: 'bad id with spaces' })), null);
  const ten = Array.from({ length: 10 }, (_, i) => [{ role: 'user', content: `hi ${i}` }, { role: 'assistant', content: 'ok?' }]).flat();
  assert.equal(W.readRequest(body({ messages: [...ten.slice(0, 19)] })), null, 'more than 9 user messages');
  assert.equal(W.readRequest(body({ messages: [{ role: 'assistant', content: 'Hi?' }] })), null, 'last message must be the student');
  assert.equal(W.readRequest(null), null);
});

test('readRequest drops unknown fields such as a nickname', () => {
  const r = W.readRequest(body({ nick: 'Mèo', name: 'Nguyen Van A' }));
  assert.equal(JSON.stringify(r).includes('Mèo'), false);
  assert.equal(JSON.stringify(r).includes('Nguyen'), false);
});

test('systemPrompt lists only the unmet goals plus the rules', () => {
  const p = W.systemPrompt('q_u7', [0]);
  const goals = DATA.quests.find((q) => q.id === 'q_u7').goals.map((g) => g.text);
  assert.ok(!p.includes(goals[0]), 'goal 1 is met');
  for (const g of goals.slice(1)) assert.ok(p.includes(g), g);
  assert.match(p, /B1/);
  assert.match(p, /35 words/);
  assert.match(p, /personal information/i);
  assert.match(p, /Professor David/);
});

test('systemPrompt on the last turn asks for a goodbye', () => {
  assert.match(W.systemPrompt('q_u6', [], { lastTurn: true }), /last|goodbye/i);
  assert.doesNotMatch(W.systemPrompt('q_u6', []), /goodbye/i);
});

test('isSafe handles the guard output shapes', () => {
  assert.equal(W.isSafe({ response: { safe: true, categories: [] } }), true);
  assert.equal(W.isSafe({ response: { safe: false, categories: ['S1'] } }), false);
  assert.equal(W.isSafe({ response: 'safe' }), true);
  assert.equal(W.isSafe({ response: ' safe\n' }), true);
  assert.equal(W.isSafe({ response: 'unsafe\nS1' }), false);
  assert.equal(W.isSafe(null), false);
  assert.equal(W.isSafe({}), false);
  assert.equal(W.isSafe({ response: { safe: 'yes' } }), false);
});

test('handler: safe reply returns 200 with the tidied reply', async () => {
  const r = await call(body({ conv: 'conv-safe-1' }));
  assert.equal(r.status, 200);
  assert.equal(r.json.reply, 'That is great! Who does the cooking at your home?');
  assert.equal(r.json.model, W.MODEL);
  const guardCall = r.ai.calls.find((c) => c.model === W.GUARD);
  assert.deepEqual(guardCall.input.messages.map((m) => m.role), ['user', 'assistant']);
  assert.equal(guardCall.input.messages[0].content, 'No, men can sew too.');
  const sys = r.ai.calls.find((c) => c.model === W.MODEL).input.messages[0];
  assert.equal(sys.role, 'system');
});

test('handler: a three-sentence reply keeps the closing question', async () => {
  const ai = fakeAI({ reply: 'Wow, that is really interesting! Many families in Australia share chores now. Who does the cooking in your family?' });
  const r = await call(body({ conv: 'conv-three-1' }), { ai });
  assert.equal(r.status, 200);
  assert.equal(r.json.reply, 'Wow, that is really interesting! Who does the cooking in your family?');
  const plain = fakeAI({ reply: 'Good. Very good. Nice to meet you.' });
  const r2 = await call(body({ conv: 'conv-three-2' }), { ai: plain });
  assert.equal(r2.json.reply, 'Good. Very good.');
});

test('handler: guard unsafe or failing → blocked', async () => {
  const unsafe = await call(body({ conv: 'conv-unsafe-1' }), { ai: fakeAI({ guard: { response: 'unsafe\nS10' } }) });
  assert.equal(unsafe.status, 200);
  assert.deepEqual(unsafe.json, { blocked: true });
  const broken = await call(body({ conv: 'conv-unsafe-2' }), { ai: fakeAI({ guardThrows: true }) });
  assert.deepEqual(broken.json, { blocked: true });
});

test('handler: model failure → 502', async () => {
  const r = await call(body({ conv: 'conv-fail-1' }), { ai: fakeAI({ modelThrows: true }) });
  assert.equal(r.status, 502);
  assert.ok(r.json.error);
});

test('handler: 13th request in a minute on one conversation → 429', async () => {
  let last;
  for (let i = 0; i < 13; i++) last = await call(body({ conv: 'conv-rate-1' }), { ip: '9.9.9.9' });
  assert.equal(last.status, 429);
  const other = await call(body({ conv: 'conv-rate-2' }), { ip: '9.9.9.9' });
  assert.equal(other.status, 200, 'another conversation on the same IP still works');
});

test('handler: wrong origin → 403, bad JSON → 400', async () => {
  assert.equal((await call(body(), { origin: 'https://evil.example' })).status, 403);
  assert.equal((await call('{not json', { ip: '5.5.5.5' })).status, 400);
  assert.equal((await call(body({ mission: 'nope' }), { ip: '5.5.5.6' })).status, 400);
});
