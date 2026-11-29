import { redact } from '/redact.js';

const STATUSES = ['Interested','Applied','Interview','Offer','Rejected'];
const MAX_TITLES = 20;
const NEEDS_CV = ['search','add','score'];   // pages that stay locked until a CV is saved
const COLORS = ['#6b7f99','#2f6fd0','#c98a0b','#0f8a5f','#a5453c'];
const app = document.getElementById('app');

let data;                       // what the server has saved
const ui = {
  screen:'setup', jobId:null, editId:null, edit:null,
  draft:{title:'',company:'',link:'',jd:''},
  cvRaw:'', cvMd:'', tab:'cv', confirmDel:null, confirmClear:false, key:'',
  busy:new Set(), msg:{},
};

const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const findJob = id => data.jobs.find(j => j.id === id);
const webLink = u => /^https?:\/\//i.test(u.trim()) ? u.trim() : '';
const cvSaved = () => !!data.cv.md.trim();
function blocked(u){
  try { return /(^|\.)(linkedin\.com|lnkd\.in|indeed\.[a-z.]+|glassdoor\.[a-z.]+)$/i.test(new URL(u).hostname); }
  catch { return false; }
}

/* ---------- talking to the local server ---------- */
async function request(method, url, body, {raw = false, keepalive = false} = {}){
  let res;
  try {
    res = await fetch(url, {method, keepalive,
      headers: {'X-Find-My-Job':'1', 'Content-Type': raw ? 'application/octet-stream' : 'application/json'},
      body: body === undefined ? undefined : raw ? body : JSON.stringify(body)});
  } catch { throw new Error('The app is not running. Open it again with the start file.'); }
  return res;
}
async function api(method, url, body, opts){
  const res = await request(method, url, body, opts);
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out.error || 'Something went wrong.');
  return out;
}

/* Typing is saved shortly after you stop. Saves run in order. */
const pending = new Map();
let chain = Promise.resolve();
function runSave(name, keepalive){
  const item = pending.get(name);
  if (!item) return chain;
  clearTimeout(item.timer); pending.delete(name);
  const go = () => api('PUT', item.url, item.body(), {keepalive}).catch(e => showError(`Not saved: ${e.message}`));
  chain = keepalive ? go() : chain.then(go);
  return chain;
}
function saveSoon(name, url, body){
  clearTimeout(pending.get(name)?.timer);
  pending.set(name, {url, body, timer:setTimeout(() => runSave(name), 500)});
}
function flush(){ [...pending.keys()].forEach(n => runSave(n)); return chain; }
window.addEventListener('pagehide', () => [...pending.keys()].forEach(n => runSave(n, true)));

function showError(text){ ui.msg.top = text; render(); }

/* Runs a slow action: disables its button and shows any error next to it */
async function task(name, area, work){
  if (ui.busy.has(name)) return;
  ui.busy.add(name); delete ui.msg[area]; render();
  try { await work(); }
  catch (e) { ui.msg[area] = e.message; }
  finally { ui.busy.delete(name); render(); }
}

/* ---------- screens ---------- */
const field = (id, label, value, attr, extra='') =>
  `<div class="field"><label for="${id}">${label}</label><input id="${id}" ${attr} value="${esc(value)}" ${extra}></div>`;
const area = (id, label, value, attr, rows, extra='') =>
  `<div class="field"><label for="${id}">${label}</label><textarea id="${id}" ${attr} rows="${rows}" ${extra}>${esc(value)}</textarea></div>`;
const msg = k => `<p class="msg" role="status">${esc(ui.msg[k] || '')}</p>`;
const btn = (act, label, {busy = act, alt = false, working = 'Working…'} = {}) =>
  `<button class="btn ${alt?'alt':''}" data-act="${act}" ${ui.busy.has(busy)?'disabled':''}>${ui.busy.has(busy)?working:label}</button>`;

function setupScreen(){
  const s = data.settings;
  return `<section class="sheet"><h2>${s.hasKey ? 'API key settings' : 'Connect your NVIDIA API key'}</h2>
    <p>The AI features need your own key. NVIDIA offers it free for testing, with usage limits.</p>
    <h3>How to get a key</h3>
    <ol class="steps">
      <li>Open <a href="https://build.nvidia.com" target="_blank" rel="noopener">build.nvidia.com</a>.</li>
      <li>Sign in, or create a free NVIDIA account. You may be asked to verify your email or phone.</li>
      <li>Open your profile menu and choose <strong>API Keys</strong>.</li>
      <li>Choose <strong>Generate API Key</strong> and copy it straight away. It starts with <code>nvapi-</code>.</li>
      <li>Paste it below and select <strong>Check key</strong>.</li>
    </ol>
    <p><strong>Model:</strong> <code>${esc(s.model)}</code></p>
    <p class="note">When you use the AI features, your CV text and the job description are sent to NVIDIA. The key is saved in a file on this computer.</p>
    ${s.hasKey ? `<p>A key is saved. It ends in <strong>${esc(s.keyEnd)}</strong>.</p>` : ''}
    <form data-form="key" style="display:grid;gap:14px">
      ${field('key', s.hasKey?'New API key (leave empty to check the saved one)':'API key', ui.key, 'data-ui="key" type="password" autocomplete="off" spellcheck="false" placeholder="nvapi-…"')}
      <div class="row"><button class="btn" type="submit" ${ui.busy.has('key')?'disabled':''}>${ui.busy.has('key')?'Checking… this can take a minute':'Check key'}</button>
      ${s.hasKey ? '<button class="btn alt" type="button" data-act="removekey">Remove key</button>' : ''}</div>
    </form>${msg('key')}</section>`;
}

/* "Clear" in the left menu. It asks once before anything is deleted. */
function clearBox(){
  if (!ui.confirmClear) return '<button class="clear" data-act="askclear">Clear</button>';
  return `<div class="confirm" role="group" aria-label="Clear all data">
    <strong>Delete everything?</strong>
    <span>Your CV, API key and all jobs. This cannot be undone.</span>
    <div class="row">${btn('clearall','Yes',{working:'Deleting…'}).replace('class="btn ','class="btn danger ')}<button class="btn alt" data-act="cancelclear" ${ui.busy.has('clearall')?'disabled':''}>Cancel</button></div>
    ${ui.msg.clear ? `<span role="alert">${esc(ui.msg.clear)}</span>` : ''}</div>`;
}

function cvScreen(){
  const done = !!ui.cvMd;
  const same = done && ui.cvMd === data.cv.md;
  return `<section class="sheet"><h2>Your CV</h2>
    ${cvSaved() ? '' : '<p><strong>Save your CV to unlock Find Job and Add Job.</strong></p>'}
    <p class="note"><strong>Before you upload, remove your personal details</strong> from the CV: name, email, phone number, address and anything similar.</p>
    <div class="drop"><label for="file"><strong>Upload your CV (Word or PDF)</strong></label><input type="file" id="file" accept=".docx,.pdf" ${ui.busy.has('read')?'disabled':''}>
      <span class="hint">${ui.busy.has('read') ? 'Reading the file…' : 'The file is read on this computer.'}</span></div>
    ${msg('file')}
    ${done ? area('md','cv.md: check and edit',ui.cvMd,'data-ui="cvMd"',18)
      : area('raw','Check your CV text before it goes to the AI',ui.cvRaw,'data-ui="cvRaw"',16,'placeholder="Your CV text appears here. You can also paste it."')}
    <div class="row">${done
      ? `<button class="btn" data-act="savecv" ${same?'disabled':''}>${same?'CV saved':'Save CV'}</button>${same?'<button class="btn alt" data-go="search">Go to Find Job</button>':''}<button class="btn alt" data-act="newcv">Paste a different CV</button>`
      : btn('makemd','Create cv.md',{working:'Creating cv.md… this can take a minute'}) + (cvSaved()?'<button class="btn alt" data-act="showsaved">Show my saved CV</button>':'')}</div>
    ${msg('cv')}</section>`;
}

function links(kw){
  const s = data.search;
  const li = new URL('https://www.linkedin.com/jobs/search/');
  li.searchParams.set('keywords', kw);
  li.searchParams.set('location', s.location + ', United Kingdom');
  const wt = [s.onsite&&'1', s.remote&&'2', s.hybrid&&'3'].filter(Boolean);
  if (wt.length) li.searchParams.set('f_WT', wt.join(','));
  const level = s.mid ? '3,4' : s.senior ? '4' : '';
  if (level) li.searchParams.set('f_E', level);
  const ind = new URL('https://uk.indeed.com/jobs');
  ind.searchParams.set('q', (s.senior && !s.mid ? 'Senior ' : '') + kw);
  ind.searchParams.set('l', s.location);
  return {li:li.href, ind:ind.href};
}

function searchScreen(){
  const s = data.search;
  const box = (k,t) => `<label class="check"><input type="checkbox" data-check="${k}" ${s[k]?'checked':''}>${t}</label>`;
  return `<section class="sheet"><h2>Tracker</h2><div><button class="btn" data-add>Add job</button></div><div class="scroll"><div class="board">
    ${STATUSES.map((st,i)=>{const list=data.jobs.filter(j=>j.status===st);return `<div class="col" style="--c:${COLORS[i]}"><h3>${st}<span>${list.length}</span></h3>
      ${list.map(j=>`<article class="card"><button class="open" data-open="${j.id}">${esc(j.title)}</button>
        <span>${esc(j.company)}</span><span class="badge">${j.result?'Score '+j.result.score+' / 5':'Not scored'}</span>
        <select data-status="${j.id}" aria-label="Status for ${esc(j.title)}">${STATUSES.map(x=>`<option ${x===j.status?'selected':''}>${x}</option>`).join('')}</select>
        <div class="row"><button class="del" data-edit="${j.id}">Edit</button><button class="del" data-del="${j.id}">${ui.confirmDel===j.id?'Select again to delete':'Delete'}</button></div></article>`).join('') || '<p class="empty">No jobs here yet</p>'}
    </div>`}).join('')}
  </div></div></section>
  <section class="sheet"><h2>Find jobs</h2>
    <div class="titles" role="group" aria-labelledby="titles-label"><strong id="titles-label">Job titles</strong>
      ${s.kws.map((k,i)=>`<div class="line"><input id="kw${i}" data-kw="${i}" value="${esc(k)}" maxlength="100" aria-label="Job title ${i+1}" placeholder="Job title">
        ${s.kws.length > 1 ? `<button class="x" data-removekw="${i}" aria-label="Remove job title ${i+1}">✕</button>` : ''}</div>`).join('')}
      ${s.kws.length < MAX_TITLES ? '<div><button class="btn alt" data-act="addkw">Add job title</button></div>' : `<p class="hint">You can have up to ${MAX_TITLES} job titles.</p>`}
    </div>
    <div class="two">${field('loc','Location',s.location,'data-loc')}</div>
    <div class="row">${box('remote','Remote')}${box('hybrid','Hybrid')}${box('onsite','On-site')}${box('mid','Mid level')}${box('senior','Senior level')}</div>
    <div class="scroll"><table><thead><tr><th>Job title</th><th>Search on</th></tr></thead><tbody>
    ${s.kws.map((k,i)=>{const l=links(k);return `<tr data-row="${i}" ${k.trim()?'':'hidden'}><td><strong data-name="${i}">${esc(k)}</strong></td><td><div class="row">
      <a class="btn" data-link="li" data-i="${i}" href="${esc(l.li)}" target="_blank" rel="noopener noreferrer">Open LinkedIn</a>
      <a class="btn alt" data-link="ind" data-i="${i}" href="${esc(l.ind)}" target="_blank" rel="noopener noreferrer">Open Indeed</a></div></td></tr>`}).join('')}
    </tbody></table></div></section>`;
}

function addScreen(){
  const editing = ui.editId !== null;
  const d = editing ? ui.edit : ui.draft;
  return `<section class="sheet"><h2>${editing?'Edit job':'Add job'}</h2>
    <form data-form="job" novalidate style="display:grid;gap:14px">
      <div class="two">${field('d-title','Job title',d.title,'data-draft="title"')}${field('d-company','Company',d.company,'data-draft="company"')}${field('d-link','Job link',d.link,'data-draft="link"','type="url" placeholder="https://"')}</div>
      ${area('d-jd','Job description (JD)',d.jd,'data-draft="jd"',14,'placeholder="Paste the full job description. Needed for LinkedIn and Indeed jobs."')}
      <div class="row"><button class="btn" type="submit" ${ui.busy.has('job')?'disabled':''}>${editing?'Save changes':'Add job'}</button>${editing?'<button class="btn alt" type="button" data-go="search">Cancel</button>':''}</div>
    </form>${msg('job')}</section>`;
}

function scoreScreen(){
  const j = findJob(ui.jobId);
  if (!j) return searchScreen();
  const url = webLink(j.link);
  const canRead = !j.jd.trim() && url && !blocked(url);
  const how = j.jd.trim() ? 'Using the job description below. You can edit it.'
    : url && blocked(url) ? 'LinkedIn, Indeed and Glassdoor pages are not read automatically. Copy the job description from the page and paste it below.'
    : url ? 'No job description yet. Try reading it from the link, or paste it below.'
    : 'Paste the job description below.';
  const r = j.result, docs = j.docs;
  const list = (title, items) => items.length ? `<div><h3>${title}</h3><ul>${items.map(x=>`<li>${esc(x)}</li>`).join('')}</ul></div>` : '';
  const id = j.id;
  return `<div class="row"><button class="btn alt" data-go="search">Back to Find Job</button><button class="btn alt" data-edit="${id}">Edit job</button></div>
  <section class="sheet"><h2>Score this job</h2>
    <div><h3>${esc(j.title)}</h3><p>${esc(j.company)}</p>${url?`<a class="link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">Open job page</a>`:''}</div>
    <p class="note">${how}</p>
    ${canRead ? `<div>${btn('readjd','Read JD from link',{busy:'read'+id,alt:true,working:'Reading the page…'})}</div>` : ''}
    ${area('jd','Job description (JD)',j.jd,'data-jd',10)}
    <div class="row">${btn('score', r?'Score again':'Score against my CV',{busy:'score'+id,working:'Scoring… this can take a few minutes'})}</div>
    ${msg('score'+id)}
    ${r ? `<div class="result">
      <div class="row"><span class="big">${r.score} / 5</span><div class="meter" style="flex:1" aria-hidden="true">${[1,2,3,4,5].map(n=>`<i class="${n<=r.score?'on':''}"></i>`).join('')}</div></div>
      <div><h3>Why this score</h3><p>${esc(r.reason)}</p></div>
      ${list('What matches',r.matches)}${list('What is missing',r.gaps)}${list('Advice',r.advice)}
      <p class="hint">An AI wrote this and it can be wrong. Check it against the job description.</p>
      <div>${btn('docs', docs?'Create again (replaces your edits)':'Create CV and cover letter',{busy:'docs'+id,working:'Writing… this can take a few minutes'})}</div>
      ${msg('docs'+id)}
    </div>` : ''}</section>
  ${docs ? `<section class="sheet"><h2>Your documents</h2>
    <div class="tabs"><button data-tab="cv" aria-pressed="${ui.tab==='cv'}">CV</button><button data-tab="letter" aria-pressed="${ui.tab==='letter'}">Cover letter</button></div>
    ${area('doc',ui.tab==='cv'?'Tailored CV: check every line':'Cover letter: check every line',docs[ui.tab],'data-doc',22)}
    <p class="hint">Check that nothing is untrue. Type your name and contact details over the [brackets] before you download. Text you type here is not sent to the AI.</p>
    <div class="row">${btn('word','Download Word')}${btn('pdf','Download PDF',{alt:true})}</div>
    ${msg('file'+id)}</section>` : ''}`;
}

const ICONS = {
  cv:'<path d="M6 3h9l4 4v14H6zM9 12h7M9 16h7"/>',
  search:'<circle cx="10" cy="10" r="6"/><path d="m15 15 6 6"/>',
  add:'<path d="M12 5v14M5 12h14"/>',
  lock:'<path d="M6 11h12v9H6zM9 11V8a3 3 0 0 1 6 0v3"/>'
};
const icon = (k, size = 22, cls = '') =>
  `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">${ICONS[k]}</svg>`;
function render(){
  const solo = !data.settings.hasKey;
  if (solo) ui.screen = 'setup';
  if (!solo && !cvSaved() && NEEDS_CV.includes(ui.screen)) ui.screen = 'cv';
  const nav = (k,t) => {
    const locked = NEEDS_CV.includes(k) && !cvSaved();
    return `<button ${k==='add'?'data-add':`data-go="${k}"`} ${ui.screen===k?'aria-current="page"':''} ${locked?'disabled title="Save your CV first"':''}>${icon(k)}${t}${locked?icon('lock',16,'lock'):''}</button>`;
  };
  const body = {setup:setupScreen, cv:cvScreen, search:searchScreen, add:addScreen, score:scoreScreen}[ui.screen]();
  // keep the cursor where it was when the page is redrawn
  const at = document.activeElement, keep = at?.id && {id:at.id, start:at.selectionStart, end:at.selectionEnd, top:at.scrollTop};
  app.innerHTML = `<div class="shell ${solo?'solo':''}">
    ${solo ? '' : `<nav class="side"><h1>find-my-job</h1>${nav('cv','CV')}${nav('search','Find Job')}${nav('add','Add Job')}${clearBox()}<button class="small" data-go="setup">API key settings</button></nav>`}
    <main>${ui.msg.top ? `<p class="note" role="alert">${esc(ui.msg.top)}</p>` : ''}${body}</main></div>`;
  if (keep) {
    const el = document.getElementById(keep.id);
    if (el) { el.focus({preventScroll:true}); el.scrollTop = keep.top; try { el.setSelectionRange(keep.start, keep.end); } catch {} }
  }
}
function go(screen){
  flush();
  ui.screen = screen; ui.msg = {}; ui.confirmDel = null; ui.confirmClear = false; ui.key = '';
  render(); window.scrollTo(0,0);
}

/* ---------- actions ---------- */
const fileName = (job, tab, ext) =>
  `${tab==='cv'?'CV':'Cover letter'} - ${job.company || job.title}`.replace(/[\\/:*?"<>|\u0000-\u001f]/g,' ').replace(/\s+/g,' ').slice(0,80).trim() + '.' + ext;

async function download(format){
  const job = findJob(ui.jobId), tab = ui.tab, text = job.docs[tab], area = 'file'+job.id;
  await task(format === 'pdf' ? 'pdf' : 'word', area, async () => {
    const res = await request('POST', '/api/export', {format, text});
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'The file could not be made.');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(await res.blob());
    a.download = fileName(job, tab, format);
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    const notes = ['Downloaded. Look for it in your Downloads folder.'];
    if (/\[Your [^\]]+\]/.test(text)) notes.push('It still has [Your …] spaces to fill in.');
    if (Number(res.headers.get('X-Replaced-Characters'))) notes.push('Some characters cannot be shown in the PDF and became "?". Use Word for those.');
    ui.msg[area] = notes.join(' ');
  });
}

const actions = {
  addkw(){
    if (data.search.kws.length >= MAX_TITLES) return;
    data.search.kws.push(''); saveSoon('search','/api/search', () => data.search); render();
    document.getElementById('kw' + (data.search.kws.length - 1)).focus();
  },
  askclear(){ ui.confirmClear = true; delete ui.msg.clear; render(); },
  cancelclear(){ ui.confirmClear = false; render(); },
  clearall(){
    return task('clearall','clear', async () => {
      // drop unsaved typing first, so nothing is written back after clearing
      pending.forEach(item => clearTimeout(item.timer)); pending.clear();
      await chain;
      await api('DELETE','/api/all');
      location.replace('/?cleared');   // start fresh, with nothing left in the page
    });
  },
  removekey(){ return task('key','key', async () => { data.settings = await api('DELETE','/api/key'); }); },
  makemd(){
    const r = redact(ui.cvRaw);
    if (!ui.cvRaw.trim()) { ui.msg.cv = 'Add your CV text first.'; return render(); }
    if (r.n) { ui.cvRaw = r.text; ui.msg.cv = `We removed ${r.n} private details we found (email, phone, postcode or link). Check the text for your name and address too, then select Create cv.md again.`; return render(); }
    return task('makemd','cv', async () => { ui.cvMd = (await api('POST','/api/cv/convert',{text:ui.cvRaw})).md; ui.msg.cv = 'Check every line, then save.'; });
  },
  savecv(){ return task('savecv','cv', async () => { data.cv = await api('PUT','/api/cv',{md:ui.cvMd}); ui.cvMd = data.cv.md; }); },
  newcv(){ ui.cvRaw = ''; ui.cvMd = ''; ui.msg = {}; render(); },
  showsaved(){ ui.cvMd = data.cv.md; ui.msg = {}; render(); },
  readjd(){
    const id = ui.jobId;
    return task('read'+id,'score'+id, async () => {
      await flush();
      const saved = await api('POST',`/api/jobs/${id}/read-jd`,{});
      Object.assign(findJob(id) || {}, {jd:saved.jd, result:saved.result});
      ui.msg['score'+id] = 'Read from the page. Check it is the whole job description.';
    });
  },
  score(){
    const id = ui.jobId;
    return task('score'+id,'score'+id, async () => {
      await flush();
      const saved = await api('POST',`/api/jobs/${id}/score`,{});
      const j = findJob(id); if (j) j.result = saved.result;
    });
  },
  docs(){
    const id = ui.jobId;
    return task('docs'+id,'docs'+id, async () => {
      await flush();
      const saved = await api('POST',`/api/jobs/${id}/documents`,{});
      const j = findJob(id); if (j) j.docs = saved.docs;
      ui.tab = 'cv';
    });
  },
  word: () => download('docx'),
  pdf: () => download('pdf'),
};

app.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  const d = b.dataset;
  if (d.go) return go(d.go);
  if (d.add !== undefined) { ui.editId = null; return go('add'); }
  if (d.edit) {
    const j = findJob(+d.edit);
    ui.editId = j.id; ui.edit = {title:j.title, company:j.company, link:j.link, jd:j.jd};
    return go('add');
  }
  if (d.open) { ui.jobId = +d.open; ui.tab = 'cv'; return go('score'); }
  if (d.del) {
    const id = +d.del;
    if (ui.confirmDel !== id) { ui.confirmDel = id; return render(); }
    return task('del','top', async () => {
      await flush(); await api('DELETE',`/api/jobs/${id}`);
      data.jobs = data.jobs.filter(j => j.id !== id); ui.confirmDel = null;
    });
  }
  if (d.removekw !== undefined) {
    data.search.kws.splice(+d.removekw, 1); saveSoon('search','/api/search', () => data.search); return render();
  }
  if (d.tab) { ui.tab = d.tab; delete ui.msg['file'+ui.jobId]; return render(); }
  if (d.act) actions[d.act]();
});

app.addEventListener('input', e => {
  const t = e.target, d = t.dataset;
  if (d.ui) {
    ui[d.ui] = t.value;
    if (d.ui === 'cvMd') {          // update the button without redrawing while typing
      const b = app.querySelector('[data-act="savecv"]');
      if (b) { b.disabled = t.value === data.cv.md; b.textContent = b.disabled ? 'CV saved' : 'Save CV'; }
    }
  }
  if (d.draft) (ui.editId !== null ? ui.edit : ui.draft)[d.draft] = t.value;
  if (d.kw !== undefined || d.loc !== undefined) {
    if (d.loc !== undefined) data.search.location = t.value;
    else {
      data.search.kws[+d.kw] = t.value;
      app.querySelector(`[data-name="${d.kw}"]`).textContent = t.value;
      app.querySelector(`[data-row="${d.kw}"]`).hidden = !t.value.trim();   // no search buttons for an empty title
    }
    updateLinks(); saveSoon('search','/api/search', () => data.search);
  }
  if (d.jd !== undefined) {
    const j = findJob(ui.jobId);
    j.jd = t.value;
    if (j.result) {               // the old score no longer applies
      j.result = null; app.querySelector('.result')?.remove();
      ui.msg['score'+j.id] = 'The job description changed. Score it again.';
      app.querySelector('.msg').textContent = ui.msg['score'+j.id];
    }
    saveSoon('jd'+j.id, `/api/jobs/${j.id}`, () => ({jd:j.jd}));
  }
  if (d.doc !== undefined) {
    const j = findJob(ui.jobId);
    j.docs[ui.tab] = t.value;
    saveSoon('docs'+j.id, `/api/jobs/${j.id}`, () => ({docs:j.docs}));
  }
});

app.addEventListener('change', e => {
  const t = e.target, d = t.dataset;
  if (d.check) { data.search[d.check] = t.checked; updateLinks(); saveSoon('search','/api/search', () => data.search); }
  if (d.status) {
    const id = +d.status, status = t.value;
    task('status'+id,'top', async () => { await flush(); await api('PUT',`/api/jobs/${id}`,{status}); findJob(id).status = status; });
  }
  if (t.id === 'file' && t.files.length) {
    const file = t.files[0];
    task('read','file', async () => {
      if (file.size > 10 * 1024 * 1024) throw new Error('That file is over 10 MB.');
      const out = await api('POST', `/api/cv/read?name=${encodeURIComponent(file.name)}`, file, {raw:true});
      const r = redact(out.text);
      ui.cvRaw = r.text; ui.cvMd = '';
      ui.msg.file = r.n ? `File read. We removed ${r.n} private details we found. Check for your name and address.` : 'File read. Check the text below.';
    });
  }
});

app.addEventListener('submit', e => {
  e.preventDefault();
  if (e.target.dataset.form === 'key') {
    return task('key','key', async () => {
      const first = !data.settings.hasKey;
      data.settings = await api('POST','/api/key',{apiKey:ui.key});
      ui.key = '';
      if (first) ui.screen = 'cv'; else ui.msg.key = 'The key works.';
    });
  }
  const editId = ui.editId;
  const body = {...(editId !== null ? ui.edit : ui.draft)};
  task('job','job', async () => {
    await flush();
    const saved = editId !== null ? await api('PUT',`/api/jobs/${editId}`,body) : await api('POST','/api/jobs',body);
    const old = findJob(saved.id), hadScore = !!old?.result;
    if (old) Object.assign(old, saved); else data.jobs.unshift(saved);
    if (editId === null) ui.draft = {title:'',company:'',link:'',jd:''};
    ui.editId = null; ui.jobId = saved.id; ui.tab = 'cv'; ui.screen = 'score'; ui.msg = {};
    if (hadScore && !saved.result) ui.msg['score'+saved.id] = 'Job details changed. Score it again.';
    window.scrollTo(0,0);
  });
});

function updateLinks(){
  app.querySelectorAll('[data-link]').forEach(a => { a.href = links(data.search.kws[+a.dataset.i])[a.dataset.link]; });
}

try {
  data = await api('GET','/api/state');
  ui.cvMd = data.cv.md;
  ui.screen = !data.settings.hasKey ? 'setup' : cvSaved() ? 'search' : 'cv';
  if (location.search === '?cleared') {
    ui.msg.top = 'All data was cleared.';
    history.replaceState(null, '', '/');
  }
  render();
} catch (e) {
  app.innerHTML = `<p style="padding:20px">${esc(e.message)}</p>`;
}
