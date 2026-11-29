// All data is kept in the local "data" folder as JSON files.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// career-ops rules that come with the app (MIT licence, see career-ops-LICENSE.txt)
const BUILTIN = JSON.parse(fs.readFileSync(fileURLToPath(new URL('./career-ops-rules.json', import.meta.url)), 'utf8'));

export const DEFAULT_MODEL = 'nvidia/nemotron-3.5-super-vl-120b-a12b';
export const STATUSES = ['Interested', 'Applied', 'Interview', 'Offer', 'Rejected'];

const defaults = () => ({
  cv: { md: '' },
  search: { kws: ['Environmental Consultant', 'Environmental Advisor'], location: 'London', remote: true, hybrid: true, onsite: false, mid: false, senior: true },
  jobs: [],
  nextId: 1,
});

export function openStore(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const stateFile = path.join(dir, 'state.json');
  const configFile = path.join(dir, 'config.json');

  function load(file, fallback) {
    let raw;
    try { raw = fs.readFileSync(file, 'utf8'); }
    catch (e) { if (e.code === 'ENOENT') return fallback; throw e; }
    try { return { ...fallback, ...JSON.parse(raw) }; }
    catch {
      // keep the damaged file so nothing is lost silently
      const backup = `${file}.damaged-${Date.now()}`;
      fs.renameSync(file, backup);
      console.warn(`Could not read ${file}. It was moved to ${backup}`);
      return fallback;
    }
  }
  function save(file, value) {
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, file);
  }

  const rulesFile = path.join(dir, 'rules.json');
  const noRules = () => ({ ...BUILTIN, appliedAt: '' });   // an empty appliedAt means nothing was downloaded

  const state = load(stateFile, defaults());
  const config = load(configFile, { apiKey: '', model: DEFAULT_MODEL });
  if (!fs.existsSync(configFile)) save(configFile, config);
  const rules = load(rulesFile, noRules());
  if (!rules.hash || !rules.scoring || !rules.writing) Object.assign(rules, noRules());
  function resetRules() {
    Object.assign(rules, noRules());
    fs.rmSync(rulesFile, { force: true });
  }
  // Removes the CV, jobs, search settings, downloaded rules and API key
  function clearAll() {
    // the job counter keeps going, so a slow answer can never land on a new job
    Object.assign(state, defaults(), { nextId: state.nextId });
    config.apiKey = '';
    save(stateFile, state);
    save(configFile, config);
    resetRules();
    // leftover temporary or damaged copies can hold the same private data
    for (const name of fs.readdirSync(dir)) {
      if (/^(state|config|rules)\.json\.(tmp|damaged-\d+)$/.test(name)) fs.rmSync(path.join(dir, name), { force: true });
    }
  }
  return {
    state, config, rules, clearAll, resetRules,
    saveRules: () => save(rulesFile, rules),
    saveState: () => save(stateFile, state),
    saveConfig: () => save(configFile, config),
  };
}
