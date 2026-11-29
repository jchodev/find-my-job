// Counting used by both the page and the server, so they always agree.
export const countWords = text => (text.match(/\S+/g) || []).filter(w => /[\p{L}\p{N}]/u.test(w)).length;

/* limit is {min, max, unit} or null. unit is "words" or "characters". */
export function checkLength(text, limit) {
  const unit = limit?.unit === 'characters' ? 'characters' : 'words';
  const count = unit === 'characters' ? [...text.trim()].length : countWords(text);
  const min = limit?.min || null, max = limit?.max || null;
  const wanted = min && max ? `${min} to ${max}` : max ? `max ${max}` : min ? `at least ${min}` : '';
  return { count, unit, wanted, ok: !(min && count < min) && !(max && count > max) };
}
