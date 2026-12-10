// axe (WCAG 2.x A/AA) sin infracciones `serious` ni `critical` (ADR 0027 §10).

import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

export async function expectNoSeriousViolations(page: Page, screen: string) {
  // Sin animaciones a medias al analizar.
  await page.evaluate(() => document.fonts.ready);
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  const serious = results.violations
    .filter((violation) => violation.impact === "serious" || violation.impact === "critical")
    .map((violation) => ({
      id: violation.id,
      impact: violation.impact,
      nodes: violation.nodes.map((node) => `${node.target.join(" ")} → ${node.failureSummary}`),
    }));
  expect(serious, `axe en ${screen}`).toEqual([]);
}
