// Підключення до бази даних
const pgp = require('pg-promise')();

// Адреса бази береться зі змінної оточення (її задає compose.yaml)
const db = pgp(process.env.DATABASE_URL);

module.exports = db;