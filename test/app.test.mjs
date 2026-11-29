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
import { parseScore } from '../lib/ai.mjs';
import { isBlockedSite, isPrivateAddress, robotsAllows, htmlToText, readJobPage } from '../lib/jobpage.mjs';

const listen = s => new Promise(r => s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${s.address().port}`)));
const sent = [];
let nvidia, pages, app, base, pagesUrl, dir;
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
      const content = system.includes('one JSON object') ? JSON.stringify(SCORE)
        : system.includes('cover letter') ? '[Your name]\n\nDear Hiring Manager,\nHello.'
        : system.includes('tailored') ? '[Your name]\n## Profile\n- Point' : '## Profile\nConsultant';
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
  const nimUrl = await listen(nvidia);
  pagesUrl = await listen(pages);
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fmj-'));
  app = createApp({ dataDir: dir, baseUrl: nimUrl, allowPrivatePages: true });
  base = await listen(app);
});
after(() => { for (const s of [nvidia, pages, app]) { s.close(); s.closeAllConnections(); } fs.rmSync(dir, { recursive: true, force: true }); });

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
  const disk = fs.readdirSync(dir).map(f => fs.readFileSync(path.join(dir, f), 'utf8')).join('');
  assert.doesNotMatch(disk, /PRIVATE|secret777|Leeds/);
  assert.ok((await call('POST', '/api/jobs', { title: 'after' })).body.id > old.id);
});
