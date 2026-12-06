# 0006. Tema visual

- Estado: aceptada
- Fecha: 2026-12-05
- Requisitos: §6 (UI)

## Contexto
Forest es la variante solicitada; §6 exige modo claro/oscuro según el sistema.

## Decisión
Forest es el tema oscuro y la paleta Clean su adaptación clara; se aplica
automáticamente con `prefers-color-scheme`. No hay selector de variantes Forest/Clean.
Tokens en `frontend/src/styles/index.css`.

## Consecuencias
Contraste AA verificado en ambos temas en la fase 5.
