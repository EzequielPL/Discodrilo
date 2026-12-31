---
name: discodrilo-pantalla-ui
description: Guía para crear o modificar pantallas y componentes del frontend React de Discodrilo siguiendo el sistema visual Forest, la especificación de pantallas, accesibilidad y textos en español. Úsala al trabajar en frontend/src (features, components, estilos) o al trasladar algo del prototipo HTML.
---

# Pantallas y componentes

Fuentes: `docs/REQUIREMENTS.md` §7 (normativa), `docs/UI_SPECIFICATION.md`,
`docs/DESIGN_SYSTEM.md`.

## Estructura

- `src/app/` — arranque, router, proveedores (QueryClient) y layout.
- `src/features/<dominio>/` — pantallas y lógica de un dominio
  (`auth`, `explorer`, `transfers`, `trash`, `users`, `account`).
- `src/components/ui/` — primitivas accesibles reutilizables (propias, sin Radix).
- `src/lib/` — cliente API y utilidades. `src/types/` — tipos del contrato API.
- `src/styles/` — tokens Tailwind del sistema visual.

## Reglas

- Textos **en español**. Ninguna cadena visible en inglés.
- Colores solo mediante los tokens de `src/styles/index.css` (Forest oscuro,
  adaptación clara Clean, tema automático). Nada de hex sueltos en componentes.
- Medidas: sidebar 240px, header 64px, filas 48px, esquinas `rounded-sm` (8px, la única; `rounded-full` solo en lo que
  enumera `src/styles/radius.test.ts`, ADR 0027 §162), transiciones
  120–180ms respetando `prefers-reduced-motion`. Sin blur ni animaciones pesadas.
- Iconos Lucide; fuente Geist servida localmente (sin CDNs: la app funciona sin internet).
- Cada pantalla cubre todos sus estados de §7: cargando, vacío, error, sin permiso,
  solo lectura y variante móvil.
- Accesibilidad: foco visible, teclado, etiquetas accesibles, estados que no
  dependen solo del color, alternativa accesible a la pulsación larga.
- Listados grandes virtualizados.
- Las acciones se muestran según permiso, pero **la UI no autoriza**: maneja
  siempre el error del servidor aunque se haya ocultado la acción.
- Estado del servidor con TanStack Query. Las subidas viven por encima del router
  para que navegar no las interrumpa.
- No copies HTML/CSS del prototipo ni funciones de las maquetas Clean fuera de alcance.

## Pruebas

Vitest + Testing Library para lógica y componentes (estados, validación, visibilidad
por permiso). Flujos completos en `tests/e2e/` (Playwright) cuando exista el backend.
