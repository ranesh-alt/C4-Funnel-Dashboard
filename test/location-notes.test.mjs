
import test from 'node:test';
import assert from 'node:assert/strict';
import { normaliseLocation as L, LOCATIONS } from '../lib/location.js';
import { redactNote, parseNotes } from '../lib/notes.js';

test('location: real values from the trackers land in the right city group', () => {
  const cases = {
    'Bengaluru': 'Bengaluru', 'Bangalore': 'Bengaluru', 'Bengaluru (also Dubai DIFC office)': 'Bengaluru', 'Bengaluru (US HQ: San Mateo)': 'Bengaluru',
    'Mumbai': 'Mumbai', 'Thane': 'Mumbai', 'Gurugram': 'Gurugram', 'Gurugram (HQ per LinkedIn)': 'Gurugram', 'Gurugram, Haryana': 'Gurugram',
    'Delhi': 'Delhi NCR', 'New Delhi': 'Delhi NCR', 'New Delhi, Delhi': 'Delhi NCR', 'Delhi, India': 'Delhi NCR', 'Delhi NCR': 'Delhi NCR', 'Noida': 'Delhi NCR',
    'Greater Delhi Area': 'Delhi NCR', 'Gautam Buddha Nagar, Uttar Pradesh': 'Delhi NCR', 'Delhi this week (per mixer list)': 'Delhi NCR', 'Delhi (US HQ: Cupertino)': 'Delhi NCR',
    'Hyderabad': 'Hyderabad', 'Chennai': 'Chennai', 'Pune': 'Pune',
    'Ahmedabad': 'Other India', 'Indore': 'Other India', 'Goa': 'Other India', 'Coimbatore': 'Other India', 'Patiala, Punjab': 'Other India', 'Varanasi': 'Other India', 'Baramati': 'Other India', 'India': 'Other India',
    'San Francisco': 'International', 'San Francisco Bay Area': 'International', 'USA (Delaware entity, per CRM)': 'International', 'New York City': 'International', 'Singapore': 'International',
    'Dubai': 'International', 'London': 'International', 'UK': 'International', 'Houston, Texas, USA': 'International', 'Täby, Sweden (per CRM)': 'International', 'Indonesia': 'International', 'Cambridge': 'International',
    'San Francisco (team: Delhi NCR)': 'International', 'Los Altos, USA (team: Bengaluru)': 'International', 'New York City (India team: Bengaluru)': 'International',
    'Remote': 'Remote', 'To verify': 'To verify', 'To verify (not found on LinkedIn)': 'To verify', 'To verify (LinkedIn shows India only)': 'To verify', '': 'To verify', '   ': 'To verify',
    'Narnia': 'Other',
  };
  Object.entries(cases).forEach(([i, want]) => assert.equal(L(i), want, JSON.stringify(i)));
  Object.values(cases).forEach((v) => assert.ok(LOCATIONS.includes(v), v));
  assert.equal(L(null), 'To verify'); assert.equal(L(undefined), 'To verify');
});

test('notes: contact details are removed before anything is stored', () => {
  const t = 'Diwali tracker: sahil.b@cred.club, 9769684243 · Student status: Interview Start · +91 98765 43210 · see https://www.linkedin.com/in/x-123/ · 080 4123 4567';
  const r = parseNotes(t);
  const flat = JSON.stringify(r.n);
  assert.ok(!/@|\d{10}|linkedin|https?:|4123/.test(flat), flat);
  assert.ok(r.rx >= 4);
  assert.equal(redactNote('Last C3 posting Aug 2026 · Team ~318 (Tracxn) · 25+ LPA roles shared').n, 0);   // ordinary numbers are left alone
});

test('notes: the five kinds', () => {
  const g = (s) => parseNotes(s).n[0][0];
  assert.equal(g('RED: Aditi 1:1 account - coordinate with Aditi'), 0); assert.equal(g('Add LinkedIn, phone and email'), 0);
  assert.equal(g('CRM L2'), 1); assert.equal(g('Mixer status: Approved'), 1); assert.equal(g('Team ~318 (Tracxn)'), 2); assert.equal(g('City: Mumbai'), 2);
  assert.equal(g('POC added from Firdose CRM on 5 Nov'), 3); assert.equal(g("Loves cricket, ask about his daughter's school"), 4);
  assert.deepEqual(parseNotes(null), { n: [], rx: 0 }); assert.deepEqual(parseNotes('  '), { n: [], rx: 0 });
  assert.deepEqual(parseNotes('CRM L2 · crm l2 ; Jobs C3').n.map((x) => x[1]), ['CRM L2', 'Jobs C3']);
});

test('notes: a label left alone after its link or number was removed is dropped; real short notes are kept', () => {
  assert.deepEqual(parseNotes('Met at demo day; loves cricket · see https://www.linkedin.com/in/x-1').n.map((x) => x[1]), ['Met at demo day', 'loves cricket']);
  assert.deepEqual(parseNotes('Phone: 9876543210 · CRM L2').n.map((x) => x[1]), ['CRM L2']);
  assert.deepEqual(parseNotes('Email · Email from you · see you at the mixer').n.map((x) => x[1]), ['Email', 'Email from you', 'see you at the mixer']);
});
