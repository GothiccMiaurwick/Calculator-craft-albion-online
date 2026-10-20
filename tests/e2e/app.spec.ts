import { expect, test, type Page } from '@playwright/test';

type BrowserEvents = { console: string[]; page: string[]; requests: string[]; responses: string[] };

async function installMarketFixtures(page: Page) {
  const events: BrowserEvents = { console: [], page: [], requests: [], responses: [] };
  (page as Page & { qaEvents?: BrowserEvents }).qaEvents = events;
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') events.console.push(`${message.type()}: ${message.text()}`);
  });
  page.on('pageerror', (error) => events.page.push(error.stack || error.message));
  page.on('requestfailed', (request) => events.requests.push(`${request.method()} ${request.url()} — ${request.failure()?.errorText}`));
  page.on('response', (response) => {
    if (response.status() >= 400) events.responses.push(`${response.status()} ${response.url()}`);
  });

  await page.route('**/api/proxy/prices?**', async (route) => {
    const url = new URL(route.request().url());
    const ids = (url.searchParams.get('ids') || '').split(',').filter(Boolean);
    const locations = (url.searchParams.get('locations') || '').split(',').filter(Boolean);
    const qualities = (url.searchParams.get('qualities') || '1').split(',').map(Number);
    const now = new Date().toISOString();
    const rows = ids.flatMap((item_id) => locations.flatMap((city) => qualities.map((quality) => ({
      item_id,
      city,
      quality,
      sell_price_min: city === 'Black Market' ? 0 : 10_000,
      sell_price_min_date: now,
      sell_price_max: city === 'Black Market' ? 0 : 11_000,
      sell_price_max_date: now,
      buy_price_min: 0,
      buy_price_min_date: '0001-01-01T00:00:00',
      buy_price_max: city === 'Black Market' ? 15_000 : 0,
      buy_price_max_date: now,
    }))));
    await route.fulfill({ json: rows });
  });
  await page.route('**/api/proxy/history?**', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/proxy/recipe?**', (route) => route.fulfill({ json: {} }));
  await page.route('**/favicon.ico', (route) => route.fulfill({ status: 204, body: '' }));
  await page.route('https://render.albiononline.com/**', (route) => route.fulfill({
    status: 200,
    contentType: 'image/gif',
    body: Buffer.from('R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=', 'base64'),
  }));
}

async function openBearPaws(page: Page) {
  await page.goto('/');
  const search = page.getByPlaceholder(/Buscar objet/i).first();
  await search.fill('patas de oso');
  await page.getByRole('button', { name: /patas de oso/i }).first().click();
  await expect(page.locator('aside')).toBeVisible();
  await expect(page.getByRole('button', { name: /ACTUALIZAR PRECIOS/i }).first()).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await installMarketFixtures(page);
});

test.afterEach(async ({ page }, testInfo) => {
  const events = (page as Page & { qaEvents?: BrowserEvents }).qaEvents;
  if (!events) return;
  console.log(`[QA browser events: ${testInfo.title}] ${JSON.stringify(events)}`);
  await testInfo.attach('browser-events.json', {
    body: Buffer.from(JSON.stringify(events, null, 2)),
    contentType: 'application/json',
  });
  if (testInfo.status === 'passed') {
    expect(events.page, 'errores no capturados').toEqual([]);
    expect(events.console, 'errores/advertencias de consola').toEqual([]);
    expect(events.requests, 'peticiones de red fallidas').toEqual([]);
    expect(events.responses, 'respuestas HTTP fallidas').toEqual([]);
  }
});

test('busca un item, carga su cotización, muestra edades API y cambia tiers/encantamientos', async ({ page }) => {
  await openBearPaws(page);
  await expect(page.locator('img[alt*="PATAS" i]').first()).toHaveAttribute('src', /T4_2H_DUALAXE_KEEPER/);

  const tiers = page.locator('[class*="tierRow"]');
  for (const tier of [4, 5, 6, 7, 8]) {
    for (const enchant of [0, 1, 2, 3, 4]) {
      await tiers.getByRole('button', { name: String(tier), exact: true }).first().click();
      // In the tier selector row each tier and enchant has a separate exact button.
      await tiers.getByRole('button', { name: String(enchant), exact: true }).last().click();
      await expect(page.locator('img[alt*="PATAS" i]').first()).toHaveAttribute('src', new RegExp(`T${tier}_2H_DUALAXE_KEEPER(?:@${enchant})?`));
      await expect(page.getByText(/API.*(?:hace menos de 1 min|Sin datos)/i).first()).toBeVisible();
      const stats = await page.locator('[class*="rightPanel"] [class*="statValue"]').allInnerTexts();
      expect(stats).toHaveLength(3);
      expect(stats.join(' ')).not.toMatch(/NaN|undefined|null/i);
    }
  }

  await tiers.getByRole('button', { name: '8', exact: true }).first().click();
  await tiers.getByRole('button', { name: '2', exact: true }).last().click();
  await page.getByRole('button', { name: /ACTUALIZAR PRECIOS/i }).first().click();
  await expect(page.getByRole('status')).toContainText(/Materiales actualizados:\s*3\/3/);
  const artifact = page.locator('[class*="matBlockArtifact"]');
  await expect(artifact).toHaveCount(1);
  const artifactPrice = Number((await artifact.locator('input').inputValue()).replace(/[^\d.]/g, ''));
  expect(Number.isFinite(artifactPrice) && artifactPrice > 0).toBe(true);
  await expect(artifact.getByText(/API.*hace menos de 1 min/i)).toBeVisible();
});

test('agregar al planner abre con el item actual y cierra con Escape', async ({ page }) => {
  await openBearPaws(page);
  await page.getByRole('button', { name: /AGREGAR AL PLANIFICADOR|ADD TO PLANNER/i }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(page.getByText(/AGREGAR ITEM AL PLANIFICADOR|ADD ITEM TO PLANNER/i)).toBeVisible();
  const itemSearch = page.locator('input[role="combobox"]');
  await expect(itemSearch).toHaveValue(/patas de oso/i);
  await itemSearch.click();
  await expect(page.getByRole('listbox')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await page.getByRole('button', { name: 'Cerrar' }).click();
  await expect(dialog).toHaveCount(0);
});

test('stress reproducible: abre y cierra el modal 500 veces sin nodos huérfanos', async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  await openBearPaws(page);
  const measurements = await page.evaluate(async () => {
    const openButton = [...document.querySelectorAll('button')].find((button) =>
      /AGREGAR AL PLANIFICADOR|ADD TO PLANNER/i.test(button.innerText),
    );
    if (!openButton) throw new Error('No se encontró el botón para abrir el planner');
    const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    const initialNodes = document.querySelectorAll('*').length;
    const initialHeap = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize;
    const startedAt = performance.now();
    for (let cycle = 0; cycle < 500; cycle += 1) {
      openButton.click();
      await frame();
      const closeButton = document.querySelector('[role="dialog"] button[aria-label="Cerrar"], [role="dialog"] button[aria-label="Close"]') as HTMLButtonElement | null;
      if (!closeButton) throw new Error(`No se abrió el modal en el ciclo ${cycle + 1}`);
      closeButton.click();
      await frame();
    }
    const elapsedMs = performance.now() - startedAt;
    const finalNodes = document.querySelectorAll('*').length;
    const finalHeap = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize;
    return { cycles: 500, elapsedMs, initialNodes, finalNodes, nodeDelta: finalNodes - initialNodes, initialHeap, finalHeap };
  });
  console.log(`[QA stress 500 cycles] ${JSON.stringify(measurements)}`);
  await testInfo.attach('stress-500-cycles.json', { body: Buffer.from(JSON.stringify(measurements, null, 2)), contentType: 'application/json' });
  expect(await page.locator('[role="dialog"]').count()).toBe(0);
  expect(measurements.nodeDelta).toBeLessThan(20);
});

test('flips: escanea cotizaciones Royal y BM con premium y transporte', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /FLIP BM/i }).click();
    await page.getByRole('button', { name: /ACTUALIZAR PRECIOS/i }).first().click();
  await expect(page.getByText(/rutas encontradas/i)).toBeVisible();
  await expect(page.getByText(/ganancia estimada/i)).toBeVisible();
  await expect(page.getByText(/Elder's Bear Paws|patas de oso/i).first()).toBeVisible();
});

test('recupera datos JSON válidos pero corruptos sin pantalla en blanco', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('manual_resources_v2_albion_printer_match', JSON.stringify('broken-shape'));
    localStorage.setItem('manual_journals_v2_albion_printer_match', JSON.stringify({ rows: null }));
    localStorage.setItem('manual_specs', JSON.stringify(null));
    localStorage.setItem('manual_artifacts', JSON.stringify([1, 2, 3]));
    localStorage.setItem('calculator_preferences', JSON.stringify({ tax: 'NaN', returnRate: 200, locale: 'xx', returnRateMode: 'unknown' }));
    localStorage.setItem('theme', 'unknown-theme');
    localStorage.setItem('albion_market_prices_v2', JSON.stringify(null));
    localStorage.setItem('albion_calculator_manual_data_v2_albion_printer_match', JSON.stringify('broken-shape'));
    localStorage.setItem('saved_talleres', JSON.stringify({ invalid: true }));
  });
  await openBearPaws(page);
  await expect(page.locator('html')).toHaveClass(/theme-mochi/);
  await expect(page.locator('img[alt*="PATAS" i]').first()).toBeVisible();
});

for (const width of [360, 414, 768, 1024, 1280, 1920]) {
  test(`responsive ${width}px: welcome, calculator and planner modal have no horizontal overflow`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    const welcomeOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(welcomeOverflow).toBe(false);
    await openBearPaws(page);
    const calculatorOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(calculatorOverflow).toBe(false);
    await page.getByRole('button', { name: /AGREGAR AL PLANIFICADOR|ADD TO PLANNER/i }).click();
    const modalRect = await page.locator('[role="dialog"]').evaluate((element) => {
      const { left, right } = element.getBoundingClientRect();
      return { left, right, viewportWidth: window.innerWidth };
    });
    expect(modalRect.left).toBeGreaterThanOrEqual(0);
    expect(modalRect.right).toBeLessThanOrEqual(modalRect.viewportWidth);
  });
}
