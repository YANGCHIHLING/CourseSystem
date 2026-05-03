/**
 * 更新課程代號與課程名稱邏輯（修正版）：
 * - 單一開課：offering_code = course_code，offering_name = course_name（原始，不加後綴）
 * - 多個開課：offering_code = course_code + '-A'/'-B'，offering_name = 去掉原有(一)(二)後加上新的(一)(二)
 */
const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('./database.sqlite');

// 移除課程名稱末尾的 (一)(二)(三)... 等中文括號後綴
function stripSuffix(name) {
    return name.replace(/[(（][一二三四五六七八九十][)）]$/, '').trim();
}

db.serialize(() => {
    // 確保欄位存在
    db.run('ALTER TABLE Course_Offering ADD COLUMN offering_code TEXT', err => {
        if (err) console.log('offering_code already exists');
    });
    db.run('ALTER TABLE Course_Offering ADD COLUMN offering_name TEXT', err => {
        if (err) console.log('offering_name already exists');
    });

    db.all(`
        SELECT o.offering_id, c.course_code, c.course_name, c.course_id,
               ROW_NUMBER() OVER (PARTITION BY c.course_id ORDER BY o.offering_id) as rn,
               COUNT(*) OVER (PARTITION BY c.course_id) as total
        FROM Course_Offering o
        JOIN Courses c ON o.course_id = c.course_id
        ORDER BY c.course_id, o.offering_id
    `, [], (err, rows) => {
        if (err) { console.error(err); db.close(); return; }

        const suffixes = ['一', '二', '三', '四', '五'];

        let pending = rows.length;
        rows.forEach(row => {
            let code, name;
            const baseName = stripSuffix(row.course_name);

            if (row.total > 1) {
                const letter = String.fromCharCode(64 + row.rn);
                const suffix = suffixes[row.rn - 1] || row.rn;
                code = `${row.course_code}-${letter}`;
                name = `${baseName}(${suffix})`;
            } else {
                // 唯一開課：保持原名（不額外加後綴），代號不變
                code = row.course_code;
                name = baseName; // 也把原有的多餘括號去掉（如 AR101 建築設計(一) 若只有一班，就顯示「建築設計」）
            }

            db.run(
                'UPDATE Course_Offering SET offering_code = ?, offering_name = ? WHERE offering_id = ?',
                [code, name, row.offering_id],
                () => {
                    pending--;
                    if (pending === 0) {
                        console.log('Done! Updated', rows.length, 'rows');
                        db.all(`
                            SELECT o.offering_id, o.offering_code, o.offering_name, o.professor
                            FROM Course_Offering o
                            JOIN Courses c ON o.course_id = c.course_id
                            WHERE c.course_code IN ('CS101', 'CS102', 'CS103', 'EE102', 'AR101')
                            ORDER BY c.course_code, o.offering_id
                        `, [], (e, r) => {
                            console.log('Sample check:', JSON.stringify(r, null, 2));
                            db.close();
                        });
                    }
                }
            );
        });
    });
});
