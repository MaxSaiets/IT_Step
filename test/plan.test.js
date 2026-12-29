import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateInput, isPlanShape, checkPlan, planToText, SAMPLE_INPUT, SAMPLE_PLAN,
} from '../public/shared/plan.js';
import { makeInput, makePlan } from './fixtures.js';

const rules = (plan, duration = 60) => checkPlan(plan, duration).map((i) => i.rule);

test('A1: коректна форма приймається і нормалізується', () => {
  const r = validateInput(makeInput({ topic: '  Цикли  ', duration: '60', students: '' }));
  assert.equal(r.ok, true);
  assert.deepEqual(r.errors, {});
  assert.equal(r.value.topic, 'Цикли');
  assert.equal(r.value.duration, 60);
  assert.equal(r.value.students, null);
});

test('A2: порожня тема дає помилку саме цього поля', () => {
  const r = validateInput(makeInput({ topic: '   ' }));
  assert.equal(r.ok, false);
  assert.deepEqual(Object.keys(r.errors), ['topic']);
  assert.ok(r.errors.topic.length > 0);
});

test('A3: межі тривалості', () => {
  for (const duration of [19, 181, 45.5, 'abc', '', null]) {
    assert.ok(validateInput(makeInput({ duration })).errors.duration, `має відхилити ${duration}`);
  }
  for (const duration of [20, 180]) {
    assert.equal(validateInput(makeInput({ duration })).ok, true, `має прийняти ${duration}`);
  }
});

test('A4: побажання до 5000 символів', () => {
  assert.equal(validateInput(makeInput({ notes: 'а'.repeat(5000) })).ok, true);
  assert.ok(validateInput(makeInput({ notes: 'а'.repeat(5001) })).errors.notes);
});

test('A5: сторонні значення й типи відхиляються без винятків', () => {
  for (const raw of [null, undefined, 'x', 5, [], {}]) assert.equal(validateInput(raw).ok, false);
  assert.ok(validateInput(makeInput({ audience: 'hack' })).errors.audience);
  assert.ok(validateInput(makeInput({ level: {} })).errors.level);
  assert.ok(validateInput(makeInput({ students: 41 })).errors.students);
  assert.ok(validateInput(makeInput({ topic: { a: 1 } })).errors.topic);
});

test('B1: правильний план не має зауважень', () => {
  assert.deepEqual(checkPlan(makePlan(), 60), []);
});

test('B2: сума хвилин не збігається → Q1', () => {
  const plan = makePlan();
  plan.stages[0].minutes = 5;
  assert.deepEqual(rules(plan), ['Q1']);
});

test('B3: результат ніде не перевіряється → Q2', () => {
  const plan = makePlan();
  plan.stages[2].checks = [];
  const issues = checkPlan(plan, 60);
  assert.deepEqual(issues.map((i) => i.rule), ['Q2']);
  assert.equal(issues[0].path, 'outcomes.1');
});

test('B4: надто короткий і надто довгий етапи → Q3', () => {
  const plan = makePlan();
  [1, 40, 10, 9].forEach((m, i) => { plan.stages[i].minutes = m; });
  const issues = checkPlan(plan, 60);
  assert.deepEqual(issues.map((i) => i.rule), ['Q3', 'Q3']);
  assert.deepEqual(issues.map((i) => i.path), ['stages.0.minutes', 'stages.1.minutes']);
});

test('B4: рівно 2 хв і рівно 50% дозволені', () => {
  const plan = makePlan();
  [2, 30, 20, 8].forEach((m, i) => { plan.stages[i].minutes = m; });
  assert.deepEqual(checkPlan(plan, 60), []);
});

test('B5: етап без дій учнів → Q4', () => {
  const plan = makePlan();
  plan.stages[1].students = '  ';
  const issues = checkPlan(plan, 60);
  assert.deepEqual(issues.map((i) => i.rule), ['Q4']);
  assert.equal(issues[0].path, 'stages.1.students');
});

test('B6: немає домашнього завдання → Q5', () => {
  const issues = checkPlan(makePlan({ homework: '' }), 60);
  assert.deepEqual(issues.map((i) => [i.rule, i.path]), [['Q5', 'homework']]);
});

test('B7: виправлення хвилин прибирає зауваження', () => {
  const plan = makePlan();
  plan.stages[0].minutes = 5;
  assert.equal(rules(plan).length, 1);
  plan.stages[0].minutes = 10;
  assert.equal(rules(plan).length, 0);
});

test('структура: правильний план приймається, пошкоджений ні', () => {
  assert.equal(isPlanShape(makePlan()), true);
  for (const bad of [
    null, {}, [], 'план',
    makePlan({ stages: 'x' }),
    makePlan({ stages: [] }),
    makePlan({ stages: [null] }),
    makePlan({ outcomes: [{ id: 'o1' }] }),
    makePlan({ differentiation: null }),
    makePlan({ stages: [{ ...makePlan().stages[0], minutes: '10' }] }),
  ]) assert.equal(isPlanShape(bad), false);
});

test('F6: текст для копіювання містить увесь план', () => {
  const plan = makePlan();
  const text = planToText(plan, makeInput());
  for (const part of [
    plan.title, plan.goal, plan.homework, plan.differentiation.support,
    plan.differentiation.challenge, plan.verify[0], plan.materials[0],
    ...plan.outcomes.map((o) => o.text),
    ...plan.stages.flatMap((s) => [s.name, s.teacher, s.students]),
    ...plan.questions.flatMap((q) => [q.question, q.answer]),
  ]) assert.ok(text.includes(part), `немає: ${part}`);
});

test('F7: вбудований приклад сам проходить усі перевірки', () => {
  const input = validateInput(SAMPLE_INPUT);
  assert.equal(input.ok, true);
  assert.equal(isPlanShape(SAMPLE_PLAN), true);
  assert.deepEqual(checkPlan(SAMPLE_PLAN, input.value.duration), []);
});
