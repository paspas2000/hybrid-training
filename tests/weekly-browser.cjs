'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const mime = { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.html': 'text/html' };
const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  const file = path.resolve(root, pathname === '/' ? 'index.html' : '.' + pathname);
  try {
    if (!file.startsWith(root + path.sep)) throw Error('Invalid path');
    const bytes = await fs.readFile(file);
    res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' }).end(bytes);
  } catch { if (!res.headersSent) res.writeHead(404); res.end(); }
});

async function main() {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({ channel: process.env.HYBRID_BROWSER || 'chrome', headless: true, chromiumSandbox: true });
  const errors = [];
  const shots = process.env.HYBRID_WEEKLY_SCREENSHOTS;
  if (shots) await fs.mkdir(shots, { recursive: true });

  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  context.setDefaultTimeout(7500);
  const page = await context.newPage();
  const ready = view => view.waitForFunction(() => !document.querySelector('#workout-date').disabled &&
    navigator.serviceWorker.controller);
  const observe = view => view.on('pageerror', error => errors.push(error.message));
  const nav = (view, name) => view.locator('[data-view="' + name + '"]').click();
  const snapshot = view => view.evaluate(() => Hybrid.db.snapshot());
  const confirm = view => view.locator('#weekly-confirm').click();
  const waitMessage = (view, phrase) => view.waitForFunction(text => document.querySelector('#weekly-message').textContent === text, phrase);
  const block = () => page.locator('#quick-blocks [data-section=lower]').click();
  const field = key => page.locator('#compact-entry [data-field=' + key + ']');
  const screenshot = async (view, name) => {
    assert(await view.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (shots) {
      await view.evaluate(() => window.scrollTo(0, 0));
      await view.screenshot({ path: path.join(shots, name + '.png'), fullPage: true, animations: 'disabled' });
    }
  };

  observe(page);
  try {
    await page.goto(url);
    await ready(page);
    const start = await page.evaluate(async () => {
      const current = Hybrid.weeklyPlan.weekStart();
      const seed = Hybrid.model.empty();
      seed.date = Hybrid.weeklyPlan.shiftDay(current, -1);
      seed.completedAt = seed.date + 'T09:00:00Z';
      seed.id = 'baseline';
      seed.sections.find(section => section.id === 'lower').exercises.push({
        id: 'old-lift', exerciseId: 'front-squat', name: 'Фронтальный присед', note: '',
        records: [{ id: 'old-set', weightKg: 100, reps: 3 }]
      });
      await Hybrid.db.import([Hybrid.model.validate(seed, true)]);
      return current;
    });
    await page.reload();
    await ready(page);
    await nav(page, 'plan');
    await page.locator('#weekly-report').getByText('План на эту неделю ещё не подтверждён.').waitFor();
    await page.locator('#weekly-sessions').fill('3');
    await page.locator('#weekly-add').click();
    await page.locator('#weekly-goals-input select[required]').selectOption('front-squat');
    await page.locator('#weekly-goals-input input').fill('15');
    await confirm(page);
    await waitMessage(page, 'План подтверждён.');
    const saved = await snapshot(page);
    assert.equal(saved.plans[0].revisions.length, 1);
    assert.equal(saved.references.find(ref => ref.exerciseId === 'front-squat').thresholdWeightKg, 80);
    await screenshot(page, '01-plan-mobile');

    await nav(page, 'today');
    await block();
    await page.locator('#weekly-hint-body').getByText(/15 \/ 0 \/ 15/).waitFor();
    await page.locator('#add-exercise').click();
    await page.locator('.picker-option-row[data-exercise-id=front-squat] .exercise-option').first().click();
    await page.locator('#timer-toggle').click();
    for (const [weight, reps] of [[70, 5], [80, 4]]) {
      await field('weightKg').fill(String(weight));
      await field('reps').fill(String(reps));
      await page.locator('#compact-save').click();
      await page.waitForFunction(() => !document.querySelector('#compact-entry').hasAttribute('data-saving'));
    }
    await page.locator('#weekly-hint-body').getByText(/15 \/ 4 \/ 11/).waitFor();
    await screenshot(page, '02-block-hint');
    await page.locator('#weekly-hint button').click();
    await page.locator('#weekly-hint-body').waitFor({ state: 'hidden' });
    assert.equal((await snapshot(page)).preferences.collapsedHint, true);
    await page.locator('#finish').click();
    await page.locator('#history-view').waitFor();
    await nav(page, 'plan');
    await page.getByText('Полный факт · 9', { exact: false }).waitFor();
    await page.getByText('На оставшуюся тренировку · 5,5', { exact: false }).waitFor();
    const weeklyFacts = await page.locator('.weekly-summary .weekly-metrics dd').allTextContents();
    assert.deepEqual(weeklyFacts, ['3', '1', '2', '33,33%', '-2']);
    const after = await snapshot(page);
    assert.equal(after.history.length, 2);
    assert.deepEqual(after.history.find(workout => workout.date >= start).sections.find(section => section.id === 'lower')
      .exercises[0].records.map(record => record.weightKg), [70, 80]);

    await page.locator('#weekly-next').click();
    await page.locator('#weekly-copy').click();
    assert.equal(await page.locator('#weekly-sessions').inputValue(), '3');
    assert.equal((await snapshot(page)).plans.length, 1);
    await page.locator('#weekly-sessions').fill('2');
    await confirm(page);
    await waitMessage(page, 'План подтверждён.');
    assert.equal((await snapshot(page)).plans.length, 2);
    assert.equal((await snapshot(page)).references.some(ref => ref.weekStart > start), false);
    await page.setViewportSize({ width: 1040, height: 900 });
    await screenshot(page, '03-next-plan-desktop');

    const other = await context.newPage();
    observe(other);
    await other.goto(url);
    await ready(other);
    await nav(other, 'plan');
    await page.locator('#weekly-current').click();
    await page.locator('#weekly-sessions').fill('4');
    await confirm(page);
    await waitMessage(page, 'План подтверждён.');
    await other.locator('#weekly-sessions').fill('5');
    await confirm(other);
    await other.waitForFunction(() => document.querySelector('#conflict-status')?.textContent.includes('Отдельная копия сохранена'));
    assert.equal((await snapshot(page)).plans.find(plan => plan.weekStart === start).revisions.at(-1).plannedSessions, 4);
    other.on('dialog', dialog => dialog.accept());
    await other.getByRole('button', { name: 'Загрузить актуальные данные' }).click();
    await other.locator('#storage-error').waitFor({ state: 'hidden' });
    await nav(other, 'data');
    await other.getByRole('button', { name: 'Открыть план', exact: false }).click();
    assert.equal(await other.locator('#weekly-sessions').inputValue(), '5');
    assert.equal((await snapshot(other)).plans.find(plan => plan.weekStart === start).revisions.at(-1).plannedSessions, 4);
    await confirm(other);
    await waitMessage(other, 'План подтверждён.');
    const recovered = await snapshot(other);
    assert.equal(recovered.plans.find(plan => plan.weekStart === start).revisions.at(-1).plannedSessions, 5);
    assert.deepEqual(recovered.references, saved.references);
    await other.getByText('История планов', { exact: true }).click();
    await other.locator('#weekly-revisions').selectOption({ index: 2 });
    assert.equal(await other.locator('.weekly-summary .weekly-metrics dd').first().textContent(), '3');
    assert.equal(await other.locator('#weekly-form').isHidden(), true);

    await context.setOffline(true);
    await page.reload();
    await ready(page);
    await block();
    assert.equal(await page.locator('#weekly-hint button').getAttribute('aria-expanded'), 'false');
    await nav(page, 'plan');
    await page.locator('.weekly-summary').waitFor();
    assert.deepEqual(errors, []);
    console.log('PASS: weekly plan, 21/80, live block hints, frozen thresholds, revisions, conflict replay and offline reload.');
  } finally {
    await context.close();
    await browser.close();
    server.close();
  }
}

main().catch(error => { console.error(error); server.close(); process.exitCode = 1; });
