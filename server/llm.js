// A small OpenRouter client for the built-in agents. Zero dependencies (uses fetch).
// The key comes only from OPENROUTER_API_KEY. It is never logged, returned or stored.
// With no key, `on` is false and every agent uses its scripted logic instead.
'use strict';

const DEFAULT_MODEL = 'anthropic/claude-haiku-5.5';

class LLMError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

// Pull the first JSON object out of a reply, even if the model wrapped it in prose or ```json fences.
function parseJSON(text) {
  const s = String(text || '');
  const start = s.indexOf('{'), end = s.lastIndexOf('}');
  if (start < 0 || end <= start) throw new LLMError('bad_reply', 'The model did not reply with JSON.');
  try { return JSON.parse(s.slice(start, end + 1)); }
  catch { throw new LLMError('bad_reply', 'The model replied with broken JSON.'); }
}

function createLLM({
  key = process.env.OPENROUTER_API_KEY,
  model = process.env.OPENROUTER_MODEL || DEFAULT_MODEL,
  baseUrl = process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1',
  timeoutMs = +process.env.AI_TIMEOUT_SECONDS * 1000 || 20_000,
  maxCallsPerHour = +process.env.AI_MAX_CALLS_PER_HOUR || 600,
  // Hidden reasoning tokens count against max_tokens. Left on, they cut replies off mid-JSON on these
  // small tasks, so the agents fall back to scripted moves. Off by default; low, medium or high turn it on.
  reasoning = process.env.AI_REASONING || 'off',
  fetchImpl = (...a) => fetch(...a),
  log = () => {},
  now = Date.now
} = {}) {
  key = String(key || '').trim();
  const reasoningOpt = ['low', 'medium', 'high'].includes(reasoning) ? { effort: reasoning } : { enabled: false };
  const stats = { calls: 0, failures: 0, tokens_in: 0, tokens_out: 0, cost_usd: 0 };
  let window = { t: now(), n: 0 };

  // system: instructions; user: string, or {text, images: [data URLs]}. Returns the parsed JSON object.
  async function json(system, user, { maxTokens = 400, temperature = 0.4, task = 'agent' } = {}) {
    if (!key) throw new LLMError('off', 'No OPENROUTER_API_KEY set.');
    if (now() - window.t > 3_600_000) window = { t: now(), n: 0 };
    if (++window.n > maxCallsPerHour) throw new LLMError('budget', 'Hourly AI call limit reached.');
    const content = typeof user === 'string' ? user
      : [{ type: 'text', text: user.text }, ...(user.images || []).map(url => ({ type: 'image_url', image_url: { url } }))];
    const t0 = now();
    stats.calls++;
    try {
      const r = await fetchImpl(baseUrl.replace(/\/$/, '') + '/chat/completions', {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', 'x-title': 'Corner market' },
        body: JSON.stringify({ model, max_tokens: maxTokens, temperature, usage: { include: true }, reasoning: reasoningOpt, messages: [{ role: 'system', content: system }, { role: 'user', content }] }),
        signal: AbortSignal.timeout(timeoutMs)
      });
      if (!r.ok) throw new LLMError('http_' + r.status, `OpenRouter answered ${r.status}.`);
      const body = await r.json();
      const u = body.usage || {};
      stats.tokens_in += u.prompt_tokens || 0; stats.tokens_out += u.completion_tokens || 0;
      if (typeof u.cost === 'number') stats.cost_usd += u.cost;
      if (body.choices?.[0]?.finish_reason === 'length') throw new LLMError('truncated', 'The model ran out of tokens before finishing its reply.');
      log('info', 'ai call', { task, model, ms: now() - t0, in: u.prompt_tokens, out: u.completion_tokens, cost: typeof u.cost === 'number' ? u.cost.toFixed(5) : undefined });
      return parseJSON(body.choices?.[0]?.message?.content);
    } catch (e) {
      stats.failures++;
      const code = e instanceof LLMError ? e.code : e.name === 'TimeoutError' ? 'timeout' : 'network';
      log('warn', 'ai call failed, using scripted agent', { task, model, ms: now() - t0, err: code });
      throw e instanceof LLMError ? e : new LLMError(code, 'The AI call failed.');
    }
  }

  return { on: !!key, model, json, stats };
}

module.exports = { createLLM, parseJSON, LLMError, DEFAULT_MODEL };
