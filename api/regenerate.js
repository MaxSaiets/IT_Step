import { callAI } from '../lib/provider.js';
import { createService, publicLimiter, respond } from '../lib/service.js';

const service = createService({ callAI, limiter: publicLimiter });

export async function POST(request) {
  return respond(request, service.regenerate);
}
