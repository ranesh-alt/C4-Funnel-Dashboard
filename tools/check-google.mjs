// Live check of the Google side only: logs in with the service-account key file, reads the five tracker tabs and prints COUNTS.
// Nothing is written anywhere (no database). It never prints names, contact details or the key.
//   node tools/check-google.mjs "C:\path\to\key-file.json"
import fs from 'node:fs';
import { findHeaderRow } from '../lib/c4.js';
import { parseServiceAccount, readTrackers } from '../lib/google.js';
import { prepare } from '../lib/sync.js';
import { TRACKERS, DEFAULT_WORKBOOK_ID } from '../lib/config.js';

const file = process.argv[2];
if (!file) { console.error('Usage: node tools/check-google.mjs "C:\\path\\to\\key-file.json"'); process.exit(2); }
const text = fs.readFileSync(file, 'utf8');
const sa = parseServiceAccount(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));     // tolerates a title line above the JSON
console.log('service account:', sa.client_email);
try {
  const sources = await readTrackers({ serviceAccount: sa, workbookId: process.env.TRACKER_WORKBOOK_ID || DEFAULT_WORKBOOK_ID, trackers: TRACKERS, findHeaderRow });
  sources.forEach((s) => console.log('  ' + s.label.padEnd(14), s.error ? 'ERROR: ' + s.error : 'OK  header row ' + s.headerRow + ', ' + s.headers.length + ' columns, ' + s.rows.length + ' rows below it'));
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const { summary } = prepare(sources, today);
  console.log('POCs after merge:', summary.rows, '| per tracker:', JSON.stringify(summary.perSource), '| failed:', JSON.stringify(summary.failed), '| unreadable dates:', summary.datesUnparsed);
  summary.warnings.forEach((w) => console.log('  note:', w));
} catch (e) { console.log('FAILED:', e.message); process.exit(1); }
