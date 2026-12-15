import fs from 'node:fs';
import path from 'node:path';
import { summarize } from './summary.js';
import { toJUnit } from './junit.js';
import { toHtml } from './html.js';

export function writeReports(run, reportDir, extras) {
  const summary = summarize(run, extras);
  fs.mkdirSync(reportDir, { recursive: true });
  fs.writeFileSync(path.join(reportDir, 'results.json'), `${JSON.stringify({ summary, ...run }, null, 2)}\n`);
  fs.writeFileSync(path.join(reportDir, 'junit.xml'), toJUnit(run));
  fs.writeFileSync(path.join(reportDir, 'index.html'), toHtml(run, summary));
  return summary;
}
