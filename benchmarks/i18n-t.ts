/**
 * What `t()` costs: a plain lookup, a lookup with parameters, `tn` and `fmt`, in German, English and (with a pack
 * registered) a third language. Run before and after a change to `src/platform/i18n.ts`: `npm run bench:i18n`.
 */
export {};
// `I18N=<path>` measures another copy of the module (the version before a change) for comparison.
const { fmt, setLang, t, tn } = (await import(process.env.I18N ?? '../src/platform/i18n')) as typeof import('../src/platform/i18n');
type Key = import('../src/platform/i18n').Key;

const PLAIN: Key[] = ['common.language', 'static.description', 'skip.banner', 'skip.waiting', 'skip.name'];
const ROUNDS = 12;
const CALLS = 500_000;

function time(label: string, run: () => number): void {
  const samples: number[] = [];
  let sink = 0;
  for (let round = 0; round < ROUNDS + 1; round++) {
    const start = performance.now();
    sink += run();
    if (round > 0) samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  const median = samples[0]; // the fastest round: the least disturbed by other work on the machine
  console.log(`${label.padEnd(28)} ${((median * 1e6) / CALLS).toFixed(1).padStart(7)} ns/call   (${sink > 0 ? 'ok' : '?'})`);
}

function suite(lang: string): void {
  setLang(lang as never);
  console.log(`— ${lang}`);
  time('t(key)', () => { let n = 0; for (let i = 0; i < CALLS; i++) n += t(PLAIN[i % PLAIN.length]).length; return n; });
  time('t(key, params)', () => { let n = 0; for (let i = 0; i < CALLS; i++) n += t('skip.votes', { yes: i & 3, needed: 3 }).length; return n; });
  time('tn(key, n)', () => { let n = 0; for (let i = 0; i < CALLS; i++) n += tn('lineup.human', i & 3).length; return n; });
  time('fmt(n, 2)', () => { let n = 0; for (let i = 0; i < CALLS; i++) n += fmt(i / 7, 2).length; return n; });
}

suite('de');
suite('en');
