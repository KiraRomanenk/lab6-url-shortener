require('dotenv').config();
const fs = require('fs');
const express = require('express');
const yaml = require('js-yaml');
const swaggerUi = require('swagger-ui-express');
const db = require('./db');

const app = express();
const PORT = process.env.PORT || 8080;
const BASE_URL = process.env.BASE_URL || 'http://localhost:' + PORT;

// Ці слова не можна брати як короткий код: вони зайняті шляхами сервера
const RESERVED = ['api', 'docs', 'health'];
const LETTERS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

// Поля, які ми беремо з таблиці (original_url перейменовуємо на url)
const FIELDS = 'code, original_url AS url, created_at, clicks';

app.use(express.json());

// Swagger UI будується з файлу openapi.yaml
const spec = yaml.load(fs.readFileSync('openapi.yaml', 'utf8'));
app.use('/docs', swaggerUi.serve, swaggerUi.setup(spec));

// Однакова відповідь з помилкою для всіх операцій
function sendError(res, status, error, message) {
  res.status(status).json({ error: error, message: message });
}

// Адреса правильна, якщо це текст, який можна розібрати як http/https
function isValidUrl(text) {
  if (typeof text !== 'string' || text.length > 2048) {
    return false;
  }
  try {
    const u = new URL(text);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch (err) {
    return false;
  }
}

// Alias правильний: 3-20 символів, дозволені літери, цифри, _ і -, не зарезервоване слово
function isValidAlias(text) {
  if (typeof text !== 'string') {
    return false;
  }
  if (!/^[A-Za-z0-9_-]{3,20}$/.test(text)) {
    return false;
  }
  if (RESERVED.includes(text.toLowerCase())) {
    return false;
  }
  return true;
}

// Випадковий код із 6 символів
function randomCode() {
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += LETTERS[Math.floor(Math.random() * LETTERS.length)];
  }
  return code;
}

// Перетворює рядок із бази на відповідь API
function makeLink(row) {
  return {
    code: row.code,
    shortUrl: BASE_URL + '/' + row.code,
    url: row.url,
    createdAt: row.created_at,
    clicks: row.clicks
  };
}

// Додає запис у базу. Якщо код вже є, база кидає помилку з кодом 23505
function insertLink(code, url) {
  return db.one(
    `INSERT INTO links (code, original_url) VALUES ($1, $2) RETURNING ${FIELDS}`,
    [code, url]
  );
}
// маршрути
app.get('/health', async (req, res) => {
  try {
    await db.one('SELECT 1 AS ok');
    res.json({ status: 'ok', database: 'up' });
  } catch (err) {
    res.status(503).json({ status: 'error', database: 'down' });
  }
});

// Створити посилання
app.post('/api/links', async (req, res) => {
  const body = req.body || {};

  if (!isValidUrl(body.url)) {
    return sendError(res, 400, 'INVALID_URL', 'Адреса має бути коректним http або https посиланням');
  }

  let row = null;

  if (body.alias !== undefined) {
    // Користувач запропонував свій alias
    if (!isValidAlias(body.alias)) {
      return sendError(res, 400, 'INVALID_ALIAS', 'Alias: 3-20 символів (літери, цифри, _ і -), не api, docs, health');
    }
    try {
      row = await insertLink(body.alias, body.url);
    } catch (err) {
      if (err.code === '23505') {
        return sendError(res, 409, 'ALIAS_TAKEN', 'Такий alias уже зайнятий');
      }
      throw err;
    }
  } else {
    // Генеруємо код самі. Якщо випадково збігся, пробуємо ще (до 5 разів)
    for (let i = 0; i < 5 && row === null; i++) {
      try {
        row = await insertLink(randomCode(), body.url);
      } catch (err) {
        if (err.code !== '23505') {
          throw err;
        }
      }
    }
    if (row === null) {
      return sendError(res, 500, 'SERVER_ERROR', 'Не вдалося згенерувати код');
    }
  }

  res.status(201).location('/api/links/' + row.code).json(makeLink(row));
});

// Список усіх посилань
app.get('/api/links', async (req, res) => {
  const rows = await db.any(`SELECT ${FIELDS} FROM links ORDER BY created_at DESC`);
  res.json(rows.map(makeLink));
});

// Одне посилання
app.get('/api/links/:code', async (req, res) => {
  const row = await db.oneOrNone(`SELECT ${FIELDS} FROM links WHERE code = $1`, [req.params.code]);
  if (row === null) {
    return sendError(res, 404, 'NOT_FOUND', 'Посилання не знайдено');
  }
  res.json(makeLink(row));
});

// Змінити оригінальну адресу
app.patch('/api/links/:code', async (req, res) => {
  const body = req.body || {};

  if (!isValidUrl(body.url)) {
    return sendError(res, 400, 'INVALID_URL', 'Адреса має бути коректним http або https посиланням');
  }

  const row = await db.oneOrNone(
    `UPDATE links SET original_url = $1 WHERE code = $2 RETURNING ${FIELDS}`,
    [body.url, req.params.code]
  );
  if (row === null) {
    return sendError(res, 404, 'NOT_FOUND', 'Посилання не знайдено');
  }
  res.json(makeLink(row));
});

// Видалити посилання
app.delete('/api/links/:code', async (req, res) => {
  const result = await db.result('DELETE FROM links WHERE code = $1', [req.params.code]);
  if (result.rowCount === 0) {
    return sendError(res, 404, 'NOT_FOUND', 'Посилання не знайдено');
  }
  res.status(204).end();
});

// Перехід за коротким посиланням (має бути останнім маршрутом)
app.get('/:code', async (req, res) => {
  // Один запит: збільшуємо лічильник і одразу отримуємо оригінальну адресу
  const row = await db.oneOrNone(
    'UPDATE links SET clicks = clicks + 1 WHERE code = $1 RETURNING original_url',
    [req.params.code]
  );
  if (row === null) {
    return sendError(res, 404, 'NOT_FOUND', 'Посилання не знайдено');
  }
  res.redirect(302, row.original_url);
});

// ОБРОБНИК ПОМИЛОК 
app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') {
    return sendError(res, 400, 'INVALID_JSON', 'Тіло запиту не є коректним JSON');
  }
  console.error(err);
  sendError(res, 500, 'SERVER_ERROR', 'Внутрішня помилка сервера');
});

app.listen(PORT, () => {
  console.log('Server started on port ' + PORT);
});