import { parse } from 'csv-parse/sync';

export function findConflicts(csvText) {
    const rows = parse(csvText, {
        bom: true,
        skip_empty_lines: true
    });

    const header = rows.shift();

    if (!header || header.join(',') !== 'id,resource,start,end') {
        throw new Error('Invalid CSV header');
    }

    const resources = new Map();
    const ids = new Set();

    for (const row of rows) {
        const [id, resource, startText, endText] = row;
        const start = Number(startText);
        const end = Number(endText);

        if (!id?.trim() || !resource?.trim()) {
            throw new Error('Empty id or resource');
        }

        if (ids.has(id)) {
            throw new Error('Duplicate id: ' + id);
        }

        if (!/^[+-]?\d+$/.test(startText) ||
            !/^[+-]?\d+$/.test(endText) ||
            !Number.isSafeInteger(start) ||
            !Number.isSafeInteger(end) ||
            start >= end) {
            throw new Error('Invalid interval: ' + id);
        }

        ids.add(id);

        if (!resources.has(resource)) {
            resources.set(resource, []);
        }

        resources.get(resource).push({ id, start, end });
    }

    const conflicts = [];
    const summary = [];

    for (const [resource, intervals] of resources) {
        const events = [];

        for (const item of intervals) {
            events.push({ time: item.start, type: 1, item });
            events.push({ time: item.end, type: -1, item });
        }

        events.sort((a, b) =>
            a.time - b.time || a.type - b.type
        );

        const active = new Map();
        let maxConcurrent = 0;

        for (const event of events) {
            const item = event.item;

            if (event.type === -1) {
                active.delete(item.id);
            } else {
                for (const other of active.values()) {
                    conflicts.push({
                        resource,
                        id1: other.id,
                        id2: item.id,
                        start: Math.max(other.start, item.start),
                        end: Math.min(other.end, item.end)
                    });
                }

                active.set(item.id, item);
                maxConcurrent = Math.max(maxConcurrent, active.size);
            }
        }

        summary.push({ resource, maxConcurrent });
    }

    return { conflicts, resources: summary };
}
