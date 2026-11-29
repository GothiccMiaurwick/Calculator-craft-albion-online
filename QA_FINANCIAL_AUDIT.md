# Mochi Craft: auditoría financiera y QA

Ejecución local, 17 de noviembre de 2026. La captura comparable disponible es AODP West del 19 de octubre de 2026, por lo que sus cotizaciones están fuera del umbral de 60 minutos y no se deben usar como precios actuales.

## Cambios y pruebas

| Hallazgo confirmado | Código | Corrección | Prueba |
|---|---|---|---|
| RRR de ciudad especializada se usaba como ciudad genérica | `src/lib/gameConstants.ts`, `src/lib/returnRates.ts` | Centralizado modelo de bono ciudad / sin bono / HO por calidad y poder. Default ciudad genérica: 15,3% sin foco. | tabla de tasas ciudad/HO |
| Se omitía retorno del primer craft | `src/lib/calcEngine.ts:getRequiredPurchaseQuantity`, `calculateCrafting` | Retorno esperado sobre toda la tanda; modo conservador redondea retornos hacia abajo por lote. | 1, 10 y 100 crafts; agregado de materiales |
| Impuesto y tarifa de publicación se mezclaban para venta instantánea | `src/lib/gameConstants.ts`, `src/lib/calcEngine.ts`, `src/lib/flipping.ts` | Impuesto separado de setup fee; instantánea solo impuesto; orden de venta añade 2,5%. | premium/no premium × instantánea/orden |
| Estación omitida y valor del objeto desconocido | Calculadora, planificador y taller; `calculateStationUsageFee` | Fee como costo separado cuando valor de objeto y tarifa se introducen manualmente; si falta alguno, queda excluida y avisada. | ejemplo manual 384 × 0,1125 × 500 / 100 = 216 S |
| Precios cero/fechas centinela y antigüedad | `src/lib/api.ts`, `src/components/PriceAge.tsx` | Cotización inválida se normaliza a cero interno (sin precio); estados fresh/aging/stale/missing y timers por cotización. | cero, fecha `0001`, faltantes, futuro, aging y stale |
| Board podía recomendar resultados viejos; Flipper admitía cotizaciones antiguas | `src/components/Calculator.tsx`, `src/components/Flipper.tsx` | Board conserva el dato visible pero lo saca de la cuenta rentable; Flipper excluye quote stale/missing. Avisos para orden cruzada y transporte. | E2E de calculadora y Flipper; freshness unit test |
| Riesgo de resultados derivados obsoletos al cambiar preferencias | `src/components/Calculator.tsx` | Actualizadas dependencias de memos para precio, impuesto, retorno, modo de venta y estación. | TypeScript, tests y E2E |
| Diferencia entre caja inicial y costo neto | `src/lib/calcEngine.ts`, `Calculator.tsx`, `Planner.tsx` | Muestra efectivo sin retorno y costo tras retornos; margen sobre costo neto y ROI sobre efectivo inicial. | cálculo manual y planner sum |
| Diarios hardcodeados | `src/app/database/page.tsx`, `src/lib/AppContext.tsx` | Actualización API con marca temporal por lado y cambios manuales fechados (si el endpoint devuelve el ID). | recorrido E2E general; no hay test automatizado aislado de edición de diario |
| Liquidez inferida de máximo/mínimo | board y Flipper | Aviso explícito: precios API no garantizan profundidad/ejecución. La API usada no devuelve profundidad. | aviso visible / E2E |

## Cálculos manuales reproducibles

Son fixtures para verificar la aritmética y las recetas, **no precios de mercado ni recomendaciones**. No se sustituyen los precios faltantes de AODP con estos valores.

1. **T4_MAIN_SWORD, 1 craft** — receta: 16 lingotes y 8 cueros. Fixture de insumos: 100 S y 50 S; venta 5.000 S; ciudad genérica sin foco 15,3%; Premium y venta instantánea. Bruto = 16×100 + 8×50 = 2.000. Retorno esperado = 2.000×15,3% = 306. Costo neto = 1.694. Impuesto = 5.000×4% = 200. Beneficio = 5.000−200−1.694 = **3.106 S**. Caja inicial = 2.000 S.
2. **T5_BAG, 100 crafts** — receta: 8 telas y 8 cueros. Fixture: tela 100 S, cuero 50 S, venta 2.000 S/unidad; ciudad con bono 24,8%; Premium, orden de venta. Bruto = 100×(8×100 + 8×50) = 120.000. Retorno = 29.760. Neto de insumos = 90.240. Ingreso bruto = 200.000; impuesto 8.000 y setup 5.000; ingreso neto = 187.000. Beneficio = **96.760 S**; caja inicial = 120.000 S.
3. **T8_2H_DUALAXE_KEEPER@2, 1 craft** — receta: 20 lingotes .2, 12 tablas .2 y 1 artefacto. Fixture: 500 S, 300 S y 10.000 S; venta 30.000 S; ciudad genérica con foco 43,5%; Premium instantánea. Bruto = 10.000 + 3.600 + 10.000 = 23.600. Retornan solo recursos refinados: 13.600×43,5% = 5.916. Costo neto = 17.684. Impuesto = 1.200. Beneficio = **11.116 S**; caja inicial = 23.600 S.

## Canasta de 12 objetos: comparativa

La plantilla está en `comparativa/canasta-planner.json` (100 unidades, Premium, Bridgewatch, venta BM o Martlock). No se publica un antes/después de ganancias como si fuese válido: la única captura de mercado disponible es del 19/10/2026, las cotizaciones están vencidas al 17/11/2026 y el conjunto no contiene todos los insumos de las recetas. También carece de volumen y tarifa de estación vigente. Con la regla de QA acordada, una cifra calculada con esos huecos sería engañosa.

| Item | Antes | Después | Cambio atribuible | Estado de datos |
|---|---:|---:|---|---|
| T4_MAIN_SWORD | N/D | N/D | No calculable sin cotización vigente e insumos completos | Sin dato actual |
| T4_2H_DUALAXE_KEEPER | N/D | N/D | No calculable | Sin dato actual |
| T4_ARMOR_PLATE_SET1@1 | N/D | N/D | No calculable | Sin dato actual |
| T5_BAG | N/D | N/D | No calculable | Sin dato actual |
| T5_CAPE@1 | N/D | N/D | No calculable | Sin dato actual |
| T6_BAG@2 | N/D | N/D | No calculable | Sin dato actual |
| T6_2H_DUALAXE_KEEPER@2 | N/D | N/D | No calculable | Sin dato actual |
| T7_ARMOR_PLATE_SET1 | N/D | N/D | No calculable | Sin dato actual |
| T7_2H_DUALAXE_KEEPER@3 | N/D | N/D | No calculable | Sin dato actual |
| T8_CAPE | N/D | N/D | No calculable | Sin dato actual |
| T8_ARMOR_PLATE_SET1@2 | N/D | N/D | No calculable | Sin dato actual |
| T8_2H_DUALAXE_KEEPER@2 | N/D | N/D | No calculable | Sin dato actual |

## Supuestos y procedencia de constantes

- RRR por defecto: ciudad genérica, sin bono ni foco (**15,3%**). Ciudad especializada, foco, HO, calidad, poder y bonus diario son opciones explícitas.
- Venta predeterminada: orden de venta, preserva el comportamiento previo; Instantánea es seleccionable. Premium se toma de preferencias guardadas.
- Tarifa de estación predeterminada: sin valor. No se inventa tarifa ni Item Value; deben copiarse del panel de crafting del juego.
- La página denominada Albion Online Wiki (`wiki.albiononline.com`) es comunitaria y no documentación oficial de SBI. Allí se verificaron la fórmula RRR y los ejemplos 15,3/43,5/24,8/47,9. La fuente oficial consultada para tasas de mercado es antigua; tasas actuales quedan marcadas `currentValuesVerified: false` en `gameConstants.ts`.
- La fórmula de nutrición/estación también queda marcada como no verificada por fuente oficial actual. Item Value no estaba presente en la respuesta consultada del endpoint GameInfo.

## Validación ejecutada

- `npm test`: 13 tests aprobados.
- `npx tsc --noEmit`: aprobado.
- `npm run lint`: 0 errores; 40 warnings del código preexistente de hooks/imágenes y variables no usadas.
- `npm run build`: aprobado.
- `npm run test:e2e`: 12/12 aprobados, incluyendo búsqueda, modal, tema Cerezo, cotizaciones, Flipper, recuperación de datos corruptos y anchos 360–1920 px; consola/errores de página/red vacíos en los recorridos instrumentados.

