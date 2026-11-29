# Auditoría en vivo de “Mejores para craftear” — 2026-11-21

## Carga completa AODP (Americas/West)

- Catálogo: 5.725 variantes; 837 IDs únicos de materiales; 6.562 IDs únicos de precio.
- Solicitudes agrupadas: 83 de precios (6.562 IDs, calidades 1–5) + 72 de historial (5.725 IDs, ventana de 7 días) = 155 lotes.
- Medición en la app local con respuestas reales: 142,34 s hasta `155/155`; 155 HTTP 200; 0 HTTP 429; 0 reintentos; 0 otros estados; 0 errores de consola.
- Medición directa repetida del proveedor: 122,61 s; 155 HTTP 200; 0 HTTP 429; 0 reintentos; 262.480 filas de precios y 9.568 entradas de historial.
- Una pasada previa con concurrencia 2 tardó 60,57 s, produjo 74 respuestas 429 y 38 reintentos; 36 lotes de historial terminaron con 429. Se bajó el buscador a concurrencia 1 y se añadieron 500 ms entre lotes. La segunda pasada completa no recibió 429.

## Comparación de 10 objetos con AODP y AlbionZvZ

Se consultó calidad 1 y Americas/West; AlbionZvZ respondió 200 y devolvió fila para 10/10. “Royal ZvZ/AODP” es cantidad de ciudades con dato en cada fuente; los datos positivos de AODP coinciden exactamente en precio con ZvZ.

| ID | Objeto | Royal ZvZ / AODP | Coincidencias | BM en ZvZ / AODP | Sold/day ZvZ |
|---|---|---:|---:|---:|---:|
| `T4_MAIN_SWORD` | Broadsword T4.0 | 7 / 2 | 2/2 | 10.665 / sin dato | 33,3 |
| `T4_MAIN_AXE@1` | Battleaxe T4.1 | 7 / 2 | 2/2 | 9.480 / sin dato | 96,9 |
| `T5_2H_CROSSBOW@2` | Crossbow T5.2 | 7 / 0 | 0/0 | 78.306 / sin dato | 0,1 |
| `T6_2H_HAMMER@3` | Great Hammer T6.3 | 7 / 1 | 1/1 | 929.752 / sin dato | — |
| `T7_2H_BOW@1` | Bow T7.1 | 7 / 1 | 1/1 | 207.173 / sin dato | — |
| `T8_2H_POLEHAMMER@4` | Polehammer T8.4 | 1 / 0 | 0/0 | 5.578.305 / 5.578.305 | — |
| `T8_MAIN_AXE@1` | Battleaxe T8.1 | 7 / 0 | 0/0 | 985.270 / sin dato | — |
| `T7_ARMOR_CLOTH_SET1@2` | Scholar Robe T7.2 | 6 / 0 | 0/0 | 404.240 / sin dato | — |
| `T4_2H_HAMMER` | Great Hammer T4.0 | 7 / 1 | 1/1 | 6.636 / sin dato | 23 |
| `T6_HEAD_LEATHER_SET2@4` | Hunter Hood T6.4 | 2 / 0 | 0/0 | 682.155 / sin dato | — |

En total, ZvZ tenía 58 valores Royal de ciudad y AODP 7 cotizaciones Royal actuales; las 7 coincidieron exactamente, incluyendo antigüedad redondeada al minuto. Para BM, ZvZ tenía 10 valores y AODP 1 cotización actual; esa única cotización coincidió. En los restantes casos, el endpoint actual de precios devolvió cero/fecha vacía mientras ZvZ conservaba un valor con su antigüedad. Esto apunta a retención/ventana distinta, no a un ID, servidor o calidad mezclados. El endpoint AODP de historial entrega promedios diarios (`avg_price`, `item_count`), que no reconstruyen el precio puntual antiguo de la tabla de precios. Referencia primaria: [documentación API de Albion Data Project](https://east.albion-online-data.com/api-docs).

El campo `Sold/day` no coincide siempre con `v7` de ZvZ: el buscador calcula el promedio de `item_count` de AODP para la ubicación ganadora y días con datos; `v7` es el resumen propio de ZvZ. Por eso no se comparan como si fueran el mismo agregado.

## Rendimiento de desplazamiento con AODP real

- 5.725 filas en la lista; alto del scroller 360 px; altura total 469.435 px.
- El virtualizador mantuvo 15 filas en el DOM antes y después de desplazarse hasta el final.
- 30 pasos de scroll cubrieron 469.075 px en 478,1 ms: promedio 15,94 ms/frame; máximo 26,8 ms/frame.
- Consola: 0 errores.

## Comandos de calidad

```text
npm run test:unit — tests 37; pass 37; fail 0; duration 593.78 ms.
npx tsc --noEmit — exit 0; sin salida.
npm run lint — exit 0; 0 errores, 48 warnings.
npm run build — exit 0; compilación y TypeScript correctos; 7 páginas generadas.
npm run test:e2e — 12 passed (1.6m); cero errores/advertencias de consola, errores de página, peticiones fallidas y respuestas HTTP fallidas en los casos aprobados.
```

## Datos crudos de muestra

- `raw/live-aodp-prices-10-q1.json`
- `raw/live-aodp-history-10-40d.json`
- `raw/live-aodp-samples-west.json`
- `raw/live-zvz-aodp-compare-10.json`
