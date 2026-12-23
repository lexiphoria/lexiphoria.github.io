import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadBrowserScripts } from './harness.mjs';

const plain = (v) => JSON.parse(JSON.stringify(v));
const fresh = (storage) => loadBrowserScripts(['js/core.js', 'js/study.js'], { storage });

test('defaults drop name and lang, add nick, suggestion stat', () => {
  const { IT } = fresh();
  const d = IT.core.store.data;
  assert.equal('name' in d, false);
  assert.equal('lang' in d, false);
  assert.equal(d.nick, '');
  assert.equal(d.stats.suggestion, 0);
  assert.equal('freeChat' in d.stats, false);
});

test('save before useProfile writes nothing', () => {
  const storage = new Map();
  const { IT } = fresh(storage);
  IT.core.store.data.xp = 50;
  IT.core.store.save();
  assert.equal(storage.size, 0);
  assert.equal(IT.core.store.code, null);
});

test('profiles are isolated', () => {
  const storage = new Map();
  const { IT } = fresh(storage);
  const store = IT.core.store;
  store.useProfile('10A1-07');
  assert.equal(store.code, '10A1-07');
  store.data.xp = 120;
  store.data.nick = 'Mèo 🐱';
  store.data.quests.q_u6 = { done: true };
  store.save();
  store.useProfile('10A2-07');
  assert.equal(store.code, '10A2-07');
  assert.equal(store.data.xp, 0);
  assert.equal(store.data.nick, '');
  assert.deepEqual(plain(store.data.quests), {});
  store.save();
  store.useProfile('10A1-07');
  assert.equal(store.data.xp, 120);
  assert.equal(store.data.nick, 'Mèo 🐱');
  assert.ok(storage.has('immersionTown.v6:10A1-07'));
  assert.deepEqual(plain(store.profiles()).sort(), ['10A1-07', '10A2-07']);
});

test('null code uses the GUEST profile', () => {
  const storage = new Map();
  const { IT } = fresh(storage);
  IT.core.store.useProfile(null);
  assert.equal(IT.core.store.code, 'GUEST');
  IT.core.store.data.xp = 5;
  IT.core.store.save();
  assert.ok(storage.has('immersionTown.v6:GUEST'));
});

test('old v5 save is ignored', () => {
  const storage = new Map([['immersionTown.v5', JSON.stringify({ xp: 999, name: 'Old' })]]);
  const { IT } = fresh(storage);
  IT.core.store.useProfile('10A1-01');
  assert.equal(IT.core.store.data.xp, 0);
});

test('a reload restores the profile from storage', () => {
  const storage = new Map();
  const a = fresh(storage);
  a.IT.core.store.useProfile('10A1-07');
  a.IT.core.store.data.questRun.q_u6 = { conv: { id: 'c1', logId: 'L1', history: [], turns: 2, goalsDone: [0], lastFallback: '' } };
  a.IT.core.store.save();
  const b = fresh(storage);
  b.IT.core.store.useProfile('10A1-07');
  assert.equal(b.IT.core.store.data.questRun.q_u6.conv.turns, 2);
});

test('resume keeps one log', () => {
  const storage = new Map();
  const { IT } = fresh(storage);
  const S = IT.study;
  const store = IT.core.store;
  store.useProfile('10A1-07');
  const log = S.newLog({ code: '10A1-07', questId: 'q_u6', unit: 6, startedAt: 1000, ua: 'x', canListen: true });
  store.saveLog(log);
  S.addTurn(log, { tourist: 'Hi', touristSource: 'opener', student: 'Hello', mode: 'typed', asr: [], attempts: [], seconds: 2, lookups: [], translated: false, goalsHit: [] });
  store.saveLog(log);
  const logs = store.logs();
  assert.equal(logs.length, 1);
  assert.equal(logs[0].turns.length, 1);
  assert.ok(storage.has('immersionTown.v6.logs:10A1-07'));
});

test('allLogs spans profiles and clearAllLogs removes them', () => {
  const storage = new Map();
  const { IT } = fresh(storage);
  const S = IT.study;
  const store = IT.core.store;
  store.useProfile('10A1-07');
  store.save();
  store.saveLog(S.newLog({ code: '10A1-07', questId: 'q_u6', unit: 6, startedAt: 1000, ua: '', canListen: true }));
  store.useProfile('10A2-03');
  store.saveLog(S.newLog({ code: '10A2-03', questId: 'q_u6', unit: 6, startedAt: 2000, ua: '', canListen: true }));
  assert.equal(store.logs('10A1-07').length, 1);
  assert.equal(store.logs().length, 1);
  assert.equal(store.logs()[0].code, '10A2-03');
  assert.deepEqual(plain(store.allLogs().map((l) => l.code)).sort(), ['10A1-07', '10A2-03']);
  store.clearAllLogs();
  assert.equal(store.allLogs().length, 0);
  assert.ok(storage.has('immersionTown.v6:10A1-07'), 'progress stays');
});

test('reset keeps nick, sound and labels for the current profile', () => {
  const storage = new Map();
  const { IT } = fresh(storage);
  const store = IT.core.store;
  store.useProfile('10A1-07');
  Object.assign(store.data, { xp: 70, nick: 'Bin', soundOn: false });
  store.reset();
  assert.equal(store.data.xp, 0);
  assert.equal(store.data.nick, 'Bin');
  assert.equal(store.data.soundOn, false);
  assert.equal(store.code, '10A1-07');
});
