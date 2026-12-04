// Shared by every server-side file that needs to DM someone on Slack —
// api/send-slack-message.js's dm action (frontend-triggered) and
// cron-google-calendar-sync.js's reminder functions (no browser involved
// at all, so they can't go through the frontend's sendNotification()
// chokepoint or call an API route on themselves). Same underlying
// send/skip logic factored out here so those callers don't duplicate it.

// admin = the caller's already-created Supabase service-role client —
// this module never creates its own, same convention as push-notify.js.
// Silently does nothing if SLACK_BOT_TOKEN isn't configured, this person
// has no Slack ID on file, or they've muted this notification type — a
// Slack DM is always a supplementary alert alongside whatever in-app
// notification the caller already inserted, never the only place
// something is recorded. Mute check reuses the exact same
// muted_notification_types list that already gates in-app/push
// notifications, rather than a second, separate Slack-specific list —
// one mute means muted everywhere.
//
// Never on a weekend (the team's Saturday and Sunday, lib/workdays.js): the team doesn't work
// then, so nothing goes to Slack. The in-app notification still lands, and the daily jobs leave
// their reminders for Monday. opts.anyDay is for a send someone asked for themselves (the daily
// summaries' Send button).
//
// When it goes (Dec 4, lib/slack-hours.js): in "one morning message" mode the kinds that message
// carries (due today, past due, overdue updates, follow-ups, sprint check-ins) don't go one by one,
// and nothing goes before the person's day starts: it waits and goes then. opts.anyDay sends are
// never held; opts.queued is a held one going out now.
const { isTeamWeekend } = require('./workdays');

async function sendSlackDM(admin, userId, type, text, overrideSlackId, opts){
  if (!process.env.SLACK_BOT_TOKEN) return { sent: false, reason: 'not_configured' };
  if (!(opts && opts.anyDay)) { try { if (await isTeamWeekend(admin)) return { sent: false, reason: 'weekend' }; } catch (e) {} }

  // the whole row: slack_mode, slack_brief_at and time_zone exist once addendum-slack-brief.sql is run
  const { data: profile } = await admin.from('team_profiles').select('*').eq('id', userId).maybeSingle();
  const targetSlackId = overrideSlackId || profile?.slack_user_id;
  if (!targetSlackId) return { sent: false, reason: 'no_slack_id' };
  if (profile && ((profile.muted_notification_types || []).includes(type) || (profile.muted_notification_types || []).includes('slack:' + type))) return { sent: false, reason: 'muted' };
  if (profile && !(opts && opts.anyDay)) {
    let held = null;
    try { held = await require('./slack-hours').slackGate(admin, profile, type, text, opts); } catch (e) {}
    if (held) return held;
  }

  try {
    const res = await fetch('https://slack.com/api/chat.postMessage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${process.env.SLACK_BOT_TOKEN}` },
      body: JSON.stringify({ channel: targetSlackId, text }),
    });
    const data = await res.json();
    // Same rule as the client-message flow in send-slack-message.js —
    // Slack's Web API returns HTTP 200 even on failure, so ok:false in
    // the body (not the status code) is the real signal.
    if (!res.ok || !data.ok) {
      if (['invalid_auth', 'token_revoked', 'account_inactive', 'not_authed', 'token_expired'].includes(data.error)) await require('./conn-alerts').connLost(admin, 'slack', { why: 'Slack stopped accepting Radar’s app token.' }).catch(() => {});   // Nov 26
      return { sent: false, reason: data.error || 'slack_error' };
    }
    await require('./conn-alerts').connOk(admin, 'slack').catch(() => {});
    return { sent: true };
  } catch (e) {
    return { sent: false, reason: String(e) };
  }
}

module.exports = { sendSlackDM };
