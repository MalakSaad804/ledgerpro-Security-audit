// Input hygiene helpers.

// Mongo operators sneak in as field names: {"email": {"$ne": null}}, "status[$ne]" or "profile.role".
// No endpoint of this API needs such field names, so any request containing them is refused.
// In JSON bodies both "$" and "." are refused. In query strings only "$" is: the query string
// is read with Node's simple parser, where a dot in a name cannot become a Mongo path.
function hasBadKey(value, dots, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 10) return false;
  return Object.keys(value).some((k) => k.includes('$') || (dots && k.includes('.')) || hasBadKey(value[k], dots, depth + 1));
}

exports.rejectOperators = (req, res, next) => {
  if (hasBadKey(req.body, true) || hasBadKey(req.query, false)) {
    return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Field names may not contain $ or a dot' });
  }
  next();
};

// Removes HTML tags and control characters from free text (names, notes).
// React already escapes output, this protects every other consumer of the API (defence in depth).
exports.cleanText = (value) =>
  String(value ?? '')
    .replace(/<\/?[a-zA-Z!][^>]*>?/g, '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim();
