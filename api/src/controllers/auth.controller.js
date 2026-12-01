const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { cleanText } = require('../middleware/sanitize');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD = 8;
const MAX_PASSWORD = 72; // bcrypt silently ignores everything after 72 bytes

// Used when the email is unknown, so "unknown email" takes as long as "wrong password"
// (otherwise response time would reveal which emails have accounts).
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 12);

const signToken = (user) =>
  jwt.sign({ id: user._id, role: user.role }, process.env.JWT_SECRET, {
    algorithm: 'HS256',
    expiresIn: process.env.JWT_EXPIRES_IN || '1d',
  });

const bad = (res, message) => res.status(400).json({ error: 'VALIDATION_ERROR', message });

// shared by register and createStaff; returns an error message or null
function checkAccountFields({ name, email, password }) {
  if (typeof name !== 'string' || typeof email !== 'string' || typeof password !== 'string') return 'name, email and password are required text values';
  if (!cleanText(name) || cleanText(name).length > 80) return 'name is required (up to 80 characters)';
  if (!EMAIL_RE.test(email) || email.length > 254) return 'Invalid email';
  if (password.length < MIN_PASSWORD || password.length > MAX_PASSWORD) return `Password must be ${MIN_PASSWORD}-${MAX_PASSWORD} characters`;
  return null;
}

exports.register = async (req, res) => {
  const { name, email, password } = req.body || {};
  const problem = checkAccountFields({ name, email, password });
  if (problem) return bad(res, problem);

  if (await User.findOne({ email: email.toLowerCase() })) {
    return res.status(409).json({ error: 'EMAIL_EXISTS', message: 'Email already registered' });
  }
  // role is NEVER read from the body: public signup is always "customer"
  const user = await User.create({ name: cleanText(name), email, password: await bcrypt.hash(password, 12) });
  res.status(201).json({ id: user._id, name: user.name, email: user.email, role: user.role });
};

exports.login = async (req, res) => {
  const { email, password } = req.body || {};
  if (typeof email !== 'string' || typeof password !== 'string' || !email || !password) {
    return bad(res, 'email and password are required text values');
  }
  const user = await User.findOne({ email: email.toLowerCase() }).select('+password');
  const ok = await bcrypt.compare(password.slice(0, MAX_PASSWORD), user ? user.password : DUMMY_HASH);
  if (!user || !ok) {
    return res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect' });
  }
  res.json({ token: signToken(user), role: user.role, name: user.name });
};

exports.me = async (req, res) => {
  const user = await User.findById(req.user.id);
  if (!user) return res.status(404).json({ error: 'NOT_FOUND', message: 'User no longer exists' });
  res.json({ id: user._id, name: user.name, email: user.email, role: user.role });
};

// admin only: create a staff account
exports.createStaff = async (req, res) => {
  const { name, email, password } = req.body || {};
  const problem = checkAccountFields({ name, email, password });
  if (problem) return bad(res, problem);
  if (await User.findOne({ email: email.toLowerCase() })) {
    return res.status(409).json({ error: 'EMAIL_EXISTS', message: 'Email already registered' });
  }
  const user = await User.create({ name: cleanText(name), email, password: await bcrypt.hash(password, 12), role: 'staff' });
  res.status(201).json({ id: user._id, name: user.name, email: user.email, role: user.role });
};
