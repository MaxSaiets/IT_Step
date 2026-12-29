import test from 'node:test';
import assert from 'node:assert/strict';
import { createGeminiAI } from '../lib/gemini.js';
import { pickProvider } from '../lib/provider.js';

const request = {
  messages: [
    { role: 'system', content: 'Правила' },
    { role: 'user', content: 'Склади план' },
  ],
  schema: { type: 'object' },
  signal: new AbortController().signal,
};
const reply = (body, status = 200) => async (url, options) => {
  reply.last = { url, options };
  return Response.json(body, { status });
};
const completed = (text) => ({
  status: 'completed',
  steps: [
    { type: 'thought', content: [{ type: 'text', text: 'чернетка' }] },
    { type: 'model_output', content: [{ type: 'text', text }] },
  ],
});

test('H1: Gemini отримує схему й промпт, відповідь розбирається', async () => {
  const ai = createGeminiAI({ apiKey: 'test-key', fetch: reply(completed('{"a":1}')) });
  assert.deepEqual(await ai(request), { a: 1 });
  const { url, options } = reply.last;
  assert.ok(!url.includes('test-key'), 'ключ не в адресі');
  assert.equal(options.headers['x-goog-api-key'], 'test-key');
  const body = JSON.parse(options.body);
  assert.deepEqual(body.response_format.schema, request.schema);
  assert.ok(body.input.includes('Правила') && body.input.includes('Склади план'));
});

test('H2: помилка чи обірвана відповідь Gemini не видається за план', async () => {
  for (const fetch of [
    reply({ error: { message: 'bad key test-key' } }, 403),
    reply({ ...completed('{"a":1}'), status: 'incomplete' }),
    reply({ status: 'completed', steps: [] }),
  ]) {
    await assert.rejects(createGeminiAI({ apiKey: 'test-key', fetch })(request), (e) => !e.message.includes('test-key'));
  }
});

test('H3: сервіс вибирається за наявним ключем', () => {
  assert.equal(pickProvider({ GEMINI_API_KEY: 'x', OPENAI_API_KEY: 'y' }), 'gemini');
  assert.equal(pickProvider({ OPENAI_API_KEY: 'y' }), 'openai');
  assert.equal(pickProvider({}), null);
});

// Відповіді за назвою моделі; функція замість відповіді означає власну поведінку.
const byModel = (map) => {
  const used = [];
  const fetch = async (url, { body, signal }) => {
    const { model } = JSON.parse(body);
    used.push(model);
    const a = map[model];
    return typeof a === 'function' ? a(signal) : Response.json(a.body, { status: a.status ?? 200 });
  };
  return { fetch, used };
};
const hang = (signal) => new Promise((_, reject) => {
  signal.addEventListener('abort', () => reject(signal.reason));
});
const models = ['main', 'spare'];

test('H4: перевантажена модель замінюється запасною', async () => {
  for (const status of [429, 500, 503]) {
    const { fetch, used } = byModel({ main: { status, body: {} }, spare: { body: completed('{"a":2}') } });
    assert.deepEqual(await createGeminiAI({ apiKey: 'k', models, fetch })(request), { a: 2 });
    assert.deepEqual(used, models);
  }
});

test('H5: модель, що зависла, замінюється запасною', async () => {
  const { fetch, used } = byModel({ main: hang, spare: { body: completed('{"a":2}') } });
  assert.deepEqual(await createGeminiAI({ apiKey: 'k', models, fetch, attemptMs: 20 })(request), { a: 2 });
  assert.deepEqual(used, models);
});

test('H6: запасну модель не викликаємо, якщо запит скасовано або ключ недійсний', async () => {
  const abort = new AbortController();
  const stopped = byModel({ main: hang, spare: { body: completed('{}') } });
  const pending = createGeminiAI({ apiKey: 'k', models, fetch: stopped.fetch })({ ...request, signal: abort.signal });
  abort.abort();
  await assert.rejects(pending);
  assert.deepEqual(stopped.used, ['main']);

  const denied = byModel({ main: { status: 403, body: {} }, spare: { body: completed('{}') } });
  await assert.rejects(createGeminiAI({ apiKey: 'k', models, fetch: denied.fetch })(request));
  assert.deepEqual(denied.used, ['main']);
});
