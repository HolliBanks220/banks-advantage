// Callback schedule rules for the CWC CRM.
//
// A callback is a promise to call someone. It is not an appointment.
// These helpers decide three things the page used to get wrong:
//   1. An unresolved callback from a previous day stays on the schedule,
//      in Overdue, the same way an appointment does.
//   2. Logging a later call outcome (including No answer), or dismissing
//      the callback, clears that promise.
//   3. A callback goes on Google Calendar only when it has a real clock
//      time and the box is checked. The box defaults to checked in the UI.
//
// Appointment objects never get isCallback. Callers that count appointments
// must skip items where isCallback or isFollowUp is set.

const RESOLVING_OUTCOMES = new Set([
  'No answer',
  'Conversation',
  'Text sent',
  'Voicemail',
  'Appt set',
  'No show',
  'Not interested',
  'Follow-up scheduled',
  'Follow-up complete',
  'Follow-up canceled',
  'Sale',
  'No sale',
  'Continuation',
  'Callback cleared',
  'Rescheduled',
  'Cancelled',
  'Pushed off',
]);

const TERMINAL_SCHEDULE_STATUSES = ['Closed', 'Dead', 'No sale'];

function callbackEntryHasClockTime(cl) {
  if (!cl || !cl.callback_dt) return false;
  if (cl.callback_has_time === true) return true;
  if (cl.callback_has_time === false) return false;
  const d = new Date(cl.callback_dt);
  if (isNaN(d.getTime())) return false;
  // Legacy entries stored a blank time as 9:00 AM local. That is not a promise
  // to call at 9:00, so it does not belong on the clock.
  return !(d.getHours() === 9 && d.getMinutes() === 0 && d.getSeconds() === 0);
}

function isResolvingLogEntry(cl) {
  if (!cl || cl.outcome === 'Callback') return false;
  if (RESOLVING_OUTCOMES.has(cl.outcome)) return true;
  return Number(cl.dials) > 0;
}

function latestCallbackEntry(log) {
  const arr = Array.isArray(log) ? log : [];
  for (let i = arr.length - 1; i >= 0; i--) {
    if (arr[i] && arr[i].outcome === 'Callback') return arr[i];
  }
  return null;
}

function scheduledCallbackEntry(log) {
  const arr = Array.isArray(log) ? log : [];
  for (let i = arr.length - 1; i >= 0; i--) {
    if (arr[i] && arr[i].outcome === 'Callback' && callbackEntryHasClockTime(arr[i])) return arr[i];
  }
  return null;
}

// The pending callback is the most recent Callback entry. It is resolved when
// that entry was dismissed, or when any later log line is a real call outcome.
// The outcome does not have to fall after the scheduled minute: calling early
// and hitting No answer is the call she made.
// Dials stored ON the callback entry itself do not resolve it. Those are the
// dials she spent booking the callback, not the callback.
function isCallbackLogResolved(log) {
  const arr = Array.isArray(log) ? log : [];
  let idx = -1;
  for (let i = 0; i < arr.length; i++) {
    if (arr[i] && arr[i].outcome === 'Callback') idx = i;
  }
  if (idx === -1) return true;
  if (arr[idx].callback_resolved_at) return true;
  for (let i = idx + 1; i < arr.length; i++) {
    if (isResolvingLogEntry(arr[i])) return true;
  }
  return false;
}

// Clock-timed callback that is still the latest callback and still unresolved.
// A newer callback, even one with no time, replaces it. A later No answer clears it.
function pendingScheduledCallbackEntry(log) {
  const scheduled = scheduledCallbackEntry(log);
  const latest = latestCallbackEntry(log);
  if (!scheduled || scheduled !== latest) return null;
  if (isCallbackLogResolved(log)) return null;
  return scheduled;
}

function scheduleCallbackItems(clients) {
  const out = [];
  (clients || []).forEach(c => {
    if (!c || TERMINAL_SCHEDULE_STATUSES.includes(c.status)) return;
    const cb = pendingScheduledCallbackEntry(c.call_log);
    if (!cb || !cb.callback_dt) return;
    out.push({
      clientId: c.id,
      clientName: c.name,
      datetime: cb.callback_dt,
      note: cb.callback_note || cb.note || 'Callback',
      isCallback: true,
    });
  });
  return out;
}

// Same day buckets the sidebar uses for appointments.
// A time earlier today stays in Today. Overdue is a previous day, on or after
// the cutoff (old abandoned business stays off the list). Callbacks use this
// same split so a missed callback does not vanish overnight.
function partitionScheduleDays(items, now, cutoff) {
  const todayStr = now.toDateString();
  const overdue = [];
  const today = [];
  const later = [];
  (items || []).forEach(a => {
    if (!a || !a.datetime) return;
    const dt = new Date(a.datetime);
    if (isNaN(dt.getTime())) return;
    if (dt.toDateString() === todayStr) today.push(a);
    else if (dt > now) later.push(a);
    else if (!cutoff || dt >= cutoff) overdue.push(a);
  });
  const byTime = (a, b) => new Date(a.datetime) - new Date(b.datetime);
  overdue.sort(byTime);
  today.sort(byTime);
  later.sort(byTime);
  return { overdue, today, later };
}

function appointmentCount(items) {
  return (items || []).filter(a => a && !a.isCallback && !a.isFollowUp).length;
}

// The checkbox defaults to checked in the picker. A date with no clock time
// must not become a 9:00 AM calendar event.
function callbackWantsCalendar(opts) {
  const o = opts || {};
  return !!(o.checked && o.hasTime && o.hasDate);
}

function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function callbackSidebarCardHtml(a) {
  const now = a && a.now ? new Date(a.now) : new Date();
  const dt = new Date(a && a.datetime);
  const isToday = !isNaN(dt.getTime()) && dt.toDateString() === now.toDateString();
  const dateStr = isToday || isNaN(dt.getTime())
    ? ''
    : dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) + ' - ';
  const timeStr = isNaN(dt.getTime())
    ? ''
    : dt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const mins = isNaN(dt.getTime()) ? 0 : (dt - now) / 60000;
  const dueNow = mins <= 5;
  const late = mins < -5 ? ' - owed an outcome' : '';
  const id = escapeHtml(a && a.clientId);
  return '<div class="appt-sidebar-item ap-item ap-callback' + (dueNow ? ' ap-due' : '') + '" onclick="openClient(\'' + id + '\')">' +
    '<div class="ap-name">' + escapeHtml(a && a.clientName) + '</div>' +
    '<div class="ap-time">&#128222; ' + dateStr + timeStr + late + '</div>' +
    '<div class="ap-kind">Callback</div>' +
    '<button type="button" class="ap-clear" onclick="event.stopPropagation();dismissCallback(\'' + id + '\')">Clear</button>' +
    '</div>';
}

Object.assign(globalThis, {
  RESOLVING_OUTCOMES,
  callbackEntryHasClockTime,
  isResolvingLogEntry,
  latestCallbackEntry,
  scheduledCallbackEntry,
  isCallbackLogResolved,
  pendingScheduledCallbackEntry,
  scheduleCallbackItems,
  partitionScheduleDays,
  appointmentCount,
  callbackWantsCalendar,
  callbackSidebarCardHtml,
});
