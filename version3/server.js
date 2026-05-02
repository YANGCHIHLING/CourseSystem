const express = require('express');
const cors = require('cors');
require('dotenv').config();
const { query, run, get } = require('./db');
const path = require('path');
const bcrypt = require('bcrypt');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/courses', async (req, res) => {
    try {
        const rows = await query(`
            SELECT 
                o.offering_id, c.course_id, 
                COALESCE(o.offering_code, c.course_code) as course_code, 
                COALESCE(o.offering_name, c.course_name) as course_name, 
                c.credit, c.department, o.capacity,
                o.professor, o.location,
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

        res.json({ success: true, message: '新增管理員成功' });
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
        
        // 檢查衝堂 (Schedule conflict)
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
        
        // 寫入選課紀錄
        await run("INSERT INTO Enrollments (student_id, offering_id, enroll_time, status) VALUES (?, ?, datetime('now', 'localtime'), 'Enrolled')", [studentId, offeringId]);
            
        res.json({ success: true, message: '選課成功' });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

app.get('/api/enrollments/:studentId', async (req, res) => {
    try {
        const rows = await query(`
                SELECT DISTINCT o.offering_id, c.course_name, c.credit, c.department, e.status, e.enroll_time,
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

app.post('/api/change-password', async (req, res) => {
    try {
        const { userId, oldPassword, newPassword } = req.body;
        if (!userId || !oldPassword || !newPassword) {
            return res.status(400).json({ success: false, message: '請提供完整資訊' });
        }

        const user = await get('SELECT password FROM Users WHERE user_id = ?', [userId]);

        if (!user) {
            return res.status(404).json({ success: false, message: '找不到使用者' });
        }

        const match = await bcrypt.compare(oldPassword, user.password);
        if (!match) {
            return res.status(401).json({ success: false, message: '舊密碼錯誤' });
        }

        const hashedNew = await bcrypt.hash(newPassword, 10);
        await run('UPDATE Users SET password = ? WHERE user_id = ?', [hashedNew, userId]);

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

// --- Administrative Endpoints (For Staff) ---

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
        }
        res.json({ success: true, message: '使用者資料已更新' });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

app.post('/api/admin/course/add', async (req, res) => {
    try {
        const { code, name, dept, credit, prof, loc, cap, sched } = req.body;
        
        // 1. Insert Course
        const courseRes = await run(
            'INSERT INTO Courses (course_code, course_name, credit, required_type, department) VALUES (?, ?, ?, "選修", ?)',
            [code, name, credit, dept]
        );
        const courseId = courseRes.id;
        
        // 2. Insert Offering
        const semester = await get('SELECT semester_id FROM Semesters WHERE is_current = 1');
        const offerRes = await run(
            'INSERT INTO Course_Offering (course_id, semester_id, capacity, professor, location) VALUES (?, ?, ?, ?, ?)',
            [courseId, semester.semester_id, cap, prof, loc]
        );
        const offeringId = offerRes.id;
        
        // 3. Insert Schedule (assuming simple 1-1-2 format)
        const [w, s, e] = sched.split('-').map(Number);
        await run(
            'INSERT INTO Course_Schedule (offering_id, weekday, period_start, period_end) VALUES (?, ?, ?, ?)',
            [offeringId, w, s, e]
        );
        
        res.json({ success: true, message: '課程新增成功' });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

app.post('/api/admin/user/batch-add', async (req, res) => {
    try {
        const { users } = req.body; // Array of {account, name, dept, grade}
        for (const u of users) {
            const hashedPwd = await bcrypt.hash('p1', 10); // Default password p1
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
            SELECT e.enrollment_id, c.course_name, c.course_code, o.offering_id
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
        const { offeringId, code, name, dept, credit, prof, loc, cap, sched } = req.body;
        
        // Update Course
        const offering = await get('SELECT course_id FROM Course_Offering WHERE offering_id = ?', [offeringId]);
        await run(
            'UPDATE Courses SET course_code = ?, course_name = ?, credit = ?, department = ? WHERE course_id = ?',
            [code, name, credit, dept, offering.course_id]
        );
        
        // Update Offering
        await run(
            'UPDATE Course_Offering SET capacity = ?, professor = ?, location = ? WHERE offering_id = ?',
            [cap, prof, loc, offeringId]
        );
        
        // Update Schedule (assuming simple 1-1-2 format)
        const [w, s, e] = sched.split('-').map(Number);
        await run(
            'UPDATE Course_Schedule SET weekday = ?, period_start = ?, period_end = ? WHERE offering_id = ?',
            [w, s, e, offeringId]
        );
        
        res.json({ success: true, message: '課程更新成功' });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

app.post('/api/admin/course/batch-add', async (req, res) => {
    try {
        const { courses } = req.body; // Array of {code, name, dept, credit, prof, loc, cap, sched}
        const semester = await get('SELECT semester_id FROM Semesters WHERE is_current = 1');
        
        for (const c of courses) {
            // 1. Insert Course
            const courseRes = await run(
                'INSERT INTO Courses (course_code, course_name, credit, required_type, department) VALUES (?, ?, ?, "選修", ?)',
                [c.code, c.name, c.credit, c.dept]
            );
            // 2. Insert Offering
            const offerRes = await run(
                'INSERT INTO Course_Offering (course_id, semester_id, capacity, professor, location) VALUES (?, ?, ?, ?, ?)',
                [courseRes.id, semester.semester_id, c.cap, c.prof, c.loc]
            );
            // 3. Insert Schedule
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

const PORT = 3002;
app.listen(PORT, '127.0.0.1', () => {
    console.log(`Server running on port ${PORT} with SQLite backend (Local Only)`);
});

