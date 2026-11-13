import { formatReport, nextDelay, summarize, type RunRecord } from './soak.js';

const run = (patch: Partial<RunRecord>): RunRecord => ({
  at: '2026-11-13T12:00:00.000Z',
  portal: 'kleinanzeigen',
  status: 'ok',
  count: 20,
  fresh: 0,
  ms: 2000,
  ...patch,
});

describe('soak summary', () => {
  it('computes success rate, new listings and first block per portal', () => {
    const [summary] = summarize([
      run({ fresh: 0 }),
      run({ fresh: 2, ms: 4000 }),
      run({ status: 'blocked', count: 0, at: '2026-11-13T13:00:00.000Z' }),
      run({ status: 'empty', count: 0 }),
    ]);
    expect(summary).toEqual({
      portal: 'kleinanzeigen',
      runs: 4,
      ok: 2,
      empty: 1,
      blocked: 1,
      errors: 0,
      successRate: 50,
      fresh: 2,
      avgMs: 2500,
      firstBlockAt: '2026-11-13T13:00:00.000Z',
    });
  });

  it('keeps portals apart and renders a markdown table', () => {
    const table = formatReport(summarize([run({}), run({ portal: 'wggesucht' })]));
    expect(table.split('\n')).toHaveLength(4);
    expect(table).toContain('| wggesucht | 1 | 1 |');
  });
});

describe('nextDelay', () => {
  it('stays within 5 min ± 30 s', () => {
    expect(nextDelay(() => 0)).toBe(270_000);
    expect(nextDelay(() => 1)).toBe(330_000);
  });
});
