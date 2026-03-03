# Настройка домена и CI/CD для `beriohapkybot.ru`

Ниже шаги один раз на сервере `213.159.215.207`, затем деплой будет автоматическим при `git push` в `main`.

## 1) Подготовка сервера

```bash
sudo apt update
sudo apt install -y git docker.io docker-compose-plugin nginx certbot python3-certbot-nginx
sudo systemctl enable --now docker
```

## 2) Клонировать проект

```bash
sudo mkdir -p /opt/beriohapky
sudo chown -R $USER:$USER /opt/beriohapky
cd /opt/beriohapky
git clone https://github.com/Danya11111/beriohapky.git app
cd app
```

## 3) Проверить `backend/.env` на сервере

Должно быть:

- `API_URL=https://beriohapkybot.ru`
- `WEBAPP_URL=https://beriohapkybot.ru`
- `CORS_ORIGIN=https://beriohapkybot.ru`

## 4) Первый запуск контейнеров

```bash
cd /opt/beriohapky/app
docker compose up -d --build
```

## 5) Nginx для домена

```bash
sudo cp deploy/nginx/beriohapkybot.ru.conf /etc/nginx/sites-available/beriohapkybot.ru.conf
sudo ln -sf /etc/nginx/sites-available/beriohapkybot.ru.conf /etc/nginx/sites-enabled/beriohapkybot.ru.conf
sudo nginx -t
sudo systemctl reload nginx
```

## 6) SSL (Let's Encrypt)

```bash
sudo certbot --nginx -d beriohapkybot.ru -d www.beriohapkybot.ru --redirect -m daniil.arhipov.2005@gmail.com --agree-tos -n
```

## 7) GitHub Secrets для автодеплоя

В репозитории: **Settings -> Secrets and variables -> Actions -> New repository secret**

- `SSH_HOST` = `213.159.215.207`
- `SSH_PORT` = `22`
- `SSH_USER` = `root` (или ваш deploy-пользователь)
- `SSH_PRIVATE_KEY` = приватный ключ, который имеет доступ к серверу
- `APP_DIR` = `/opt/beriohapky/app`

После этого workflow `.github/workflows/deploy.yml` будет:

1. Проверять сборку frontend/backend.
2. Подключаться по SSH.
3. Делать `git reset --hard origin/main`.
4. Пересобирать и запускать контейнеры.

## 8) Проверка

```bash
for i in {1..30}; do
  code=$(curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:3000/health || true)
  if [ "$code" = "200" ]; then
    echo "Backend healthy"
    break
  fi
  echo "Waiting backend health... ($i/30, got $code)"
  sleep 2
done

curl -sSI https://beriohapkybot.ru/ | sed -n '1,35p'
curl -sS https://beriohapkybot.ru/health
docker compose ps
```

Проверяйте заголовки/домен только после того, как локальный `http://127.0.0.1:3000/health` стал `200`.
Если проверить слишком рано сразу после `docker compose up -d --build backend`, можно получить временный `502 Bad Gateway`.


mkdir -p /root/.ssh
chmod 700 /root/.ssh
echo "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFsaVyAcr9478iEG8fWGnMGa7WMEfA/0O9ehbXWeGU6O github-actions" >> /root/.ssh/authorized_keys
chmod 600 /root/.ssh/authorized_keys