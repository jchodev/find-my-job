// Run with: npm test. A fake NVIDIA server is used, so no key or internet is needed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server.mjs';
import { redact } from '../public/redact.js';
import { readDocx, writeDocx } from '../lib/docx.mjs';
import { writePdf } from '../lib/pdf.mjs';
import { parseScore, parseSummary, readLimit } from '../lib/ai.mjs';
import { checkLength, countWords } from '../public/words.js';
import { section, changedLines } from '../lib/rules.mjs';
import { isBlockedSite, isPrivateAddress, robotsAllows, htmlToText, readJobPage } from '../lib/jobpage.mjs';

const listen = s => new Promise(r => s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${s.address().port}`)));
const sent = [];
let nvidia, pages, github, app, base, pagesUrl, dir;
const replies = [];   // next answers for application questions and interview preparation
const upstream = { version: '1.0.0', scoring: 'SCORING-ONE ', writing: 'WRITING-ONE ', broken: false, down: false, summaryFails: false };
const SCORE = { score: 4, reason: 'Good fit.', matches: ['EIA'], gaps: ['CEnv'], advice: ['Add detail'] };

before(async () => {
  nvidia = http.createServer((req, res) => {
    let raw = '';
    req.on('data', c => (raw += c));
    req.on('end', () => {
      const body = JSON.parse(raw);
      sent.push({ auth: req.headers.authorization, body });
      if (req.headers.authorization === 'Bearer nvapi-bad') { res.writeHead(401); return res.end('no'); }
      const system = body.messages[0].content;
      const queued = /application form|interview/.test(system.split('Extra guidance')[0]) && replies.length ? replies.shift() : null;
      const content = queued ? JSON.stringify(queued)
        : system.includes('You explain changes') ? (upstream.summaryFails ? 'not json' : JSON.stringify({ en: ['Salary counts less'], zh: ['薪金比重低咗'] }))
        : system.includes('one JSON object') ? JSON.stringify(SCORE)
        : system.includes('Write a cover letter') ? '[Your name]\n\nDear Hiring Manager,\nHello.'
        : system.includes('tailored to the job') ? '[Your name]\n## Profile\n- Point' : '## Profile\nConsultant';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] }));
    });
  });
  pages = http.createServer((req, res) => {
    if (req.url === '/robots.txt') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('User-agent: *\nDisallow: /private'); }
    if (req.url === '/away') { res.writeHead(302, { Location: 'https://www.linkedin.com/jobs/view/1' }); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(`<html><body><nav>menu</nav><h1>Environmental Advisor</h1><ul><li>${'Advise clients on permits. '.repeat(12)}</li></ul><script>x()</script></body></html>`);
  });
  github = http.createServer((req, res) => {
    if (upstream.down) { res.writeHead(503); return res.end(); }
    const part = text => text.repeat(30);
    const files = {
      '/VERSION': `${upstream.version} # x-release-please-version\n`,
      '/modes/_shared.md': `# Context\nNOT-WANTED\n## ${upstream.broken ? 'Renamed' : 'Scoring System'}\n\n${part(upstream.scoring)}\n### Detail\nmore\n## Next\nNOT-WANTED\n`,
      '/modes/_writing.md': `## Style\n\`\`\`\n## Professional Writing & ATS Compatibility\nNOT-WANTED example\n\`\`\`\n---\n## Professional Writing & ATS Compatibility\n${part(upstream.writing)}\n`,
    };
    res.writeHead(files[req.url] ? 200 : 404); res.end(files[req.url]);
  });
  const nimUrl = await listen(nvidia);
  const rulesUrl = await listen(github);
  pagesUrl = await listen(pages);
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fmj-'));
  app = createApp({ dataDir: dir, baseUrl: nimUrl, rulesUrl, allowPrivatePages: true });
  base = await listen(app);
});
after(() => { for (const s of [nvidia, pages, github, app]) { s.close(); s.closeAllConnections(); } fs.rmSync(dir, { recursive: true, force: true }); });

async function call(method, url, body, headers = {}) {
  const res = await fetch(base + url, { method, headers: { 'X-Find-My-Job': '1', ...headers }, body: body === undefined || Buffer.isBuffer(body) ? body : JSON.stringify(body) });
  const type = res.headers.get('content-type');
  return { status: res.status, headers: res.headers, body: type?.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
}

test('removes contact details but keeps dates and standards', () => {
  for (const bad of ['a.b@example.co.uk', '07700 900123', '07700-900123', '(020) 7946 0958', '+44 (0)7700 900123', '+44 20 7946 0958', 'SW1A 1AA', 'linkedin.com/in/someone']) {
    assert.equal(redact(`x ${bad} y`).n, 1, bad);
  }
  for (const keep of ['2019 - 2023', '01/2019 - 03/2023', 'ISO 14001:2015', 'budget of 2,000,000']) assert.equal(redact(keep).n, 0, keep);
});

test('Word files can be written and read back', () => {
  const text = readDocx(writeDocx('# Title\n\nHello **bold** & <tags> £5\n- one'));
  assert.equal(text, 'Title\n\nHello bold & <tags> £5\n- one');
  assert.throws(() => readDocx(Buffer.from('not a zip')));
});

test('PDF writer makes pages and counts characters it cannot show', () => {
  const { buffer, replaced } = writePdf(`## Head\n${'long line '.repeat(2000)}\n中文`);
  assert.ok(buffer.toString('latin1').startsWith('%PDF-1.4'));
  assert.ok(Number(buffer.toString('latin1').match(/\/Count (\d+)/)[1]) > 1);
  assert.equal(replaced, 2);
});

test('score answers are checked', () => {
  assert.equal(parseScore('```json\n{"score":"3","reason":"ok"}\n```').score, 3);
  for (const bad of ['no json', '{"score":9,"reason":"x"}', '{"score":3}', '{bad}']) assert.equal(parseScore(bad), null);
});

test('job page safety rules', async () => {
  for (const u of ['https://uk.linkedin.com/jobs/view/1', 'https://uk.indeed.com/viewjob', 'https://www.indeed.co.uk/x', 'https://www.glassdoor.co.uk/x', 'https://lnkd.in/a']) assert.ok(isBlockedSite(u), u);
  assert.ok(!isBlockedSite('https://careers.example.com'));
  for (const ip of ['127.0.0.1', '10.1.1.1', '192.168.1.1', '169.254.169.254', '::1', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1']) assert.ok(isPrivateAddress(ip), ip);
  assert.ok(!isPrivateAddress('93.184.216.34'));
  assert.ok(!robotsAllows('User-agent: *\nDisallow: /jobs/', '/jobs/1'));
  assert.ok(robotsAllows('User-agent: *\nDisallow: /\nAllow: /jobs/', '/jobs/1'));
  assert.ok(robotsAllows('User-agent: OtherBot\nDisallow: /', '/jobs/1'));
  assert.equal(htmlToText('<script type="application/ld+json">{"@type":"JobPosting","description":"&lt;p&gt;Do work&lt;/p&gt;"}</script>'), 'Do work');
  for (const url of ['http://127.0.0.1:1/', 'http://localhost:1/', 'http://[::1]/', 'file:///etc/passwd']) await assert.rejects(readJobPage(url), url);
});

test('other websites cannot use the app', async () => {
  assert.equal((await fetch(base + '/api/jobs', { method: 'POST', body: '{}' })).status, 403);
  assert.equal((await call('POST', '/api/jobs', { title: 'x' }, { Origin: 'https://evil.example' })).status, 403);
  const status = await new Promise(r => http.get(base + '/api/state', { headers: { Host: 'evil.example' } }, res => { res.resume(); r(res.statusCode); }));
  assert.equal(status, 403);
  for (const url of ['/../data/config.json', '/%2e%2e/server.mjs', '/server.mjs']) assert.equal((await call('GET', url)).status, 404, url);
});

test('whole flow', async () => {
  assert.equal((await call('POST', '/api/key', { apiKey: 'nvapi-bad' })).status, 502);
  assert.equal((await call('GET', '/api/state')).body.settings.hasKey, false);
  assert.equal((await call('POST', '/api/key', { apiKey: 'nvapi-good1234' })).body.keyEnd, '1234');
  const check = sent.at(-1).body;
  assert.equal(check.model, 'nvidia/nemotron-3.5-super-vl-120b-a12b');
  assert.equal(check.stream, false);
  assert.ok(!JSON.stringify((await call('GET', '/api/state')).body).includes('nvapi-good'));

  const docx = writeDocx('Profile\nCall 07700 900123 or me@example.com');
  const read = await call('POST', '/api/cv/read?name=cv.docx', docx);
  assert.match(read.body.text, /Profile/);
  await call('POST', '/api/cv/convert', { text: read.body.text });
  assert.ok(!JSON.stringify(sent.at(-1).body).match(/07700|me@example/));
  assert.equal((await call('POST', '/api/cv/read?name=cv.doc', docx)).status, 400);
  assert.equal((await call('POST', '/api/cv/read?name=cv.docx', Buffer.from('junk'))).status, 400);

  const job = (await call('POST', '/api/jobs', { title: 'Advisor', link: `${pagesUrl}/job` })).body;
  assert.equal((await call('POST', `/api/jobs/${job.id}/score`, {})).status, 400); // no CV yet
  await call('PUT', '/api/cv', { md: '## Profile\nme@example.com' });
  assert.match((await call('POST', `/api/jobs/${job.id}/read-jd`, {})).body.jd, /Advise clients/);
  const scored = await call('POST', `/api/jobs/${job.id}/score`, {});
  assert.deepEqual(scored.body.result, SCORE);
  assert.ok(!JSON.stringify(sent.at(-1).body).includes('me@example'));
  const docs = (await call('POST', `/api/jobs/${job.id}/documents`, {})).body.docs;
  assert.match(docs.letter, /Dear Hiring Manager/);
  assert.match(docs.cv, /Profile/);

  // moving the card keeps the score; changing the job text removes it
  assert.equal((await call('PUT', `/api/jobs/${job.id}`, { status: 'Applied' })).body.result.score, 4);
  assert.equal((await call('PUT', `/api/jobs/${job.id}`, { jd: 'new' })).body.result, null);
  assert.equal((await call('PUT', `/api/jobs/${job.id}`, { status: 'Nope' })).status, 400);
  assert.equal((await call('POST', '/api/jobs', { title: 'x', link: 'javascript:alert(1)' })).status, 400);

  for (const [link, words] of [[`${pagesUrl}/private`, /asks programs not to/], [`${pagesUrl}/away`, /not read automatically/]]) {
    const j = (await call('POST', '/api/jobs', { title: 't', link })).body;
    assert.match((await call('POST', `/api/jobs/${j.id}/read-jd`, {})).body.error, words);
  }

  const pdf = await call('POST', '/api/export', { format: 'pdf', text: docs.cv });
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.match(readDocx((await call('POST', '/api/export', { format: 'docx', text: docs.cv })).body), /Point/);
  assert.equal((await call('POST', '/api/jobs', Buffer.alloc(2 * 1024 * 1024, 32))).status, 413);

  // data is still there after a restart
  const again = createApp({ dataDir: dir });
  const url = await listen(again);
  const state = await (await fetch(url + '/api/state')).json();
  assert.ok(state.jobs.length >= 3 && state.settings.hasKey);
  again.close(); again.closeAllConnections();
  assert.equal((await call('DELETE', `/api/jobs/${job.id}`)).body.ok, true);
});

test('job titles can be added and removed', async () => {
  const titles = ['Environmental Consultant', 'Environmental Advisor', 'Ecologist', ''];
  await call('PUT', '/api/search', { kws: titles });
  assert.deepEqual((await call('GET', '/api/state')).body.search.kws, titles);
  await call('PUT', '/api/search', { kws: ['Ecologist'] });
  assert.deepEqual((await call('GET', '/api/state')).body.search.kws, ['Ecologist']);
  await call('PUT', '/api/search', { kws: [] });
  await call('PUT', '/api/search', { kws: Array(50).fill('x'.repeat(300)) });
  const kws = (await call('GET', '/api/state')).body.search.kws;
  assert.deepEqual([kws.length, kws[0].length], [20, 100]);
});

test('rule sections and summaries are read carefully', () => {
  assert.equal(section('## A\nshort', '## A'), null);
  assert.equal(section('## B\n' + 'x'.repeat(300), '## A'), null);
  assert.deepEqual(changedLines('a\nb', 'a\nc'), { added: 'c', removed: 'b' });
  assert.equal(parseSummary('{"en":["a"],"zh":[]}'), null);
  assert.deepEqual(parseSummary('```json\n{"en":["a"],"zh":["乙"]}\n```'), { en: ['a'], zh: ['乙'] });
});

test('rules from career-ops can be checked, applied and reset', async () => {
  const builtin = JSON.parse(fs.readFileSync(new URL('../lib/career-ops-rules.json', import.meta.url), 'utf8'));
  await call('POST', '/api/key', { apiKey: 'nvapi-rules1' });
  await call('PUT', '/api/cv', { md: 'CV-NOT-FOR-RULES' });
  const job = (await call('POST', '/api/jobs', { title: 'Advisor', jd: 'work' })).body;
  const system = async () => { await call('POST', `/api/jobs/${job.id}/score`, {}); return sent.at(-1).body.messages[0].content; };
  const own = builtin.scoring.split('\n').find(l => l.length > 40);
  const usesBuiltin = async () => { const s = await system(); assert.ok(s.includes(own)); assert.doesNotMatch(s, /SCORING-/); };
  assert.equal(builtin.version, '1.40.0');
  assert.deepEqual((await call('GET', '/api/state')).body.rules, { version: '1.40.0', appliedAt: '' });
  await usesBuiltin();

  assert.equal((await fetch(base + '/api/rules/check', { method: 'POST' })).status, 403);
  assert.equal((await call('POST', '/api/rules/apply', { id: 'nothing' })).status, 409);
  const first = (await call('POST', '/api/rules/check', {})).body;
  assert.deepEqual([first.upToDate, first.version, first.summary.zh[0]], [false, '1.0.0', '薪金比重低咗']);
  const asked = JSON.stringify(sent.at(-1).body);
  assert.match(asked, /SCORING-ONE/);
  assert.doesNotMatch(asked, /CV-NOT-FOR-RULES|NOT-WANTED/);
  await usesBuiltin();   // nothing changes before "Update"

  assert.equal((await call('POST', '/api/rules/apply', { id: first.id })).body.rules.version, '1.0.0');
  assert.match(await system(), /<guidance>[\s\S]*SCORING-ONE/);
  await call('POST', `/api/jobs/${job.id}/documents`, {});
  for (const m of sent.slice(-2)) { assert.match(m.body.messages[0].content, /WRITING-ONE/); assert.doesNotMatch(m.body.messages[0].content, /SCORING-ONE/); }
  assert.deepEqual((await call('POST', '/api/rules/check', {})).body, { upToDate: true, version: '1.0.0' });

  // a newer version, while the AI cannot explain it
  Object.assign(upstream, { version: '1.1.0', scoring: 'SCORING-TWO ', summaryFails: true });
  const second = (await call('POST', '/api/rules/check', {})).body;
  assert.deepEqual([second.upToDate, second.summary, !!second.summaryError], [false, null, true]);
  upstream.summaryFails = false;
  await call('POST', '/api/rules/check', {});
  assert.match(sent.at(-1).body.messages[1].content, /<removed_lines>\n(.*\n)*.*SCORING-ONE[\s\S]*<added_lines>[\s\S]*SCORING-TWO/);

  // problems at career-ops leave the current rules alone
  for (const problem of ['broken', 'down']) {
    upstream[problem] = true;
    assert.equal((await call('POST', '/api/rules/check', {})).status, 502, problem);
    upstream[problem] = false;
    assert.match(await system(), /SCORING-ONE/);
  }
  assert.deepEqual((await call('DELETE', '/api/rules')).body.rules, { version: '1.40.0', appliedAt: '' });
  await usesBuiltin();
  assert.ok(!fs.existsSync(path.join(dir, 'rules.json')));
  const again = (await call('POST', '/api/rules/check', {})).body;
  await call('POST', '/api/rules/apply', { id: again.id });
  assert.ok(fs.existsSync(path.join(dir, 'rules.json')));   // "clear all" below must remove it
});

test('lengths are counted the same way everywhere', () => {
  assert.equal(countWords('- I led 3 surveys, on-time.\n\n— '), 5);
  assert.deepEqual(checkLength('one two three', { min: 4 }), { count: 3, unit: 'words', wanted: 'at least 4', ok: false });
  assert.equal(checkLength(' abcd ', { max: 4, unit: 'characters' }).ok, true);
  assert.equal(checkLength('a b', null).ok, true);
  assert.deepEqual(readLimit({ max: 500 }), { min: null, max: 500, unit: 'words' });
  assert.equal(readLimit({ min: 9, max: 2 }), null);
  assert.equal(readLimit({ min: '300', max: -1 }), null);
});

test('application questions get answers that fit the length', async () => {
  await call('POST', '/api/key', { apiKey: 'nvapi-ask1' });
  await call('PUT', '/api/cv', { md: 'CV-FACTS jane@example.com' });
  const job = (await call('POST', '/api/jobs', { title: 'Advisor', jd: 'JD-TEXT' })).body;
  const url = `/api/jobs/${job.id}/questions`;
  const item = (await call('POST', url, {})).body;
  assert.deepEqual([item.q, item.setLimit, item.max], ['', false, 150]);
  assert.equal((await call('POST', `${url}/${item.id}/suggest`, {})).status, 400);   // no question yet
  await call('PUT', `${url}/${item.id}`, { q: 'Why us? Use at most 5 words.' });

  // the limit written in the question: too long once, then rewritten
  replies.push({ answer: 'one two three four five six seven', max: 5 }, { answer: 'one two three', max: 5 });
  let before = sent.length;
  let out = (await call('POST', `${url}/${item.id}/suggest`, {})).body;
  assert.deepEqual([out.answer, out.limit], ['one two three', { min: null, max: 5, unit: 'words' }]);
  assert.equal(sent.length - before, 2);
  assert.match(sent.at(-1).body.messages.at(-1).content, /is 7 words\. It must be max 5 words/);
  const first = JSON.stringify(sent[before].body);
  assert.match(first, /CV-FACTS[\s\S]*JD-TEXT[\s\S]*Why us/);
  assert.doesNotMatch(first, /jane@example\.com/);

  // boxes set by the user replace the question's own limit
  await call('PUT', `${url}/${item.id}`, { setLimit: true, min: 8, max: 3 });
  assert.equal((await call('POST', `${url}/${item.id}/suggest`, {})).status, 400);
  await call('PUT', `${url}/${item.id}`, { min: 2, max: 10 });
  replies.push({ answer: 'a b c d', max: 5 });
  before = sent.length;
  out = (await call('POST', `${url}/${item.id}/suggest`, {})).body;
  assert.deepEqual([out.answer, out.limit, sent.length - before], ['a b c d', null, 1]);
  assert.match(sent.at(-1).body.messages[0].content, /Length: 2 to 10 words/);

  // personal questions are left to the user, and typed text is kept
  await call('PUT', `${url}/${item.id}`, { q: 'Do you need visa sponsorship?', answer: 'MY OWN WORDS' });
  before = sent.length;
  out = (await call('POST', `${url}/${item.id}/suggest`, {})).body;
  assert.deepEqual([out.personal, out.answer, sent.length - before], [true, 'MY OWN WORDS', 0]);
  await call('PUT', `${url}/${item.id}`, { q: 'How much do you want to earn?' });
  replies.push({ personal: true, answer: '' });
  out = (await call('POST', `${url}/${item.id}/suggest`, {})).body;
  assert.deepEqual([out.personal, out.answer], [true, 'MY OWN WORDS']);

  // a failed answer keeps the old one
  await call('PUT', `${url}/${item.id}`, { q: 'Tell us more.' });
  replies.push({ nonsense: 1 }, { nonsense: 2 });
  assert.equal((await call('POST', `${url}/${item.id}/suggest`, {})).status, 502);
  let saved = (await call('GET', '/api/state')).body.jobs.find(j => j.id === job.id);
  assert.equal(saved.questions[0].answer, 'MY OWN WORDS');

  // editing the job keeps the questions
  await call('PUT', `/api/jobs/${job.id}`, { title: 'Senior Advisor' });
  saved = (await call('GET', '/api/state')).body.jobs.find(j => j.id === job.id);
  assert.equal(saved.questions.length, 1);
  assert.equal((await call('DELETE', `${url}/${item.id}`)).status, 200);
  assert.equal((await call('PUT', `${url}/${item.id}`, { q: 'x' })).status, 404);
  for (let i = 0; i < 30; i++) await call('POST', url, {});
  assert.equal((await call('POST', url, {})).status, 400);
});

test('interview preparation writes one question at a time and STAR outlines', async () => {
  await call('POST', '/api/key', { apiKey: 'nvapi-prep1' });
  await call('PUT', '/api/cv', { md: 'CV-FACTS' });
  const job = (await call('POST', '/api/jobs', { title: 'Advisor' })).body;
  const url = `/api/jobs/${job.id}/prep`;
  const one = (await call('POST', url, {})).body, two = (await call('POST', url, {})).body, three = (await call('POST', url, {})).body;
  assert.equal(one.ai, false);
  assert.equal((await call('POST', `${url}/${one.id}/question`, {})).status, 400);   // no JD
  await call('PUT', `/api/jobs/${job.id}`, { jd: 'JD-TEXT' });
  const ask = id => call('POST', `${url}/${id}/question`, {});
  const asked = () => sent.at(-1).body.messages[1].content;

  replies.push({ question: 'Why do you want this job?' });
  let out = (await ask(one.id)).body;
  assert.deepEqual([out.q, out.answer, out.ai], ['Why do you want this job?', '', true]);
  assert.match(asked(), /<already_listed>\n\n<\/already_listed>/);

  // the other questions are sent (typed ones too), never the answers
  await call('PUT', `${url}/${two.id}`, { q: 'How big is your team?', answer: 'MY-ANSWER' });
  replies.push({ question: 'Describe a survey.' });
  assert.equal((await ask(three.id)).body.q, 'Describe a survey.');
  assert.match(asked(), /Why do you want this job\?\nHow big is your team\?\n<\/already_listed>/);
  assert.doesNotMatch(asked(), /MY-ANSWER/);

  // a repeat is asked again once; asking again for a box also avoids its own question
  replies.push({ question: 'how big is your team' }, { question: 'Tell me about a permit.' });
  const before = sent.length;
  assert.equal((await ask(three.id)).body.q, 'Tell me about a permit.');
  assert.equal(sent.length - before, 2);
  assert.match(sent[before].body.messages[1].content, /Describe a survey\./);

  // still a repeat: the old question and answer stay
  await call('PUT', `${url}/${three.id}`, { answer: 'KEEP' });
  replies.push({ question: 'Tell me about a permit.' }, { question: 'Why do you want this job?' });
  assert.equal((await ask(three.id)).status, 502);
  const get = async id => (await call('GET', '/api/state')).body.jobs.find(j => j.id === job.id).prep.find(i => i.id === id);
  assert.deepEqual([(await get(three.id)).q, (await get(three.id)).answer], ['Tell me about a permit.', 'KEEP']);

  // a new question removes the old answer; editing it makes it the user's own
  replies.push({ question: 'What would you do in week one?' });
  assert.deepEqual([(await ask(three.id)).body.answer, (await get(three.id)).ai], ['', true]);
  await call('PUT', `${url}/${three.id}`, { q: 'What would you do first?' });
  assert.equal((await get(three.id)).ai, false);

  replies.push({ situation: 'S1', task: 'T1', action: 'A1' }, { situation: 'S2', task: 'T2', action: 'A2', result: '[Add: result]' });
  const star = (await call('POST', `${url}/${one.id}/suggest`, {})).body;
  assert.equal(star.answer, 'Situation: S2\n\nTask: T2\n\nAction: A2\n\nResult: [Add: result]');
  await call('PUT', `${url}/${one.id}`, { answer: 'edited' });
  replies.push({ situation: 'S3', task: 'T3', action: 'A3', result: 'R3' });
  assert.match((await call('POST', `${url}/${one.id}/suggest`, {})).body.answer, /^Situation: S3/);   // select again replaces

  assert.equal((await call('POST', `/api/jobs/${job.id}/questions/1/question`, {})).status, 404);   // only here
  assert.equal((await call('POST', `/api/jobs/${job.id}/prep-questions`, {})).status, 404);
  assert.equal((await call('PUT', `/api/jobs/${job.id}/other/${one.id}`, {})).status, 404);
});

test('clear all removes the CV, jobs, settings and key', async () => {
  await call('POST', '/api/key', { apiKey: 'nvapi-secret777' });
  await call('PUT', '/api/cv', { md: 'PRIVATE-CV-TEXT' });
  await call('PUT', '/api/search', { location: 'Leeds' });
  const old = (await call('POST', '/api/jobs', { title: 'PRIVATE-JOB' })).body;
  fs.writeFileSync(path.join(dir, 'state.json.damaged-123'), 'PRIVATE-CV-TEXT');
  fs.writeFileSync(path.join(dir, 'config.json.tmp'), 'nvapi-secret777');
  assert.equal((await fetch(base + '/api/all', { method: 'DELETE' })).status, 403);
  assert.equal((await call('DELETE', '/api/all')).body.ok, true);
  const state = (await call('GET', '/api/state')).body;
  assert.deepEqual([state.settings.hasKey, state.cv.md, state.jobs, state.search.location], [false, '', [], 'London']);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['config.json', 'state.json']);
  assert.deepEqual(state.rules, { version: '1.40.0', appliedAt: '' });
  const disk = fs.readdirSync(dir).map(f => fs.readFileSync(path.join(dir, f), 'utf8')).join('');
  assert.doesNotMatch(disk, /PRIVATE|secret777|Leeds/);
  assert.ok((await call('POST', '/api/jobs', { title: 'after' })).body.id > old.id);
});
