const { query } = require('./db');

query('SELECT sqlite_version() as version')
    .then(rows => {
        console.log('Connected to SQLite version:', rows[0].version);
        process.exit(0);
    })
    .catch(err => {
        console.error('Failed to connect to SQLite:', err);
        process.exit(1);
    });
