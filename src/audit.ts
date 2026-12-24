import { minutes, seriesKey, timeOf, type Row } from './model.js';

export interface Gap {
  series: string;
  firstMissingMs: number;
  lastMissingMs: number;
  count: number;
}
export interface Audit {
  rows: number;
  firstTimeMs: number | null;
  lastTimeMs: number | null;
  duplicates: number;
  outOfOrder: number;
  gaps: Gap[];
}

// Use the most frequent positive spacing, rounded to minutes to tolerate settlement
// jitter. On a tie prefer the shorter cadence. Explicit funding cadence wins.
export function inferHours(times: number[]) {
  const frequencies = new Map<number, number>();
  for (let i = 1; i < times.length; i++) {
    const delta = Math.round((times[i] - times[i - 1]) / 60_000);
    if (delta > 0) frequencies.set(delta, (frequencies.get(delta) ?? 0) + 1);
  }
  const mode = [...frequencies].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
  return mode && mode[0] / 60;
}
export function auditRows(rows: Row[], expectedFundingHours?: number): Audit {
  if (
    expectedFundingHours !== undefined &&
    !(Number.isFinite(expectedFundingHours) && expectedFundingHours > 0)
  )
    throw new Error('Expected positive funding interval hours');
  const report: Audit = {
    rows: rows.length,
    firstTimeMs: null,
    lastTimeMs: null,
    duplicates: 0,
    outOfOrder: 0,
    gaps: [],
  };
  const groups = new Map<string, { last: number; byTime: Map<number, Row> }>();
  for (const row of rows) {
    const time = timeOf(row),
      key = seriesKey(row);
    const group = groups.get(key) ?? { last: time, byTime: new Map<number, Row>() };
    if (group.byTime.has(time)) report.duplicates++;
    if (time < group.last) report.outOfOrder++;
    group.last = time;
    group.byTime.set(time, row);
    groups.set(key, group);
    report.firstTimeMs = Math.min(report.firstTimeMs ?? time, time);
    report.lastTimeMs = Math.max(report.lastTimeMs ?? time, time);
  }
  for (const [series, { byTime }] of groups) {
    const times = [...byTime.keys()].sort((a, b) => a - b);
    const inferred =
      'interval' in byTime.get(times[0])! ? undefined : (expectedFundingHours ?? inferHours(times));
    for (let i = 1; i < times.length; i++) {
      const previous = byTime.get(times[i - 1])!;
      const candle = 'interval' in previous;
      const step = candle
        ? minutes[previous.interval] * 60_000
        : (expectedFundingHours ?? previous.fundingIntervalHours ?? inferred ?? 0) * 3_600_000;
      if (!step) continue;
      const distance = times[i] - times[i - 1];
      const count = candle ? Math.ceil(distance / step) - 1 : Math.round(distance / step) - 1;
      if (count > 0)
        report.gaps.push({
          series,
          firstMissingMs: times[i - 1] + step,
          lastMissingMs: times[i - 1] + step * count,
          count,
        });
    }
  }
  return report;
}
