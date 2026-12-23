# 0004. Bibliotecas del frontend

- Estado: aceptada
- Fecha: 2026-12-05
- Requisitos: §3, §6 (UI), §10

## Decisión
React + Vite + TypeScript estricto + Tailwind, más:
React Router (retorno a la ruta original tras login), TanStack Query (estado de
servidor), TanStack Table y Virtual (listados grandes), primitivas Radix con estilo
propio, `tus-js-client`, Lucide y Geist servidos localmente; Vitest, Testing Library
y Playwright para pruebas. Sin otra biblioteca de estado global mientras React y
Query basten.

## Consecuencias
Cada biblioteca se instala en la fase que la usa. El estado de subidas vive por
encima del router.

Radix no llegó a hacer falta: los diálogos usan `<dialog>` nativo y los menús son
propios (`src/components/ui/`), así que no es una dependencia.
