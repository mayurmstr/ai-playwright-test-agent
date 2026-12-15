const COLORS = { reset: '\x1b[0m', dim: '\x1b[2m', red: '\x1b[31m', green: '\x1b[32m', yellow: '\x1b[33m', cyan: '\x1b[36m', magenta: '\x1b[35m' };
const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (color, text) => (useColor ? `${COLORS[color]}${text}${COLORS.reset}` : text);

let level = process.env.QA_LOG_LEVEL || 'info';
const ORDER = { debug: 10, info: 20, warn: 30, error: 40, silent: 99 };

export function setLogLevel(next) { level = next; }
const enabled = (l) => ORDER[l] >= ORDER[level];

export const log = {
  get level() { return level; },
  debug: (...a) => enabled('debug') && console.log(paint('dim', a.join(' '))),
  info: (...a) => enabled('info') && console.log(...a),
  warn: (...a) => enabled('warn') && console.warn(paint('yellow', a.join(' '))),
  error: (...a) => enabled('error') && console.error(paint('red', a.join(' '))),
};
export { paint };
