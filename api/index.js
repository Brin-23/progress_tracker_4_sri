const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const path = require('path');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
require('dotenv').config();

const Class = require('../models/Class');
const Student = require('../models/Student');
const User = require('../models/User');
const seedData = require('./seedData');

const app = express();
app.use(cors());
app.use(express.json({ limit: '100kb' }));

// ---------------------------------------------------------------- config
const MONGODB_URI = process.env.MONGODB_URI;
const JWT_SECRET = process.env.JWT_SECRET || '';
// Only this email domain can be registered. Set to "" to allow any domain.
const ALLOWED_EMAIL_DOMAIN = (process.env.ALLOWED_EMAIL_DOMAIN !== undefined
  ? process.env.ALLOWED_EMAIL_DOMAIN : 'psgtech.ac.in')
  .trim().toLowerCase().replace(/^@/, '');
const TOKEN_TTL = '7d';
const REP_DEFAULT_EXPIRY_DAYS = 365;
const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;

// ---------------------------------------------------------------- helpers
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const isObjectId = v => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v) && String(new mongoose.Types.ObjectId(v)) === v;

// Accept only plain strings (blocks {"$ne": ...} style operator injection).
function str(value, field, { max = 120, required = true } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) throw new HttpError(400, `${field} is required`);
    return '';
  }
  if (typeof value !== 'string') throw new HttpError(400, `${field} must be text`);
  const v = value.trim().replace(/\s+/g, ' ');
  if (!v && required) throw new HttpError(400, `${field} is required`);
  if (v.length > max) throw new HttpError(400, `${field} is too long`);
  return v;
}
function int(value, field, { min = 1, max = 9999 } = {}) {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `${field} must be a whole number between ${min} and ${max}`);
  return n;
}
function email(value) {
  const v = str(value, 'email', { max: 200 }).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) throw new HttpError(400, 'Enter a valid email address');
  if (ALLOWED_EMAIL_DOMAIN && !v.endsWith('@' + ALLOWED_EMAIL_DOMAIN)) {
    throw new HttpError(400, `Only @${ALLOWED_EMAIL_DOMAIN} email addresses are allowed`);
  }
  return v;
}
function slugify(s) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}
const publicUser = u => ({
  id: String(u._id), email: u.email, role: u.role,
  classIds: (u.classIds || []).map(String),
  expiresAt: u.expiresAt ? u.expiresAt.toISOString() : null,
  mustChangePassword: !!u.mustChangePassword,
  lastLogin: u.lastLogin ? u.lastLogin.toISOString() : null
});

// ---------------------------------------------------------------- database
let connecting = null;
let bootstrapped = null;

async function connectToDatabase() {
  if (mongoose.connection.readyState === 1) return;
  if (!MONGODB_URI) throw new Error('MONGODB_URI is not configured');
  if (!connecting) {
    connecting = mongoose.connect(MONGODB_URI, { serverSelectionTimeoutMS: 5000 })
      .catch(err => { connecting = null; throw err; });
  }
  await connecting;
}

// One-time setup after connecting:
//  * if there are no classes yet, create "IT G1" and "IT G2"
//  * attach any students that predate multi-class support to the first class
async function bootstrapClasses() {
  const upsert = (name, year) => Class.findOneAndUpdate(
    { slug: slugify(`${name} ${year}`) },
    { $setOnInsert: { name, year, slug: slugify(`${name} ${year}`) } },
    { upsert: true, new: true }
  );
  const orphaned = await Student.countDocuments({ classId: { $exists: false } });
  const classCount = await Class.countDocuments();
  if (classCount === 0) {
    const g1 = await upsert('IT G1', '2023-27');
    await upsert('IT G2', '2023-27');
    if (orphaned) await Student.updateMany({ classId: { $exists: false } }, { $set: { classId: g1._id } });
  } else if (orphaned) {
    const first = await Class.findOne().sort({ createdAt: 1 });
    await Student.updateMany({ classId: { $exists: false } }, { $set: { classId: first._id } });
  }
}

app.use('/api', wrap(async (req, res, next) => {
  await connectToDatabase();
  if (!bootstrapped) bootstrapped = bootstrapClasses().catch(err => { bootstrapped = null; throw err; });
  await bootstrapped;
  next();
}));

// ---------------------------------------------------------------- auth
// Passwords are hashed with scrypt (built into Node, no extra dependency).
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  return `${salt}:${crypto.scryptSync(password, salt, 64).toString('hex')}`;
}
function checkPassword(password, stored) {
  if (!stored) return false;
  const [salt, hash] = stored.split(':');
  const a = Buffer.from(hash, 'hex');
  const b = crypto.scryptSync(password, salt, 64);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
// 6 characters, no look-alikes (0/O, 1/l/I) so it is easy to read out or type.
function makeTempPassword() {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  let out = '';
  for (let i = 0; i < 6; i++) out += alphabet[crypto.randomInt(alphabet.length)];
  return out;
}
function newPassword(value) {
  if (typeof value !== 'string' || value.length < 8) throw new HttpError(400, 'Password must be at least 8 characters');
  if (value.length > 100) throw new HttpError(400, 'Password is too long');
  return value;
}
const isExpired = u => !!u.expiresAt && u.expiresAt.getTime() <= Date.now();
const issueToken = u => jwt.sign({ email: u.email }, JWT_SECRET, { expiresIn: TOKEN_TTL });
function requireSecret() {
  if (!JWT_SECRET) throw new HttpError(500, 'JWT_SECRET is not configured on the server');
}

// Attaches req.user. Re-checks the database on every request, so deleting or
// expiring a user takes effect on their very next request.
const authenticate = wrap(async (req, res, next) => {
  requireSecret();
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) throw new HttpError(401, 'Please sign in');
  let payload;
  try { payload = jwt.verify(token, JWT_SECRET); }
  catch (e) { throw new HttpError(401, 'Session expired, please sign in again'); }
  const user = await User.findOne({ email: String(payload.email).toLowerCase() });
  if (!user) throw new HttpError(401, 'Your access has been removed by the admin');
  if (isExpired(user)) throw new HttpError(401, 'Your account has expired. Ask the admin to renew it.');
  if (user.mustChangePassword && !req.path.startsWith('/api/auth/')) {
    throw new HttpError(403, 'Set a new password first (use the "Set password" button)');
  }
  req.user = publicUser(user);
  req.userDoc = user;
  next();
});

const requireAdmin = (req, res, next) =>
  req.user.role === 'admin' ? next() : next(new HttpError(403, 'Admin access required'));

// Loads req.cls and checks the signed-in user may edit it.
const classEditor = wrap(async (req, res, next) => {
  const cls = await loadClass(req.params.classId);
  const u = req.user;
  const ok = u.role === 'admin' || (u.role === 'rep' && u.classIds.includes(String(cls._id)));
  if (!ok) throw new HttpError(403, `You are not a representative of ${cls.name}`);
  req.cls = cls;
  next();
});

async function loadClass(id) {
  if (!isObjectId(id)) throw new HttpError(400, 'Invalid class id');
  const cls = await Class.findById(id);
  if (!cls) throw new HttpError(404, 'Class not found');
  return cls;
}

// Tells the page whether it must show the first-run "create admin" screen.
app.get('/api/auth/status', wrap(async (req, res) => {
  res.json({ needsSetup: (await User.estimatedDocumentCount()) === 0, allowedDomain: ALLOWED_EMAIL_DOMAIN });
}));

// First-run only: whoever opens a brand-new deployment first creates the admin.
app.post('/api/auth/setup', wrap(async (req, res) => {
  requireSecret();
  if ((await User.estimatedDocumentCount()) > 0) throw new HttpError(403, 'Setup is already complete');
  const mail = email(req.body.email);
  const password = newPassword(req.body.password);
  const user = await User.create({ email: mail, role: 'admin', passwordHash: hashPassword(password), addedBy: 'setup', lastLogin: new Date() });
  res.status(201).json({ token: issueToken(user), user: publicUser(user) });
}));

app.post('/api/auth/login', wrap(async (req, res) => {
  requireSecret();
  const mail = str(req.body.email, 'email', { max: 200 }).toLowerCase();
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  const bad = new HttpError(401, 'Wrong email or password');
  const user = await User.findOne({ email: mail });
  if (!user) throw bad;
  if (user.lockUntil && user.lockUntil > new Date()) {
    throw new HttpError(429, `Too many wrong attempts. Try again in ${Math.ceil((user.lockUntil - Date.now()) / 60000)} minutes, or ask the admin to reset your password.`);
  }
  if (!checkPassword(password, user.passwordHash)) {
    user.failedLogins = (user.failedLogins || 0) + 1;
    if (user.failedLogins >= MAX_FAILED_LOGINS) { user.lockUntil = new Date(Date.now() + LOCK_MINUTES * 60000); user.failedLogins = 0; }
    await user.save();
    throw bad;
  }
  if (isExpired(user)) throw new HttpError(401, 'Your account has expired. Ask the admin to renew it.');
  user.failedLogins = 0; user.lockUntil = undefined; user.lastLogin = new Date();
  await user.save();
  res.json({ token: issueToken(user), user: publicUser(user) });
}));

app.get('/api/auth/me', authenticate, (req, res) => res.json({ user: req.user }));

app.post('/api/auth/password', authenticate, wrap(async (req, res) => {
  const user = req.userDoc;
  const current = typeof req.body.current === 'string' ? req.body.current : '';
  if (!checkPassword(current, user.passwordHash)) throw new HttpError(400, 'Current password is wrong');
  const password = newPassword(req.body.password);
  if (password === current) throw new HttpError(400, 'Choose a different password');
  user.passwordHash = hashPassword(password);
  user.mustChangePassword = false;
  await user.save();
  res.json({ success: true, user: publicUser(user) });
}));

// ---------------------------------------------------------------- health
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString(), mongodb: 'connected' });
});

// ---------------------------------------------------------------- classes
app.get('/api/classes', wrap(async (req, res) => {
  const classes = await Class.find().sort({ year: -1, name: 1 });
  res.json(classes.map(c => ({ id: String(c._id), name: c.name, year: c.year })));
}));

app.post('/api/classes', authenticate, requireAdmin, wrap(async (req, res) => {
  const name = str(req.body.name, 'name', { max: 40 });
  const year = str(req.body.year, 'year', { max: 20, required: false });
  const slug = slugify(`${name} ${year}`);
  if (await Class.exists({ slug })) throw new HttpError(409, 'That class already exists');
  const c = await Class.create({ name, year, slug });
  res.status(201).json({ id: String(c._id), name: c.name, year: c.year });
}));

app.patch('/api/classes/:classId', authenticate, requireAdmin, wrap(async (req, res) => {
  const cls = await loadClass(req.params.classId);
  const name = req.body.name !== undefined ? str(req.body.name, 'name', { max: 40 }) : cls.name;
  const year = req.body.year !== undefined ? str(req.body.year, 'year', { max: 20, required: false }) : cls.year;
  const slug = slugify(`${name} ${year}`);
  if (slug !== cls.slug && await Class.exists({ slug })) throw new HttpError(409, 'That class already exists');
  Object.assign(cls, { name, year, slug });
  await cls.save();
  res.json({ id: String(cls._id), name: cls.name, year: cls.year });
}));

app.delete('/api/classes/:classId', authenticate, requireAdmin, wrap(async (req, res) => {
  const cls = await loadClass(req.params.classId);
  await Student.deleteMany({ classId: cls._id });
  await User.updateMany({}, { $pull: { classIds: cls._id } });
  await cls.deleteOne();
  res.json({ success: true });
}));

// ---------------------------------------------------------------- class data
async function getWeekNumbers(classId) {
  const students = await Student.find({ classId }, { weeks: 1 });
  const weekSet = new Set();
  students.forEach(s => Object.keys(s.weeks || {}).forEach(w => weekSet.add(Number(w))));
  return Array.from(weekSet).sort((a, b) => a - b);
}

app.get('/api/classes/:classId/data', wrap(async (req, res) => {
  const cls = await loadClass(req.params.classId);
  const teamsData = await Student.find({ classId: cls._id }).sort({ team: 1, _id: 1 });
  const weekNumbers = await getWeekNumbers(cls._id);
  res.json({ class: { id: String(cls._id), name: cls.name, year: cls.year }, teamsData, weekNumbers });
}));

// ---- weeks & submission status
app.post('/api/classes/:classId/teams/toggle', authenticate, classEditor, wrap(async (req, res) => {
  const teamId = int(req.body.teamId, 'teamId');
  const week = int(req.body.week, 'week', { max: 99 });
  const students = await Student.find({ classId: req.cls._id, team: teamId });
  if (students.length === 0) throw new HttpError(404, 'Team not found');
  const current = students.every(s => s.weeks && s.weeks[week] === true);
  await Student.updateMany({ classId: req.cls._id, team: teamId }, { $set: { [`weeks.${week}`]: !current } });
  res.json({ success: true, message: `Team ${teamId} week ${week} toggled to ${!current}` });
}));

app.post('/api/classes/:classId/weeks/add', authenticate, classEditor, wrap(async (req, res) => {
  const week = int(req.body.week, 'week', { max: 99 });
  if (await Student.exists({ classId: req.cls._id, [`weeks.${week}`]: { $exists: true } })) {
    throw new HttpError(400, `Week ${week} already exists`);
  }
  await Student.updateMany({ classId: req.cls._id }, { $set: { [`weeks.${week}`]: false } });
  res.json({ success: true, message: `Week ${week} added successfully` });
}));

app.delete('/api/classes/:classId/weeks/:week', authenticate, classEditor, wrap(async (req, res) => {
  const week = int(req.params.week, 'week', { max: 99 });
  await Student.updateMany({ classId: req.cls._id }, { $unset: { [`weeks.${week}`]: '' } });
  res.json({ success: true, message: `Week ${week} deleted successfully` });
}));

// ---- teams, guides & members (class reps and admins)
// A team's status for a week is "submitted" only if every member is submitted.
async function teamWeekStatus(classId, team) {
  const members = await Student.find({ classId, team });
  const weeks = await getWeekNumbers(classId);
  const status = {};
  weeks.forEach(w => { status[w] = members.length > 0 && members.every(m => m.weeks && m.weeks[w] === true); });
  return status;
}

function memberInput(m) {
  if (!m || typeof m !== 'object') throw new HttpError(400, 'Invalid member');
  return { roll: str(m.roll, 'roll number', { max: 30 }), name: str(m.name, 'name', { max: 80 }) };
}

app.post('/api/classes/:classId/teams', authenticate, classEditor, wrap(async (req, res) => {
  const team = int(req.body.team, 'team number');
  const guide = str(req.body.guide, 'guide', { max: 80 });
  const members = Array.isArray(req.body.members) ? req.body.members.map(memberInput) : [];
  if (members.length < 1 || members.length > 10) throw new HttpError(400, 'A team needs 1 to 10 members');
  if (await Student.exists({ classId: req.cls._id, team })) throw new HttpError(409, `Team ${team} already exists`);
  const weeks = {};
  (await getWeekNumbers(req.cls._id)).forEach(w => { weeks[w] = false; });
  await Student.insertMany(members.map(m => ({ classId: req.cls._id, team, guide, roll: m.roll, name: m.name, weeks: { ...weeks } })));
  res.status(201).json({ success: true });
}));

app.patch('/api/classes/:classId/teams/:team', authenticate, classEditor, wrap(async (req, res) => {
  const team = int(req.params.team, 'team');
  if (!(await Student.exists({ classId: req.cls._id, team }))) throw new HttpError(404, 'Team not found');
  const $set = {};
  if (req.body.guide !== undefined) $set.guide = str(req.body.guide, 'guide', { max: 80 });
  if (req.body.team !== undefined) {
    const newTeam = int(req.body.team, 'team number');
    if (newTeam !== team) {
      if (await Student.exists({ classId: req.cls._id, team: newTeam })) throw new HttpError(409, `Team ${newTeam} already exists`);
      $set.team = newTeam;
    }
  }
  if (Object.keys($set).length === 0) throw new HttpError(400, 'Nothing to update');
  await Student.updateMany({ classId: req.cls._id, team }, { $set });
  res.json({ success: true });
}));

app.delete('/api/classes/:classId/teams/:team', authenticate, classEditor, wrap(async (req, res) => {
  const team = int(req.params.team, 'team');
  const result = await Student.deleteMany({ classId: req.cls._id, team });
  if (!result.deletedCount) throw new HttpError(404, 'Team not found');
  res.json({ success: true });
}));

app.post('/api/classes/:classId/teams/:team/members', authenticate, classEditor, wrap(async (req, res) => {
  const team = int(req.params.team, 'team');
  const first = await Student.findOne({ classId: req.cls._id, team });
  if (!first) throw new HttpError(404, 'Team not found');
  const m = memberInput(req.body);
  if (await Student.exists({ classId: req.cls._id, roll: m.roll })) throw new HttpError(409, `Roll number ${m.roll} is already in this class`);
  // New member inherits the team's current status so existing weeks don't flip to "pending".
  const weeks = await teamWeekStatus(req.cls._id, team);
  const doc = await Student.create({ classId: req.cls._id, team, guide: first.guide, roll: m.roll, name: m.name, weeks });
  res.status(201).json(doc);
}));

app.patch('/api/classes/:classId/members/:id', authenticate, classEditor, wrap(async (req, res) => {
  if (!isObjectId(req.params.id)) throw new HttpError(400, 'Invalid member id');
  const student = await Student.findOne({ _id: req.params.id, classId: req.cls._id });
  if (!student) throw new HttpError(404, 'Member not found');
  if (req.body.name !== undefined) student.name = str(req.body.name, 'name', { max: 80 });
  if (req.body.roll !== undefined) {
    const roll = str(req.body.roll, 'roll number', { max: 30 });
    if (roll !== student.roll && await Student.exists({ classId: req.cls._id, roll })) {
      throw new HttpError(409, `Roll number ${roll} is already in this class`);
    }
    student.roll = roll;
  }
  await student.save();
  res.json(student);
}));

app.delete('/api/classes/:classId/members/:id', authenticate, classEditor, wrap(async (req, res) => {
  if (!isObjectId(req.params.id)) throw new HttpError(400, 'Invalid member id');
  const result = await Student.deleteOne({ _id: req.params.id, classId: req.cls._id });
  if (!result.deletedCount) throw new HttpError(404, 'Member not found');
  res.json({ success: true });
}));

// ---- seed (admin only). Existing records are left unchanged.
app.post('/api/classes/:classId/seed', authenticate, requireAdmin, wrap(async (req, res) => {
  const cls = await loadClass(req.params.classId);
  const existing = await Student.find({ classId: cls._id }, { team: 1, roll: 1 });
  const keys = new Set(existing.map(s => `${s.team}:${s.roll}`));
  const missing = seedData.filter(s => !keys.has(`${s.team}:${s.roll}`)).map(s => ({ ...s, classId: cls._id }));
  if (missing.length) await Student.insertMany(missing);
  res.json({ success: true, added: missing.length, message: `Roster ready for ${cls.name}: ${seedData.length} students.` });
}));

// ---------------------------------------------------------------- users (admin only)
async function validClassIds(ids) {
  if (ids === undefined) return undefined;
  if (!Array.isArray(ids) || !ids.every(isObjectId)) throw new HttpError(400, 'Invalid class list');
  const found = await Class.countDocuments({ _id: { $in: ids } });
  if (found !== new Set(ids).size) throw new HttpError(400, 'Unknown class in list');
  return ids;
}
function validRole(role) {
  if (!['admin', 'rep'].includes(role)) throw new HttpError(400, 'Role must be admin or rep');
  return role;
}
function parseExpiry(value) {
  if (typeof value !== 'string' || isNaN(Date.parse(value))) throw new HttpError(400, 'Invalid expiry date');
  const d = new Date(value + (value.length === 10 ? 'T23:59:59' : ''));
  return d;
}
const defaultExpiry = () => new Date(Date.now() + REP_DEFAULT_EXPIRY_DAYS * 86400000);

app.get('/api/users', authenticate, requireAdmin, wrap(async (req, res) => {
  const users = await User.find().sort({ role: 1, email: 1 });
  res.json(users.map(publicUser));
}));

// Returns the generated temporary password ONCE; the admin passes it on.
app.post('/api/users', authenticate, requireAdmin, wrap(async (req, res) => {
  const mail = email(req.body.email);
  const role = validRole(req.body.role || 'rep');
  const classIds = (await validClassIds(req.body.classIds)) || [];
  if (await User.exists({ email: mail })) throw new HttpError(409, `${mail} is already registered`);
  const tempPassword = makeTempPassword();
  const user = await User.create({
    email: mail, role,
    classIds: role === 'rep' ? classIds : [],
    expiresAt: role === 'rep' ? (req.body.expiresAt ? parseExpiry(req.body.expiresAt) : defaultExpiry()) : undefined,
    passwordHash: hashPassword(tempPassword), mustChangePassword: true, addedBy: req.user.email
  });
  res.status(201).json({ user: publicUser(user), tempPassword });
}));

app.patch('/api/users/:id', authenticate, requireAdmin, wrap(async (req, res) => {
  if (!isObjectId(req.params.id)) throw new HttpError(400, 'Invalid user id');
  const user = await User.findById(req.params.id);
  if (!user) throw new HttpError(404, 'User not found');
  const self = String(user._id) === req.user.id;
  if (self && req.body.role !== undefined && req.body.role !== user.role) throw new HttpError(400, "You can't change your own role");
  if (req.body.role !== undefined) user.role = validRole(req.body.role);
  const classIds = await validClassIds(req.body.classIds);
  if (classIds !== undefined) user.classIds = classIds;
  if (req.body.expiresAt !== undefined) user.expiresAt = req.body.expiresAt ? parseExpiry(req.body.expiresAt) : undefined;
  if (user.role === 'admin') { user.classIds = []; user.expiresAt = undefined; }
  else if (!user.expiresAt) user.expiresAt = defaultExpiry();
  await user.save();
  res.json(publicUser(user));
}));

// Forgot password: issue a new temporary password and clear any lockout.
app.post('/api/users/:id/reset', authenticate, requireAdmin, wrap(async (req, res) => {
  if (!isObjectId(req.params.id)) throw new HttpError(400, 'Invalid user id');
  const user = await User.findById(req.params.id);
  if (!user) throw new HttpError(404, 'User not found');
  const tempPassword = makeTempPassword();
  user.passwordHash = hashPassword(tempPassword);
  user.mustChangePassword = true;
  user.failedLogins = 0; user.lockUntil = undefined;
  await user.save();
  res.json({ tempPassword });
}));

app.delete('/api/users/:id', authenticate, requireAdmin, wrap(async (req, res) => {
  if (!isObjectId(req.params.id)) throw new HttpError(400, 'Invalid user id');
  const user = await User.findById(req.params.id);
  if (!user) throw new HttpError(404, 'User not found');
  if (String(user._id) === req.user.id) throw new HttpError(400, "You can't remove yourself");
  await user.deleteOne();
  res.json({ success: true });
}));

// ---------------------------------------------------------------- errors
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.use((err, req, res, next) => {
  const status = err.status || 500;
  if (status >= 500) console.error('API error:', err);
  res.status(status).json({ error: status >= 500 ? (err.message || 'Server error') : err.message });
});

if (require.main === module) {
  // Local dev: also serve the frontend so Google sign-in has a proper http://localhost origin.
  app.use(express.static(path.join(__dirname, '..', 'public')));
  const PORT = process.env.PORT || 3001;
  app.listen(PORT, () => {
    console.log(`Open http://localhost:${PORT}`);
    console.log(`Health check: http://localhost:${PORT}/api/health`);
  });
}

module.exports = app;
