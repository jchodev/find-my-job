// Reads one job page, only when the person asks. Sites that do not allow automated reading are skipped.
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import zlib from 'node:zlib';
import { UserError } from './errors.mjs';

const AGENT = 'find-my-job/1.0 (personal job helper; reads one page on request)';
const PASTE = 'Copy the job description from the page and paste it below.';

export function isBlockedSite(url) {
  const host = new URL(url).hostname.toLowerCase().replace(/\.$/, '');
  return /(^|\.)(linkedin\.com|lnkd\.in|indeed\.[a-z.]+|glassdoor\.[a-z.]+)$/.test(host);
}

// Refuse addresses on this computer or the home network
const privateList = new net.BlockList();
for (const [ip, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]]) privateList.addSubnet(ip, bits, 'ipv4');
export function isPrivateAddress(ip) {
  if (net.isIPv4(ip)) return privateList.check(ip, 'ipv4');
  // IPv6: allow only normal public addresses (2000::/3)
  return !/^[23][0-9a-f]{3}:/i.test(ip) || /^2002:/i.test(ip);
}

function safeLookup(host, options, callback) {
  dns.lookup(host, { ...options, all: true }, (err, list) => {
    if (err) return callback(err);
    if (!list.length || list.some(a => isPrivateAddress(a.address))) return callback(new Error('private address'));
    if (options.all) return callback(null, list);
    callback(null, list[0].address, list[0].family);
  });
}

function get(url, { allowPrivate, limit = 2 * 1024 * 1024 }) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const host = u.hostname.replace(/^\[|\]$/g, '');
    if (!allowPrivate && net.isIP(host) && isPrivateAddress(host)) return reject(new Error('private address'));
    const req = (u.protocol === 'https:' ? https : http).get(u, {
      headers: { 'User-Agent': AGENT, Accept: 'text/html,text/plain', 'Accept-Encoding': 'gzip' },
      ...(allowPrivate ? {} : { lookup: safeLookup }),
      signal: AbortSignal.timeout(15000),
    }, res => {
      const chunks = [];
      let size = 0;
      const stream = res.headers['content-encoding'] === 'gzip' ? res.pipe(zlib.createGunzip()) : res;
      stream.on('data', c => {
        size += c.length;
        if (size > limit) { req.destroy(); reject(new Error('too large')); }
        else chunks.push(c);
      });
      stream.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
      stream.on('error', reject);
      res.on('error', reject);
    });
    req.on('error', reject);
  });
}

// Simple robots.txt check for rules that apply to every program ("*")
export function robotsAllows(robots, path) {
  let applies = false, inAgents = false, best = { length: -1, allow: true };
  for (const raw of robots.split(/\r?\n/)) {
    const m = raw.replace(/#.*/, '').match(/^\s*([a-z-]+)\s*:\s*(.*?)\s*$/i);
    if (!m) continue;
    const key = m[1].toLowerCase(), value = m[2];
    if (key === 'user-agent') {
      if (!inAgents) applies = false;
      inAgents = true;
      if (value === '*') applies = true;
      continue;
    }
    inAgents = false;
    if (!applies || !value || (key !== 'allow' && key !== 'disallow')) continue;
    const pattern = value.replace(/[.+?^{}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\$(?!$)/g, '\\$');
    if (new RegExp('^' + pattern).test(path) && (value.length > best.length || (value.length === best.length && key === 'allow'))) {
      best = { length: value.length, allow: key === 'allow' };
    }
  }
  return best.allow;
}

export function htmlToText(html) {
  // Many job pages include the description as structured data
  for (const m of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const items = [JSON.parse(m[1])].flat().flatMap(x => x?.['@graph'] ?? x);
      const job = items.find(x => [x?.['@type']].flat().includes('JobPosting'));
      if (job?.description) return clean(String(job.description).replace(/&lt;/g, '<').replace(/&gt;/g, '>'));
    } catch { /* not valid JSON: fall back to the page text */ }
  }
  return clean(html.replace(/<(script|style|noscript|svg|head|nav|header|footer|form)\b[\s\S]*?<\/\1>/gi, ' '));
}
function clean(html) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', pound: '£', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', bull: '•' };
  return html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<(br|\/p|\/div|\/h[1-6]|\/ul|\/ol|\/tr)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, e) => {
      if (e[0] !== '#') return named[e.toLowerCase()] ?? all;
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
      return code <= 0x10ffff ? String.fromCodePoint(code) : all;
    })
    .replace(/[ \t\r\f\v ]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function readJobPage(link, { allowPrivate = false } = {}) {
  let url;
  try { url = new URL(link); } catch { throw new UserError('The job link is not a valid web address.'); }
  const robotsSeen = new Map();
  for (let hop = 0; hop < 5; hop++) {
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new UserError('The job link must be a normal web address.');
    if (isBlockedSite(url)) throw new UserError(`This site is not read automatically. ${PASTE}`);
    let res;
    try {
      if (!robotsSeen.has(url.origin)) {
        const r = await get(new URL('/robots.txt', url), { allowPrivate, limit: 600 * 1024 });
        if (r.status >= 500) throw new Error('robots unavailable');
        robotsSeen.set(url.origin, r.status === 200 ? r.body : '');
      }
      if (!robotsAllows(robotsSeen.get(url.origin), url.pathname + url.search)) throw new UserError(`This site asks programs not to read that page. ${PASTE}`);
      res = await get(url, { allowPrivate });
    } catch (e) {
      if (e instanceof UserError) throw e;
      throw new UserError(`The page could not be read. ${PASTE}`);
    }
    if (res.status >= 300 && res.status < 400 && res.headers.location) { url = new URL(res.headers.location, url); continue; }
    if (res.status !== 200 || !/text\/(html|plain)/i.test(res.headers['content-type'] ?? '')) throw new UserError(`The page could not be read. ${PASTE}`);
    const text = htmlToText(res.body);
    if (text.length < 200) throw new UserError(`No job description was found on that page. ${PASTE}`);
    return text.slice(0, 30000);
  }
  throw new UserError(`The link redirected too many times. ${PASTE}`);
}
