import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const sandbox = {};
vm.runInNewContext(
  fs.readFileSync(new URL('../lib/callbacks.js', import.meta.url), 'utf8'),
  sandbox
);
const {
  appointmentCount,
  callbackEntryHasClockTime,
  callbackSidebarCardHtml,
  callbackWantsCalendar,
  isCallbackLogResolved,
  partitionScheduleDays,
  pendingScheduledCallbackEntry,
  scheduleCallbackItems,
} = sandbox;

const NOW = new Date(2026, 11, 14, 15, 0, 0); // Mon Dec 14 2026, 3:00 PM local
const CUTOFF = new Date(2026, 6, 1, 0, 0, 0); // July 1 2026, same cutoff as appointments

function at(y, m, d, h, min) {
  return new Date(y, m, d, h, min, 0, 0).toISOString();
}

test('a callback booked with dials is still pending until a later outcome', () => {
  const log = [{
    ts: at(2026, 11, 12, 14, 0),
    outcome: 'Callback',
    dials: 3,
    callback_dt: at(2026, 11, 12, 15, 0),
    callback_has_time: true,
    gcal_event_id: 'evt-donna',
  }];
  assert.equal(isCallbackLogResolved(log), false);
  assert.ok(pendingScheduledCallbackEntry(log));
});

test('No answer after the callback clears it, even if she called before the scheduled minute', () => {
  const booked = {
    ts: at(2026, 11, 14, 9, 0),
    outcome: 'Callback',
    dials: 1,
    callback_dt: at(2026, 11, 14, 16, 0),
    callback_has_time: true,
  };
  const early = {
    ts: at(2026, 11, 14, 9, 30),
    outcome: 'No answer',
    dials: 1,
  };
  assert.ok(new Date(early.ts) < new Date(booked.callback_dt));
  assert.equal(isCallbackLogResolved([booked, early]), true);
  assert.equal(pendingScheduledCallbackEntry([booked, early]), null);
});

test('a No answer logged before the callback was booked does not clear it', () => {
  const log = [
    { ts: at(2026, 11, 10, 11, 0), outcome: 'No answer', dials: 1 },
    {
      ts: at(2026, 11, 12, 14, 0),
      outcome: 'Callback',
      dials: 1,
      callback_dt: at(2026, 11, 12, 15, 0),
      callback_has_time: true,
    },
  ];
  assert.equal(isCallbackLogResolved(log), false);
});

test('Voicemail, text, conversation, and appointment outcomes clear a callback', () => {
  const cb = {
    ts: at(2026, 11, 12, 14, 0),
    outcome: 'Callback',
    dials: 1,
    callback_dt: at(2026, 11, 12, 15, 0),
    callback_has_time: true,
  };
  for (const outcome of ['Voicemail', 'Text sent', 'Conversation', 'Appt set', 'Not interested']) {
    assert.equal(isCallbackLogResolved([cb, { ts: at(2026, 11, 14, 10, 0), outcome, dials: 0 }]), true, outcome);
  }
});

test('dismissing stamps the callback and clears it without a new call', () => {
  const log = [{
    ts: at(2026, 11, 12, 14, 0),
    outcome: 'Callback',
    dials: 1,
    callback_dt: at(2026, 11, 12, 15, 0),
    callback_has_time: true,
    callback_resolved_at: at(2026, 11, 14, 16, 0),
    callback_resolved_how: 'dismissed',
  }];
  assert.equal(isCallbackLogResolved(log), true);
  assert.equal(log[0].outcome, 'Callback');
});

test('a newer callback replaces the older scheduled one', () => {
  const log = [
    {
      ts: at(2026, 11, 12, 14, 0),
      outcome: 'Callback',
      dials: 1,
      callback_dt: at(2026, 11, 12, 15, 0),
      callback_has_time: true,
    },
    { ts: at(2026, 11, 13, 9, 0), outcome: 'Callback', dials: 1, callback_dt: null },
  ];
  assert.equal(pendingScheduledCallbackEntry(log), null);
  assert.equal(isCallbackLogResolved(log), false);
});

test('overdue callbacks stay on the schedule and are not appointments', () => {
  const clients = [
    {
      id: 'appt-1',
      name: 'Appointment Person',
      status: 'Appointment set',
      call_log: [],
    },
    {
      id: 'cb-overdue',
      name: 'Donna Barboza',
      status: 'Working',
      call_log: [{
        ts: at(2026, 11, 12, 14, 0),
        outcome: 'Callback',
        dials: 3,
        callback_dt: at(2026, 11, 12, 15, 15),
        callback_has_time: true,
      }],
    },
    {
      id: 'cb-today',
      name: 'Today Callback',
      status: 'Working',
      call_log: [{
        ts: at(2026, 11, 14, 8, 0),
        outcome: 'Callback',
        dials: 1,
        callback_dt: at(2026, 11, 14, 9, 30),
        callback_has_time: true,
      }],
    },
    {
      id: 'cb-later',
      name: 'Later Callback',
      status: 'Working',
      call_log: [{
        ts: at(2026, 11, 14, 8, 0),
        outcome: 'Callback',
        dials: 1,
        callback_dt: at(2026, 11, 15, 10, 0),
        callback_has_time: true,
      }],
    },
    {
      id: 'cb-old',
      name: 'Old Callback',
      status: 'Working',
      call_log: [{
        ts: at(2026, 5, 1, 10, 0),
        outcome: 'Callback',
        dials: 1,
        callback_dt: at(2026, 5, 1, 11, 0),
        callback_has_time: true,
      }],
    },
    {
      id: 'cb-done',
      name: 'Already Called',
      status: 'Working',
      call_log: [
        {
          ts: at(2026, 11, 12, 14, 0),
          outcome: 'Callback',
          dials: 1,
          callback_dt: at(2026, 11, 12, 15, 0),
          callback_has_time: true,
        },
        { ts: at(2026, 11, 13, 10, 0), outcome: 'No answer', dials: 1 },
      ],
    },
    {
      id: 'cb-dead',
      name: 'Closed Lead',
      status: 'Dead',
      call_log: [{
        ts: at(2026, 11, 12, 14, 0),
        outcome: 'Callback',
        dials: 1,
        callback_dt: at(2026, 11, 12, 15, 0),
        callback_has_time: true,
      }],
    },
  ];

  const callbacks = scheduleCallbackItems(clients);
  const ids = (rows) => [...rows].map(c => c.clientId);
  assert.deepEqual(ids(callbacks).sort(), ['cb-later', 'cb-old', 'cb-overdue', 'cb-today']);
  assert.ok([...callbacks].every(c => c.isCallback === true));

  const appointments = [{
    clientId: 'appt-1',
    clientName: 'Appointment Person',
    datetime: at(2026, 11, 13, 11, 0),
  }];
  const days = partitionScheduleDays(callbacks, NOW, CUTOFF);
  const apptDays = partitionScheduleDays(appointments, NOW, CUTOFF);

  assert.deepEqual(ids(days.overdue), ['cb-overdue']);
  assert.deepEqual(ids(days.today), ['cb-today']);
  assert.deepEqual(ids(days.later), ['cb-later']);
  assert.deepEqual(ids(apptDays.overdue), ['appt-1']);

  const shown = [...apptDays.overdue, ...days.overdue, ...days.today, ...days.later];
  assert.equal(appointmentCount(shown), 1);
  assert.equal(shown.filter(c => c.isCallback).length, 3);
});

test('a passed callback from earlier today stays in Today, not Overdue', () => {
  const items = scheduleCallbackItems([{
    id: 'cb-today',
    name: 'Morning',
    status: 'Working',
    call_log: [{
      outcome: 'Callback',
      callback_dt: at(2026, 11, 14, 9, 0),
      callback_has_time: true,
    }],
  }]);
  const days = partitionScheduleDays(items, NOW, CUTOFF);
  assert.equal(days.today.length, 1);
  assert.equal(days.overdue.length, 0);
});

test('date-only callbacks are not treated as a 9:00 AM commitment', () => {
  const nine = new Date(2026, 11, 15, 9, 0, 0).toISOString();
  assert.equal(callbackEntryHasClockTime({ callback_dt: nine, callback_has_time: false }), false);
  assert.equal(callbackEntryHasClockTime({ callback_dt: nine }), false);
  assert.equal(callbackEntryHasClockTime({
    callback_dt: at(2026, 11, 15, 15, 0),
    callback_has_time: true,
  }), true);
  const items = scheduleCallbackItems([{
    id: 'date-only',
    name: 'Thursday',
    status: 'Working',
    call_log: [{ outcome: 'Callback', callback_dt: nine, callback_has_time: false }],
  }]);
  assert.equal(items.length, 0);
});

test('calendar checkbox defaults on, but only a real time is sent', () => {
  assert.equal(callbackWantsCalendar({ checked: true, hasTime: true, hasDate: true }), true);
  assert.equal(callbackWantsCalendar({ checked: false, hasTime: true, hasDate: true }), false);
  assert.equal(callbackWantsCalendar({ checked: true, hasTime: false, hasDate: true }), false);
  assert.equal(callbackWantsCalendar({ checked: true, hasTime: true, hasDate: false }), false);
});

test('sidebar card is labeled as a callback and can be cleared', () => {
  const html = callbackSidebarCardHtml({
    clientId: 'abc',
    clientName: 'Donna <Barboza>',
    datetime: at(2026, 11, 12, 15, 15),
    now: NOW,
  });
  assert.match(html, /ap-callback/);
  assert.match(html, /ap-due/);
  assert.match(html, /Callback/);
  assert.match(html, /Clear/);
  assert.match(html, /dismissCallback\('abc'\)/);
  assert.match(html, /Donna &lt;Barboza&gt;/);
  assert.doesNotMatch(html, /ap-phone|ap-advanced|appointment/);
});
