const sqlite3 = require('sqlite3').verbose();
const path = require('path');
require('dotenv').config();

// 打包成 exe 後，__dirname 會在虛擬目錄內，需用 process.execPath 找到 exe 所在資料夾
// 一般 node 執行時，process.pkg 不存在，使用 __dirname（原本邏輯）
const baseDir = process.pkg
    ? path.dirname(process.execPath)
    : __dirname;

// SQLite 資料庫檔案路徑（與 exe 同資料夾）
const dbPath = path.resolve(baseDir, 'database.sqlite');

const db = new sqlite3.Database(dbPath, (err) => {
    if (err) {
        console.error('SQLite 資料庫連線失敗:', err.message);
    } else {
        console.log('已連線至 SQLite 資料庫:', dbPath);
    }
});

/**
 * 執行 SQL 查詢並回傳多筆結果 (SELECT)
 */
function query(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) reject(err);
            else resolve(rows);
        });
    });
}

/**
 * 執行 SQL 命令 (INSERT, UPDATE, DELETE)
 */
function run(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function(err) {
            if (err) reject(err);
            else resolve({ id: this.lastID, changes: this.changes });
        });
    });
}

/**
 * 執行 SQL 查詢並回傳單筆結果
 */
function get(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => {
            if (err) reject(err);
            else resolve(row);
        });
    });
}

module.exports = {
    db, query, run, get
};
