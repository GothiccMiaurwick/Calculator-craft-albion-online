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
| `src/components/fix.js`, `fix-planner.js` | Scripts manuales no importados por la app, pero podrían servir como herramientas locales; contienen rutas absolutas antiguas y mutaciones de archivos si se ejecutan. Conservar hasta confirmar que no son útiles. |
| `src/lib/i18n.ts` claves `enchanter`, `cooking`, `refiner` | No se hallaron usos fuera de sus definiciones; verificar consumidores indirectos/tipados antes de quitarlas. |
| `.codex-dev-server.log`, `.codex-dev-server-error.log` | El servidor local puede seguir escribiéndolos; no borrarlos mientras esté activo. |
| Clases CSS de los módulos activos | Búsqueda estática no prueba con seguridad nombres construidos/dinámicos; no eliminar clases en lote. |
| Dependencias `clsx`, `lucide-react`, `nanoid`, `use-debounce` | Todas se importan en componentes activos; no hay dependencias manifiestamente sobrantes. |

## Fuera de alcance/protegido

- `src/lib/calcEngine.ts`, proxies/API, caché, agrupación, concurrencia y reintentos: protegidos por el pedido.
- `archive/`, `audit/` y datos crudos: conservar.
- Archivos ya marcados como eliminados en el árbol de trabajo antes de esta revisión (`Flipper`, `SpecialtyTools`, `flipping.ts`, `src/app/page.module.css`): cambios preexistentes; no restaurar ni incluir en esta tarea.

## Observaciones de rendimiento para fase 2

- `src/app/page.tsx` carga estáticamente las tres vistas principales.
- `ProfitFinder.tsx` construye 5,725 candidatos y recalcula filas; la prioridad visual ya separa el tier/encantamiento activo y el resto corre en lotes de 40 con `setTimeout(0)`.
- El `onScroll` del virtualizador actualiza estado en cada evento sin `requestAnimationFrame`.
- El filtro y ordenamiento completo se calculan en `useMemo` en el hilo principal.
- El panel de contexto global publica un objeto nuevo en cada render; los consumidores usan el contexto global. Una división amplia de contextos aumenta riesgo, así que se evita salvo que una traza confirme que es el cuello de botella.
- Hay transiciones `all` en CSS activo; se cambiarán únicamente por propiedades equivalentes y explícitas para reducir trabajo de estilo sin alterar apariencia ni animaciones previstas.
