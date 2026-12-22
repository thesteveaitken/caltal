// weight.js: weigh-ins and waist measurements, the 7-day average, the Today weight cell and the Weight sheet.

// ---------- Weight ----------
// One weigh-in per day in `daily_metrics`, stored in kg and shown in the profile's units (lb by default).
// The same row can hold a waist measurement (at the navel, about weekly), stored in cm and shown in in or cm.
// A row may have a weight, a waist or both, so weight queries filter on weight_kg and waist ones on waist_cm.
// The Weight sheet logs both for the day being viewed; the optional goal weight lives on `goals.weight_kg`.
let latestWeight = null;        // { date, weight_kg } of the newest weigh-in, or null
let latestWaist = null;         // { date, waist_cm } of the newest waist measurement, or null
let trendWeights = new Map();   // date -> kg, for the Trends window
let trendWeightEdges = [];      // [date, kg] of the nearest weigh-in before and after that window
let trendWaists = new Map();    // date -> cm, for the Trends window (from 28 days before it, for the 4-week change)
let trendWaistEdges = [];       // [date, cm] of the nearest measurement before and after that range
let weightDate = null;          // day the Weight sheet is editing
let weightSheetUnits = 'us';
let weightLoadedKg = null;      // the day's saved weight when the sheet opened, so an unchanged value isn't re-rounded
let waistLoadedCm = null;       // the same for the waist
const WEIGHT_LIMITS_KG = [20, 400];
const WAIST_LIMITS_CM = [40, 250];

// Called by showApp() when a different person signs in (or a guest starts).
function resetWeightState() {
  latestWeight = null;
  latestWaist = null;
  trendWeights = new Map();
  trendWeightEdges = [];
  trendWaists = new Map();
  trendWaistEdges = [];
  dayWeight = null;
}

const unitsNow = () => (profile?.units === 'metric' ? 'metric' : 'us');
const wUnit = (u = unitsNow()) => (u === 'metric' ? 'kg' : 'lb');
const kgTo = (kg, u = unitsNow()) => (u === 'metric' ? kg : kg / KG_PER_LB);
const toKg = (v, u = unitsNow()) => (u === 'metric' ? v : v * KG_PER_LB);
const fmtWeight = (kg, u = unitsNow()) => `${kgTo(kg, u).toFixed(1)} ${wUnit(u)}`;
const lUnit = (u = unitsNow()) => (u === 'metric' ? 'cm' : 'in');
const cmTo = (cm, u = unitsNow()) => (u === 'metric' ? cm : cm / CM_PER_IN);
const toCm = (v, u = unitsNow()) => (u === 'metric' ? v : v * CM_PER_IN);
const fmtWaist = (cm, u = unitsNow()) => `${cmTo(cm, u).toFixed(1)} ${lUnit(u)}`;

// The 7-day average weight, shared by the Trends line and the Today summary. `known` is weigh-ins as
// [date, kg], sorted by date. Days without a weigh-in are filled by a straight line between the
// weigh-ins either side (any gap length); days before the first weigh-in are left out, and there is
// no average after the latest weigh-in.
const dayNum = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 864e5;
function weightFilled(known, d) {
  const i = known.findIndex(([kd]) => kd >= d);
  if (i < 0) return null;                    // after the latest weigh-in
  if (known[i][0] === d) return known[i][1];
  if (i === 0) return null;                  // before the first weigh-in
  const [d0, v0] = known[i - 1], [d1, v1] = known[i];
  return v0 + (v1 - v0) * (dayNum(d) - dayNum(d0)) / (dayNum(d1) - dayNum(d0));
}
// `span` days ending on d (7 by default; the Trends Year view uses 28).
function weightAvgOn(known, d, span = 7) {
  if (!known.length || d > known[known.length - 1][0]) return null;
  const near = [];
  for (let k = 0; k < span; k++) { const v = weightFilled(known, addDays(d, -k)); if (v != null) near.push(v); }
  return mean(near);
}
// Weigh-ins (or, with col 'waist_cm', waist measurements) from `from` to `to`, plus the nearest one on
// each side so gaps at the edges can be filled.
async function fetchWeightsAround(from, to, col = 'weight_kg') {
  const q = () => sb.from('daily_metrics').select(`date, ${col}`).gt(col, 0);
  const [w, before, after] = await Promise.all([
    must(q().gte('date', from).lte('date', to)),
    must(q().lt('date', from).order('date', { ascending: false }).limit(1)),
    must(q().gt('date', to).order('date').limit(1)),
  ]);
  return {
    inRange: new Map(w.map(r => [r.date, Number(r[col])])),
    edges: [...before, ...after].map(r => [r.date, Number(r[col])]),
  };
}

// Today summary: the weigh-ins around the day being viewed (`known`, sorted), for its Weight cell.
let dayWeight = null;           // { date, known } or null
let dayWeightReq = 0;
async function loadDayWeight(date) {
  const req = ++dayWeightReq;
  try {
    const { inRange, edges } = await fetchWeightsAround(addDays(date, -6), date);
    if (req !== dayWeightReq) return;
    dayWeight = { date, known: [...edges, ...inRange].sort((a, b) => a[0] < b[0] ? -1 : 1) };
  } catch (err) {
    console.error('Could not load weights', err);
    if (req !== dayWeightReq) return;
    dayWeight = null;
  }
  renderTotals();
}
// What the Weight cell shows for a day:
//   weighed that day: the weight (and the 7-day average under it, when different);
//   between two weigh-ins, each no more than 30 days away: the 7-day average, dimmed;
//   after the latest weigh-in, if it's no more than 14 days old: that weight and its age, dimmed;
//   otherwise "Add".
function weightCellHtml() {
  const u = unitsNow(), unit = wUnit(u);
  const fig = kg => `${kgTo(kg, u).toFixed(1)}<small> ${unit}</small>`;
  // The icon says it's tappable: a pencil to change the day's weigh-in, a plus to add one.
  const PENCIL = '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>';
  const PLUS = '<path d="M12 5v14M5 12h14"/>';
  const cell = (cls, value, sub, label) =>
    `<button type="button" class="g-cell g-weight${cls}" data-weight-open aria-label="Weight: ${label}">` +
    `<span class="g-l">Weight<svg class="g-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${cls ? PLUS : PENCIL}</svg></span>` +
    `<span class="g-v">${value}</span>${sub ? `<span class="g-s">${sub}</span>` : ''}</button>`;
  const d = currentDate;
  if (!dayWeight || dayWeight.date !== d) return cell(' est', '…', '', 'loading');
  const known = dayWeight.known;
  const own = known.find(([kd]) => kd === d);
  if (own) {
    const avg = weightAvgOn(known, d);
    const showAvg = avg != null && Math.abs(kgTo(avg, u) - kgTo(own[1], u)) >= 0.05;
    return cell('', fig(own[1]), showAvg ? `avg ${kgTo(avg, u).toFixed(1)}` : '',
      `${fmtWeight(own[1], u)}${showAvg ? `, 7-day average ${kgTo(avg, u).toFixed(1)}` : ''}. Edit`);
  }
  const prev = [...known].reverse().find(([kd]) => kd < d);
  const next = known.find(([kd]) => kd > d);
  if (prev && next && dayNum(d) - dayNum(prev[0]) <= 30 && dayNum(next[0]) - dayNum(d) <= 30) {
    const avg = weightAvgOn(known, d);
    if (avg != null) return cell(' est', `~${fig(avg)}`, '7-day avg', `about ${fmtWeight(avg, u)}, 7-day average, no weigh-in this day. Add weight`);
  }
  if (prev && !next) {
    const ago = dayNum(d) - dayNum(prev[0]);
    if (ago <= 14) {
      const when = ago === 1 ? 'yesterday' : `${ago} days ago`;
      return cell(' est', fig(prev[1]), when, `${fmtWeight(prev[1], u)}, ${when}. Add weight`);
    }
  }
  return cell(' est', 'Add', '', 'none logged this day. Add weight');
}

// The newest weigh-in and the newest waist measurement (each from its own rows: a row may hold only one).
async function loadLatestWeight() {
  const newest = col => sb.from('daily_metrics').select(`date, ${col}`).gt(col, 0).order('date', { ascending: false }).limit(1);
  try {
    const [w, ws] = await Promise.all([must(newest('weight_kg')), must(newest('waist_cm'))]);
    latestWeight = w.length ? { date: w[0].date, weight_kg: Number(w[0].weight_kg) } : null;
    latestWaist = ws.length ? { date: ws[0].date, waist_cm: Number(ws[0].waist_cm) } : null;
  } catch (err) {
    console.error(err);
  }
}
// Units come from the profile, so load it before anything shows a weight.
async function loadWeightState() {
  await loadProfile();
  await loadLatestWeight();
  renderTotals();
  if (trendsVisible()) renderTrends();
}

// A weight box in units `u`, as kg to 2 decimals; null when blank. Throws InvalidField when out of range.
function readWeight(el, u, what) {
  const raw = el.value.trim();
  if (raw === '') return null;
  const v = Number(raw), [minKg, maxKg] = WEIGHT_LIMITS_KG;
  if (!Number.isFinite(v) || toKg(v, u) < minKg || toKg(v, u) > maxKg) {
    el.setAttribute('aria-invalid', 'true'); el.focus();
    throw new InvalidField(`${what} needs to be between ${Math.ceil(kgTo(minKg, u))} and ${Math.floor(kgTo(maxKg, u))} ${wUnit(u)}`);
  }
  return Math.round(toKg(v, u) * 100) / 100;
}
// The waist box in units `u` (in or cm), as cm to 2 decimals (so inches round-trip); null when blank.
function readWaist(el, u) {
  const raw = el.value.trim();
  if (raw === '') return null;
  const v = Number(raw), [minCm, maxCm] = WAIST_LIMITS_CM;
  if (!Number.isFinite(v) || toCm(v, u) < minCm || toCm(v, u) > maxCm) {
    el.setAttribute('aria-invalid', 'true'); el.focus();
    throw new InvalidField(`Waist needs to be between ${Math.ceil(cmTo(minCm, u))} and ${Math.floor(cmTo(maxCm, u))} ${lUnit(u)}`);
  }
  return Math.round(toCm(v, u) * 100) / 100;
}

// ---------- Goal weight row ----------
// The same row is in the Goals sheet and the Weight sheet; both edit goals.weight_kg. It shows 1 decimal
// in the person's units and stores kg to 2 decimals (not 1: 0.1 lb is about 0.045 kg, so pounds would
// not round-trip). A box that still shows the stored value saves it as it was, not re-rounded.
const GOAL_WEIGHT_ROWS = {
  goals:  { row: 'goalRow_weight', on: 'goalOn_weight', val: 'goalVal_weight', unit: 'goalUnit_weight', note: 'Optional · also in the Weight sheet' },
  weight: { row: 'weightGoalRow',  on: 'weightGoalOn',  val: 'weightGoalVal',  unit: 'weightGoalUnit',  note: 'Optional · a line on Trends' },
};
// Both rows' markup, written into their empty containers in index.html at load.
for (const r of Object.values(GOAL_WEIGHT_ROWS)) {
  $(r.row).innerHTML = `
      <label class="switch"><input type="checkbox" role="switch" aria-label="Goal weight" id="${r.on}"><span></span></label>
      <div class="goal-name">Goal weight<small>${r.note}</small></div>
      <input type="number" class="field-input goal-input" id="${r.val}" aria-label="Goal weight" inputmode="decimal" min="0" step="0.1">
      <span class="goal-unit" id="${r.unit}">lb</span>`;
}
function setGoalWeightOn(r, on) {
  $(r.on).checked = on;
  $(r.row).classList.toggle('off', !on);
  $(r.val).disabled = !on;
}
function setGoalWeightUnits(r, u) {
  $(r.unit).textContent = wUnit(u);
  $(r.val).setAttribute('aria-label', `Goal weight in ${wUnit(u)}`);
}
function fillGoalWeightRow(r, u) {
  setGoalWeightOn(r, !!goals.weight_kg);
  $(r.val).value = goals.weight_kg ? kgTo(goals.weight_kg, u).toFixed(1) : '';
  $(r.val).removeAttribute('aria-invalid');
  setGoalWeightUnits(r, u);
}
// The kg to save: null when switched off. Throws InvalidField when on without a valid weight.
function readGoalWeight(r, u) {
  if (!$(r.on).checked) return null;
  const el = $(r.val);
  if (goals.weight_kg && el.value.trim() === kgTo(goals.weight_kg, u).toFixed(1)) return goals.weight_kg;
  const kg = readWeight(el, u, 'Goal weight');
  if (kg === null) { el.setAttribute('aria-invalid', 'true'); el.focus(); throw new InvalidField('Enter a goal weight, or switch it off'); }
  return kg;
}
// Switching the goal on with an empty box suggests a value: `suggest()` returns text in the row's units.
function wireGoalWeightRow(r, suggest) {
  $(r.on).addEventListener('change', ev => {
    setGoalWeightOn(r, ev.target.checked);
    if (ev.target.checked && !$(r.val).value) $(r.val).value = suggest();
  });
}
wireGoalWeightRow(GOAL_WEIGHT_ROWS.goals, () => (latestWeight ? kgTo(latestWeight.weight_kg, goalWeightUnits).toFixed(1) : ''));
wireGoalWeightRow(GOAL_WEIGHT_ROWS.weight, () => $('weightVal').value);

function setWeightSheetUnits(u) {
  const input = $('weightVal'), goalInput = $('weightGoalVal'), waist = $('waistVal');
  const ok = el => el.value.trim() !== '' && Number.isFinite(Number(el.value));
  const conv = el => { if (ok(el)) el.value = kgTo(toKg(Number(el.value), weightSheetUnits), u).toFixed(1); };
  if (u !== weightSheetUnits) {
    conv(input); conv(goalInput);
    if (ok(waist)) waist.value = cmTo(toCm(Number(waist.value), weightSheetUnits), u).toFixed(1);
  }
  weightSheetUnits = u;
  setSeg('weightUnits', b => b.dataset.units === u);
  setGoalWeightUnits(GOAL_WEIGHT_ROWS.weight, u);
  input.setAttribute('aria-label', `Weight in ${wUnit(u)}`);
  $('waistUnit').textContent = lUnit(u);
  waist.setAttribute('aria-label', `Waist in ${lUnit(u)}`);
  waist.placeholder = latestWaist ? cmTo(latestWaist.waist_cm, u).toFixed(1) : '';
}
document.querySelectorAll('#weightUnits button').forEach(b => b.addEventListener('click', () => setWeightSheetUnits(b.dataset.units)));

async function openWeight(date) {
  weightDate = date;
  const label = formatDateLabel(date);
  $('weightSub').textContent = date === todayStr() ? 'For today. One weigh-in a day.' : `For ${label}. One weigh-in a day.`;
  $('weightVal').removeAttribute('aria-invalid');
  $('waistVal').removeAttribute('aria-invalid');
  $('waistVal').value = '';
  await loadProfile();
  weightSheetUnits = unitsNow();
  setWeightSheetUnits(weightSheetUnits);
  fillGoalWeightRow(GOAL_WEIGHT_ROWS.weight, weightSheetUnits);
  $('weightVal').value = '';
  $('weightVal').placeholder = latestWeight ? kgTo(latestWeight.weight_kg, weightSheetUnits).toFixed(1) : '';
  weightLoadedKg = null;
  waistLoadedCm = null;
  show($('removeWeight'), false);
  openSheet('weightOverlay');
  try {
    const day = await must(sb.from('daily_metrics').select('date, weight_kg, waist_cm').eq('date', date).maybeSingle());
    if (weightDate !== date) return;
    if (day && day.weight_kg != null) {
      weightLoadedKg = Number(day.weight_kg);
      $('weightVal').value = kgTo(weightLoadedKg, weightSheetUnits).toFixed(1);
    }
    if (day && day.waist_cm != null) {
      waistLoadedCm = Number(day.waist_cm);
      $('waistVal').value = cmTo(waistLoadedCm, weightSheetUnits).toFixed(1);
    }
    if (weightLoadedKg !== null || waistLoadedCm !== null) {
      $('removeWeight').textContent = weightLoadedKg === null ? 'Remove this measurement' : waistLoadedCm === null ? 'Remove this weigh-in' : 'Remove weight and waist';
      show($('removeWeight'));
    }
  } catch (err) {
    console.error(err);
    showToast('Could not load weights');
  }
}
$('closeWeight').addEventListener('click', () => closeSheet('weightOverlay'));

// After any weight change: refresh what shows it.
async function weightChanged() {
  await loadLatestWeight();
  loadDayWeight(currentDate);
  if (trendsVisible()) loadTrends();
}

// Save: a box left as it was keeps its stored value exactly; a box cleared removes that value, and the
// day's row goes when both are empty. Saving only a waist leaves the row's source (the weight's) alone.
$('saveWeight').addEventListener('click', async () => {
  const u = weightSheetUnits;
  let kg, cm, goalKg;
  try {
    kg = readWeight($('weightVal'), u, 'Weight');
    cm = readWaist($('waistVal'), u);
    goalKg = readGoalWeight(GOAL_WEIGHT_ROWS.weight, u);
  } catch (err) {
    if (err instanceof InvalidField) { showToast(err.message); return; }
    throw err;
  }
  // Showing a value in other units rounds it; if the box still shows the saved value, keep it exactly.
  if (kg !== null && weightLoadedKg !== null && kgTo(weightLoadedKg, u).toFixed(1) === $('weightVal').value.trim()) kg = weightLoadedKg;
  if (cm !== null && waistLoadedCm !== null && cmTo(waistLoadedCm, u).toFixed(1) === $('waistVal').value.trim()) cm = waistLoadedCm;
  const weightEdited = kg !== weightLoadedKg, waistEdited = cm !== waistLoadedCm;
  const goalChanged = (goalKg ?? null) !== (goals.weight_kg ?? null)
    && !(goalKg && goals.weight_kg && Math.abs(goalKg - goals.weight_kg) < 0.05);
  const unitsChanged = u !== unitsNow();
  if (!weightEdited && !waistEdited && !goalChanged && !unitsChanged) {
    if (kg === null && cm === null) { $('weightVal').setAttribute('aria-invalid', 'true'); $('weightVal').focus(); showToast('Enter a weight or waist'); return; }
    closeSheet('weightOverlay');
    return;
  }
  await withBusy($('saveWeight'), 'Saving…', async () => {
    try {
      const now = new Date().toISOString();
      if (weightEdited || waistEdited) {
        if (kg === null && cm === null) {
          await must(sb.from('daily_metrics').delete().eq('date', weightDate));
        } else {
          const row = { user_id: user.id, date: weightDate, weight_kg: kg, waist_cm: cm, updated_at: now };
          if (weightEdited) row.source = 'manual';
          await must(sb.from('daily_metrics').upsert(row, { onConflict: 'user_id,date' }));
        }
      }
      if (goalChanged) {
        // writeGoals sends every goal, so a first goals row doesn't switch the others off.
        await writeGoals({ weight_kg: goalKg });
      }
      if (unitsChanged) {
        await must(sb.from('profiles').upsert({ user_id: user.id, units: u, updated_at: now }));
        profile = { ...(profile || {}), units: u };
      }
      closeSheet('weightOverlay');
      const said = [];
      if (weightEdited) said.push(kg !== null ? `Weight saved: ${fmtWeight(kg, u)}` : 'Weight removed');
      if (waistEdited) said.push(cm !== null ? `Waist saved: ${fmtWaist(cm, u)}` : 'Waist removed');
      showToast(said.length === 1 ? said[0] : 'Saved');
      weightChanged();
    } catch (err) {
      console.error(err);
      showToast('Could not save. Try again.');
    }
  });
});

$('removeWeight').addEventListener('click', async () => {
  const date = weightDate;
  try {
    await must(sb.from('daily_metrics').delete().eq('date', date));
    closeSheet('weightOverlay');
    showToast('Removed');
    weightChanged();
  } catch (err) {
    console.error(err);
    showToast('Could not remove. Try again.');
  }
});
