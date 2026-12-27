'use strict';

// Keep only the most recent successful interactive sign-in per school and role.
// No per-member identifiers, device information, IP addresses, or login history.
const schema = `
CREATE TABLE IF NOT EXISTS rf_school_login_activity (
 user_email TEXT PRIMARY KEY,
 last_admin_login TIMESTAMPTZ,
 last_staff_login TIMESTAMPTZ,
 last_student_login TIMESTAMPTZ
);
`;

const roleColumns = Object.freeze({
 admin: 'last_admin_login',
 staff: 'last_staff_login',
 student: 'last_student_login'
});

async function recordLogin(db,email,role) {
 if(!Object.hasOwn(roleColumns,role))throw new TypeError('Invalid school login role.');
 const school=String(email||'').trim().toLowerCase();
 // Shared demonstration sessions are excluded from the platform activity view.
 if(!school||school==='demo@school.com')return false;
 const column=roleColumns[role];
 // Only authorized server-side login handlers call this function after
 // checking credentials and access. Never create activity for an unknown
 // school; the school-deletion guard also applies to this account-scoped table.
 const updated=await db.query(`
 INSERT INTO rf_school_login_activity(user_email,${column})
 SELECT $1,clock_timestamp()
 WHERE EXISTS(SELECT 1 FROM users WHERE lower(btrim(email))=$1)
 ON CONFLICT(user_email) DO UPDATE SET
 ${column}=GREATEST(rf_school_login_activity.${column},excluded.${column})
 `,[school]);
 return updated.rowCount>0;
}

// SQL select-column fragment for the existing platform owner's schools query
// (users alias u). Primary keys cover the account lookups; no event scans or
// member details are returned to the platform dashboard.
const sqlColumns = `
 (SELECT count(*)::integer FROM staff_attendance_people staff WHERE staff.user_email=lower(btrim(u.email)) AND NOT staff.archived) AS staff_count,
 (SELECT a.last_admin_login FROM rf_school_login_activity a WHERE a.user_email=lower(btrim(u.email))) AS last_admin_login,
 (SELECT a.last_staff_login FROM rf_school_login_activity a WHERE a.user_email=lower(btrim(u.email))) AS last_staff_login,
 (SELECT a.last_student_login FROM rf_school_login_activity a WHERE a.user_email=lower(btrim(u.email))) AS last_student_login
`;

module.exports={schema,recordLogin,sqlColumns};
