const express = require('express');
const cors = require('cors');
require('dotenv').config();
const { query, run, get } = require('./db');
const path = require('path');
const bcrypt = require('bcryptjs');
const fs = require('fs');

const app = express();
app.use(cors());
app.use(express.json());

// 打包成 exe 後，使用 exe 所在路徑為基底，確保能找到外部資料夾
const baseDir = process.pkg ? path.dirname(process.execPath) : __dirname;
app.use(express.static(path.join(baseDir, 'public')));

// 每次伺服器啟動時產生唯一 ID，用於前端判斷是否需要清除登入狀態
const SERVER_STARTUP_TOKEN = Date.now().toString(36) + Math.random().toString(36).slice(2);

app.get('/api/server-token', (req, res) => {
    res.json({ token: SERVER_STARTUP_TOKEN });
});

// ─── 密碼文件同步工具函式 ─────────────────────────────────────────────────
const ADMIN_PWD_FILE = path.join(baseDir, 'admin_passwords.txt');
const USER_PWD_FILE  = path.join(baseDir, 'user_passwords.txt');

function updatePasswordFile(filePath, account, newPassword) {
    try {
        let content = '';
        if (fs.existsSync(filePath)) {
            content = fs.readFileSync(filePath, 'utf8');
        }
        const lines = content.split('\n');
        const accountEscaped = account.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const regex = new RegExp(`^帳號: ${accountEscaped}\\s+\\|.*$`, 'm');
        const newLine = `帳號: ${account.padEnd(10)}| 目前密碼: ${newPassword}`;

        if (regex.test(content)) {
            const updated = content.replace(regex, newLine);
            fs.writeFileSync(filePath, updated, 'utf8');
        } else {
            // 新增一行
            const trimmed = content.trimEnd();
            fs.writeFileSync(filePath, trimmed + (trimmed ? '\n' : '') + newLine + '\n', 'utf8');
        }
    } catch (err) {
        console.error('無法更新密碼文件:', err.message);
    }
}

// ─── 課程 API ─────────────────────────────────────────────────────────────
app.get('/api/courses', async (req, res) => {
    try {
        const rows = await query(`
            SELECT 
                o.offering_id, c.course_id, 
                COALESCE(o.offering_code, c.course_code) as course_code, 
                COALESCE(o.offering_name, c.course_name) as course_name, 
                c.credit, c.department, o.capacity,
                o.professor, o.location, o.status,
                (SELECT COUNT(*) FROM Enrollments e WHERE e.offering_id = o.offering_id AND e.status = 'Enrolled') as enrolled_count,
                (SELECT group_concat(s, ',') FROM (SELECT DISTINCT CAST(cs.weekday AS TEXT) || '-' || CAST(cs.period_start AS TEXT) || '-' || CAST(cs.period_end AS TEXT) as s FROM Course_Schedule cs WHERE cs.offering_id = o.offering_id) t) as schedule_str
            FROM Course_Offering o
            JOIN Courses c ON o.course_id = c.course_id
        `);
        res.json({ success: true, data: rows });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// ─── 登入 ─────────────────────────────────────────────────────────────────
app.post('/api/login', async (req, res) => {
    try {
        const { account, password } = req.body;
        const user = await get(`
                SELECT u.user_id, u.account, u.password, u.role, u.status, s.student_id, s.name, s.credit_min, s.credit_max
                FROM Users u
                LEFT JOIN Students s ON u.user_id = s.user_id
                WHERE u.account = ?
            `, [account]);
            
        if (!user) {
            return res.status(401).json({ success: false, message: '帳號或密碼錯誤' });
        }
        if (user.status === 'inactive' || user.status === 'disabled' || user.is_deleted) {
            return res.status(401).json({ success: false, message: '此帳號已被停用' });
        }
        
        const match = await bcrypt.compare(password, user.password);
        if (!match) {
            return res.status(401).json({ success: false, message: '帳號或密碼錯誤' });
        }
        
        res.json({ success: true, data: {
            user_id: user.user_id, account: user.account, role: user.role, status: user.status,
            name: user.name, student_id: user.student_id, credit_min: user.credit_min, credit_max: user.credit_max
        }});
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// ─── 取得下一個可用的管理員推薦帳號 (從 T112003 開始) ───────────────────
app.get('/api/admin/next-account', async (req, res) => {
    try {
        let num = 3;
        while (true) {
            const account = `T112${String(num).padStart(3, '0')}`;
            const existing = await get('SELECT user_id FROM Users WHERE account = ?', [account]);
            if (!existing) {
                return res.json({ success: true, account });
            }
            num++;
            if (num > 999) {
                return res.status(400).json({ success: false, message: '無法找到可用的帳號' });
            }
        }
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// ─── 新增管理員（任何 staff 或 super_admin 都可以） ─────────────────────
app.post('/api/admin/create-admin', async (req, res) => {
    try {
        const { account, password } = req.body;
        if (!account || !password) {
            return res.status(400).json({ success: false, message: '請提供帳號與密碼' });
        }

        const existing = await get('SELECT user_id FROM Users WHERE account = ?', [account]);
        if (existing) {
            return res.status(400).json({ success: false, message: '此帳號已存在' });
        }

        const hashedPassword = await bcrypt.hash(password, 10);
        await run("INSERT INTO Users (account, password, role, status) VALUES (?, ?, 'staff', 'active')", [account, hashedPassword]);

        // 同步寫入 admin_passwords.txt
        updatePasswordFile(ADMIN_PWD_FILE, account, password);

        res.json({ success: true, message: '新增管理員成功' });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// ─── 刪除管理員（僅 super_admin 可操作） ────────────────────────────────
app.post('/api/admin/delete-admin', async (req, res) => {
    try {
        const { account, callerAccount, callerPassword } = req.body;
        if (!account || !callerPassword) {
            return res.status(400).json({ success: false, message: '請提供帳號與確認密碼' });
        }

        // 驗證操作者是否為 super_admin
        if (!callerAccount) {
            return res.status(403).json({ success: false, message: '無操作權限' });
        }
        const caller = await get("SELECT password, role FROM Users WHERE account = ?", [callerAccount]);
        if (!caller || caller.role !== 'super_admin') {
            return res.status(403).json({ success: false, message: '只有最高權限管理員可以刪除帳號' });
        }

        // 驗證操作者的密碼
        const match = await bcrypt.compare(callerPassword, caller.password);
        if (!match) {
            return res.status(401).json({ success: false, message: '您的密碼錯誤，拒絕刪除' });
        }

        // 禁止刪除自己
        if (account === callerAccount) {
            return res.status(403).json({ success: false, message: '無法刪除自己的帳號' });
        }

        const target = await get("SELECT user_id, role FROM Users WHERE account = ?", [account]);
        if (!target) {
            return res.status(404).json({ success: false, message: '查無此管理員帳號' });
        }
        if (target.role === 'student') {
            return res.status(400).json({ success: false, message: '無法刪除學生帳號' });
        }
        if (target.role === 'super_admin') {
            return res.status(403).json({ success: false, message: '最高權限管理員不得刪除其他最高權限管理員' });
        }

        await run("UPDATE Users SET status = 'inactive', is_deleted = 1 WHERE user_id = ?", [target.user_id]);
        res.json({ success: true, message: '管理員已成功刪除(停用)' });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// ─── 學生修改自己密碼 ─────────────────────────────────────────────────────
app.post('/api/change-password', async (req, res) => {
    try {
        const { userId, oldPassword, newPassword } = req.body;
        if (!userId || !oldPassword || !newPassword) {
            return res.status(400).json({ success: false, message: '請提供完整資訊' });
        }

        const user = await get('SELECT account, password, role FROM Users WHERE user_id = ?', [userId]);

        if (!user) {
            return res.status(404).json({ success: false, message: '找不到使用者' });
        }

        const match = await bcrypt.compare(oldPassword, user.password);
        if (!match) {
            return res.status(401).json({ success: false, message: '舊密碼錯誤' });
        }

        const hashedNew = await bcrypt.hash(newPassword, 10);
        await run('UPDATE Users SET password = ? WHERE user_id = ?', [hashedNew, userId]);

        // 同步更新密碼文件
        if (user.role === 'student') {
            updatePasswordFile(USER_PWD_FILE, user.account, newPassword);
        } else {
            updatePasswordFile(ADMIN_PWD_FILE, user.account, newPassword);
        }

        res.json({ success: true, message: '密碼修改成功' });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// ─── 管理員修改自己的密碼 ────────────────────────────────────────────────
app.post('/api/admin/change-password', async (req, res) => {
    try {
        const { userId, oldPassword, newPassword } = req.body;
        if (!userId || !oldPassword || !newPassword) {
            return res.status(400).json({ success: false, message: '請提供完整資訊' });
        }

        const user = await get('SELECT account, password, role FROM Users WHERE user_id = ?', [userId]);
        if (!user) {
            return res.status(404).json({ success: false, message: '找不到使用者' });
        }
        if (!['staff', 'super_admin'].includes(user.role)) {
            return res.status(403).json({ success: false, message: '無操作權限' });
        }

        const match = await bcrypt.compare(oldPassword, user.password);
        if (!match) {
            return res.status(401).json({ success: false, message: '舊密碼錯誤' });
        }

        const hashedNew = await bcrypt.hash(newPassword, 10);
        await run('UPDATE Users SET password = ? WHERE user_id = ?', [hashedNew, userId]);

        // 同步更新 admin_passwords.txt
        updatePasswordFile(ADMIN_PWD_FILE, user.account, newPassword);

        res.json({ success: true, message: '密碼修改成功' });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

app.get('/api/schedule/:studentId', async (req, res) => {
    try {
        const rows = await query(`
                SELECT DISTINCT cs.weekday, cs.period_start, cs.period_end, c.course_name
                FROM Enrollments e
                JOIN Course_Offering o ON e.offering_id = o.offering_id
                JOIN Courses c ON o.course_id = c.course_id
                JOIN Course_Schedule cs ON o.offering_id = cs.offering_id
                WHERE e.student_id = ? AND e.status = 'Enrolled'
            `, [req.params.studentId]);
        res.json({ success: true, data: rows });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// ─── Administrative Endpoints (For Staff) ────────────────────────────────

app.get('/api/admin/students', async (req, res) => {
    try {
        const rows = await query(`
            SELECT u.user_id, u.account, s.student_id, s.name, s.department, s.grade, u.status
            FROM Users u
            JOIN Students s ON u.user_id = s.user_id
            WHERE u.role = 'student'
        `);
        res.json({ success: true, data: rows });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

app.post('/api/admin/student/toggle-status', async (req, res) => {
    try {
        const { userId, status } = req.body;
        // Verify user is a student
        const user = await query('SELECT role FROM Users WHERE user_id = ?', [userId]);
        if (user.length === 0 || user[0].role !== 'student') {
            return res.status(400).json({ success: false, message: 'Invalid user or not a student' });
        }
        await run('UPDATE Users SET status = ? WHERE user_id = ?', [status, userId]);
        res.json({ success: true, message: '學生狀態已切換' });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

app.post('/api/admin/reset-password', async (req, res) => {
    try {
        const { userId, newPassword } = req.body;
        if (!userId || !newPassword) {
            return res.status(400).json({ success: false, message: '請提供使用者ID與新密碼' });
        }
        const hashedPassword = await bcrypt.hash(newPassword, 10);
        await run('UPDATE Users SET password = ? WHERE user_id = ?', [hashedPassword, userId]);
        res.json({ success: true, message: '密碼重設成功' });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// 管理員重設學生密碼（admin/user/update），同步更新 user_passwords.txt
app.post('/api/admin/user/update', async (req, res) => {
    try {
        const { userId, account, password } = req.body;
        if (!userId) return res.status(400).json({ success: false, message: '遺失使用者ID' });
        
        if (account) {
            await run('UPDATE Users SET account = ? WHERE user_id = ?', [account, userId]);
        }
        if (password) {
            const hashedPassword = await bcrypt.hash(password, 10);
            await run('UPDATE Users SET password = ? WHERE user_id = ?', [hashedPassword, userId]);

            // 同步更新密碼文件（取得該 user 的帳號）
            const targetUser = await get('SELECT account, role FROM Users WHERE user_id = ?', [userId]);
            if (targetUser) {
                const pwdFile = targetUser.role === 'student' ? USER_PWD_FILE : ADMIN_PWD_FILE;
                updatePasswordFile(pwdFile, account || targetUser.account, password);
            }
        }
        res.json({ success: true, message: '使用者資料已更新' });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

app.get('/api/admin/course/:id/export', async (req, res) => {
    try {
        const offeringId = req.params.id;
        const rows = await query(`
            SELECT 
                s.student_no, 
                s.name, 
                s.department 
            FROM Enrollments e
            JOIN Students s ON e.student_id = s.student_id
            JOIN Users u ON s.user_id = u.user_id
            WHERE e.offering_id = ? AND e.status = 'Enrolled'
        `, [offeringId]);
        res.json({ success: true, data: rows });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// ─── 排課字串解析工具 ─────────────────────────────────────────────────────
// 格式：每條 "星期-起始節-結束節"，多天用逗號分隔，如 "1-1-3" 或 "1-1-2,3-1-2"
function parseSchedStr(schedStr) {
    return (schedStr || '').split(',').map(s => s.trim()).filter(s => s)
        .map(s => {
            const [w, st, en] = s.split('-').map(Number);
            return { weekday: w, period_start: st, period_end: en };
        }).filter(e => e.weekday && e.period_start && e.period_end && e.period_start <= e.period_end);
}
function calcCreditFromSched(schedStr) {
    return parseSchedStr(schedStr).reduce((sum, e) => sum + (e.period_end - e.period_start + 1), 0);
}

app.post('/api/admin/course/add', async (req, res) => {
    try {
        const { code, name, dept, prof, loc, cap, sched } = req.body;

        const entries = parseSchedStr(sched);
        if (entries.length === 0) {
            return res.status(400).json({ success: false, message: '上課時間格式錯誤，請使用「星期-起始節-結束節」格式' });
        }
        const credit = calcCreditFromSched(sched);

        const courseRes = await run(
            'INSERT INTO Courses (course_code, course_name, credit, required_type, department) VALUES (?, ?, ?, "選修", ?)',
            [code, name, credit, dept]
        );
        const courseId = courseRes.id;

        const semester = await get('SELECT semester_id FROM Semesters WHERE is_current = 1');
        const offerRes = await run(
            'INSERT INTO Course_Offering (course_id, semester_id, capacity, professor, location) VALUES (?, ?, ?, ?, ?)',
            [courseId, semester.semester_id, cap, prof, loc]
        );
        const offeringId = offerRes.id;

        for (const e of entries) {
            await run(
                'INSERT INTO Course_Schedule (offering_id, weekday, period_start, period_end) VALUES (?, ?, ?, ?)',
                [offeringId, e.weekday, e.period_start, e.period_end]
            );
        }

        res.json({ success: true, message: `課程新增成功（自動計算學分: ${credit}）` });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

app.post('/api/admin/user/batch-add', async (req, res) => {
    try {
        const { users } = req.body;
        for (const u of users) {
            const hashedPwd = await bcrypt.hash('p1', 10);
            const userRes = await run(
                'INSERT INTO Users (account, password, role) VALUES (?, ?, "student")',
                [u.account, hashedPwd]
            );
            await run(
                'INSERT INTO Students (user_id, student_no, name, department, grade) VALUES (?, ?, ?, ?, ?)',
                [userRes.id, u.account, u.name, u.dept, u.grade]
            );
        }
        res.json({ success: true, message: `成功新增 ${users.length} 名學生` });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

app.get('/api/admin/student/:studentId/enrollments', async (req, res) => {
    try {
        const rows = await query(`
            SELECT e.enrollment_id, c.course_name, c.course_code, o.offering_id, c.credit, e.status, o.status as offering_status,
            (SELECT group_concat(s, ',') FROM (SELECT DISTINCT CAST(cs.weekday AS TEXT) || '-' || CAST(cs.period_start AS TEXT) || '-' || CAST(cs.period_end AS TEXT) as s FROM Course_Schedule cs WHERE cs.offering_id = o.offering_id) t) as schedule_str
            FROM Enrollments e
            JOIN Course_Offering o ON e.offering_id = o.offering_id
            JOIN Courses c ON o.course_id = c.course_id
            WHERE e.student_id = ? AND e.status = 'Enrolled'
        `, [req.params.studentId]);
        res.json({ success: true, data: rows });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

app.post('/api/admin/student/drop', async (req, res) => {
    try {
        const { enrollmentId } = req.body;
        await run('DELETE FROM Enrollments WHERE enrollment_id = ?', [enrollmentId]);
        res.json({ success: true, message: '已退選該課程' });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

app.post('/api/admin/course/update', async (req, res) => {
    try {
        const { offeringId, code, name, dept, prof, loc, cap, sched } = req.body;

        const entries = parseSchedStr(sched);
        if (entries.length === 0) {
            return res.status(400).json({ success: false, message: '上課時間格式錯誤' });
        }
        const credit = calcCreditFromSched(sched);

        const offering = await get('SELECT course_id FROM Course_Offering WHERE offering_id = ?', [offeringId]);
        await run(
            'UPDATE Courses SET course_code = ?, course_name = ?, credit = ?, department = ? WHERE course_id = ?',
            [code, name, credit, dept, offering.course_id]
        );

        await run(
            'UPDATE Course_Offering SET capacity = ?, professor = ?, location = ? WHERE offering_id = ?',
            [cap, prof, loc, offeringId]
        );

        // 刪除舊排課再寫入新的
        await run('DELETE FROM Course_Schedule WHERE offering_id = ?', [offeringId]);
        for (const e of entries) {
            await run(
                'INSERT INTO Course_Schedule (offering_id, weekday, period_start, period_end) VALUES (?, ?, ?, ?)',
                [offeringId, e.weekday, e.period_start, e.period_end]
            );
        }

        res.json({ success: true, message: `課程更新成功（自動計算學分: ${credit}）` });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

app.post('/api/admin/course/toggle-status', async (req, res) => {
    try {
        const { offeringId, status } = req.body;
        await run('UPDATE Course_Offering SET status = ? WHERE offering_id = ?', [status, offeringId]);
        res.json({ success: true, message: '課程狀態已切換' });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

app.post('/api/admin/course/batch-add', async (req, res) => {
    try {
        const { courses } = req.body;
        const semester = await get('SELECT semester_id FROM Semesters WHERE is_current = 1');
        
        for (const c of courses) {
            const courseRes = await run(
                'INSERT INTO Courses (course_code, course_name, credit, required_type, department) VALUES (?, ?, ?, "選修", ?)',
                [c.code, c.name, c.credit, c.dept]
            );
            const offerRes = await run(
                'INSERT INTO Course_Offering (course_id, semester_id, capacity, professor, location) VALUES (?, ?, ?, ?, ?)',
                [courseRes.id, semester.semester_id, c.cap, c.prof, c.loc]
            );
            const [w, s, e] = c.sched.split('-').map(Number);
            await run(
                'INSERT INTO Course_Schedule (offering_id, weekday, period_start, period_end) VALUES (?, ?, ?, ?)',
                [offerRes.id, w, s, e]
            );
        }
        res.json({ success: true, message: `成功新增 ${courses.length} 門課程` });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

app.post('/api/enroll', async (req, res) => {
    try {
        const { studentId, offeringId } = req.body;
        if (!studentId || !offeringId) {
            return res.status(400).json({ success: false, message: '請提供學生ID與開課ID' });
        }
        
        const scheduleConflicts = await query(`
                SELECT e.offering_id
                FROM Enrollments e
                JOIN Course_Schedule cs1 ON e.offering_id = cs1.offering_id
                JOIN Course_Schedule cs2 ON cs2.offering_id = ?
                WHERE e.student_id = ? AND e.status = 'Enrolled'
                  AND cs1.weekday = cs2.weekday
                  AND cs1.period_start <= cs2.period_end
                  AND cs1.period_end >= cs2.period_start
            `, [offeringId, studentId]);
            
        if (scheduleConflicts.length > 0) {
            return res.status(400).json({ success: false, message: '已有課程' });
        }

        const enrollment = await get('SELECT * FROM Enrollments WHERE student_id = ? AND offering_id = ?', [studentId, offeringId]);
            
        if (enrollment) {
            if (enrollment.status === 'Dropped') {
                await run("UPDATE Enrollments SET status = 'Enrolled', enroll_time = datetime('now', 'localtime') WHERE student_id = ? AND offering_id = ?", [studentId, offeringId]);
                return res.json({ success: true, message: '重新選課成功' });
            } else {
                return res.status(400).json({ success: false, message: '該學生已選修此課程' });
            }
        }
        
        await run("INSERT INTO Enrollments (student_id, offering_id, enroll_time, status) VALUES (?, ?, datetime('now', 'localtime'), 'Enrolled')", [studentId, offeringId]);
        res.json({ success: true, message: '選課成功' });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

app.get('/api/enrollments/:studentId', async (req, res) => {
    try {
        const rows = await query(`
                SELECT DISTINCT o.offering_id, c.course_name, c.credit, c.department, e.status, e.enroll_time, o.status as offering_status,
                       o.professor, o.location, o.capacity,
                (SELECT group_concat(s, ',') FROM (SELECT DISTINCT CAST(cs.weekday AS TEXT) || '-' || CAST(cs.period_start AS TEXT) || '-' || CAST(cs.period_end AS TEXT) as s FROM Course_Schedule cs WHERE cs.offering_id = o.offering_id) t) as schedule_str,
                       (SELECT COUNT(*) FROM Enrollments e2 WHERE e2.offering_id = o.offering_id AND e2.status = 'Enrolled') as enrolled_count
                FROM Enrollments e
                JOIN Course_Offering o ON e.offering_id = o.offering_id
                JOIN Courses c ON o.course_id = c.course_id
                WHERE e.student_id = ? AND e.status = 'Enrolled'
            `, [req.params.studentId]);
        res.json({ success: true, data: rows });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

app.post('/api/drop', async (req, res) => {
    try {
        const { studentId, offeringId } = req.body;
        const enrollment = await get("SELECT * FROM Enrollments WHERE student_id = ? AND offering_id = ? AND status = 'Enrolled'", [studentId, offeringId]);
            
        if (!enrollment) {
            return res.status(400).json({ success: false, message: '未選修此課程或已退選' });
        }
        
        await run("UPDATE Enrollments SET status = 'Dropped' WHERE student_id = ? AND offering_id = ?", [studentId, offeringId]);
        res.json({ success: true, message: '退選成功' });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

const PORT = 3002;
app.listen(PORT, '127.0.0.1', () => {
    console.log(`Server running on port ${PORT} with SQLite backend (Local Only)`);
});
