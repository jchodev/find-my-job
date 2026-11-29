// PDF writing uses the built-in Helvetica fonts (no library). PDF reading needs the unpdf package.
import { toBlocks } from './blocks.mjs';
import { UserError } from './errors.mjs';

// Character widths for codes 32..126, from the standard Helvetica metrics.
const REGULAR = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
const BOLD = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];
const SPECIAL_WIDTH = { 0x85: 1000, 0x91: 222, 0x92: 222, 0x93: 333, 0x94: 333, 0x95: 350, 0x97: 1000, 0xa0: 278 };
// Characters of the Windows-1252 set that sit between 0x80 and 0x9F
const CP1252 = { '€':0x80,'‚':0x82,'ƒ':0x83,'„':0x84,'…':0x85,'†':0x86,'‡':0x87,'ˆ':0x88,'‰':0x89,'Š':0x8a,'‹':0x8b,'Œ':0x8c,'Ž':0x8e,'‘':0x91,'’':0x92,'“':0x93,'”':0x94,'•':0x95,'–':0x96,'—':0x97,'˜':0x98,'™':0x99,'š':0x9a,'›':0x9b,'œ':0x9c,'ž':0x9e,'Ÿ':0x9f };
const SWAPS = { '\t': '    ', '‐': '-', '‑': '-', '−': '-', '●': '•', '▪': '•', '◦': '•', '→': '->' };

function encode(text) {
  const bytes = [];
  let replaced = 0;
  const known = ch => {
    const c = ch.codePointAt(0);
    if ((c >= 32 && c <= 126) || (c >= 160 && c <= 255)) return c;
    return CP1252[ch];
  };
  for (const ch of text.normalize('NFC')) {
    for (const s of SWAPS[ch] ?? ch) {
      let code = known(s);
      if (code === undefined) code = known(s.normalize('NFKD').replace(/\p{M}/gu, '').charAt(0) || '?');
      if (code === undefined) { code = 63; replaced++; }
      bytes.push(code);
    }
  }
  return { bytes, replaced };
}

function charWidth(c, table) {
  if (c <= 126) return table[c - 32];
  if (c in SPECIAL_WIDTH) return SPECIAL_WIDTH[c];
  // an accented letter is as wide as the plain letter
  const base = c >= 0xc0 ? String.fromCharCode(c).normalize('NFKD').charCodeAt(0) : 0;
  return base >= 65 && base <= 122 ? table[base - 32] : 556;
}
const widthOf = (bytes, bold, size) =>
  bytes.reduce((w, c) => w + charWidth(c, bold ? BOLD : REGULAR), 0) * size / 1000;

const STYLES = {
  h1: { size: 17, before: 8, after: 4, bold: true },
  h2: { size: 13, before: 10, after: 4, bold: true, rule: true },
  h3: { size: 11, before: 6, after: 2, bold: true },
  p: { size: 10.5, before: 0, after: 2 },
  bullet: { size: 10.5, before: 0, after: 2, indent: 14 },
};
const W = 595.28, H = 841.89, M = 56;

export function writePdf(text) {
  const pages = [[]];
  let y = H - M, replaced = 0;
  const op = s => pages.at(-1).push(s);
  const newPage = () => { pages.push([]); y = H - M; };
  const hex = bytes => Buffer.from(bytes).toString('hex');

  for (const block of toBlocks(text)) {
    if (block.type === 'blank') { y -= 7; continue; }
    const st = STYLES[block.type];
    const indent = st.indent || 0;
    const max = W - 2 * M - indent;
    // split into words that remember if they are bold
    const words = [];
    let space = false;
    for (const run of block.runs) {
      for (const piece of run.text.split(/(\s+)/)) {
        if (!piece) continue;
        if (/^\s+$/.test(piece)) { space = true; continue; }
        const e = encode(piece);
        replaced += e.replaced;
        const bold = st.bold || run.bold;
        // a word wider than the line is cut into pieces
        let part = [];
        for (const b of e.bytes) {
          if (part.length && widthOf([...part, b], bold, st.size) > max) {
            words.push({ bytes: part, bold, space }); part = []; space = false;
          }
          part.push(b);
        }
        words.push({ bytes: part, bold, space });
        space = false;
      }
    }
    const lines = [];
    let line = [], used = 0;
    for (const w of words) {
      const gap = line.length && w.space ? widthOf([32], w.bold, st.size) : 0;
      const width = widthOf(w.bytes, w.bold, st.size);
      if (line.length && used + gap + width > max) { lines.push(line); line = []; used = 0; }
      const x = line.length ? used + gap : 0;
      line.push({ ...w, x });
      used = x + width;
    }
    if (line.length) lines.push(line);

    y -= st.before;
    const lead = st.size * 1.35;
    // keep a heading together with some following text
    if (block.type !== 'p' && block.type !== 'bullet' && y - lead * (lines.length + 2) < M) newPage();
    lines.forEach((items, i) => {
      if (y - lead < M) newPage();
      y -= lead;
      if (i === 0 && block.type === 'bullet') op(`BT /F1 ${st.size} Tf ${M + 2} ${y.toFixed(2)} Td <95> Tj ET`);
      for (const w of items) op(`BT /${w.bold ? 'F2' : 'F1'} ${st.size} Tf ${(M + indent + w.x).toFixed(2)} ${y.toFixed(2)} Td <${hex(w.bytes)}20> Tj ET`);
    });
    if (st.rule) { y -= 4; op(`0.5 w 0.5 G ${M} ${y.toFixed(2)} m ${W - M} ${y.toFixed(2)} l S`); }
    y -= st.after;
  }

  const objects = [];
  const add = body => objects.push(body);
  add('<< /Type /Catalog /Pages 2 0 R >>');
  add(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${5 + i * 2} 0 R`).join(' ')}] >>`);
  for (const font of ['Helvetica', 'Helvetica-Bold']) add(`<< /Type /Font /Subtype /Type1 /BaseFont /${font} /Encoding /WinAnsiEncoding >>`);
  pages.forEach((ops, i) => {
    const stream = ops.join('\n');
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + i * 2} 0 R >>`);
    add(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
  });
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => {
    const at = pdf.length;
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return { buffer: Buffer.from(pdf, 'latin1'), replaced };
}

export async function readPdf(buf) {
  let unpdf;
  try { unpdf = await import('unpdf'); }
  catch {
    throw new UserError('PDF reading is not set up on this computer. Upload a Word (.docx) file, or paste the text. To set up PDF reading, run "npm install" in the find-my-job folder.');
  }
  const doc = await unpdf.getDocumentProxy(new Uint8Array(buf));
  const { text } = await unpdf.extractText(doc, { mergePages: false });
  return [text].flat().join('\n\n').trim();
}
