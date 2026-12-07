import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import {
    DATA_DIR,
    claimJob,
    finishJob,
    failJob,
    recoverInterruptedJobs
} from './db.mjs';

const processor = fileURLToPath(
    new URL('./processor.mjs', import.meta.url)
);

function log(event, details = {}) {
    console.log(JSON.stringify({
        time: new Date().toISOString(),
        event,
        ...details
    }));
}

function processJob(job, outputDir) {
    return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [
            processor,
            job.input_path,
            outputDir
        ], {
            stdio: ['ignore', 'inherit', 'pipe'],
            timeout: Number(process.env.FILELAB_TIMEOUT_MS || '120000'),
            killSignal: 'SIGKILL'
        });

        let errorText = '';

        log('job_started', {
            id: job.id,
            pid: child.pid
        });

        child.stderr.on('data', chunk => {
            errorText = (errorText + chunk.toString()).slice(-2000);
        });

        child.on('error', reject);

        child.on('close', (code, signal) => {
            if (code === 0) {
                resolve();
            } else {
                reject(new Error(
                    errorText.trim() ||
                    `Processor failed: ${code ?? signal}`
                ));
            }
        });
    });
}

async function workerLoop() {
    log('worker_started', { pid: process.pid });

    while (true) {
        const job = claimJob();

        if (!job) {
            await sleep(1000);
            continue;
        }

        const outputDir = join(DATA_DIR, 'results', job.id);

        try {
            await processJob(job, outputDir);

            finishJob(
                job.id,
                join(outputDir, 'conflicts.json')
            );

            log('job_completed', { id: job.id });
        } catch (error) {
            failJob(job.id, error.message);

            log('job_failed', {
                id: job.id,
                error: error.message
            });
        }
    }
}

async function main() {
    const limit = Number(
        process.env.FILELAB_CONCURRENCY || '1'
    );

    if (![1, 2].includes(limit)) {
        throw new Error('Concurrency must be 1 or 2');
    }

    if (process.env.FILELAB_RECOVER === '1') {
        const recovered = recoverInterruptedJobs();
        log('recovery_completed', { recovered });
    }

    log('concurrency_configured', { limit });

    await Promise.all(
        Array.from({ length: limit }, () => workerLoop())
    );
}

main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});
