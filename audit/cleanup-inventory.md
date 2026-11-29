# Inventario de limpieza — fase 1A

Revisión estática previa a borrados. Se respetan `archive/`, `audit/`, respuestas crudas y el motor de cálculo.

## Seguro de eliminar

| Elemento | Evidencia | Acción propuesta |
| --- | --- | --- |
| `src/components/Calculator.css` | Ningún import/referencia encontrado; la Calculadora importa `Calculator.module.css`. | Eliminado en commit `556955a`. |
| `src/components/Sidebar.css` | Ningún import/referencia encontrado; la barra lateral importa `Sidebar.module.css`. | Eliminado en commit `556955a`. |

## Revisar antes de eliminar

| Elemento | Motivo |
| --- | --- |
| `src/components/fix.js`, `fix-planner.js` | Scripts manuales sin llamadas desde app, scripts ni documentación operativa; contenían rutas absolutas antiguas y mutaciones de archivos. Eliminados en esta revisión por petición explícita. |
| `src/lib/i18n.ts` claves `enchanter`, `cooking`, `refiner`, `focusEfficiency`, `silverPerFocus` | Se comprobó que no tenían referencias; se quitaron en esta revisión. |
| `.codex-dev-server.log`, `.codex-dev-server-error.log` | El servidor local puede seguir escribiéndolos; no borrarlos mientras esté activo. |
| Clases CSS de los módulos activos | Búsqueda estática no prueba con seguridad nombres construidos/dinámicos; no eliminar clases en lote. |
| Dependencias `clsx`, `lucide-react`, `nanoid`, `use-debounce` | Todas se importan en componentes activos; no hay dependencias manifiestamente sobrantes. |

## Fuera de alcance/protegido

- `src/lib/calcEngine.ts`, proxies/API, caché, agrupación, concurrencia y reintentos: protegidos por el pedido.
- `archive/`, `audit/` y datos crudos: conservar.
- Archivos ya marcados como eliminados en el árbol de trabajo antes de esta revisión (`Flipper`, `SpecialtyTools`, `flipping.ts`, `src/app/page.module.css`): cambios preexistentes; no restaurar ni incluir en esta tarea.

## Observaciones de rendimiento actuales

- `src/app/page.tsx` usa importación dinámica para las vistas secundarias.
- `ProfitFinder.tsx` construye 5,725 candidatos; prioriza el tier/encantamiento activo, carga la selección filtrada de forma dirigida y procesa el resto en porciones de hasta 6 ms con `setTimeout(0)`.
- El `onScroll` del virtualizador consolida actualizaciones con `requestAnimationFrame` y cuantiza a filas de 58 px cuando no hay una fila expandida.
- El filtro y ordenamiento completo se calculan en `useMemo` en el hilo principal.
- El panel de contexto global publica un objeto nuevo en cada render; los consumidores usan el contexto global. Una división amplia de contextos aumenta riesgo, así que se evita salvo que una traza confirme que es el cuello de botella.
- Se quitaron las transiciones `all` y las transiciones de propiedades que cambian el layout; los indicadores de progreso animan `transform: scaleX(...)`.

## Estado de la revisión actual

- Se eliminaron las claves de traducción sin uso indicadas arriba y el archivo `src/app/page.css`, que no tenía importadores.
- `fix.js` y `fix-planner.js` se eliminaron: no estaban conectados a la app, a `package.json` ni a documentación operativa y contenían rutas absolutas antiguas con escritura de archivos.
- Se conservaron `archive/`, datos de auditoría, archivos de log y clases CSS por su posible uso local o por nombres generados dinámicamente.
- Las dependencias directas (`clsx`, `lucide-react`, `nanoid`, `next`, `react`, `react-dom`, `use-debounce`) tienen importaciones activas en el proyecto.
- Revisión inicial de lint: 47 advertencias (25 `<img>`, 17 símbolos sin uso y 5 dependencias de hooks). En esta tarea se retiraron los símbolos muertos y se corrigieron dependencias con datos omitidos; las advertencias visuales de `<img>` permanecen deliberadamente fuera del alcance.
