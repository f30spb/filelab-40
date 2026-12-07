import express from 'express';
import multer from 'multer';
import { resolve, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { DATA_DIR, createJob, listJobs, getJob } from './db.mjs';
import { statSync } from 'node:fs';

const app = express();

const HOST = '127.0.0.1';
const PORT = 3000;
const MAX_FILE_SIZE = 10 * 1024 * 1024;

app.disable('x-powered-by');

app.use(express.static(resolve('public')));

const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: MAX_FILE_SIZE,
        files: 1,
        fields: 1,
        fieldSize: 16384
    }
});

app.get('/api/health', (req, res) => {
    res.json({
        status: 'ok',
        version: '1.0.0',
        topic: '40'
    });
});

app.post('/api/jobs', upload.array('files', 1), async (req, res) => {
    if (!req.files || req.files.length !== 1) {
        return res.status(400).json({
            error: 'Exactly one CSV file is required'
        });
    }

    const file = req.files[0];

    if (!file.originalname.toLowerCase().endsWith('.csv')) {
        return res.status(400).json({
            error: 'Only CSV files are allowed'
        });
    }

    let params;

    try {
        params = JSON.parse(req.body.params ?? '{}');

        if (
            !params ||
            typeof params !== 'object' ||
            Array.isArray(params) ||
            Object.keys(params).length !== 0
        ) {
            throw new Error('Invalid parameters');
        }
    } catch {
        return res.status(400).json({
            error: 'Invalid parameters'
        });
    }

    const id = randomUUID();
    const inputDir = join(DATA_DIR, 'uploads', id);
    const inputPath = join(inputDir, 'input.csv');

    try {
        await mkdir(inputDir, { recursive: true });
        await writeFile(inputPath, file.buffer);

        createJob(id, file.originalname, inputPath, params);
    } catch (error) {
        await rm(inputDir, {
            recursive: true,
            force: true
        }).catch(console.error);

        throw error;
    }

    console.log(JSON.stringify({
        time: new Date().toISOString(),
        event: 'job_created',
        id
    }));

    res.status(202).json({
        id,
        state: 'queued'
    });
});
function formatJob(job) {
    const results = [];

    if (job.status === 'succeeded' && job.result_path) {
        try {
            const info = statSync(job.result_path);

            if (info.isFile()) {
                results.push({
                    name: 'conflicts.json',
                    size: info.size,
                    url: `/api/jobs/${job.id}/results/conflicts.json`
                });
            }
        } catch {
            // Result file is unavailable.
        }
    }

    return {
        id: job.id,
        state: job.status,
        originalName: job.original_name,
        createdAt: job.created_at,
        startedAt: job.started_at,
        finishedAt: job.finished_at,
        error: job.error ? {
            code: job.error === 'interrupted'
                ? 'interrupted'
                : 'processing_failed',
            message: job.error
        } : null,
        results
    };
}

app.get('/api/jobs', (req, res) => {
    res.json({
        jobs: listJobs().slice(0, 100).map(formatJob)
    });
});

app.get('/api/jobs/:id', (req, res) => {
    const job = getJob(req.params.id);

    if (!job) {
        return res.status(404).json({
            error: 'Job not found'
        });
    }

    res.json(formatJob(job));
});
app.get('/api/jobs/:id/results/:name', (req, res, next) => {
    const { id, name } = req.params;
    const job = getJob(id);

    if (!job) {
        return res.status(404).json({
            error: 'Job not found'
        });
    }

    if (job.status !== 'succeeded') {
        return res.status(409).json({
            error: 'Job is not completed successfully'
        });
    }

    if (name !== 'conflicts.json' || !job.result_path) {
        return res.status(404).json({
            error: 'Result not found'
        });
    }

    const resultPath = join(
        DATA_DIR, 'results', job.id, 'conflicts.json'
    );

    if (resolve(job.result_path) !== resultPath) {
        return res.status(404).json({
            error: 'Result not found'
        });
    }

    try {
        if (!statSync(resultPath).isFile()) {
            throw new Error('Result not found');
        }
    } catch {
        return res.status(404).json({
            error: 'Result not found'
        });
    }

    res.download(resultPath, 'conflicts.json', error => {
        if (error) {
            next(error);
        }
    });
});

app.use((error, req, res, next) => {
    if (error instanceof multer.MulterError) {
        return res.status(
            error.code === 'LIMIT_FILE_SIZE' ? 413 : 400
        ).json({
            error: error.message
        });
    }

    console.error(error.message);

    res.status(500).json({
        error: 'Internal server error'
    });
});

app.listen(PORT, HOST, () => {
    console.log(`FileLab-40 API: http://${HOST}:${PORT}`);
});