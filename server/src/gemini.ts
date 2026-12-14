/** Minimal Gemini client. The API key travels in a header, so it never reaches URLs or logs. */
import type { z } from 'zod';
import { config } from './config.ts';

export class AiError extends Error {}

export const aiConfigured = () => Boolean(config.gemini.apiKey);

/** Asks for JSON and validates it. Unusable output is an error, never a guessed value. */
export async function generateJson<S extends z.ZodType>(
  opts: { system: string; prompt: string; temperature: number; timeoutMs: number },
  schema: S
): Promise<z.output<S>> {
  if (!config.gemini.apiKey) throw new AiError('AI kaliti sozlanmagan.');
  let last = 'javob olinmadi';
  for (const model of config.gemini.models) {
    try {
      const res = await fetch(`${config.gemini.baseUrl}/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': config.gemini.apiKey },
        signal: AbortSignal.timeout(opts.timeoutMs),
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: opts.system }] },
          contents: [{ parts: [{ text: opts.prompt }] }],
          generationConfig: { temperature: opts.temperature, maxOutputTokens: 32000, responseMimeType: 'application/json' },
        }),
      });
      if (!res.ok) {
        last = `${model}: HTTP ${res.status}`;
        continue;
      }
      const data = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
      const text = (data.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('');
      const parsed = schema.safeParse(JSON.parse(text));
      if (parsed.success) return parsed.data;
      last = `${model}: javob formati noto'g'ri`;
    } catch (err) {
      last = `${model}: ${err instanceof SyntaxError ? "javob JSON emas" : err instanceof Error ? err.name : 'xato'}`;
    }
  }
  throw new AiError(`AI javob bermadi (${last}).`);
}
