const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('database.sqlite');
db.serialize(() => {
    db.all("SELECT name FROM sqlite_master WHERE type='table'", (err, rows) => {
        if (err) throw err;
        rows.forEach(r => {
            db.all(`PRAGMA table_info(${r.name})`, (err, cols) => {
                console.log(r.name, cols.map(c => c.name).join(', '));
            });
        });
    });
});
