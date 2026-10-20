# Comparativa de calculadoras y datos de mercado de Albion Online

**Fecha de revisión:** 19 de octubre de 2026. **Región medida:** West (Américas). **Alcance:** auditoría estática del código de Mochi Craft, revisión de las funciones públicas de cinco herramientas y una captura independiente de AODP. No se modificó el código de la aplicación.

## Resumen ejecutivo

La captura directa de AODP respondió HTTP 200 con 320 filas para 40 IDs y ocho mercados/localidades consultados. En esta fotografía, 96 filas tuvieron al menos una orden activa con hora válida; 224 (70%) no tuvieron precio activo utilizable. De las 96 filas activas, 5 (5,2%) tenían una marca de tiempo menor a una hora y todas tenían menos de 24 horas. La fotografía es una muestra puntual: no demuestra latencia de la API ni la frescura que cada competidor muestra a sus usuarios. La serie de observación horaria sigue en curso y sus resultados se añadirán al terminar.

No hay suficientes mediciones homogéneas de los sitios rivales para declarar un ganador de exactitud o actualización. Sus páginas documentan funciones y fuentes; las cifras de precio deben comprobarse directamente en cada interfaz y al mismo instante.

La auditoría del código detectó riesgos relevantes para la rentabilidad calculada: tasa de retorno de ciudad fijada en 24,8% (valor de ciudad especialista, no una ciudad genérica), exclusión del primer crafteo al estimar retornos, falta de una tarifa de estación por receta y diferencias potenciales entre impuesto/beneficio de tarjeta y cálculo principal del planificador. Estas conclusiones describen el código revisado, no cambios aplicados.

## Método y límites

- Muestra de 40 IDs: equipo, recursos refinados, artefactos y libros; tiers y encantamientos representados en [muestra.json](muestra.json). Se consultó West en ocho ubicaciones, calidad 1.
- Captura guardada en [raw/2026-10-19T07-07-35-083Z.json](raw/2026-10-19T07-07-35-083Z.json). Las marcas `0001-01-01` y precios cero son sentinelas de ausencia de orden, no cotizaciones.
- Un precio de API comunitaria depende de escaneos aportados por jugadores; no equivale a todos los listados del mercado ni garantiza liquidez. AODP documenta endpoints por región y datos aportados por clientes. [AODP API](https://pow.east.albion-online-data.com/api), [AODP Developer](https://www.albion-online-data.com/developer).
- No se logró extraer, de forma sincronizada y reproducible, una respuesta de precio desde cada web comparada. Por tanto, no se atribuyen diferencias numéricas ni se inventan precios rivales. La hoja [observaciones-sitios.json](observaciones-sitios.json) registra lo que cada sitio declara y lo que queda pendiente de medir.
- La serie de una hora repite el muestreo cada cinco minutos. Mide cambios observados en AODP, no la hora de actualización de la caché de cada herramienta. La duración efectiva y número final de capturas se documentarán al concluir.

## Herramientas revisadas

| Herramienta | Funciones/fuentes declaradas en su página | Qué se pudo comparar | Límite |
|---|---|---|---|
| Mochi Craft | Código local: calculadora, planificador, datos de mercado por API/proxy, flip y datos de edad de precio. | Revisión estática de código y captura AODP separada. | No se hizo recorrido interactivo completo de producción ni comparativa sincronizada con la UI. |
| Albion Codex | Mercado, black market, filtros por servidor/tier/encantamiento/calidad y marcas de datos; declara datos comunitarios y cliente Codex. [Mercado](https://www.albioncodex.com/silver/market), [Black Market](https://www.albioncodex.com/silver/black-market). | Página y documentación pública. | No se guardó respuesta de precio sincronizada ni se midió caché. |
| ScanAlbion | Calculadora de crafteo, refinado, comprobador de precios y escáner BM; su página declara AODP/NATS y selector de servidor. [Calculadora](https://scanalbion.com/tools/crafting-calculator). | Funciones declaradas. | Sin prueba de casos ni captura directa comparable. |
| Albion Free Market | Planes de crafting/refinado, fuentes de precio seleccionables, RRR, foco, fees, specs, journals y listas. [Crafting](https://albionfreemarket.com/crafting). | Funciones declaradas; guía de fees. | No se midieron precios de UI. |
| AlbionUtil | Herramientas de crafting/planner, journals, foco, tarifas e impuestos declarados. [Sitio](https://albionutil.com/en). | Funciones declaradas. | La etiqueta de impuestos en el texto público requiere verificación en la calculadora interactiva; no se infiere que el motor use esa etiqueta. |
| Albion Analyser | Landing anuncia crafting, city flipping, región, AODP y escaneo privado. [Sitio](https://albionanalyser.com/). | Funciones declaradas. | Sin test autenticado ni respuesta de precio comparativa. |

La consulta puntual que el usuario había compartido de Albion Online Tools no pudo cargarse en la herramienta de navegación y queda sin medir: [consulta del item](https://albiononlinetools.com/economy/item.php?itemPrice=T4_ARMOR_LEATHER_SET2%402&server=west).

## Fotografía de mercado observada

| Métrica | Resultado |
|---|---:|
| IDs consultados | 40 |
| Localidades | 8 |
| Filas devueltas | 320 |
| Filas con alguna orden positiva y timestamp utilizable | 96 (30%) |
| Filas sin precio/fecha activa | 224 (70%) |
| Órdenes activas con timestamp <15 min | 0/96 |
| <1 hora | 5/96 (5,2%) |
| <24 horas | 96/96 (100%) |
| >24 horas | 0/96 |

Porcentaje por fila: se toma la fecha más reciente entre compra/venta que tenga precio positivo. No se usa la fecha centinela ni un timestamp sin orden activa. La ausencia de órdenes es un resultado válido, no un error de cálculo.

Ejemplos de la captura: `T4_2H_DUALAXE_KEEPER` tuvo ofertas distintas entre Caerleon y Mercado Negro; `T6_BAG@2` mostró cotizaciones cruzadas entre mínimo de venta y máximo de compra. Esa anomalía puede ocurrir por órdenes independientes/escaneos asincrónicos; antes de tratarla como arbitraje debe confirmarse la profundidad, volumen y frescura. Ver los datos crudos para números y tiempos exactos.

## Canasta común del planificador

La canasta está definida en [canasta-planner.json](canasta-planner.json): 12 productos, 100 unidades cada uno; compra de insumos en Bridgewatch, venta objetivo al Mercado Negro y una venta secundaria en Martlock; premium activado. Incluye equipo base, encantado y T8, además de armas, bolsas y capas. La captura AODP no incluye tarifas de estación ni una tasa de llenado/volumen garantizada, por lo que no se puede entregar un ranking fiable de rentabilidad final para toda la canasta. Las ubicaciones y supuestos no se deben interpretar como recomendación de ruta.

| Prueba | Resultado |
|---|---|
| Mismo ID, tier, encantamiento, calidad y región en cada herramienta | No completada: no se obtuvo extracción directa de cotizaciones homogéneas de las webs. |
| Ranking común por beneficio neto | Pendiente de observaciones de interfaz y tarifa de estación. |
| Foco vs. sin foco | Fórmula auditada en código/wiki; el retorno depende de la ciudad/taller y datos del personaje. |
| Fill probability/liquidez | No comparable con esta muestra de precio mínimo/máximo. |

## Auditoría de fórmulas en Mochi Craft

### Retorno de recursos

El código de retorno de ciudad usa 24,8% y 47,9% como base/foco. La tabla comunitaria de RRR distingue una ciudad real con bono de crafting (24,8%/47,9%) de una ciudad real genérica (15,3%/43,5%); por ello, 24,8% solo es apropiado si la localización y el tipo de crafting dan ese bono. [Referencia de fórmula RRR](https://wiki.albiononline.com/wiki/Resource_return_rate), [guía Codex](https://www.albioncodex.com/guides/albion-online-return-rate-explained). Confirmar en la estación del juego los valores vigentes y los bonos diarios.

Además, `calcEngine` descuenta retornos solo de los materiales de crafteos posteriores al primero. Para una estimación esperada de una tanda, esto omite el retorno estadístico del primer crafteo y sobreestima el costo; para una sola unidad calcula retorno cero. La devolución material real se redondea por lotes, así que conviene distinguir estimación esperada de simulación entera/conservadora. Es un hallazgo para corregir en una ronda autorizada; el código se dejó intacto.

### Impuestos y tarifas de estación

La calculadora combina tasas de venta de 4%/8% con 2,5% en el camino de premium/no premium. Esa combinación corresponde al caso de publicar una orden de venta con impuesto de venta y tarifa de publicación; una venta instantánea a una orden de compra no paga la tarifa de publicación. El flip usa venta instantánea y solo el impuesto, por lo que esa ruta es coherente con ese modo. [Guía de tasas de mercado](https://www.albionledger.net/guides/market-tax).

La calculadora principal no incorpora la tarifa de uso de estación por receta; el campo de costos extra es manual y no calcula nutrición, valor del objeto ni tarifa específica. La fórmula documentada es nutrición = valor del objeto × 0,1125 × cantidad; tarifa = nutrición × tarifa de estación / 100. [Guía de tarifas de crafting](https://albionfreemarket.com/articles/view/how-crafting-station-fees-are-calculated-in-albion-online). Sin esa tarifa el beneficio neto puede quedar sobreestimado.

### Planificador, precios y diarios

- El cálculo global del planificador y la tarjeta de beneficio por fila pueden tomar tasas de impuesto de estados distintos (preferencias globales vs. tasa guardada en la fila). Hay riesgo de que cifra y desglose no coincidan.
- Los precios iniciales de diarios están configurados localmente; no tienen una actualización pública equivalente ni fecha de API en el flujo revisado. El retorno de diarios es por ello sensible a valores manuales desactualizados.
- En el cálculo de inversión, el monto puede reflejar costo de insumos tras retorno esperado, no necesariamente el efectivo inicial necesario para comprar todos los insumos antes de recuperar retornos.
- Las órdenes más baratas/más altas no expresan liquidez, cantidad disponible, competencia ni probabilidad de ejecución.

## Resultado de Flip

En la implementación revisada, el escenario es comprar al mínimo de venta de una ciudad Royal y vender instantáneamente al máximo de compra del Mercado Negro. Calcula el impuesto de venta (4% premium/8% sin premium), no agrega tarifa de publicación y admite costo de transporte manual. Eso concuerda estructuralmente con una venta instantánea. El margen es beneficio sobre inversión. No vi modelada la profundidad de orden, probabilidad de llenado, transporte temporal/riesgo, ni variación por calidad; un margen positivo no asegura una operación realizable.

No se efectuó una prueba interactiva de todos los casos límite ni una validación de interfaz en producción. Casos que deben probarse con cotizaciones reales y unit tests: precio nulo/cero, buy superior a sell (orden cruzada), falta de mercado BM, timestamp antiguo, fee de transporte mayor al beneficio y cambio premium. Los escenarios concretos y espacio para datos se registran en [observaciones-paginas.template.json](observaciones-paginas.template.json).

## Recomendaciones priorizadas

1. **P0 — Corregir y definir el retorno:** usar tasa según ciudad/taller/bono seleccionados y modelo de lote explícito; comparar contra el panel de crafting del juego.
2. **P0 — Aclarar tipo de venta e impuestos:** separar instantánea, orden publicada, impuesto de venta y tarifa de publicación en toda calculadora/planificador.
3. **P1 — Tarifa de estación:** pedir/consultar fee y valor de receta; mostrarlo dentro del costo neto, no escondido en un valor extra.
4. **P1 — Frescura y ausencia:** conservar por separado buy/sell timestamp, fuente/región y “sin datos”; marcar cotizaciones viejas y valores cruzados.
5. **P1 — Planificador consistente:** compartir una única función de cálculo/tasa/impuesto entre el total y cada fila; etiquetar efectivo inicial versus costo neto esperado.
6. **P2 — Captura sincronizada:** para comparar herramientas, cargar 12 productos de la canasta en las cinco páginas con mismos servidor/ciudad/calidad, registrar bid/ask y hora de cada web, repetir 5 minutos por 1 hora y adjuntar captura/CSV. No se rankea exactitud hasta tenerlo.
7. **P2 — Flip realista:** añadir volumen disponible/umbral mínimo y advertir si el precio es viejo o la orden está cruzada; evaluar ruta y tiempo manualmente.

## Fuentes

- [AODP API regional](https://pow.east.albion-online-data.com/api) y [Developer](https://www.albion-online-data.com/developer).
- [Albion Codex mercado](https://www.albioncodex.com/silver/market) y [Mercado Negro](https://www.albioncodex.com/silver/black-market).
- [ScanAlbion crafting](https://scanalbion.com/tools/crafting-calculator), [Albion Free Market](https://albionfreemarket.com/crafting), [AlbionUtil](https://albionutil.com/en), [Albion Analyser](https://albionanalyser.com/).
- [Retorno de recursos](https://wiki.albiononline.com/wiki/Resource_return_rate), [tasas/impuestos de mercado](https://www.albionledger.net/guides/market-tax), [tarifas de estación](https://albionfreemarket.com/articles/view/how-crafting-station-fees-are-calculated-in-albion-online).

**Integridad:** este informe separa captura propia, revisión de código, declaraciones comerciales y cuestiones sin medir. No se cambiaron archivos de la aplicación ni se ejecutaron tests del producto como parte de esta comparativa.
