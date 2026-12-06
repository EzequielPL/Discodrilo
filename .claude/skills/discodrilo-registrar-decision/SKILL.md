---
name: discodrilo-registrar-decision
description: Registra una decisión técnica o de producto de Discodrilo como ADR en docs/decisions. Úsala cuando el usuario apruebe una decisión abierta, cuando se resuelva una ambigüedad de los requisitos o cuando se cambie una decisión anterior.
---

# Registro de decisiones (ADR)

1. Solo se registran decisiones **aprobadas por el usuario**. Las propuestas se
   presentan antes en la conversación.
2. Crea `docs/decisions/NNNN-titulo-en-kebab.md` con el siguiente número libre:

```markdown
# NNNN. Título

- Estado: aceptada | sustituida por NNNN
- Fecha: AAAA-MM-DD
- Requisitos: RF-x, §y

## Contexto
Qué problema o ambigüedad había.

## Decisión
Qué se hará, en términos verificables.

## Consecuencias
Qué implica, qué queda fuera y qué hay que probar.
```

3. Añade una línea al índice `docs/decisions/README.md`.
4. Si sustituye a otra, cambia el estado de la anterior a `sustituida por NNNN`;
   no la borres.
5. Si afecta a contratos, actualiza `docs/api/` en el mismo cambio.
