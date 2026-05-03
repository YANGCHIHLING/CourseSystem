const fs = require('fs');
const path = require('path');

const schemaPath = path.join(__dirname, 'setup_db_sqlite.sql');
const dbPath = path.join(__dirname, 'database.sqlite');

async function initialize() {
    console.log('正在初始化 SQLite 資料庫...');
    
    // 如果資料庫檔案已存在，先刪除以確保乾淨開始
    if (fs.existsSync(dbPath)) {
        console.log('刪除舊的資料庫檔案...');
        try {
            fs.unlinkSync(dbPath);
        } catch (e) {
            console.error('無法刪除檔案，可能被鎖定:', e.message);
            // 如果刪除失敗，我們嘗試繼續 (可能是權限問題而非鎖定)
        }
    }

    // 延遲載入 db，確保 unlink 先執行
    const { db } = require('./db');
    const schema = fs.readFileSync(schemaPath, 'utf8');
    
    db.exec(schema, (err) => {
        if (err) {
            console.error('初始化失敗:', err.message);
            process.exit(1);
        } else {
            console.log('SQLite 資料庫初始化成功！');
            db.close();
            process.exit(0);
        }
    });
}

initialize();
