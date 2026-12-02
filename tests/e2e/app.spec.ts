import { expect, test, type Page } from '@playwright/test';

type BrowserEvents = { console: string[]; page: string[]; requests: string[]; responses: string[] };

async function chooseStyledOption(page: Page, label: string, option: string) {
  await page.getByRole('combobox', { name: label }).click();
  await page.getByRole('option', { name: option, exact: true }).click();
}

async function showUnverifiedRows(page: Page) {
  const verifiedOnly = page.getByRole('checkbox', { name: /Solo verificados/i });
  if (await verifiedOnly.isChecked()) await verifiedOnly.uncheck();
}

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

async function instrumentFinderWorker(page: Page) {
  await page.addInitScript(() => {
    const scope = window as Window & {
      __profitFinderWorkerStarts?: number;
      __profitFinderWorkerRows?: number;
      __profitFinderWorkerJobsDone?: number;
      __profitFinderWorkerUpdates?: number;
      __profitFinderWorkerMessages?: Array<{ type: string; bytes: number; detail?: string }>;
    };
    scope.__profitFinderWorkerStarts = 0;
    scope.__profitFinderWorkerRows = 0;
    scope.__profitFinderWorkerJobsDone = 0;
    scope.__profitFinderWorkerUpdates = 0;
    scope.__profitFinderWorkerMessages = [];
    const estimateBytes = (value: unknown): number => {
      if (value === null || value === undefined) return 4;
      if (typeof value === 'string') return value.length * 2;
      if (typeof value === 'number') return 8;
      if (typeof value === 'boolean') return 1;
      if (Array.isArray(value)) return value.reduce((total, entry) => total + estimateBytes(entry), 0);
      if (value instanceof Set) return [...value].reduce((total, entry) => total + estimateBytes(entry), 0);
      if (typeof value === 'object') return Object.entries(value).reduce((total, [key, entry]) => total + key.length * 2 + estimateBytes(entry), 0);
      return 0;
    };
    const NativeWorker = window.Worker;
    const observedWorker = new Proxy(NativeWorker, {
      construct(target, args: ConstructorParameters<typeof Worker>) {
        scope.__profitFinderWorkerStarts = (scope.__profitFinderWorkerStarts ?? 0) + 1;
        const worker = Reflect.construct(target, args) as Worker;
        const nativePostMessage = worker.postMessage.bind(worker);
        worker.postMessage = ((message: unknown, transfer?: Transferable[]) => {
          const type = typeof message === 'object' && message !== null && 'type' in message ? String((message as { type: unknown }).type) : 'unknown';
          let detail = '';
          if ((type === 'context-delta' || type === 'data-delta') && typeof message === 'object' && message !== null) {
            const delta = message as { patch?: object; records?: Record<string, unknown[]>; removed?: Record<string, unknown[]>; unavailableAdded?: unknown[]; unavailableRemoved?: unknown[] };
            const compact = message as { quotes?: unknown[]; buyOrders?: unknown[]; history?: unknown[]; removedQuotes?: unknown[] };
            detail = type === 'context-delta'
              ? `patch=${Object.keys(delta.patch ?? {}).join(',')}`
              : `quotes=${compact.quotes?.length ?? 0};buyOrders=${compact.buyOrders?.length ?? 0};history=${compact.history?.length ?? 0};removed=${compact.removedQuotes?.length ?? 0};unavailable=${(delta.unavailableAdded?.length ?? 0) + (delta.unavailableRemoved?.length ?? 0)}`;
          }
          scope.__profitFinderWorkerMessages?.push({ type, bytes: estimateBytes(message), detail });
          return nativePostMessage(message, transfer ?? []);
        }) as typeof worker.postMessage;
        worker.addEventListener('message', (event: MessageEvent<{ type?: string; rows?: unknown[]; calculatedCount?: number }>) => {
          if (event.data.type === 'done') scope.__profitFinderWorkerRows = Math.max(scope.__profitFinderWorkerRows ?? 0, event.data.calculatedCount ?? 0);
          if (event.data.type === 'updates') scope.__profitFinderWorkerUpdates = (scope.__profitFinderWorkerUpdates ?? 0) + (event.data.rows?.length ?? 0);
          if (event.data.type === 'done') scope.__profitFinderWorkerJobsDone = (scope.__profitFinderWorkerJobsDone ?? 0) + 1;
        });
        return worker;
      },
    });
    Object.defineProperty(window, 'Worker', { configurable: true, writable: true, value: observedWorker });
  });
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

test('la pantalla inicial es el buscador global y permite abrir un objeto en la calculadora', async ({ page }) => {
  test.setTimeout(120_000);
  await page.route('**/api/proxy/prices?**', async (route) => {
    await page.waitForTimeout(1_500);
    await route.fallback();
  }, { times: 1 });
  await page.goto('/');
  await showUnverifiedRows(page);
  await expect(page.getByRole('heading', { name: /Buscador de beneficios de crafteo/i })).toBeVisible();
  await page.getByPlaceholder('Buscar objeto…').fill('gran martillo');
  const firstResult = page.locator('button[class*="tableRow"]').first();
  await expect(firstResult).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[class*="progressInline"]')).toContainText(/Cargando .* lotes/i);
  const clickedItemName = (await firstResult.locator('strong').first().innerText()).trim();
  const initialTop = await firstResult.evaluate((row) => row.getBoundingClientRect().top);
  await expect(page.locator('[class*="updateListBar"]')).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => firstResult.evaluate((row) => row.getBoundingClientRect().top)).toBe(initialTop);
  await firstResult.click();
  await expect(firstResult).toHaveAttribute('aria-expanded', 'true');
  await page.getByRole('button', { name: /Abrir calculadora de este objeto/i }).click();
  await expect(page.getByRole('button', { name: /ACTUALIZAR PRECIOS/i }).first()).toBeVisible();
  await expect(page.locator('[class*="itemTitle"]')).toContainText(clickedItemName);
});

test('el buscador se mantiene usable y sin scroll horizontal en varios anchos', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await showUnverifiedRows(page);
  const tableHeader = page.locator('[class*="tableHeader"]');
  const rows = page.locator('button[class*="tableRow"]');
  await expect(tableHeader).toBeVisible();
  await expect(rows.first()).toBeVisible({ timeout: 30_000 });

  for (const width of [360, 768, 1280, 1920]) {
    await page.setViewportSize({ width, height: 768 });
    await expect(tableHeader).toBeVisible();
    const layout = await page.evaluate(() => {
      const header = document.querySelector('[class*="tableHeader"]');
      const scroller = document.querySelector('[class*="virtualScroller"]');
      const visibleRows = [...document.querySelectorAll('button[class*="tableRow"]')]
        .filter((row) => {
          const rect = row.getBoundingClientRect();
          return rect.height > 0 && rect.top < window.innerHeight && rect.bottom > 0;
        }).length;
      return {
        pageHasHorizontalOverflow: document.documentElement.scrollWidth > window.innerWidth,
        headerVisible: Boolean(header && header.getBoundingClientRect().width > 0),
        rowsVisible: visibleRows,
        scrollerExists: Boolean(scroller),
      };
    });
    expect(layout.pageHasHorizontalOverflow, `overflow horizontal at ${width}px`).toBe(false);
    expect(layout.headerVisible, `header visible at ${width}px`).toBe(true);
    expect(layout.scrollerExists, `table scroller at ${width}px`).toBe(true);
    expect(layout.rowsVisible, `visible rows at ${width}px`).toBeGreaterThanOrEqual(3);
  }
});

test('el buscador crea un Web Worker y sigue aceptando filtros durante el cálculo', async ({ page }) => {
  await instrumentFinderWorker(page);
  await page.goto('/');
  await showUnverifiedRows(page);
  await expect.poll(() => page.evaluate(() => (window as Window & { __profitFinderWorkerStarts?: number }).__profitFinderWorkerStarts ?? 0)).toBeGreaterThan(0);
  const search = page.getByPlaceholder('Buscar objeto…');
  await search.fill('gran martillo');
  await expect(page.locator('button[class*="tableRow"]').filter({ hasText: 'Gran Martillo' }).first()).toBeVisible();
});

test('el Web Worker termina el cálculo en segundo plano de 5,725 variantes', async ({ page }) => {
  test.setTimeout(120_000);
  await instrumentFinderWorker(page);
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => (window as Window & { __profitFinderWorkerStarts?: number }).__profitFinderWorkerStarts ?? 0), { timeout: 10_000 }).toBeGreaterThan(0);
  await expect.poll(() => page.evaluate(() => (window as Window & { __profitFinderWorkerRows?: number }).__profitFinderWorkerRows ?? 0), { timeout: 110_000 }).toBeGreaterThanOrEqual(5_725);
  await expect.poll(() => page.evaluate(() => (window as Window & { __profitFinderWorkerJobsDone?: number }).__profitFinderWorkerJobsDone ?? 0), { timeout: 10_000 }).toBeGreaterThanOrEqual(2);
  const workerMessages = await page.evaluate(() => (window as Window & { __profitFinderWorkerMessages?: Array<{ type: string; bytes: number; detail?: string }> }).__profitFinderWorkerMessages ?? []);
  const calculationMessages = workerMessages.filter(({ type }) => type === 'calculate');
  const contextMessages = workerMessages.filter(({ type }) => type === 'context-delta');
  const dataMessages = workerMessages.filter(({ type }) => type === 'data-delta');
  console.log(`[QA worker payloads] ${JSON.stringify({
    byType: Object.fromEntries([...new Set(workerMessages.map(({ type }) => type))].map((type) => [type, workerMessages.filter((entry) => entry.type === type).length])),
    initBytes: workerMessages.find(({ type }) => type === 'init')?.bytes ?? 0,
    maxCalculateBytes: Math.max(0, ...calculationMessages.map(({ bytes }) => bytes)),
    maxContextDeltaBytes: Math.max(0, ...contextMessages.map(({ bytes }) => bytes)),
    maxDataDeltaBytes: Math.max(0, ...dataMessages.map(({ bytes }) => bytes)),
    largestDeltas: [...dataMessages].sort((a, b) => b.bytes - a.bytes).slice(0, 5).map(({ bytes, detail }) => ({ bytes, detail })),
    totalBytes: workerMessages.reduce((sum, message) => sum + message.bytes, 0),
  })}`);
  expect(workerMessages.filter(({ type }) => type === 'init')).toHaveLength(1);
  expect(calculationMessages.every(({ bytes }) => bytes < 1_000_000)).toBe(true);
  expect(dataMessages.length).toBeGreaterThan(0);
  expect(dataMessages.every(({ bytes }) => bytes < 1_000_000)).toBe(true);
  expect(calculationMessages.length).toBeGreaterThanOrEqual(2);
});

test('los selectores propios aceptan teclado sin controles nativos', async ({ page }) => {
  await page.goto('/');
  const server = page.getByRole('combobox', { name: 'Servidor' });
  await server.focus();
  await server.press('ArrowDown');
  await expect(server).toHaveAttribute('aria-expanded', 'true');
  await server.press('ArrowDown');
  await server.press('Enter');
  await expect(server).toContainText('Europe');
  await server.press('ArrowDown');
  await server.press('Escape');
  await expect(server).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('select')).toHaveCount(0);
});

test('Potencial diario está apagado por defecto y permite ordenar al activarse', async ({ page }) => {
  await page.goto('/');
  const toggle = page.getByRole('checkbox', { name: 'Potencial diario' });
  await expect(toggle).not.toBeChecked();
  const header = page.locator('[class*="tableHeader"]');
  await expect(header.getByRole('button', { name: /POTENCIAL DIARIO/i })).toHaveCount(0);
  await toggle.check();
  const potential = header.getByRole('button', { name: /POTENCIAL DIARIO/i });
  await expect(potential).toBeVisible();
  await potential.click();
  await expect(potential).toHaveAttribute('aria-pressed', 'true');
  await expect(potential).toHaveAttribute('data-sort-direction', 'desc');
  await toggle.uncheck();
  await expect(header.getByRole('button', { name: /POTENCIAL DIARIO/i })).toHaveCount(0);
});

test('Mejores para craftear ordena las seis columnas en ambos sentidos', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  // Keep the sort interaction representative while limiting the client-side
  // work to one item family instead of sorting all 5,725 variants repeatedly.
  await page.getByPlaceholder('Buscar objeto…').fill('gran martillo');
  const header = page.locator('[class*="tableHeader"]');
  const columns = [
    /BENEFICIO/i,
    /MATERIALES/i,
    /SE VENDE POR/i,
    /SOLD \/ DAY/i,
    /MERCADO/i,
    /ENFOQUE/i,
  ];

  for (const column of columns) {
    const button = header.getByRole('button', { name: column });
    await expect(button).toBeVisible();
    const initial = await button.getAttribute('data-sort-direction');
    await button.click();
    const firstDirection = await button.getAttribute('data-sort-direction');
    expect(firstDirection).toMatch(/^(asc|desc)$/);
    expect(firstDirection).not.toBe(initial === 'none' ? null : initial);
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await expect(header.locator('button[aria-pressed="true"]')).toHaveCount(1);

    await button.click();
    const secondDirection = await button.getAttribute('data-sort-direction');
    expect(secondDirection).toMatch(/^(asc|desc)$/);
    expect(secondDirection).not.toBe(firstDirection);
    await expect(header.locator('button[aria-pressed="true"]')).toHaveCount(1);
  }
});

test('badges de precios faltantes y estimación parcial se ven en la fila sin expandir', async ({ page }) => {
  await page.unroute('**/api/proxy/prices?**');
  await page.route('**/api/proxy/prices?**', async (route) => {
    const url = new URL(route.request().url());
    const ids = (url.searchParams.get('ids') || '').split(',').filter((id) => !/^T\d+_ARTEFACT_/i.test(id));
    const locations = (url.searchParams.get('locations') || '').split(',').filter(Boolean);
    const qualities = (url.searchParams.get('qualities') || '1').split(',').map(Number);
    const now = new Date().toISOString();
    const rows = ids.flatMap((item_id) => locations.flatMap((city) => qualities
      .filter((quality) => item_id !== 'T4_MAIN_SWORD' || quality === 1)
      .map((quality) => ({
        item_id,
        city,
        quality,
        sell_price_min: city === 'Black Market' ? 0 : 40_000,
        sell_price_min_date: now,
        sell_price_max: city === 'Black Market' ? 0 : 42_000,
        sell_price_max_date: now,
        buy_price_min: 0,
        buy_price_min_date: '0001-01-01T00:00:00',
        buy_price_max: city === 'Black Market' ? 60_000 : 0,
        buy_price_max_date: now,
      }))));
    await route.fulfill({ json: rows });
  });

  await page.goto('/');
  await showUnverifiedRows(page);
  await page.locator('input[placeholder="Buscar objeto…"]').fill('patas de oso');
  await chooseStyledOption(page, 'Tier', 'T8');
  await chooseStyledOption(page, 'Encantamiento', '.2');
  const missingRow = page.locator('button[class*="tableRow"]').filter({ hasText: 'T8.2' });
  await expect(missingRow).toBeVisible();
  await expect(missingRow.getByText('Faltan precios')).toBeVisible();
  await expect(missingRow).toHaveAttribute('aria-expanded', 'false');

  await page.getByRole('button', { name: /Editar/i }).click();
  await chooseStyledOption(page, 'Calidad de venta', 'Esperada (calidades disponibles)');
  await page.locator('input[placeholder="Buscar objeto…"]').fill('espada ancha');
  await chooseStyledOption(page, 'Tier', 'T4');
  await chooseStyledOption(page, 'Encantamiento', '.0');
  const partialRow = page.locator('button[class*="tableRow"]').filter({ hasText: 'T4.0' });
  await expect(partialRow).toBeVisible();
  await expect(partialRow.getByText('Estimado parcial')).toBeVisible();
  await expect(partialRow).toHaveAttribute('aria-expanded', 'false');
});

test('la fila sin historial muestra guion y no desaparece con el mínimo de vendidos', async ({ page }) => {
  await page.goto('/');
  await showUnverifiedRows(page);
  await page.locator('input[placeholder="Buscar objeto…"]').fill('espada ancha');
  await chooseStyledOption(page, 'Tier', 'T5');
  await chooseStyledOption(page, 'Encantamiento', '.1');
  const row = page.locator('button[class*="tableRow"]').filter({ hasText: 'T5.1' });
  await expect(row).toBeVisible();
  const soldCell = row.locator('[class*="soldCell"]');
  await expect(soldCell).toContainText('—');
  await expect(soldCell).toHaveAttribute('title', /Sin historial/);
  await page.locator('[class*="minimumSold"] input').fill('999');
  await expect(row).toBeVisible();
  await expect(page.locator('[class*="minimumSoldHint"]')).toContainText('Sin historial no se oculta');
});

test('muestra Verificando y luego días con ventas más el badge Pocas ventas', async ({ page }) => {
  test.setTimeout(150_000);
  await page.unroute('**/api/proxy/prices?**');
  await page.route('**/api/proxy/prices?**', async (route) => {
    const url = new URL(route.request().url());
    const ids = (url.searchParams.get('ids') || '').split(',').filter(Boolean);
    const locations = (url.searchParams.get('locations') || '').split(',').filter(Boolean);
    const qualities = (url.searchParams.get('qualities') || '1').split(',').map(Number);
    const now = new Date().toISOString();
    const rows = ids.flatMap((item_id) => locations.filter((city) => item_id !== 'T4_MAIN_SWORD' || city === 'Fort Sterling').flatMap((city) => qualities.map((quality) => {
      const craftedItem = item_id === 'T4_MAIN_SWORD';
      return {
        item_id, city, quality,
        sell_price_min: city === 'Black Market' ? 0 : craftedItem ? 2_000_000 : 100,
        sell_price_min_date: now,
        sell_price_max: city === 'Black Market' ? 0 : craftedItem ? 2_000_000 : 100,
        sell_price_max_date: now,
        buy_price_min: 0,
        buy_price_min_date: '0001-01-01T00:00:00',
        buy_price_max: 0,
        buy_price_max_date: '0001-01-01T00:00:00',
      };
    })));
    await route.fulfill({ json: rows });
  });
  await page.unroute('**/api/proxy/history?**');
  let historyStarted = false;
  let releaseHistory!: () => void;
  const delayedHistory = new Promise<void>((resolve) => { releaseHistory = resolve; });
  await page.route('**/api/proxy/history?**', async (route) => {
    const url = new URL(route.request().url());
    const ids = (url.searchParams.get('ids') || '').split(',');
    if (ids.includes('T4_MAIN_SWORD')) {
      historyStarted = true;
      await delayedHistory;
      const location = (url.searchParams.get('locations') || '').split(',').filter(Boolean)[0] || 'Fort Sterling';
      await route.fulfill({ json: [{ item_id: 'T4_MAIN_SWORD', location, quality: 1, data: [{ timestamp: new Date().toISOString(), avg_price: 2_000_000, item_count: 1 }] }] });
      return;
    }
    await route.fulfill({ json: [] });
  });

  await page.goto('/');
  await page.locator('input[placeholder="Buscar objeto…"]').fill('espada ancha');
  await chooseStyledOption(page, 'Tier', 'T4');
  await chooseStyledOption(page, 'Encantamiento', '.0');
  await expect(page.locator('[class*="verificationEmpty"]')).toBeVisible();
  await expect(page.getByText(/Verificando \d+ de \d+ candidatos\.\.\./)).toBeVisible();
  await expect(page.locator('[class*="skeletonRow"]').first()).toBeVisible();
  await page.getByRole('button', { name: 'Ver filas sin verificar' }).click();
  const row = page.locator('button[class*="tableRow"]').filter({ hasText: 'T4.0' });
  await expect(row).toBeVisible();
  await expect.poll(() => historyStarted, { timeout: 100_000 }).toBe(true);
  await expect(row.locator('[class*="soldCell"]')).toContainText('Verificando…');
  await expect(row.locator('[class*="rowBadges"]')).toContainText('Verificando…');
  releaseHistory();
  await expect(row.locator('[class*="soldCell"]')).toContainText('1 de 7 días');
  await expect(row.locator('[class*="rowBadges"]')).toContainText('Pocas ventas');
  await expect(row.locator('[class*="soldCell"]')).toHaveAttribute('title', /Últimas 7 fechas del historial.*Fort Sterling.*1 unidades totales.*1\/7 días con ventas/);
  await page.getByRole('checkbox', { name: 'Potencial diario' }).check();
  await expect(row.locator('[class*="potentialCell"]')).toHaveAttribute('title', /Estimación conservadora con las 7 fechas más recientes del historial.*unidades totales ÷ 7/);
});

test('Solo verificados está activo por defecto y el interruptor muestra u oculta filas pendientes', async ({ page }) => {
  await page.goto('/');
  const verifiedOnly = page.getByRole('checkbox', { name: /Solo verificados/i });
  await expect(verifiedOnly).toBeChecked();
  const rows = page.locator('button[class*="tableRow"]');
  await expect(page.locator('[class*="hiddenCount"]')).toContainText('filas ocultas');
  await verifiedOnly.uncheck();
  await expect(rows.first()).toBeVisible();
  await expect(page.locator('[class*="hiddenCount"]')).toHaveCount(0);
  await verifiedOnly.check();
  await expect(rows).toHaveCount(0);
  await expect(page.locator('[class*="hiddenCount"]')).toContainText('filas ocultas');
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
      expect(stats).toHaveLength(3); // investment, net profit, and margin remain the calculator summary
      expect(stats.join(' ')).not.toMatch(/NaN|undefined|null/i);
    }
  }

  await tiers.getByRole('button', { name: '8', exact: true }).first().click();
  await tiers.getByRole('button', { name: '2', exact: true }).last().click();
  await page.getByRole('button', { name: /ACTUALIZAR PRECIOS/i }).first().click();
  await expect(page.locator('[class*="priceStatus"]')).toContainText(/Materiales actualizados:\s*3\/3/);
  const artifact = page.locator('[class*="matBlockArtifact"]');
  await expect(artifact).toHaveCount(1);
  const artifactPrice = Number((await artifact.locator('input').inputValue()).replace(/[^\d.]/g, ''));
  expect(Number.isFinite(artifactPrice) && artifactPrice > 0).toBe(true);
  await expect(artifact.getByText(/API.*hace menos de 1 min/i)).toBeVisible();
});

test('agregar al planner muestra solo el objeto actual y permite editar cantidad', async ({ page }) => {
  await openBearPaws(page);
  await page.getByRole('button', { name: /AGREGAR AL PLANIFICADOR|ADD TO PLANNER/i }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(page.getByText(/AGREGAR ITEM AL PLANIFICADOR|ADD ITEM TO PLANNER/i)).toBeVisible();
  await expect(dialog.getByText(/patas de oso/i)).toBeVisible();
  const quantity = dialog.getByRole('textbox', { name: 'Cantidad' });
  await expect(quantity).toHaveValue('1');
  await quantity.fill('3');
  await expect(quantity).toHaveValue('3');
  await expect(dialog.getByRole('switch')).toHaveCount(0);
  await page.getByRole('button', { name: 'Cerrar' }).click();
  await expect(dialog).toHaveCount(0);
});

test('tema Cerezo muestra la calculadora y el planner sin errores de consola', async ({ page }) => {
  await openBearPaws(page);
  await page.locator('button[class*="footerBtnGray"]').click();
  await page.getByRole('button', { name: /Cerezo/i }).click();
  await expect(page.locator('html')).toHaveClass(/theme-sakura/);
  await expect(page.locator('[class*="rightPanel"] [class*="statValue"]')).toHaveCount(3);
  await page.getByRole('button', { name: /AGREGAR AL PLANIFICADOR|ADD TO PLANNER/i }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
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
