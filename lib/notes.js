// The "Notes" column: removes phone numbers, e-mails and links, splits the text into pieces and sorts them into 5 kinds.
// Ported from the tested Apps Script notes feature. Names that people type inside free text CANNOT be removed reliably,
// so notes are only ever served through the key-protected /api/people endpoint, never on the open dashboard.
// row.x = [[group, text], ...]   groups: 0 Needs attention, 1 Connection, 2 Company, 3 Source, 4 Personal note

export const NOTE_GROUPS = ['Attention', 'Connection', 'Company', 'Source', 'Personal'];

// Order matters: the first rule that matches decides the group. Anything no rule recognises is a "Personal" note (hand-written text).
const NOTE_RULES = [
  [0, /^red\b|coordinate with|do not contact|\bdnc\b|\bconflict\b/i],                                    // needs attention: clashes between KAMs
  [2, /^(team\b|city\b|last c\d+ posting|jobs?\b|funding\b|sector\b|hq\b|tier-?\d|\d+\+? live roles|live roles|no funding|large company|vc:|\$\d)|\blpa roles\b|\braise\b/i],   // facts about the company
  [0, /^add\b|\bplease add\b|\badd (name|manually|poc|designation|surname)\b|^no poc found|not found online|^poc not in\b/i],   // needs attention: data to fill in
  [3, /^(added\b|bsl addition|not in\b|source\b|diwali tracker|imported\b|firdose relevance|poc added from|moved from|split from|replaces placeholder|gifting tracker|\w+ tracker also has)/i],   // where the row came from
  [1, /^(crm\b|hired\b|bsl\b|student status|diwali \d{4} gift|aditi 1:1|co-?founder\b|meeting with|met \w+|mesa hire|mixer status|hr registered|email\b)/i]   // the relationship with us
];

// Removes e-mails, links and phone numbers. Returns {text, n: how many were removed}.
export function redactNote(raw) {
  let t = String(raw == null ? '' : raw), n = 0;
  const hide = (re) => { t = t.replace(re, () => { n++; return ' '; }); };
  hide(/[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(?:\.[A-Za-z0-9\-]+)+/g);                 // e-mail addresses
  hide(/(?:https?:\/\/|www\.)\S+|(?:[a-z0-9\-]+\.)?linkedin\.com\S*/gi);             // links and LinkedIn
  hide(/(?<!\d)(?:\+|00)\d[\d\s().\-]{7,}\d/g);                                     // international numbers (+91 98765 43210)
  hide(/(?<!\d)(?:0|91[\s\-]?)?[6-9]\d{4}[\s\-]?\d{5}(?!\d)/g);                     // Indian mobile numbers
  hide(/(?<!\d)0\d{2,4}[\s\-]\d{6,8}(?!\d)/g);                                      // landlines with an STD code
  // any other run of 10+ digits (also with single spaces or hyphens between them), unless it starts like a date, e.g. 2026-11-12 10:30
  t = t.replace(/(?<!\d)\d(?:[\s\-]?\d){9,}(?!\d)/g, (x) => { if (/^(?:19|20)\d{2}[-\/.]\d{1,2}[-\/.]\d{1,2}|^\d{1,2}[-\/.]\d{1,2}[-\/.](?:19|20)?\d{2}\b/.test(x)) return x; n++; return ' '; });
  t = t.replace(/\(\s*(?:phone|mobile|email|e-mail|contact|linkedin|number)s?\s*[:,;]?\s*\)/gi, ' ')   // labels left behind by a removed value
    .replace(/\(\s*[,;:\s]*\)/g, ' ').replace(/\[\s*[,;:\s]*\]/g, ' ')
    .replace(/\(\s*[,;]+\s*/g, '(').replace(/[,;]+\s*\)/g, ')')
    .replace(/,(?:\s*,)+/g, ',')
    .replace(/[ \t]+/g, ' ');
  return { text: t, n: n };
}

function classifyNote(seg) {
  for (let i = 0; i < NOTE_RULES.length; i++) if (NOTE_RULES[i][1].test(seg)) return NOTE_RULES[i][0];
  return 4;
}

// One Notes cell -> {n: [[group, text], ...], rx: number of contact details removed}
export function parseNotes(raw) {
  if (raw == null || String(raw).trim() === '') return { n: [], rx: 0 };
  const r = redactNote(raw), seen = {}, out = [];
  r.text.split(/\s*·\s*|\s*[;\n\r]+\s*/).forEach((p) => {
    let seg = p.replace(/^[\s,:;\-–]+|[\s,:;\-–]+$/g, '').replace(/\s+/g, ' ');
    if (!seg || /^[\W_]+$/.test(seg) || seen[seg.toLowerCase()]) return;
    if (r.n > 0 && /^(see|via|link|profile|tel|call|whatsapp|mobile|phone|number|contact)\s*[:\-]?$/i.test(seg)) return;     // a label left alone after its phone number / link was removed
    seen[seg.toLowerCase()] = true;
    if (seg.length > 300) seg = seg.slice(0, 297) + '…';
    if (out.length < 30) out.push([classifyNote(seg), seg]);
  });
  return { n: out, rx: r.n };
}
