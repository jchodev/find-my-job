// Pattern matching only (no AI). Used in the browser and again in the server before text is sent out.
// It cannot find names or street addresses.
const PATTERNS = [
  [/(?:https?:\/\/)?(?:[a-z]{2,3}\.)?linkedin\.com\/\S+/gi, '[link removed]'],
  [/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[email removed]'],
  [/(?:\+44[\s.-]?(?:\(0\)[\s.-]?)?|\(0|\b0)(?:[\s().-]{0,2}\d){9,10}(?!\d)/g, '[phone removed]'],
  [/\b[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2}\b/g, '[postcode removed]'],
];

export function redact(input) {
  let text = String(input);
  let n = 0;
  for (const [re, label] of PATTERNS) text = text.replace(re, () => { n++; return label; });
  return { text, n };
}
