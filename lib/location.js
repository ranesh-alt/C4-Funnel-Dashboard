// Turns the free-text location cells ("Bengaluru", "Gurugram, Haryana", "San Francisco (team: Delhi NCR)", "To verify") into a few clean groups
// for the Location filter. Not personal data: only city names. The EARLIEST place named in the text wins.
export const LOCATIONS = ['Bengaluru', 'Mumbai', 'Gurugram', 'Delhi NCR', 'Hyderabad', 'Chennai', 'Pune', 'Other India', 'International', 'Remote', 'Other', 'To verify'];

const GROUPS = [
  ['Bengaluru', /bengaluru|bangalore|\bblr\b|hsr layout|koramangala|indiranagar|bellandur|whitefield|marathahalli|sarjapur|madiwala|ulsoor|domlur|basavanagudi|jayanagar|electronic city|hebbal|bannerghatta/i],
  ['Mumbai', /mumbai|navi mumbai|thane|andheri|malad|worli|bandra|powai|lower parel|goregaon|\bbkc\b|\bmmr\b/i],
  ['Gurugram', /gurugram|gurgaon|\bggn\b|udyog vihar|golf course/i],
  ['Delhi NCR', /delhi|noida|ghaziabad|faridabad|gautam buddha|\bncr\b/i],
  ['Hyderabad', /hyderabad|hitech city|gachibowli/i],
  ['Chennai', /chennai|madras/i],
  ['Pune', /\bpune\b|hinjewadi|baner/i],
  ['Other India', /ahmedabad|indore|goa\b|coimbatore|patiala|varanasi|baramati|kolkata|jaipur|chandigarh|kochi|cochin|lucknow|nagpur|surat|bhopal|visakhapatnam|mysuru|mysore|\bindia\b/i],
  ['International', /san francisco|new york|\bnyc\b|manhattan|\busa\b|u\.s\.|united states|california|palo alto|mountain view|san mateo|san bruno|los altos|saratoga|jersey city|atlanta|houston|texas|delaware|short hills|cambridge|london|\buk\b|singapore|dubai|hong kong|sweden|indonesia|bay area|stanford|cupertino/i],
  ['Remote', /\bremote\b/i],
];

export function normaliseLocation(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (!s || /^(to verify|unknown|tbd|n\/a|not found)/i.test(s)) return 'To verify';     // text that STARTS with "To verify" stays unverified even if it names a place
  let best = null, at = Infinity;
  GROUPS.forEach(([name, re]) => { const m = re.exec(s); if (m && m.index < at) { at = m.index; best = name; } });
  if (best) return best;
  return /verify|unknown|not found|n\/a|tbd/i.test(s) ? 'To verify' : 'Other';     // a place we do not recognise
}
