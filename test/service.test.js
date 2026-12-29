import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createLimiter, createService } from '../lib/service.js';
import { makeInput, makePlan } from './fixtures.js';

// Імітація AI: віддає відповіді по черзі й запам'ятовує запити.
function fakeAI(...answers) {
  const calls = [];
  const callAI = async (req) => {
    calls.push(req);
    const a = answers[calls.length - 1];
    if (a instanceof Error) throw a;
    return a;
  };
  return { callAI, calls };
}
const openLimiter = { allow: () => true };
const service = (ai, over = {}) =>
  createService({ callAI: ai.callAI, limiter: openLimiter, ...over });

test('A5: сервер сам відхиляє некоректні дані й не викликає AI', async () => {
  const ai = fakeAI(makePlan());
  const r = await service(ai).generate(makeInput({ topic: '' }), 'ip');
  assert.equal(r.status, 400);
  assert.equal(r.body.error.code, 'invalid_input');
  assert.ok(r.body.error.fields.topic);
  assert.equal(ai.calls.length, 0);
});

test('C1: коректна відповідь повертається як план', async () => {
  const ai = fakeAI(makePlan());
  const r = await service(ai).generate(makeInput(), 'ip');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { plan: makePlan(), issues: [] });
  assert.equal(ai.calls.length, 1);
  assert.ok(JSON.stringify(ai.calls[0].messages).includes('Цикли у Python'));
});

test('C2: некоректна структура → один повтор → план', async () => {
  const ai = fakeAI({ nope: 1 }, makePlan());
  const r = await service(ai).generate(makeInput(), 'ip');
  assert.equal(r.status, 200);
  assert.equal(ai.calls.length, 2);
});

test('C2: порушення правил теж виправляється повтором', async () => {
  const bad = makePlan();
  bad.stages[0].minutes = 5;
  const ai = fakeAI(bad, makePlan());
  const r = await service(ai).generate(makeInput(), 'ip');
  assert.deepEqual(r.body.issues, []);
  assert.equal(ai.calls.length, 2);
});

test('C2: якщо повтор не допоміг, план повертається із зауваженнями', async () => {
  const bad = makePlan();
  bad.stages[0].minutes = 5;
  const ai = fakeAI(bad, bad);
  const r = await service(ai).generate(makeInput(), 'ip');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.issues.map((i) => i.rule), ['Q1']);
  assert.equal(ai.calls.length, 2);
});

test('C3: дві некоректні відповіді → 502, без третього запиту', async () => {
  const ai = fakeAI({}, null, makePlan());
  const r = await service(ai).generate(makeInput(), 'ip');
  assert.equal(r.status, 502);
  assert.equal(r.body.error.code, 'ai_failed');
  assert.equal(ai.calls.length, 2);
});

test('C4: AI зависає → 504, навіть якщо ігнорує скасування', async () => {
  const s = createService({
    callAI: () => new Promise(() => {}), limiter: openLimiter, timeoutMs: 30,
  });
  const hold = setTimeout(() => {}, 2000);
  const r = await s.generate(makeInput(), 'ip');
  clearTimeout(hold);
  assert.equal(r.status, 504);
  assert.equal(r.body.error.code, 'ai_timeout');
});

test('C5: перегенерація зберігає id, хвилини й перевірки етапу', async () => {
  const fresh = { id: 'x', name: 'Нова гра', minutes: 99, teacher: 'Веде гру', students: 'Грають', checks: [] };
  const plan = makePlan();
  const r = await service(fakeAI(fresh)).regenerate(
    { input: makeInput(), plan, stageId: 's2' }, 'ip');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, {
    stage: { ...fresh, id: 's2', minutes: 20, checks: ['o1'] },
  });
  assert.deepEqual(plan, makePlan(), 'вхідний план не змінено');
});

test('C5: невідомий етап або пошкоджений план → 400', async () => {
  const ai = fakeAI();
  const s = service(ai);
  for (const body of [
    null,
    { input: makeInput(), plan: makePlan(), stageId: 'zzz' },
    { input: makeInput(), plan: { stages: 1 }, stageId: 's1' },
  ]) assert.equal((await s.regenerate(body, 'ip')).status, 400);
  assert.equal(ai.calls.length, 0);
});

test('C6: ліміт рахується окремо для кожного ключа й відновлюється', () => {
  let t = 0;
  const l = createLimiter({ max: 2, windowMs: 1000, now: () => t });
  assert.deepEqual([l.allow('a'), l.allow('a'), l.allow('a'), l.allow('b')], [true, true, false, true]);
  t = 1001;
  assert.equal(l.allow('a'), true);
});

test('C6: перевищення ліміту → 429 без виклику AI', async () => {
  const ai = fakeAI(makePlan());
  const r = await service(ai, { limiter: { allow: () => false } }).generate(makeInput(), 'ip');
  assert.equal(r.status, 429);
  assert.equal(r.body.error.code, 'rate_limited');
  assert.equal(ai.calls.length, 0);
});

test('C7: внутрішня помилка з ключем не потрапляє у відповідь', async () => {
  const ai = fakeAI(new Error('401 sk-secret123'), new Error('401 sk-secret123'));
  const r = await service(ai).generate(makeInput(), 'ip');
  assert.equal(r.status, 502);
  assert.ok(!JSON.stringify(r.body).includes('sk-'));
});

test('C7: у файлах для браузера немає ключа', () => {
  const root = new URL('../public/', import.meta.url);
  const files = readdirSync(root, { recursive: true }).filter((f) => /\.(js|html|css)$/.test(f));
  assert.ok(files.length > 0);
  for (const f of files) {
    const text = readFileSync(new URL(f.replaceAll('\\', '/'), root), 'utf8');
    assert.ok(!/sk-[A-Za-z0-9_-]{10,}|OPENAI_API_KEY/.test(text), f);
  }
});
