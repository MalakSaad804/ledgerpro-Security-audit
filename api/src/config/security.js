// Startup checks and shared security settings.

const WEAK_SECRETS = ['secret', 'changeme', 'change-this-to-a-long-random-string', 'password', 'jwt-secret', 'dev-secret'];

// In production the app refuses to start with an unsafe configuration.
function assertSecureConfig(env = process.env) {
  if (env.NODE_ENV !== 'production') return;
  const problems = [];
  const secret = env.JWT_SECRET || '';
  if (secret.length < 32) problems.push('JWT_SECRET must be at least 32 characters');
  if (WEAK_SECRETS.some((w) => secret.toLowerCase().includes(w))) problems.push('JWT_SECRET looks like a placeholder; generate a random one');
  if (!env.MONGO_URI) problems.push('MONGO_URI is required');
  if (problems.length) throw new Error(`Unsafe production configuration: ${problems.join('; ')}`);
}

// Browser origins allowed to call the API (CORS and Socket.IO).
// Set CLIENT_ORIGIN="https://app.example.com,https://staff.example.com".
function allowedOrigins(env = process.env) {
  const list = (env.CLIENT_ORIGIN || '').split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean);
  if (env.NODE_ENV !== 'production') list.push('http://localhost:5173', 'http://localhost:5174');
  return [...new Set(list)];
}

module.exports = { assertSecureConfig, allowedOrigins };
