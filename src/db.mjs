import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

export const DATA_DIR = resolve(
    process.env.FILELAB_DATA_DIR || 'data'
);

mkdirSync(DATA_DIR, { recursive: true });

export const db = new DatabaseSync(
    resolve(DATA_DIR, 'jobs.sqlite')
);

db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY,
        status TEXT NOT NULL DEFAULT 'queued'
            CHECK (status IN (
                'queued', 'running', 'succeeded', 'failed'
            )),
        original_name TEXT NOT NULL,
        input_path TEXT NOT NULL,
        result_path TEXT,
        params TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        started_at TEXT,
        finished_at TEXT,
        error TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_jobs_status
    ON jobs(status, created_at);
`);

export function createJob(id, originalName, inputPath, params = {}) {
    db.prepare(`
        INSERT INTO jobs (
            id, status, original_name,
            input_path, params, created_at
        ) VALUES (?, 'queued', ?, ?, ?, ?)
    `).run(
        id,
        originalName,
        inputPath,
        JSON.stringify(params),
        new Date().toISOString()
    );

    return getJob(id);
}

export function getJob(id) {
    return db.prepare(`
        SELECT * FROM jobs WHERE id = ?
    `).get(id);
}

export function listJobs() {
    return db.prepare(`
        SELECT * FROM jobs
        ORDER BY created_at DESC
    `).all();
}

export function claimJob() {
    return db.prepare(`
        UPDATE jobs
        SET status = 'running',
            started_at = ?
        WHERE id = (
            SELECT id FROM jobs
            WHERE status = 'queued'
            ORDER BY created_at, id
            LIMIT 1
        )
        AND status = 'queued'
        RETURNING *
    `).get(new Date().toISOString());
}

export function finishJob(id, resultPath) {
    return db.prepare(`
        UPDATE jobs
        SET status = 'succeeded',
            result_path = ?,
            finished_at = ?,
            error = NULL
        WHERE id = ? AND status = 'running'
    `).run(resultPath, new Date().toISOString(), id);
}

export function failJob(id, error) {
    return db.prepare(`
        UPDATE jobs
        SET status = 'failed',
            error = ?,
            finished_at = ?
        WHERE id = ? AND status = 'running'
    `).run(String(error), new Date().toISOString(), id);
}

export function recoverInterruptedJobs() {
    return db.prepare(`
        UPDATE jobs
        SET status = 'failed',
            error = 'interrupted',
            finished_at = ?,
            result_path = NULL
        WHERE status = 'running'
    `).run(new Date().toISOString()).changes;
}
