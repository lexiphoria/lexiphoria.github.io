/* Immersion Town – study logic for the thesis version (IT-2027.01):
   class-list codes, the session link (?buoi=N), mission unlocking, goal matching, fallback lines,
   conversation logs and their HTML export. Pure functions: no DOM, no storage, so Node tests can cover them.
   The nickname is never part of a log. */
(() => {
  'use strict';

  const VERSION = 'IT-2027.01';
  const MAX_TURNS = 8;
  const MAX_SESSION = 5;

  /* ---------- Codes and nicknames ---------- */

  function normalizeCode(raw) {
    if (typeof raw !== 'string') return null;
    const code = raw.trim().toUpperCase().replace(/[\s_]+/g, '-');
    return /^[A-Z0-9][A-Z0-9-]{1,15}$/.test(code) ? code : null;
  }

  function normalizeNick(raw) {
    if (typeof raw !== 'string') return '';
    const clean = raw.trim().replace(/\s+/g, ' ');
    return Array.from(clean).slice(0, 20).join('').trim();
  }

  /* ---------- Session link and teacher page ---------- */

  function validSession(v) {
    if (v == null) return null;
    const s = String(v).trim();
    if (!/^\d+$/.test(s)) return null;
    const n = Number(s);
    return n >= 1 && n <= MAX_SESSION ? n : null;
  }

  function parseSession(search, saved) {
    const params = new URLSearchParams(typeof search === 'string' ? search : '');
    const teacher = params.has('gv');
    const buoi = params.has('buoi') ? validSession(params.get('buoi')) : validSession(saved);
    return { buoi, teacher };
  }

  /* ---------- Mission states ---------- */

  // Without a link: missions open strictly in order (the first one not done is open).
  // With ?buoi=N: missions 1..N are open (or done), N+1..5 are locked unless already done.
  function questStates(ids, doneIds, buoi) {
    const done = new Set(doneIds || []);
    if (buoi) return ids.map((id, i) => (done.has(id) ? 'done' : i < buoi ? 'open' : 'locked'));
    let openGiven = false;
    return ids.map((id) => {
      if (done.has(id)) return 'done';
      if (!openGiven) { openGiven = true; return 'open'; }
      return 'locked';
    });
  }

  // Today's mission (the session link's) while it is not done; otherwise the first open one, so a student who missed a session catches up
  function currentQuestIndex(states, buoi) {
    const today = buoi ? Math.min(buoi, states.length) - 1 : -1;
    return states[today] === 'open' ? today : states.indexOf('open');
  }

  // Why a mission is locked: 'session' (the teacher's link caps today's missions) or 'order' (finish the one before first)
  function lockReason(i, states, buoi) {
    if (states[i] !== 'locked') return null;
    return buoi && i >= buoi ? 'session' : 'order';
  }

  /* ---------- Goals and fallback lines ---------- */

  function goalHits(text, goals, score) {
    const out = [];
    if (!text || !String(text).trim()) return out;
    goals.forEach((g, i) => {
      // need: how many keyword groups must appear (default 1); 2 for goals whose first group is a common word
      if (score(text, g.keywords || []).count >= (g.need || 1)) out.push(i);
    });
    return out;
  }

  // fallbacks[0..3] ask about goals 0..3; fallbacks[4] is a general follow-up line.
  // Walk the unmet goals in turn, starting after the goal asked last time (wrapping round). One unmet goal left:
  // alternate it with the general line. Every goal met: cycle general, goal 1..4. Never the same line twice in a row
  function nextFallback(fallbacks, goalsDone, lastLine) {
    const done = new Set(goalsDone || []);
    const general = fallbacks[4] || fallbacks[fallbacks.length - 1] || '';
    const goalIdx = [0, 1, 2, 3].filter((i) => fallbacks[i]);
    const unmet = goalIdx.filter((i) => !done.has(i));
    const pool = unmet.length ? unmet : [4, ...goalIdx];
    const line = (i) => (i === 4 ? general : fallbacks[i]);
    const at = pool.findIndex((i) => line(i) === lastLine);
    const order = pool.slice(at + 1).concat(pool.slice(0, at + 1)).map(line);
    if (unmet.length) order.push(general);
    return order.find((l) => l && l !== lastLine) || general;
  }

  // Finished conversation: max sent turns and the tourist's reply after the last one
  function conversationComplete(history, max) {
    const h = history || [];
    return h.filter((m) => m.role === 'user').length >= max && h.length > 0 && h[h.length - 1].role === 'assistant';
  }

  // Mission words (entries: {id, keywords: 'word|forms'}) that appear in the student's lines, in entry order
  function wordsUsed(texts, entries, score) {
    const all = (texts || []).join(' \n ');
    if (!all.trim()) return [];
    return entries.filter((e) => score(all, [e.keywords]).count >= 1).map((e) => e.id);
  }

  /* ---------- Logs ---------- */

  function newLog({ code, questId, unit, startedAt, ua, canListen }) {
    const t = Number(startedAt) || Date.now();
    return {
      id: `${code}-${questId}-${t.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      code,
      questId,
      unit,
      version: VERSION,
      startedAt: t,
      endedAt: null,
      ua: ua || '',
      canListen: Boolean(canListen),
      turns: [],
      goalsDone: [],
      finished: false,
    };
  }

  function addTurn(log, turn) {
    log.turns.push(turn);
    const done = new Set(log.goalsDone);
    (turn.goalsHit || []).forEach((g) => done.add(g));
    log.goalsDone = [...done].sort((a, b) => a - b);
    return log;
  }

  function finishLog(log, endedAt) {
    log.endedAt = Number(endedAt) || Date.now();
    log.finished = true;
    return log;
  }

  function summarize(log) {
    const turns = log.turns.length;
    const count = (f) => log.turns.filter(f).length;
    const voice = count((t) => t.mode === 'voice' || t.mode === 'suggestion-voice');
    const typed = count((t) => t.mode === 'typed');
    const suggestion = count((t) => t.mode === 'suggestion' || t.mode === 'suggestion-voice');
    const retries = log.turns.reduce((n, t) => n + ((t.attempts && t.attempts.length) || 0), 0);
    const fallbacks = count((t) => t.touristSource === 'fallback');
    const blocked = count((t) => t.touristSource === 'blocked');
    const ratio = turns ? voice / turns : 0;
    const mainMode = ratio >= 0.75 ? 'voice' : ratio <= 0.25 ? 'text' : 'mixed';
    return { turns, voice, typed, suggestion, retries, fallbacks, blocked, mainMode };
  }

  const pad = (n) => String(n).padStart(2, '0');
  function localDate(ms) {
    const d = new Date(ms);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  function localTime(ms) {
    if (!ms) return '—';
    const d = new Date(ms);
    return `${localDate(ms)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function logFileName(log) {
    return `${log.code}_U${log.unit}_${localDate(log.startedAt)}.html`;
  }

  /* ---------- HTML export ---------- */

  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  const MODE_LABEL = { voice: 'Voice', typed: 'Typed', suggestion: 'Suggestion', 'suggestion-voice': 'Suggestion, then voice' };
  const SOURCE_LABEL = { ai: 'AI', fallback: 'Fallback line', blocked: 'Blocked by safety check, fallback line', opener: 'Opening line' };

  function logTable(log) {
    const s = summarize(log);
    const rows = log.turns.map((t, i) => `
      <tr>
        <td>${i + 1}</td>
        <td>${esc(t.tourist)}<div class="src">${esc(SOURCE_LABEL[t.touristSource] || t.touristSource)}</div></td>
        <td>${esc(t.student)}</td>
        <td>${esc(MODE_LABEL[t.mode] || t.mode)}</td>
        <td>${(t.asr || []).map(esc).join('<br>') || '—'}</td>
        <td>${(t.attempts || []).map(esc).join('<br>') || '—'}</td>
        <td>${esc(t.seconds)}</td>
        <td>${(t.lookups || []).map(esc).join(', ') || '—'}</td>
        <td>${t.translated ? 'Yes' : 'No'}</td>
        <td>${(t.goalsHit || []).map((g) => g + 1).join(', ') || '—'}</td>
      </tr>`).join('') + (log.closing ? `
      <tr class="closing">
        <td>—</td>
        <td colspan="9">Closing line: ${esc(log.closing.tourist)}<div class="src">${esc(SOURCE_LABEL[log.closing.touristSource] || log.closing.touristSource)}</div></td>
      </tr>` : '');
    return `
  <section>
    <h2>${esc(log.code)} · Unit ${esc(log.unit)} (${esc(log.questId)})</h2>
    <dl>
      <dt>Started</dt><dd>${esc(localTime(log.startedAt))}</dd>
      <dt>Ended</dt><dd>${esc(localTime(log.endedAt))}${log.finished ? '' : ' (not finished)'}</dd>
      <dt>Turns</dt><dd>${s.turns}</dd>
      <dt>Voice / typed / suggestion</dt><dd>${s.voice} / ${s.typed} / ${s.suggestion}</dd>
      <dt>Main input mode</dt><dd>${esc(s.mainMode)}</dd>
      <dt>Retries (Say it again)</dt><dd>${s.retries}</dd>
      <dt>Fallback / blocked replies</dt><dd>${s.fallbacks} / ${s.blocked}</dd>
      <dt>Goals reached</dt><dd>${log.goalsDone.map((g) => g + 1).join(', ') || 'none'}</dd>
      <dt>Key words used</dt><dd>${Array.isArray(log.wordsUsed) && log.wordsUsed.length ? log.wordsUsed.map(esc).join(', ') : '—'}</dd>
      <dt>Speech recognition available</dt><dd>${log.canListen ? 'Yes' : 'No'}</dd>
      <dt>Browser</dt><dd>${esc(log.ua)}</dd>
      <dt>Version</dt><dd>${esc(log.version)}</dd>
    </dl>
    <table>
      <thead><tr><th>#</th><th>Tourist</th><th>Student</th><th>Input</th><th>Speech recognition alternatives</th><th>Earlier attempts</th><th>Seconds</th><th>Words looked up</th><th>Translated</th><th>Goals hit</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="10">No turns yet.</td></tr>'}</tbody>
    </table>
  </section>`;
  }

  function logToHtml(logs) {
    const list = Array.isArray(logs) ? logs : [logs];
    const json = JSON.stringify(list).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
    const title = list.length === 1 ? `Immersion Town log · ${list[0].code} · Unit ${list[0].unit}` : `Immersion Town logs (${list.length})`;
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 24px; color: #1f2937; }
  h1 { font-size: 1.3rem; } h2 { font-size: 1.1rem; margin-top: 32px; }
  dl { display: grid; grid-template-columns: max-content 1fr; gap: 2px 12px; font-size: .9rem; }
  dt { font-weight: 600; } dd { margin: 0; }
  table { border-collapse: collapse; width: 100%; font-size: .85rem; margin-top: 12px; }
  th, td { border: 1px solid #d1d5db; padding: 6px; vertical-align: top; text-align: left; }
  th { background: #f3f4f6; } .src { color: #6b7280; font-size: .75rem; margin-top: 4px; }
  footer { margin-top: 32px; color: #6b7280; font-size: .8rem; }
</style>
</head>
<body>
<h1>${esc(title)}</h1>
<p>Conversation log from Immersion Town. It holds the class-list code only: no name, nickname or audio.</p>
${list.map(logTable).join('\n')}
<footer>Immersion Town ${esc(VERSION)} · exported ${esc(localTime(Date.now()))}</footer>
<script type="application/json" id="it-logs">${json}</script>
</body>
</html>
`;
  }

  const study = {
    VERSION,
    MAX_TURNS,
    normalizeCode,
    normalizeNick,
    parseSession,
    questStates,
    currentQuestIndex,
    lockReason,
    goalHits,
    wordsUsed,
    nextFallback,
    conversationComplete,
    newLog,
    addTurn,
    finishLog,
    summarize,
    logFileName,
    logToHtml,
  };

  if (typeof window !== 'undefined') {
    const IT = (window.IT = window.IT || {});
    IT.study = study;
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = study;
})();
