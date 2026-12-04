// How a client's weekly update is written: the AI prompt (with the writer's own structure
// from their profile, and the rules every update follows) and the plain version used when
// the AI isn't available. Shared by the desktop app and the phone app; the server's copy
// for automatic drafts is in lib/update-automations.js.

function buildUpdatePrompt(c, includedImprovements){
  // win-prompt.js: the same prompt the server's automatic drafts use
  return winDraftPrompt({
    name: c.name, contact: clientContact(c), service: c.service, sow: c.sow, appName: settings.appName || 'Based Agency',
    bullets: includedImprovements.map(i => '- ' + i.text).join('\n'),
    structure: ((myProfile && myProfile.email_instructions) || '').trim(),
    // a client who gets its win in its WhatsApp group: a short group message, not an email
    whatsapp: typeof winViaWhatsapp === 'function' && winViaWhatsapp(c),
    // what a win is for a client a "wins that send themselves" rule covers (auto-wins.js)
    winNote: typeof winNoteFor === 'function' ? winNoteFor(c) : '',
  });
}
function plainUpdateDraft(c, items){
  return winPlainDraft({ contact: clientContact(c), items: items.map(i => i.text), whatsapp: typeof winViaWhatsapp === 'function' && winViaWhatsapp(c) });
}

// The subject an update goes out with (Dec 1): its own, written with it (the first part's that has one,
// for an update in parts), else the client's name and "this week's wins". Never the app's name.
function updateSubjectFor(c, ds){
  const own = (ds || []).map(d => String((d && d.draftSubject) || '').trim()).find(Boolean);
  return own || winFallbackSubject(c ? c.name : '');
}
// As the Queue and Review show it: the subject it went out with once sent (an update sent before Dec 1
// kept none: "Your weekly update", as before), else the one it will go out with.
function updateSubjectShown(c, ds, sent){
  const own = (ds || []).map(d => String((d && d.draftSubject) || '').trim()).find(Boolean);
  return own || (sent ? 'Your weekly update' : winFallbackSubject(c ? c.name : ''));
}
