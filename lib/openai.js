const DEFAULT_MODEL = 'gpt-6.1-terra';

export async function callAI({ messages, schema, name, signal }) {
  const response = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    signal,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
    },
    body: JSON.stringify({
      model: process.env.OPENAI_MODEL || DEFAULT_MODEL,
      input: messages,
      reasoning: { effort: 'low' },
      text: { format: { type: 'json_schema', name, schema, strict: true } },
      max_output_tokens: 12000,
      store: false,
    }),
  });

  if (!response.ok) {
    const details = await response.json().catch(() => null);
    // Без error.message: у ньому може бути частина ключа.
    console.error(`OpenAI: HTTP ${response.status} ${details?.error?.code ?? ''}`);
    throw new Error(`OpenAI HTTP ${response.status}`);
  }

  const data = await response.json();
  const content = data.output?.find((item) => item.type === 'message')?.content?.[0];
  if (data.status !== 'completed' || content?.type !== 'output_text') {
    console.error(`OpenAI: відповідь непридатна (${data.status}, ${content?.type ?? 'порожня'})`);
    throw new Error('OpenAI: unusable response');
  }
  return JSON.parse(content.text);
}
