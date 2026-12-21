// goals.js: goals, the Today summary (hero, tally, goal grid), the Goals sheet and its helper.

// ---------- Goals and the Today summary ----------
// A null goal means "off": it is hidden from the summary. Creatine defaults to off.
// Someone with no saved goals gets only a neutral calorie ceiling; everything else is off until they turn it on.
const DEFAULT_GOALS = { calories: 2000, protein: null, fluid_ml: null, creatine_g: null, weight_kg: null };
// Starting values offered when a goal is switched on in the Goals sheet.
const GOAL_STARTERS = { calories: 2000, protein: 100, fluid_ml: 2500, creatine_g: 5 };
let goals = { ...DEFAULT_GOALS };
// Goal history: every goal as it stood from each start_date until the next row, oldest first (see
// goal_history in schema.sql). Charts and past days use goalsOn(date); `goals` is the current value.
let goalHistory = [];
const GOAL_KEYS = ['calories', 'protein', 'fluid_ml', 'creatine_g', 'weight_kg'];

// Called by showApp() when a different person signs in (or a guest starts).
function resetGoalsState() {
  goals = { ...DEFAULT_GOALS };
  goalHistory = [];
  profile = undefined;
  summaryFocus = 'cal';
}

const goalNums = row => Object.fromEntries(GOAL_KEYS.map(k => [k, row[k] == null ? null : Number(row[k])]));

async function loadGoals() {
  try {
    const row = await must(sb.from('goals').select('calories, protein, fluid_ml, creatine_g, weight_kg').maybeSingle());
    goals = row ? goalNums(row) : { ...DEFAULT_GOALS };
  } catch (err) {
    console.error(err);
    goals = { ...DEFAULT_GOALS };
  }
  try {
    const rows = await must(sb.from('goal_history').select('start_date, calories, protein, fluid_ml, creatine_g, weight_kg').order('start_date'));
    goalHistory = rows.map(r => ({ start_date: r.start_date, ...goalNums(r) }));
  } catch (err) {
    // Without history every day uses the current goals, as before.
    console.error('Could not load goal history', err);
    goalHistory = [];
  }
  renderTotals();
}

// The goals in force on a date: the latest history row on or before it (the first row for earlier days).
// Today and later always use the current goals, so a failed history write never shows stale goals today.
function goalsOn(date) {
  if (!goalHistory.length || date >= todayStr()) return goals;
  let g = goalHistory[0];
  for (const r of goalHistory) { if (r.start_date > date) break; g = r; }
  return g;
}
// Whether a goal was on at any time (now or in the history), for things that look back, like the creatine card.
const goalEverOn = key => !!goals[key] || goalHistory.some(r => r[key]);

// Save every goal: the current row, then today's history row. Used by the Goals and Weight sheets.
async function writeGoals(next) {
  const full = { ...goals, ...next };
  const now = new Date().toISOString();
  await must(sb.from('goals').upsert({ user_id: user.id, ...full, updated_at: now }));
  goals = full;
  const start_date = todayStr();
  await must(sb.from('goal_history').upsert({ user_id: user.id, start_date, ...full, updated_at: now }, { onConflict: 'user_id,start_date' }));
  goalHistory = [...goalHistory.filter(r => r.start_date !== start_date), { start_date, ...full }]
    .sort((a, b) => a.start_date < b.start_date ? -1 : 1);
}

// Which figure leads the summary. Tapping Protein or Fluids in the goal grid puts that metric in the
// hero and the tally and sorts the entry list by it, most first; its cell becomes a Calories cell,
// and tapping that (or Escape) goes back. It stays while switching days; opening Trends resets it.
// Only these two: they are what people chase, and the tally needs a goal to count towards
// (protein with its goal off still works, counted against GOAL_STARTERS.protein).
let summaryFocus = 'cal';
const litres = ml => +(ml / 1000).toFixed(2);
const FOCUS_METRICS = {
  protein: {
    key: 'protein', label: 'Protein', name: 'protein', goal: () => goalsOn(currentDate).protein, ok: () => true,
    hero: v => fmtNum(v), of: g => g ? `/ ${g}g` : 'g', diff: d => `${fmtNum(d)}g`,
    row: v => `${Math.round(v)}<small>g</small>`, words: v => `${Math.round(v)} grams protein`,
  },
  fluid: {
    key: 'fluid_ml', label: 'Fluids', name: 'fluids', goal: () => goalsOn(currentDate).fluid_ml, ok: () => !!goalsOn(currentDate).fluid_ml,
    hero: v => String(litres(v)), of: g => `/ ${litres(g)}L`, diff: d => `${litres(d)}L`,
    row: v => `${Math.round(v)}<small>ml</small>`, words: v => `${Math.round(v)} ml fluids`,
  },
};
// The focus, falling back to calories if its goal has been switched off.
function summaryFocusNow() {
  if (summaryFocus !== 'cal' && !FOCUS_METRICS[summaryFocus].ok()) summaryFocus = 'cal';
  return summaryFocus;
}
function setSummaryFocus(f) {
  if (f === summaryFocus) return;
  summaryFocus = f;
  renderTotals();
  renderEntries();
}

function renderTotals() {
  const before = summaryFocus;
  const focus = summaryFocusNow();
  if (focus !== before) renderEntries();
  const t = entries.reduce((a, e) => {
    a.cal += e.calories; a.protein += e.protein; a.c += e.carbs; a.f += e.fat;
    a.fluid_ml += e.fluid_ml || 0; a.cr += e.creatine_g || 0;
    return a;
  }, { cal: 0, protein: 0, c: 0, f: 0, fluid_ml: 0, cr: 0 });

  // Hero: the focused figure so far, large; left or over, secondary.
  // Calories are a ceiling (over is crimson); protein and fluids are floors (over is fine, plain).
  // The goals in force on the day being viewed (goal history), not necessarily today's.
  const G = goalsOn(currentDate);
  const goal = G.calories;
  const leftWrap = $('calLeftWrap');
  const hero = $('hero');
  hero.classList.remove('over', 'met');
  $('heroLabel').textContent = focus === 'cal' ? 'Calories' : FOCUS_METRICS[focus].label;
  if (focus === 'cal') {
    $('totalCal').textContent = fmtNum(t.cal);
    $('calGoal').textContent = goal ? '/ ' + fmtNum(goal) : 'cal';
    show(leftWrap, !!goal);
    if (goal) {
      const remaining = Math.round(goal - t.cal);
      $('calLeft').textContent = Math.abs(remaining).toLocaleString();
      $('calLeftLabel').textContent = remaining < 0 ? 'over' : 'left';
    }
    hero.classList.toggle('over', !!goal && t.cal > goal);
    tallyState = { val: t.cal, goal, floor: false, unset: 2000,
      words: goal ? `${fmtNum(t.cal)} of ${fmtNum(goal)} calories` : `${fmtNum(t.cal)} calories` };
  } else {
    const m = FOCUS_METRICS[focus], v = t[m.key], g = m.goal();
    $('totalCal').textContent = m.hero(v);
    $('calGoal').textContent = m.of(g);
    show(leftWrap, !!g);
    if (g) {
      const over = m.diff(v - g);
      const met = v >= g;
      $('calLeft').textContent = !met ? m.diff(g - v) : parseFloat(over) > 0 ? over : 'Done';
      $('calLeftLabel').textContent = !met ? 'left' : parseFloat(over) > 0 ? 'over' : '';
      hero.classList.toggle('met', met);
    }
    tallyState = { val: v, goal: g, floor: true, unset: GOAL_STARTERS.protein,
      words: `${m.label} ${m.hero(v)}${g ? ' ' + m.of(g) : m.of(g)}` };
  }
  renderTally();

  // Goal grid: goals that are on (with a progress bar), then plain figures with no goal.
  // Protein and fluids are buttons that focus the summary on them; the focused one is
  // replaced, in place, by a Calories button that goes back.
  const cell = (label, fig, val, target, o = {}) => {
    const done = !!target && !o.ceiling && val >= target;
    const over = !!target && o.ceiling && val > target;
    const bar = target ? `<div class="g-bar"><i style="width:${Math.min(100, val / target * 100)}%"></i></div>` : '';
    const cls = `g-cell${done ? ' done' : ''}${over ? ' over' : ''}`;
    if (!o.focus) return `<div class="${cls}"><span class="g-l">${label}</span><span class="g-v">${fig}</span>${bar}</div>`;
    return `<button type="button" class="${cls} g-tap" data-focus="${o.focus}" aria-label="${o.aria}">` +
      `<span class="g-l">${label}<span class="g-chev" aria-hidden="true">›</span></span><span class="g-v">${fig}</span>${bar}</button>`;
  };
  const calCell = () => cell('Calories', goal ? `${fmtNum(t.cal)}<small class="g-of">/${fmtNum(goal)}</small>` : `${fmtNum(t.cal)}<small> cal</small>`,
    t.cal, goal, { focus: 'cal', ceiling: true, aria: `Calories ${goal ? `${fmtNum(t.cal)} of ${fmtNum(goal)}` : fmtNum(t.cal)}. Show calories` });
  const proteinCell = () => focus === 'protein' ? calCell() : G.protein
    ? cell('Protein', `${Math.round(t.protein)}<small>/${G.protein}g</small>`, t.protein, G.protein,
      { focus: 'protein', aria: `Protein ${Math.round(t.protein)} of ${G.protein} grams. Show where it came from` })
    : cell('Protein', `${Math.round(t.protein)}<small> g</small>`, 0, 0,
      { focus: 'protein', aria: `Protein ${Math.round(t.protein)} grams. Show where it came from` });
  const cells = [];
  if (G.protein) cells.push(proteinCell());
  if (G.fluid_ml) cells.push(focus === 'fluid' ? calCell()
    : cell('Fluids', `${litres(t.fluid_ml)}<small><span class="g-of">/${litres(G.fluid_ml)}</span>L</small>`, t.fluid_ml, G.fluid_ml,
      { focus: 'fluid', aria: `Fluids ${litres(t.fluid_ml)} of ${litres(G.fluid_ml)} litres. Show where they came from` }));
  if (G.creatine_g) {
    const fig = t.cr >= G.creatine_g ? `Done<small> ${round1(t.cr)}g</small>` : `${round1(t.cr)}<small>/${G.creatine_g}g</small>`;
    cells.push(cell('Creatine', fig, t.cr, G.creatine_g));
  }
  if (!G.protein) cells.push(proteinCell());
  cells.push(cell('Carbs', `${Math.round(t.c)}<small> g</small>`));
  cells.push(cell('Fat', `${Math.round(t.f)}<small> g</small>`));
  // Weight only for people who use it (a weigh-in or a goal weight), the same rule as its Trends card.
  if (latestWeight || goals.weight_kg) cells.push(weightCellHtml());
  $('goalGrid').innerHTML = cells.join('');
}
$('goalGrid').addEventListener('click', ev => {
  if (ev.target.closest('[data-weight-open]')) { openWeight(currentDate); return; }
  const tap = ev.target.closest('[data-focus]');
  if (!tap) return;
  const at = [...$('goalGrid').children].indexOf(tap);
  const keyboard = tap.matches(':focus-visible');
  setSummaryFocus(tap.dataset.focus === summaryFocus ? 'cal' : tap.dataset.focus);
  // The cell was replaced: a keyboard user keeps focus on whatever now sits in its place.
  const now = $('goalGrid').children[at];
  if (keyboard && now && now.matches('button')) now.focus({ preventScroll: true });
});
// Escape goes back to calories when nothing else is open (sheets, the menu, the search screen).
document.addEventListener('keydown', ev => {
  if (ev.key !== 'Escape' || summaryFocus === 'cal' || $('view-today').hidden) return;
  if (document.querySelector('.sheet-overlay.open') || !$('profileMenu').hidden || document.body.classList.contains('adding')) return;
  setSummaryFocus('cal');
});

// ---------- Tally ----------
// The day's calories as tally marks: 20 marks (four struck gates of five) reach the calorie goal.
// The 20 take two thirds of the width, so up to 150% fits on one line; beyond that it wraps.
// The mark in progress fills from the bottom. Past the goal, marks turn the "over" colour and a
// thin marker shows where the goal was. With no calorie goal, marks are counted against 2,000,
// stay amber and get no marker. With protein or fluids in focus the 20 marks reach that goal: they are
// ink until it is met, then all amber (amber means a good state, as on Trends: under a limit, or at a
// floor goal); past it they stay amber and the marker still shows where the goal was.
const TALLY_MARKS = 20;
let tallyState = { val: 0, goal: null, floor: false, unset: 2000, words: '' };
let tallyWidth = 0;
function renderTally() {
  const el = $('tally');
  const W = el.clientWidth || 350;
  tallyWidth = el.clientWidth;
  const { val, goal, floor, unset, words } = tallyState;
  const big = W > 450;
  const N = TALLY_MARKS, perRow = N * 1.5 / 5;
  const gap = big ? 18 : 12, H = big ? 46 : 38, sw = big ? 4.5 : 3.5, rowGap = 12, pad = 6;
  const m = val / ((goal || unset) / N);
  const pastCls = !goal ? 'tl-on' : floor ? 'tl-on' : 'tl-over';
  // A floor goal not yet met is ink, like its grid bar and the dark cap on Trends; reaching it turns every mark amber.
  const onCls = floor && goal && val < goal ? 'tl-ink' : 'tl-on';
  const slot = (W - (perRow - 1) * gap) / perRow;
  const oh = Math.round(slot * 0.2), cw = slot - 2 * oh;
  const ang = 26, len = (cw + oh * 1.6) / Math.cos(ang * Math.PI / 180);
  const gates = Math.ceil(Math.max(N, Math.ceil(m - 1e-9)) / 5);
  const rows = Math.ceil(gates / perRow);
  const clamp = x => Math.max(0, Math.min(1, x));
  const r = (cls, x, y, w, h, extra = '') => `<rect class="${cls}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="${(sw / 2).toFixed(1)}"${extra}/>`;
  const parts = [];
  for (let g = 0; g < gates; g++) {
    const gx = (g % perRow) * (slot + gap), gy = pad + Math.floor(g / perRow) * (H + rowGap);
    let anyFill = false;
    for (let p = 0; p < 4; p++) {
      const i = g * 5 + p, f = clamp(m - i), inGoal = i < N;
      if (!inGoal && f <= 0) continue;
      if (f > 0) anyFill = true;
      const x = gx + oh + p * (cw - sw) / 3;
      if (inGoal) parts.push(r('tl-ghost', x, gy, sw, H));
      if (f > 0) parts.push(r(!inGoal ? pastCls : onCls, x, gy + H * (1 - f), sw, H * f));
    }
    const i5 = g * 5 + 4, f5 = clamp(m - i5), in5 = i5 < N;
    const cx = gx + slot / 2, cy = gy + H / 2, rot = ` transform="rotate(${-ang} ${cx.toFixed(1)} ${cy.toFixed(1)})"`;
    if (in5 && !anyFill) parts.push(r('tl-ghost', cx - len / 2, cy - sw / 2, len, sw, rot));
    if (f5 > 0) parts.push(r(!in5 && goal && !floor ? 'tl-over' : 'tl-strike', cx - len / 2, cy - sw / 2, len * f5, sw, rot));
  }
  if (goal && m > N) parts.push(r('tl-marker', 4 * slot + 3 * gap + gap / 2 - 1, pad - 5, 2, H + 10));
  const h = pad * 2 + rows * H + (rows - 1) * rowGap;
  el.innerHTML = `<svg width="${W}" height="${h}" viewBox="0 0 ${W} ${h}" aria-hidden="true">${parts.join('')}</svg>`;
  el.setAttribute('aria-label', words);
}
new ResizeObserver(() => {
  if ($('tally').clientWidth !== tallyWidth) renderTally();
}).observe($('tally'));

// Goals sheet
const GOAL_DEFS = [
  { key: 'calories',   label: 'Calories', note: 'Limit · stay under it', unit: 'cal', scale: 1,    step: 50,  max: 20000 },
  { key: 'protein',    label: 'Protein',  note: 'At least · often 1.2–2 g/kg', unit: 'g', scale: 1,    step: 5,   max: 2000 },
  { key: 'fluid_ml',   label: 'Fluids',   note: 'At least · most adults 2–3 L', unit: 'L',   scale: 1000, step: 0.1, max: 10 },
  { key: 'creatine_g', label: 'Creatine', note: 'At least · usually 3–5 g', unit: 'g', scale: 1,    step: 1,   max: 100 },
];
function openGoals() {
  $('goalRows').innerHTML = GOAL_DEFS.map(d => `
    <div class="goal-row${goals[d.key] ? '' : ' off'}" id="goalRow_${d.key}">
      <label class="switch"><input type="checkbox" role="switch" aria-label="${d.label} goal" id="goalOn_${d.key}" ${goals[d.key] ? 'checked' : ''}><span></span></label>
      <div class="goal-name">${d.label}<small>${d.note}</small></div>
      <input type="number" class="field-input goal-input" id="goalVal_${d.key}" aria-label="${d.label} amount in ${d.unit}" inputmode="decimal" step="${d.step}" min="0" max="${d.max}"
             value="${goals[d.key] ? goals[d.key] / d.scale : ''}" ${goals[d.key] ? '' : 'disabled'}>
      <span class="goal-unit">${d.unit}</span>
    </div>`).join('');
  for (const d of GOAL_DEFS) {
    $('goalOn_' + d.key).addEventListener('change', (ev) => {
      const input = $('goalVal_' + d.key);
      input.disabled = !ev.target.checked;
      $('goalRow_' + d.key).classList.toggle('off', !ev.target.checked);
      if (ev.target.checked && !input.value) input.value = GOAL_STARTERS[d.key] / d.scale;
    });
  }
  setHelperOpen(false);
  $('helperResult').textContent = '';
  $('helperNote').textContent = 'An estimate, not medical advice. If you have a medical condition, are pregnant, or are under 18, ask a doctor or dietitian. '
    + (guest ? 'Remembered on this device so it is filled in next time.' : 'Saved to your profile so it is filled in next time.');
  goalWeightTouched = false;
  fillGoalsWeightRow();
  // Units come from the profile; refill once it's loaded unless the row has been changed meanwhile.
  loadProfile().then(p => { fillHelperFromProfile(p); if (!goalWeightTouched) fillGoalsWeightRow(); });
  openSheet('goalsOverlay');
}
// Goal weight: a normal goal row here, and also in the Weight sheet. The row's code is shared
// (`GOAL_WEIGHT_ROWS` in js/weight.js, which also wires up its switch).
let goalWeightTouched = false;
let goalWeightUnits = 'us';
function fillGoalsWeightRow() {
  goalWeightUnits = unitsNow();
  fillGoalWeightRow(GOAL_WEIGHT_ROWS.goals, goalWeightUnits);
}
// On the row, not its controls: weight.js writes the row's markup after this file loads.
['change', 'input'].forEach(t => $('goalRow_weight').addEventListener(t, () => { goalWeightTouched = true; }));
$('closeGoals').addEventListener('click', () => closeSheet('goalsOverlay'));
$('saveGoals').addEventListener('click', async () => {
  const next = {};
  for (const d of GOAL_DEFS) {
    const on = $('goalOn_' + d.key).checked;
    const input = $('goalVal_' + d.key);
    const v = Number(input.value);
    if (on) {
      const msg = input.value.trim() === '' || !Number.isFinite(v) ? `Enter a number for ${d.label.toLowerCase()}`
        : v <= 0 ? `${d.label} goal needs to be more than 0`
        : v > d.max ? `${d.label} goal looks too high. The most is ${d.max.toLocaleString()} ${d.unit}.` : '';
      if (msg) { input.setAttribute('aria-invalid', 'true'); input.focus(); showToast(msg); return; }
    }
    next[d.key] = on ? Math.round(v * d.scale * 100) / 100 : null;
  }
  try {
    next.weight_kg = readGoalWeight(GOAL_WEIGHT_ROWS.goals, goalWeightUnits);
  } catch (err) {
    if (!(err instanceof InvalidField)) throw err;
    showToast(err.message);
    return;
  }
  await withBusy($('saveGoals'), 'Saving…', async () => {
    try {
      await writeGoals(next);
      renderTotals();
      if (trendsVisible()) renderTrends();
      closeSheet('goalsOverlay');
      showToast('Goals saved');
    } catch (err) {
      console.error(err);
      showToast('Could not save. Try again.');
    }
  });
});

// Goals helper ("Help me choose"): estimates calories, protein and fluids from the person's size,
// activity and aim, fills the goal boxes, and remembers the inputs in `profiles` (one row per user,
// stored metric). Nothing here saves goals; "Save goals" still does that.
const HELPER_ACTIVITY = [
  { key: 'sitting',  label: 'Mostly sitting',  note: 'Desk job, little exercise', factor: 1.2 },
  { key: 'light',    label: 'Lightly active',  note: '1–3 workouts a week',        factor: 1.375 },
  { key: 'moderate', label: 'Active',          note: '3–5 workouts a week',        factor: 1.55 },
  { key: 'very',     label: 'Very active',     note: 'Daily training or a physical job', factor: 1.725 },
];
const HELPER_AIMS = [
  { key: 'lose_slow', label: 'Lose slowly',  note: 'Easier to keep up',                 adjust: -0.10, proteinPerKg: 2.0 },
  { key: 'lose_fast', label: 'Lose faster',  note: 'Harder; keep protein high',         adjust: -0.20, proteinPerKg: 2.2 },
  { key: 'maintain',  label: 'Maintain',     note: 'Stay where you are',                adjust: 0,     proteinPerKg: 1.6 },
  { key: 'build',     label: 'Build muscle', note: 'Slow gain alongside strength training', adjust: 0.10, proteinPerKg: 2.0 },
];
const HELPER_SEX = { male: { s: 5, floor: 1500 }, female: { s: -161, floor: 1200 }, other: { s: -78, floor: 1350 } };
const KG_PER_LB = 0.45359237, CM_PER_IN = 2.54;
let profile;            // undefined = not loaded yet, null = none saved
let helperUnits = 'us';

const optRow = (name, o) => `
  <label class="opt"><input type="radio" name="${name}" value="${o.key}"><span class="opt-dot" aria-hidden="true"></span>
    <span class="opt-text">${o.label}<small id="${name}_${o.key}_note">${o.note}</small></span></label>`;
$('hActivity').innerHTML = HELPER_ACTIVITY.map(o => optRow('hActivity', o)).join('');
$('hAim').innerHTML = HELPER_AIMS.map(o => optRow('hAim', o)).join('');

const radioVal = name => document.querySelector(`input[name="${name}"]:checked`)?.value || null;
const setRadio = (name, v) => document.querySelectorAll(`input[name="${name}"]`).forEach(r => { r.checked = r.value === v; });
const trimNum = (v, dp) => (v == null ? '' : String(Math.round(v * 10 ** dp) / 10 ** dp));

// Show a height and weight (metric) in the current units.
function helperShowSize(cm, kg) {
  if (helperUnits === 'us') {
    if (cm) { const inches = cm / CM_PER_IN; let ft = Math.floor(inches / 12), inch = Math.round(inches - ft * 12); if (inch === 12) { ft += 1; inch = 0; } $('hFt').value = ft; $('hIn').value = inch; }
    else { $('hFt').value = ''; $('hIn').value = ''; }
    $('hWt').value = kg ? trimNum(kg / KG_PER_LB, 0) : '';
  } else {
    $('hCm').value = cm ? trimNum(cm, 0) : '';
    $('hWt').value = kg ? trimNum(kg, 1) : '';
  }
}
// Read height and weight (metric) from the boxes; null where blank or not a number.
function helperReadSize() {
  const n = id => { const v = $(id).value.trim(); return v === '' ? null : Number(v); };
  let cm, kg;
  if (helperUnits === 'us') {
    const ft = n('hFt'), inch = n('hIn');
    cm = ft == null && inch == null ? null : ((ft || 0) * 12 + (inch || 0)) * CM_PER_IN;
    kg = n('hWt') == null ? null : n('hWt') * KG_PER_LB;
  } else { cm = n('hCm'); kg = n('hWt'); }
  return { cm: Number.isFinite(cm) ? cm : null, kg: Number.isFinite(kg) ? kg : null };
}
function setHelperUnits(u) {
  const { cm, kg } = helperReadSize();
  helperUnits = u;
  $('helperSize').classList.toggle('metric', u === 'metric');
  $('hWtLabel').textContent = u === 'metric' ? 'Weight kg' : 'Weight lb';
  $('hWt').placeholder = u === 'metric' ? '77' : '170';
  setSeg('helperUnits', b => b.dataset.units === u);
  helperShowSize(cm, kg);
  updateHelperPace();
}
document.querySelectorAll('#helperUnits button').forEach(b => b.addEventListener('click', () => setHelperUnits(b.dataset.units)));

// Check the inputs and work out the numbers. Returns { error } or the result.
function helperCompute() {
  const year = Number($('hYear').value);
  const { cm, kg } = helperReadSize();
  const sex = radioVal('hSex'), activity = radioVal('hActivity'), aimKey = radioVal('hAim');
  const age = new Date().getFullYear() - year;
  if (!$('hYear').value.trim() || !Number.isInteger(year) || age > 110 || age < 0) return { error: 'Enter the year you were born', field: 'hYear' };
  if (age < 18) return { error: 'This helper is for adults. Under 18, please ask a doctor or dietitian about goals.', field: 'hYear', warn: true };
  if (!cm || cm < 120 || cm > 250) return { error: 'Enter your height', field: helperUnits === 'us' ? 'hFt' : 'hCm' };
  if (!kg || kg < 30 || kg > 300) return { error: 'Enter your weight', field: 'hWt' };
  if (!sex) return { error: 'Choose a sex option', field: null };
  if (!activity) return { error: 'Choose how active you are', field: null };
  if (!aimKey) return { error: 'Choose what you are aiming for', field: null };
  const factor = HELPER_ACTIVITY.find(a => a.key === activity).factor;
  const aim = HELPER_AIMS.find(a => a.key === aimKey);
  const maintenance = (10 * kg + 6.25 * cm - 5 * age + HELPER_SEX[sex].s) * factor;
  const floor = HELPER_SEX[sex].floor;
  const calories = Math.max(floor, Math.round(maintenance * (1 + aim.adjust) / 50) * 50);
  // Per-kg rules overshoot for people carrying a lot of fat, so cap the weight used at a BMI of 25.
  const capKg = Math.min(kg, 25 * (cm / 100) ** 2);
  const protein = Math.round(aim.proteinPerKg * capKg / 5) * 5;
  const fluidMl = Math.round(35 * capKg / 100) * 100;
  return { year, cm, kg, sex, activity, aim, maintenance, calories, protein, fluidMl };
}

// The lose options show the expected pace from the person's own numbers once everything needed is in.
function updateHelperPace() {
  const r = helperCompute();
  for (const a of HELPER_AIMS) {
    const el = $(`hAim_${a.key}_note`);
    let note = a.note;
    if (!r.error && a.adjust < 0) {
      const cal = Math.max(HELPER_SEX[r.sex].floor, Math.round(r.maintenance * (1 + a.adjust) / 50) * 50);
      const perWeekKg = Math.max(0, r.maintenance - cal) * 7 / 7700;
      const pace = helperUnits === 'us' ? `${trimNum(perWeekKg / KG_PER_LB, 1)} lb` : `${trimNum(perWeekKg, 1)} kg`;
      note = `About ${pace} a week · ${a.note.charAt(0).toLowerCase()}${a.note.slice(1)}`;
    }
    el.textContent = note;
  }
}
$('helperBody').addEventListener('input', updateHelperPace);
$('helperBody').addEventListener('change', updateHelperPace);

async function loadProfile() {
  if (profile !== undefined) return profile;
  try {
    profile = await must(sb.from('profiles').select('birth_year, sex, height_cm, weight_kg, units, activity, aim').maybeSingle());
  } catch (err) {
    console.error(err);
    return null; // try again next time the sheet opens
  }
  return profile;
}
function fillHelperFromProfile(p) {
  helperUnits = p?.units === 'metric' ? 'metric' : 'us';
  $('hYear').value = p?.birth_year || '';
  setRadio('hSex', p?.sex); setRadio('hActivity', p?.activity); setRadio('hAim', p?.aim);
  ['hFt', 'hIn', 'hCm', 'hWt'].forEach(id => { $(id).value = ''; $(id).removeAttribute('aria-invalid'); });
  $('hYear').removeAttribute('aria-invalid');
  setHelperUnits(helperUnits);
  helperShowSize(p?.height_cm ? Number(p.height_cm) : null, latestWeight ? latestWeight.weight_kg : (p?.weight_kg ? Number(p.weight_kg) : null));
  updateHelperPace();
  $('helperResult').textContent = '';
}
function setHelperOpen(open) {
  show($('helperBody'), open);
  $('helperToggle').classList.toggle('open', open);
  $('helperToggle').setAttribute('aria-expanded', open);
}
$('helperToggle').addEventListener('click', () => setHelperOpen($('helperBody').hidden));

$('helperFill').addEventListener('click', async () => {
  const out = $('helperResult');
  ['hYear', 'hFt', 'hIn', 'hCm', 'hWt'].forEach(id => $(id).removeAttribute('aria-invalid'));
  const r = helperCompute();
  if (r.error) {
    out.textContent = r.error;
    out.classList.add('warn');
    if (r.field) { $(r.field).setAttribute('aria-invalid', 'true'); $(r.field).focus(); }
    return;
  }
  out.classList.remove('warn');
  const set = (key, v) => {
    const d = GOAL_DEFS.find(x => x.key === key);
    $('goalOn_' + key).checked = true;
    $('goalRow_' + key).classList.remove('off');
    const input = $('goalVal_' + key);
    input.disabled = false; input.removeAttribute('aria-invalid');
    input.value = v / d.scale;
  };
  set('calories', r.calories); set('protein', r.protein); set('fluid_ml', r.fluidMl);
  // Fold the helper away and bring the filled goals back into view; the boxes speak for themselves.
  out.textContent = '';
  setHelperOpen(false);
  $('helperToggle').focus({ preventScroll: true });
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  $('helperToggle').closest('.sheet').scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
  showToast('Goals filled in. Check them, then Save goals.');

  const row = {
    birth_year: r.year, sex: r.sex, height_cm: Math.round(r.cm * 10) / 10, weight_kg: Math.round(r.kg * 10) / 10,
    units: helperUnits, activity: r.activity, aim: r.aim.key,
  };
  try {
    await must(sb.from('profiles').upsert({ user_id: user.id, ...row, updated_at: new Date().toISOString() }));
    profile = row;
  } catch (err) {
    console.error('Could not save profile', err);
  }
});
