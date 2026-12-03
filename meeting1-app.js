import {
  computePicture,
  deathChoices,
  formatMoney,
  inferDtype,
  money,
  repairLegacySnapshot,
} from './meeting1-calc.js';

const LS_KEY = 'ba_m1_clients_v2';
const LS_OLD = 'ba_m1_clients';
const OPEN_KEY = 'ba_m1_open';

const $ = (id) => document.getElementById(id);

let isCouple = true;
let curKey = null;
let storageMode = 'checking';
let cleanSnap = '';
let saveChain = Promise.resolve();
let booting = true;

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]));
}

function newClientId() {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, '0');
  return `c_${Date.now().toString(36)}_${hex}`;
}

function todayString() {
  const date = new Date();
  return `${date.getMonth() + 1}/${date.getDate()}/${date.getFullYear()}`;
}

function fieldValue(root, name) {
  const el = root.querySelector(`[data-field="${name}"]`);
  if (!el) return '';
  if (el.type === 'checkbox') return el.checked;
  return el.value;
}

function readFields(root) {
  const data = {};
  root.querySelectorAll('[data-field]').forEach((el) => {
    data[el.dataset.field] = el.type === 'checkbox' ? el.checked : el.value;
  });
  return data;
}

function setField(root, name, value) {
  const el = root.querySelector(`[data-field="${name}"]`);
  if (!el) return;
  if (el.type === 'checkbox') el.checked = Boolean(value);
  else el.value = value ?? '';
}

function labelFor(data) {
  const name = String(data?.c1name || '').trim();
  const partner = String(data?.c2name || '').trim();
  const who = data?.isCouple !== false && partner ? `${name} & ${partner}` : name;
  const date = String(data?.mdate || '').trim();
  if (!who) return 'Client';
  return date ? `${who} · ${date}` : who;
}

function readDb() {
  try {
    const parsed = JSON.parse(localStorage.getItem(LS_KEY) || '');
    if (parsed && typeof parsed.records === 'object') return parsed;
  } catch {
    /* start fresh */
  }
  return { records: {} };
}

function writeDb(db) {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(db));
  } catch {
    setStatus('This device is out of room for a local backup', false);
  }
}

function repairLegacy(data) {
  return repairLegacySnapshot(data);
}

function migrateLegacy() {
  const db = readDb();
  let old = null;
  try {
    old = JSON.parse(localStorage.getItem(LS_OLD) || 'null');
  } catch {
    old = null;
  }
  if (!old || typeof old !== 'object') return;
  for (const [id, rec] of Object.entries(old)) {
    if (!rec?.data || db.records[id]) continue;
    const data = repairLegacy(rec.data);
    db.records[id] = {
      id,
      label: rec.lbl || labelFor(data),
      data,
      updatedAt: '',
      pending: true,
    };
  }
  writeDb(db);
  localStorage.removeItem(LS_OLD);
}

function writeLocal(record, pending) {
  const db = readDb();
  const data = record.data;
  db.records[record.id] = {
    id: record.id,
    label: record.label || labelFor(data),
    name: record.name || '',
    date: record.date || data?.mdate || '',
    data,
    updatedAt: record.updatedAt || new Date().toISOString(),
    pending,
  };
  writeDb(db);
}

function removeLocal(id) {
  const db = readDb();
  delete db.records[id];
  writeDb(db);
}

function snap() {
  return {
    _v: 2,
    isCouple,
    c1name: $('c1name').value,
    c2name: $('c2name').value,
    c1age: $('c1age').value,
    c2age: $('c2age').value,
    mdate: $('mdate').value,
    refby: $('refby').value,
    desired: $('desired').value,
    healthcare: $('healthcare').value,
    statedGap: $('statedGap').value,
    mnotes: $('mnotes').value,
    statements: $('chkStatements').checked,
    appointment: $('chkAppt').checked,
    accountsNoted: $('chkAccounts').checked,
    gapSaved: $('chkGap').checked,
    confirmed: $('chkConfirmed').checked,
    ci: [...document.querySelectorAll('#cirows tr')].map(readFields),
    income: [...document.querySelectorAll('#irows tr')].map(readFields),
    liabs: [...document.querySelectorAll('#lrows tr')].map(readFields),
    accounts: [...document.querySelectorAll('#acards .acard')].map(readFields),
  };
}

function isDirty() {
  return JSON.stringify(snap()) !== cleanSnap;
}

function setClean() {
  cleanSnap = JSON.stringify(snap());
  paintStatus();
}

function hasNegative() {
  return [...document.querySelectorAll('input[type="number"]')].some(
    (el) => el.value !== '' && Number(el.value) < 0,
  );
}

function paintStatus() {
  const el = $('cstat');
  if (!el) return;
  if (hasNegative()) {
    el.textContent = 'Amounts can’t be negative';
    el.className = 'cstat';
    return;
  }
  if (isDirty()) {
    el.textContent = 'Unsaved changes';
    el.className = 'cstat';
    return;
  }
  if (!curKey) {
    el.textContent = '';
    el.className = 'cstat';
    return;
  }
  if (storageMode === 'missing') {
    el.textContent = 'Saved on this device — storage not connected';
    el.className = 'cstat';
    return;
  }
  if (storageMode === 'offline') {
    el.textContent = 'Saved on this device';
    el.className = 'cstat';
    return;
  }
  el.textContent = 'Saved';
  el.className = 'cstat ok';
}

function setStatus(message, ok) {
  const el = $('cstat');
  el.textContent = message;
  el.className = 'cstat' + (ok ? ' ok' : '');
}

function showBanner(kind) {
  const el = $('storageBanner');
  el.hidden = false;
  el.classList.toggle('offline', kind !== 'missing');
  if (kind === 'missing') {
    el.textContent = 'Storage not connected. Records stay on this device until Redis is connected in Vercel. They will not show up on another phone or computer yet.';
  } else if (kind === 'auth') {
    el.textContent = 'Sign-in did not reach the save service. Records stay on this device.';
  } else {
    el.textContent = 'Can’t reach storage right now. Records stay on this device and will sync when the connection is back.';
  }
}

function hideBanner() {
  $('storageBanner').hidden = true;
}

function flashSaved() {
  const badge = $('savedbadge');
  badge.classList.add('show');
  setTimeout(() => badge.classList.remove('show'), 2500);
}

function names() {
  return {
    c1: $('c1name').value.trim() || 'Client 1',
    c2: $('c2name').value.trim() || 'Client 2',
  };
}

function applyCouple() {
  document.querySelectorAll('.c2f, .cpl-sc, .cpl-th, .cpl-show').forEach((el) => {
    el.classList.toggle('hidden', !isCouple);
  });
  document.querySelectorAll('.cpl-hide').forEach((el) => {
    el.classList.toggle('hidden', isCouple);
  });
  document.querySelectorAll('#cirows tr, #irows tr').forEach((row) => {
    const who = fieldValue(row, 'who') || fieldValue(row, 'own');
    row.classList.toggle('row-off', !isCouple && who === 'c2');
  });
  $('scenarioGrid').classList.toggle('single', !isCouple);
  $('tog-couple').classList.toggle('on', isCouple);
  $('tog-single').classList.toggle('on', !isCouple);
}

function syncTiming(row) {
  const timing = fieldValue(row, 'timing') || 'now';
  const wrap = row.querySelector('.age-wrap');
  if (wrap) wrap.hidden = timing !== 'starts_age' && timing !== 'stops_age';
  const label = row.querySelector('.age-label');
  if (label) label.textContent = timing === 'stops_age' ? 'stop age' : 'start age';
}

function syncDeathOptions(row) {
  const select = row.querySelector('[data-field="death"]');
  if (!select) return;
  const dtype = inferDtype(fieldValue(row, 'src'));
  if (select.dataset.dtype === dtype && select.options.length) return;
  const current = select.value;
  select.dataset.dtype = dtype;
  select.replaceChildren();
  for (const [value, label] of deathChoices(dtype)) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    select.appendChild(option);
  }
  select.value = [...select.options].some((option) => option.value === current) ? current : '';
}

function syncAccount(card) {
  const type = fieldValue(card, 'type');
  const section = card.querySelector('.annuity-section');
  if (section) section.hidden = type !== 'fia' && type !== 'annuity';
  const phase = fieldValue(card, 'phase');
  card.querySelectorAll('[data-phase]').forEach((el) => {
    el.hidden = el.dataset.phase !== phase;
  });
}

function paintSurvivor(row) {
  const death = fieldValue(row, 'death');
  const wrap = row.querySelector('.red-wrap');
  if (wrap) wrap.hidden = death !== 'reduced';
  const cell = row.querySelector('.sur-cell');
  if (!cell) return;
  const amt = money(fieldValue(row, 'amt'));
  const red = money(fieldValue(row, 'red'));
  const dtype = inferDtype(fieldValue(row, 'src'));
  cell.replaceChildren();
  const span = document.createElement('span');
  span.className = 'sr';
  if (death === 'ss_higher') {
    const amounts = [...document.querySelectorAll('#irows tr')]
      .filter((item) => inferDtype(fieldValue(item, 'src')) === 'ss')
      .map((item) => money(fieldValue(item, 'amt')));
    const higher = amounts.reduce((max, value) => Math.max(max, value), 0);
    span.textContent = `${formatMoney(higher)}/mo`;
    cell.appendChild(span);
    if (amounts.filter((value) => value > 0).length < 2) {
      const flag = document.createElement('span');
      flag.className = 'ss-flag';
      flag.textContent = 'Only one Social Security amount entered';
      cell.appendChild(flag);
    }
    return;
  }
  if (death === 'ss_claim') {
    span.className = 'sr unk';
    span.textContent = 'May claim — verify';
  } else if (death === 'cont') {
    span.textContent = `${formatMoney(amt)}/mo`;
  } else if (death === 'js50') {
    span.textContent = `${formatMoney(Math.round(amt * 0.5))}/mo (50%)`;
  } else if (death === 'reduced') {
    span.textContent = `${formatMoney(red)}/mo`;
  } else if (death === 'stops' || death === 'ss_none') {
    span.className = 'sr stop';
    span.textContent = death === 'stops' ? '$0 — stops' : '$0';
  } else if (dtype === 'ss' || dtype === 'pension' || death === 'tbd' || death === '') {
    span.className = 'sr stop';
    span.textContent = death === 'tbd' ? '$0 (assumed — verify)' : '$0 (assumed)';
  } else {
    span.className = 'sr unk';
    span.textContent = '—';
  }
  cell.appendChild(span);
}

function readPicture() {
  return {
    isCouple,
    desired: $('desired').value,
    healthcare: $('healthcare').value,
    statedGap: $('statedGap').value,
    c1Age: $('c1age').value,
    c2Age: $('c2age').value,
    income: [...document.querySelectorAll('#irows tr')].map(readFields),
    jobs: [...document.querySelectorAll('#cirows tr')].map((row) => ({
      who: fieldValue(row, 'who'),
      amt: fieldValue(row, 'amt'),
    })),
    liabilities: [...document.querySelectorAll('#lrows tr')].map(readFields),
    accounts: [...document.querySelectorAll('#acards .acard')].map((card) => ({
      balance: fieldValue(card, 'balance'),
    })),
  };
}

function setGap(id, gap) {
  const el = $(id);
  el.textContent = gap.text;
  el.className = 'scgv' + (gap.covered ? ' ok' : '');
}

function survivorLine(label, amount) {
  const wrap = document.createElement('div');
  const note = document.createElement('span');
  note.style.fontSize = '.7rem';
  note.style.opacity = '.7';
  note.textContent = label;
  const strong = document.createElement('strong');
  strong.textContent = formatMoney(amount);
  wrap.append(note, strong);
  return wrap;
}

function calculate() {
  applyCouple();
  document.querySelectorAll('#irows tr').forEach((row) => {
    syncTiming(row);
    syncDeathOptions(row);
    paintSurvivor(row);
  });
  document.querySelectorAll('#cirows tr').forEach(syncTiming);
  document.querySelectorAll('#acards .acard').forEach(syncAccount);
  document.querySelectorAll('input[type="number"]').forEach((el) => {
    el.classList.toggle('bad', el.value !== '' && Number(el.value) < 0);
  });

  const picture = computePicture(readPicture());
  const { c1, c2 } = names();
  $('sc-c1-lbl').textContent = `If ${c1} Passes`;
  $('sc-c2-lbl').textContent = `If ${c2} Passes`;
  const needLabel = picture.healthcare > 0 ? 'Desired + healthcare' : 'Desired income';
  document.querySelectorAll('.des-label').forEach((el) => {
    el.textContent = needLabel;
  });
  $('sc-both-inc').textContent = formatMoney(picture.bothIncome);
  $('sc-both-des').textContent = formatMoney(picture.need);
  $('sc-job').textContent = formatMoney(picture.jobIncome);
  setGap('sc-both-gap', picture.bothGap);
  $('sc-c1-inc').textContent = formatMoney(picture.ifC1Passes);
  $('sc-c1-des').textContent = formatMoney(picture.need);
  setGap('sc-c1-gap', picture.c1Gap);
  $('sc-c2-inc').textContent = formatMoney(picture.ifC2Passes);
  $('sc-c2-des').textContent = formatMoney(picture.need);
  setGap('sc-c2-gap', picture.c2Gap);
  $('itotal').textContent = formatMoney(picture.bothIncome);
  const survivor = $('isurtotal');
  survivor.replaceChildren();
  if (picture.isCouple) {
    survivor.append(
      survivorLine(`If ${c1} passes: `, picture.ifC1Passes),
      survivorLine(`If ${c2} passes: `, picture.ifC2Passes),
    );
  }
  const stated = $('sgrow');
  if (picture.statedGap > 0) {
    stated.classList.add('show');
    $('sgdisp').textContent = `${formatMoney(picture.statedGap)}/mo (their words)`;
  } else stated.classList.remove('show');
  $('ltotal').textContent = formatMoney(picture.liabilityMonthly);
  const reality = $('reality');
  if (picture.totalBalance > 0) {
    reality.style.display = 'block';
    $('r-bal').textContent = formatMoney(picture.totalBalance);
    $('r-draw').textContent = `${formatMoney(picture.drawMonthly)}/mo`;
    $('r-note').textContent = picture.drawAssumed
      ? 'From an assumed age of 65 to 90, before fees and taxes. Add a current age for a better estimate.'
      : `From age ${picture.drawAge} to 90, before fees and taxes.`;
  } else reality.style.display = 'none';
}

function markDirty() {
  if (booting) return;
  const name = $('c1name').value.trim();
  if (name && !hasNegative()) {
    if (!curKey) curKey = newClientId();
    const data = snap();
    writeLocal({
      id: curKey,
      label: labelFor(data),
      data,
      updatedAt: new Date().toISOString(),
    }, true);
    sessionStorage.setItem(OPEN_KEY, curKey);
    $('delBtn').style.display = 'inline-block';
    if (storageMode !== 'connected') setClean();
  }
  if (storageMode === 'connected' || !name || hasNegative()) paintStatus();
  clearTimeout(markDirty.timer);
  markDirty.timer = setTimeout(() => {
    if ($('c1name').value.trim()) saveClient({ manual: false });
  }, 1000);
}

function selectBox(field, options, value, extra) {
  const select = document.createElement('select');
  select.dataset.field = field;
  if (extra) select.className = extra;
  for (const [val, label] of options) {
    const option = document.createElement('option');
    option.value = val;
    option.textContent = label;
    select.appendChild(option);
  }
  select.value = value ?? '';
  return select;
}

function textInput(field, value, placeholder, type = 'text') {
  const input = document.createElement('input');
  input.type = type;
  input.dataset.field = field;
  input.placeholder = placeholder || '';
  input.autocomplete = 'off';
  if (type === 'number') {
    input.min = '0';
    input.step = 'any';
    input.inputMode = 'decimal';
  }
  input.value = value ?? '';
  return input;
}

function cell(label, node) {
  const td = document.createElement('td');
  td.dataset.label = label;
  td.appendChild(node);
  return td;
}

function removeButton() {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'dbtn';
  button.dataset.action = 'remove';
  button.textContent = '✕';
  button.setAttribute('aria-label', 'Remove row');
  return button;
}

function addCIRow(data = {}) {
  const tr = document.createElement('tr');
  tr.append(
    cell('Source', textInput('src', data.src, 'Employer / source...')),
    cell('Who', selectBox('who', [['', 'Who?'], ['c1', 'Client 1'], ['c2', 'Client 2']], data.who || '')),
    cell('Type', selectBox('type', [['ft', 'Full-time'], ['pt', 'Part-time'], ['self', 'Self-employed'], ['other', 'Other']], data.type || 'ft')),
    cell('Monthly amount', textInput('amt', data.amt, '0', 'number')),
    cell('Stops at age', textInput('stopAge', data.stopAge, 'age', 'number')),
    cell('Notes', textInput('note', data.note, 'Notes...')),
    cell('', removeButton()),
  );
  $('cirows').appendChild(tr);
}

function addIncomeRow(data = {}) {
  const tr = document.createElement('tr');
  const death = selectBox('death', deathChoices(inferDtype(data.src || '')), data.death || '');
  death.dataset.dtype = inferDtype(data.src || '');
  const timing = selectBox(
    'timing',
    [
      ['now', 'Active now'],
      ['starts_age', 'Not yet — starts at age...'],
      ['stops_age', 'Active now, stops at age...'],
      ['never', 'Not active / placeholder'],
    ],
    data.timing || 'now',
  );
  const ageWrap = document.createElement('div');
  ageWrap.className = 'age-wrap';
  const age = textInput('ageVal', data.ageVal, 'age', 'number');
  age.className = 'age-val';
  const ageLabel = document.createElement('label');
  ageLabel.className = 'age-label';
  ageLabel.textContent = 'start age';
  ageWrap.append(age, ageLabel);
  const timingCell = document.createElement('div');
  timingCell.className = 'timing-cell';
  timingCell.append(timing, ageWrap);

  const redWrap = document.createElement('div');
  redWrap.className = 'red-wrap';
  redWrap.hidden = true;
  const red = textInput('red', data.red, 'Survivor amt/mo', 'number');
  redWrap.appendChild(red);
  const deathCell = document.createElement('div');
  deathCell.append(death, redWrap);

  const dup = document.createElement('input');
  dup.type = 'checkbox';
  dup.dataset.field = 'dup';
  dup.checked = Boolean(data.dup);

  const sur = document.createElement('td');
  sur.className = 'sur-cell cpl-th';
  sur.dataset.label = 'Survivor receives';

  const deathTd = document.createElement('td');
  deathTd.className = 'cpl-th';
  deathTd.dataset.label = 'At death of owner';
  deathTd.appendChild(deathCell);

  const dupTd = document.createElement('td');
  dupTd.dataset.label = 'Also in Current Income?';
  dupTd.style.textAlign = 'center';
  dupTd.appendChild(dup);

  tr.append(
    cell('Source', textInput('src', data.src, 'SS, Pension, Rental, Annuity...')),
    cell('Owner', selectBox('own', [['', '?'], ['c1', 'Client 1'], ['c2', 'Client 2'], ['joint', 'Joint']], data.own || '')),
    cell('Amount / mo', textInput('amt', data.amt, '0', 'number')),
    cell('When active', timingCell),
    deathTd,
    sur,
    dupTd,
    cell('Notes', textInput('note', data.note, 'Notes...')),
    cell('', removeButton()),
  );
  $('irows').appendChild(tr);
  syncTiming(tr);
  syncDeathOptions(tr);
}

function addLiabRow(data = {}) {
  const tr = document.createElement('tr');
  tr.append(
    cell('Description', textInput('desc', data.desc, 'Mortgage, car, cards...')),
    cell('Balance owed', textInput('bal', data.bal, '0', 'number')),
    cell('Monthly payment', textInput('pay', data.pay, '0', 'number')),
    cell('Years left', textInput('yrs', data.yrs, 'yrs', 'number')),
    cell('Notes', textInput('note', data.note, 'Notes...')),
    cell('', removeButton()),
  );
  $('lrows').appendChild(tr);
}

function labeled(label, control) {
  const wrap = document.createElement('div');
  wrap.className = 'f';
  const lab = document.createElement('label');
  lab.textContent = label;
  wrap.append(lab, control);
  return wrap;
}

function grid(columns, ...nodes) {
  const wrap = document.createElement('div');
  wrap.className = `fg fg${columns}`;
  nodes.forEach((node) => wrap.appendChild(node));
  return wrap;
}

function addAccount(data = {}) {
  const card = document.createElement('div');
  card.className = 'acard';
  const head = document.createElement('div');
  head.className = 'ach';
  const title = document.createElement('div');
  title.className = 'act';
  title.textContent = 'Account';
  const del = document.createElement('button');
  del.type = 'button';
  del.className = 'adel';
  del.dataset.action = 'remove';
  del.textContent = '✕';
  del.setAttribute('aria-label', 'Remove account');
  head.append(title, del);
  const body = document.createElement('div');
  body.className = 'acb';
  body.append(
    grid(
      4,
      labeled('Owner', selectBox('owner', [['', 'Not sure'], ['c1', 'Client 1'], ['c2', 'Client 2'], ['joint', 'Joint']], data.owner || '')),
      labeled('Account type', selectBox('type', [
        ['', 'Not sure'], ['401k', '401(k)'], ['ira', 'IRA (Traditional)'], ['roth', 'Roth IRA'],
        ['403b', '403(b)'], ['457', '457'], ['tsp', 'TSP'], ['fia', 'FIA'], ['annuity', 'Annuity'],
        ['brokerage', 'Brokerage'], ['pension', 'Pension'], ['other', 'Other'],
      ], data.type || '')),
      labeled('Approximate balance', textInput('balance', data.balance, '0', 'number')),
      labeled('Tax status', selectBox('tax', [['', 'Not sure'], ['pretax', 'Pre-tax'], ['roth', 'Roth / After-tax'], ['mixed', 'Mixed']], data.tax || '')),
    ),
    grid(
      4,
      labeled('Know avg rate of return (last 5 yrs)?', selectBox('rateKnown', [['idk', 'No / Not sure'], ['yes', 'Yes'], ['approx', 'Rough idea']], data.rateKnown || 'idk')),
      labeled('Know what fees they\'re paying?', selectBox('feesKnown', [['idk', 'No / Not sure'], ['yes', 'Yes'], ['approx', 'Rough idea']], data.feesKnown || 'idk')),
      labeled('Know how much income it will generate?', selectBox('incomeKnown', [['idk', 'No / Not sure'], ['yes', 'Yes'], ['approx', 'Rough idea']], data.incomeKnown || 'idk')),
      labeled('Statements — collected?', selectBox('statements', [['no', 'Not yet'], ['yes', 'Yes — in hand'], ['sending', 'They\'re sending'], ['online', 'Online access only']], data.statements || 'no')),
    ),
  );
  const ann = document.createElement('div');
  ann.className = 'annuity-section';
  ann.hidden = true;
  const annTitle = document.createElement('div');
  annTitle.className = 'annuity-title';
  annTitle.textContent = 'Annuity / FIA details';
  ann.append(
    annTitle,
    grid(
      3,
      labeled('Current phase', selectBox('phase', [
        ['', 'Not sure'],
        ['accum', 'Accumulation — not drawing yet'],
        ['draw', 'Draw phase — GIR not yet on'],
        ['gir', 'GIR active — income flowing'],
      ], data.phase || '')),
      labeled('Notes on this annuity', textInput('annNote', data.annNote, 'Carrier, product, anything notable...')),
      document.createElement('div'),
    ),
  );
  const accum = document.createElement('div');
  accum.dataset.phase = 'accum';
  accum.hidden = true;
  accum.append(grid(
    3,
    labeled('Death benefit type', selectBox('deathBenefitType', [
      ['', 'Not sure'], ['account', 'Account value'], ['premium', 'Return of premium'],
      ['step', 'Stepped-up / highest anniversary value'], ['rider', 'Enhanced death benefit rider'],
    ], data.deathBenefitType || '')),
    labeled('Death benefit to survivor as...', selectBox('deathBenefitForm', [
      ['', 'Not sure'], ['lump', 'Lump sum'], ['income', 'Continued income'], ['unknown', "Don't know"],
    ], data.deathBenefitForm || '')),
    labeled('Planned income start age', textInput('plannedStartAge', data.plannedStartAge, 'e.g. 70', 'number')),
  ));
  const draw = document.createElement('div');
  draw.dataset.phase = 'draw';
  draw.hidden = true;
  draw.append(
    grid(
      4,
      labeled('Current monthly draw', textInput('currentDraw', data.currentDraw, '0', 'number')),
      labeled('Planned GIR start age', textInput('girStart', data.girStart, 'e.g. 72', 'number')),
      labeled('Projected GIR income / mo', textInput('projectedGir', data.projectedGir, '0', 'number')),
      labeled('GIR survivorship', selectBox('girSurv', [
        ['', 'Not sure'], ['full', 'Continues in full'], ['reduced', 'Reduced amount'],
        ['stops', 'Stops entirely'], ['unknown', "Don't know"],
      ], data.girSurv || '')),
    ),
    grid(
      2,
      labeled('Remaining death benefit to survivor?', selectBox('remainingDeath', [
        ['', 'Not sure'], ['account', 'Yes — account value passes'], ['premium', 'Yes — return of premium'],
        ['none', 'No — nothing passes'], ['unknown', "Don't know"],
      ], data.remainingDeath || '')),
      labeled('Notes', textInput('drawNote', data.drawNote, 'Anything else...')),
    ),
  );
  const gir = document.createElement('div');
  gir.dataset.phase = 'gir';
  gir.hidden = true;
  gir.append(grid(
    4,
    labeled('GIR monthly income', textInput('girIncome', data.girIncome, '0', 'number')),
    labeled('GIR survivorship', selectBox('girSurvLive', [
      ['', 'Not sure'], ['full', 'Continues in full'], ['reduced', 'Reduced amount'],
      ['stops', 'Stops entirely'], ['unknown', "Don't know"],
    ], data.girSurvLive || '')),
    labeled('Reduced survivorship amount / mo', textInput('girReduced', data.girReduced, '0 if N/A', 'number')),
    labeled('Remaining account value to survivor?', selectBox('girRemainder', [
      ['', 'Not sure'], ['yes', 'Yes'], ['no', 'No — income exhausted principal'], ['unknown', "Don't know"],
    ], data.girRemainder || '')),
  ));
  ann.append(accum, draw, gir);
  body.append(ann, labeled('Account notes / things to look into', textInput('accountNotes', data.accountNotes, 'Flag anything unclear or TBD...')));
  card.append(head, body);
  $('acards').appendChild(card);
  syncAccount(card);
  renumberAccounts();
}

function renumberAccounts() {
  document.querySelectorAll('#acards .acard').forEach((card, index) => {
    card.querySelector('.act').textContent = `Account ${index + 1}`;
  });
}

function clearRows() {
  $('cirows').replaceChildren();
  $('irows').replaceChildren();
  $('lrows').replaceChildren();
  $('acards').replaceChildren();
}

function defaultRows() {
  addCIRow({ who: 'c1' });
  addCIRow({ who: 'c2' });
  addIncomeRow({ src: 'Social Security', own: 'c1' });
  addIncomeRow({ src: 'Social Security', own: 'c2' });
  addIncomeRow({ src: 'Pension', own: 'c1' });
  addIncomeRow({ src: 'Rental Income', own: 'joint' });
  addLiabRow({ desc: 'Primary Mortgage' });
  addLiabRow({ desc: 'Credit Cards / Other Debt' });
  addAccount();
}

function setChecks(data) {
  $('chkStatements').checked = Boolean(data.statements);
  $('chkAppt').checked = Boolean(data.appointment);
  $('chkAccounts').checked = Boolean(data.accountsNoted);
  $('chkGap').checked = Boolean(data.gapSaved);
  $('chkConfirmed').checked = Boolean(data.confirmed);
}

function clearForm() {
  ['c1name', 'c2name', 'c1age', 'c2age', 'refby', 'desired', 'healthcare', 'statedGap', 'mnotes'].forEach((id) => {
    $(id).value = '';
  });
  $('mdate').value = todayString();
  setChecks({});
  isCouple = true;
  clearRows();
  defaultRows();
  calculate();
}

function restore(data) {
  const source = repairLegacy(data || {});
  booting = true;
  $('c1name').value = source.c1name || '';
  $('c2name').value = source.c2name || '';
  $('c1age').value = source.c1age || '';
  $('c2age').value = source.c2age || '';
  $('mdate').value = source.mdate || todayString();
  $('refby').value = source.refby || '';
  $('desired').value = source.desired || '';
  $('healthcare').value = source.healthcare || '';
  $('statedGap').value = source.statedGap || '';
  $('mnotes').value = source.mnotes || '';
  setChecks(source);
  isCouple = source.isCouple !== false;
  clearRows();
  const rowsOf = (value, add, fallback) => {
    if (Array.isArray(value)) value.forEach((row) => add(row));
    else fallback();
  };
  rowsOf(source.ci, addCIRow, () => {
    addCIRow({ who: 'c1' });
    addCIRow({ who: 'c2' });
  });
  rowsOf(source.income, addIncomeRow, () => {
    addIncomeRow({ src: 'Social Security', own: 'c1' });
    addIncomeRow({ src: 'Social Security', own: 'c2' });
    addIncomeRow({ src: 'Pension', own: 'c1' });
    addIncomeRow({ src: 'Rental Income', own: 'joint' });
  });
  rowsOf(source.liabs, addLiabRow, () => addLiabRow({ desc: 'Primary Mortgage' }));
  rowsOf(source.accounts, addAccount, () => addAccount());
  calculate();
  booting = false;
}

function refreshSelect() {
  const select = $('clientSel');
  const records = Object.values(readDb().records).sort((a, b) =>
    String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')),
  );
  select.replaceChildren();
  const blank = document.createElement('option');
  blank.value = '';
  blank.textContent = '— Select saved client —';
  select.appendChild(blank);
  for (const record of records) {
    const option = document.createElement('option');
    option.value = record.id;
    const pending = record.pending ? ' · not synced' : '';
    option.textContent = `${record.label || 'Client'}${pending}`;
    select.appendChild(option);
  }
  select.value = curKey && readDb().records[curKey] ? curKey : '';
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    credentials: 'same-origin',
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  let body = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  return { res, body };
}

async function persist(manual) {
  const name = $('c1name').value.trim();
  if (!name) {
    if (manual) setStatus('Add a client name first', false);
    return false;
  }
  if (hasNegative()) {
    setStatus('Amounts can’t be negative', false);
    return false;
  }
  if (!curKey) curKey = newClientId();
  const data = snap();
  const record = {
    id: curKey,
    label: labelFor(data),
    data,
    updatedAt: new Date().toISOString(),
  };
  writeLocal(record, true);
  setStatus('Saving…', true);
  $('delBtn').style.display = 'inline-block';
  sessionStorage.setItem(OPEN_KEY, curKey);
  if (storageMode !== 'connected') {
    setClean();
    refreshSelect();
    setStatus(
      storageMode === 'missing' ? 'Saved on this device — storage not connected' : 'Saved on this device',
      false,
    );
    if (manual) flashSaved();
    return true;
  }
  try {
    const { res, body } = await api(`/api/meeting1-clients/${encodeURIComponent(curKey)}`, {
      method: 'PUT',
      body: JSON.stringify({ id: curKey, data }),
    });
    if (res.status === 401) {
      showBanner('auth');
      setStatus('Save failed — kept on this device', false);
      return false;
    }
    if (res.status === 503 || body?.error === 'storage_not_connected') {
      storageMode = 'missing';
      showBanner('missing');
      setClean();
      refreshSelect();
      setStatus('Saved on this device — storage not connected', false);
      return true;
    }
    if (!res.ok || !body?.client) throw new Error('save failed');
    writeLocal({ ...record, ...body.client, data, pending: false }, false);
    setClean();
    refreshSelect();
    setStatus('Saved', true);
    if (manual) flashSaved();
    return true;
  } catch {
    refreshSelect();
    setStatus('Save failed — kept on this device', false);
    return false;
  }
}

function saveClient({ manual }) {
  const run = saveChain.then(() => persist(manual));
  saveChain = run.then(() => {}, () => {});
  return run;
}

async function confirmLeave() {
  if (!isDirty()) return true;
  const named = $('c1name').value.trim();
  if (!named) return confirm('This client has no name yet, so it cannot be saved. Discard it?');
  if (!confirm('Save changes before leaving this client?\n\nOK saves and continues.\nCancel stays here.')) return false;
  return saveClient({ manual: true });
}

async function loadClient(id) {
  if (!id) return;
  let data = readDb().records[id]?.data || null;
  if (storageMode === 'connected') {
    try {
      const { res, body } = await api(`/api/meeting1-clients/${encodeURIComponent(id)}`);
      if (res.ok && body?.client?.data) {
        data = body.client.data;
        writeLocal({ ...body.client, pending: false }, false);
      }
    } catch {
      /* keep the on-device copy */
    }
  }
  if (!data) return;
  curKey = id;
  restore(data);
  setClean();
  refreshSelect();
  $('delBtn').style.display = 'inline-block';
  sessionStorage.setItem(OPEN_KEY, id);
  setStatus(`Opened ${labelFor(data)}`, true);
}

async function newClient() {
  if (!(await confirmLeave())) return;
  curKey = null;
  sessionStorage.removeItem(OPEN_KEY);
  booting = true;
  clearForm();
  booting = false;
  setClean();
  refreshSelect();
  $('delBtn').style.display = 'none';
  setStatus('New client', true);
}

async function deleteCurrent() {
  if (!curKey) return;
  const label = readDb().records[curKey]?.label || labelFor(snap());
  if (!confirm(`Delete the record for ${label}? This cannot be undone.`)) return;
  const id = curKey;
  if (storageMode === 'connected') {
    try {
      await api(`/api/meeting1-clients/${encodeURIComponent(id)}`, { method: 'DELETE' });
    } catch {
      setStatus('Delete did not reach storage. Removed on this device.', false);
    }
  }
  removeLocal(id);
  curKey = null;
  sessionStorage.removeItem(OPEN_KEY);
  booting = true;
  clearForm();
  booting = false;
  setClean();
  refreshSelect();
  $('delBtn').style.display = 'none';
  setStatus('Record deleted', false);
}

async function onPickClient() {
  const next = $('clientSel').value;
  if (next === (curKey || '')) return;
  if (!(await confirmLeave())) {
    $('clientSel').value = curKey || '';
    return;
  }
  if (!next) {
    $('clientSel').value = curKey || '';
    return;
  }
  await loadClient(next);
}

function printPage() {
  window.print();
}

function downloadBackup() {
  const data = snap();
  const blob = new Blob(
    [JSON.stringify({ id: curKey, exportedAt: new Date().toISOString(), data }, null, 2)],
    { type: 'application/json' },
  );
  const link = document.createElement('a');
  const slug = (data.c1name || 'client').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'client';
  link.href = URL.createObjectURL(blob);
  link.download = `meeting1-${slug}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

async function uploadPending(serverClients) {
  const known = new Set((serverClients || []).map((client) => client.id));
  const records = Object.values(readDb().records);
  for (const record of records) {
    if (!record?.data?.c1name) continue;
    if (!record.pending && known.has(record.id)) continue;
    try {
      const { res, body } = await api(`/api/meeting1-clients/${encodeURIComponent(record.id)}`, {
        method: 'PUT',
        body: JSON.stringify({ id: record.id, data: record.data }),
      });
      if (res.ok && body?.client) writeLocal({ ...body.client, data: record.data, pending: false }, false);
    } catch {
      /* leave it pending */
    }
  }
}

async function reopenLast() {
  const id = sessionStorage.getItem(OPEN_KEY);
  if (id && readDb().records[id]) await loadClient(id);
}

async function connectStorage() {
  try {
    const { res, body } = await api('/api/meeting1-clients');
    if (res.status === 503 || body?.error === 'storage_not_connected') {
      storageMode = 'missing';
      showBanner('missing');
      refreshSelect();
      await reopenLast();
      paintStatus();
      return;
    }
    if (res.status === 401) {
      storageMode = 'offline';
      showBanner('auth');
      refreshSelect();
      await reopenLast();
      return;
    }
    if (!res.ok) throw new Error('list failed');
    storageMode = 'connected';
    hideBanner();
    await uploadPending(body.clients || []);
    const refreshed = await api('/api/meeting1-clients');
    const clients = refreshed.body?.clients || body.clients || [];
    const db = readDb();
    for (const client of clients) {
      const existing = db.records[client.id];
      if (existing?.pending) continue;
      db.records[client.id] = {
        ...(existing || {}),
        ...client,
        data: existing?.data,
        pending: false,
      };
    }
    writeDb(db);
    refreshSelect();
    await reopenLast();
    paintStatus();
  } catch {
    storageMode = 'offline';
    showBanner('offline');
    refreshSelect();
    await reopenLast();
    paintStatus();
  }
}

function onEdit(event) {
  if (event.target.closest('#clientSel')) return;
  const row = event.target.closest('#irows tr, #cirows tr');
  if (row) {
    syncTiming(row);
    syncDeathOptions(row);
  }
  const card = event.target.closest('.acard');
  if (card) syncAccount(card);
  calculate();
  markDirty();
}

function bind() {
  document.addEventListener('input', onEdit);
  document.addEventListener('change', (event) => {
    if (event.target.id === 'clientSel') {
      onPickClient();
      return;
    }
    onEdit(event);
  });
  document.addEventListener('click', (event) => {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const action = button.dataset.action;
    if (action === 'save') saveClient({ manual: true });
    else if (action === 'new') newClient();
    else if (action === 'delete') deleteCurrent();
    else if (action === 'print') printPage();
    else if (action === 'export') downloadBackup();
    else if (action === 'couple') {
      isCouple = button.dataset.couple === 'true';
      calculate();
      markDirty();
    } else if (action === 'add-ci') {
      addCIRow();
      calculate();
      markDirty();
    } else if (action === 'add-income') {
      addIncomeRow();
      calculate();
      markDirty();
    } else if (action === 'add-liab') {
      addLiabRow();
      calculate();
      markDirty();
    } else if (action === 'add-account') {
      addAccount();
      calculate();
      markDirty();
    } else if (action === 'remove') {
      button.closest('tr, .acard')?.remove();
      renumberAccounts();
      calculate();
      markDirty();
    }
  });
  window.addEventListener('beforeunload', (event) => {
    if (!isDirty()) return;
    event.preventDefault();
    event.returnValue = '';
  });
}

async function boot() {
  bind();
  migrateLegacy();
  booting = true;
  clearForm();
  booting = false;
  setClean();
  $('delBtn').style.display = 'none';
  await connectStorage();
}

boot();
