// trends.js: the Trends view and its inline SVG charts.

// ---------- Trends ----------
// Bar charts drawn as inline SVG (no chart library). Window = last 7 or 28 days ending at
// trendEnd. A day counts only if calories were logged (fluids and creatine also count a day
// that only has water or creatine). Today is "in progress": drawn with a ghost up to the goal
// and left out of averages and counts. Alcohol is bars by day on 7 days and a calendar with week totals on 4 weeks;
// unlike the others, its sums and averages count a day with nothing logged as 0 drinks.
// Year view: one bar per Monday-to-Sunday week (52 by default, ending this week); the back arrow then steps
// through whole calendar years (the weeks whose Monday is in that year), back to the year of the first entry.
let trendDays = 7;       // 7, 28 or 'year'
let trendYear = null;    // on the Year view: null = the last 52 weeks, else a calendar year
let trendEnd = null;
let trendSel = null;     // selected day (YYYY-MM-DD)
let trendSelWk = null;   // selected week (its Monday) on the alcohol calendar
let trendRows = new Map();
let trendReq = 0;
let trendCreatineStart = null; // date of the first creatine ever logged; earlier days are not counted as misses
let creatineStreak = 0;         // days in a row at the creatine goal, up to today (or yesterday while today is still to do)
let trendFirstDate;             // first day with an entry or weigh-in (null if none); undefined until the Year view loads it

// Called by showApp() when a different person signs in (or a guest starts).
function resetTrendsState() {
  trendRows = new Map();
  trendFirstDate = undefined;
  trendCreatineStart = null;
  creatineStreak = 0;
}

const TREND_CARDS = [
  { id: 'cal', title: 'Calories', key: 'calories', goalKey: 'calories', dir: 'ceil',  unit: 'cal', tile: 'days under', avg: true },
  { id: 'wt',  title: 'Weight', kind: 'weight' },
  { id: 'ws',  title: 'Waist', kind: 'waist' },
  { id: 'pro', title: 'Protein',  key: 'protein',  goalKey: 'protein',  dir: 'floor', unit: 'g',   tile: 'days at goal', avg: true },
  { id: 'flu', title: 'Fluids',   key: 'fluid_ml', goalKey: 'fluid_ml', dir: 'floor', unit: 'L', div: 1000, tile: 'days at goal', avg: true },
  { id: 'cf',  title: 'Carbs and fat', unit: 'g', stack: [['carbs', 'tb-carbs', 'Carbs'], ['fat', 'tb-fat', 'Fat']] },
  { id: 'cr',  title: 'Creatine', kind: 'dots', key: 'creatine_g', goalKey: 'creatine_g', unit: 'g' },
  { id: 'alc', title: 'Alcohol', kind: 'alcohol', key: 'alcohol', unit: 'drinks' },
];

function fmtAxis(v) { return v >= 1000 ? (Math.round(v / 100) / 10) + 'k' : String(+v.toFixed(1)); }
function fmtV(cfg, v) { return (cfg.div ? String(+(v / cfg.div).toFixed(2)) : (cfg.unit === 'drinks' ? String(+v.toFixed(1)) : fmtNum(v))) + ' ' + cfg.unit; }
function weekStartOf(date) {
  const dow = (dayStart(date).getDay() + 6) % 7; // Monday = 0
  return addDays(date, -dow);
}
const fmtMD = d => { const [, mo, da] = d.split('-'); return `${Number(mo)}/${da}`; };

const isYear = () => trendDays === 'year';
const thisYear = () => Number(todayStr().slice(0, 4));
// A week on the Year view counts fully only with this many logged days; fewer and its bar is pale.
const THIN_WEEK_DAYS = 3;

// Year view: the Mondays of its weeks.
function yearWeeks() {
  const last = trendYear === null ? weekStartOf(todayStr()) : weekStartOf(`${trendYear}-12-31`);
  const first = trendYear === null ? addDays(last, -51 * 7) : weekStartOf(`${trendYear}-01-07`);
  const out = [];
  for (let w = first; w <= last; w = addDays(w, 7)) out.push(w);
  return out;
}

function trendWindow() {
  if (!trendEnd) trendEnd = todayStr();
  if (isYear()) {
    const weeks = yearWeeks(), end = [addDays(weeks[weeks.length - 1], 6), todayStr()].sort()[0];
    const days = [];
    for (let d = weeks[0]; d <= end; d = addDays(d, 1)) days.push(d);
    return days;
  }
  const days = [];
  for (let i = trendDays - 1; i >= 0; i--) days.push(addDays(trendEnd, -i));
  return days;
}
// The 4-week calendars (creatine, alcohol) show whole Monday-to-Sunday weeks around the window, so 4 or 5 rows.
function calendarDays(days) {
  const out = [], last = addDays(weekStartOf(days[days.length - 1]), 6);
  for (let d = weekStartOf(days[0]); d <= last; d = addDays(d, 1)) out.push(d);
  return out;
}

// The readout under a card's stats is never empty, so the chart never moves: it shows the hovered or tapped
// item, or else (dimmed, no links) the latest one: today, this week, or the window's last day or week.
function setReadout(ro, html, isDefault) { ro.innerHTML = html; ro.classList.toggle('ro-default', isDefault); }
const dayLabel = (d, today) => d === today ? 'Today' : longDayLabel(d);
// "Oct 12–18", "Sep 28 – Oct 4", or "This week".
function weekLabel(w, today) {
  if (w <= today && addDays(w, 6) >= today) return 'This week';
  const a = dayStart(w), b = dayStart(addDays(w, 6)), md = d => d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return a.getMonth() === b.getMonth() ? `${md(a)}–${b.getDate()}` : `${md(a)} – ${md(b)}`;
}
const monthYear = d => dayStart(d).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });

function trendRangeLabel(days) {
  if (isYear()) return trendYear !== null ? String(trendYear) : 'Past year'; // the dates would not fit on a phone
  const a = dayStart(days[0]), b = dayStart(days[days.length - 1]);
  const yr = a.getFullYear() !== new Date().getFullYear() || b.getFullYear() !== new Date().getFullYear();
  const md = d => d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const sameMonth = a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear();
  const end = sameMonth ? String(b.getDate()) : md(b);
  return `${md(a)} – ${end}${yr ? ', ' + b.getFullYear() : ''}`;
}

async function loadTrends() {
  const days = trendWindow();
  const req = ++trendReq;
  $('trendRange').textContent = trendRangeLabel(days);
  $('trendNote').textContent = isYear()
    ? 'Tap a week for its numbers. Averages leave out today.'
    : 'Tap a day for its numbers. Averages leave out today.';
  setTrendNav();
  const from = addDays(days[0], -6); // also covers the calendar's first Monday
  const to = [addDays(weekStartOf(days[days.length - 1]), 6), todayStr()].sort()[0];
  try {
    // 6 extra days before the window so the 7-day average is complete on the first bar.
    const rows = await must(sb.from('daily_totals')
      .select('date, calories, protein, carbs, fat, fluid_ml, creatine_g, alcohol')
      .gte('date', from).lte('date', to).order('date'));
    if (req !== trendReq) return;
    trendRows = new Map(rows.map(r => [r.date, numeric(r)]));
    // Weigh-ins, with 6 days before the window for the 7-day average (27 for the Year view's 4-week one), plus the nearest weigh-in on
    // each side of that range so gaps at the edges can be interpolated. A failure only empties the card.
    try {
      const { inRange, edges } = await fetchWeightsAround(addDays(days[0], isYear() ? -27 : -6), days[days.length - 1]);
      if (req !== trendReq) return;
      trendWeights = inRange;
      trendWeightEdges = edges;
    } catch (err) { console.error('Could not load weights', err); trendWeights = new Map(); trendWeightEdges = []; }
    // Waist measurements from 28 days before the window, for the 4-week change, plus one on each side.
    if (latestWaist) {
      try {
        const { inRange, edges } = await fetchWeightsAround(addDays(days[0], -28), days[days.length - 1], 'waist_cm');
        if (req !== trendReq) return;
        trendWaists = inRange;
        trendWaistEdges = edges;
      } catch (err) { console.error('Could not load waist', err); trendWaists = new Map(); trendWaistEdges = []; }
    }
    if (isYear() && trendFirstDate === undefined) {
      // The first entry, weigh-in or waist measurement, so the back arrow stops at its year. A failure leaves the arrow on.
      try {
        const [e, w] = await Promise.all([
          must(sb.from('log_entries').select('date').order('date').limit(1)),
          must(sb.from('daily_metrics').select('date').order('date').limit(1)),
        ]);
        if (req !== trendReq) return;
        const ds = [...e, ...w].map(r => r.date).sort();
        trendFirstDate = ds.length ? ds[0] : null;
        setTrendNav();
      } catch (err) { console.error('Could not load the first entry', err); }
    }
    if (!trendCreatineStart && goalEverOn('creatine_g')) {
      const first = await must(sb.from('log_entries').select('date').gt('creatine_g', 0).order('date').limit(1));
      if (req !== trendReq) return;
      trendCreatineStart = first.length ? first[0].date : null;
    }
    creatineStreak = 0;
    if (goalEverOn('creatine_g')) {
      // Days with creatine, newest first (enough to count a streak of over a year), kept when they met
      // that day's goal. A failure here only hides the streak.
      try {
        const rows = await must(sb.from('daily_totals').select('date, creatine_g').gt('creatine_g', 0)
          .lte('date', todayStr()).order('date', { ascending: false }).limit(400));
        if (req !== trendReq) return;
        const set = new Set(rows.filter(r => { const g = goalsOn(r.date).creatine_g; return g && Number(r.creatine_g) >= g; }).map(r => r.date));
        let d = todayStr();
        if (!set.has(d)) d = addDays(d, -1);
        while (set.has(d)) { creatineStreak++; d = addDays(d, -1); }
      } catch (err) { console.error('Could not load creatine streak', err); }
    }
  } catch (err) {
    console.error(err);
    if (req !== trendReq) return;
    trendRows = new Map();
    showToast('Could not load trends');
  }
  renderTrends();
}

// The arrows. On the Year view, back goes from the last 52 weeks to the last full year, then a year at a time,
// stopping at the year of the first entry; forward from the latest full year returns to the last 52 weeks.
function setTrendNav() {
  if (isYear()) {
    const fy = trendFirstDate ? Number(trendFirstDate.slice(0, 4)) : null;
    $('trendPrev').disabled = trendFirstDate === null || (fy !== null && (trendYear ?? thisYear()) - 1 < fy);
    $('trendNext').disabled = trendYear === null;
  } else {
    $('trendPrev').disabled = false;
    $('trendNext').disabled = trendEnd >= todayStr();
  }
}

// Value for one day, or null when the day is not tracked for this chart.
function dayVal(cfg, date) {
  const r = trendRows.get(date);
  if (!r) return null;
  const logged = r.calories > 0;
  if (cfg.key === 'fluid_ml') return r.fluid_ml > 0 ? r.fluid_ml : null;
  if (cfg.key === 'creatine_g') return (logged || r.creatine_g > 0) ? r.creatine_g : null;
  if (!logged) return null;
  return cfg.stack ? r.carbs + r.fat : r[cfg.key];
}

function renderTrends() {
  const days = trendWindow();
  const cards = TREND_CARDS.filter(c => (c.kind !== 'dots' || goals.creatine_g || days.some(d => goalsOn(d).creatine_g))
    && (c.kind !== 'weight' || latestWeight || goals.weight_kg)
    && (c.kind !== 'waist' || latestWaist));
  const box = $('trendCards');
  box.innerHTML = cards.map(trendCardShell).join('');

  box.querySelectorAll('.trend-card').forEach(renderTrendCard);
}

// Redraw the cards already on screen (a new selection or width) without rebuilding them. renderTrends()
// empties every shell, then the first chart measures its width, which lays out a page short enough that
// iOS Safari scrolls back to the top; here the other cards stay full while each one is redrawn.
function refillTrendCards() {
  $('trendCards').querySelectorAll('.trend-card').forEach(card => { delete card.dataset.hover; renderTrendCard(card); });
}

// Fill one card (its shell already in place) for the current window and selection.
function renderTrendCard(card) {
  const cfg = TREND_CARDS.find(c => c.id === card.dataset.card);
  TREND_RENDERERS[trendCardKind(cfg)]({
    card, cfg, days: trendWindow(), weeks: isYear() ? yearWeeks() : null, today: todayStr(),
    goalOn: d => cfg.goalKey ? (goalsOn(d)[cfg.goalKey] || null) : null,
    chart: card.querySelector('.trend-chart'),
    ro: card.querySelector('.trend-readout'),
    stats: card.querySelector('.trend-stats'),
    foot: card.querySelector('.trend-foot'),
  });
}

// One card's markup: title and legend, then empty rows its renderer fills.
function trendCardShell(cfg) {
  let title = cfg.title, legend = '';
  if (cfg.stack) legend = cfg.stack.map(([k, , lab]) => `<span class="sw" style="background:var(--${k})"></span>${lab}`).join('');
  else if (cfg.kind === 'weight') legend = [isYear() ? 'dots: weekly avg · line: 4-week avg' : 'line: 7-day avg', goals.weight_kg ? `goal ${fmtWeight(goals.weight_kg)}` : ''].filter(Boolean).join(' · ');
  else if (cfg.kind === 'waist') legend = isYear() ? 'dots: weekly avg' : 'at the navel';
  else if (cfg.kind === 'alcohol') legend = isYear() ? 'drinks a week' : trendDays === 7 ? 'line: 7-day avg' : 'drinks a day · week total';
  else if (cfg.kind !== 'dots') {
    legend = [goalLegend(cfg, trendWindow()), isYear() ? 'avg a day, by week' : cfg.avg ? 'line: 7-day avg' : ''].filter(Boolean).join(' · ');
  }
  return `
    <div class="trend-card" data-card="${cfg.id}">
      <div class="trend-head"><span class="trend-title">${title}</span><span class="trend-legend">${legend}</span></div>
      <div class="trend-stats"></div>
      <div class="trend-readout"></div>
      <div class="trend-chart"></div>
      <div class="trend-foot"></div>
    </div>`;
}

// Goals have a history (goalsOn), so a window can span a change.
// "limit 2,200" / "goal 135 g", or "no goal" when it was off.
const goalWord = (cfg, g) => !g ? 'no goal' : cfg.dir === 'ceil' ? `limit ${fmtNum(g)}` : `goal ${fmtV(cfg, g)}`;
const varies = gs => gs.some(g => g !== gs[0]);
// The legend's goal: as it stood through the window, or, if it changed, the latest value and when it began
// ("goal 135 g from Dec 9", "no goal from Dec 9"). Empty when the goal was off throughout.
function goalLegend(cfg, days) {
  const gs = days.map(d => goalsOn(d)[cfg.goalKey] || null);
  if (!varies(gs)) return gs[0] ? goalWord(cfg, gs[0]) : '';
  let i = gs.length - 1;
  while (gs[i - 1] === gs[i]) i--;
  return `${goalWord(cfg, gs[i])} from ${dayStart(days[i]).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
}

// Which renderer draws a card. Alcohol is by day on the 7-day view and a calendar on the 4-week view.
function trendCardKind(cfg) {
  if (isYear() && !cfg.kind) return cfg.stack ? 'stackYear' : 'goalYear';
  if (isYear() && cfg.kind === 'dots') return 'dotsYear';
  if (cfg.kind === 'alcohol') return isYear() ? 'alcYear' : trendDays === 7 ? 'alcDay' : 'alcCal';
  return cfg.kind || (cfg.stack ? 'stack' : 'goal');
}

// Shared pieces of a card: a stat tile, the readout's "Open day" link, and a long day label.
const statTile = (n, l) => `<div><div class="stat-n">${n}</div><div class="stat-l">${l}</div></div>`;
const openDayLink = d => `<a data-open="${d}">Open day ›</a>`;
const longDayLabel = d => dayStart(d).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });

// Each renderer gets the card's parts: { card, cfg, goalOn (that day's goal or null), days, today, chart, ro (readout), stats, foot }.
// Drinks logged on a day; a day with nothing logged counts as 0.
const drinksOn = d => (trendRows.get(d) || {}).alcohol || 0;

// Days with nothing logged have no bar but count as 0 in the line and the totals.
// The line is the 7-day average of drinks a day, as on the goal charts, today left out.
function renderAlcoholByDay({ cfg, days, today, chart, ro, stats, foot }) {
  const items = days.map(d => {
    const w = [];
    for (let k = 0; k < 7; k++) {
      const dd = addDays(d, -k);
      if (dd !== today) w.push(drinksOn(dd));
    }
    return { id: d, val: dayVal(cfg, d), live: d === today, avg: mean(w) };
  });
  drawTrendChart(chart, { ...cfg, kind: 'alcDay', avg: true }, items);
  const si = days.indexOf(trendSel), pi = si >= 0 ? si : days.length - 1;
  setReadout(ro, `<b>${dayLabel(days[pi], today)}</b> · ${items[pi].val === null ? 'no entries' : fmtV(cfg, items[pi].val)}${si >= 0 ? openDayLink(days[pi]) : ''}`, si < 0);
  const total = items.reduce((a, i) => a + (i.val || 0), 0);
  stats.innerHTML = statTile(String(+total.toFixed(1)), 'drinks, these 7 days') +
    statTile(`${items.filter(i => i.val > 0).length} of 7`, 'days with a drink');
  foot.textContent = (items.some(i => i.val === null && !i.live) ? 'Days with nothing logged count as 0. ' : '') +
    'By week on the 4 weeks view.';
}

// Drinks in the week starting Monday w, up to today: { sum, n (logged days), gaps (past days with nothing
// logged, which count as 0; today is not a gap) }, or null if nothing was logged that week.
function weekAlcohol(w, today) {
  let sum = 0, n = 0, gaps = 0;
  for (let k = 0; k < 7; k++) {
    const d = addDays(w, k);
    if (d > today) break;
    const r = trendRows.get(d);
    if (r && r.calories > 0) n++;
    else if (d < today) gaps++;
    sum += drinksOn(d);
  }
  return n ? { sum, n, gaps } : null;
}

// 4 weeks: a calendar of drinks a day (whole weeks, like creatine) with each week's total on the right.
// A week's total is the drinks actually logged, days with nothing logged counting as 0: marked "*" when
// some days were not logged, "—" when none were. The current week shows its total so far.
// "avg a week" is the mean of the finished weeks' totals.
function renderAlcoholCalendar({ cfg, days, today, chart, ro, stats, foot }) {
  const cal = calendarDays(days);
  const weeks = [];
  for (let i = 0; i < cal.length; i += 7) {
    const w = cal[i], a = weekAlcohol(w, today), live = addDays(w, 6) >= today;
    weeks.push({ id: w, a, live, val: a ? a.sum : null, part: !!(a && a.gaps) });
  }
  drawAlcoholCalendar(chart, cfg, cal, cal.map(d => dayVal(cfg, d)), weeks, today);
  const si = cal.indexOf(trendSel);
  const sw = weeks.find(w => w.id === trendSelWk) || (si < 0 ? weeks.find(w => w.live) || weeks[weeks.length - 1] : null);
  if (sw) {
    const gaps = sw.part ? ` (${sw.a.gaps} not logged, counted as 0)` : '';
    const what = sw.val === null ? 'no entries' : `${fmtV(cfg, sw.val)}${sw.live ? ' so far' : ''}${gaps}`;
    setReadout(ro, `<b>${weekLabel(sw.id, today)}</b> · ${what}`, sw.id !== trendSelWk);
  } else {
    const v = dayVal(cfg, trendSel);
    setReadout(ro, `<b>${dayLabel(trendSel, today)}</b> · ${v === null ? 'no entries' : v > 0 ? fmtV(cfg, v) : 'no drinks'}${openDayLink(trendSel)}`, false);
  }
  const done = weeks.filter(w => !w.live && w.val !== null).map(w => w.val);
  const cur = weeks.find(w => w.live), last = cur || [...weeks].reverse().find(w => w.val !== null);
  stats.innerHTML = statTile(done.length ? String(+mean(done).toFixed(1)) : '—', 'avg a week') +
    statTile(!last || last.val === null ? '—' : String(+last.val.toFixed(1)) + (last.part ? '*' : ''), cur ? 'this week so far' : 'latest week');
  foot.textContent = [
    weeks.some(w => w.part) ? '* Not every day logged; days with nothing logged count as 0.' : '',
    weeks.some(w => !w.live && w.val === null) ? '— nothing logged that week.' : '',
  ].filter(Boolean).join(' ');
}

// Year view of alcohol: each week's total drinks, days with nothing logged counting as 0 (as on the
// 4-week calendar); pale when fewer than THIN_WEEK_DAYS days were logged, no bar for a dry week.
// Tiles: the average of the finished weeks' totals, and dry days as a share of logged days.
function renderAlcoholYear({ cfg, weeks, today, chart, ro, stats, foot }) {
  const ws = weeks.map(w => weekAlcohol(w, today));
  const items = weeks.map((w, i) => {
    const a = ws[i], live = addDays(w, 6) >= today;
    return { id: w, val: a ? a.sum : null, live, thin: !live && !!a && a.n < THIN_WEEK_DAYS };
  });
  drawTrendChart(chart, { ...cfg, avg: false }, items);
  const si = weeks.indexOf(trendSel), pi = si >= 0 ? si : weeks.length - 1, a = ws[pi];
  const what = !a ? 'no entries'
    : `${fmtV(cfg, a.sum)}${items[pi].live ? ' so far' : ''}${a.gaps ? ` (${a.gaps} not logged, counted as 0)` : ''}`;
  setReadout(ro, `<b>${weekLabel(weeks[pi], today)}</b> · ${what}`, si < 0);
  const done = items.filter(i => !i.live && i.val !== null).map(i => i.val);
  const logged = weeks.flatMap(w => [0, 1, 2, 3, 4, 5, 6].map(k => addDays(w, k))).filter(d => d < today && dayVal(cfg, d) !== null);
  stats.innerHTML = statTile(done.length ? String(+mean(done).toFixed(1)) : '—', 'avg a week') +
    statTile(logged.length ? Math.round(100 * logged.filter(d => dayVal(cfg, d) === 0).length / logged.length) + '%' : '—', 'dry days');
  foot.textContent = [thinFoot(items), ws.some(a => a && a.gaps) ? 'Days with nothing logged count as 0.' : ''].filter(Boolean).join(' ');
}

// Dots are weigh-ins. The line is the 7-day average (weightAvgOn: gaps filled by straight lines,
// stops at the latest weigh-in).
// On the Year view a dot is a week's average of its real weigh-ins (none: no dot) and the line is the
// 4-week average up to the week's last day (or its latest weigh-in, as the line stops there).
function renderWeightCard({ cfg, days, weeks, today, chart, ro, stats, foot }) {
  const u = unitsNow();
  const known = [...trendWeightEdges, ...trendWeights].sort((a, b) => a[0] < b[0] ? -1 : 1);
  const lastKnown = known.length ? known[known.length - 1][0] : null;
  const disp = kg => kg == null ? null : kgTo(kg, u);
  const items = weeks ? weeks.map(w => {
    const kgs = [];
    for (let k = 0; k < 7; k++) { const kg = trendWeights.get(addDays(w, k)); if (kg != null) kgs.push(kg); }
    const end = [addDays(w, 6), today, lastKnown || w].sort()[0];
    return { id: w, val: disp(mean(kgs)), n: kgs.length, avg: end < w ? null : disp(weightAvgOn(known, end, 28)), live: addDays(w, 6) >= today,
      goal: disp(goalsOn([addDays(w, 6), today].sort()[0]).weight_kg) };
  }) : days.map(d => ({ id: d, val: disp(trendWeights.get(d)), avg: disp(weightAvgOn(known, d)), live: d === today, goal: disp(goalsOn(d).weight_kg) }));
  // The line follows the goal history; the tiles measure against the goal now.
  const goalV = goals.weight_kg ? kgTo(goals.weight_kg, u) : null;
  drawWeightChart(chart, cfg, items, wUnit(u));
  // Default readout: the latest weigh-in (or week with one) in the window.
  const si = items.findIndex(i => i.id === trendSel);
  let pi = si;
  if (pi < 0) { pi = items.length - 1; while (pi > 0 && items[pi].val == null) pi--; }
  const it = items[pi], editLink = d => `<a data-weight="${d}">${trendWeights.has(d) ? 'Edit' : 'Add weight'} ›</a>`;
  if (weeks) {
    setReadout(ro, `<b>${weekLabel(it.id, today)}</b> · ${it.n
      ? `${it.val.toFixed(1)} ${wUnit(u)} avg · ${it.n} weigh-in${it.n === 1 ? '' : 's'}` : 'no weigh-ins'}${it.avg != null ? ` · 4-wk avg ${it.avg.toFixed(1)}` : ''}`, si < 0);
  } else setReadout(ro, `<b>${dayLabel(it.id, today)}</b> · ${it.val == null ? 'no weigh-in' : `${it.val.toFixed(1)} ${wUnit(u)}`}${it.avg != null ? ` · avg ${it.avg.toFixed(1)}` : ''}${si >= 0 ? editLink(it.id) : ''}`, si < 0);
  const withAvg = items.filter(i => i.avg != null);
  const latest = latestWeight ? kgTo(latestWeight.weight_kg, u) : null;
  const sign = v => (v > 0.05 ? '+' : v < -0.05 ? '−' : '±') + Math.abs(v).toFixed(1);
  const tiles = [];
  if (weeks) {
    // Year: how far and how fast, along the 4-week line; distance to goal only on the last 52 weeks.
    const a = withAvg[0], b = withAvg[withAvg.length - 1];
    if (withAvg.length >= 2) {
      const since = a.id > weeks[0] && a.id > weeks[4] ? ` since ${monthYear(a.id)}` : '';
      const wks = (dayNum(b.id) - dayNum(a.id)) / 7;
      tiles.push(statTile(sign(b.avg - a.avg), `${wUnit(u)} change${since}`));
      tiles.push(statTile(sign((b.avg - a.avg) / wks), `${wUnit(u)} a week`));
    }
    if (trendYear === null && b && goalV) {
      const gap = Math.abs(b.avg - goalV);
      tiles.push(statTile(gap < 0.05 ? 'At goal' : gap.toFixed(1), gap < 0.05 ? 'nice work' : `${wUnit(u)} to goal`));
    }
    stats.innerHTML = tiles.join('');
    foot.textContent = items.some(i => i.val != null) ? '' : 'No weigh-ins in this window.';
    return;
  }
  if (latest != null) tiles.push(statTile(latest.toFixed(1), `latest, ${wUnit(u)}`));
  if (withAvg.length >= 2) tiles.push(statTile(sign(withAvg[withAvg.length - 1].avg - withAvg[0].avg), 'change in avg'));
  if (latest != null && goalV) tiles.push(statTile(Math.abs(latest - goalV) < 0.05 ? 'At goal' : Math.abs(latest - goalV).toFixed(1), Math.abs(latest - goalV) < 0.05 ? 'nice work' : `${wUnit(u)} to goal`));
  stats.innerHTML = tiles.join('');
  foot.textContent = items.some(i => i.val != null) ? '' : 'No weigh-ins in this window.';
}

// Waist: measured about weekly, so no rolling average. Dots are measurements and the line joins them
// (weightFilled: straight lines between measurements, stopping at the latest). On the Year view a dot is
// a week's average of its measurements, and the line joins those dots. No goal, by choice.
function renderWaistCard({ cfg, days, weeks, today, chart, ro, stats, foot }) {
  const u = unitsNow(), unit = lUnit(u);
  const known = [...trendWaistEdges, ...trendWaists].sort((a, b) => a[0] < b[0] ? -1 : 1);
  const disp = cm => cm == null ? null : cmTo(cm, u);
  let items;
  if (weeks) {
    items = weeks.map(w => {
      const cms = [];
      for (let k = 0; k < 7; k++) { const cm = trendWaists.get(addDays(w, k)); if (cm != null) cms.push(cm); }
      return { id: w, val: disp(mean(cms)), n: cms.length, avg: null, live: addDays(w, 6) >= today, goal: null };
    });
    // The line joins the weekly dots: straight across weeks with none, nothing past the last.
    const at = items.map((it, i) => [i, it.val]).filter(([, v]) => v != null);
    items.forEach((it, i) => {
      const k = at.findIndex(([j]) => j >= i);
      if (k < 0 || (k === 0 && at[0][0] > i)) return;
      const [j1, v1] = at[k];
      if (j1 === i) { it.avg = v1; return; }
      const [j0, v0] = at[k - 1];
      it.avg = v0 + (v1 - v0) * (i - j0) / (j1 - j0);
    });
  } else items = days.map(d => ({ id: d, val: disp(trendWaists.get(d)), avg: disp(weightFilled(known, d)), live: d === today, goal: null }));
  drawWeightChart(chart, cfg, items, unit);
  const si = items.findIndex(i => i.id === trendSel);
  let pi = si;
  if (pi < 0) { pi = items.length - 1; while (pi > 0 && items[pi].val == null) pi--; }
  const it = items[pi], fig = v => `${v.toFixed(1)} ${unit}`;
  if (weeks) {
    setReadout(ro, `<b>${weekLabel(it.id, today)}</b> · ${it.n ? `${fig(it.val)}${it.n > 1 ? ` avg of ${it.n}` : ''}` : 'no measurement'}`, si < 0);
  } else {
    const link = si >= 0 ? `<a data-weight="${it.id}">${trendWaists.has(it.id) ? 'Edit' : 'Add waist'} ›</a>` : '';
    setReadout(ro, `<b>${dayLabel(it.id, today)}</b> · ${it.val == null ? 'no measurement' : fig(it.val)}${link}`, si < 0);
  }
  const sign = v => (v > 0.05 ? '+' : v < -0.05 ? '−' : '±') + Math.abs(v).toFixed(1);
  const tiles = [];
  if (weeks) {
    const withAvg = items.filter(i => i.avg != null), a = withAvg[0], b = withAvg[withAvg.length - 1];
    if (withAvg.length >= 2) {
      const since = a.id > weeks[0] && a.id > weeks[4] ? ` since ${monthYear(a.id)}` : '';
      tiles.push(statTile(sign(b.avg - a.avg), `${unit} change${since}`));
    }
    const n = items.reduce((t, i) => t + i.n, 0);
    if (n) tiles.push(statTile(String(n), n === 1 ? 'measurement' : 'measurements'));
  } else {
    // The last measurement up to the window's end, and the change from 4 weeks before it.
    const end = days[days.length - 1];
    const ref = [...known].reverse().find(([d]) => d <= end && d >= addDays(days[0], -28));
    if (ref) {
      const when = latestWaist && ref[0] === latestWaist.date ? 'latest' : dayStart(ref[0]).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
      tiles.push(statTile(cmTo(ref[1], u).toFixed(1), `${when}, ${unit}`));
      // From the line 4 weeks before it; with less history than that, from the first measurement since.
      const from = addDays(ref[0], -28), before = weightFilled(known, from);
      const first = known.find(([d]) => d >= from && d < ref[0]);
      if (before != null) tiles.push(statTile(sign(cmTo(ref[1] - before, u)), `${unit} in 4 weeks`));
      else if (first) tiles.push(statTile(sign(cmTo(ref[1] - first[1], u)), `${unit} since ${dayStart(first[0]).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`));
    }
  }
  stats.innerHTML = tiles.join('');
  foot.textContent = items.some(i => i.val != null) ? '' : 'No waist measurements in this window.';
}

// Compact habit strip: no readout/stat rows, the summary lives in the header.
// On 4 weeks the grid is a calendar: whole Monday-to-Sunday weeks around the window (so 4 or 5 rows),
// and every day it shows counts, including the padding.
function renderCreatineCard({ card, cfg, goalOn, days, today, chart, ro, stats }) {
  if (days.length > 7) days = calendarDays(days);
  // A day counts from the first creatine logged, while it had a creatine goal.
  const gs = days.map(goalOn);
  const eff = days.map((d, i) => (trendCreatineStart && d >= trendCreatineStart && gs[i]) ? dayVal(cfg, d) : null);
  drawDotStrip(chart, cfg, days, eff, gs, today);
  const head = card.querySelector('.trend-legend');
  const si = days.indexOf(trendSel);
  const done = eff.map((v, i) => [v, gs[i]]).filter(([v], i) => v !== null && days[i] < today);
  if (si >= 0) head.innerHTML = `${longDayLabel(trendSel)} · ${eff[si] === null ? 'not tracked' : (eff[si] > 0 ? fmtV(cfg, eff[si]) : 'none')} ${openDayLink(trendSel)}`;
  else head.innerHTML = !trendCreatineStart ? 'No creatine logged yet' : [
    done.length ? `<b>${done.filter(([v, g]) => v >= g).length} of ${done.length}</b> days at goal` : '',
    creatineStreak >= 2 ? `<b>${creatineStreak}</b> days in a row` : '',
  ].filter(Boolean).join(' · ');
  ro.innerHTML = ''; stats.innerHTML = '';
}

// Year view of creatine: a grid like GitHub's activity chart, a column per week and a row per weekday
// (Monday first). Amber = at goal, half amber = some, pale = a tracked day missed, blank = not tracked
// (before the first creatine, or nothing logged) or the future. A tap picks a week (cells are too small
// for a day). Tiles: share of tracked days at goal, the current streak (last 52 weeks only) and the window's longest.
function renderCreatineYear({ card, cfg, goalOn, days, weeks, today, chart, ro, stats }) {
  const val = (d, g) => (trendCreatineStart && d >= trendCreatineStart && d <= today && g) ? dayVal(cfg, d) : null;
  const grid = weeks.map(w => [0, 1, 2, 3, 4, 5, 6].map(k => { const d = addDays(w, k), g = goalOn(d); return { d, g, v: val(d, g) }; }));
  drawCreatineGrid(chart, cfg, weeks, grid, today);
  card.querySelector('.trend-legend').textContent = goalLegend(cfg, days);
  const done = grid.flat().filter(c => c.v !== null && c.d < today);
  let longest = 0, run = 0;
  grid.flat().forEach(c => { if (c.d > today) return; run = c.v !== null && c.v >= c.g ? run + 1 : (c.d === today ? run : 0); longest = Math.max(longest, run); });
  stats.innerHTML = !trendCreatineStart ? '' : statTile(done.length ? Math.round(100 * done.filter(c => c.v >= c.g).length / done.length) + '%' : '—', 'days at goal') +
    (trendYear === null ? statTile(String(creatineStreak), 'in a row now') : '') + statTile(String(longest), 'longest run');
  const si = weeks.indexOf(trendSel), pi = si >= 0 ? si : weeks.length - 1;
  const wk = grid[pi].filter(c => c.v !== null && (c.d < today || c.v >= c.g));
  setReadout(ro, !trendCreatineStart ? 'No creatine logged yet'
    : `<b>${weekLabel(weeks[pi], today)}</b> · ${wk.length ? `${wk.filter(c => c.v >= c.g).length} of ${wk.length} days at goal` : 'not tracked'}`, si < 0);
}

// Carbs and fat: stacked bars, no goal.
function renderStackCard({ cfg, days, today, chart, ro, stats }) {
  const parts = days.map(d => (dayVal(cfg, d) === null ? null : cfg.stack.map(([k]) => trendRows.get(d)[k])));
  const items = days.map((d, i) => ({ id: d, val: dayVal(cfg, d), parts: parts[i], live: d === today }));
  drawTrendChart(chart, cfg, items);
  const si = days.indexOf(trendSel), pi = si >= 0 ? si : days.length - 1;
  setReadout(ro, `<b>${dayLabel(days[pi], today)}</b> · ${parts[pi] ? cfg.stack.map(([, , lab], j) => `${lab} ${fmtNum(parts[pi][j])} g`).join(' · ') : 'no entries'}${si >= 0 ? openDayLink(days[pi]) : ''}`, si < 0);
  const done = days.map((d, i) => (parts[i] && d !== today) ? parts[i] : null).filter(Boolean);
  stats.innerHTML = cfg.stack.map(([, , lab], j) => statTile(done.length ? fmtNum(mean(done.map(p => p[j]))) + ' g' : '—', `${lab.toLowerCase()}, avg a day`)).join('');
}

// Goal bar charts (calories, protein, fluids), with the 7-day average line.
function renderGoalCard({ cfg, goalOn, days, today, chart, ro, stats }) {
  const vals = days.map(d => dayVal(cfg, d));
  const gs = days.map(goalOn);
  const div = cfg.div || 1;
  const avgs = days.map(d => {
    const w = [];
    for (let k = 0; k < 7; k++) {
      const dd = addDays(d, -k);
      if (dd === today) continue;
      const v = dayVal(cfg, dd);
      if (v !== null) w.push(v);
    }
    return mean(w);
  });
  const items = days.map((d, i) => ({ id: d, val: vals[i] === null ? null : vals[i] / div, live: d === today, avg: avgs[i] === null ? null : avgs[i] / div,
    goal: gs[i] ? gs[i] / div : null }));
  drawTrendChart(chart, cfg, items);
  const si = days.indexOf(trendSel), pi = si >= 0 ? si : days.length - 1;
  // When the goal changed within the window, the readout says which goal the day had.
  const dayGoal = varies(gs) ? ` · ${goalWord(cfg, gs[pi])}` : '';
  setReadout(ro, `<b>${dayLabel(days[pi], today)}</b> · ${vals[pi] === null ? 'no entries' : fmtV(cfg, vals[pi]) + (days[pi] === today ? ' so far' : '')}${dayGoal}${si >= 0 ? openDayLink(days[pi]) : ''}`, si < 0);
  const done = vals.map((v, i) => i).filter(i => vals[i] !== null && days[i] !== today);
  const avg = mean(done.map(i => vals[i]));
  // Days at goal: only days that had a goal count, each against its own.
  const withGoal = done.filter(i => gs[i]);
  const ok = withGoal.filter(i => goalMet(cfg, vals[i], gs[i])).length;
  stats.innerHTML = statTile(avg === null ? '—' : fmtV(cfg, avg), 'avg a day') +
    (gs.some(Boolean) ? statTile(withGoal.length ? ok + ' of ' + withGoal.length : '—', cfg.tile) : '');
}

const goalMet = (cfg, v, g) => cfg.dir === 'ceil' ? v <= g : v >= g;

// Year view of a goal chart: one bar per week, the average a day over its logged days (today left out).
// A week with fewer than THIN_WEEK_DAYS logged days is pale; the current week is a dashed outline.
// A week is judged against the average goal over its logged days (goal history); each day against its own.
// Each Year week's tracked days before today: { logged (dates), vals (dayVal of each), m (days before today),
// avg, live (the current week), thin (finished, under THIN_WEEK_DAYS logged) }.
function yearWeekStats(cfg, weeks, today) {
  return weeks.map(w => {
    const logged = [], vals = [];
    let m = 0;
    for (let k = 0; k < 7; k++) {
      const d = addDays(w, k);
      if (d >= today) break;
      m++;
      const v = dayVal(cfg, d);
      if (v !== null) { logged.push(d); vals.push(v); }
    }
    const live = addDays(w, 6) >= today;
    return { logged, vals, m, avg: mean(vals), live, thin: !live && vals.length < THIN_WEEK_DAYS };
  });
}
const thinFoot = items => items.some(i => i.thin && i.val !== null) ? `Pale: fewer than ${THIN_WEEK_DAYS} days logged that week.` : '';

function renderGoalYear({ cfg, goalOn, weeks, today, chart, ro, stats, foot }) {
  const div = cfg.div || 1;
  const ws = yearWeekStats(cfg, weeks, today);
  // Each week's goal: the mean over its logged days that had one, else the goal on its last day so far.
  const wg = ws.map((s, i) => s.logged.length ? mean(s.logged.map(goalOn).filter(Boolean)) : goalOn([addDays(weeks[i], 6), today].sort()[0]));
  const items = weeks.map((w, i) => ({ id: w, val: ws[i].avg === null ? null : ws[i].avg / div, live: ws[i].live, thin: ws[i].thin,
    goal: wg[i] ? wg[i] / div : null }));
  drawTrendChart(chart, { ...cfg, avg: false }, items);
  // Each logged day as [value, its goal], for the days that had a goal.
  const judged = s => s.logged.map((d, j) => [s.vals[j], goalOn(d)]).filter(([, g]) => g);
  const metCount = s => judged(s).filter(([v, g]) => goalMet(cfg, v, g)).length;
  const si = weeks.indexOf(trendSel), pi = si >= 0 ? si : weeks.length - 1;
  const s = ws[pi], n = s.vals.length;
  const what = n ? [`${fmtV(cfg, s.avg)} a day`, `${n}/${s.m} logged`, wg[pi] ? `${metCount(s)} ${cfg.tile.split(' ').slice(1).join(' ')}` : '']
    .filter(Boolean).join(' · ') : s.m ? 'no entries' : 'no full days yet';
  setReadout(ro, `<b>${weekLabel(weeks[pi], today)}</b> · ${what}`, si < 0);
  const all = ws.flatMap(s => s.vals), avg = mean(all);
  const nJudged = ws.reduce((a, s) => a + judged(s).length, 0), nMet = ws.reduce((a, s) => a + metCount(s), 0);
  const since = trendFirstDate && trendFirstDate > weeks[0] ? ` since ${monthYear(trendFirstDate)}` : '';
  stats.innerHTML = statTile(avg === null ? '—' : fmtV(cfg, avg), 'avg a day' + since) +
    (wg.some(Boolean) ? statTile(nJudged ? Math.round(100 * nMet / nJudged) + '%' : '—', cfg.tile) : '');
  foot.textContent = thinFoot(items);
}

// Year view of carbs and fat: stacked weekly averages a day over the logged days, pale when thinly logged.
function renderStackYear({ cfg, weeks, today, chart, ro, stats, foot }) {
  const ws = yearWeekStats(cfg, weeks, today);
  const partsOf = s => s.logged.length ? cfg.stack.map(([k]) => mean(s.logged.map(d => trendRows.get(d)[k]))) : null;
  const items = weeks.map((w, i) => ({ id: w, val: ws[i].avg, parts: partsOf(ws[i]), live: ws[i].live, thin: ws[i].thin }));
  drawTrendChart(chart, cfg, items);
  const si = weeks.indexOf(trendSel), pi = si >= 0 ? si : weeks.length - 1, it = items[pi], s = ws[pi];
  const what = it.parts ? cfg.stack.map(([, , lab], j) => `${lab} ${fmtNum(it.parts[j])} g`).join(' · ') + ` a day · ${s.vals.length}/${s.m} logged`
    : s.m ? 'no entries' : 'no full days yet';
  setReadout(ro, `<b>${weekLabel(weeks[pi], today)}</b> · ${what}`, si < 0);
  const days = ws.flatMap(s => s.logged);
  stats.innerHTML = cfg.stack.map(([k, , lab]) => statTile(days.length ? fmtNum(mean(days.map(d => trendRows.get(d)[k]))) + ' g' : '—', `${lab.toLowerCase()}, avg a day`)).join('');
  foot.textContent = thinFoot(items);
}

const TREND_RENDERERS = {
  goalYear: renderGoalYear, alcYear: renderAlcoholYear, stackYear: renderStackYear, dotsYear: renderCreatineYear,
  alcDay: renderAlcoholByDay, alcCal: renderAlcoholCalendar, weight: renderWeightCard, waist: renderWaistCard,
  dots: renderCreatineCard, stack: renderStackCard, goal: renderGoalCard,
};

// "Mo".."Su", or "Today".
function dayAbbr(date, isToday) {
  return isToday ? 'Today' : ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'][dayStart(date).getDay()];
}

// Round an axis step up to 1, 2, 2.5, 5 or 10 times a power of ten.
function niceStep(raw) {
  const mag = 10 ** Math.floor(Math.log10(raw)), f = raw / mag;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * mag;
}

// Labels under a by-day chart, so every chart on the page lines up by day: weekday names for a
// week; for longer windows a dot per day with the first and last dates. `dotY` is the dots' centre.
function chartDayAxis(items, cx, sel, H, dotY) {
  const n = items.length;
  let g = '';
  if (n > 31) return monthAxis(items, cx, sel, H, dotY);
  if (n <= 7) {
    items.forEach((it, i) => {
      const strong = it.live || it.id === sel;
      g += `<text class="t-ax${strong ? ' strong' : ''}" x="${cx(i)}" y="${H - 9}" text-anchor="middle">${dayAbbr(it.id, it.live)}</text>`;
    });
  } else {
    items.forEach((it, i) => {
      const s = it.id === sel;
      g += `<circle cx="${cx(i)}" cy="${dotY}" r="${s ? 3.5 : 2}" fill="${s ? 'var(--text)' : 'var(--text-dim)'}"/>`;
    });
    g += `<text class="t-ax" x="${cx(0)}" y="${H - 3}" text-anchor="middle">${fmtMD(items[0].id)}</text>`;
    g += `<text class="t-ax" x="${cx(n - 1)}" y="${H - 3}" text-anchor="middle">${fmtMD(items[n - 1].id)}</text>`;
  }
  return g;
}

// Year view axis: a month label where each month starts (the first item in it, a day or a week's Monday),
// as initials when they would not fit (and none so close to the right edge that it would be cut off),
// and a dot under the selected item.
function monthAxis(items, cx, sel, H, dotY) {
  const short = (cx(items.length - 1) - cx(0)) / 12 < 24;
  let g = '', prev = null;
  items.forEach((it, i) => {
    const mo = Number(it.id.slice(5, 7)), da = Number(it.id.slice(8));
    if (mo !== prev && (prev !== null || da <= 7) && cx(i) + (short ? 8 : 22) <= cx(items.length - 1) + 4) {
      const name = dayStart(it.id).toLocaleDateString(undefined, { month: 'short' });
      g += `<text class="t-ax" x="${cx(i)}" y="${H - 3}">${short ? name[0] : name}</text>`;
    }
    prev = mo;
    if (it.id === sel) g += `<circle cx="${cx(i)}" cy="${dotY}" r="3.5" fill="var(--text)"/>`;
  });
  return g;
}

// The dashed goal line across a chart: one straight line when the goal is the same throughout, else a step
// across each item's slot, broken where the goal was off. gl: each item's goal (display units) or null.
function goalLineSvg(gl, x0, x1, slot, y) {
  if (!varies(gl)) return gl[0] ? `<line class="tg-line" x1="${x0}" x2="${x1}" y1="${y(gl[0])}" y2="${y(gl[0])}"/>` : '';
  let d = '';
  gl.forEach((v, i) => {
    if (!v) return;
    const a = x0 + slot * i, prev = i > 0 ? gl[i - 1] : null;
    if (prev !== v) d += `${prev ? 'L' : 'M'}${a},${y(v)}`;
    d += `L${a + slot},${y(v)}`;
  });
  return d ? `<path class="tg-line" d="${d}"/>` : '';
}

// items: [{ id, val (display units or null), parts?, live?, avg?, thin?, goal? (display units, that item's goal) }].
function drawTrendChart(el, cfg, items) {
  const alc = cfg.key === 'alcohol';
  const W = Math.max(240, el.clientWidth || 320), H = 180;
  const m = { l: 34, r: 6, t: 10, b: 30 };
  const pw = W - m.l - m.r, ph = H - m.t - m.b;
  const n = items.length, slot = pw / n, bw = n > 31 ? Math.max(2, slot * 0.7) : Math.min(26, slot * 0.6);
  const sel = trendSel;

  const gl = items.map(i => i.goal || null);
  const top = Math.max(...gl.map(v => v || 0), ...items.map(i => i.val || 0), ...items.map(i => i.avg || 0), alc ? 3 : 1e-6);
  const step = niceStep(top / 4);
  const yMax = Math.ceil(top * 1.05 / step) * step;
  const y = v => m.t + ph * (1 - v / yMax);
  const cx = i => m.l + slot * i + slot / 2;

  let g = '';
  for (let v = 0; v <= yMax + step / 1000; v += step) {
    g += `<line class="t-grid" x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}"/>`;
    g += `<text class="t-ax" x="${m.l - 6}" y="${y(v) + 3.5}" text-anchor="end">${fmtAxis(v)}</text>`;
  }

  items.forEach((it, i) => {
    if (it.val === null) return;
    const x = cx(i) - bw / 2, rx = Math.min(5, bw / 2), isSel = it.id === sel;
    if (alc && it.val === 0) return;
    const h = Math.max(2, ph * it.val / yMax);
    if (cfg.stack) {
      const tot = it.parts.reduce((a, b) => a + b, 0) || 1;
      let yy = y(0);
      it.parts.forEach((pv, j) => {
        const ph2 = h * pv / tot;
        yy -= ph2;
        g += `<rect class="${cfg.stack[j][1]}" opacity="${it.live ? 0.45 : it.thin ? 0.35 : 1}" x="${x}" y="${yy}" width="${bw}" height="${Math.max(0, ph2)}" rx="2"/>`;
      });
      if (isSel) g += `<rect class="tb-selring" x="${x}" y="${y(it.val)}" width="${bw}" height="${h}" rx="2"/>`;
      return;
    }
    if (alc) {
      g += `<rect class="${it.live ? 'tb-alc-live' : 'tb-alc'}${it.thin ? ' tb-thin' : ''}${isSel ? ' tb-sel' : ''}" x="${x}" y="${y(it.val)}" width="${bw}" height="${h}" rx="${rx}"/>`;
      return;
    }
    // Amber = counts toward / met; crimson = over the limit; grey = short of a floor goal.
    // Today is unfinished: a dashed outline, unless it is already over (or already met).
    const goal = gl[i];
    let cls;
    if (cfg.dir === 'ceil' && goal && it.val > goal) cls = 'tb-over';
    else if (it.live) cls = (goal && cfg.dir !== 'ceil' && it.val >= goal) ? 'tb-good' : 'tb-live';
    else if (cfg.dir === 'ceil' || (goal && it.val >= goal)) cls = 'tb-good';
    else cls = 'tb-miss';
    g += `<rect class="${cls}${it.thin ? ' tb-thin' : ''}${isSel ? ' tb-sel' : ''}" x="${x}" y="${y(it.val)}" width="${bw}" height="${h}" rx="${rx}"/>`;
    // A dark cap marks the value on amber and "short" bars, so the mark passes contrast (amber is 2:1 on paper).
    // A pale (thinly logged) week has none: it should stay quiet.
    if (!it.thin && (cls === 'tb-miss' || cls === 'tb-good')) g += `<rect class="tb-cap" x="${x}" y="${y(it.val)}" width="${bw}" height="${Math.min(3, h)}" rx="1.5"/>`;
  });

  g += goalLineSvg(gl, m.l, W - m.r, slot, y);

  const pts = items.map((it, i) => it.avg == null ? null : `${cx(i)},${y(it.avg)}`).filter(Boolean);
  if (cfg.avg && pts.length > 1) g += `<polyline class="ta-line" points="${pts.join(' ')}"/>`;

  g += chartDayAxis(items, cx, sel, H, m.t + ph + 12);

  items.forEach((it, i) => {
    g += `<rect class="tb-hit" data-date="${it.id}" x="${m.l + slot * i}" y="0" width="${slot}" height="${H}"/>`;
  });
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${cfg.title}">${g}</svg>`;
}

// Weight (and waist, with no goal): its own scale (not from zero) so small changes show. Dots are weigh-ins, the line is the
// 7-day average, and the goal (each item's, from the goal history) is a dashed line where it is near
// enough to fit without flattening the data.
function drawWeightChart(el, cfg, items, unit) {
  const W = Math.max(240, el.clientWidth || 320), H = 170;
  const m = { l: 34, r: 6, t: 10, b: 30 };
  const pw = W - m.l - m.r, ph = H - m.t - m.b;
  const n = items.length, slot = pw / n;
  const vals = items.flatMap(i => [i.val, i.avg]).filter(v => v != null);
  if (!vals.length) { el.innerHTML = ''; return; }
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const minSpan = unit === 'kg' || unit === 'in' ? 1 : 2;
  const spanData = Math.max(hi - lo, minSpan);
  const gl = items.map(i => i.goal != null && i.goal >= lo - spanData * 1.5 && i.goal <= hi + spanData * 1.5 ? i.goal : null);
  gl.forEach(v => { if (v != null) { lo = Math.min(lo, v); hi = Math.max(hi, v); } });
  const span = Math.max(hi - lo, minSpan);
  const step = niceStep(span / 3);
  const yMin = Math.floor((lo - span * 0.1) / step) * step, yMax = Math.ceil((hi + span * 0.1) / step) * step;
  const y = v => m.t + ph * (1 - (v - yMin) / (yMax - yMin));
  const cx = i => m.l + slot * i + slot / 2;
  let g = '';
  for (let v = yMin; v <= yMax + step / 1000; v += step) {
    g += `<line class="t-grid" x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}"/>`;
    g += `<text class="t-ax" x="${m.l - 6}" y="${y(v) + 3.5}" text-anchor="end">${+v.toFixed(1)}</text>`;
  }
  g += goalLineSvg(gl, m.l, W - m.r, slot, y);
  // Average line, broken where there is no average.
  let seg = [];
  const flush = () => { if (seg.length > 1) g += `<polyline class="tw-line" points="${seg.join(' ')}"/>`; seg = []; };
  items.forEach((it, i) => { if (it.avg == null) flush(); else seg.push(`${cx(i)},${y(it.avg)}`); });
  flush();
  const r = n > 7 ? 3.5 : 5;
  items.forEach((it, i) => {
    if (it.val == null) return;
    g += `<circle class="tw-dot" cx="${cx(i)}" cy="${y(it.val)}" r="${r}"/>`;
    if (it.id === trendSel) g += `<circle class="tb-selring" cx="${cx(i)}" cy="${y(it.val)}" r="${r + 3.5}"/>`;
  });
  g += chartDayAxis(items, cx, trendSel, H, m.t + ph + 12);
  items.forEach((it, i) => { g += `<rect class="tb-hit" data-date="${it.id}" x="${m.l + slot * i}" y="0" width="${slot}" height="${H}"/>`; });
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${cfg.title} in ${unit}">${g}</svg>`;
}

// Creatine dots, one per day: amber = taken, half amber = some, hollow ring = missed, dashed ring =
// today still to do, tiny dot = not tracked, nothing = future. 7 days: one row with weekday letters. 4 weeks: a calendar
// grid, one row per Monday-to-Sunday week (each column is one weekday, each row labelled with its Monday), so weekly
// patterns show.
function drawDotStrip(el, cfg, days, vals, goals, today) {
  const W = Math.max(240, el.clientWidth || 320), n = days.length, grid = n > 7;
  const labW = grid ? 40 : 6, r = 6, slot = (W - labW - r) / 7;
  const head = grid ? 18 : 0, rowH = grid ? 34 : 34, rows = Math.ceil(n / 7);
  const H = grid ? head + rows * rowH : 48;
  const rad = Math.min(11, slot * 0.36);
  let g = '';
  const dot = (i, x, y) => {
    const d = days[i], v = vals[i], live = d === today, sel = d === trendSel;
    let s = '';
    if (v === null) s = `<circle cx="${x}" cy="${y}" r="2" fill="var(--text-dim)"/>`;
    else if (v >= goals[i]) s = `<circle cx="${x}" cy="${y}" r="${rad}" fill="var(--creatine)"/>`;
    else if (v > 0) s = `<circle cx="${x}" cy="${y}" r="${rad}" fill="var(--creatine)" opacity="0.5"/>`;
    else if (live) s = `<circle cx="${x}" cy="${y}" r="${rad - 1}" fill="none" stroke="var(--text-dim)" stroke-width="1.5" stroke-dasharray="3 3"/>`;
    else s = `<circle cx="${x}" cy="${y}" r="${rad - 1}" fill="none" stroke="var(--bar-light)" stroke-width="2"/>`;
    if (sel) s += `<circle cx="${x}" cy="${y}" r="${rad + 3}" fill="none" stroke="var(--text)" stroke-width="1.5"/>`;
    return s;
  };
  const cx = c => labW + slot * c + slot / 2;
  if (!grid) {
    days.forEach((d, i) => {
      g += dot(i, cx(i), 14);
      g += `<text class="t-ax${d === today || d === trendSel ? ' strong' : ''}" x="${cx(i)}" y="${H - 3}" text-anchor="middle">${dayAbbr(d, d === today)}</text>`;
      g += `<rect class="tb-hit" data-date="${d}" x="${labW + slot * i}" y="0" width="${slot}" height="${H}"/>`;
    });
  } else {
    for (let c = 0; c < 7; c++) g += `<text class="t-ax" x="${cx(c)}" y="11" text-anchor="middle">${dayAbbr(days[c], false)}</text>`;
    for (let row = 0; row < rows; row++) {
      const y = head + row * rowH + rowH / 2;
      g += `<text class="t-ax" x="0" y="${y + 4}">${fmtMD(days[row * 7])}</text>`;
      for (let c = 0; c < 7 && row * 7 + c < n; c++) {
        const i = row * 7 + c;
        if (days[i] > today) continue;
        g += dot(i, cx(c), y);
        g += `<rect class="tb-hit" data-date="${days[i]}" x="${labW + slot * c}" y="${head + row * rowH}" width="${slot}" height="${rowH}"/>`;
      }
    }
  }
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${cfg.title}">${g}</svg>`;
}

// Creatine on the Year view: weeks as columns, Monday-first weekdays as rows, M / W / F labels on the left,
// month labels under, and a ring round the selected week.
function drawCreatineGrid(el, cfg, weeks, grid, today) {
  const W = Math.max(240, el.clientWidth || 320), labW = 14, n = weeks.length;
  const slot = (W - labW) / n, cell = Math.max(2, slot - 1), top = 2, H = top + slot * 7 + 18;
  const cx = i => labW + slot * i + slot / 2;
  let g = '';
  ['M', 'W', 'F'].forEach((l, j) => { g += `<text class="t-ax" x="0" y="${top + slot * (j * 2) + slot / 2 + 3.5}">${l}</text>`; });
  grid.forEach((col, i) => col.forEach((c, k) => {
    if (c.v === null) return;
    const x = labW + slot * i, y = top + slot * k;
    const fill = c.v >= c.g ? 'fill="var(--creatine)"' : c.v > 0 ? 'fill="var(--creatine)" opacity="0.5"' : c.d === today ? '' : 'fill="var(--miss)"';
    if (fill) g += `<rect x="${x}" y="${y}" width="${cell}" height="${cell}" rx="1" ${fill}/>`;
  }));
  const si = weeks.indexOf(trendSel);
  if (si >= 0) g += `<rect class="tb-selring" x="${labW + slot * si - 1}" y="${top - 1}" width="${cell + 2}" height="${slot * 7 + 1}" rx="2"/>`;
  g += monthAxis(weeks.map(id => ({ id })), cx, null, H, 0);
  weeks.forEach((w, i) => { g += `<rect class="tb-hit" data-date="${w}" x="${labW + slot * i}" y="0" width="${slot}" height="${H}"/>`; });
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${cfg.title}">${g}</svg>`;
}

// Alcohol calendar: one row per Monday-to-Sunday week, a column per weekday, then the week's total.
// A drink day is a filled circle with the number in it, a dry logged day a pale ring, a day with nothing
// logged a tiny dot (as on the creatine calendar), today with no drinks yet a dashed ring, the future nothing.
function drawAlcoholCalendar(el, cfg, days, vals, weeks, today) {
  const W = Math.max(240, el.clientWidth || 320);
  const labW = 40, totW = 48, head = 18, rowH = 34, rows = weeks.length;
  const slot = (W - labW - totW) / 7, H = head + rows * rowH, rad = Math.min(12, slot * 0.38);
  const cx = c => labW + slot * c + slot / 2, tx = W - 4;
  let g = '';
  for (let c = 0; c < 7; c++) g += `<text class="t-ax" x="${cx(c)}" y="11" text-anchor="middle">${dayAbbr(days[c], false)}</text>`;
  g += `<text class="t-ax" x="${tx}" y="11" text-anchor="end">week</text>`;
  weeks.forEach((wk, row) => {
    const top = head + row * rowH, y = top + rowH / 2;
    g += `<text class="t-ax" x="0" y="${y + 4}">${fmtMD(wk.id)}</text>`;
    for (let c = 0; c < 7; c++) {
      const i = row * 7 + c, d = days[i], v = vals[i], x = cx(c);
      if (d > today) continue;
      if (v === null) g += `<circle cx="${x}" cy="${y}" r="2" fill="var(--text-dim)"/>`;
      else if (v > 0) g += `<circle class="tb-alc" cx="${x}" cy="${y}" r="${rad}"/><text class="t-alc-n" x="${x}" y="${y + 4}" text-anchor="middle">${+v.toFixed(1)}</text>`;
      else if (d === today) g += `<circle cx="${x}" cy="${y}" r="${rad - 1}" fill="none" stroke="var(--text-dim)" stroke-width="1.5" stroke-dasharray="3 3"/>`;
      else g += `<circle cx="${x}" cy="${y}" r="${rad - 1}" fill="none" stroke="var(--border)" stroke-width="2"/>`;
      if (d === trendSel) g += `<circle cx="${x}" cy="${y}" r="${rad + 3}" fill="none" stroke="var(--text)" stroke-width="1.5"/>`;
      g += `<rect class="tb-hit" data-date="${d}" x="${labW + slot * c}" y="${top}" width="${slot}" height="${rowH}"/>`;
    }
    const t = wk.val !== null ? String(+wk.val.toFixed(1)) + (wk.part ? '*' : '') : (wk.live ? '' : '—');
    const cls = 't-wk' + (wk.val === null || wk.live ? ' dim' : '') + (wk.id === trendSelWk ? ' sel' : '');
    g += `<text class="${cls}" x="${tx}" y="${y + 4}" text-anchor="end">${t}</text>`;
    g += `<rect class="tb-hit" data-wk="${wk.id}" x="${W - totW}" y="${top}" width="${totW}" height="${rowH}"/>`;
  });
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${cfg.title}">${g}</svg>`;
}

$('trendCards').addEventListener('click', ev => {
  const wEdit = ev.target.closest('[data-weight]');
  if (wEdit) { openWeight(wEdit.dataset.weight); return; }
  const open = ev.target.closest('[data-open]');
  if (open) {
    currentDate = open.dataset.open;
    switchView('today');
    refreshDateUI();
    return;
  }
  const hit = ev.target.closest('.tb-hit');
  if (!hit) return;
  if (hit.dataset.wk) { trendSelWk = trendSelWk === hit.dataset.wk ? null : hit.dataset.wk; trendSel = null; }
  else { trendSel = trendSel === hit.dataset.date ? null : hit.dataset.date; trendSelWk = null; }
  refillTrendCards();
});
// Desktop hover: pointing at a bar, dot or week previews it in that card (readout and outline) as a tap
// would; leaving the card puts back the pinned selection. Phones have only taps.
const trendCanHover = matchMedia('(hover: hover) and (pointer: fine)');
function previewTrendCard(card, date, wk) {
  const key = `${date}|${wk}`;
  if (card.dataset.hover === key) return;
  card.dataset.hover = key;
  const pinned = [trendSel, trendSelWk];
  if (date || wk) { trendSel = date; trendSelWk = wk; }
  renderTrendCard(card);
  [trendSel, trendSelWk] = pinned;
}
$('trendCards').addEventListener('mouseover', ev => {
  if (!trendCanHover.matches) return;
  const hit = ev.target.closest('.tb-hit'), card = ev.target.closest('.trend-card');
  if (hit && card) previewTrendCard(card, hit.dataset.date || null, hit.dataset.wk || null);
});
$('trendCards').addEventListener('mouseout', ev => {
  const card = ev.target.closest('.trend-card');
  if (card && card.dataset.hover && !card.contains(ev.relatedTarget)) { previewTrendCard(card, null, null); delete card.dataset.hover; }
});
document.querySelectorAll('#trendSeg button').forEach(b => b.addEventListener('click', () => {
  trendDays = b.dataset.days === 'year' ? 'year' : Number(b.dataset.days);
  trendYear = null;
  setSeg('trendSeg', x => x === b);
  trendSel = null; trendSelWk = null;
  loadTrends();
}));
$('trendPrev').addEventListener('click', () => {
  if (isYear()) trendYear = (trendYear ?? thisYear()) - 1;
  else trendEnd = addDays(trendWindow()[trendDays - 1], -trendDays);
  trendSel = null; trendSelWk = null;
  loadTrends();
});
$('trendNext').addEventListener('click', () => {
  if (isYear()) trendYear = trendYear !== null && trendYear + 1 < thisYear() ? trendYear + 1 : null;
  else {
    const next = addDays(trendWindow()[trendDays - 1], trendDays);
    trendEnd = next > todayStr() ? todayStr() : next;
  }
  trendSel = null; trendSelWk = null;
  loadTrends();
});
let trendResizeTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(trendResizeTimer);
  trendResizeTimer = setTimeout(() => {
    if (trendsVisible()) refillTrendCards();
  }, 150);
});
