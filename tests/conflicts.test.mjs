import test from 'node:test';
import assert from 'node:assert/strict';
import { findConflicts } from '../src/conflicts.mjs';

test('Basic conflict and touching intervals', () => {
    const csv = `id,resource,start,end
A,CPU,0,10
B,CPU,5,12
C,CPU,12,15`;

    const result = findConflicts(csv);

    assert.deepEqual(result.conflicts, [
        { resource: 'CPU', id1: 'A', id2: 'B', start: 5, end: 10 }
    ]);

    assert.deepEqual(result.resources, [
        { resource: 'CPU', maxConcurrent: 2 }
    ]);
});

test('Multiple conflicts and separate resources', () => {
    const csv = `id,resource,start,end
A,CPU,0,10
B,CPU,2,8
C,CPU,4,12
D,RAM,1,5
E,RAM,5,9`;

    const result = findConflicts(csv);

    assert.deepEqual(result.conflicts, [
        { resource: 'CPU', id1: 'A', id2: 'B', start: 2, end: 8 },
        { resource: 'CPU', id1: 'A', id2: 'C', start: 4, end: 10 },
        { resource: 'CPU', id1: 'B', id2: 'C', start: 4, end: 8 }
    ]);

    assert.deepEqual(result.resources, [
        { resource: 'CPU', maxConcurrent: 3 },
        { resource: 'RAM', maxConcurrent: 1 }
    ]);
});

test('Invalid interval is rejected', () => {
    const csv = `id,resource,start,end
A,CPU,10,5`;

    assert.throws(() => findConflicts(csv), /Invalid interval/);
});
