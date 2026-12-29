# Технічний контракт

Node 22, ES-модулі, без зовнішніх залежностей і без збірки. Тести: `npm test`. Локально: `npm start` → http://localhost:3000.
Вимоги й номери тестів: [SPEC.md](SPEC.md). Усі тексти для користувача українською.

## Файли

| Файл | Призначення |
|---|---|
| `public/shared/plan.js` | чиста логіка для браузера й сервера, без DOM і Node API |
| `public/shared/service.js` | промпти, перевірка відповіді AI, повтор; працює на сервері й у браузері, AI передається параметром |
| `public/shared/claude.js` | AI через Claude, коли сторінку відкрито на claude.ai: без ключа й сервера |
| `lib/service.js` | HTTP-обгортка та ліміт запитів |
| `lib/provider.js` | вибір AI на сервері: `GEMINI_API_KEY`, інакше `OPENAI_API_KEY` |
| `lib/gemini.js`, `lib/openai.js` | виклики Gemini та OpenAI через `fetch` |
| `api/generate.js`, `api/regenerate.js` | тонкі функції Vercel |
| `server.js` | локальний сервер: статика з `public/` і ті самі `/api/*` |
| `public/index.html`, `public/app.js`, `public/styles.css` | інтерфейс |

## Дані

```js
input = {
  subject, topic,
  audience, // "5-6" | "7-9" | "10-12" | "13-15" | "16-18" | "adults"
  duration, // ціле 20..180
  level,    // "beginner" | "intermediate" | "advanced"
  format,   // "offline" | "online"
  students, // ціле 1..40 або null
  notes,    // рядок до 5000, може бути ""
}

plan = {
  title, goal,
  outcomes: [{ id: "o1", text }],          // 2..4
  materials: [string],
  stages: [{ id: "s1", name, minutes, teacher, students, checks: ["o1"] }],
  questions: [{ question, answer }],       // 3..5
  differentiation: { support, challenge },
  homework,
  verify: [string],                        // що викладачу перевірити самому
}
```

## `public/shared/plan.js`

- `AUDIENCES`, `LEVELS`, `FORMATS`: масиви `{ value, label }`.
- `validateInput(raw)` → `{ ok, errors: { поле: повідомлення }, value }`. Рядки обрізає; числовий рядок `"60"` приймає як 60; порожнє `students` → `null`. Не кидає винятків на `null` чи сторонніх типах.
- `isPlanShape(x)` → boolean: чи збігаються типи й структура. Порожні рядки допускає (їх ловить Q5).
- `checkPlan(plan, duration)` → `[{ rule: "Q1".."Q5", path, message }]`, порожній масив означає, що все гаразд. `path`: `"stages"`, `"stages.0.minutes"`, `"stages.0.students"`, `"outcomes.1"`, `"homework"` тощо. Q3: менше 2 хв або понад 50% тривалості.
- `planToText(plan, input)` → текст для копіювання.
- `SAMPLE_INPUT`, `SAMPLE_PLAN`: якісний приклад, що проходить усі перевірки.

## `lib/service.js`

- `createLimiter({ max, windowMs, now = Date.now })` → `{ allow(key) → boolean }`.
- `createService({ callAI, limiter, timeoutMs = 60000 })` → `{ generate(body, ip), regenerate(body, ip) }`, обидві повертають `Promise<{ status, body }>` і ніколи не кидають винятків.
- `callAI({ messages, schema, name, signal })` → `Promise<object>`.
- `timeoutMs` діє на весь запит разом із повтором; працює, навіть якщо `callAI` ігнорує `signal`.

### `POST /api/generate`, тіло: `input`

- 200 `{ plan, issues }`, де `issues` = `checkPlan(...)`.
- Неправильна структура або порушення Q1–Q5 → рівно один повтор із переліком проблем.
- Після повтору структура досі неправильна → 502. Структура правильна, але є порушення → 200 з `issues`.

### `POST /api/regenerate`, тіло: `{ input, plan, stageId }`

- 200 `{ stage }`: `id`, `minutes` і `checks` такі самі, як у старого етапу.
- Невідомий `stageId` або пошкоджений план → 400.

### Помилки

Формат: `{ error: { code, message, fields? } }`.

| Статус | code |
|---|---|
| 400 | `invalid_input` (`fields` = помилки полів) |
| 429 | `rate_limited` |
| 502 | `ai_failed` |
| 504 | `ai_timeout` |

Тексти внутрішніх помилок і ключ назовні не потрапляють. Спершу перевірка даних, потім ліміт, потім AI.

## Безпека

- Ключі `GEMINI_API_KEY` і `OPENAI_API_KEY` читає лише код у `lib/` із середовища. Моделі: `GEMINI_MODELS` (через кому, за пріоритетом), `OPENAI_MODEL`.
- Користувацький текст у промпті відокремлений і позначений як дані, а не інструкції.
- Інтерфейс виводить дані через `textContent` / `value`, без `innerHTML`.
- Тіло запиту понад 100 КБ відхиляється.
