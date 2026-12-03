# Volcano Vibes · POS (prototipo)

## Estructura
- `index.html` — **Punto de venta**: catálogo por categorías, órdenes abiertas por mesa o cliente y cobro.
- `gastos.html` — **Gastos**: registro de compras de insumos (precio siempre digitado a mano), con su propio reporte diario/mensual y exportación a PDF/Excel.
- `ventas.html` — **Ventas y reportes**: resumen financiero, historial de ventas por turno, consolidado mensual por producto y exportación PDF/Excel.
- `registros.html` — **Cierre de caja y turno**: caja de cierre e historial de registros por turno.
- `store.js` — catálogo de productos, insumos y persistencia compartida por las pantallas.
- `pos.js` / `gastos.js` / `ventas.js` / `registros.js` — lógica de cada pantalla.
- `style.css` — estilos de toda la app.

## Cómo probarlo
1. Descomprime el `.zip` y abre `index.html` en el navegador (o arrastra la carpeta a Netlify Drop).
2. Presiona **Nueva orden** e ingresa el número de mesa o el nombre del cliente. También puedes iniciar una orden al agregar el primer producto.
3. Filtra por categoría y toca "+" para agregar productos. Las órdenes abiertas se guardan automáticamente; puedes cambiar de mesa seleccionando otra orden y regresar después.
4. Ajusta cantidades, quita productos o cancela la orden desde el panel de orden actual.
5. Presiona **Cobrar** y selecciona efectivo, tarjeta, SINPE o pago combinado. Solo al confirmar el pago se registra la venta.
6. Las órdenes pendientes no aparecen en **Ventas y reportes** hasta cobrarse. Para cerrar el turno primero debes cobrar o cancelar todas las órdenes abiertas.

## Cómo se resolvió el problema de la ventana en blanco
En vez de abrir una ventana nueva (`window.open`) y escribirle el tiquete después —que es la causa típica del popup en blanco—, la factura vive **oculta dentro de la misma página** (`#printTicket`). Al cobrar, se llenan sus datos en el DOM (ya renderizados) y solo entonces se llama a `window.print()`. Una regla `@media print` oculta todo lo demás y muestra únicamente el tiquete, del ancho de una impresora térmica (78mm). No hay ventana emergente que pueda quedar a medio cargar.

## Cómo funciona el registro de ventas
- Firestore es la fuente de verdad para `vv_open_orders` (órdenes pendientes), `vv_day_sales` (ventas del turno activo), `vv_archive` (ventas archivadas), gastos, cierres, turno abierto y secuencia de facturas.
- Las órdenes abiertas se sincronizan entre dispositivos y se eliminan de la lista al cobrarse o cancelarse; solo las órdenes cobradas se incorporan a las ventas y reportes.
- El documento compartido conserva la ruta existente `volcano_vibes/admin`; las ventas históricas guardan el nombre y precio del producto como parte de cada fila, por lo que quitar un producto del catálogo no borra ventas anteriores.
- `localStorage` conserva una caché del último estado remoto y una cola de operaciones pendientes (`vv_pending_operations`). Un cobro o gasto solo se confirma en pantalla cuando la transacción remota se confirma. Si el resultado de una operación queda incierto, se conserva el carrito y puede reintentarse con el mismo identificador para evitar duplicados.
- El catálogo y los insumos se leen de Firestore. Al iniciar, la aplicación sincroniza `vv_products` con el catálogo definido en `store.js`, así se reflejan cambios de precios, productos agregados y productos eliminados incluso si Firestore ya tenía un catálogo anterior. Si `vv_supplies` no existe en un documento ya creado, lo agrega de forma aditiva. La sincronización del catálogo solo modifica `vv_products`; no modifica ventas, gastos, cierres ni turnos existentes.
- El cobro acepta efectivo, tarjeta, SINPE o pago combinado. En el combinado se distribuye el total entre dos o tres métodos y la suma debe coincidir exactamente con el total; el detalle se guarda en cada línea de la venta para que las cifras por método sean correctas en el resumen financiero, PDF y Excel. Las ventas anteriores no se modifican.
- **Historial de ventas por turno** permite filtrar por turno y método de pago, consultar facturas, líneas de producto y el total por método, y ver el detalle con factura, hora, cantidad e importe. Las facturas y sus líneas se cuentan por separado; los pagos combinados se cuentan una sola vez por factura.
- El **Histórico y consolidado mensual** conserva ventas archivadas de meses anteriores y permite elegir el mes a consultar y descargar su informe en PDF o Excel, con resumen y detalle por turno, consolidado por producto y total del mes. En el PDF, la caja de cierre aparece una sola vez debajo de las ventas de cada turno. Un turno cerrado se contabiliza en el mes de su cierre, aunque haya comenzado el último día del mes anterior; el detalle conserva las fechas reales de las ventas. El resumen financiero superior sigue mostrando únicamente el mes actual.
- En el resumen mensual, los gastos y aportes asociados al turno también se suman en el mes de cierre. Sus fechas originales siguen visibles y no se agregan al detalle de ventas por turno. Los aportes nuevos quedan asociados al turno abierto al registrarse; los aportes históricos sin turno asociado se vinculan al cierre solo si su hora de creación coincide inequívocamente con un turno cerrado; de lo contrario conservan el mes de su fecha.

## Cómo funciona la pantalla de Gastos
- Los gastos usan campos separados (`vv_expense_day` y `vv_expense_archive`) en el estado compartido de Firestore; no se mezclan con los registros de venta.
- Los "insumos frecuentes" son solo atajos con el nombre del producto — nunca traen un precio fijo, porque el precio de cada compra lo escribe siempre la persona encargada.
- El botón "Registrar gasto" no deja guardar una fila sin precio.
- "Cerrar día" funciona igual que en Ventas y reportes: manda los gastos de hoy al consolidado mensual.

## Resumen financiero (ganancia neta)
En "Ventas y reportes" ahora hay un panel **Resumen financiero** que resta los gastos registrados en Gastos a las ventas, mostrando "Ganancia neta" tanto de hoy como del mes en curso (las dos, no solo una — así se ve completo de un vistazo, como en cualquier reporte de caja diario/mensual). El PDF y el Excel que exportas desde ahí ahora también incluyen, arriba de la tabla de detalle, los tres montos: Ventas totales, Gastos totales y Ganancia neta — del período que tengas seleccionado (día o mes).

### Aportes de inversión
- En **Ventas y reportes**, cualquier usuario que ya tenga acceso a la pantalla puede registrar aportes indicando socio, monto entero positivo, fecha y descripción de hasta 500 caracteres. El socio se precarga con el usuario actual.
- El historial se ordena por fecha; solo se puede editar la descripción y los aportes anulados permanecen tachados, pero no se incluyen en los cálculos.
- El resumen suma aportes de hoy y del mes por fecha, y muestra el total con inversión. También presenta total vigente por socio y su porcentaje de participación.
- El PDF conserva las filas de inversión en el resumen y permite incluir u omitir el detalle de aportes.
- Los aportes se guardan en la subcolección `volcano_vibes/admin/aportes_inversion` y se escuchan en tiempo real. La copia `vv_aportes_inversion` de `localStorage` se conserva como caché y respaldo: al conectar, los registros locales que aún no estén en Firestore se copian sin sobrescribir documentos existentes ni eliminar datos. La UI avisa si Firestore rechaza o no confirma la sincronización.
- Las fechas se serializan como `Timestamp` en Firestore y el ID del documento es el ID estable del aporte. Esta función no agrega autenticación, roles ni reglas de Firestore; las reglas ya configuradas deben permitir leer, crear y actualizar los documentos de la subcolección.

## Cierre de caja y turno
- La pantalla conserva el **Historial de registros** de solo lectura, con filtros por turno y método, totales por método y detalle. El historial se sincroniza en tiempo real.
- Se quitaron de esta pantalla el formulario de catálogo de métodos y el formulario para crear registros manuales. Los documentos históricos de `metodos_cobro` y `registros_manuales` se conservan y siguen disponibles en el historial; no se eliminan.
- El formulario **Caja de cierre del turno** precarga efectivo, tarjeta y SINPE con los totales vendidos por método; los valores no se guardan automáticamente. Se pueden ajustar y guardar por separado, sin modificar ventas ni ganancias.
- Si se registran ventas después del último guardado de caja, los campos vuelven a mostrar los totales actuales. Un ajuste de caja guardado después de la venta más reciente se conserva al volver a entrar.
- **Guardar caja de cierre** guarda esos importes en `volcano_vibes/admin/cierres_caja`; actualiza la caja del turno seleccionado dentro del **Historial de registros** y los reportes PDF/Excel, pero no modifica las ventas ni la ganancia. El turno abierto aparece como preliminar hasta que se cierre.
- **Cerrar turno** requiere que la caja esté guardada para el turno actual y que no haya ventas posteriores a ese guardado. Así se evita cerrar con importes pendientes o asociar después la caja al turno nuevo.
- En el historial se puede corregir o quitar la caja guardada de un turno cerrado seleccionado; también se pueden quitar importes guardados por error del turno abierto. Estas acciones actualizan únicamente la caja y nunca cambian las ventas.

## Inicio de sesión (usuario y contraseña)
El login solo se pide una vez, al entrar por `index.html` (Punto de venta) — de ahí en adelante puedes moverte a Gastos y a Ventas y reportes sin que te lo vuelvan a pedir.
- Usuario y contraseña por defecto: **admin / admin**. Se cambian en `store.js`, en el objeto `AUTH` (arriba del archivo).
- "Cerrar sesión" está en la barra de navegación de cada pantalla.
- Este inicio de sesión de interfaz no es Firebase Authentication ni sustituye las reglas de Firestore. Las reglas existentes deben autorizar únicamente a las identidades y operaciones previstas por el negocio.

## Sincronización con Firestore

- Antes de habilitar las operaciones, la app solicita una lectura al servidor, comprueba el turno y mantiene una suscripción `onSnapshot`. La pantalla indica conexión, carga, error de lectura/permisos o conflicto.
- Las operaciones compartidas usan transacciones sobre el documento remoto y actualizan únicamente los campos que cambian. No se carga el caché local para sustituir el estado remoto.
- Los guardados de listas existentes solo aceptan registros cuyos IDs ya estén confirmados en el documento leído por la transacción; una copia antigua no puede reintroducir registros borrados. Las altas de ventas y gastos siguen usando sus operaciones idempotentes dedicadas.
- Si Firestore confirma un documento válido, ese estado se adopta como autoridad aunque la caché local sea distinta; una copia local no verificada se conserva en `vv_sync_conflict_backup` antes de reemplazar la caché. Una falla al guardar ese respaldo se muestra como advertencia y no convierte los datos locales en autoridad. El botón **Usar Firestore y conservar copia local** vuelve a leer el documento desde el servidor y valida el respaldo antes de reanudar escrituras. Si Firestore no contiene un documento operativo válido, la aplicación no importa ni usa los datos locales para recrearlo; requiere revisar la copia y autorizar un procedimiento de recuperación.
- Las operaciones pendientes no se suben en segundo plano sin intervención. Cuando Firestore vuelve a estar disponible, se pueden reintentar explícitamente desde el indicador de estado; cada operación reutiliza un identificador idempotente.

**Respaldo y recuperación:** antes de cualquier importación o migración de datos financieros, exporta una copia del documento Firestore y de la copia local en conflicto; anota número de filas y totales por período. Recupera primero en una copia del proyecto y compara ventas, gastos, cierres, turno y secuencia de factura antes de habilitar escrituras. El código actual no migra automáticamente historiales locales al documento remoto.

Tras publicar una versión nueva, recarga la aplicación en todos los dispositivos. Los clientes con la versión anterior todavía pueden escribir con el protocolo antiguo y no respetan las transacciones ni la resolución de conflictos de esta versión.

## Siguientes pasos sugeridos
- Reemplazar los datos de `NEGOCIO` en `store.js` (cédula, teléfono) por los reales del negocio.
- Ajustar precios y categorías del catálogo en `store.js` según el menú final.
