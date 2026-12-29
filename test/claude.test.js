import test from 'node:test';
import assert from 'node:assert/strict';
import { createClaudeAI } from '../public/shared/claude.js';
import { createService } from '../public/shared/service.js';
import { makeInput, makePlan } from './fixtures.js';

// Імітація claude.use("sample"): віддає відповіді по черзі.
function fakeSample(...answers) {
  const calls = [];
  const sample = () => { throw new Error('очікувався sample.json'); };
  sample.json = async (turns, options) => {
    calls.push({ turns, options });
    const a = answers[calls.length - 1];
    if (a?.code) throw a;
    return a;
  };
  return { sample, calls };
}
const service = (sample) =>
  createService({ callAI: createClaudeAI(sample), limiter: { allow: () => true } });

test('G1: план від Claude проходить ту саму перевірку', async () => {
  const { sample, calls } = fakeSample(makePlan());
  const r = await service(sample).generate(makeInput(), 'browser');
  assert.deepEqual(r, { status: 200, body: { plan: makePlan(), issues: [] } });
  const { turns, options } = calls[0];
  assert.ok(turns.every((t) => t.role === 'user' || t.role === 'assistant'), 'ролі system немає');
  assert.equal(turns[0].role, 'user');
  assert.equal(turns.at(-1).role, 'user');
  const text = turns.map((t) => t.content).join('\n');
  assert.ok(text.includes('Цикли у Python'));
  assert.ok(text.includes('"outcomes"'), 'схема відповіді передана в тексті');
  assert.equal(options.cache, false);
  assert.ok(options.signal instanceof AbortSignal);
});

test('G2: невдалий план виправляється одним повтором', async () => {
  const bad = makePlan();
  bad.stages[0].minutes = 5;
  const { sample, calls } = fakeSample(bad, makePlan());
  const r = await service(sample).generate(makeInput(), 'browser');
  assert.deepEqual(r.body.issues, []);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].turns.at(-1).role, 'user');
});

test('G3: відмова в доступі й ліміт не повторюються і пояснюються', async () => {
  for (const [code, status, expected] of [
    ['not_granted', 502, 'ai_failed'],
    ['session_expired', 502, 'ai_failed'],
    ['upstream_error', 502, 'ai_failed'],
    ['rate_limited', 429, 'rate_limited'],
  ]) {
    const { sample, calls } = fakeSample({ code, message: 'internal english text' }, makePlan());
    const r = await service(sample).generate(makeInput(), 'browser');
    assert.equal(r.status, status, code);
    assert.equal(r.body.error.code, expected, code);
    assert.ok(!r.body.error.message.includes('internal'), code);
    assert.equal(calls.length, 1, code);
  }
});

test('G3: якщо повтор обірвався, лишається перший придатний план', async () => {
  const bad = makePlan();
  bad.stages[0].minutes = 5;
  const { sample } = fakeSample(bad, { code: 'rate_limited', message: 'x' });
  const r = await service(sample).generate(makeInput(), 'browser');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.issues.map((i) => i.rule), ['Q1']);
});

test('G4: зіпсований JSON дає один повтор', async () => {
  const { sample, calls } = fakeSample({ code: 'invalid_json', message: 'x' }, makePlan());
  const r = await service(sample).generate(makeInput(), 'browser');
  assert.equal(r.status, 200);
  assert.equal(calls.length, 2);
});
