'use strict';
// Asisten AI lewat Groq, OpenAI, atau LLM kustom (semua memakai format API OpenAI /chat/completions).
const env = process.env;
const TIMEOUT_MS = Number(env.AI_TIMEOUT_MS || 30000);
const SHOW_ERRORS = env.SHOW_AI_ERRORS !== '0';

const PROVIDERS = {
  groq:   { label: 'Groq',   base: env.GROQ_BASE_URL || 'https://api.groq.com/openai/v1', key: env.GROQ_API_KEY, model: env.GROQ_MODEL || 'llama-3.3-70b-versatile' },
  openai: { label: 'OpenAI', base: env.OPENAI_BASE_URL || 'https://api.openai.com/v1', key: env.OPENAI_API_KEY, model: env.OPENAI_MODEL || 'gpt-4o-mini' },
  llm:    { label: env.LLM_LABEL || 'LLM kustom', base: env.LLM_BASE_URL, key: env.LLM_API_KEY || '', model: env.LLM_MODEL }
};
const isEnabled = (id) => id === 'llm' ? Boolean(PROVIDERS.llm.base && PROVIDERS.llm.model) : Boolean(PROVIDERS[id].key);
const ORDER = (env.PROVIDER_ORDER || 'groq,openai,llm').split(',').map((s) => s.trim()).filter((id) => PROVIDERS[id] && isEnabled(id));

const enabled = () => ORDER.length > 0;
const list = () => ORDER.map((id) => ({ id, label: PROVIDERS[id].label }));

async function callProvider(id, system, messages) {
  const p = PROVIDERS[id];
  const headers = { 'Content-Type': 'application/json' };
  if (p.key) headers.Authorization = 'Bearer ' + p.key;
  const res = await fetch(p.base.replace(/\/+$/, '') + '/chat/completions', {
    method: 'POST',
    headers,
    signal: AbortSignal.timeout(TIMEOUT_MS),
    body: JSON.stringify({ model: p.model, messages: [{ role: 'system', content: system }, ...messages], max_tokens: 400, temperature: 0.5 })
  });
  if (!res.ok) {
    let snippet = '';
    try { snippet = (await res.text()).replace(/\s+/g, ' ').slice(0, 300); } catch { /* abaikan */ }
    const err = new Error(`${id} membalas HTTP ${res.status}: ${snippet}`);
    err.status = res.status;
    throw err;
  }
  const data = await res.json();
  const text = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  if (!text) throw new Error(`${id} membalas kosong`);
  return String(text).trim();
}

function hintFor(id, status) {
  const n = PROVIDERS[id].label;
  if (status === 401 || status === 403) return `${n}: API key ditolak, periksa key di .env.`;
  if (status === 400 || status === 404) return `${n}: nama model tidak dikenal, periksa ${id.toUpperCase()}_MODEL di .env.`;
  if (status === 429) return `${n}: kuota atau batas permintaan habis.`;
  if (status === 'timeout') return `${n}: tidak merespons tepat waktu.`;
  if (status === 'jaringan') return `${n}: server tidak bisa terhubung (periksa internet atau alamat).`;
  return `${n}: error ${status}.`;
}

function fail(status, message) { return Object.assign(new Error(message), { status }); }

async function chat(choice, system, messages) {
  let candidates;
  if (!choice || choice === 'auto') candidates = ORDER;
  else if (ORDER.includes(choice)) candidates = [choice];
  else throw fail(400, 'Penyedia tidak dikenal atau belum aktif.');
  if (!candidates.length) throw fail(503, 'Belum ada penyedia AI yang aktif di server.');

  const hints = [];
  for (const id of candidates) {
    try {
      return { reply: await callProvider(id, system, messages), provider: id };
    } catch (e) {
      console.error('[ai]', e.message);
      hints.push(hintFor(id, e.status || (e.name === 'TimeoutError' ? 'timeout' : 'jaringan')));
    }
  }
  throw fail(502, 'Asisten sedang tidak bisa menjawab.' + (SHOW_ERRORS ? ' ' + hints.join(' ') : ' Coba lagi.'));
}

module.exports = { enabled, list, chat };
