// Calls NVIDIA's OpenAI-compatible chat endpoint.
import { UserError } from './errors.mjs';

export const DEFAULT_BASE_URL = 'https://integrate.api.nvidia.com/v1';

export async function chat({ baseUrl, apiKey, model, messages, effort = 'none', maxTokens = 8192, json = false, timeoutMs = 180000 }) {
  if (!apiKey) throw new UserError('Add your NVIDIA API key first.');
  let res, bodyText;
  try {
    res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      redirect: 'error',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        model, messages, stream: false, temperature: 0.2, max_tokens: maxTokens, reasoning_effort: effort,
        ...(json ? { response_format: { type: 'json_object' } } : {}),
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    bodyText = await res.text();
  } catch (e) {
    if (e.name === 'TimeoutError') throw new UserError('NVIDIA took too long to answer. Please try again.', 504);
    throw new UserError('Could not connect to NVIDIA. Check your internet connection and try again.', 502);
  }
  if (!res.ok) {
    const known = {
      401: 'NVIDIA did not accept this API key. Copy it again from build.nvidia.com.',
      403: 'NVIDIA refused this request (403). Check that your key is correct and your NVIDIA account is verified.',
      404: `NVIDIA says the model "${model}" is not available for your account (404).`,
      429: 'You reached the NVIDIA usage limit. Wait a minute and try again.',
    };
    console.warn(`NVIDIA error ${res.status}: ${bodyText.slice(0, 300)}`);
    throw new UserError(known[res.status] ?? `NVIDIA returned an error (${res.status}). Please try again later.`, 502);
  }
  let choice;
  try { choice = JSON.parse(bodyText).choices[0]; }
  catch { throw new UserError('NVIDIA sent an answer that could not be read. Please try again.', 502); }
  const content = String(choice?.message?.content ?? '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  return { content, finish: choice?.finish_reason };
}
