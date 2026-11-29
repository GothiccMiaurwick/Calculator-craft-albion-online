# Auditoría en vivo: AODP, app local y AlbionZvZV

**Fecha de captura:** 2026-11-21, aproximadamente 19:04–19:06 UTC (14:04–14:06 America/Bogota).  
**Modo:** solo lectura. No se modificaron archivos de código ni configuración de la aplicación. Los únicos archivos nuevos de esta auditoría están bajo audit/.

## 1. Conectividad AODP

Probé HTTPS/TLS a los hosts regionales:

| Host | HTTP | TLS |
|---|---:|---|
| west.albion-online-data.com | 200 | Correcto |
| east.albion-online-data.com | 200 | Correcto |
| europe.albion-online-data.com | 200 | Correcto |

**No se reprodujo el error TLS.** La primera llamada a historial sí fue limitada por AODP con HTTP 429. El cuerpo indicó:

> Throttled, be nice to the server, use compression (gzip, deflate, etc)! Throttle resets at 2026-11-21 19:05:00 +0000!

Después del límite, repetí con compresión y la API respondió HTTP 200. No hace falta cambiar certificados ni desactivar validación TLS. Para evitar el 429: enviar Accept-Encoding: gzip, deflate/usar curl --compressed, agrupar IDs y aplicar espera con backoff cuando responda 429.

## 2. Capturas crudas

- audit/raw/connectivity.json: resultado HTTP/TLS de los tres hosts.
- audit/raw/prices-west-20-items.json: respuesta cruda completa, **800 filas** (20 objetos × 8 ubicaciones × 5 calidades).
- audit/raw/history-west-20-items-7d.json: respuesta cruda de historial de 7 días, **23 grupos** objeto/ubicación/calidad.
- audit/raw/history-west-20-items-40d.json: respuesta cruda de historial de 40 días, **66 grupos**.
- audit/raw/albionzvz-americas-*.html: cinco respuestas HTML capturadas del mercado de AlbionZvZ para las comparaciones de abajo.

La región consultada fue West, que corresponde a Americas. En todas las tablas siguientes la calidad es **1 (normal)**, salvo donde se indica el ID encantado.

## 3. Comparación de 20 objetos contra la selección de datos de la app

Las cotizaciones Royal son el menor sell_price_min positivo disponible por ciudad en la respuesta directa; “—” significa que esa respuesta no dio una orden de venta. El BM usa buy_price_max; si no hay orden, la tabla muestra el último promedio diario de historial que la sección de ranking puede usar como respaldo (7 días). La antigüedad es la del dato de mercado, no la hora en que Mochi consultó la API. Sold/day es item_count dividido entre los días distintos con historial para esa ubicación; se informa como promedio con la cantidad de días observados.

| ID / objeto | Royal: precio · ciudad · antigüedad | BM: precio · tipo de dato · antigüedad | Sold/day Royal · días | Sold/day BM · días |
|---|---|---|---:|---:|
| T4_2H_AXE | 3,997 · Brecilien · 18 h | 8,521 · promedio histórico · 4 d | 35 · 8 | 245.6 · 5 |
| T4_ARMOR_PLATE_SET1 | 1,988 · Lymhurst · 1 h | 6,067 · promedio histórico · 2 d | 95.4 · 8 | 947.4 · 7 |
| T4_HEAD_LEATHER_SET1 | — | 79 · orden de compra · 12 h | — | 1,159.6 · 8 |
| T4_MAIN_SWORD | 6,345 · Bridgewatch · 16 h | 10,843 · promedio histórico · 2 d | — | 242.7 · 7 |
| T5_2H_AXE@2 | — | — | — | — |
| T5_ARMOR_CLOTH_SET1@1 | 14,688 · Fort Sterling · 15 h | 27,373 · promedio histórico · 1 d | — | 154.2 · 8 |
| T5_MAIN_SWORD@1 | 39,958 · Caerleon · 13 h | 27,026 · promedio histórico · 3 d | — | 42.2 · 6 |
| T5_SHOES_PLATE_SET1@3 | — | 147,766 · promedio histórico · 5 d | — | 3 · 2 |
| T6_2H_HAMMER@2 | — | — | — | — |
| T6_HEAD_LEATHER_SET1@1 | 46,979 · Caerleon · 17 h | 53,832 · promedio histórico · 3 d | — | 68.8 · 6 |
| T6_MAIN_DAGGER@3 | — | 992,849 · orden de compra · 12 h | — | 1 · 1 |
| T6_SHOES_PLATE_SET1@2 | 124,735 · Bridgewatch · <1 h | — | — | — |
| T7_2H_AXE@1 | 337,998 · Brecilien · 18 h | 419,977 · promedio histórico · 6 d | — | 2.3 · 3 |
| T7_2H_HAMMER@2 | — | 1,101,554 · orden de compra · 12 h | — | — |
| T7_ARMOR_LEATHER_SET1@3 | 2,399,993 · Brecilien · 1 h | 2,499,996 · promedio histórico · 7 d | — | 1 · 2 |
| T7_HEAD_CLOTH_SET1@1 | — | 95,064 · promedio histórico · 6 d | — | 12.3 · 3 |
| T8_2H_DUALAXE_KEEPER@2 | — | — | — | — |
| T8_2H_HAMMER@4 | — | 36,946,165 · orden de compra · 17 h | — | — |
| T8_ARMOR_PLATE_SET1@1 | 697,988 · Fort Sterling · 15 h | 560,883 · orden de compra · 4 h | — | 3.8 · 8 |
| T8_MAIN_AXE@1 | — | 1,098,955 · promedio histórico · 6 d | — | 1 · 2 |

**Cómo leerlo:** calidad normal es la calidad de cotización, no el encantamiento. Por ejemplo, T5_2H_AXE@2 significa T5.2 con calidad normal. La app no debe tomar un precio Royal como sustituto BM ni al revés. Si no hay venta Royal directa, Royal queda sin cotización; si falta una orden BM, el ranking puede presentar el promedio histórico BM, que debe identificarse como histórico y no como orden activa.

**Cruce con el proxy local:** a las 19:23 UTC consulté el endpoint local de precios para los 20 objetos en las 8 ubicaciones con calidad 1. Guardé sus 160 filas en audit/raw/prices-app-proxy-west-20-items-q1.json. Coincidieron precio de venta mínimo y compra máxima de las 160 filas con la captura directa AODP de las 19:04 UTC; no hubo diferencias de cotización.\\n\\n**Límite de la comparación visual:** no inspeccioné el DOM ni el localStorage de la interfaz porque la ventana de Brave disponible estaba en otra aplicación. La respuesta del proxy confirma los datos de red que recibe la app, pero un override manual guardado puede cambiar lo visible. No cambié ni limpié ese estado.

## 4. Cruce de cinco objetos con AlbionZvZ

Ambos lados se compararon en servidor Americas/West y calidad 1. AlbionZvZ presenta su último dato guardado por ubicación y la fecha de escaneo; AODP responde en vivo a la consulta de captura. La app elige el menor sell min Royal y el mayor buy max BM; cuando no hay buy max BM activo, su ranking usa el último promedio de historial disponible.

| Objeto | AODP directo (Royal / BM) | AlbionZvZ capturado (Royal / BM) | Resultado |
|---|---|---|---|
| Hacha T4 (T4_MAIN_SWORD) | Royal 6,345 Bridgewatch (2026-11-21 02:10Z); sin BM buy max activo. Historial BM: avg 10,843 (2026-11-19). | Royal 4,000 Thetford (2026-11-18 11:05Z); BM buy max 10,665 (2026-11-20 02:40Z). | Mismo servidor/calidad, distinta instantánea. La cotización de AlbionZvZ para Thetford no vino en la respuesta directa de AODP. En BM se comparan orden activa y respaldo histórico. |
| Hacha T5.2 (T5_2H_AXE@2) | Sin órdenes activas Royal/BM en la respuesta. Historial: Royal Brecilien avg 114,995 (2026-11-07); BM avg 153,361 (2026-11-12), fuera de la consulta de historial de 7 días del ranking. | Royal 114,996 Brecilien (2026-11-07 15:55Z); BM buy max 146,508 (2026-11-18 01:45Z). | AlbionZvZ conserva cotizaciones que la consulta directa ya no devuelve; la venta Royal casi coincide con el promedio diario, pero no es la misma métrica. |
| Daga T6.3 (T6_MAIN_DAGGER@3) | Sin sell min Royal; BM buy max 992,849 (2026-11-21 06:15Z). | Royal 949,999 Fort Sterling (2026-11-02 22:10Z); BM buy max 992,849 (2026-11-21 06:15Z). | BM coincide exactamente. La cifra Royal de AlbionZvZ es antigua y no aparece como orden activa en AODP al capturar. |
| Armadura de cuero T7.3 (T7_ARMOR_LEATHER_SET1@3) | Royal 2,399,993 Brecilien (2026-11-21 17:35Z); sin BM buy max activo. Historial BM: avg 2,499,996 (2026-11-14). | Royal 2,399,993 Brecilien (2026-11-21 17:35Z); BM buy max 2,091,942 (2026-11-19 03:40Z). | Royal coincide exactamente. BM difiere porque AODP no devolvió orden activa y el respaldo es un promedio de ventas, no una oferta de compra. |
| Hacha T8.1 (T8_MAIN_AXE@1) | Sin órdenes activas Royal/BM. Historial BM: avg 1,098,955 (2026-11-15). | Royal 1,029,999 Bridgewatch (2026-11-06 16:00Z); BM buy max 985,270 (2026-11-19 00:35Z). | AlbionZvZ conserva valores antiguos; AODP directo no trae una orden activa para estas ubicaciones en esa captura. El promedio histórico BM no equivale al buy max. |

Las fechas son UTC, tal como vienen en AODP/los datos embebidos; no son la hora de carga de la página. AlbionZvZ explica que obtiene los precios del Albion Online Data Project, guarda su última cotización por objeto/ciudad/calidad y realiza un barrido periódico de 30 minutos; además marca como antiguos los datos de más de 24 horas. Por eso la misma fuente puede mostrar resultados diferentes: la consulta directa, el último barrido almacenado y el último reporte de jugadores no tienen por qué coincidir. La documentación de AlbionZvZ también distingue explícitamente Sell min y Buy max; en Mercado Negro el dato relevante es Buy max. [Documentación del mercado de AlbionZvZ](https://www.albionzvz.com/features/marketplace).

## 5. Hallazgos y qué cambiar si vuelve a aparecer

- **TLS y host regional:** están bien en esta máquina; no desactives verificación TLS ni cambies certificados.
- **429:** es rate limiting, no TLS. Hacer requests comprimidos, agrupar IDs, respetar Retry-After/la hora de reinicio del cuerpo y reintentar con backoff.
- **Diferencias frente a AlbionZvZ:** son esperables cuando el sitio muestra un barrido almacenado, una orden antigua o una ciudad sin orden activa en la respuesta actual. Mismo servidor y calidad no garantizan la misma instantánea.
- **Métricas no equivalentes:** una orden buy_price_max no es lo mismo que history.avg_price; el historial sirve para ventas medias y Sold/day, no para afirmar que existe una orden disponible al precio medio.
- **Valores manuales de Mochi:** los overrides locales pueden prevalecer sobre la API. La auditoría no modificó dichos valores.

## Integridad y alcance

Se hicieron solicitudes GET, inspección de código y lectura de la ventana. No se cambió código, configuración ni datos de la aplicación. Se escribieron exclusivamente los artefactos solicitados en audit/raw/ y este informe. Las páginas AlbionZvZ se guardaron como HTML para preservar sus datos embebidos y permitir repetir el cotejo.


