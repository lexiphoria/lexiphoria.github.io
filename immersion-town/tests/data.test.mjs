import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from './harness.mjs';

const read = (p) => readFileSync(path.join(ROOT, p), 'utf8');
const DATA = JSON.parse(read('data/npc-dialogues-v4.json'));
const LEX = JSON.parse(read('data/lexicon.json'));
const lexIds = new Map(LEX.words.map((w) => [w.id, w]));
const ORDER = ['q_u6', 'q_u7', 'q_u8', 'q_u9', 'q_u10'];
const NPC = { q_u6: 'sarah', q_u7: 'david', q_u8: 'emma', q_u9: 'mark', q_u10: 'takashi' };
const MAPS = ['ev', 'street', 'river', 'festival'];

// Minimal TMX reader: objects with name, type and string properties.
function tmxObjects(map) {
  const xml = read(`data/maps/${map}.tmx`);
  const out = [];
  const re = /<object\b([^>]*?)(\/>|>([\s\S]*?)<\/object>)/g;
  let m;
  while ((m = re.exec(xml))) {
    const attr = (k) => { const a = m[1].match(new RegExp(`\\b${k}="([^"]*)"`)); return a ? a[1] : ''; };
    const props = {};
    const body = m[3] || '';
    for (const p of body.matchAll(/<property name="([^"]+)" value="([^"]*)"/g)) props[p[1]] = p[2];
    out.push({ id: Number(attr('id')), name: attr('name'), type: attr('type'), props });
  }
  return out;
}

test('five main quests in the global order with the right tourists', () => {
  assert.deepEqual(DATA.quests.map((q) => q.id), ORDER);
  DATA.quests.forEach((q, i) => {
    assert.equal(q.unit, 6 + i);
    assert.equal(q.npc, NPC[q.id]);
    assert.ok(DATA.characters[q.npc], `character ${q.npc}`);
    assert.match(q.title_en, new RegExp(`^Mission ${i + 1} · `));
    assert.equal(q.turns, undefined, 'no scripted turns');
    for (const k of ['icon', 'zone', 'card', 'topic_en', 'mission_en', 'opener', 'rewards']) assert.ok(q[k], `${q.id}.${k}`);
  });
  assert.equal(DATA.side_quests, undefined);
});

test('each quest: opener question, 4 goals, 5 fallbacks, 6 lexicon words', () => {
  for (const q of DATA.quests) {
    assert.match(q.opener, /\?$/, `${q.id} opener ends with ?`);
    assert.equal(q.goals.length, 4, q.id);
    for (const g of q.goals) {
      assert.ok(g.text, `${q.id} goal text`);
      const alts = g.keywords.reduce((n, k) => n + k.split('|').length, 0);
      assert.ok(alts >= 3, `${q.id} goal "${g.text}" has ${alts} keyword alternates`);
      assert.ok(g.suggestions.length >= 2 && g.suggestions.length <= 3, `${q.id} goal "${g.text}" suggestions`);
    }
    assert.equal(q.fallbacks.length, 5, q.id);
    assert.equal(new Set(q.fallbacks).size, 5, `${q.id} fallbacks are distinct`);
    assert.equal(q.target_vocabulary.length, 6, q.id);
    for (const id of q.target_vocabulary) {
      const w = lexIds.get(id);
      assert.ok(w, `${q.id}: lexicon has ${id}`);
      for (const k of ['word', 'phonetic', 'vi', 'example']) assert.ok(w[k], `${id}.${k}`);
    }
  }
});

test('rewards keep the outfit unlocks', () => {
  const byId = Object.fromEntries(DATA.quests.map((q) => [q.id, q]));
  assert.equal(byId.q_u6.rewards.outfit, 'gold');
  assert.equal(byId.q_u9.rewards.outfit, 'indigo');
});

test('takashi character and ceremony', () => {
  const t = DATA.characters.takashi;
  assert.equal(t.name, 'Takashi');
  assert.equal(t.role_en, 'Japanese nature photographer');
  assert.equal(t.strip, 3);
  assert.match(t.sprite, /walk_takashi\.webp/);
  const c = DATA.ceremony.turns;
  assert.equal(c.length, 6);
  assert.deepEqual(c.slice(0, 5).map((t) => t.speaker), ['sarah', 'david', 'emma', 'mark', 'takashi']);
  assert.ok(c.slice(0, 5).every((t) => t.interaction_type === 'multiple_choice' && t.options.filter((o) => o.is_correct).length === 1));
  assert.equal(c[5].speaker, 'ambassador');
  assert.equal(c[5].interaction_type, 'speaking');
});

test('town.js gives takashi a 3-cell strip', () => {
  assert.match(read('js/town.js'), /takashi:\s*\['wTakashi',\s*125,\s*3\]/);
});

test('every after/until value is a quest id or all', () => {
  const valid = new Set([...ORDER, 'all']);
  for (const map of MAPS) {
    for (const o of tmxObjects(map)) {
      for (const k of ['after', 'until']) if (o.props[k]) assert.ok(valid.has(o.props[k]), `${map}#${o.id} ${k}=${o.props[k]}`);
    }
  }
});

test('every quest with a finale has a finale object of that name', () => {
  const finales = new Set(MAPS.flatMap((m) => tmxObjects(m).filter((o) => o.type === 'finale').map((o) => o.name)));
  for (const q of DATA.quests) if (q.finale) assert.ok(finales.has(q.id), `finale object ${q.id}`);
  assert.equal(DATA.quests.find((q) => q.id === 'q_u7').finale, undefined);
});

test('no walker uses takashi; object ids are unique per map', () => {
  for (const map of MAPS) {
    const objs = tmxObjects(map);
    assert.ok(!objs.some((o) => o.type === 'walker' && o.props.who === 'takashi'), `${map} walker takashi`);
    const ids = objs.map((o) => o.id);
    assert.equal(new Set(ids).size, ids.length, `${map} unique ids`);
    const next = Number(read(`data/maps/${map}.tmx`).match(/nextobjectid="(\d+)"/)[1]);
    assert.ok(next > Math.max(...ids), `${map} nextobjectid`);
  }
});

test('exactly one active npc object per tourist before any quest and after all', () => {
  const all = MAPS.flatMap((m) => tmxObjects(m).map((o) => ({ ...o, map: m }))).filter((o) => o.type === 'npc');
  const active = (o, done) => {
    const cond = (v) => (v === 'all' ? done.length === ORDER.length : done.includes(v));
    return (!o.props.after || cond(o.props.after)) && (!o.props.until || !cond(o.props.until));
  };
  for (const done of [[], ORDER.slice(0, 2), ORDER]) {
    for (const who of Object.values(NPC)) {
      const n = all.filter((o) => o.name === who && active(o, done));
      assert.equal(n.length, 1, `${who} with ${done.length} done: ${n.map((o) => o.map).join(',')}`);
    }
  }
  const david = all.filter((o) => o.name === 'david' && active(o, []));
  assert.equal(david[0].map, 'festival');
  const takashi = all.filter((o) => o.name === 'takashi' && active(o, []));
  assert.equal(takashi[0].map, 'river');
});

test('goal matching on typical answers: no ticks from overlapping words', async () => {
  const { loadBrowserScripts } = await import('./harness.mjs');
  const { IT } = loadBrowserScripts(['js/core.js', 'js/study.js']);
  const quest = (id) => DATA.quests.find((q) => q.id === id);
  const hits = (id, text) => JSON.parse(JSON.stringify(IT.study.goalHits(text, quest(id).goals, IT.core.scoreKeywords)));
  for (const q of DATA.quests) {
    for (const g of q.goals) if (g.need != null) assert.ok(Number.isInteger(g.need) && g.need >= 1 && g.need <= g.keywords.length, `${q.id} need`);
  }
  assert.deepEqual(hits('q_u7', 'Hoi An became a World Heritage Site in 1999.'), [0]);
  assert.deepEqual(hits('q_u7', 'Young people can volunteer to help.'), [3]);
  assert.ok(hits('q_u7', 'UNICEF helps children in Viet Nam.').includes(2));
  assert.ok(hits('q_u7', 'UNESCO helps protect our heritage.').includes(2));
  assert.deepEqual(hits('q_u10', 'You should visit the Cam Thanh coconut forest.'), [0]);
  assert.deepEqual(hits('q_u10', 'I do not know.'), []);
  assert.ok(hits('q_u10', 'Tourists should not litter on the beach.').includes(2));
  assert.ok(hits('q_u10', 'It is eco-friendly because there is a lot of nature.').includes(1));
  // Everyday answers found in the final review must not tick a goal
  assert.deepEqual(hits('q_u7', 'I do not know the title.'), []);
  assert.deepEqual(hits('q_u9', 'I like green tea.'), []);
  assert.deepEqual(hits('q_u9', 'Hoi An has a beautiful river.'), []);
  assert.deepEqual(hits('q_u6', 'My mother works at a school.'), []);
  assert.ok(hits('q_u9', 'The river near my house is very dirty.').includes(0));
  assert.ok(hits('q_u6', 'Girls can go to school like boys.').includes(2));
  // Every prepared suggestion still reaches its own goal
  for (const q of DATA.quests) {
    q.goals.forEach((g, i) => g.suggestions.forEach((s) => assert.ok(hits(q.id, s).includes(i), `${q.id} goal ${i + 1}: ${s}`)));
  }
});
