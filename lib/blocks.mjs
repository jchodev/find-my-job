// Turns simple markdown-like text into blocks shared by the Word and PDF writers.
export function toBlocks(text) {
  return String(text).replace(/\r\n?/g, '\n').split('\n').map(line => {
    let type = 'p', body = line.trimEnd(), m;
    if ((m = body.match(/^(#{1,3})\s+(.*)$/))) { type = 'h' + m[1].length; body = m[2]; }
    else if ((m = body.match(/^\s*[-*•]\s+(.*)$/))) { type = 'bullet'; body = m[1]; }
    else if (!body.trim()) return { type: 'blank', runs: [] };
    // **bold** becomes a bold run
    const parts = body.split('**');
    const runs = parts.length % 2 === 1
      ? parts.map((t, i) => ({ text: t, bold: i % 2 === 1 })).filter(r => r.text)
      : [{ text: body, bold: false }];
    return { type, runs };
  });
}
