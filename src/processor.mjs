import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { findConflicts } from './conflicts.mjs';

async function main() {
    const [inputPath, outputDir] = process.argv.slice(2);

    if (!inputPath || !outputDir) {
        throw new Error('Input path and output directory required');
    }

    if (process.env.FILELAB_TEST_DELAY === '1') {
        console.log('Test delay: 3000 ms');
        await new Promise(resolve => setTimeout(resolve, 3000));
    }

    const input = await readFile(inputPath);

    const csv = new TextDecoder('utf-8', {
        fatal: true
    }).decode(input);

    const result = findConflicts(csv);

    await mkdir(outputDir, { recursive: true });

    const resultPath = join(outputDir, 'conflicts.json');

    const tempPath = resultPath + '.tmp';

    await writeFile(
        tempPath,
        JSON.stringify(result, null, 2),
        'utf8'
    );

    await rename(tempPath, resultPath);

    console.log(JSON.stringify({
        event: 'processing_completed',
        pid: process.pid,
        conflicts: result.conflicts.length,
        resources: result.resources.length
    }));
}

main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});
