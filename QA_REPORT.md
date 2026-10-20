# Informe QA — Mochi Craft

Fecha de ejecución: 18 de octubre de 2026. Repositorio probado en Windows, Node.js 24, Next.js 16.2.3 y Chromium de Playwright.

## Resumen ejecutivo

- `npm run qa`: completó unit tests, TypeScript, ESLint, build de producción y E2E.
- Tests finales: 10 unitarios + 11 E2E = **21 aprobados, 0 fallidos**. El E2E no registró errores/advertencias de consola del navegador, errores no capturados, peticiones fallidas ni respuestas HTTP >=400.
- TypeScript y build: aprobados.
- ESLint: 0 errores, 40 advertencias preexistentes (imágenes `<img>`, dependencias de hooks y símbolos sin uso).
- Precios/recetas del navegador se simularon en Playwright; esta ejecución **no valida precios vivos de Albion Data ni disponibilidad externa**.

## Matriz T4–T8.4

La prueba de unidad genera y valida la forma de receta en las 7 categorías disponibles para las 25 combinaciones (175 recetas): armas, cascos, pecheras, botas, secundaria, bolsas y capas. La prueba E2E recorre visualmente las 25 combinaciones de Patas de oso con fixtures de cotización, valida que se muestre timer/API y que las métricas no contengan `NaN`, `undefined` o `null`. T8.2 recibe además verificación explícita del refresh de 3/3 materiales y del precio/timer del artefacto.

| Tier | Resultado | Tier | Resultado | Tier | Resultado | Tier | Resultado | Tier | Resultado |
|---|---|---|---|---|---|---|---|---|---|
| T4.0 | OK* | T4.1 | OK* | T4.2 | OK* | T4.3 | OK* | T4.4 | OK* |
| T5.0 | OK* | T5.1 | OK* | T5.2 | OK* | T5.3 | OK* | T5.4 | OK* |
| T6.0 | OK* | T6.1 | OK* | T6.2 | OK* | T6.3 | OK* | T6.4 | OK* |
| T7.0 | OK* | T7.1 | OK* | T7.2 | OK* | T7.3 | OK* | T7.4 | OK* |
| T8.0 | OK* | T8.1 | OK* | T8.2 | OK* | T8.3 | OK* | T8.4 | OK* |

`OK*` significa matriz estructural de recetas en todas las categorías y flujo UI/precios con fixtures para Patas de oso. No significa que se haya cotejado cada receta/precio con el mercado vivo. Se verificó la receta específica de Patas de oso T8.2: 20 barras T8.2, 12 tablas T8.2 y 1 artefacto.

## Hallazgos corregidos

| ID / severidad | Hallazgo y causa raíz | Solución | Estado |
|---|---|---|---|
| QA-01 / Crítico | Calculadora reducía costes con retorno fraccionario incluso en la primera unidad, mientras el planner excluye el retorno del primer craft y compra cantidades enteras. Daba costes/ganancias incompatibles. `src/lib/calcEngine.ts:180-209`, `src/components/Planner.tsx` | Cálculo de unidades compradas compartido y agrupación coherente por material/tasa antes del redondeo. Pruebas independientes comparan coste con cantidades compradas y cubren retorno. | Corregido y probado |
| QA-02 / Alto | Cantidades, tasa de retorno, precio e impuestos extremos podían generar valores negativos o no finitos. `src/lib/calcEngine.ts:46-74` | Normalización y límites de entrada; test de valores inválidos/extremos y 500 casos deterministas. | Corregido y probado |
| QA-03 / Alto | Solicitudes de cotización concurrentes podían completar fuera de orden y pisar el item activo con resultados obsoletos. `src/components/Calculator.tsx:264-323,519-570` | Identificadores de generación invalidan respuestas antiguas en los fetches del item y refresh manual; limpieza invalida trabajo pendiente. | Corregido por código; sin prueba E2E de carrera con red retardada |
| QA-04 / Medio | JSON válido pero con forma incorrecta en localStorage podía romper componentes que asumían arrays/mapas. `src/lib/AppContext.tsx`, `src/app/page.tsx` | Normalización defensiva al hidratar recursos, preferencias, temas, diarios, precios y talleres guardados. E2E carga varios valores corruptos y confirma recuperación visible. | Corregido y probado |
| QA-05 / Medio | Una fecha de cotización futura se presentaba como reciente aunque su estado era “sin datos”. `src/lib/api.ts:73` | Las fechas futuras inválidas muestran “Sin datos/No data”. Unit tests cubren UTC, falta de datos y futuro. | Corregido y probado |
| QA-06 / Bajo | Modal “Agregar al planificador” no exponía semántica accesible de diálogo. `src/components/AddCraftModal.tsx` | Añadidos `role=dialog`, `aria-modal` y nombre accesible asociado al título; E2E abre, verifica y cierra con Escape. | Corregido y probado parcialmente |
| QA-07 / Bajo | ESLint analizaba el caché temporal de transformación de Playwright y emitía errores falsos tras ejecutar E2E. `eslint.config.mjs` | Exclusión de `tests/.tmp/**` y `.playwright-temp/**`. | Corregido; ESLint termina con 0 errores |

## Pruebas de flips

La función financiera tiene pruebas unitarias para premium, pérdida, transporte, cero, datos inválidos y escenarios rentables/no rentables. El E2E escanea rutas Royal/BM usando precios de fixture y comprueba que se muestren resultados. No se contrastaron resultados contra cotizaciones vivas, ni se simuló de extremo a extremo cada ciudad/tier con 404/429/500.

## Estrés y rendimiento

- 500 aperturas y cierres reales del modal: **25,5 s**, aprox. **51 ms por ciclo** (dos frames incluidos); 599 nodos DOM antes y después, delta 0, sin errores de navegador.
- Stress de 500 cálculos financieros deterministas: todos finitos, aprox. 5 ms en la ejecución unitaria.
- `performance.memory` reportó 10 MB antes/después en este Chromium, pero esa API no es una medición heap fiable con GC controlado. No se ejecutó Lighthouse ni se midieron LCP/INP, long tasks o FPS, por lo que no se afirma una mejora de rendimiento general ni ausencia absoluta de fugas.

## Responsividad, accesibilidad y temas

- Sin overflow horizontal verificado en **360, 414, 768, 1024, 1280 y 1920 px** en inicio/calculadora/modal; el modal permanece dentro del viewport.
- El E2E verifica apertura/cierre Escape y semántica del diálogo. No se completó auditoría íntegra de tabulación/lectores de pantalla ni zoom 200%.
- No se ejecutó inspección de contraste WCAG ni recorrido visual automatizado de todos los temas, incluido Cerezo. El contraste y FPS de animaciones quedan pendientes de inspección visual controlada.

## Automatización

Ejecutar toda la batería desde la raíz del proyecto:

```powershell
npm run qa
```

Incluye unit tests, `tsc --noEmit`, ESLint, `next build` y E2E contra un servidor de producción local. Al fallar un E2E, Playwright conserva screenshot, trace y video; todas las pruebas adjuntan eventos de consola/red.

## Riesgos y límites restantes

1. Probar con la API de mercado real y comparar cotizaciones de ciudades/BM en un mismo instante; los agregadores externos pueden diferir por ubicación, calidad, fecha y tipo de orden.
2. Añadir E2E de carreras concurrentes y de respuestas lentas, sin conexión, 404, 429, 500 y JSON inválido, comprobando mensajes visibles y recuperación.
3. Ampliar UI E2E tier/enchant de Patas de oso a un item representativo por cada categoría; la matriz de todas las categorías actual es de estructura de recetas, no de precios cargados en la interfaz.
4. Completar auditoría manual de temas/contraste, teclado, zoom 200%, Lighthouse, long tasks, heap con GC habilitado y animación Cerezo.
5. ESLint conserva 40 advertencias que no bloquean build ni lint. Conviene tratarlas en una ronda separada.

Supuesto: las fixtures se usan para obtener corridas reproducibles y evitar que límites, latencia o indisponibilidad de la API contaminen las verificaciones de lógica de interfaz.
