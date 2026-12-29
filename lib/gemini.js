const URL = 'https://generativelanguage.googleapis.com/v1beta/interactions';
// Порядок за перевіркою на справжніх уроках: якщо модель перевантажена або мовчить, питаємо наступну.
const DEFAULT_MODELS = ['gemini-3-flash-preview', 'gemini-3.8-flash', 'gemini-3.5-flash-lite'];
const canUseSpare = (status) => status === 404 || status === 429 || status >= 500;

async function askModel({ model, apiKey, fetch, messages, schema, signal }) {
  const response = await fetch(URL, {
    method: 'POST',
    signal,
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
      'Api-Revision': '2026-05-20',
    },
    body: JSON.stringify({
      model,
      input: messages.map((m) => m.content).join('\n\n---\n\n'),
      response_format: { type: 'text', mime_type: 'application/json', schema },
      generation_config: { thinking_level: 'low' },
      store: false,
    }),
  });
  if (!response.ok) {
    throw Object.assign(new Error(`Gemini HTTP ${response.status}`), { fatal: !canUseSpare(response.status) });
  }
  const data = await response.json();
  const text = (data.steps ?? [])
    .filter((step) => step.type === 'model_output')
    .flatMap((step) => step.content ?? [])
    .filter((part) => part.type === 'text')
    .map((part) => part.text)
    .join('');
  if (data.status !== 'completed' || !text) throw new Error('Gemini: unusable response');
  return JSON.parse(text);
}

export function createGeminiAI({
  apiKey, models = DEFAULT_MODELS, attemptMs = 15000, fetch = globalThis.fetch,
}) {
  return async ({ messages, schema, signal }) => {
    for (const [i, model] of models.entries()) {
      const isLast = i === models.length - 1;
      const slow = new AbortController();
      const timer = isLast ? null : setTimeout(() => slow.abort(new Error('немає відповіді')), attemptMs);
      try {
        return await askModel({
          model, apiKey, fetch, messages, schema,
          signal: AbortSignal.any([signal, slow.signal]),
        });
      } catch (e) {
        console.error(`${model}: ${e.message}`);
        if (isLast || e.fatal || signal.aborted) throw e;
      } finally {
        clearTimeout(timer);
      }
    }
  };
}
