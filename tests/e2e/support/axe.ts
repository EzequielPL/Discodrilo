// axe (WCAG 2.x A/AA) sin infracciones `serious` ni `critical` (ADR 0027 §10).

import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

/**
 * La barra móvil se queda al pie y puede tapar a medias el botón que caiga debajo, que se ve
 * entero al desplazar. Durante el análisis va en su sitio, al final del contenido: así el
 * tamaño de los botones no depende de dónde quede la página.
 */
function setMobileNavPosition(page: Page, position: "static" | "") {
  return page.evaluate((value) => {
    const nav = document.querySelector<HTMLElement>("[data-mobile-nav]");
    if (nav) nav.style.position = value;
  }, position);
}

export async function expectNoSeriousViolations(page: Page, screen: string) {
  // Sin animaciones a medias al analizar.
  await page.evaluate(() => document.fonts.ready);
  await setMobileNavPosition(page, "static");
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  await setMobileNavPosition(page, "");
  const serious = results.violations
    .filter((violation) => violation.impact === "serious" || violation.impact === "critical")
    .map((violation) => ({
      id: violation.id,
      impact: violation.impact,
      nodes: violation.nodes.map((node) => `${node.target.join(" ")} → ${node.failureSummary}`),
    }));
  expect(serious, `axe en ${screen}`).toEqual([]);
}
