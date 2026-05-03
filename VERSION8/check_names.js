const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('./database.sqlite');
db.all("SELECT course_id, course_code, course_name FROM Courses WHERE course_name LIKE '%(%)' ORDER BY course_code LIMIT 15", [], (err, r) => {
    console.log(JSON.stringify(r, null, 2));
    db.close();
});
