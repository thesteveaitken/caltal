// Smoke test driven by scripts/smoke_test.py. It is injected into a copy of the app, runs one
// guest-mode session (nothing is written to Supabase; only the standard foods are read) and
// leaves what it saw in <pre id="__out"> as JSON. Ids and clock times are masked so two runs compare.
(async () => {
  const out = { errors: [], steps: {} };
  window.addEventListener('error', e => out.errors.push(String(e.message)));
  window.addEventListener('unhandledrejection', e => out.errors.push('rej: ' + String(e.reason && e.reason.message || e.reason)));
  const origErr = console.error; console.error = (...a) => { out.errors.push('console: ' + a.map(x => x && x.message || String(x)).join(' ')); origErr(...a); };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const until = async (f, label) => { for (let i = 0; i < 100; i++) { if (f()) return; await sleep(100); } out.errors.push('timeout: ' + label); };
  const q = s => document.querySelector(s);
  const clean = h => h.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, 'ID').replace(/\d+:\d\d[ap]/g, 'TIME');
  const snap = name => { out.steps[name] = clean(['entryList', 'goalGrid', 'totalCal', 'calLeft', 'quickGrid', 'tally'].map(id => document.getElementById(id).innerHTML).join('\n||')); };
  const set = (id, v) => { const el = document.getElementById(id); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
  const nEntries = () => document.querySelectorAll('#entryList .entry').length;
  try {
    await until(() => document.querySelectorAll('#foodList .food-item').length > 5, 'foods');
    out.steps.foodCount = document.querySelectorAll('#foodList .food-item').length;
    out.steps.first5 = [...document.querySelectorAll('#foodList .food-item')].slice(0, 5).map(e => e.textContent.replace(/\s+/g, ' ').trim());
    await until(() => q('#quickGrid .quick-btn[data-food]'), 'quick');
    q('#quickGrid .quick-btn[data-food]').click();
    await until(() => nEntries() === 1, 'quick logged');
    q('#quickGrid .quick-btn[data-food]').click();
    await until(() => document.querySelector('#entryList .group-head'), 'grouped');
    snap('afterQuick');
    // log sheet: second food, 2.5 servings
    document.querySelectorAll('#foodList .food-item')[7].click();
    await sleep(50);
    for (let i = 0; i < 3; i++) q('#qtyPlus').click();
    q('#timeMinus').click();
    out.steps.logSheet = [q('#logSheetTitle').textContent, q('#logSheetSub').textContent, q('#qtyValue').textContent, q('#prevCal').textContent, q('#prevMacros').textContent, q('#logAfter').textContent, q('#logSheetOverlay').className];
    q('#confirmLog').click();
    await until(() => nEntries() === 2 && !q('#logSheetOverlay').classList.contains('open'), 'logged');
    // new food, save and log
    q('#addNewFoodLink').click();
    set('newFoodName', 'Test bar 50g'); set('newFoodCal', '210'); set('newFoodP', '12'); set('newFoodC', '20'); set('newFoodF', '9');
    q('#moreToggle').click(); set('newFoodFluid', '100'); set('newFoodCr', '5');
    q('#saveNewFood').click();
    await until(() => nEntries() === 3, 'food saved+logged');
    // phone search screen: New food / One-off sit between the search box and the list; One-off takes the search text
    q('#searchInput').focus();
    set('searchInput', 'birthday cake');
    await sleep(50);
    const top = sel => Math.round(q(sel).getBoundingClientRect().top);
    out.steps.addingRow = [document.body.classList.contains('adding') ? 'adding' : 'not adding',
      top('#searchInput') < top('#addNewFoodLink') && top('#addNewFoodLink') < top('#foodList') ? 'row under search' : 'row elsewhere',
      getComputedStyle(q('#addNewFoodLink')).borderTopStyle];
    q('#logOneOffLink').click();
    out.steps.addingRow.push(q('#oneOffName').value);
    q('#closeOneOff').click();
    q('#addCancel').click();
    await sleep(50);
    // one-off
    q('#logOneOffLink').click();
    set('oneOffName', 'Cake'); set('oneOffCal', '300'); set('oneOffF', '15');
    q('#saveOneOff').click();
    await until(() => nEntries() === 4, 'one-off');
    snap('afterLogs');
    // edit an entry
    [...document.querySelectorAll('#entryList .entry[data-id]')].pop().click();
    await sleep(50);
    out.steps.editSheet = [q('#logSheetTitle').textContent, q('#logSheetSub').textContent, q('#qtyValue').textContent, q('#prevMacros').textContent, q('#logTime').value ? 'has time' : 'no time', getComputedStyle(q('#removeEntry')).display === 'none' ? 'hidden' : 'shown'];
    q('#qtyPlus').click(); q('#confirmLog').click();
    await sleep(600);
    // log again on the Test bar
    const again = [...document.querySelectorAll('#entryList .entry-again')].find(b => b.getAttribute('aria-label').includes('Test bar'));
    again.click();
    await until(() => document.querySelectorAll('#entryList .group-head').length === 2, 'log again');
    // remove + undo
    [...document.querySelectorAll('#entryList .entry[data-id]')].pop().click(); await sleep(50);
    q('#removeEntry').click();
    await until(() => q('#toast button'), 'undo toast');
    out.steps.toast = q('#toast').textContent;
    q('#toast button').click();
    await sleep(600);
    snap('afterEdit');
    // goals: helper + save
    q('#menuGoals').click(); await sleep(300);
    q('#helperToggle').click();
    q('#helperUnits [data-units="metric"]').click();
    set('hYear', '1990'); set('hCm', '180'); set('hWt', '80');
    q('input[name="hSex"][value="male"]').click(); q('input[name="hActivity"][value="light"]').click(); q('input[name="hAim"][value="lose_slow"]').click();
    out.steps.helper = [q('#hAim_lose_slow_note').textContent, q('#helperUnits').innerHTML, q('#hWtLabel').textContent];
    q('#helperFill').click(); await sleep(300);
    q('#goalOn_creatine_g').click();
    out.steps.goalVals = ['calories', 'protein', 'fluid_ml', 'creatine_g', 'weight'].map(k => document.getElementById('goalVal_' + k).value);
    q('#saveGoals').click();
    await until(() => !q('#goalsOverlay').classList.contains('open'), 'goals saved');
    // weight
    q('#menuWeight').click(); await sleep(400);
    out.steps.weightSheet = [q('#weightSub').textContent, q('#weightUnits').innerHTML, q('#weightGoalUnit').textContent];
    set('weightVal', '81.5'); q('#weightGoalOn').click();
    set('weightGoalVal', '78'); q('#saveWeight').click();
    await until(() => !q('#weightOverlay').classList.contains('open'), 'weight saved');
    await sleep(600);
    snap('afterGoals');
    // summary focus: Protein leads the hero and tally, the list sorts by it (most first, zeros last);
    // it stays across days, Fluids swaps straight to fluids, Calories and Escape go back
    const tapFocus = f => { const b = q(`#goalGrid [data-focus="${f}"]`); if (b) b.click(); }; // HEAD before this feature has none
    const focusBits = () => [(q('#heroLabel') || {}).textContent, q('#hero').className, q('#calGoal').textContent, q('#calLeftLabel').textContent, q('#entryList').className];
    tapFocus('protein'); await sleep(100);
    snap('focusProtein');
    q('#prevDay').click(); await sleep(400);
    const focusYesterday = [...focusBits(), clean(q('#entryList').innerHTML)];
    q('#nextDay').click(); await sleep(400);
    tapFocus('fluid'); await sleep(100);
    snap('focusFluid');
    tapFocus('cal'); await sleep(100);
    const focusBack = focusBits();
    tapFocus('protein'); await sleep(100);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await sleep(100);
    const focusEsc = focusBits();
    out.steps.focusNav = [focusYesterday, focusBack, focusEsc];
    // previous day and back
    q('#prevDay').click(); await sleep(400);
    out.steps.yesterday = [q('#dateLabel').textContent, clean(q('#entryList').innerHTML), clean(q('#goalGrid').innerHTML)];
    q('#nextDay').click(); await sleep(400);
    tapFocus('protein'); await sleep(100); // left on: opening Trends resets it
    // trends
    q('#tabTrends').click();
    await until(() => document.querySelectorAll('#trendCards svg').length >= 5, 'trends');
    await sleep(500);
    document.querySelector('#trendCards .tb-hit').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    out.steps.trends7 = [q('#trendRange').textContent, q('#trendSeg').innerHTML, clean(q('#trendCards').innerHTML)];
    q('#trendSeg [data-days="28"]').click(); await sleep(800);
    out.steps.trends28 = [q('#trendRange').textContent, q('#trendSeg').innerHTML, clean(q('#trendCards').innerHTML)];
    q('#trendPrev').click(); await sleep(800);
    out.steps.trendsPrev = [q('#trendRange').textContent, clean(q('#trendCards').innerHTML)];
    // goal weight row, shared by the Weight and Goals sheets: range and blank messages, kg rounding,
    // and an unchanged box keeping the stored value
    const goalKg = () => (JSON.parse(localStorage.getItem('caltal_guest_v1')).goals[0] || {}).weight_kg;
    const toastAfter = async () => { await sleep(100); return q('#toast').textContent; };
    q('#menuWeight').click(); await sleep(400);
    q('#weightUnits [data-units="us"]').click();
    const shownW = q('#weightVal').value; // put back after the range check, so the weigh-in stays as it was
    set('weightVal', '999'); q('#saveWeight').click();
    const weightRange = await toastAfter();
    set('weightVal', shownW); set('weightGoalVal', '5000'); q('#saveWeight').click();
    const goalRangeW = await toastAfter();
    set('weightGoalVal', '170.3'); q('#saveWeight').click();
    await until(() => !q('#weightOverlay').classList.contains('open'), 'weight goal saved');
    const kgW = goalKg();
    q('#menuGoals').click(); await sleep(400);
    const shownG = [q('#goalVal_weight').value, q('#goalUnit_weight').textContent, q('#goalVal_weight').getAttribute('aria-label')];
    set('goalVal_weight', '5000'); q('#saveGoals').click();
    const goalRangeG = await toastAfter();
    set('goalVal_weight', ''); q('#saveGoals').click();
    const goalBlankG = await toastAfter();
    set('goalVal_weight', '170.37'); q('#saveGoals').click();
    await until(() => !q('#goalsOverlay').classList.contains('open'), 'goals weight saved');
    const kgG = goalKg();
    q('#menuGoals').click(); await sleep(400); q('#saveGoals').click();
    await until(() => !q('#goalsOverlay').classList.contains('open'), 'goals saved unchanged');
    out.steps.goalWeight = [weightRange, goalRangeW, kgW, shownG, goalRangeG, goalBlankG, kgG, goalKg()];
    out.steps.store = clean(localStorage.getItem('caltal_guest_v1') || '').replace(/"\d{4}-\d\d-\d\dT[\d:.]+Z"/g, '"TS"');
    // alcohol on past days (after `store`, so it leaves earlier steps alone): the alcohol card in both views
    const past = [1, 2, 4, 5, 8, 12, 15, 19, 26, 33, 40, 47, 54, 61].map((k, i) => ({
      date: addDays(todayStr(), -k), food_name: 'Beer', quantity: 1, calories: 150, alcohol: 1 + (i % 3), fluid_ml: 0 }));
    await sb.from('log_entries').insert(past);
    const alcCard = () => clean(q('#trendCards [data-card="alc"]').innerHTML);
    q('#tabTrends').click();
    q('#trendSeg [data-days="7"]').click(); await sleep(800);
    const alc7 = alcCard();
    q('#trendSeg [data-days="28"]').click(); await sleep(800);
    out.steps.alcLine = [alc7, alcCard()];
    // alcohol calendar: food on 2 of the past weeks' days fills them in (dry and unlogged days count as 0, partly logged weeks get a *);
    // tapping a day, then a week total, fills the readout
    await sb.from('log_entries').insert([...Array(10)].map((_, i) => ({ date: addDays(todayStr(), -(7 + i)), food_name: 'Oats', quantity: 1, calories: 300 })));
    q('#trendSeg [data-days="28"]').click(); await sleep(500);
    while (!q('#trendNext').disabled) { q('#trendNext').click(); await sleep(500); }
    await sleep(300);
    const calFilled = alcCard();
    const tap = sel => { const el = q(sel); if (el) el.dispatchEvent(new MouseEvent('click', { bubbles: true })); }; // SVG has no .click()
    tap(`#trendCards [data-card="alc"] [data-date="${addDays(todayStr(), -8)}"]`); await sleep(200);
    const calDay = clean(q('#trendCards [data-card="alc"] .trend-readout').innerHTML);
    tap('#trendCards [data-card="alc"] [data-wk]'); await sleep(200);
    out.steps.alcCal = [calFilled, calDay, clean(q('#trendCards [data-card="alc"] .trend-readout').innerHTML)];
    // Year view: every card by week, and a tap picks a week. Every entry is from this
    // year, so back is off (the click does nothing) and so is forward
    q('#trendSeg [data-days="year"]').click(); await sleep(800);
    const yearNav = () => [q('#trendRange').textContent, q('#trendPrev').disabled, q('#trendNext').disabled];
    const yearPast = [...yearNav(), clean(q('#trendCards').innerHTML)];
    const wkHits = document.querySelectorAll('#trendCards [data-card="cal"] .tb-hit');
    tap(`#trendCards [data-card="cal"] [data-date="${wkHits[wkHits.length - 2].dataset.date}"]`); await sleep(200);
    const yearSel = clean(q('#trendCards').innerHTML);
    q('#trendPrev').click(); await sleep(800);
    const yearBack = [...yearNav(), q('#trendCards').querySelectorAll('.trend-card').length];
    q('#trendNext').click(); await sleep(800);
    out.steps.yearView = [yearPast, yearSel, yearBack, yearNav()];
    q('#trendSeg [data-days="7"]').click(); await sleep(500);
    // a long Today list on a phone: log again from the bottom keeps the page scrolled, and the new row
    // ends up in view above the pinned band; a quick-add from the top scrolls down to its row
    await sb.from('log_entries').insert(['Toast', 'Apple', 'Soup', 'Rice', 'Salad', 'Tea', 'Cake', 'Nuts', 'Pear'].map((n, i) => ({
      date: todayStr(), food_name: n, quantity: 1, calories: 100 + i, eaten_at: new Date(Date.now() - (9 - i) * 6e5).toISOString() })));
    q('#tabToday').click(); q('#prevDay').click(); await sleep(400); q('#nextDay').click(); await sleep(600);
    const band = () => q('.add-panel').getBoundingClientRect().top;
    const inView = el => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= band(); };
    window.scrollTo(0, document.body.scrollHeight); await sleep(300);
    const pear = [...document.querySelectorAll('#entryList .entry[data-id]')].find(el => el.textContent.includes('Pear'));
    const before = window.scrollY;
    pear.querySelector('.entry-again').click(); await sleep(1200);
    const flashed = q('#entryList .flash');
    const kept = [before > 0, window.scrollY > before / 2, !!flashed && flashed.textContent.includes('Pear'), !!flashed && inView(flashed)];
    window.scrollTo(0, 0); await sleep(300);
    q('#quickGrid button').click(); await sleep(1200);
    const flashed2 = q('#entryList .flash');
    out.steps.scrollKeep = [...kept, !!flashed2 && inView(flashed2), window.scrollY > 0];
    out.steps.focusAfterTrends = [q('#entryList').className, q('#calGoal').textContent];
    // coming back after midnight: pretend the screen was last brought up to date yesterday, viewing
    // yesterday. With a sheet open it waits; once the sheet closes it moves to today. Then, after
    // 5+ minutes away on the same day, an entry logged elsewhere shows up.
    const yest = addDays(todayStr(), -1);
    shownToday = yest; currentDate = yest; refreshDateUI(); await sleep(600);
    const rollLabel = () => q('#dateLabel').textContent;
    const r0 = [rollLabel(), nEntries()];
    q('#menuGoals').click(); await sleep(200);
    window.dispatchEvent(new Event('focus')); await sleep(400);
    const r1 = rollLabel();
    q('#goalsOverlay .sheet-head .icon-btn[aria-label="Close"]').click(); await sleep(800);
    const r2 = [rollLabel(), nEntries()];
    await sb.from('log_entries').insert([{ date: todayStr(), food_name: 'Elsewhere', quantity: 1, calories: 50 }]);
    const n3 = nEntries();
    window.dispatchEvent(new Event('focus')); await sleep(400);
    const r3 = nEntries() === n3;
    hiddenAt = Date.now() - 6 * 60 * 1000;
    window.dispatchEvent(new Event('focus')); await sleep(800);
    out.steps.dayRollover = [r0, r1, r2, r3, nEntries() === n3 + 1];
    // Trends: tapping a day in a card lower down keeps the page where it is
    q('#tabTrends').click(); await sleep(800);
    const lastCard = [...document.querySelectorAll('#trendCards .trend-card')].pop();
    lastCard.scrollIntoView(); await sleep(200);
    const y0 = window.scrollY;
    const hit = lastCard.querySelector('.tb-hit');
    hit.dispatchEvent(new MouseEvent('click', { bubbles: true })); await sleep(300);
    out.steps.trendTapScroll = [y0 > 0, window.scrollY === y0,
      !!document.querySelector(`#trendCards [data-card="${lastCard.dataset.card}"] .trend-readout`).textContent.trim()];
    // goal history: until today the goals were 1,800 cal and no protein goal. Yesterday on Today uses those;
    // Trends steps the calorie line, drops protein's line before today, and a tapped day's readout names its goal
    await sb.from('goal_history').upsert({ start_date: addDays(todayStr(), -30), calories: 1800, protein: null, fluid_ml: null, creatine_g: null, weight_kg: null });
    await loadGoals();
    q('#tabToday').click(); currentDate = addDays(todayStr(), -1); refreshDateUI(); await sleep(600);
    const pastDay = [q('#calGoal').textContent, clean(q('#goalGrid').innerHTML)];
    currentDate = todayStr(); refreshDateUI(); await sleep(600);
    const todayGoal = q('#calGoal').textContent;
    q('#tabTrends').click(); q('#trendSeg [data-days="7"]').click(); await sleep(800);
    const card = id => clean(q(`#trendCards [data-card="${id}"]`).innerHTML);
    const t7 = [card('cal'), card('pro')];
    tap(`#trendCards [data-card="cal"] [data-date="${addDays(todayStr(), -1)}"]`); await sleep(200);
    const ro = q('#trendCards [data-card="cal"] .trend-readout').textContent;
    q('#trendSeg [data-days="year"]').click(); await sleep(800);
    out.steps.goalHistory = [pastDay, todayGoal, t7, ro, card('cal')];
    // waist: entered in the Weight sheet in the profile's units (stored in cm), a cleared weight leaves a
    // waist-only day that the weight views skip, and its own Trends card
    if (q('#waistVal')) { // HEAD before this feature has none
      const closed = () => !q('#weightOverlay').classList.contains('open');
      q('#tabToday').click(); await sleep(300);
      q('#menuWeight').click(); await sleep(400);
      q('#weightUnits [data-units="us"]').click();
      set('waistVal', '10'); q('#saveWeight').click();
      const waistRange = await toastAfter();
      set('waistVal', '34.5'); q('#saveWeight').click();
      await until(closed, 'waist saved');
      const waistSaved = q('#toast').textContent;
      q('#menuWeight').click(); await sleep(400);
      const shown = [q('#waistVal').value, q('#waistUnit').textContent, q('#removeWeight').textContent];
      q('#weightUnits [data-units="metric"]').click();
      const shownCm = [q('#waistVal').value, q('#waistUnit').textContent];
      q('#weightUnits [data-units="us"]').click();
      set('weightVal', ''); q('#saveWeight').click();
      await until(closed, 'weight cleared');
      const weightGone = q('#toast').textContent;
      const row = (JSON.parse(localStorage.getItem('caltal_guest_v1')).daily_metrics || []).find(r => r.date === todayStr());
      q('#menuWeight').click(); await sleep(400);
      const waistOnly = [q('#weightVal').value, q('#waistVal').value, q('#removeWeight').textContent];
      q('#closeWeight').click(); await sleep(300);
      await sb.from('daily_metrics').upsert({ date: addDays(todayStr(), -14), waist_cm: 89.5 }, { onConflict: 'user_id,date' });
      await loadLatestWeight();
      q('#tabTrends').click(); q('#trendSeg [data-days="28"]').click(); await sleep(800);
      const w28 = card('ws');
      q('#trendSeg [data-days="year"]').click(); await sleep(800);
      out.steps.waist = [waistRange, waistSaved, shown, shownCm, weightGone, row && [row.weight_kg, row.waist_cm], waistOnly,
        q('#menuWeightVal').textContent, !!q('#trendCards [data-card="wt"]'), w28, card('ws')];
    }
    // food notes: saved from the collapsed Notes section, found by search, collapsed in the log sheet,
    // shown open in the edit form
    if (q('#newFoodNotes')) { // HEAD before this feature has none
      q('#tabToday').click(); await sleep(300);
      q('#addNewFoodLink').click(); await sleep(300);
      const formClosed = [q('#notesField').hidden, q('#notesToggle').getAttribute('aria-expanded')];
      set('newFoodName', 'Shakshuka 1 bowl'); set('newFoodCal', '420');
      q('#notesToggle').click();
      set('newFoodNotes', '  2 eggs, feta, peppers\nolive oil  ');
      q('#saveFoodOnly').click();
      await until(() => !q('#addFoodOverlay').classList.contains('open'), 'food with notes saved');
      const saved = (JSON.parse(localStorage.getItem('caltal_guest_v1')).foods.find(f => f.name === 'Shakshuka 1 bowl') || {}).notes;
      set('searchInput', 'feta'); await sleep(200);
      const found = [...document.querySelectorAll('#foodList .food-name, #foodList [class*="name"]')].map(el => el.textContent.trim()).slice(0, 5);
      set('searchInput', ''); exitAdding(); await sleep(200);
      openLogSheet(foods.find(f => f.name === 'Shakshuka 1 bowl').id); await sleep(300);
      const logClosed = [q('#logNotes').hidden, q('#logNotesText').hidden];
      q('#logNotesToggle').click();
      const logOpen = [q('#logNotesText').hidden, q('#logNotesText').textContent];
      q('#editFoodLink').click(); await sleep(300);
      const editForm = [q('#notesField').hidden, q('#newFoodNotes').value];
      q('#closeAddFood').click(); await sleep(300);
      openLogSheet(foods.find(f => !f.notes).id); await sleep(300);
      const noNotes = q('#logNotes').hidden;
      q('#closeLogSheet').click(); await sleep(300);
      out.steps.foodNotes = [formClosed, saved, found, logClosed, logOpen, editForm, noNotes];
    }
  } catch (e) { out.errors.push('test threw: ' + e.message + ' ' + (e.stack || '').split('\n')[1]); }
  const pre = document.createElement('pre'); pre.id = '__out'; pre.textContent = JSON.stringify(out); document.body.appendChild(pre);
  document.title = 'DONE';
})();
