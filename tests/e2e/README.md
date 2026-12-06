# Pruebas end-to-end

Playwright contra el binario real con shares temporales. Se configuran en la fase 5
(ADR 0004). Flujos mínimos: setup y login con retorno a la ruta original; admin,
`editar` y `ver` en el explorador; subida con conflicto; papelera y restauración;
visor; móvil; las transferencias continúan al navegar entre pantallas.
