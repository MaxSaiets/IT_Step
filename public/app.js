import {
  validateInput, isPlanShape, checkPlan, planToText,
  AUDIENCES, LEVELS, FORMATS, SAMPLE_INPUT, SAMPLE_PLAN,
} from './shared/plan.js';
import { createService } from './shared/service.js';
import { createClaudeAI } from './shared/claude.js';

const CLIENT_TIMEOUT_MS = 70_000; // трохи довше за серверні 60 с
const CLAUDE_TIMEOUT_MS = 290_000; // включно з часом на вікно дозволу
const FORM_KEY = 'lesson-form';
const FIELDS = ['subject', 'audience', 'topic', 'duration', 'level', 'format', 'students', 'notes'];
const RULES = [
  ['Q1', 'Хвилини етапів сходяться з тривалістю уроку', 'Хвилини етапів не сходяться з тривалістю уроку'],
  ['Q2', 'Кожен результат перевіряється на уроці', 'Не кожен результат перевіряється на уроці'],
  ['Q3', 'Немає надто коротких і надто довгих етапів', 'Є надто короткі або надто довгі етапи'],
  ['Q4', 'У кожному етапі описано дії учнів', 'Не в кожному етапі описано дії учнів'],
  ['Q5', 'Усі розділи заповнено', 'Є незаповнені розділи'],
];

const state = {
  plan: null,
  input: null,        // параметри, за якими створено поточний план
  isSample: false,
  edited: false,
  epoch: 0,           // змінюється з кожним новим планом
  generating: null,   // AbortController поточної генерації
  pending: new Map(), // stageId -> AbortController
  passed: null,
};

const $ = (id) => document.getElementById(id);
const form = $('form');

/* ---------- DOM ---------- */

function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'text') node.textContent = value;
    else if (key === 'value' || key === 'checked' || key === 'hidden') node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.filter((c) => c !== null && c !== undefined));
  return node;
}

function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(ns, 'use');
  use.setAttribute('href', `#${name}`);
  svg.append(use);
  return svg;
}

const labelOf = (list, value) => list.find((x) => x.value === value)?.label ?? '';

function announce(text) {
  const status = $('status');
  status.textContent = '';
  setTimeout(() => { status.textContent = text; }, 50);
}

const scrollMode = () => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');

/* ---------- Запити до AI ---------- */

// На claude.ai відповідає Claude просто в браузері, на власному сервері працює /api/*.
const inClaude = Boolean(window.claude);
// use() може тривати довго, тому починаємо одразу, а чекаємо лише під час запиту
const claudeAI = inClaude ? connectClaude() : null;

async function connectClaude() {
  try {
    const sample = await window.claude.use('sample');
    return sample ? createClaudeAI(sample) : null;
  } catch {
    return null;
  }
}

const request = (action, body, controller) => (inClaude
  ? askClaude(action, structuredClone(body), controller)
  : post(`/api/${action}`, body, controller));

function askClaude(action, body, controller) {
  const cancelled = new Promise((resolve) => {
    controller.signal.addEventListener('abort', () => resolve({ cancelled: true }), { once: true });
  });
  const answer = async () => {
    const callAI = await claudeAI;
    if (controller.signal.aborted) return { cancelled: true };
    if (!callAI) return { error: { code: 'claude_unavailable' } };
    const service = createService({
      // скасування зупиняє і сам запит, щоб не витрачати ліміт глядача
      callAI: (args) => callAI({
        ...args, signal: AbortSignal.any?.([args.signal, controller.signal]) ?? args.signal,
      }),
      limiter: { allow: () => true },
      timeoutMs: CLAUDE_TIMEOUT_MS,
    });
    const result = await service[action](body);
    return result.status === 200 ? { data: result.body } : { error: result.body.error };
  };
  return Promise.race([answer(), cancelled]);
}

async function post(url, body, controller) {
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, CLIENT_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const data = await res.json().catch(() => null);
    if (timedOut) return { error: { code: 'ai_timeout' } };
    if (res.ok && data) return { data };
    const fallback = { 429: 'rate_limited', 504: 'ai_timeout' }[res.status] ?? 'ai_failed';
    return { error: data?.error?.code ? data.error : { code: fallback } };
  } catch {
    if (timedOut) return { error: { code: 'ai_timeout' } };
    if (controller.signal.aborted) return { cancelled: true };
    return { error: { code: 'network' } };
  } finally {
    clearTimeout(timer);
  }
}

const ERROR_TITLES = {
  invalid_input: 'Перевірте дані уроку',
  rate_limited: 'Забагато запитів',
  ai_timeout: 'AI не відповів вчасно',
  network: 'Немає зв’язку із сервером',
  claude_unavailable: 'Claude недоступний у цьому перегляді',
  ai_failed: 'Не вдалося створити план',
};
const ERROR_TEXTS = {
  invalid_input: 'Виправте дані й спробуйте ще раз.',
  rate_limited: 'Зачекайте трохи й спробуйте ще раз.',
  ai_timeout: 'Спробуйте ще раз.',
  network: 'Перевірте інтернет і спробуйте ще раз.',
  claude_unavailable: 'Увійдіть на claude.ai і відкрийте сторінку там або перегляньте готовий приклад.',
  ai_failed: 'Спробуйте ще раз.',
};
const errorText = (error) => error.message || ERROR_TEXTS[error.code] || ERROR_TEXTS.ai_failed;

/* ---------- Форма ---------- */

function buildForm() {
  $('f-audience').append(
    h('option', { value: '', text: 'Оберіть' }),
    ...AUDIENCES.map((a) => h('option', { value: a.value, text: a.label })),
  );
  const radios = (name, list, selected) => list.map((o) => {
    const input = h('input', { type: 'radio', name, value: o.value });
    input.defaultChecked = o.value === selected;
    return h('label', {}, input, h('span', { text: o.label }));
  });
  $('levels').append(...radios('level', LEVELS));
  $('formats').append(...radios('format', FORMATS, 'offline'));
}

function readForm() {
  const raw = {};
  for (const name of FIELDS) {
    const el = form.elements[name];
    // type=number віддає "" для нечислового тексту, а це не те саме, що порожнє поле
    raw[name] = el.validity?.badInput ? 'не число' : el.value;
  }
  return raw;
}

function writeForm(input) {
  for (const name of FIELDS) form.elements[name].value = input[name] ?? '';
  formChanged();
}

function formChanged() {
  syncPicks();
  try { sessionStorage.setItem(FORM_KEY, JSON.stringify(readForm())); } catch { /* сховище недоступне */ }
}

/** Повертає введене після перезавантаження сторінки. */
function restoreForm() {
  let touched = false;
  form.addEventListener('input', () => { touched = true; });
  form.addEventListener('click', () => { touched = true; });
  const restore = (saved) => {
    if (!touched && saved && FIELDS.every((name) => typeof saved[name] === 'string')) writeForm(saved);
  };
  try { restore(JSON.parse(sessionStorage.getItem(FORM_KEY))); } catch { /* немає що відновлювати */ }
  const hot = window.claude?.hot;
  hot?.snapshot?.(() => ({ form: readForm() }));
  if (hot?.ready) hot.ready((data) => restore(data?.form));
  else restore(hot?.data?.form);
}

function syncPicks() {
  const current = form.elements.duration.value;
  for (const pick of document.querySelectorAll('.pick')) {
    pick.setAttribute('aria-pressed', String(pick.dataset.min === current));
  }
}

function showFieldError(name, message) {
  const wrap = form.querySelector(`[data-field="${name}"]`);
  const error = $(`e-${name}`);
  error.textContent = message || '';
  error.hidden = !message;
  wrap.classList.toggle('invalid', Boolean(message));
  const target = wrap.getAttribute('role') === 'radiogroup' ? wrap : wrap.querySelector('input, select, textarea');
  if (message) target.setAttribute('aria-invalid', 'true');
  else target.removeAttribute('aria-invalid');
}

function showFieldErrors(errors) {
  for (const name of FIELDS) showFieldError(name, errors[name]);
  const first = FIELDS.find((name) => errors[name]);
  if (first) form.querySelector(`[data-field="${first}"]`).querySelector('input, select, textarea').focus();
  return Boolean(first);
}

function showFormAlert(error) {
  $('alert-title').textContent = ERROR_TITLES[error.code] ?? ERROR_TITLES.ai_failed;
  $('alert-text').textContent = `${errorText(error)} Введені дані збережено у формі.`;
  $('alert-sample').hidden = error.code === 'invalid_input';
  $('form-alert').hidden = false;
  $('form-alert').focus();
}

let elapsedTimer;
function setGenerating(controller) {
  state.generating = controller;
  const on = Boolean(controller);
  $('fields').disabled = on;
  $('submit').disabled = on;
  $('submit').textContent = on ? 'Створюємо план…' : 'Створити план';
  for (const id of ['fill', 'open-sample', 'to-plan']) $(id).disabled = on;
  $('progress').hidden = !on;
  form.setAttribute('aria-busy', String(on));
  clearInterval(elapsedTimer);
  if (on) {
    const started = Date.now();
    $('elapsed').textContent = '0';
    elapsedTimer = setInterval(() => {
      $('elapsed').textContent = String(Math.round((Date.now() - started) / 1000));
    }, 1000);
  }
}

async function onSubmit(event) {
  event.preventDefault();
  if (state.generating) return;
  $('form-alert').hidden = true;

  const checked = validateInput(readForm());
  if (showFieldErrors(checked.errors)) {
    announce('Перевірте позначені поля.');
    return;
  }

  const controller = new AbortController();
  setGenerating(controller);
  $('progress').focus({ preventScroll: true });
  $('progress').scrollIntoView({ block: 'nearest', behavior: scrollMode() });
  announce('Створюємо план. Зачекайте.');

  const result = await request('generate', checked.value, controller);
  if (state.generating !== controller) return;
  setGenerating(null);

  if (result.cancelled) {
    announce('Створення скасовано. Дані залишилися у формі.');
    $('submit').focus();
  } else if (result.error) {
    const hasFields = result.error.code === 'invalid_input' && showFieldErrors(result.error.fields ?? {});
    if (!hasFields) showFormAlert(result.error);
  } else if (!isPlanShape(result.data.plan)) {
    showFormAlert({ code: 'ai_failed' });
  } else {
    openPlan(result.data.plan, checked.value, false);
  }
}

/* ---------- Перемикання екранів ---------- */

function showView(view) {
  document.body.dataset.view = view;
  $('form-view').hidden = view !== 'form';
  $('plan-view').hidden = view !== 'plan';
  $('to-form').hidden = view !== 'plan';
  $('to-plan').hidden = view !== 'form' || !state.plan;
  $('replace-note').hidden = !(state.plan && state.edited);
  document.title = view === 'plan' ? pageTitle() : 'Генератор плану уроку';
  window.scrollTo(0, 0);
}

const pageTitle = () => `${state.isSample ? 'Приклад. ' : ''}План уроку: ${state.plan.title}`;

function openPlan(plan, input, isSample) {
  for (const controller of state.pending.values()) controller.abort();
  state.pending.clear();
  Object.assign(state, {
    plan: structuredClone(plan), input: { ...input }, isSample, edited: false, passed: null,
  });
  state.epoch += 1;
  $('form-alert').hidden = true;

  $('notice').classList.toggle('sample', isSample);
  $('notice-title').textContent = isSample ? 'Це приклад.' : 'Чернетка від AI.';
  $('notice-text').textContent = isSample
    ? 'Готовий зразок, а не план за вашими даними. Перевірте його, перш ніж використовувати.'
    : 'Перегляньте факти, вправи й час, перш ніж іти з планом на урок.';

  showView('plan');
  renderPlan();
  $('plan-view').focus({ preventScroll: true });
  announce(`${isSample ? 'Відкрито приклад плану' : 'План готовий'}. Пройдено перевірок: ${state.passed} із ${RULES.length}.`);
}

const openSample = () => openPlan(SAMPLE_PLAN, validateInput(SAMPLE_INPUT).value, true);

/* ---------- Редагування ---------- */

function setAt(path, value) {
  const keys = path.split('.');
  const last = keys.pop();
  keys.reduce((node, key) => node[key], state.plan)[last] = value;
}

function autosize(el) {
  if (!el.offsetParent) return;
  el.style.height = 'auto';
  // scrollHeight не враховує рамку
  el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
}
const autosizeAll = (root) => root.querySelectorAll('textarea.edit').forEach(autosize);

let uid = 0;

/** Поле, яке виглядає як текст, але редагується на місці. */
function editable(path, value, label, { single = false, visibleLabel = false, cls = '' } = {}) {
  const id = `p${uid += 1}`;
  const area = h('textarea', {
    id, class: `edit ${cls}`, rows: '1', 'data-path': path, 'aria-describedby': `${id}-e`, value,
    oninput: () => {
      if (single && /[\r\n]/.test(area.value)) area.value = area.value.replace(/[\r\n]+/g, ' ');
      setAt(area.dataset.path, area.value);
      autosize(area);
      onEdit();
    },
    onkeydown: (e) => { if (single && e.key === 'Enter' && !e.isComposing) e.preventDefault(); },
  });
  return h('div', { class: 'edit-wrap' },
    h('label', { for: id, class: visibleLabel ? 'edit-label' : 'vh', text: label }),
    area,
    h('p', { class: 'error', id: `${id}-e`, hidden: true }));
}

function onEdit() {
  state.edited = true;
  if (document.body.dataset.view === 'plan') document.title = pageTitle();
  refresh();
}

/* ---------- План ---------- */

function renderPlan() {
  const { plan, input } = state;
  const meta = [
    input.subject,
    labelOf(AUDIENCES, input.audience),
    `${input.duration} хв`,
    `рівень: ${labelOf(LEVELS, input.level).toLowerCase()}`,
    labelOf(FORMATS, input.format).toLowerCase(),
    input.students ? `учнів: ${input.students}` : null,
  ].filter(Boolean);

  $('plan-top').replaceChildren(
    h('ul', { class: 'meta', 'aria-label': 'Параметри уроку' }, ...meta.map((text) => h('li', { text }))),
    editable('title', plan.title, 'Назва уроку', { single: true, cls: 'edit-title' }),
    editable('goal', plan.goal, 'Мета', { visibleLabel: true, cls: 'edit-goal' }),
    h('div', { id: 'timeline', class: 'timeline-block' }),
    h('p', { class: 'hint', text: 'Натисніть на будь-який текст або хвилини, щоб змінити.' }),
  );

  $('plan-body').replaceChildren(
    section('Очікувані результати', h('ol', { class: 'outcomes' }, ...plan.outcomes.map((o, i) => h('li', {},
      h('span', { class: 'num', 'aria-hidden': 'true', text: i + 1 }),
      editable(`outcomes.${i}.text`, o.text, `Результат ${i + 1}`, { single: true }),
      h('span', { class: 'where', 'data-where': o.id }))))),
    section('Обладнання та матеріали', listEditor('materials', 'Матеріал', 'Додати матеріал')),
    section('Хід уроку', h('ol', { class: 'stages' }, ...plan.stages.map((_, i) => stageNode(i)))),
    section('Перевірка розуміння', h('ol', { class: 'questions' }, ...plan.questions.map((q, i) => h('li', {},
      h('span', { class: 'num', 'aria-hidden': 'true', text: i + 1 }),
      h('div', {},
        editable(`questions.${i}.question`, q.question, `Питання ${i + 1}`, { cls: 'edit-strong' }),
        editable(`questions.${i}.answer`, q.answer, `Відповідь на питання ${i + 1}`)))))),
    section('Адаптація для різних учнів', h('div', { class: 'cols' },
      editable('differentiation.support', plan.differentiation.support, 'Кому потрібна підтримка', { visibleLabel: true }),
      editable('differentiation.challenge', plan.differentiation.challenge, 'Кому потрібен виклик', { visibleLabel: true }))),
    section('Домашнє завдання', editable('homework', plan.homework, 'Домашнє завдання')),
    section('Перевірте самостійно', listEditor('verify', 'Пункт для перевірки', 'Додати пункт')),
  );
  refresh();
  autosizeAll($('plan-view'));
}

const section = (title, ...children) => h('section', { class: 'part' }, h('h2', { text: title }), ...children);

function listEditor(key, itemLabel, addLabel) {
  const list = h('ul', { class: 'items' });
  const add = h('button', {
    type: 'button', class: 'btn btn-link', 'data-path': key, text: addLabel,
    onclick: () => {
      state.plan[key].push('');
      draw();
      onEdit();
      list.lastElementChild.querySelector('textarea').focus();
    },
  });
  const draw = () => {
    list.replaceChildren(...state.plan[key].map((text, i) => h('li', {},
      editable(`${key}.${i}`, text, `${itemLabel} ${i + 1}`, { single: true }),
      h('button', {
        type: 'button', class: 'remove', 'aria-label': `Прибрати: ${itemLabel.toLowerCase()} ${i + 1}`, title: 'Прибрати',
        onclick: () => {
          state.plan[key].splice(i, 1);
          draw();
          onEdit();
          (list.children[Math.min(i, list.children.length - 1)]?.querySelector('.remove') ?? add).focus();
        },
      }, icon('i-cross')))));
    autosizeAll(list);
  };
  draw();
  return h('div', {}, list, add);
}

function stageNode(i) {
  const stage = state.plan.stages[i];
  const n = i + 1;
  const minutesId = `min-${stage.id}`;

  const minutes = h('input', {
    id: minutesId, type: 'number', inputmode: 'numeric', min: '2', max: '180', step: '1',
    class: 'minutes', 'data-path': `stages.${i}.minutes`, 'aria-describedby': `${minutesId}-e`, value: stage.minutes,
    oninput: () => {
      const value = Math.trunc(Number(minutes.value));
      state.plan.stages[i].minutes = Number.isFinite(value) ? Math.min(Math.max(value, 0), 999) : 0;
      onEdit();
    },
    onblur: () => { minutes.value = state.plan.stages[i].minutes; },
  });

  const checks = state.plan.outcomes.map((o, k) => h('label', { class: 'check' },
    h('input', {
      type: 'checkbox', checked: stage.checks.includes(o.id),
      onchange: (e) => {
        const current = state.plan.stages[i];
        const chosen = new Set(current.checks);
        if (e.target.checked) chosen.add(o.id); else chosen.delete(o.id);
        current.checks = state.plan.outcomes.map((x) => x.id).filter((id) => chosen.has(id));
        onEdit();
      },
    }),
    h('span', { text: `Результат ${k + 1}` })));

  return h('li', { class: 'stage', id: `stage-${stage.id}`, 'data-stage': stage.id },
    h('div', { class: 'gutter' },
      h('div', { class: 'minutes-row' }, minutes, h('label', { for: minutesId }, h('span', { class: 'vh', text: `Етап ${n}, ` }), 'хв')),
      h('span', { class: 'clock' }),
      h('p', { class: 'error', id: `${minutesId}-e`, hidden: true })),
    h('div', { class: 'stage-main' },
      h('div', { class: 'stage-head' },
        h('span', { class: 'stage-n', 'aria-hidden': 'true', text: `${n}.` }),
        editable(`stages.${i}.name`, stage.name, `Назва етапу ${n}`, { single: true, cls: 'edit-name' }),
        h('button', {
          type: 'button', class: 'btn btn-regen', 'aria-label': `Перегенерувати етап ${n}`,
          onclick: () => regenerate(stage.id),
        }, icon('i-refresh'), h('span', { class: 'regen-text', text: 'Перегенерувати' }))),
      h('div', { class: 'cols' },
        editable(`stages.${i}.teacher`, stage.teacher, 'Викладач', { visibleLabel: true }),
        editable(`stages.${i}.students`, stage.students, 'Учні', { visibleLabel: true })),
      h('div', { class: 'checks', role: 'group', 'aria-label': `Що перевіряємо на етапі ${n}` },
        h('span', { class: 'edit-label', text: 'Перевіряємо' }), ...checks),
      h('p', { class: 'error stage-error', role: 'alert', hidden: true })));
}

/* ---------- Шкала часу ---------- */

function timeline(stages, duration, { onPick, bad = new Set() } = {}) {
  const total = stages.reduce((sum, s) => sum + s.minutes, 0);
  let clock = 0;
  const segments = stages.map((s, i) => {
    clock += s.minutes;
    const label = `Етап ${i + 1}: ${s.name}, ${s.minutes} хв`;
    const body = [
      h('span', { class: 'seg-min', text: s.minutes }),
      h('span', { class: 'seg-name', text: s.name }),
    ];
    const seg = onPick
      ? h('button', { type: 'button', class: 'seg-box', 'aria-label': label, title: label, onclick: () => onPick(i) }, ...body)
      : h('div', { class: 'seg-box' }, ...body);
    const node = h('div', { class: `seg${bad.has(i) ? ' bad' : ''}` }, seg, h('span', { class: 'tick', 'aria-hidden': 'true', text: clock }));
    node.style.flexGrow = s.minutes;
    node.hidden = s.minutes === 0;
    return node;
  });
  if (total < duration) {
    const free = h('div', { class: 'seg free' },
      h('div', { class: 'seg-box' }, h('span', { class: 'seg-min', text: duration - total }), h('span', { class: 'seg-name', text: 'вільно' })),
      h('span', { class: 'tick', 'aria-hidden': 'true', text: duration }));
    free.style.flexGrow = duration - total;
    segments.push(free);
  }
  const line = h('div', { class: 'timeline', role: 'group', 'aria-label': 'Етапи уроку в часі' }, ...segments);
  if (total > duration) {
    const limit = h('span', { class: 'limit', 'aria-hidden': 'true' }, h('span', { text: `кінець уроку, ${duration}` }));
    limit.style.left = `${(duration / total) * 100}%`;
    line.append(limit);
    line.classList.add('over');
  }
  return line;
}

/* ---------- Перевірка якості ---------- */

function targetFor(path) {
  const root = $('plan-view');
  const keys = path.split('.');
  while (keys.length) {
    const p = keys.join('.');
    const found = root.querySelector(`[data-path="${p}"]`) ?? root.querySelector(`[data-path^="${p}."]`);
    if (found) return found;
    keys.pop();
  }
  return null;
}

function goTo(el) {
  if (!el) return;
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: 'center', behavior: scrollMode() });
}

/** Оновлює все похідне від плану, не чіпаючи самі поля вводу. */
function refresh() {
  const { plan, input } = state;
  const issues = checkPlan(plan, input.duration);
  const root = $('plan-view');

  // повідомлення біля полів
  root.querySelectorAll('[data-path][aria-invalid]').forEach((el) => {
    el.removeAttribute('aria-invalid');
    const error = $(`${el.id}-e`);
    if (error) { error.hidden = true; error.textContent = ''; }
  });
  for (const issue of issues) {
    if (issue.path === 'stages') continue;
    const el = targetFor(issue.path);
    const error = el?.id && $(`${el.id}-e`);
    if (!error) continue;
    el.setAttribute('aria-invalid', 'true');
    error.textContent = error.textContent ? `${error.textContent} ${issue.message}` : issue.message;
    error.hidden = false;
  }

  // шкала часу
  const total = plan.stages.reduce((sum, s) => sum + s.minutes, 0);
  const diff = input.duration - total;
  const bad = new Set(issues.filter((x) => x.rule === 'Q3').map((x) => Number(x.path.split('.')[1])));
  const sum = h('p', { class: `timeline-sum${diff ? ' bad' : ''}` },
    h('strong', { text: `${total} із ${input.duration} хв` }),
    diff ? h('span', { text: diff > 0 ? ` не вистачає ${diff} хв` : ` зайві ${-diff} хв` }) : null);
  $('timeline').replaceChildren(sum, timeline(plan.stages, input.duration, {
    bad, onPick: (i) => goTo(root.querySelector(`[data-path="stages.${i}.minutes"]`)),
  }));

  // час і зв'язки з результатами
  let clock = 0;
  plan.stages.forEach((s, i) => {
    const start = clock;
    clock += s.minutes;
    root.querySelectorAll('.stage')[i].querySelector('.clock').textContent = `${start}–${clock}`;
  });
  plan.outcomes.forEach((o) => {
    const where = plan.stages.flatMap((s, i) => (s.checks.includes(o.id) ? [i + 1] : []));
    root.querySelector(`[data-where="${CSS.escape(o.id)}"]`).textContent = where.length
      ? `${where.length > 1 ? 'етапи' : 'етап'} ${where.join(', ')}` : 'не перевіряється';
  });

  renderQuality(issues);
}

function placeOf(path) {
  const [key, index] = path.split('.');
  const name = { stages: 'Етап', outcomes: 'Результат', questions: 'Питання' }[key];
  return name && index !== undefined ? `${name} ${Number(index) + 1}. ` : '';
}

function renderQuality(issues) {
  const failed = new Set(issues.map((x) => x.rule));
  const passed = RULES.length - RULES.filter(([rule]) => failed.has(rule)).length;
  $('quality-sum').textContent = `${passed} із ${RULES.length} пройдено`;
  $('quality-sum').classList.toggle('bad', passed < RULES.length);

  $('quality-list').replaceChildren(...RULES.map(([rule, passTitle, failTitle]) => {
    const own = issues.filter((x) => x.rule === rule);
    const ok = own.length === 0;
    return h('li', { class: ok ? 'ok' : 'fail', 'data-rule': rule },
      icon(ok ? 'i-check' : 'i-cross'),
      h('div', {},
        h('p', { class: 'rule' }, h('span', { class: 'vh', text: ok ? 'Пройдено: ' : 'Не пройдено: ' }), ok ? passTitle : failTitle),
        ...own.map((x) => h('button', {
          type: 'button', class: 'issue', text: placeOf(x.path) + x.message, onclick: () => goTo(targetFor(x.path)),
        }))));
  }));

  if (state.passed !== null && state.passed !== passed) {
    announce(`Перевірка плану: ${passed} із ${RULES.length} пройдено.`);
  }
  state.passed = passed;
}

/* ---------- Перегенерація етапу ---------- */

const stageEl = (id) => $(`stage-${id}`);

function lockStage(id, on) {
  const el = stageEl(id);
  el.classList.toggle('busy', on);
  el.setAttribute('aria-busy', String(on));
  el.querySelectorAll('textarea, .minutes').forEach((x) => { x.readOnly = on; });
  el.querySelectorAll('[type=checkbox]').forEach((x) => { x.disabled = on; });
  // aria-disabled, щоб фокус з клавіатури не губився
  el.querySelector('.btn-regen').setAttribute('aria-disabled', String(on));
  el.querySelector('.regen-text').textContent = on ? 'Оновлюємо…' : 'Перегенерувати';
}

async function regenerate(stageId) {
  if (state.pending.has(stageId)) return;
  const { epoch } = state;
  const controller = new AbortController();
  state.pending.set(stageId, controller);
  lockStage(stageId, true);
  const errorEl = stageEl(stageId).querySelector('.stage-error');
  errorEl.hidden = true;
  const n = state.plan.stages.findIndex((s) => s.id === stageId) + 1;
  announce(`Оновлюємо етап ${n}.`);

  const result = await request('regenerate', { input: state.input, plan: state.plan, stageId }, controller);

  // поки чекали, відкрили інший план: відповідь уже не стосується екрана
  if (state.epoch !== epoch) return;
  state.pending.delete(stageId);
  lockStage(stageId, false);

  const next = result.data?.stage;
  const valid = next && ['name', 'teacher', 'students'].every((k) => typeof next[k] === 'string');
  if (!valid) {
    errorEl.textContent = `Етап не змінено. ${errorText(result.error ?? { code: 'ai_failed' })}`;
    errorEl.hidden = false;
    return;
  }

  const i = n - 1;
  // решту полів беремо з поточного етапу: результати могли змінитися, поки тривав запит
  const { name, teacher, students } = next;
  Object.assign(state.plan.stages[i], { name, teacher, students });

  const old = stageEl(stageId);
  const hadFocus = old.contains(document.activeElement);
  const fresh = stageNode(i);
  old.replaceWith(fresh);
  autosizeAll(fresh);
  fresh.classList.add('updated');
  if (hadFocus) fresh.querySelector('.btn-regen').focus({ preventScroll: true });
  state.edited = true;
  refresh();
  announce(`Етап ${n} оновлено. Інші етапи не змінено.`);
}

/* ---------- Копіювання й друк ---------- */

const draftLabel = () => (state.isSample
  ? 'ПРИКЛАД. Готовий зразок, не створений за вашими даними. Перевірте перед уроком.'
  : 'Чернетка, створена AI. Викладач має перевірити її перед уроком.');

async function copyPlan() {
  const text = `${draftLabel()}\n\n${planToText(state.plan, state.input)}`;
  let ok = false;
  try {
    await navigator.clipboard.writeText(text);
    ok = true;
  } catch { /* нижче запасний варіант */ }

  if (!ok) {
    const area = $('copy-text');
    area.value = text;
    $('copy-dialog').showModal();
    area.focus();
    area.select();
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    if (ok) $('copy-dialog').close();
  }
  if (!ok) return;

  $('copy').textContent = 'Скопійовано';
  announce('План скопійовано.');
  clearTimeout(copyPlan.timer);
  copyPlan.timer = setTimeout(() => { $('copy').textContent = 'Скопіювати'; }, 2000);
}

/** Окремий документ для друку: textarea на папері обрізала б довгий текст. */
function buildPrint() {
  const { plan, input } = state;
  if (!plan) return;
  const items = (tag, list) => h(tag, {}, ...list.map((text) => h('li', { text })));
  const part = (title, ...children) => h('section', {}, h('h2', { text: title }), ...children);
  const meta = [
    `Предмет: ${input.subject}`, `Тема: ${input.topic}`, `Вік: ${labelOf(AUDIENCES, input.audience)}`,
    `Тривалість: ${input.duration} хв`, `Рівень: ${labelOf(LEVELS, input.level).toLowerCase()}`,
    `Формат: ${labelOf(FORMATS, input.format).toLowerCase()}`, input.students ? `Учнів: ${input.students}` : null,
  ].filter(Boolean).join(' · ');

  let clock = 0;
  const rows = plan.stages.map((s, i) => {
    const start = clock;
    clock += s.minutes;
    const checked = plan.outcomes.flatMap((o, k) => (s.checks.includes(o.id) ? [k + 1] : []));
    return h('tr', {},
      h('td', {}, h('strong', { text: `${s.minutes} хв` }), h('br'), `${start}–${clock}`),
      h('td', {}, h('strong', { text: `${i + 1}. ${s.name}` }),
        checked.length ? h('p', { class: 'p-check', text: `Перевіряємо результат: ${checked.join(', ')}` }) : null),
      h('td', { text: s.teacher }),
      h('td', { text: s.students }));
  });

  $('print-view').replaceChildren(
    h('p', { class: 'p-draft', text: draftLabel() }),
    h('h1', { text: plan.title }),
    h('p', { class: 'p-meta', text: meta }),
    part('Мета', h('p', { text: plan.goal })),
    part('Очікувані результати', items('ol', plan.outcomes.map((o) => o.text))),
    part('Обладнання та матеріали', items('ul', plan.materials)),
    part('Хід уроку', h('table', {},
      h('thead', {}, h('tr', {}, ...['Час', 'Етап', 'Викладач', 'Учні'].map((text) => h('th', { scope: 'col', text })))),
      h('tbody', {}, ...rows))),
    part('Перевірка розуміння', h('ol', {}, ...plan.questions.map((q) => h('li', {},
      h('strong', { text: q.question }), h('p', { text: q.answer }))))),
    part('Адаптація для різних учнів',
      h('p', {}, h('strong', { text: 'Підтримка: ' }), plan.differentiation.support),
      h('p', {}, h('strong', { text: 'Виклик: ' }), plan.differentiation.challenge)),
    part('Домашнє завдання', h('p', { text: plan.homework })),
    part('Перевірте самостійно', items('ul', plan.verify)),
  );
}

/* ---------- Запуск ---------- */

function buildPreview() {
  const { value: input } = validateInput(SAMPLE_INPUT);
  $('preview-topic').textContent = `${SAMPLE_PLAN.title}, ${input.duration} хв`;
  $('preview-line').append(timeline(SAMPLE_PLAN.stages, input.duration));
  $('preview-stages').append(...SAMPLE_PLAN.stages.map((s) => h('li', {},
    h('span', { class: 'preview-min', text: `${s.minutes} хв` }), h('span', { text: s.name }))));
}

buildForm();
buildPreview();
syncPicks();
restoreForm();
$('consent-note').hidden = !inClaude;
$('print').hidden = inClaude; // window.print у вікні claude.ai заблоковано

form.addEventListener('submit', onSubmit);
form.addEventListener('input', (e) => {
  const { name } = e.target;
  formChanged();
  // уже показану помилку оновлюємо під час виправлення
  if (FIELDS.includes(name) && !$(`e-${name}`).hidden) showFieldError(name, validateInput(readForm()).errors[name]);
});
for (const pick of document.querySelectorAll('.pick')) {
  pick.addEventListener('click', () => {
    form.elements.duration.value = pick.dataset.min;
    showFieldError('duration', '');
    formChanged();
  });
}
$('fill').addEventListener('click', () => {
  writeForm(SAMPLE_INPUT);
  for (const name of FIELDS) showFieldError(name, '');
  $('form-alert').hidden = true;
  $('submit').focus({ preventScroll: true });
  announce('Форму заповнено прикладом.');
});
$('cancel').addEventListener('click', () => state.generating?.abort());
$('open-sample').addEventListener('click', openSample);
$('alert-sample').addEventListener('click', openSample);
$('to-form').addEventListener('click', () => { showView('form'); form.elements.subject.focus({ preventScroll: true }); });
$('to-plan').addEventListener('click', () => {
  showView('plan');
  autosizeAll($('plan-view'));
  $('plan-view').focus({ preventScroll: true });
});
$('copy').addEventListener('click', copyPlan);
$('print').addEventListener('click', () => { buildPrint(); window.print(); });
window.addEventListener('beforeprint', () => { document.body.classList.toggle('has-plan', Boolean(state.plan)); buildPrint(); });

let lastWidth = window.innerWidth;
window.addEventListener('resize', () => {
  if (window.innerWidth === lastWidth) return;
  lastWidth = window.innerWidth;
  if (state.plan) autosizeAll($('plan-view'));
});
