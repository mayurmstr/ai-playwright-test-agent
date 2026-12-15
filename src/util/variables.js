/**
 * {{NAME}} interpolation. Lookup order: runtime store (values captured during a
 * test) -> suite variables -> process.env. Unknown names are left untouched so
 * the failure message shows exactly which variable was missing.
 */
const PATTERN = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;

export function interpolate(text, ...scopes) {
  if (typeof text !== 'string') return text;
  return text.replace(PATTERN, (match, name) => {
    for (const scope of scopes) {
      if (scope && Object.prototype.hasOwnProperty.call(scope, name) && scope[name] != null) {
        return String(scope[name]);
      }
    }
    return match;
  });
}

export function unresolvedVariables(text) {
  return [...String(text).matchAll(PATTERN)].map((m) => m[1]);
}

/** Masks values of variables whose names look secret, for logs and reports. */
export function maskSecrets(text, scopes) {
  let out = String(text);
  for (const scope of scopes) {
    for (const [name, value] of Object.entries(scope || {})) {
      if (/pass|secret|token|key/i.test(name) && value && String(value).length >= 3) {
        out = out.split(String(value)).join('••••••');
      }
    }
  }
  return out;
}
