import { createHash } from 'node:crypto';
export const sha1 = (text) => createHash('sha1').update(String(text)).digest('hex').slice(0, 16);
export const slug = (text) => String(text).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'unnamed';
