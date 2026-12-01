const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const mongoose = require('mongoose');
const { notFound, errorHandler } = require('./middleware/error');
const { rejectOperators } = require('./middleware/sanitize');
const { allowedOrigins } = require('./config/security');
const timing = require('./middleware/timing');
const cache = require('./utils/cache');

const app = express();
app.set('trust proxy', 1); // behind Render's proxy: use the real client IP for rate limiting

app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } })); // security headers, hides X-Powered-By
// API answers (tokens, personal data) must never be stored by browsers or proxies
app.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
app.use(timing);

// CORS: only the configured front-ends may call the API from a browser
const origins = allowedOrigins();
app.use(cors({
  origin: (origin, cb) => cb(null, !origin || origins.includes(origin)),
  exposedHeaders: ['X-Cache', 'Server-Timing', 'RateLimit', 'RateLimit-Policy'],
}));

// Health check for the host and for monitoring (before the rate limiter, it is called often)
app.get('/api/health', (req, res) => {
  const db = mongoose.connection.readyState === 1;
  res.status(db ? 200 : 503).json({ status: db ? 'ok' : 'degraded', db: db ? 'up' : 'down', cache: cache.mode(), uptime: Math.round(process.uptime()) });
});

app.use(express.json({ limit: '10kb' }));
app.use(rejectOperators);

const tooMany = { error: 'RATE_LIMITED', message: 'Too many requests, please try again later' };
const limiter = (opts) => rateLimit({ standardHeaders: 'draft-7', legacyHeaders: false, message: tooMany, ...opts });

app.use('/api', limiter({ windowMs: 15 * 60 * 1000, limit: Number(process.env.RATE_LIMIT_MAX || 600) }));
// brute force protection: failed logins and registrations are limited per IP
const authMax = Number(process.env.AUTH_RATE_LIMIT_MAX || 20);
app.use('/api/auth/login', limiter({ windowMs: 15 * 60 * 1000, limit: authMax, skipSuccessfulRequests: true }));
app.use('/api/auth/register', limiter({ windowMs: 60 * 60 * 1000, limit: authMax }));

app.use('/api/auth', require('./routes/auth.routes'));
app.use('/api/services', require('./routes/service.routes'));
app.use('/api/analytics', require('./routes/analytics.routes'));
app.use('/api', require('./routes/booking.routes'));

app.use(notFound);
app.use(errorHandler);

module.exports = app;
