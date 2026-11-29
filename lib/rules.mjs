// Scoring and writing rules from the career-ops project (MIT licence).
// Only text is downloaded. Nothing from career-ops is ever run.
import { createHash } from 'node:crypto';
import { UserError } from './errors.mjs';

export const RULES_BASE_URL = 'https://raw.githubusercontent.com/career-ops-hq/career-ops/main';
const SOURCES = {
  scoring: { file: 'modes/_shared.md', heading: '## Scoring System' },
  writing: { file: 'modes/_writing.md', heading: '## Professional Writing & ATS Compatibility' },
};
const MAX_FILE = 300_000;

/* The part under one "##" heading, up to the next "##" heading. Headings inside code blocks do not count. */
export function section(markdown, heading) {
  const out = [];
  let inside = false, code = false;
  for (const line of markdown.split(/\r?\n/)) {
    if (line.startsWith('```')) code = !code;
    if (!code && /^##? /.test(line)) {
      if (inside) break;
      inside = line.trim() === heading;
    }
    if (inside) out.push(line);
  }
  const text = out.join('\n').replace(/\n-{3,}\s*$/, '').trim();
  return text.length >= 200 && text.length <= 20_000 ? text : null;
}

async function download(url) {
  try {
    const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    let size = 0;
    const chunks = [];
    for await (const chunk of res.body) {
      size += chunk.length;
      if (size > MAX_FILE) throw new Error('file too large');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks).toString('utf8');
  } catch (e) {
    console.warn(`Could not download ${url}: ${e.message}`);
    throw new UserError('Could not download from career-ops. Check your internet and try again. Your current rules are unchanged.', 502);
  }
}

export async function fetchRules(base = RULES_BASE_URL) {
  const rules = {};
  for (const [name, { file, heading }] of Object.entries(SOURCES)) {
    rules[name] = section(await download(`${base}/${file}`), heading);
    if (!rules[name]) throw new UserError('career-ops has changed how its rules are laid out, so they cannot be read. Your current rules are unchanged. Tell the person who gave you this app.', 502);
  }
  rules.version = (await download(`${base}/VERSION`)).match(/^\s*(\d+\.\d+\.\d+)/)?.[1] ?? '';
  rules.hash = createHash('sha256').update(`${rules.scoring}\0${rules.writing}`).digest('hex');
  return rules;
}

/* Lines that are new, and lines that have gone */
export function changedLines(before, after) {
  const only = (a, b) => {
    const other = new Set(b.split('\n').map(l => l.trim()));
    return a.split('\n').map(l => l.trim()).filter(l => l && !other.has(l)).join('\n');
  };
  return { added: only(after, before), removed: only(before, after) };
}
