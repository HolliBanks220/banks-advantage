/**
 * Pure math for the Meeting 1 retirement picture.
 *
 * The gap is desired monthly income plus healthcare, minus active retirement
 * income. Current job wages are reported separately and are not part of the gap,
 * because they are not the income the retirement plan has to replace.
 * "Also in Current Income" does not remove a retirement row.
 */

export function formatMoney(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '$0';
  return '$' + Math.round(number).toLocaleString('en-US');
}

export function repairLegacySnapshot(data) {
  if (!data || typeof data !== 'object') return data;
  const ci = (data.ci || []).map((row) => {
    const amt = String(row.amt ?? '');
    const note = String(row.note ?? '');
    if (amt && Number.isNaN(Number(amt)) && !note) return { ...row, amt: '', note: amt };
    return row;
  });
  return { ...data, ci, _v: 2 };
}

export function money(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return 0;
  return number;
}

export function inferDtype(src) {
  const text = String(src || '').trim().toLowerCase();
  if (/social\s*security|^ss$/.test(text)) return 'ss';
  if (text.includes('pension')) return 'pension';
  return 'other';
}

export function deathChoices(dtype) {
  if (dtype === 'ss') {
    return [
      ['', 'Not sure yet'],
      ['ss_higher', 'Survivor keeps higher of the two SS amounts'],
      ['ss_claim', 'Survivor may claim on deceased\'s record'],
      ['ss_none', 'Survivor gets nothing from SS'],
      ['tbd', 'Need to find out'],
    ];
  }
  if (dtype === 'pension') {
    return [
      ['', 'Not sure yet'],
      ['cont', 'J&S 100% — continues in full'],
      ['js50', 'J&S 50% — half continues'],
      ['reduced', 'J&S other % — enter amount'],
      ['stops', 'Life only — stops entirely'],
      ['tbd', "Don't know which option was elected"],
    ];
  }
  return [
    ['', 'Not sure yet'],
    ['cont', 'Continues in full'],
    ['reduced', 'Reduces — enter survivor amount'],
    ['stops', 'Stops entirely'],
    ['tbd', 'Need to find out'],
  ];
}

export function isActiveTiming(timing) {
  if (timing === 'never' || timing === 'starts_age') return false;
  return true;
}

function rowKind(row) {
  const fromName = inferDtype(row.src);
  if (fromName !== 'other') return fromName;
  if (row.dtype === 'ss' || row.dtype === 'pension') return row.dtype;
  return 'other';
}

function survivorPiece(row) {
  const amt = money(row.amt);
  switch (row.death) {
    case 'cont':
      return amt;
    case 'js50':
      return Math.round(amt * 0.5);
    case 'reduced':
      return money(row.red);
    default:
      return 0;
  }
}

function activeRows(rows, isCouple) {
  return (rows || []).filter((row) => {
    if (!isActiveTiming(row.timing || 'now')) return false;
    if (!isCouple && row.own === 'c2') return false;
    return true;
  });
}

function scenarioIncome(rows, deceased) {
  const survivor = deceased === 'c1' ? 'c2' : deceased === 'c2' ? 'c1' : null;
  let total = 0;
  const social = [];
  for (const row of rows) {
    if (rowKind(row) === 'ss') {
      social.push(row);
      continue;
    }
    const amt = money(row.amt);
    if (!deceased) {
      total += amt;
      continue;
    }
    if (row.own === survivor) total += amt;
    else if (row.own === deceased || row.own === 'joint') total += survivorPiece(row);
  }
  if (!social.length) return total;
  if (!deceased) {
    total += social.reduce((sum, row) => sum + money(row.amt), 0);
    return total;
  }
  const useHigher = social.some((row) => row.death === 'ss_higher');
  if (useHigher) {
    total += social.reduce((highest, row) => Math.max(highest, money(row.amt)), 0);
    return total;
  }
  for (const row of social) {
    if (row.own === survivor) total += money(row.amt);
    else if (row.own === deceased || row.own === 'joint') total += survivorPiece(row);
  }
  return total;
}

export function gapResult(need, income) {
  if (!need) return { text: '—', covered: false, amount: null };
  const gap = need - income;
  if (gap <= 0) return { text: 'Covered ✓', covered: true, amount: 0 };
  return { text: formatMoney(gap), covered: false, amount: gap };
}

export function computePicture(input) {
  const isCouple = input?.isCouple !== false;
  const desired = money(input?.desired);
  const healthcare = money(input?.healthcare);
  const need = desired + healthcare;
  const rows = activeRows(input?.income, isCouple);
  const bothIncome = scenarioIncome(rows, null);
  const ifC1Passes = isCouple ? scenarioIncome(rows, 'c1') : 0;
  const ifC2Passes = isCouple ? scenarioIncome(rows, 'c2') : 0;
  const jobIncome = (input?.jobs || []).reduce((sum, job) => {
    if (!isCouple && job.who === 'c2') return sum;
    return sum + money(job.amt);
  }, 0);
  const liabilityMonthly = (input?.liabilities || []).reduce(
    (sum, row) => sum + money(row.pay),
    0,
  );
  const totalBalance = (input?.accounts || []).reduce(
    (sum, row) => sum + money(row.balance),
    0,
  );
  const ages = [money(input?.c1Age), isCouple ? money(input?.c2Age) : 0].filter((age) => age > 0 && age < 90);
  const drawAssumed = ages.length === 0;
  const drawAge = drawAssumed ? 65 : Math.max(...ages);
  const drawYears = Math.max(1, 90 - drawAge);
  const drawMonthly = totalBalance > 0 ? totalBalance / (drawYears * 12) : 0;
  return {
    isCouple,
    desired,
    healthcare,
    need,
    bothIncome,
    ifC1Passes,
    ifC2Passes,
    bothGap: gapResult(need, bothIncome),
    c1Gap: gapResult(need, ifC1Passes),
    c2Gap: gapResult(need, ifC2Passes),
    statedGap: money(input?.statedGap),
    jobIncome,
    liabilityMonthly,
    totalBalance,
    drawMonthly,
    drawAge,
    drawYears,
    drawAssumed,
  };
}
