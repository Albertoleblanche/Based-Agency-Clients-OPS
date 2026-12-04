// The weekly update prompt, written as a win the way the Nov 9–17 sprints described it: a win is
// something that's a win in the client's mind (a lead, a call, a booked job, a ranking), not "we did
// this many pages". It leads with one win, told like a person texting the client, with the proof,
// then "let us know how it goes" or what's next. Priority 1 a real result, 2 something we changed
// because of what we saw in their data, 3 the work, told as what it's doing to get them there.
// Since Nov 25 it covers the rest of the week's work too (one logged item is often several things
// done to the account or site): the win first, then the rest in the same voice, as what it does for
// them; behind-the-scenes steps stay out. Since Dec 4 every logged item gets its own sentence or more
// (a busy week's WhatsApp message had told a whole item in half a sentence), and winWriteChecked asks
// once more when the message left out a point of the log.
// It greets the client's main contact by first name ("Hey Mike, big win for you!"), or "Hey guys".
// One copy for the app (js/core/drafting.js) and the server (lib/update-automations.js), so the
// drafts read the same whoever writes them.
// Since Dec 1 an email comes with its own subject, about that week's win, on a first "Subject:" line
// (winSplitSubject takes it off and the draft keeps it apart; drafting.js updateSubjectFor). Before, every
// email went out as "Your weekly update from <app name>".

function winDraftPrompt(o){
  // o: { name, contact, service, sow, bullets, appName, structure, whatsapp, winNote }
  // winNote (Dec 1): what a win is for clients of one service, from the auto-wins rule that covers this
  // client (lib/auto-wins.js, js/features/auto-wins.js): a hosting and maintenance client's week is
  // mostly the steps the lines below leave out, so the rule says how to tell those.
  const who = String(o.contact || '').trim(), first = winFirstNames(who);
  const services = o.service ? `${o.service} (our internal names, for context only: describe the work in plain words and never name these to the client)` : 'n/a';
  const facts = `Client: ${o.name}
Main contact: ${who ? `${who} (greet them as "${first}")` : 'not known (greet the team: "Hey guys")'}
Services: ${services}
Scope notes: ${o.sow || 'n/a'}
Work logged this week:
${o.bullets}`;
  const wins = `What a win is:
- A win is something that's a win in the client's mind, not ours. To a home-services owner that's a lead, a call, a booked job, a lower cost per lead, showing up higher on Google, homeowners picking them over a competitor. "We built 10 pages" is a win for us; "homeowners searching for your service in your city now find you" is a win for them.
- Lead with ONE win from the log, the strongest one, in this order:
  1. A real result: a lead or call that came in, a booked job, cost per lead going down, a page moving up in Google, more traffic.
  2. Something we changed because of what we saw in their numbers: blocked junk calls, made more of the ads that are working, built pages for searches that are bringing people in. Say what we saw, then what we did. Don't say "proactively"; just say it.
  3. Only when there's neither: the work, told as what it's doing to get them more calls and jobs.
- Then tell them the rest of what we did for them this week: every logged item is in the message with its specifics, never squeezed into a passing mention, so nothing worth telling them is left out. One logged item often holds several changes; each one counts. An item already written to the client (it talks to them as "you") says what they should hear: keep every point it makes, in fewer words if you need. Say each as what it does for them (more calls, more quote requests, better leads), and put related changes in one sentence. Keep it flowing as the same message: never a list, never "Also this week", never headings.
- Leave out behind-the-scenes steps the client doesn't need: backups, baseline benchmarks, testing, internal tools. If we planned what comes next (an audit, a roadmap), say it in a few words as what's next.
- Keep the numbers, pages, places and dates from the log: they're the proof.
- Never claim a result that isn't in the log, and never make up what we "saw". For new work, say what it's there to do, not an outcome that hasn't happened.

How it sounds, like these, where [name] is the main contact's first name ("guys" when there's none). The voice only; never borrow their facts:
- "Hey [name], big win for you! A new lead just came in from your ads, and it looks like it's for a $650K home. Let us know how it goes!"
- "[name], great news! Your kitchen remodel page was on page 3 of Google and it's now the 6th result, so more homeowners searching for a remodel find you first."
- "Hey [name], quick win this week: we saw a couple of calls come in for work you don't do, so we blocked those searches. Your budget now goes to the calls you want."
- "Hey [name], big win! The two ads bringing in the most leads are doing great, so we made three more just like them. They went live today; we'll share how they're doing Friday."`;
  const winsFor = o.winNote ? `\n\nFor this client a win is this, and it comes first wherever the lines above disagree (what to leave out included):\n${String(o.winNote).trim()}` : '';
  const rules = `Rules that apply no matter what, never overridden by anything above:
- Be specific: the number, the page, the place, the ad. Never a vague claim like "improved performance" or "optimized the account".
- If a logged item is vague, don't invent details to make it sound bigger.
- Never say anything that could make the agency look bad: no admitting mistakes, no internal problems, no hedging, no excuses. Confident and excited, never overstated.
- Never leave a placeholder like [name] in the message.
${o.whatsapp ? '- No subject line and no comments about the message itself: output only the message.' : `- No comments about the email itself. Output exactly this: the first line is "Subject: " and the subject, then an empty line, then the email body.`}`;
  // the subject, for an email
  const subject = o.whatsapp ? '' : `

The subject line:
- About this week's win, the way a person would write it to this client: specific (the number, the page, the place, the ad), 3 to 9 words, under 60 characters, sentence case.
- Like these, for the shape only; never borrow their facts: "A new kitchen lead from your ads", "Your remodel page is now 6th on Google", "Junk calls blocked, budget on real leads".
- Never "weekly update" or "this week's update", never our agency's or our app's name, no emoji, no exclamation marks, no clickbait, no quotes around it.`;

  if(o.whatsapp) return `Write this week's win for ${o.name}, a home-services/construction client, as a WhatsApp message to their group from their marketing agency (${o.appName}). Someone at the agency pastes it into the group.
${facts}

${wins}${winsFor}

Shape:
- Like a person texting. Open with a short, excited line to ${who ? first : 'the team'} that calls it a win, like "Hey ${first || 'guys'}, big win for you!" or "${who ? first : 'Hey guys'}, great news!" Vary it from week to week, and keep it honest to the size of the win: a real result is a big win; work in progress is good news.
- Then the win in two or three short sentences, the result first, then the rest of the week's work: a sentence for each logged item, more when one holds several changes.
- End with "Let us know how it goes" or what's next and when.
- 25 to 70 words for a single change; with several, as long as it takes to say each one (often 100 to 200 words); plain text, no markdown, at most one emoji.

${rules}`;

  if(o.structure) return `Write this week's win for ${o.name}, a home-services/construction client, as an email from their marketing agency (${o.appName}).

The agency has set an exact structure below. Follow it precisely and completely: every element it describes (greeting, paragraph order, sign-off, length, tone). Do NOT fall back to any generic or default structure, even partially:

--- REQUIRED STRUCTURE ---
${o.structure}
--- END REQUIRED STRUCTURE ---

${facts}

${wins}${winsFor}${subject}

${rules}`;

  return `Write this week's win for ${o.name}, a home-services/construction client, as an email from their marketing agency (${o.appName}).
${facts}

${wins}${winsFor}

Shape:
- Open with a short, excited line to ${who ? first : 'the team'} that calls it a win, like "Hi ${first || 'there'}, big win for you this week!" Keep it honest to the size of the win.
- Then the win in two to four short sentences, the result first, in the same warm, excited voice as the examples.
- Then the rest of the week's work, in a short paragraph or two: a sentence or more for each logged item.
- End with what's next and when, or "let us know how it goes".
- 40 to 110 words for a single change; with several, as long as it takes to say each one (often 150 to 250 words); plain language, no lists, no signature block.${subject}

${rules}`;
}

// "Mike Johnson" → "Mike"; "Mike & Sarah Lee" or "Mike, Sarah" → "Mike and Sarah".
function winFirstNames(contact){
  const parts = String(contact || '').split(/\s*(?:&|\+|,|\/|\band\b)\s*/i).map(p => p.trim().split(/\s+/)[0]).filter(Boolean);
  return parts.length > 1 ? parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1] : (parts[0] || '');
}

// When the AI can't write it: the first logged item, said plainly as good news, greeting the contact.
function winPlainDraft(o){
  // o: { contact, items: [text], whatsapp }
  const first = winFirstNames(o.contact);
  const t = o.items && o.items[0] ? String(o.items[0]).trim().replace(/[.!]*$/, '.') : 'Here’s what we worked on for you this week.';
  return o.whatsapp
    ? `Hey ${first || 'guys'}, good news this week! ${t} We’ll let you know how it’s doing.`
    : `Hi ${first || 'there'},\n\nGood news this week! ${t}\n\nWe’ll let you know how it’s doing.`;
}

// The AI's email, its "Subject:" line taken off: { subject, body }. No such line: no subject, the text as it is.
function winSplitSubject(text){
  const t = String(text || '').replace(/^\s+/, '');
  const m = t.match(/^(?:\*\*|__)?\s*subject\s*(?:line)?\s*:\s*(?:\*\*|__)?\s*([^\n]*)\n?/i);
  if(!m) return { subject: '', body: String(text || '').trim() };
  const subject = m[1].replace(/\*\*|__/g, '').replace(/^["'“‘]+|["'”’]+$/g, '').replace(/\s+/g, ' ').trim().slice(0, 120);
  return { subject, body: t.slice(m[0].length).replace(/^\s+/, '').trim() };
}
// When a draft has no subject of its own (written without the AI, or before Dec 1): the client's name and
// "this week's wins", never the app's name.
function winFallbackSubject(clientName){ return `${String(clientName || '').trim() || 'Your'}${clientName ? ':' : ''} this week’s wins`.replace(/^Your this/, 'This'); }

// ---- every point of the log, in the message (Dec 4) ----------------------------------------------
// A busy week's message told its second item in half a sentence and left out the rest (a privacy policy
// prepared for the client, unused plugins removed). A point is a sentence of a logged item with something
// specific in it: a number, or a name (a capitalized word inside the sentence, like "Privacy Policy" or
// "Greensboro"). It's in the message when any of those is. Behind-the-scenes sentences (backups,
// baselines, testing) are left to the prompt's own rule. winLeftOut lists the points left out;
// winWriteChecked writes the message and, when points are left out, asks once more with them named,
// keeping whichever version leaves out fewer.
const WIN_NUM_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const WIN_STOP = new Set(['The', 'This', 'That', 'These', 'Those', 'Then', 'There', 'They', 'Their', 'Them', 'We', 'Our', 'Ours', 'You', 'Your', 'And', 'But', 'Also', 'For', 'With', 'From', 'Into', 'Every', 'All', 'Each', 'Now', 'Its', 'His', 'Her', 'Hey', 'Hi']);
const WIN_BACKSTAGE = /\b(back ?ups?|backed up|baselines?|benchmarks?|test(?:ed|ing|s)?|internal)\b/i;
const winEsc = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function winPointKeys(sentence){
  const s = String(sentence || '');
  const nums = (s.match(/\d[\d,]*(?:\.\d+)?%?/g) || []).map(n => n.replace(/[,%]/g, '')).filter(Boolean);
  const names = s.split(/\s+/).slice(1).map(w => w.replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, '')).filter(w => /^[A-Z][A-Za-z'’-]{2,}$/.test(w) && !WIN_STOP.has(w));
  return { nums: [...new Set(nums)], names: [...new Set(names)] };
}
function winHas(text, k){
  if(k.num != null){
    const n = Number(k.num), word = Number.isInteger(n) && n >= 0 && n < WIN_NUM_WORDS.length ? WIN_NUM_WORDS[n] : '';
    const t = String(text).replace(/(\d),(?=\d{3})/g, '$1');
    return new RegExp(`(^|[^\\d.])${winEsc(k.num)}(?!\\d)`).test(t) || (!!word && new RegExp(`\\b${word}\\b`, 'i').test(t));
  }
  return new RegExp(`\\b${winEsc(k.name)}`, 'i').test(String(text));
}
// The sentences of these logged items (their texts) whose specifics aren't in the message
function winLeftOut(items, text){
  const out = [];
  (items || []).forEach(it => String(it || '').split(/(?<=[.!?])\s+(?=[A-Z"“])|\n+/).map(x => x.trim()).filter(Boolean).forEach(sentence => {
    if(WIN_BACKSTAGE.test(sentence)) return;
    const { nums, names } = winPointKeys(sentence), keys = [...nums.map(num => ({ num })), ...names.map(name => ({ name }))];
    if(keys.length && !keys.some(k => winHas(text, k))) out.push(sentence);
  }));
  return out;
}
function winAgainPrompt(prompt, first, missing){
  return `${prompt}

Your message was:
${first}

It left out these points from the log. Each one has to be in the message, with its specifics, said as what it does for them. Write the whole message again with them in, keeping everything else, the same voice, and the same rules and shape (the rules still say what stays out):
${missing.map(m => '- ' + m).join('\n')}`;
}
// ask(prompt) → the AI's reply as text ('' when it fails). The reply as the AI wrote it (subject line included).
async function winWriteChecked(ask, prompt, items){
  const first = String((await ask(prompt)) || '').trim();
  if(!first) return '';
  const missing = winLeftOut(items, winSplitSubject(first).body);
  if(!missing.length) return first;
  let again = '';
  try { again = String((await ask(winAgainPrompt(prompt, first, missing))) || '').trim(); } catch(e) {}
  if(!again) return first;
  return winLeftOut(items, winSplitSubject(again).body).length < missing.length ? again : first;
}

if(typeof module !== 'undefined' && module.exports) module.exports = { winDraftPrompt, winFirstNames, winPlainDraft, winSplitSubject, winFallbackSubject, winLeftOut, winWriteChecked, winAgainPrompt };
