// AI через Claude на сторінці claude.ai: запит іде від облікового запису глядача, ключ не потрібен.

const MESSAGES = {
  not_granted: 'Щоб створити план, дозвольте сторінці звертатися до Claude: оновіть її та спробуйте ще раз.',
  session_expired: 'Сеанс Claude завершився. Увійдіть ще раз і повторіть спробу.',
  sampling_disabled: 'Claude недоступний для цього облікового запису. Відкрийте готовий приклад.',
  rate_limited: 'Вичерпано ліміт запитів до Claude. Спробуйте пізніше або відкрийте готовий приклад.',
  refused: 'Claude відмовився відповідати на цей запит. Змініть тему або побажання.',
};
const DEFAULT_MESSAGE = 'Не вдалося отримати відповідь від Claude. Спробуйте ще раз або відкрийте готовий приклад.';

export function createClaudeAI(sample) {
  return async ({ messages, schema, signal }) => {
    const turns = messages.map(({ role, content }) => ({
      role: role === 'assistant' ? 'assistant' : 'user',
      content,
    }));
    turns[0].content += `\n\nПоверни лише один об'єкт JSON за цією схемою, без пояснень:\n${JSON.stringify(schema)}`;
    try {
      return await sample.json(turns, { signal, cache: false });
    } catch (e) {
      // Повтор має сенс лише для зіпсованого JSON; решту помилок одразу показуємо користувачу.
      if (e?.code === 'invalid_json') throw e;
      throw {
        final: true,
        code: e?.code === 'rate_limited' ? 'rate_limited' : 'ai_failed',
        message: MESSAGES[e?.code] ?? DEFAULT_MESSAGE,
      };
    }
  };
}
