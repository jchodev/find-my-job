// Local web server. It only listens on this computer (127.0.0.1).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openStore, STATUSES } from './lib/store.mjs';
import { UserError } from './lib/errors.mjs';
import { DEFAULT_BASE_URL } from './lib/nim.mjs';
import { convertCv, scoreJob, writeDocuments, checkKey, explainRules, answerQuestion, interviewQuestion, starOutline } from './lib/ai.mjs';
import { fetchRules, RULES_BASE_URL } from './lib/rules.mjs';
import { readDocx, writeDocx } from './lib/docx.mjs';
import { readPdf, writePdf } from './lib/pdf.mjs';
import { readJobPage } from './lib/jobpage.mjs';
import { redact } from './public/redact.js';
import { checkLength } from './public/words.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/redact.js': ['redact.js', 'text/javascript; charset=utf-8'],
  '/words.js': ['words.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
};
const MAX_UPLOAD = 10 * 1024 * 1024;
const MAX_JSON = 1024 * 1024;

const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const MAX_ITEMS = 30;   // application questions, or interview questions, per job
const wordNumber = v => { const n = Math.floor(Number(v)); return n >= 1 && n <= 20000 ? n : null; };
// questions only the job seeker can answer; the AI is also told to leave these alone
const PERSONAL = /\b(visas?|sponsorship|right to work|work permit|immigration status|salary|disability|disabled|health condition|medical condition|criminal (record|conviction)s?|unspent conviction|ethnicity|ethnic (group|origin)|sexual orientation|date of birth)\b/i;

export function createApp({ dataDir = path.join(ROOT, 'data'), baseUrl = DEFAULT_BASE_URL, rulesUrl = RULES_BASE_URL, allowPrivatePages = false } = {}) {
  const store = openStore(dataDir);
  const { state, config, rules } = store;
  let pending = null;   // rules that were checked and wait for "Update"
  const busy = new Set();

  const nim = () => ({ baseUrl, apiKey: config.apiKey, model: config.model });
  const settings = () => ({ hasKey: !!config.apiKey, keyEnd: config.apiKey.slice(-4), model: config.model });
  const rulesInfo = () => ({ version: rules.version, appliedAt: rules.appliedAt });
  const findJob = id => {
    const job = state.jobs.find(j => j.id === Number(id));
    if (!job) throw new UserError('That job no longer exists.', 404);
    return job;
  };
  const listOf = (job, kind) => (job[kind] ??= []);
  const findItem = (job, kind, itemId) => {
    const item = listOf(job, kind).find(i => i.id === Number(itemId));
    if (!item) throw new UserError('That question no longer exists.', 404);
    return item;
  };
  function addItem(job, kind, q = '') {
    if (listOf(job, kind).length >= MAX_ITEMS) throw new UserError(`You can have up to ${MAX_ITEMS} questions.`);
    job.itemSeq = (job.itemSeq || 0) + 1;
    const item = { id: job.itemSeq, q, answer: '', personal: false };
    if (kind === 'questions') Object.assign(item, { setLimit: false, min: null, max: 150, limit: null });
    else item.ai = false;   // true while the question is one the AI wrote and the user has not changed
    job[kind].push(item);
    return item;
  }
  function applyItem(item, kind, body) {
    if ('q' in body) {
      const q = str(body.q, 2000);
      if (q !== item.q) Object.assign(item, { q, personal: false }, kind === 'questions' ? { limit: null } : { ai: false });
    }
    if ('answer' in body) item.answer = str(body.answer, 20000);
    if (kind === 'questions') {
      if ('setLimit' in body) item.setLimit = !!body.setLimit;
      for (const k of ['min', 'max']) if (k in body) item[k] = wordNumber(body[k]);
    }
    return item;
  }
  async function suggest(jobId, kind, itemId) {
    const job = findJob(jobId), item = findItem(job, kind, itemId);
    needCv(); needJd(job);
    const question = item.q.trim();
    if (!question) throw new UserError('Type the question first.');
    const fixed = kind === 'questions' && item.setLimit && (item.min || item.max) ? { min: item.min, max: item.max, unit: 'words' } : null;
    if (fixed?.min && fixed.max && fixed.min > fixed.max) throw new UserError('Min is bigger than Max. Change one of them.');
    return once(`item${job.id}:${item.id}`, async () => {
      let out = { personal: true };
      if (!PERSONAL.test(question)) {
        const cv = redact(state.cv.md).text, asked = redact(question).text;
        out = kind === 'questions' ? await answerQuestion(nim(), cv, { ...job }, asked, fixed, rules.writing)
          : await starOutline(nim(), cv, { ...job }, asked, rules.writing);
      }
      const now = findItem(findJob(job.id), kind, item.id);   // it may have been deleted meanwhile
      now.personal = !!out.personal;
      if (!out.personal) {   // never replace what the user typed when there is no new answer
        now.answer = out.answer;
        if (kind === 'questions') now.limit = fixed ? null : out.limit;
      }
      store.saveState(); return now;
    });
  }
  /* A new interview question in one box. Its old answer belongs to the old question, so it goes. */
  async function newQuestion(jobId, itemId) {
    const job = findJob(jobId), item = findItem(job, 'prep', itemId);
    needCv(); needJd(job);
    // one at a time per job, so two boxes cannot get the same question
    return once(`prepq${job.id}`, () => once(`item${job.id}:${item.id}`, async () => {
      const asked = JSON.stringify([item.q, item.answer]);
      // every question on this tab, including the one being replaced; never the answers
      const have = listOf(job, 'prep').map(i => redact(i.q).text.trim()).filter(Boolean);
      const q = await interviewQuestion(nim(), redact(state.cv.md).text, { ...job }, have);
      const now = findItem(findJob(job.id), 'prep', item.id);   // it may have been deleted meanwhile
      if (asked !== JSON.stringify([now.q, now.answer])) throw new UserError('This box changed while writing. Try again.', 409);
      Object.assign(now, { q, answer: '', personal: false, ai: true });
      store.saveState(); return now;
    }));
  }
  const needCv = () => { if (!state.cv.md.trim()) throw new UserError('Add and save your CV first.'); };
  const needJd = job => { if (!job.jd.trim()) throw new UserError('Paste the job description first.'); };
  async function once(key, work) {
    if (busy.has(key)) throw new UserError('This is already running. Please wait.', 409);
    busy.add(key);
    try { return await work(); } finally { busy.delete(key); }
  }

  function applyJob(job, body) {
    const next = { ...job };
    for (const [key, max] of [['title', 200], ['company', 200], ['link', 2000], ['jd', 40000]]) {
      if (key in body) next[key] = key === 'jd' ? str(body[key], max) : str(body[key], max).trim();
    }
    if (!next.title) throw new UserError('Enter a job title.');
    if (next.link && !/^https?:\/\//i.test(next.link)) throw new UserError('The job link must start with https://');
    if ('status' in body) {
      if (!STATUSES.includes(body.status)) throw new UserError('Unknown status.');
      next.status = body.status;
    }
    // an old score no longer applies if the job text changed
    if (next.title !== job.title || next.company !== job.company || next.jd !== job.jd) next.result = null;
    if ('docs' in body && next.docs) next.docs = { cv: str(body.docs?.cv, 60000), letter: str(body.docs?.letter, 30000) };
    return Object.assign(job, next);
  }

  const routes = [
    ['GET', /^\/api\/ping$/, () => ({ app: 'find-my-job' })],
    ['GET', /^\/api\/state$/, () => ({ settings: settings(), rules: rulesInfo(), cv: state.cv, search: state.search, jobs: state.jobs })],
    ['POST', /^\/api\/key$/, async ({ body }) => {
      const apiKey = str(body.apiKey, 300).trim() || config.apiKey;
      if (!/^[\x21-\x7e]+$/.test(apiKey)) throw new UserError('Paste your API key. It starts with nvapi-.');
      await checkKey({ ...nim(), apiKey });
      config.apiKey = apiKey; store.saveConfig();
      return settings();
    }],
    ['DELETE', /^\/api\/key$/, () => { config.apiKey = ''; store.saveConfig(); return settings(); }],
    ['DELETE', /^\/api\/all$/, () => { store.clearAll(); pending = null; return { ok: true }; }],
    ['POST', /^\/api\/rules\/check$/, () => once('rules', async () => {
      const latest = await fetchRules(rulesUrl);
      if (latest.hash === rules.hash) { pending = null; return { upToDate: true, version: latest.version }; }
      let summary = null, summaryError = '';
      try { summary = await explainRules(nim(), { ...rules }, latest); }
      catch (e) {
        if (!(e instanceof UserError)) throw e;
        summaryError = e.message;
      }
      pending = latest;
      return { upToDate: false, id: latest.hash, version: latest.version, summary, summaryError };
    })],
    ['POST', /^\/api\/rules\/apply$/, ({ body }) => {
      // apply exactly what was shown, not whatever is online now
      if (!pending || pending.hash !== body.id) throw new UserError('Check for updates again first.', 409);
      Object.assign(rules, pending, { appliedAt: new Date().toISOString() });
      pending = null; store.saveRules(); return { rules: rulesInfo() };
    }],
    ['DELETE', /^\/api\/rules$/, () => { store.resetRules(); pending = null; return { rules: rulesInfo() }; }],
    ['PUT', /^\/api\/search$/, ({ body }) => {
      const s = state.search;
      if (Array.isArray(body.kws) && body.kws.length) s.kws = body.kws.slice(0, 20).map(k => str(k, 100));
      if ('location' in body) s.location = str(body.location, 100);
      for (const k of ['remote', 'hybrid', 'onsite', 'mid', 'senior']) if (k in body) s[k] = !!body[k];
      store.saveState(); return s;
    }],
    ['POST', /^\/api\/cv\/read$/, async ({ raw, query }) => {
      const name = (query.get('name') || '').toLowerCase();
      let text;
      try {
        if (name.endsWith('.docx')) text = readDocx(raw);
        else if (name.endsWith('.pdf')) text = await readPdf(raw);
        else throw new UserError('Choose a Word (.docx) or PDF file. Old .doc files need to be saved as .docx first.');
      } catch (e) {
        if (e instanceof UserError) throw e;
        console.warn('CV read failed:', e.message);
        throw new UserError('That file could not be read. Check it opens normally and has no password, or paste the text instead.');
      }
      if (!text) throw new UserError('No text was found. A scanned picture of a CV cannot be read: paste the text instead.');
      return { text: text.slice(0, 40000) };
    }],
    ['POST', /^\/api\/cv\/convert$/, async ({ body }) => {
      const text = redact(str(body.text, 40000)).text.trim();
      if (!text) throw new UserError('Add your CV text first.');
      return once('convert', async () => ({ md: await convertCv(nim(), text) }));
    }],
    ['PUT', /^\/api\/cv$/, ({ body }) => {
      const md = str(body.md, 60000);
      if (!md.trim()) throw new UserError('The CV is empty.');
      state.cv = { md }; store.saveState(); return state.cv;
    }],
    ['POST', /^\/api\/jobs$/, ({ body }) => {
      const job = applyJob({ id: state.nextId, title: '', company: '', link: '', jd: '', status: 'Interested', result: null, docs: null }, body);
      state.nextId++; state.jobs.unshift(job); store.saveState(); return job;
    }],
    ['PUT', /^\/api\/jobs\/(\d+)$/, ({ body, id }) => { const job = applyJob(findJob(id), body); store.saveState(); return job; }],
    ['DELETE', /^\/api\/jobs\/(\d+)$/, ({ id }) => {
      const job = findJob(id);
      state.jobs.splice(state.jobs.indexOf(job), 1); store.saveState(); return { ok: true };
    }],
    ['POST', /^\/api\/jobs\/(\d+)\/read-jd$/, async ({ id }) => {
      const job = findJob(id);
      if (!job.link) throw new UserError('This job has no link.');
      const text = await readJobPage(job.link, { allowPrivate: allowPrivatePages });
      applyJob(job, { jd: text }); store.saveState(); return job;
    }],
    ['POST', /^\/api\/jobs\/(\d+)\/score$/, async ({ id }) => {
      const job = findJob(id);
      needCv(); needJd(job);
      return once(`score${job.id}`, async () => {
        const asked = JSON.stringify([job.title, job.company, job.jd]);
        const result = await scoreJob(nim(), redact(state.cv.md).text, { ...job }, rules.scoring);
        if (asked !== JSON.stringify([job.title, job.company, job.jd])) throw new UserError('The job changed while scoring. Score it again.', 409);
        job.result = result; store.saveState(); return findJob(job.id);
      });
    }],
    ['POST', /^\/api\/jobs\/(\d+)\/documents$/, async ({ id }) => {
      const job = findJob(id);
      needCv(); needJd(job);
      return once(`docs${job.id}`, async () => {
        const docs = await writeDocuments(nim(), redact(state.cv.md).text, { ...job }, rules.writing);
        job.docs = docs; store.saveState(); return findJob(job.id);
      });
    }],
    // application questions ("questions") and interview preparation ("prep")
    ['POST', /^\/api\/jobs\/(\d+)\/(questions|prep)$/, ({ id, params: [, kind] }) => {
      const item = addItem(findJob(id), kind); store.saveState(); return item;
    }],
    ['PUT', /^\/api\/jobs\/(\d+)\/(questions|prep)\/(\d+)$/, ({ body, id, params: [, kind, itemId] }) => {
      const item = applyItem(findItem(findJob(id), kind, itemId), kind, body); store.saveState(); return item;
    }],
    ['DELETE', /^\/api\/jobs\/(\d+)\/(questions|prep)\/(\d+)$/, ({ id, params: [, kind, itemId] }) => {
      const job = findJob(id), item = findItem(job, kind, itemId);
      job[kind].splice(job[kind].indexOf(item), 1); store.saveState(); return { ok: true };
    }],
    ['POST', /^\/api\/jobs\/(\d+)\/(questions|prep)\/(\d+)\/suggest$/, ({ id, params: [, kind, itemId] }) => suggest(id, kind, itemId)],
    ['POST', /^\/api\/jobs\/(\d+)\/prep\/(\d+)\/question$/, ({ id, params: [, itemId] }) => newQuestion(id, itemId)],
    ['POST', /^\/api\/export$/, ({ body }) => {
      const text = str(body.text, 60000);
      if (!text.trim()) throw new UserError('There is nothing to download.');
      const pdf = body.format === 'pdf' ? writePdf(text) : null;
      return {
        file: pdf ? pdf.buffer : writeDocx(text),
        type: pdf ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        replaced: pdf?.replaced ?? 0,
      };
    }],
  ];

  function readBody(req, limit) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      req.on('data', c => {
        size += c.length;
        if (size <= limit) chunks.push(c);
      });
      req.on('end', () => (size > limit ? reject(new UserError('That is too large (10 MB limit for files).', 413)) : resolve(Buffer.concat(chunks))));
      req.on('error', reject);
    });
  }

  return http.createServer(async (req, res) => {
    const headers = {
      'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; frame-ancestors 'none'; base-uri 'none'",
    };
    const send = (status, type, body, extra = {}) => { res.writeHead(status, { ...headers, 'Content-Type': type, ...extra }); res.end(body); };
    const json = (status, value) => send(status, 'application/json; charset=utf-8', JSON.stringify(value));
    try {
      // Only accept requests addressed to this computer, so other websites cannot reach the app
      const port = req.socket.localPort;
      const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
      if (!hosts.includes(req.headers.host)) return json(403, { error: 'Not allowed.' });
      const url = new URL(req.url, 'http://localhost');

      if (req.method === 'GET' && Object.hasOwn(FILES, url.pathname)) {
        const [file, type] = FILES[url.pathname];
        return send(200, type, fs.readFileSync(path.join(ROOT, 'public', file)));
      }
      let match;
      const route = routes.find(([m, re]) => m === req.method && (match = url.pathname.match(re)));
      if (!route) return json(404, { error: 'Not found.' });
      if (req.method !== 'GET') {
        const origin = req.headers.origin;
        if (req.headers['x-find-my-job'] !== '1' || (origin && !hosts.some(h => origin === `http://${h}`))) return json(403, { error: 'Not allowed.' });
      }
      const isUpload = url.pathname === '/api/cv/read';
      const raw = req.method === 'GET' ? Buffer.alloc(0) : await readBody(req, isUpload ? MAX_UPLOAD : MAX_JSON);
      let body = {};
      if (!isUpload && raw.length) {
        try { body = JSON.parse(raw.toString('utf8')) ?? {}; } catch { throw new UserError('The request could not be read.'); }
        if (typeof body !== 'object') body = {};
      }
      const out = await route[2]({ body, raw, query: url.searchParams, id: match[1], params: match.slice(1) });
      if (out.file) return send(200, out.type, out.file, { 'X-Replaced-Characters': String(out.replaced) });
      return json(200, out);
    } catch (e) {
      if (e instanceof UserError) return json(e.status, { error: e.message });
      console.error(e);
      return json(500, { error: 'Something went wrong in the app. Check the window the app runs in for details.' });
    }
  });
}

function openBrowser(url) {
  if (process.env.NO_OPEN) return;
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}

async function start() {
  if (Number(process.versions.node.split('.')[0]) < 24) console.warn(`You have Node.js ${process.versions.node}. Install version 24 or newer from https://nodejs.org, or PDF reading may not work.`);
  const server = createApp({ dataDir: process.env.DATA_DIR || undefined, baseUrl: process.env.NIM_BASE_URL || undefined, rulesUrl: process.env.RULES_BASE_URL || undefined });
  const first = Number(process.env.PORT) || 4823;
  for (let port = first; port < first + 10; port++) {
    const ok = await new Promise(resolve => {
      const fail = () => resolve(false);
      server.once('error', fail);
      server.listen(port, '127.0.0.1', () => { server.off('error', fail); resolve(true); });
    });
    const url = `http://127.0.0.1:${port}`;
    if (ok) {
      console.log(`find-my-job is running at ${url}\nKeep this window open. Close it to stop the app.`);
      return openBrowser(url);
    }
    // already running? just open it, so two copies never write the same data
    const running = await fetch(`${url}/api/ping`, { signal: AbortSignal.timeout(1500) }).then(r => r.json()).catch(() => null);
    if (running?.app === 'find-my-job') {
      console.log(`find-my-job is already running at ${url}`);
      return openBrowser(url);
    }
  }
  console.error('Could not find a free port. Close other programs and try again.');
  process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) start();
