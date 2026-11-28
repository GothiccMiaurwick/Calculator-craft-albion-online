# Medición de rendimiento — antes de optimizar

Fecha de captura: 2026-11-28 (America/Bogota). Build Next.js 16.2.3/Turbopack de producción.

## Tamaño de los recursos iniciales

Los tamaños incluyen JS, CSS y fuentes referenciados por cada HTML exportado; gzip calculado localmente a nivel 9.

| Ruta | Recursos descargados sin comprimir | Gzip aproximado |
| --- | ---: | ---: |
| `/` (buscador/ProfitFinder) | 1,111,608 bytes | 326,940 bytes |
| `/database` | 935,405 bytes | 283,514 bytes |

El análisis de chunks Turbopack mostró como mayores archivos: `0uf78y96pfdwb.js` 227,528 B; `176zbw-0bker5.js` 179,966 B; `0_uqb.heo2q6r.js` 147,087 B; `03~yq9q893hmn.js` 112,594 B; `0dx682.v-l5wg.css` 109,188 B; `0qr.zsyua.1wm.js` 75,631 B; `0dd57it3c33zc.js` 57,903 B; `16mtcdhta419p.js` 53,145 B; `05yucvxgwf4_-.js` 43,846 B; siguiente chunk cercano: `0a~_uq-rxhg5h.js` 20,466 B. Los nombres anonimizados de Turbopack no identifican de forma fiable un paquete npm; la fuente más clara del JS inicial es que `src/app/page.tsx` importa estáticamente Calculadora, Planner y ProfitFinder.

## Inicio y carga de precios

- Build de producción de referencia: compilación 5.4 s; chequeo TS 8.0 s; build completo exitoso.
- En una prueba local de desarrollo de perfil limpio, el navegador registró 55/83 lotes de precios a los 10 s; a los 45 s la tabla ya tenía filas pero las cotizaciones seguían vacías. Las solicitudes al proxy daban 502 por fallo TLS hacia AODP. Esta medición representa el caso sin datos de mercado, no un tiempo exitoso de carga en caché.
- La visita con caché de 11.1 s indicada en el pedido no se pudo reproducir de forma aislada: la prueba de red tuvo perfil temporal vacío y AODP no respondió. El código hace una lectura prioritaria de IndexedDB y otra lectura completa posterior; no se añadió instrumentación de la app para atribuir ese valor a IndexedDB, cálculo o render.
- En traza dev durante compilación y solicitudes fallidas: promedio de frame 30.81 ms, máximo 533.3 ms; 101 tareas largas (>50 ms). Es una referencia ruidosa de arranque, no una medición limpia de scroll.

## Lighthouse y límites de medición

- Lighthouse móvil en Brave: score 45; FCP 1.1 s; LCP 21.1 s; Speed Index 2.2 s; TBT 65,970 ms; CLS 0; Interactive 80.5 s. Los valores de LCP/TBT reflejan el escenario de desarrollo y espera de peticiones de mercado fallidas, por lo que no describen el build de producción con API disponible.
- Lighthouse desktop no pudo completar la conexión DevTools a Brave (`Failed to fetch browser webSocket URL .../json/version`).
- El proyecto no tenía una sesión React Profiler automatizada; no se reporta un conteo de commits/rerenders como si se hubiera medido.
- AODP falló en esta máquina con Schannel `SEC_E_NO_CREDENTIALS (0x8009030E)`. No se modificó la validación TLS ni el proxy para sortearlo.

## Comandos de línea base

- `npm run build`: PASS.
- `npx tsc --noEmit`: PASS, salida vacía.
- `npm run lint`: PASS, 0 errores y 0 warnings.
- `npm run test:unit`: PASS, 37/37.
- `npm run test:e2e`: inició correctamente y pasó al menos las primeras pruebas; el proceso de ejecución no entregó resumen final y se considera incompleto. Se repetirá al final.
