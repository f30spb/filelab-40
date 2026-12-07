'use strict';

const serverStatus = document.getElementById('server-status');
const jobsTable = document.getElementById('jobs-table');
const refreshButton = document.getElementById('refresh-button');
const uploadForm = document.getElementById('upload-form');
const csvFile = document.getElementById('csv-file');
const submitButton = document.getElementById('submit-button');
const uploadMessage = document.getElementById('upload-message');
const currentJob = document.getElementById('current-job');

const MAX_FILE_SIZE = 10 * 1024 * 1024;

let currentJobId = null;
let pollTimer = null;

const stateNames = {
    queued: 'В очереди',
    running: 'Обрабатывается',
    succeeded: 'Выполнено',
    failed: 'Ошибка'
};

function translateError(error) {
    const message = typeof error === 'string'
        ? error
        : error?.message;

    const translations = {
        'Invalid CSV header': 'Некорректный заголовок CSV-файла',
        'Invalid parameters': 'Некорректные параметры',
        'Exactly one CSV file is required': 'Необходимо выбрать один CSV-файл',
        'File too large': 'Размер файла превышает допустимый предел',
        'Job not found': 'Задание не найдено',
        'Result not found': 'Результат не найден',
        'Internal server error': 'Внутренняя ошибка сервера',
        'interrupted': 'Обработка была прервана'
    };

    return translations[message] || message || 'Неизвестная ошибка';
}

async function checkHealth() {
    try {
        const response = await fetch('/api/health', {
            cache: 'no-store'
        });

        if (!response.ok) {
            throw new Error('Server unavailable');
        }

        const data = await response.json();

        if (data.status !== 'ok') {
            throw new Error('Invalid server status');
        }

        serverStatus.textContent = 'Сервер работает';
        serverStatus.className = 'success';
    } catch (error) {
        serverStatus.textContent = 'Сервер недоступен';
        serverStatus.className = 'error';
    }
}

function showTableMessage(message) {
    jobsTable.replaceChildren();

    const row = jobsTable.insertRow();
    const cell = row.insertCell();

    cell.colSpan = 5;
    cell.textContent = message;
}

function formatDate(value) {
    if (!value) {
        return '—';
    }

    return new Date(value).toLocaleString('ru-RU', {
        timeZoneName: 'short'
    });
}

function createStatus(state) {
    const element = document.createElement('span');

    element.className = 'status ' + state;
    element.textContent = stateNames[state] || state;

    return element;
}

function appendResults(container, job) {
    if (job.state === 'succeeded' && job.results.length > 0) {
        for (const result of job.results) {
            const link = document.createElement('a');

            link.href = result.url;
            link.textContent = 'Скачать ' + result.name;

            container.appendChild(link);
        }
    } else {
        container.textContent = '—';
    }
}

function renderJobs(jobs) {
    jobsTable.replaceChildren();

    if (jobs.length === 0) {
        showTableMessage('История заданий пуста.');
        return;
    }

    for (const job of jobs) {
        const row = jobsTable.insertRow();

        row.insertCell().textContent = job.id;
        row.insertCell().textContent = job.originalName;

        const statusCell = row.insertCell();
        statusCell.appendChild(createStatus(job.state));

        row.insertCell().textContent = formatDate(job.createdAt);

        const resultCell = row.insertCell();
        appendResults(resultCell, job);
    }
}

async function loadJobs() {
    refreshButton.disabled = true;

    try {
        const response = await fetch('/api/jobs', {
            cache: 'no-store'
        });

        if (!response.ok) {
            throw new Error('Cannot load jobs');
        }

        const data = await response.json();

        renderJobs(data.jobs);
    } catch (error) {
        showTableMessage('Не удалось загрузить историю заданий.');
    } finally {
        refreshButton.disabled = false;
    }
}

function showUploadMessage(message, type) {
    uploadMessage.textContent = message;
    uploadMessage.className = type;
}

function addJobField(label, value, className = '') {
    const paragraph = document.createElement('p');
    const title = document.createElement('strong');

    title.textContent = label + ': ';
    paragraph.className = className;

    paragraph.appendChild(title);
    paragraph.appendChild(document.createTextNode(value));

    currentJob.appendChild(paragraph);
}

function renderCurrentJob(job) {
    currentJob.replaceChildren();

    addJobField('Идентификатор', job.id);
    addJobField('Файл', job.originalName);

    const statusLine = document.createElement('p');
    statusLine.appendChild(document.createTextNode('Статус: '));
    statusLine.appendChild(createStatus(job.state));

    currentJob.appendChild(statusLine);

    addJobField('Создано', formatDate(job.createdAt));
    addJobField('Начало обработки', formatDate(job.startedAt));
    addJobField('Завершение', formatDate(job.finishedAt));

    if (job.error) {
        addJobField(
            'Ошибка',
            translateError(job.error),
            'error'
        );
    }

    if (job.state === 'succeeded') {
        const resultBlock = document.createElement('p');

        appendResults(resultBlock, job);
        currentJob.appendChild(resultBlock);
    }
}

async function pollCurrentJob() {
    const id = currentJobId;

    if (!id) {
        return;
    }

    try {
        const response = await fetch(
            '/api/jobs/' + encodeURIComponent(id),
            { cache: 'no-store' }
        );

        if (!response.ok) {
            throw new Error('Cannot load job');
        }

        const job = await response.json();

        if (id !== currentJobId) {
            return;
        }

        renderCurrentJob(job);

        if (job.state === 'succeeded' || job.state === 'failed') {
            await loadJobs();
            return;
        }
    } catch (error) {
        if (id !== currentJobId) {
            return;
        }

        currentJob.textContent =
            'Не удалось получить состояние задания. Повторяем запрос...';
    }

    if (id === currentJobId) {
        pollTimer = setTimeout(pollCurrentJob, 2000);
    }
}

csvFile.addEventListener('change', () => {
    showUploadMessage('', '');
});

csvFile.addEventListener('invalid', () => {
    showUploadMessage('Выберите CSV-файл.', 'error');
});

uploadForm.addEventListener('submit', async event => {
    event.preventDefault();

    showUploadMessage('', '');

    const file = csvFile.files[0];

    if (!file) {
        showUploadMessage('Выберите CSV-файл.', 'error');
        return;
    }

    if (!file.name.toLowerCase().endsWith('.csv')) {
        showUploadMessage('Допускаются только CSV-файлы.', 'error');
        return;
    }

    if (file.size > MAX_FILE_SIZE) {
        showUploadMessage('Размер файла превышает 10 МиБ.', 'error');
        return;
    }

    const formData = new FormData();

    formData.append('files', file);
    formData.append('params', '{}');

    submitButton.disabled = true;
    csvFile.disabled = true;

    showUploadMessage('Отправка файла...', '');

    try {
        const response = await fetch('/api/jobs', {
            method: 'POST',
            body: formData
        });

        if (response.status === 413) {
            throw new Error('Размер файла превышает 10 МиБ.');
        }

        const data = await response.json().catch(() => null);

        if (!response.ok) {
            throw new Error(
                translateError(data?.error || `Ошибка HTTP ${response.status}`)
            );
        }

        if (!data?.id) {
            throw new Error('Некорректный ответ сервера');
        }

        clearTimeout(pollTimer);

        currentJobId = data.id;

        showUploadMessage(
            'Файл успешно загружен. Задание создано.',
            'success'
        );

        uploadForm.reset();

        currentJob.textContent = 'Получение состояния задания...';

        loadJobs();
        pollCurrentJob();
    } catch (error) {
        showUploadMessage(
            'Ошибка: ' + translateError(error),
            'error'
        );
    } finally {
        submitButton.disabled = false;
        csvFile.disabled = false;
    }
});

refreshButton.addEventListener('click', loadJobs);

checkHealth();
loadJobs();

setInterval(checkHealth, 5000);