// The daily summary as it reads in Slack (Dec 1): short. One line per client, the one with the most
// time first; each piece of work cut to its gist (the title before " — ", no asides in parentheses,
// the first sentence), the same one only once, at most three, then "+N more".
// A gist is never cut mid-thought with "…" (Dec 1, later): a long one ends at the last whole clause
// that fits (before a ";", ",", " and ", " + " …), else it keeps its whole first sentence.
// The full descriptions stay in Radar (Time → Daily Summary, the Timesheet).
const MAX_ITEMS = 3, MAX_CHARS = 60, HARD_MAX = 90;
const TAIL = /\s+(and|or|to|the|a|an|of|for|with|on|in|at|by|from|into|plus|so|then|&|\+)$/i;

const trimEnd = s => s.replace(/[\s.,;:—–&+-]+$/, '');
// A cut piece: no dangling "and", "the", "to" … at its end
function tidy(s) {
  let t = trimEnd(s);
  while (TAIL.test(t)) t = trimEnd(t.replace(TAIL, ''));
  return t;
}

// The longest start of s, at most max characters, that ends where a clause ends: after a ";" first,
// else a ",", else before an " and ", " + ", " with " … (an "and" can sit inside one item of a list)
function clauseCut(s, max) {
  for (const re of [/;\s/g, /,\s/g, /\s(?:and|plus|then|so|while|after|before|with|\+|&)\s/gi]) {
    let best = -1, m;
    while ((m = re.exec(s))) { if (m.index > max) break; if (m.index >= 12) best = m.index; }
    if (best > 0) return tidy(s.slice(0, best));
  }
  return '';
}

function gist(desc) {
  let s = String(desc || '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  s = s.split(/\s[—–]\s|\s-\s/)[0];                                   // "Title — the details"
  const colon = s.indexOf(': ');                                      // "Speed up mobile (…): hero preload, …"
  if (colon > 0 && s.slice(0, colon).trim().split(' ').length >= 3) s = s.slice(0, colon);
  s = s.replace(/\s*\([^)]*\)/g, '').replace(/\s+([,.;:])/g, '$1').trim();   // asides in parentheses
  const dot = s.search(/(?<!\b(?:vs|e\.g|i\.e|etc|approx|St|Dr|Mr|Ms|No))[.!?](?=\s+["“A-Z0-9]|$)/);
  if (dot > 15) s = s.slice(0, dot);                                  // the first sentence
  s = trimEnd(s);
  if (s.length > MAX_CHARS) {
    const c = clauseCut(s, MAX_CHARS);                                // the last whole clause that fits
    if (c) s = c;
    else if (s.length > HARD_MAX) {                                   // one long clause: its words, no "…"
      const cut = s.slice(0, HARD_MAX + 1), sp = cut.lastIndexOf(' ');
      s = tidy(sp > 30 ? cut.slice(0, sp) : cut.slice(0, HARD_MAX));
    }
  }
  return s;
}

// entries: [{ client, service, description, minutes }] → Slack lines
function summaryLines(entries) {
  const by = new Map();
  (entries || []).forEach(e => {
    const k = String((e && e.client) || 'Unknown client');
    if (!by.has(k)) by.set(k, { client: k, minutes: 0, items: [] });
    const g = by.get(k), t = gist(e && e.description);
    g.minutes += Number(e && e.minutes) || 0;
    if (t && !g.items.some(x => x.toLowerCase() === t.toLowerCase())) g.items.push(t);
  });
  return [...by.values()].sort((a, b) => b.minutes - a.minutes).map(g => {
    const shown = g.items.slice(0, MAX_ITEMS), more = g.items.length - shown.length;
    return `• *${g.client}*${shown.length ? ` — ${shown.join(' · ')}` : ''}${more > 0 ? ` · +${more} more` : ''}`;
  }).join('\n');
}

module.exports = { gist, summaryLines, MAX_ITEMS, MAX_CHARS, HARD_MAX };
