import { createLimiter, fail } from '../public/shared/service.js';

export { createLimiter, createService } from '../public/shared/service.js';

const MAX_BODY_BYTES = 100 * 1024;

// Лічильник живе в пам'яті одного екземпляра функції. На serverless їх може бути кілька,
// тому це лише приблизний захист; головний запобіжник від витрат: ліміт бюджету в OpenAI.
export const publicLimiter = createLimiter({ max: 10, windowMs: 10 * 60 * 1000 });

export async function respond(request, action) {
  const raw = await request.text().catch(() => '');
  let result;
  if (Buffer.byteLength(raw) > MAX_BODY_BYTES) {
    result = fail(400, 'invalid_input', 'Запит завеликий. Скоротіть побажання або план.');
  } else {
    try {
      const ip = request.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'unknown';
      result = await action(JSON.parse(raw), ip);
    } catch {
      result = fail(400, 'invalid_input', 'Запит має бути у форматі JSON.');
    }
  }
  return Response.json(result.body, {
    status: result.status,
    headers: { 'Cache-Control': 'no-store' },
  });
}
