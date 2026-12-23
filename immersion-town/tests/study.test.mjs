import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadBrowserScripts } from './harness.mjs';

const { IT } = loadBrowserScripts(['js/core.js', 'js/study.js']);
const S = IT && IT.study;
// Values from the vm realm have other prototypes: compare them as plain JSON.
const plain = (v) => JSON.parse(JSON.stringify(v));

const turn = (mode, extra = {}) => ({
  tourist: 'Hi', touristSource: 'ai', student: 'Hello', mode, asr: [], attempts: [], seconds: 3,
  lookups: [], translated: false, goalsHit: [], ...extra,
});

test('constants', () => {
  assert.equal(S.VERSION, 'IT-2027.01');
  assert.equal(S.MAX_TURNS, 8);
});

test('normalizeCode', () => {
  assert.equal(S.normalizeCode(' 10a1-07 '), '10A1-07');
  assert.equal(S.normalizeCode('10A1 07'), '10A1-07');
  assert.equal(S.normalizeCode('10a1_07'), '10A1-07');
  assert.equal(S.normalizeCode('Nguyễn A'), null);
  assert.equal(S.normalizeCode(''), null);
  assert.equal(S.normalizeCode(null), null);
  assert.equal(S.normalizeCode('-10A1'), null);
  assert.equal(S.normalizeCode('A'), null);
});

test('normalizeNick trims, collapses spaces, keeps emoji, cuts to 20 code points', () => {
  assert.equal(S.normalizeNick('  Mèo   con 🐱 '), 'Mèo con 🐱');
  assert.equal(S.normalizeNick('🐱'.repeat(25)), '🐱'.repeat(20));
  assert.equal(S.normalizeNick(undefined), '');
});

test('parseSession', () => {
  assert.deepEqual(plain(S.parseSession('?buoi=3', null)), { buoi: 3, teacher: false });
  for (const bad of ['?buoi=0', '?buoi=9', '?buoi=abc', '?buoi=', '?buoi=2.5']) assert.equal(S.parseSession(bad, null).buoi, null, bad);
  assert.equal(S.parseSession('', '4').buoi, 4);          // reload in the same tab
  assert.equal(S.parseSession('', 'zzz').buoi, null);
  assert.equal(S.parseSession('?buoi=2', '4').buoi, 2);    // URL wins over the saved value
  assert.equal(S.parseSession('?gv', null).teacher, true);
  assert.equal(S.parseSession('?buoi=1&gv=1', null).teacher, true);
});

test('questStates: strict order without link, cap with link', () => {
  const ids = ['q_u6', 'q_u7', 'q_u8', 'q_u9', 'q_u10'];
  assert.deepEqual(plain(S.questStates(ids, [], null)), ['open', 'locked', 'locked', 'locked', 'locked']);
  assert.deepEqual(plain(S.questStates(ids, ['q_u6'], null)), ['done', 'open', 'locked', 'locked', 'locked']);
  assert.deepEqual(plain(S.questStates(ids, ['q_u6'], 3)), ['done', 'open', 'open', 'locked', 'locked']);
  assert.deepEqual(plain(S.questStates(ids, ids.slice(0, 4), 2)), ['done', 'done', 'done', 'done', 'locked']);
  assert.deepEqual(plain(S.questStates(ids, ids, null)), ['done', 'done', 'done', 'done', 'done']);
  assert.equal(S.currentQuestIndex(S.questStates(ids, [], 3), 3), 2);
  assert.equal(S.currentQuestIndex(S.questStates(ids, ['q_u6'], null), null), 1);
  assert.equal(S.currentQuestIndex(S.questStates(ids, ids, null), null), -1);
});

test('after today\'s mission is done, the current mission is the first open one (missed sessions)', () => {
  const ids = ['q_u6', 'q_u7', 'q_u8', 'q_u9', 'q_u10'];
  assert.equal(S.currentQuestIndex(S.questStates(ids, ['q_u10'], 5), 5), 0);
  assert.equal(S.currentQuestIndex(S.questStates(ids, ['q_u6', 'q_u8', 'q_u10'], 5), 5), 1);
  assert.equal(S.currentQuestIndex(S.questStates(ids, ids.slice(0, 3), 3), 3), -1);
});

test('goalHits uses alternates', () => {
  const goals = [{ keywords: ['housework|chores'] }, { keywords: ['school'] }];
  assert.deepEqual(plain(S.goalHits('Boys do chores too', goals, IT.core.scoreKeywords)), [0]);
  assert.deepEqual(plain(S.goalHits('', goals, IT.core.scoreKeywords)), []);
});

test('nextFallback walks unmet goals and never repeats', () => {
  const fb = ['A?', 'B?', 'C?', 'D?', 'Bye!'];
  assert.equal(S.nextFallback(fb, [], ''), 'A?');
  assert.equal(S.nextFallback(fb, [0], ''), 'B?');
  assert.equal(S.nextFallback(fb, [0], 'B?'), 'C?');
  assert.equal(S.nextFallback(fb, [0, 1, 2], 'D?'), 'Bye!');
  assert.equal(S.nextFallback(fb, [0, 1, 2, 3], ''), 'Bye!');
});

test('newLog, addTurn and finishLog', () => {
  const log = S.newLog({ code: '10A1-07', questId: 'q_u6', unit: 6, startedAt: 1000, ua: 'x', canListen: true });
  assert.equal(log.version, 'IT-2027.01');
  assert.equal(log.finished, false);
  assert.equal(log.endedAt, null);
  assert.ok(log.id && typeof log.id === 'string');
  assert.equal(log.nick, undefined);
  S.addTurn(log, turn('voice', { goalsHit: [0, 2] }));
  S.addTurn(log, turn('typed', { goalsHit: [2, 3] }));
  assert.equal(log.turns.length, 2);
  assert.deepEqual(plain(log.goalsDone), [0, 2, 3]);
  S.finishLog(log, 5000);
  assert.equal(log.endedAt, 5000);
  assert.equal(log.finished, true);
});

test('summarize maps A5 main mode', () => {
  const make = (modes) => {
    const log = S.newLog({ code: 'X1', questId: 'q_u6', unit: 6, startedAt: 0, ua: '', canListen: true });
    modes.forEach((m) => S.addTurn(log, turn(m)));
    return S.summarize(log);
  };
  const a = make(['voice', 'voice', 'voice', 'voice', 'voice', 'suggestion-voice', 'typed', 'typed']);
  assert.equal(a.turns, 8);
  assert.equal(a.voice, 6);
  assert.equal(a.typed, 2);
  assert.equal(a.mainMode, 'voice');
  assert.equal(make(['voice', 'voice', 'voice', 'voice', 'typed', 'typed', 'suggestion', 'typed']).mainMode, 'mixed');
  assert.equal(make(['voice', 'typed', 'typed', 'typed', 'typed', 'typed', 'typed', 'suggestion']).mainMode, 'text');
  const log = S.newLog({ code: 'X1', questId: 'q_u6', unit: 6, startedAt: 0, ua: '', canListen: true });
  S.addTurn(log, turn('voice', { attempts: ['a', 'b'], touristSource: 'fallback' }));
  S.addTurn(log, turn('suggestion', { touristSource: 'blocked' }));
  const s = S.summarize(log);
  assert.equal(s.retries, 2);
  assert.equal(s.fallbacks, 1);
  assert.equal(s.blocked, 1);
  assert.equal(s.suggestion, 1);
  assert.equal(S.summarize(S.newLog({ code: 'X1', questId: 'q_u6', unit: 6, startedAt: 0, ua: '', canListen: false })).mainMode, 'text');
});

test('logToHtml escapes and embeds JSON', () => {
  const log = S.newLog({ code: '10A1-07', questId: 'q_u6', unit: 6, startedAt: Date.parse('2027-02-17T08:00:00+07:00'), ua: 'x', canListen: true });
  S.addTurn(log, { tourist: 'Hi', touristSource: 'opener', student: '<b>x</b></script>', mode: 'typed', asr: [], attempts: [], seconds: 3, lookups: [], translated: false, goalsHit: [] });
  const html = S.logToHtml([log]);
  assert.ok(!html.includes('<b>x</b>'));
  assert.ok(!html.includes('</script>"'));
  assert.ok(html.includes('IT-2027.01'));
  assert.ok(html.startsWith('<!DOCTYPE html>'));
  const m = html.match(/<script type="application\/json" id="it-logs">([\s\S]*?)<\/script>/);
  assert.ok(m, 'embedded JSON block');
  const back = JSON.parse(m[1]);
  assert.equal(back[0].turns[0].student, '<b>x</b></script>');
  assert.equal(S.logFileName(log), '10A1-07_U6_2027-02-17.html');
});

test('nextFallback never repeats the last line, even after every goal is met', () => {
  const fb = ['A?', 'B?', 'C?', 'D?', 'Bye!'];
  assert.equal(S.nextFallback(fb, [0, 1, 2, 3], 'Bye!'), 'A?');
  assert.equal(S.nextFallback(fb, [0, 1, 2, 3], 'A?'), 'B?');
  assert.equal(S.nextFallback(fb, [0, 1, 2], 'Bye!'), 'D?');
  let last = '';
  for (let i = 0; i < 6; i++) {
    const next = S.nextFallback(fb, [0, 1, 2, 3], last);
    assert.notEqual(next, last);
    last = next;
  }
});

test('logToHtml shows the closing line after the last turn', () => {
  const log = S.newLog({ code: '10A1-07', questId: 'q_u6', unit: 6, startedAt: 1, ua: 'x', canListen: false });
  S.addTurn(log, turn('typed'));
  log.closing = { tourist: 'Thank you & goodbye!', touristSource: 'fallback' };
  const html = S.logToHtml([log]);
  assert.match(html, /Closing line/);
  assert.ok(html.includes('Thank you &amp; goodbye!'));
  assert.doesNotMatch(S.logToHtml([S.newLog({ code: 'A1', questId: 'q_u6', unit: 6, startedAt: 1 })]), /Closing line/);
});

test('goalHits honours an optional per-goal need', () => {
  const goals = [{ keywords: ['help|helps', 'children|heritage'], need: 2 }, { keywords: ['volunteer', 'young people'] }];
  const hit = (t) => plain(S.goalHits(t, goals, IT.core.scoreKeywords));
  assert.deepEqual(hit('It helps'), []);
  assert.deepEqual(hit('UNICEF helps children'), [0]);
  assert.deepEqual(hit('Young people can volunteer to help'), [1]);
});

test('lockReason: order without a link, session when the link caps it', () => {
  const ids = ['q_u6', 'q_u7', 'q_u8', 'q_u9', 'q_u10'];
  const free = S.questStates(ids, [], null);
  assert.equal(S.lockReason(0, free, null), null);
  assert.equal(S.lockReason(1, free, null), 'order');
  const capped = S.questStates(ids, ['q_u6'], 1);
  assert.equal(S.lockReason(0, capped, 1), null);
  assert.equal(S.lockReason(1, capped, 1), 'session');
  const linked3 = S.questStates(ids, [], 3);
  assert.equal(S.lockReason(2, linked3, 3), null);
  assert.equal(S.lockReason(3, linked3, 3), 'session');
});

test('wordsUsed lists mission words found in the student lines', () => {
  const entries = [{ id: 'housework', keywords: 'housework' }, { id: 'share', keywords: 'share|shares|sharing' }, { id: 'career', keywords: 'career|careers' }];
  const used = S.wordsUsed(['We share the cooking.', 'I do housework every day.'], entries, IT.core.scoreKeywords);
  assert.deepEqual(plain(used), ['housework', 'share']);
  assert.deepEqual(plain(S.wordsUsed([], entries, IT.core.scoreKeywords)), []);
});

const fallbackRun = (fb, goalsDone, n) => {
  const seq = [];
  let last = '';
  for (let i = 0; i < n; i++) { last = S.nextFallback(fb, goalsDone, last); seq.push(last); }
  return seq;
};

test('fallback lines work through every unmet goal in turn (AI down for many turns)', () => {
  const fb = ['A?', 'B?', 'C?', 'D?', 'Bye!'];
  assert.deepEqual(fallbackRun(fb, [], 7), ['A?', 'B?', 'C?', 'D?', 'A?', 'B?', 'C?']);
  assert.deepEqual(fallbackRun(fb, [0], 6), ['B?', 'C?', 'D?', 'B?', 'C?', 'D?']);
  assert.deepEqual(fallbackRun(fb, [0, 1, 3], 4), ['C?', 'Bye!', 'C?', 'Bye!']);
  assert.deepEqual(fallbackRun(fb, [0, 1, 2, 3], 6), ['Bye!', 'A?', 'B?', 'C?', 'D?', 'Bye!']);
});

test('conversationComplete: 8 sent turns and the reply after the 8th', () => {
  const h = (users, endsWithReply) => {
    const out = [{ role: 'assistant', content: 'Hi?' }];
    for (let i = 0; i < users; i++) {
      out.push({ role: 'user', content: `u${i}` });
      if (i < users - 1 || endsWithReply) out.push({ role: 'assistant', content: `a${i}` });
    }
    return out;
  };
  assert.equal(S.conversationComplete(h(8, true), 8), true);
  assert.equal(S.conversationComplete(h(8, false), 8), false);
  assert.equal(S.conversationComplete(h(7, true), 8), false);
  assert.equal(S.conversationComplete([], 8), false);
});

test('logToHtml lists the key words the student used', () => {
  const log = S.newLog({ code: '10A1-07', questId: 'q_u6', unit: 6, startedAt: 1, ua: 'x', canListen: false });
  S.addTurn(log, turn('typed'));
  log.wordsUsed = ['gender equality', 'share <b>'];
  const html = S.logToHtml([log]);
  assert.match(html, /<dt>Key words used<\/dt><dd>gender equality, share &lt;b&gt;<\/dd>/);
  delete log.wordsUsed;
  assert.match(S.logToHtml([log]), /<dt>Key words used<\/dt><dd>—<\/dd>/);
});
