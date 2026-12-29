import { createGeminiAI } from './gemini.js';
import { callAI as callOpenAI } from './openai.js';

export function pickProvider(env) {
  if (env.GEMINI_API_KEY) return 'gemini';
  if (env.OPENAI_API_KEY) return 'openai';
  return null;
}

const provider = pickProvider(process.env);

export const callAI = provider === 'gemini'
  ? createGeminiAI({ apiKey: process.env.GEMINI_API_KEY, models: process.env.GEMINI_MODELS?.split(',') })
  : provider === 'openai'
    ? callOpenAI
    : async () => { throw new Error('AI key is not configured'); };
