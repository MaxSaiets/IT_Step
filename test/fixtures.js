export const makeInput = (over = {}) => ({
  subject: 'Інформатика',
  topic: 'Цикли у Python',
  audience: '13-15',
  duration: 60,
  level: 'beginner',
  format: 'offline',
  students: 10,
  notes: '',
  ...over,
});

const stage = (id, minutes, checks = []) => ({
  id,
  name: `Етап ${id}`,
  minutes,
  teacher: 'Пояснює завдання',
  students: 'Пишуть код',
  checks,
});

export const makePlan = (over = {}) => ({
  title: 'Цикли у Python',
  goal: 'Навчитися повторювати дії за допомогою циклу for',
  outcomes: [
    { id: 'o1', text: 'Пояснює, навіщо потрібен цикл' },
    { id: 'o2', text: 'Пише цикл for із range' },
  ],
  materials: ['Комп’ютери з Python'],
  stages: [stage('s1', 10), stage('s2', 20, ['o1']), stage('s3', 20, ['o2']), stage('s4', 10)],
  questions: [
    { question: 'Що робить range(3)?', answer: 'Дає числа 0, 1, 2' },
    { question: 'Навіщо цикл?', answer: 'Щоб повторювати дії' },
    { question: 'Скільки разів виконається range(5)?', answer: '5' },
  ],
  differentiation: { support: 'Готовий шаблон коду', challenge: 'Вкладений цикл' },
  homework: 'Вивести таблицю множення на 5',
  verify: ['Запустити приклади коду перед уроком'],
  ...over,
});
