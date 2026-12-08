#!/usr/bin/env bash

set -euo pipefail

PROJECT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_OWNER="$(stat -c '%U' "$PROJECT_DIR")"
SERVICE_USER="filelab"

echo "========================================"
echo " FileLab-40 — установка приложения"
echo "========================================"
echo "Каталог проекта: $PROJECT_DIR"
echo "Владелец проекта: $PROJECT_OWNER"

cd "$PROJECT_DIR"

if [[ "$EUID" -eq 0 ]]; then
    echo "Запускайте установщик от обычного пользователя с правами sudo."
    exit 1
fi

if [[ ! -f package.json || ! -f package-lock.json ]]; then
    echo "Ошибка: отсутствуют файлы проекта."
    exit 1
fi

echo
echo "[1/6] Проверка системного окружения"

if [[ ! -f /etc/os-release ]]; then
    echo "Ошибка: не удалось определить операционную систему."
    exit 1
fi

source /etc/os-release

if [[ "$ID" != "ubuntu" || "$VERSION_ID" != "24.04" ]]; then
    echo "Ошибка: установщик рассчитан на Ubuntu 24.04 LTS."
    exit 1
fi

if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
    echo "Ошибка: необходимо предварительно установить Node.js 24 и npm."
    exit 1
fi

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"

if [[ "$NODE_MAJOR" != "24" ]]; then
    echo "Ошибка: требуется Node.js версии 24."
    exit 1
fi

sudo -v

echo "Установка системных зависимостей..."

sudo apt-get update
sudo apt-get install -y nginx sqlite3 acl curl

echo "Системные зависимости готовы."

echo
echo "[2/6] Настройка системного пользователя"

if id "$SERVICE_USER" >/dev/null 2>&1; then
    echo "Пользователь $SERVICE_USER уже существует."
else
    sudo useradd \
        --system \
        --user-group \
        --no-create-home \
        --shell /usr/sbin/nologin \
        "$SERVICE_USER"

    echo "Пользователь $SERVICE_USER создан."
fi

echo
echo "[3/6] Установка зависимостей приложения"

echo "Остановка существующих служб FileLab-40..."

for service in filelab-api.service filelab-worker.service; do
    if systemctl is-active --quiet "$service"; then
        sudo systemctl stop "$service"
    fi
done

echo "Установка зависимостей npm..."
npm ci

echo "Запуск модульных тестов..."
npm test

echo "Зависимости установлены, тесты пройдены."

echo
echo "[4/6] Настройка прав доступа"

PARENT_DIR="$(dirname "$PROJECT_DIR")"

while [[ "$PARENT_DIR" != "/" ]]; do
    sudo setfacl -m "u:$SERVICE_USER:--x" "$PARENT_DIR"
    PARENT_DIR="$(dirname "$PARENT_DIR")"
done

sudo setfacl -m "u:$SERVICE_USER:--x" "$PROJECT_DIR"

sudo setfacl -R -m "u:$SERVICE_USER:rX" \
    src public node_modules

mkdir -p data/uploads data/results

sudo setfacl -R -m "u:$SERVICE_USER:rwX" data

sudo find data -type d -exec setfacl -m \
    "d:u:$SERVICE_USER:rwx,d:u:$PROJECT_OWNER:rwx" {} +

sudo -u "$SERVICE_USER" test -r src/server.mjs
sudo -u "$SERVICE_USER" test -r src/worker.mjs
sudo -u "$SERVICE_USER" test -w data

echo "Права доступа успешно настроены."

echo
echo "[5/6] Настройка системных служб"

NODE_BIN="$(command -v node)"

for service in filelab-api.service filelab-worker.service; do
    if [[ -f "/etc/systemd/system/$service" ]]; then
        sudo cp -a "/etc/systemd/system/$service" \
            "/var/backups/$service.$(date +%Y%m%d-%H%M%S).bak"
    fi
done

sudo tee /etc/systemd/system/filelab-api.service >/dev/null <<EOF
[Unit]
Description=FileLab-40 API Server
After=network.target

[Service]
Type=simple
User=$SERVICE_USER
WorkingDirectory=$PROJECT_DIR
ExecStart="$NODE_BIN" "$PROJECT_DIR/src/server.mjs"
Environment=NODE_ENV=production
Restart=on-failure
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF

sudo tee /etc/systemd/system/filelab-worker.service >/dev/null <<EOF
[Unit]
Description=FileLab-40 Background Worker
After=network.target

[Service]
Type=simple
User=$SERVICE_USER
WorkingDirectory=$PROJECT_DIR
ExecStart="$NODE_BIN" "$PROJECT_DIR/src/worker.mjs"
Environment=NODE_ENV=production
Environment=FILELAB_RECOVER=1
Restart=on-failure
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF

echo "Проверка конфигураций systemd..."

sudo systemd-analyze verify \
    /etc/systemd/system/filelab-api.service \
    /etc/systemd/system/filelab-worker.service

sudo systemctl daemon-reload

for service in filelab-api.service filelab-worker.service; do
    sudo systemctl enable "$service"
    sudo systemctl start "$service"

    if ! systemctl is-active --quiet "$service"; then
        echo "Ошибка запуска службы: $service"
        exit 1
    fi
done

echo "Системные службы настроены."

echo
echo "[6/6] Настройка Nginx и проверка приложения"

NGINX_CONFIG="/etc/nginx/sites-available/filelab-40"

if [[ -f "$NGINX_CONFIG" ]]; then
    sudo cp -a "$NGINX_CONFIG" \
        "/var/backups/filelab-nginx.$(date +%Y%m%d-%H%M%S).bak"
fi

sudo install -m 644 deploy/filelab-nginx.conf "$NGINX_CONFIG"

sudo ln -sfn "$NGINX_CONFIG" \
    /etc/nginx/sites-enabled/filelab-40

if [[ -L /etc/nginx/sites-enabled/default ]]; then
    sudo unlink /etc/nginx/sites-enabled/default
fi

sudo nginx -t

sudo systemctl enable --now nginx
sudo systemctl reload nginx

echo "Проверка состояния служб..."

systemctl is-active \
    nginx \
    filelab-api.service \
    filelab-worker.service

echo "Проверка доступности API..."

curl --fail --silent --show-error \
    --retry 5 --retry-delay 1 --retry-connrefused \
    http://127.0.0.1/api/health

echo
echo "========================================"
echo " Установка FileLab-40 завершена"
echo " Адрес приложения: http://127.0.0.1/"
echo "========================================"