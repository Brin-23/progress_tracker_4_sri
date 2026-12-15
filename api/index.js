const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const path = require('path');
const jwt = require('jsonwebtoken');
const { OAuth2Client } = require('google-auth-library');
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
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const JWT_SECRET = process.env.JWT_SECRET || '';
// Always-admins (bootstrap). Comma separated. They cannot be removed from the UI.
const ADMIN_EMAILS = (process.env.ADMIN_EMAILS || '')
  .split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
// Only emails on this domain can be registered / can sign in. Set to "" to disable.
const ALLOWED_EMAIL_DOMAIN = (process.env.ALLOWED_EMAIL_DOMAIN !== undefined
  ? process.env.ALLOWED_EMAIL_DOMAIN : 'psgtech.ac.in')
  .trim().toLowerCase().replace(/^@/, '');
const TOKEN_TTL = '7d';

const googleClient = new OAuth2Client(GOOGLE_CLIENT_ID);

// ---------------------------------------------------------------- helpers
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const isBootstrapAdmin = email => ADMIN_EMAILS.includes(String(email).toLowerCase());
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
  id: String(u._id), email: u.email, name: u.name || '',
  role: isBootstrapAdmin(u.email) ? 'admin' : u.role,
  classIds: (u.classIds || []).map(String),
  bootstrap: isBootstrapAdmin(u.email)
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
// Attaches req.user if a valid token is sent. Re-checks the allowlist every
// time, so deleting a user takes effect on their very next request.
const authenticate = wrap(async (req, res, next) => {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token || !JWT_SECRET) throw new HttpError(401, 'Please sign in');
  let payload;
  try { payload = jwt.verify(token, JWT_SECRET); }
  catch (e) { throw new HttpError(401, 'Session expired, please sign in again'); }
  let user = await User.findOne({ email: String(payload.email).toLowerCase() });
  if (!user && isBootstrapAdmin(payload.email)) user = new User({ email: payload.email, role: 'admin' });
  if (!user) throw new HttpError(401, 'Your access has been removed by the admin');
  req.user = publicUser(user);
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

app.get('/api/auth/config', (req, res) => {
  res.json({ googleClientId: GOOGLE_CLIENT_ID, allowedDomain: ALLOWED_EMAIL_DOMAIN });
});

app.post('/api/auth/google', wrap(async (req, res) => {
  if (!GOOGLE_CLIENT_ID || !JWT_SECRET) throw new HttpError(500, 'Sign-in is not configured (GOOGLE_CLIENT_ID / JWT_SECRET)');
  const credential = str(req.body.credential, 'credential', { max: 5000 });
  let payload;
  try {
    const ticket = await googleClient.verifyIdToken({ idToken: credential, audience: GOOGLE_CLIENT_ID });
    payload = ticket.getPayload();
  } catch (e) {
    throw new HttpError(401, 'Google sign-in could not be verified');
  }
  const mail = String(payload.email || '').toLowerCase();
  if (!mail || !payload.email_verified) throw new HttpError(401, 'Google account email is not verified');
  if (ALLOWED_EMAIL_DOMAIN && !mail.endsWith('@' + ALLOWED_EMAIL_DOMAIN)) {
    throw new HttpError(403, `Please sign in with your @${ALLOWED_EMAIL_DOMAIN} account`);
  }

  let user = await User.findOne({ email: mail });
  if (!user && isBootstrapAdmin(mail)) {
    user = await User.create({ email: mail, role: 'admin', addedBy: 'bootstrap' });
  }
  if (!user) throw new HttpError(403, `${mail} is not registered. Ask your admin to add it.`);

  user.lastLogin = new Date();
  if (payload.name) user.name = payload.name;
  await user.save();

  const token = jwt.sign({ email: user.email }, JWT_SECRET, { expiresIn: TOKEN_TTL });
  res.json({ token, user: publicUser(user) });
}));

app.get('/api/auth/me', authenticate, (req, res) => res.json({ user: req.user }));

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
  if (!['admin', 'rep', 'member'].includes(role)) throw new HttpError(400, 'Role must be admin, rep or member');
  return role;
}

app.get('/api/users', authenticate, requireAdmin, wrap(async (req, res) => {
  const users = await User.find().sort({ role: 1, email: 1 });
  res.json(users.map(publicUser));
}));

app.post('/api/users', authenticate, requireAdmin, wrap(async (req, res) => {
  const mail = email(req.body.email);
  const role = validRole(req.body.role || 'member');
  const classIds = (await validClassIds(req.body.classIds)) || [];
  if (await User.exists({ email: mail })) throw new HttpError(409, `${mail} is already registered`);
  const user = await User.create({ email: mail, role, classIds: role === 'rep' ? classIds : [], addedBy: req.user.email });
  res.status(201).json(publicUser(user));
}));

app.patch('/api/users/:id', authenticate, requireAdmin, wrap(async (req, res) => {
  if (!isObjectId(req.params.id)) throw new HttpError(400, 'Invalid user id');
  const user = await User.findById(req.params.id);
  if (!user) throw new HttpError(404, 'User not found');
  if (isBootstrapAdmin(user.email)) throw new HttpError(400, 'This account is a permanent admin (set in ADMIN_EMAILS)');
  if (String(user._id) === req.user.id) throw new HttpError(400, "You can't change your own role");
  if (req.body.role !== undefined) user.role = validRole(req.body.role);
  const classIds = await validClassIds(req.body.classIds);
  if (classIds !== undefined) user.classIds = classIds;
  if (user.role !== 'rep') user.classIds = [];
  await user.save();
  res.json(publicUser(user));
}));

app.delete('/api/users/:id', authenticate, requireAdmin, wrap(async (req, res) => {
  if (!isObjectId(req.params.id)) throw new HttpError(400, 'Invalid user id');
  const user = await User.findById(req.params.id);
  if (!user) throw new HttpError(404, 'User not found');
  if (isBootstrapAdmin(user.email)) throw new HttpError(400, 'This account is a permanent admin (set in ADMIN_EMAILS)');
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
