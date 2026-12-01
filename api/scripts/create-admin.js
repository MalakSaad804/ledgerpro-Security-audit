/* Creates the first admin account on a NEW system (no demo accounts, no demo data).
 *   ADMIN_EMAIL=owner@example.com ADMIN_PASSWORD='a-long-password-here' npm run create-admin
 * Run once after the first deploy. Staff accounts are then created by the admin through the API
 * (POST /api/auth/staff).
 */
require('dotenv').config();
const bcrypt = require('bcrypt');
const mongoose = require('mongoose');
const User = require('../src/models/User');

(async () => {
  const { MONGO_URI, ADMIN_EMAIL, ADMIN_PASSWORD, ADMIN_NAME } = process.env;
  if (!MONGO_URI || !ADMIN_EMAIL || !ADMIN_PASSWORD) {
    console.error('Set MONGO_URI, ADMIN_EMAIL and ADMIN_PASSWORD first.');
    process.exit(1);
  }
  if (ADMIN_PASSWORD.length < 12 || ADMIN_PASSWORD.length > 72) {
    console.error('ADMIN_PASSWORD must be 12-72 characters.');
    process.exit(1);
  }
  await mongoose.connect(MONGO_URI);
  if (await User.findOne({ email: ADMIN_EMAIL.toLowerCase() })) {
    console.log('An account with this email already exists. Nothing changed.');
  } else {
    await User.create({ name: ADMIN_NAME || 'Admin', email: ADMIN_EMAIL, password: await bcrypt.hash(ADMIN_PASSWORD, 12), role: 'admin' });
    console.log(`Admin created: ${ADMIN_EMAIL}`);
  }
  await mongoose.disconnect();
})().catch((e) => { console.error(e.message); process.exit(1); });
