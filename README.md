# URL Shortener (лабораторна робота 6)

Сервіс скорочення посилань на Express.js + PostgreSQL (Docker).

## Запуск
1. Встановити Docker.
2. Скопіювати `.env.sample` у `.env` і вказати пароль:
   `cp .env.sample .env`
3. Запустити: `docker compose up --build`
4. Документація API (Swagger UI): http://localhost:8080/docs
5. Перевірка: http://localhost:8080/health

## Зупинка
`docker compose down` (дані зберігаються).
`docker compose down --volumes` (видаляє і дані).