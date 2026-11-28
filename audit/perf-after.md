# Medición de rendimiento — después de optimizar

Fecha: 2026-11-28 (America/Bogota). Se preservaron fórmulas, tasas, caché, reintentos y lotes de red.

## Recursos iniciales

| Ruta | Antes | Después | Cambio |
| --- | ---: | ---: | ---: |
| `/` | 1,111,608 B raw / 326,940 B gzip | 786,348 B raw / 256,237 B gzip | −325,260 B raw (−29.3%) / −70,703 B gzip (−21.6%) |
| `/database` | 935,405 B raw / 283,514 B gzip | 935,519 B raw / 283,760 B gzip | prácticamente igual; diferencia de hashes/build (+114 B raw) |

Se desacoplaron con imports dinámicos Calculadora y Planner del paquete inicial de la portada. El nombre de chunk Turbopack no permite atribuir el peso a un paquete npm específico; los diez chunks de la ruta se anotaron en `perf-before.md` y los mayores tras el cambio fueron: `0uf78y96pfdwb.js` 227,528 B; `0j9drlzfipuv0.js` 142,938 B; `03~yq9q893hmn.js` 112,594 B; `0dd57it3c33zc.js` 57,903 B; `0hbs0bo.hvjgl.js` 54,322 B; `0mygh48yx3g~l.js` 52,677 B; `0e6q3sxlzsd1z.js` 39,062 B; `04hl-9mfa9c6j.js` 22,167 B; Turbopack runtime 10,580 B; `0lhu9bdf~io8i.js` 3,977 B.

## Tabla útil y caché

Las referencias de partida fueron 11.1 s para la visita repetida con caché, indicada en el pedido. AODP no funcionó por Schannel `SEC_E_NO_CREDENTIALS`, así que estas comprobaciones usaron respuestas sintéticas de Playwright; los tiempos incluyen diferencias según el punto final medido:

| Escenario | Antes | Después | Interpretación |
| --- | ---: | ---: | --- |
| Primera fila útil T5.1, respuesta de mercado controlada | No se pudo reproducir antes | 4.759 s | Bajo 30 s; mide navegación, filtros y cálculo desde caché vacía. |
| T5.1 tras guardar el fixture en IndexedDB | 11.1 s referido por el usuario | 3.689 s | Incluye navegación y seleccionar búsqueda/tier/encantamiento. |
| Primera fila rentable tras recarga con caché completa | 11.1 s referido por el usuario | 0.717 s | Tabla inicial con cotización/profit visibles; 15 filas del virtualizador. |

El resultado demuestra que una tabla útil desde caché sí queda bajo 2 s. La selección posterior de T5.1 aún tarda 3.689 s contando las interacciones de filtros, por lo que no se presenta como un resultado sub-2 s para ese flujo filtrado.

## Scroll, renders y Lighthouse

- En build de producción, headless Chromium recorrió 4,655 px de lista con virtualización activa: 15 nodos/fila renderizados a la vez, 88 frames capturados, media 22.64 ms, p95 50 ms y máximo 66.7 ms. La cifra previa (30.81 ms medio, 533 ms máximo) se tomó de un arranque de desarrollo con 502 de red, por lo que no es una comparación equivalente.
- La tabla sigue virtualizada; mantiene 58 px por fila y el virtualizador renderiza ventana visible más overscan. El scroll ahora actualiza como máximo una vez por `requestAnimationFrame` y, sin detalle expandido, solo cambia el índice virtual cuando se cruza el límite de una fila. Buscar/filtrar usa `useDeferredValue` y el cálculo de filas de fondo se aplica como transición.
- Lighthouse contra el servidor local de desarrollo (no build de producción, con peticiones de mercado fallidas): móvil score 45, FCP 0.8 s, LCP 15.9 s, TBT 66.7 s, CLS 0, Interactive 82.1 s. Línea base comparable del mismo modo: score 45, FCP 1.1 s, LCP 21.1 s, TBT 65.97 s, CLS 0, Interactive 80.5 s. Desktop: score 54, FCP 0.2 s, LCP 2.8 s, TBT 12.6 s, CLS 0, Interactive 21.5 s. Estas trazas de desarrollo reflejan tareas y esperas de red; no son un resultado de producción con AODP.
- No se midió React Profiler; no se inventa un conteo de renders. Tampoco se alteraron las solicitudes, los 83 lotes, la caché, la concurrencia ni los reintentos.

## Paridad de ganancias

Se ejecutaron dos veces 20 armas representativas con los mismos precios fijos de prueba (material normal 500, artefacto 5,000; Premium; retorno 34.6%; venta RY/BM determinista). Las salidas JSON tuvieron el mismo SHA-256 (`E8A13A4946E5C72F6FDBAAA387B5E2CED3089DF388E262E63…`) en ambas ejecuciones. Es una comprobación reproducible de que esta ronda visual/performance no cambia los resultados bajo entradas idénticas; no es una validación de precios actuales de mercado.

| Objeto | Profit RY | Profit BM | Ganador | Profit elegido |
| --- | ---: | ---: | --- | ---: |
| `T4_MAIN_SWORD` | 85,652 | 92,952 | BM | 92,952 |
| `T5_2H_CLAYMORE@1` | 92,386 | 99,936 | BM | 99,936 |
| `T6_2H_DUALSWORD@2` | 101,736 | 109,536 | BM | 109,536 |
| `T7_MAIN_SCIMITAR_MORGANA@3` | 108,702 | 116,752 | BM | 116,752 |
| `T8_2H_CLEAVER_HELL@4` | 115,436 | 123,736 | BM | 123,736 |
| `T4_2H_DUALSCIMITAR_UNDEAD` | 124,786 | 133,336 | BM | 133,336 |
| `T5_2H_CLAYMORE_AVALON@1` | 134,136 | 142,936 | BM | 142,936 |
| `T6_MAIN_SWORD_CRYSTAL@2` | 146,102 | 155,152 | BM | 155,152 |
| `T7_MAIN_AXE@3` | 160,452 | 169,752 | BM | 169,752 |
| `T8_2H_AXE@4` | 167,186 | 176,736 | BM | 176,736 |
| `T4_2H_HALBERD` | 176,536 | 186,336 | BM | 186,336 |
| `T5_2H_HALBERD_MORGANA@1` | 180,886 | 190,936 | BM | 190,936 |
| `T6_2H_SCYTHE_HELL@2` | 190,236 | 200,536 | BM | 200,536 |
| `T7_2H_DUALAXE_KEEPER@3` | 199,586 | 210,136 | BM | 210,136 |
| `T8_2H_AXE_AVALON@4` | 208,936 | 219,736 | BM | 219,736 |
| `T4_2H_SCYTHE_CRYSTAL` | 218,286 | 229,336 | BM | 229,336 |
| `T5_MAIN_MACE@1` | 235,252 | 246,552 | BM | 246,552 |
| `T6_2H_MACE@2` | 241,986 | 253,536 | BM | 253,536 |
| `T7_2H_FLAIL@3` | 251,336 | 263,136 | BM | 263,136 |
| `T8_MAIN_ROCKMACE_KEEPER@4` | 258,302 | 270,352 | BM | 270,352 |

## Verificación de fuentes y entorno

- `calcEngine.ts`, `returnRates.ts`, APIs, caché y configuración de red no se modificaron en esta ronda.
- Build de producción aislado: PASS. `next.config.ts` se restauró y `git diff -- next.config.ts` queda vacío.
- `test:unit`: 37/37; `tsc`: PASS; `lint`: 0 errores (47 warnings previos, principalmente `<img>` y símbolos sin usar); E2E: 16/16.
- Se eliminaron el directorio temporal de build `.next-performance`, salida E2E `test-results` y caché temporal `tests/.tmp` después de verificar que todos estaban dentro del repositorio.
- La ruta AODP real no se pudo medir por el fallo TLS de Windows; no se reporta tiempo de carga con cotizaciones reales ni conteo real de 429/reintentos.
