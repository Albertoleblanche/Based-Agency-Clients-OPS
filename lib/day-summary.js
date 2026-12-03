// One person's daily summary to Slack (Dec 3): what they worked on, client by client, the short form
// (lib/slack-summary.js). The same for Time's Send to Slack (api/send-slack-message.js
// personal-summaries) and for the summary Radar sends by itself (lib/time-auto.js).
//
// Where it goes: to the Slack ID they chose in Settings → Profile ("Send it to a different Slack ID"),
// from their own Slack, as them; if they haven't connected Slack as themselves (or their Slack can't
// post it), Radar's bot sends it, saying whose it is. With no other ID chosen, to them, from Radar.

const { sendSlackDM } = require('./slack-notify');
const { slackMeSendToId } = require('./slack-me');
const { summaryLines } = require('./slack-summary');

const dateLabelOf = date => new Date(date + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });

// person: { userId, name, entries: [{ client, service, description, minutes }] }
// → { userId, name, sent, via: 'them' | 'radar', reason?, notAsThem? }
async function deliverSummary(admin, person, date) {
  const { data: profile } = await admin
    .from('team_profiles').select('name, daily_summary_slack_id, slack_user_id, muted_notification_types').eq('id', person.userId).maybeSingle();
  const overrideId = (profile?.daily_summary_slack_id || '').trim() || null;
  const dateLabel = dateLabelOf(date), entryLines = summaryLines(person.entries || []);
  if (overrideId && overrideId !== profile?.slack_user_id) {
    const muted = profile.muted_notification_types || [];
    if (muted.includes('daily_summary') || muted.includes('slack:daily_summary')) return { userId: person.userId, name: person.name, sent: false, reason: 'muted' };
    const mine = await slackMeSendToId(admin, person.userId, overrideId, `*My Daily Summary — ${dateLabel}*\n\n${entryLines}`);
    if (mine.ok) return { userId: person.userId, name: person.name, sent: true, via: 'them' };
    const who = profile?.name || person.name || 'Daily Summary';
    const result = await sendSlackDM(admin, person.userId, 'daily_summary', `*${who}’s Daily Summary — ${dateLabel}*\n\n${entryLines}`, overrideId, { anyDay: true });
    return { userId: person.userId, name: person.name, ...result, via: 'radar', notAsThem: mine.notConnected ? 'not_connected' : (mine.error || 'slack_error') };
  }
  const result = await sendSlackDM(admin, person.userId, 'daily_summary', `*Your Daily Summary — ${dateLabel}*\n\n${entryLines}`, overrideId, { anyDay: true });
  return { userId: person.userId, name: person.name, ...result, via: 'radar' };
}

// Their day as Radar has it: { userId, name, minutes, entries } (time_entries, the client names)
async function dayOf(admin, userId, date) {
  const [{ data: rows }, { data: clients }, { data: profile }] = await Promise.all([
    admin.from('time_entries').select('*').eq('user_id', userId).eq('entry_date', date).is('deleted_at', null),
    admin.from('clients').select('id, name'),
    admin.from('team_profiles').select('name').eq('id', userId).maybeSingle(),
  ]);
  const nameOf = id => ((clients || []).find(c => c.id === id) || {}).name || 'Unknown client';
  const entries = (rows || []).map(e => ({ client: nameOf(e.client_id), service: e.service || '', description: e.description || '', minutes: e.minutes || 0 }));
  return { userId, name: profile?.name || '', minutes: entries.reduce((s, e) => s + e.minutes, 0), entries };
}

// Who gets it, in words: the teammate whose Slack ID it is ("Dan"), "you" when it's their own
async function recipientName(admin, userId) {
  const { data: p } = await admin.from('team_profiles').select('daily_summary_slack_id, slack_user_id').eq('id', userId).maybeSingle();
  const id = String((p && p.daily_summary_slack_id) || '').trim();
  if (!id || id === (p && p.slack_user_id)) return { name: 'you', self: true, ok: !!(id || (p && p.slack_user_id)) };
  const { data: to } = await admin.from('team_profiles').select('name, access_revoked').eq('slack_user_id', id).limit(1);
  const n = to && to[0] && !to[0].access_revoked ? String(to[0].name || '').split(' ')[0] : '';
  return { name: n || 'the Slack ID you chose', self: false, ok: true };
}

module.exports = { deliverSummary, dayOf, recipientName, dateLabelOf };
