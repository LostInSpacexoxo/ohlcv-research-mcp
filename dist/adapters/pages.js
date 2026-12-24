import { minutes, timeOf, } from '../model.js';
export const hour = 3_600_000;
export const seconds = (ms) => Math.floor(ms / 1000);
export function window(q, step, cap) {
    const limit = Math.min(q.limit, cap);
    const end = Math.min(q.end, q.start + limit * step);
    return {
        start: q.start,
        end,
        limit,
        last: end - 1,
        from: Math.ceil(q.start / 1000),
        to: seconds(end - 1),
    };
}
export function candleWindow(q, cap) {
    return window(q, minutes[q.interval] * 60_000, cap);
}
export function page(rows, start, end) {
    return { rows: rows.filter((r) => timeOf(r) >= start && timeOf(r) < end), nextStart: end };
}
export function localPage(all, q) {
    const rows = page(all, q.start, q.end).rows;
    if (rows.length <= q.limit)
        return { rows, nextStart: q.end };
    const times = rows.map(timeOf).sort((a, b) => a - b);
    const through = times[q.limit - 1];
    return { rows: rows.filter((r) => timeOf(r) <= through), nextStart: through + 1 };
}
