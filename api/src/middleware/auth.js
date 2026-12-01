const jwt = require('jsonwebtoken');
const User = require('../models/User');

// Verifies the token AND checks the user in the database:
//  - a deleted user's token stops working immediately
//  - the role comes from the database, so a demoted staff member loses access at once
//    (a role stored inside an old token is never trusted)
exports.protect = async (req, res, next) => {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'NO_TOKEN', message: 'Authorization token missing' });
  }
  let payload;
  try {
    payload = jwt.verify(header.split(' ')[1], process.env.JWT_SECRET, { algorithms: ['HS256'] });
  } catch (err) {
    const code = err.name === 'TokenExpiredError' ? 'TOKEN_EXPIRED' : 'INVALID_TOKEN';
    return res.status(401).json({ error: code, message: 'Token is invalid or expired' });
  }
  try {
    const user = await User.findById(payload.id).select('role').lean();
    if (!user) return res.status(401).json({ error: 'INVALID_TOKEN', message: 'Token is invalid or expired' });
    req.user = { id: String(user._id), role: user.role };
    return next();
  } catch {
    return res.status(401).json({ error: 'INVALID_TOKEN', message: 'Token is invalid or expired' });
  }
};
