# Immersion Town AI server (thesis version IT-2027.01)

In each of the five missions the student talks with an AI tourist for up to 8 turns. The game runs on GitHub Pages and cannot hold
an API key, so `worker.js` is a Cloudflare Worker in between:

```text
Game (lexiphoria.github.io) ──student's line──► Cloudflare Worker (role + mission goals) ──► Workers AI model
                                                                                          └► Llama Guard 3 checks the reply
```

- **One fixed model:** `@cf/meta/llama-3.3-70b-instruct-fp8-fast`, temperature 0.7, at most 120 tokens. The reply is cut to
  2 sentences / 45 words. Every reply is checked by `@cf/meta/llama-guard-3-8b` together with the student's last line. If the check
  says unsafe, or the check itself fails, the Worker returns `{"blocked": true}` and the game uses a prepared line instead.
- **The role prompts live in the Worker.** The browser sends only the mission id (`q_u6` … `q_u10`), the numbers of the goals the
  student has reached, a random conversation id and the conversation so far. It never sends the class-list code or the nickname.
- **Nothing is stored** by the Worker. Cloudflare states that it does not use Workers AI customer content to train models.
- **Limits:** 300 requests per minute per network address (enough for a whole computer lab behind one address), 12 per minute per
  conversation, at most 9 student messages per request. Only `https://lexiphoria.github.io` may call it.
- **Responses:** `200 {reply, model, ms}`, `200 {blocked: true}`, `400` bad request, `403` origin not allowed, `429` over a limit,
  `502 {error}` when the model fails. In every non-reply case the game shows a prepared line and the conversation continues.

## Setup (in the Cloudflare dashboard, nothing to install)

1. **Create the Worker.** https://dash.cloudflare.com → **Workers & Pages** → **Create** → **Create Worker** (Hello World
   template). Name it `immersion-chat` → **Deploy**. Then **Edit code**, delete the sample, paste all of `worker.js` → **Deploy**.
   If the Worker already exists, just paste the new `worker.js` over the old code and deploy.
2. **Bind Workers AI.** Worker → **Settings → Bindings → Add binding → Workers AI**, variable name `AI` → **Deploy**.
3. **Clean up old settings.** Under **Settings → Variables and Secrets**, delete `NVIDIA_API_KEY`, `PROVIDER` and `MODEL` if they
   are there. Keep any API key only in Cloudflare: never in the game, in repository files or in messages.
4. **Point the game at the Worker.** The address looks like `https://immersion-chat.<your-subdomain>.workers.dev`. Put it in
   `data/ai-chat.json` → `"endpoint"`.
5. **Decide on Workers Paid** (about 5 USD a month) for the months with class sessions. Without it, after 10,000 neurons in a day
   (the count resets at 07:00 Viet Nam time) Workers AI refuses requests and the tourists only say prepared lines.

Optional variables (**Variables and Secrets**, type *Text*):

| Variable | Default | Meaning |
|---|---|---|
| `ALLOWED_ORIGINS` | `https://lexiphoria.github.io` | Pages allowed to call the Worker, comma-separated |
| `MODEL` | (unset) | **Only for the trial before the pilot**, to compare another Workers AI model. Delete it before the pilot so the fixed model is used for the whole study. |

## Cost estimate (Cloudflare prices of 14 December 2026)

- About 50 neurons per turn: about 30 for the reply and about 20 for the Llama Guard check.
- One class of 40 students × 8 turns ≈ 16,000 neurons, which is more than the free 10,000 neurons a day.
- Three classes in one day ≈ 48,000 neurons ≈ 0.40 USD at 0.011 USD per 1,000 neurons.
- The whole study (pilot, five weeks of sessions, replays, trials) ≈ 9,000 turns ≈ 460,000 neurons ≈ 5 USD, plus Workers Paid at
  5 USD a month in the months it is used: about 20–25 USD over four months.
- These are estimates. Check the real numbers on the Workers AI page of the Cloudflare dashboard after the pilot.

## Try it on your computer

From the repository root run `node immersion-town/tests/dev-server.mjs` and open `http://localhost:8765/immersion-town/`.
The dev server answers `POST /mock-chat` through this `worker.js` with a fake Workers AI (no network, no key). In the browser
console:

```js
localStorage.setItem('immersionTown.aiEndpoint', 'http://localhost:8765/mock-chat') // use the mock
localStorage.removeItem('immersionTown.aiEndpoint')                                 // back to data/ai-chat.json
```

The override only works on `localhost`. Run the tests with `node --test "immersion-town/tests/*.test.mjs"`.
