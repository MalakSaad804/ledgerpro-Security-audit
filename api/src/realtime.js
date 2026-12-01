const { Server } = require('socket.io');
const jwt = require('jsonwebtoken');
const User = require('./models/User');
const { allowedOrigins } = require('./config/security');

let io = null;

// Live updates: staff dashboards connect here with their JWT.
// Each staff member joins a private room, so events only reach the right person.
function init(httpServer) {
  io = new Server(httpServer, { cors: { origin: allowedOrigins() } });

  io.use(async (socket, next) => {
    try {
      const payload = jwt.verify(socket.handshake.auth?.token || '', process.env.JWT_SECRET, { algorithms: ['HS256'] });
      const user = await User.findById(payload.id).select('role').lean(); // role comes from the database
      if (!user) return next(new Error('UNAUTHORIZED'));
      if (!['staff', 'admin'].includes(user.role)) return next(new Error('FORBIDDEN'));
      socket.user = { id: String(user._id), role: user.role };
      next();
    } catch {
      next(new Error('UNAUTHORIZED'));
    }
  });

  io.on('connection', (socket) => {
    socket.join(socket.user.role === 'admin' ? 'admins' : `staff:${socket.user.id}`);
  });
  return io;
}

// Tell the assigned staff member (and admins) that a booking changed.
// Only the id and action are sent: the dashboard re-fetches through the protected API.
function emitBookingChange(booking, action) {
  if (!io) return;
  const payload = { id: String(booking._id), action };
  if (booking.staff) io.to(`staff:${booking.staff}`).emit('booking:changed', payload);
  io.to('admins').emit('booking:changed', payload);
}

module.exports = { init, emitBookingChange };
