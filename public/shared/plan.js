export const AUDIENCES = [
  { value: '5-6', label: '5–6 років' },
  { value: '7-9', label: '7–9 років' },
  { value: '10-12', label: '10–12 років' },
  { value: '13-15', label: '13–15 років' },
  { value: '16-18', label: '16–18 років' },
  { value: 'adults', label: 'Дорослі' },
];

export const LEVELS = [
  { value: 'beginner', label: 'Початковий' },
  { value: 'intermediate', label: 'Середній' },
  { value: 'advanced', label: 'Просунутий' },
];

export const FORMATS = [
  { value: 'offline', label: 'Офлайн' },
  { value: 'online', label: 'Онлайн' },
];

const isObject = (x) => typeof x === 'object' && x !== null && !Array.isArray(x);
const isBlank = (s) => s.trim() === '';

function toInteger(raw) {
  const n = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
  return Number.isInteger(n) ? n : null;
}

export function validateInput(raw) {
  const src = isObject(raw) ? raw : {};
  const errors = {};
  const value = {};

  const text = (field, min, max, message) => {
    value[field] = typeof src[field] === 'string' ? src[field].trim() : '';
    if (value[field].length < min || value[field].length > max) errors[field] = message;
  };
  const choice = (field, options, message) => {
    const found = options.find((o) => o.value === src[field]);
    value[field] = found ? found.value : '';
    if (!found) errors[field] = message;
  };

  text('subject', 2, 100, 'Вкажіть предмет: від 2 до 100 символів.');
  text('topic', 3, 200, 'Вкажіть тему: від 3 до 200 символів.');
  choice('audience', AUDIENCES, 'Оберіть вік учнів.');

  value.duration = toInteger(src.duration);
  if (value.duration === null || value.duration < 20 || value.duration > 180) {
    errors.duration = 'Тривалість має бути цілим числом від 20 до 180 хвилин.';
  }

  choice('level', LEVELS, 'Оберіть рівень групи.');
  choice('format', FORMATS, 'Оберіть формат уроку.');

  const noStudents = src.students === undefined || src.students === null
    || (typeof src.students === 'string' && isBlank(src.students));
  value.students = noStudents ? null : toInteger(src.students);
  if (!noStudents && (value.students === null || value.students < 1 || value.students > 40)) {
    errors.students = 'Кількість учнів має бути цілим числом від 1 до 40 або порожньою.';
  }

  text('notes', 0, 5000, 'Побажання мають містити не більше 5000 символів.');
  if (src.notes !== undefined && src.notes !== null && typeof src.notes !== 'string') {
    errors.notes = 'Побажання мають бути текстом.';
  }

  return { ok: Object.keys(errors).length === 0, errors, value };
}

const isString = (x) => typeof x === 'string';
const isListOf = (x, check) => Array.isArray(x) && x.every(check);
const hasStrings = (x, ...keys) => isObject(x) && keys.every((k) => isString(x[k]));
const hasUniqueIds = (list) => new Set(list.map((x) => x.id)).size === list.length;

export function isPlanShape(x) {
  return hasStrings(x, 'title', 'goal', 'homework')
    && isListOf(x.outcomes, (o) => hasStrings(o, 'id', 'text'))
    && hasUniqueIds(x.outcomes)
    && isListOf(x.materials, isString)
    && isListOf(x.stages, (s) => hasStrings(s, 'id', 'name', 'teacher', 'students')
      && Number.isFinite(s.minutes) && isListOf(s.checks, isString))
    && x.stages.length > 0
    && hasUniqueIds(x.stages)
    && isListOf(x.questions, (q) => hasStrings(q, 'question', 'answer'))
    && hasStrings(x.differentiation, 'support', 'challenge')
    && isListOf(x.verify, isString);
}

export function checkPlan(plan, duration) {
  const issues = [];
  const add = (rule, path, message) => issues.push({ rule, path, message });
  const required = (text, path, message) => { if (isBlank(text)) add('Q5', path, message); };

  const total = plan.stages.reduce((sum, s) => sum + s.minutes, 0);
  if (total !== duration) {
    add('Q1', 'stages', `Сума етапів: ${total} хв, а урок триває ${duration} хв.`);
  }

  const checked = new Set(plan.stages.flatMap((s) => s.checks));
  plan.outcomes.forEach((o, i) => {
    if (!checked.has(o.id)) add('Q2', `outcomes.${i}`, 'Цей результат не перевіряється в жодному етапі.');
  });

  plan.stages.forEach((s, i) => {
    if (!(s.minutes >= 2)) {
      add('Q3', `stages.${i}.minutes`, 'Етап має тривати щонайменше 2 хв.');
    } else if (s.minutes > duration / 2) {
      add('Q3', `stages.${i}.minutes`, 'Етап займає понад половину уроку. Скоротіть його або розділіть.');
    }
  });

  plan.stages.forEach((s, i) => {
    if (isBlank(s.students)) add('Q4', `stages.${i}.students`, 'Опишіть, що роблять учні на цьому етапі.');
  });

  required(plan.title, 'title', 'Додайте назву уроку.');
  required(plan.goal, 'goal', 'Додайте мету уроку.');
  required(plan.homework, 'homework', 'Додайте домашнє завдання.');
  required(plan.differentiation.support, 'differentiation.support', 'Додайте підтримку для учнів, яким складно.');
  required(plan.differentiation.challenge, 'differentiation.challenge', 'Додайте завдання для сильніших учнів.');
  plan.stages.forEach((s, i) => {
    required(s.name, `stages.${i}.name`, 'Додайте назву етапу.');
    required(s.teacher, `stages.${i}.teacher`, 'Опишіть дії викладача.');
  });

  const sections = {
    outcomes: 'Додайте очікувані результати.',
    materials: 'Додайте матеріали.',
    questions: 'Додайте питання для перевірки розуміння.',
    verify: 'Додайте, що варто перевірити перед уроком.',
  };
  for (const [key, message] of Object.entries(sections)) {
    if (plan[key].length === 0) add('Q5', key, message);
  }
  plan.outcomes.forEach((o, i) => required(o.text, `outcomes.${i}`, 'Заповніть очікуваний результат.'));
  plan.materials.forEach((m, i) => required(m, `materials.${i}`, 'Заповніть або видаліть порожній матеріал.'));
  plan.questions.forEach((q, i) => {
    required(q.question, `questions.${i}.question`, 'Заповніть питання.');
    required(q.answer, `questions.${i}.answer`, 'Додайте відповідь на питання.');
  });
  plan.verify.forEach((v, i) => required(v, `verify.${i}`, 'Заповніть або видаліть порожній пункт.'));

  return issues;
}

export function planToText(plan, input) {
  const label = (options, value) => options.find((o) => o.value === value)?.label ?? value;
  const outcomeNumber = (id) => plan.outcomes.findIndex((o) => o.id === id) + 1;
  const bullets = (items) => items.map((item) => `• ${item}`);

  const details = [
    `Предмет: ${input.subject}`,
    `Тема: ${input.topic}`,
    `Вік учнів: ${label(AUDIENCES, input.audience)}`,
    `Рівень: ${label(LEVELS, input.level)}`,
    `Формат: ${label(FORMATS, input.format)}`,
    `Тривалість: ${input.duration} хв`,
  ];
  if (input.students) details.push(`Кількість учнів: ${input.students}`);

  const stages = plan.stages.flatMap((s, i) => {
    const numbers = s.checks.map(outcomeNumber).filter((n) => n > 0);
    return [
      ...(i > 0 ? [''] : []),
      `${i + 1}. ${s.name} (${s.minutes} хв)`,
      `Викладач: ${s.teacher}`,
      `Учні: ${s.students}`,
      ...(numbers.length ? [`Перевіряємо результати: ${numbers.join(', ')}`] : []),
    ];
  });

  const sections = [
    [plan.title, ...details],
    ['МЕТА', plan.goal],
    ['ОЧІКУВАНІ РЕЗУЛЬТАТИ', ...plan.outcomes.map((o, i) => `${i + 1}. ${o.text}`)],
    ['МАТЕРІАЛИ', ...bullets(plan.materials)],
    ['ХІД УРОКУ', ...stages],
    ['ПЕРЕВІРКА РОЗУМІННЯ', ...plan.questions.flatMap((q, i) => [`${i + 1}. ${q.question}`, `Відповідь: ${q.answer}`])],
    ['АДАПТАЦІЯ', `Підтримка: ${plan.differentiation.support}`, `Ускладнення: ${plan.differentiation.challenge}`],
    ['ДОМАШНЄ ЗАВДАННЯ', plan.homework],
    ['ВАРТО ПЕРЕВІРИТИ ВИКЛАДАЧУ', ...bullets(plan.verify)],
  ];
  return sections.map((lines) => lines.join('\n')).join('\n\n');
}

export const SAMPLE_INPUT = {
  subject: 'Програмування',
  topic: 'Цикл for і функція range() у Python',
  audience: '13-15',
  duration: 90,
  level: 'beginner',
  format: 'offline',
  students: 12,
  notes: 'Учні вже знають змінні, print(), input() та арифметичні дії. Хочу більше практики й менше лекції.',
};

export const SAMPLE_PLAN = {
  title: 'Цикл for: доручаємо повторення комп’ютеру',
  goal: 'Учні навчаться замінювати однакові рядки коду циклом for і керувати кількістю повторень за допомогою range().',
  outcomes: [
    { id: 'o1', text: 'Передбачає, що виведе короткий цикл for із range(), ще до запуску програми.' },
    { id: 'o2', text: 'Пише цикл for із range(), який виводить задану послідовність чисел.' },
    { id: 'o3', text: 'Знаходить і виправляє типові помилки в циклі: пропущену двокрапку, неправильний відступ, хибну межу range().' },
  ],
  materials: [
    'Комп’ютер з Python 3 і редактором коду для кожного учня або пари',
    'Проєктор чи великий екран',
    'Роздруківка з п’ятьма короткими циклами для завдання «Передбач результат»',
    'Файл із трьома програмами, у яких є помилки',
    'Аркушики для підсумкового завдання',
  ],
  stages: [
    {
      id: 's1',
      name: 'Розминка: навіщо повторювати вручну?',
      minutes: 8,
      teacher: 'Просить вивести числа від 1 до 5 п’ятьма командами print(). Потім запитує, що робити, якщо чисел буде 1000, і записує ідеї на дошці.',
      students: 'Пишуть п’ять команд print(), оцінюють, скільки часу забрала б тисяча рядків, і пропонують, як скоротити код.',
      checks: [],
    },
    {
      id: 's2',
      name: 'Знайомство з for і range()',
      minutes: 14,
      teacher: 'Набирає на екрані цикл for i in range(5): print(i). Показує двокрапку й відступ, запускає код і порівнює range(5), range(1, 6) та range(0, 10, 2). Наголошує, що кінцева межа не входить до послідовності.',
      students: 'Повторюють код на своїх комп’ютерах, змінюють числа в range() і записують у зошит, що виводить кожен із трьох варіантів.',
      checks: [],
    },
    {
      id: 's3',
      name: 'Передбач результат',
      minutes: 13,
      teacher: 'Роздає аркуші з п’ятьма циклами. Просить спершу записати відповідь і лише потім запустити код. Обговорює з групою приклад, у якому помилилося найбільше пар.',
      students: 'У парах записують очікуваний результат кожного циклу, запускають код, звіряють відповіді та пояснюють одне одному розбіжності.',
      checks: ['o1'],
    },
    {
      id: 's4',
      name: 'Практика: три програми з циклом',
      minutes: 25,
      teacher: 'Дає три завдання: вивести числа від 1 до 10; вивести парні числа від 2 до 20; вивести таблицю множення на число, яке ввів користувач. Підходить до учнів і ставить навідні питання, не диктуючи готовий код.',
      students: 'Самостійно пишуть і запускають три програми, перевіряють перше й останнє виведене число та показують викладачу готовий результат.',
      checks: ['o2'],
    },
    {
      id: 's5',
      name: 'Полювання на помилки',
      minutes: 18,
      teacher: 'Відкриває три програми: без двокрапки, без відступу в тілі циклу та з range(1, 10) замість range(1, 11) для чисел від 1 до 10. Нагадує, що третя програма запускається, але дає неповний результат.',
      students: 'У парах запускають програми, читають повідомлення про помилки, виправляють код і коротко пояснюють групі, що саме було не так.',
      checks: ['o3'],
    },
    {
      id: 's6',
      name: 'Підсумок і вихідний квиток',
      minutes: 12,
      teacher: 'Показує на екрані цикл for i in range(2, 7): print(i) і просить без комп’ютера записати його результат, а також власний цикл для чисел від 3 до 8. Збирає аркушики, розбирає відповіді та пояснює домашнє завдання.',
      students: 'Індивідуально виконують обидва завдання на аркушику, здають його, називають одне відкриття уроку та записують домашнє завдання.',
      checks: ['o1', 'o2'],
    },
  ],
  questions: [
    { question: 'Які числа виведе цикл for i in range(4): print(i)?', answer: '0, 1, 2, 3. Відлік починається з нуля, а число 4 не входить.' },
    { question: 'Як за допомогою range() отримати числа від 1 до 10?', answer: 'range(1, 11), бо кінцева межа не входить до послідовності.' },
    { question: 'Як Python розуміє, які команди належать до циклу?', answer: 'За відступом: команди тіла циклу зсунуті праворуч відносно рядка з for.' },
    { question: 'Що означає число 2 у range(0, 10, 2)?', answer: 'Це крок: кожне наступне число на 2 більше. Отримаємо 0, 2, 4, 6, 8.' },
  ],
  differentiation: {
    support: 'Дайте картку-підказку із шаблоном циклу та прикладами range(). Перше завдання можна почати з програми, у якій треба лише вписати межі.',
    challenge: 'Запропонуйте порахувати в циклі суму чисел від 1 до 100 (має вийти 5050) або вивести «сходинки» із зірочок за допомогою print("*" * i).',
  },
  homework: 'Напишіть програму, яка запитує ціле додатне число n і виводить квадрати чисел від 1 до n. Перевірте її для n = 5: має вийти 1, 4, 9, 16, 25. Орієнтовний час: 15–20 хвилин.',
  verify: [
    'Запустіть усі приклади на комп’ютерах класу: текст повідомлень про помилки залежить від версії Python.',
    'Переконайтеся, що учні вміють перетворювати введений текст на число за допомогою int(input()): це потрібно для таблиці множення й домашнього завдання.',
    'Підготуйте файл із помилками так, щоб кожна програма містила лише одну помилку.',
  ],
};
