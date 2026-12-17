const mysql = require('mysql2/promise');

const pool = process.env.DATABASE_URL
  ? mysql.createPool(process.env.DATABASE_URL)
  : {
      query: async () => {
        throw new Error('DATABASE_URL is not configured');
      },
    };

if (process.env.DATABASE_URL) {
  // Test the connection
  pool.query('SELECT 1')
    .then(() => console.log('Connected to MySQL'))
    .catch(err => console.error('Connection error:', err));
}

module.exports = pool;
