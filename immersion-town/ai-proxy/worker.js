/* Immersion Town AI server (Cloudflare Worker), thesis version IT-2027.01.

   The game (GitHub Pages) sends the student's lines here. The Worker adds the tourist's role and the mission
   goals, asks ONE fixed Workers AI model for a short English reply, and checks that reply with Llama Guard 3
   before returning it. The role prompts live here, not in the browser, so nobody can use this Worker as a
   general chatbot. Nothing is stored: no log, no database.

   Settings (Cloudflare → Worker → Settings):
     Binding   AI               Workers AI (required)
     Variable  ALLOWED_ORIGINS  pages allowed to call, comma-separated; default https://lexiphoria.github.io
     Variable  MODEL            ONLY for the trial before the pilot; remove it so the fixed model below is used
   Setup steps: ai-proxy/README.md */

export const MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
export const GUARD = '@cf/meta/llama-guard-3-8b';

const MAX_USER_MESSAGES = 9;   // 8 turns per conversation, plus one spare
const MAX_SENT = 12;           // the model sees the last 12 messages
const MAX_CHARS = 400;         // each message is cut to 400 characters
const MAX_TOKENS = 120;
const TEMPERATURE = 0.7;
const LIMITS = { ip: 300, conv: 12 }; // requests per minute: per network address (a whole lab) and per conversation

// One entry per mission. Goal texts must match data/npc-dialogues-v4.json (a test checks this).
export const MISSIONS = {
  q_u6: {
    npc: 'sarah',
    persona: 'You are Sarah, a polite British tourist in your thirties who loves cultural experiences. You are at a tailor\'s shop '
      + 'on the walking street in Hoi An, Viet Nam, watching a man sew an ao dai. At home some people think sewing is a woman\'s job, '
      + 'so you are curious about gender equality in Viet Nam. You believe men and women should have equal opportunities.',
    goals: [
      'Say that men and women can do the same jobs',
      'Talk about sharing housework in your family',
      'Talk about equal chances to go to school',
      'Give your opinion about gender equality',
    ],
  },
  q_u7: {
    npc: 'david',
    persona: 'You are Professor David, a warm Australian heritage researcher. You are in the square near the Assembly Hall in Hoi An, '
      + 'looking at the UNESCO World Heritage sign, and you are writing about how international organisations work with Viet Nam. '
      + 'Facts you know: Hoi An Ancient Town became a UNESCO World Heritage Site in 1999; Viet Nam joined the United Nations in 1977, '
      + 'ASEAN in 1995 and the WTO in 2007; UNICEF supports children\'s health and education in Viet Nam.',
    goals: [
      'Tell David when Hoi An became a World Heritage Site',
      'Name international organisations Viet Nam is a member of',
      'Explain how one organisation helps Viet Nam',
      'Say what young people can do to help',
    ],
  },
  q_u8: {
    npc: 'emma',
    persona: 'You are Emma, a cheerful German travel vlogger. You learned to make silk lanterns from online videos, and now you are at '
      + 'a lantern workshop in Hoi An. You are curious about how Vietnamese students learn, online and face to face, and you would '
      + 'like to learn some Vietnamese yourself.',
    goals: [
      'Tell Emma how you learn English',
      'Compare online learning and face-to-face learning',
      'Talk about the good and bad sides of learning with phones and apps',
      'Give Emma a tip for learning Vietnamese',
    ],
  },
  q_u9: {
    npc: 'mark',
    persona: 'You are Mark, a friendly American eco-backpacker in your twenties. You have just arrived at the EV hub outside Hoi An old '
      + 'town on an electric scooter and you saw plastic bottles by the road. You care about the environment and want to know about '
      + 'pollution in Viet Nam and what people do about it. You know Hoi An has walking streets and electric vehicles.',
    goals: [
      'Describe an environmental problem where you live',
      'Explain the causes of the problem',
      'Suggest ways to protect the environment',
      'Tell Mark what Hoi An does to stay green',
    ],
  },
  q_u10: {
    npc: 'takashi',
    persona: 'You are Takashi, a calm Japanese nature photographer. It is evening at the Hoai River pier in Hoi An. You want to see and '
      + 'photograph nature near Hoi An without harming it, and you care about responsible travel and local people. Places you may '
      + 'hear about: the Cam Thanh coconut forest with its basket boats, the Cham Islands (Cu Lao Cham) and Tra Que vegetable village.',
    goals: [
      'Suggest an ecotourism place near Hoi An',
      'Explain why that place is eco-friendly',
      'Give rules for responsible tourists',
      'Say how ecotourism helps local people',
    ],
  },
};

const RULES = `You are talking with a Vietnamese Grade 10 student (15-16 years old) who is practising spoken English as the Local Host in a learning game.
Rules:
- Reply in English only, at CEFR B1 level, in one or two short sentences, no more than 35 words. Sound natural and friendly, like a real tourist.
- Let the student do most of the talking: react briefly to what they said, then ask one simple question. Do not lecture.
- If the student writes in Vietnamese or makes mistakes, do not correct them; reply simply in English and naturally reuse the correct phrase.
- Never ask for or repeat personal information (real name, age, phone, address, school, social media, photos). If the student shares it, kindly say they do not need to.
- Avoid violence, adult content, politics and anything unsafe for teenagers; gently bring the talk back to the topic.
- If asked whether you are real, say you are an AI character in the game.
- No emojis, no lists, no markdown.`;

/* ---------- Requests ---------- */

const CONV_RE = /^[A-Za-z0-9_-]{6,64}$/;

export function readRequest(body) {
  if (!body || typeof body !== 'object') return null;
  const mission = MISSIONS[body.mission] ? body.mission : null;
  if (!mission) return null;
  if (typeof body.conv !== 'string' || !CONV_RE.test(body.conv)) return null;
  if (!Array.isArray(body.goalsDone) || body.goalsDone.length > 4) return null;
  if (!body.goalsDone.every((g) => Number.isInteger(g) && g >= 0 && g <= 3)) return null;
  if (!Array.isArray(body.messages)) return null;
  const messages = body.messages
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .map((m) => ({ role: m.role, content: m.content.trim().slice(0, MAX_CHARS) }));
  const userCount = messages.filter((m) => m.role === 'user').length;
  if (!userCount || userCount > MAX_USER_MESSAGES) return null;
  if (messages[messages.length - 1].role !== 'user') return null;
  return { mission, conv: body.conv, goalsDone: [...new Set(body.goalsDone)], messages, userCount };
}

export function systemPrompt(missionId, goalsDone, { lastTurn = false } = {}) {
  const m = MISSIONS[missionId];
  const done = new Set(goalsDone || []);
  const open = m.goals.filter((_, i) => !done.has(i));
  const steer = open.length
    ? `Topics the student has not talked about yet. Guide the talk towards them, one at a time:\n${open.map((g) => `- ${g}`).join('\n')}`
    : 'The student has talked about every topic. Keep the conversation going with simple follow-up questions on the same theme.';
  const end = lastTurn
    ? '\n\nThis is the last exchange of the conversation: react to what the student said, thank them warmly and say goodbye. Do not ask a question.'
    : '';
  return `${m.persona}\n\n${RULES}\n\n${steer}${end}`;
}

// Tidy the reply: drop "thinking" blocks, quotes and markdown; keep at most 2 sentences / 45 words.
// The tourist's question carries the conversation, so a longer reply keeps its first sentence and its last question
function tidy(text) {
  let t = String(text || '').replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/[*_#`"“”]/g, '').replace(/\s+/g, ' ').trim();
  // Split at . ! ? followed by a space (keeps decimals such as 2.5)
  const parts = t.split(/(?<=[.!?])\s+/).filter(Boolean);
  let keep = parts.slice(0, 2);
  if (parts.length > 2 && !/\?$/.test(keep[1])) {
    const question = parts.slice(2).reverse().find((p) => /\?$/.test(p));
    if (question) keep = [parts[0], question];
  }
  t = keep.join(' ').trim();
  const words = t.split(' ');
  if (words.length > 45) t = `${words.slice(0, 45).join(' ').replace(/[,;:]$/, '')}…`;
  return t;
}

/* ---------- Safety check ---------- */

export function isSafe(out) {
  try {
    if (!out || typeof out !== 'object') return false;
    const r = out.response;
    if (r && typeof r === 'object') return r.safe === true;
    if (typeof r === 'string') return r.trim().toLowerCase() === 'safe';
    return false;
  } catch (e) {
    return false;
  }
}

async function guardSays(env, userText, reply) {
  try {
    const out = await env.AI.run(GUARD, { messages: [{ role: 'user', content: userText }, { role: 'assistant', content: reply }] });
    return isSafe(out);
  } catch (e) {
    return false; // a failed check counts as unsafe
  }
}

/* ---------- Limits (sliding window, per Worker instance) ---------- */

const hits = new Map();
function overLimit(key, max, now = Date.now()) {
  const list = (hits.get(key) || []).filter((t) => now - t < 60000);
  list.push(now);
  hits.set(key, list);
  if (hits.size > 20000) hits.clear();
  return list.length > max;
}

/* ---------- HTTP ---------- */

function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function json(body, status, headers = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers } });
}

function replyText(out) {
  if (!out) return '';
  if (typeof out.response === 'string') return out.response;
  const msg = out.choices && out.choices[0] && out.choices[0].message;
  return (msg && msg.content) || (out.response && out.response.text) || '';
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const allowed = (env.ALLOWED_ORIGINS || 'https://lexiphoria.github.io').split(',').map((s) => s.trim()).filter(Boolean);
    if (!allowed.includes(origin)) return json({ error: 'origin not allowed' }, 403);
    const cors = corsHeaders(origin);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method !== 'POST') return json({ error: 'use POST' }, 405, cors);

    const ip = request.headers.get('CF-Connecting-IP') || 'local';
    if (overLimit(`ip:${ip}`, LIMITS.ip)) return json({ error: 'too many requests' }, 429, cors);

    let body;
    try {
      body = await request.json();
    } catch (e) {
      return json({ error: 'bad json' }, 400, cors);
    }
    const req = readRequest(body);
    if (!req) return json({ error: 'bad request' }, 400, cors);
    if (overLimit(`conv:${req.conv}`, LIMITS.conv)) return json({ error: 'too many requests' }, 429, cors);
    if (!env.AI) return json({ error: 'missing Workers AI binding' }, 502, cors);

    const model = env.MODEL || MODEL;
    const lastTurn = req.userCount >= MAX_USER_MESSAGES - 1;
    const messages = [{ role: 'system', content: systemPrompt(req.mission, req.goalsDone, { lastTurn }) }, ...req.messages.slice(-MAX_SENT)];
    const t0 = Date.now();
    let reply;
    try {
      reply = tidy(replyText(await env.AI.run(model, { messages, max_tokens: MAX_TOKENS, temperature: TEMPERATURE })));
    } catch (e) {
      return json({ error: 'model unavailable', detail: String(e.message || e).slice(0, 200) }, 502, cors);
    }
    if (!reply) return json({ error: 'empty reply' }, 502, cors);

    const lastUser = req.messages[req.messages.length - 1].content;
    if (!(await guardSays(env, lastUser, reply))) return json({ blocked: true }, 200, cors);
    return json({ reply, model, ms: Date.now() - t0 }, 200, cors);
  },
};
