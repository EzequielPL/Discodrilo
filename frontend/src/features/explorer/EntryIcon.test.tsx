import { render } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import type { Entry } from "@/types/api";
import { EntryIcon } from "./EntryIcon";

function entry(extra: Partial<Entry>): Entry {
  return {
    name: "archivo",
    path: "archivo",
    kind: "file",
    size: 1,
    modified: null,
    mime: null,
    symlink: false,
    disabled: false,
    ...extra,
  };
}

describe("Icono de tipo de archivo (ADR 0027 §90)", () => {
  test.each<[string, Partial<Entry>]>([
    ["folder", { kind: "dir" }],
    ["image", { mime: "image/png" }],
    ["video", { mime: "video/mp4" }],
    ["audio", { mime: "audio/mpeg" }],
    ["pdf", { mime: "application/pdf" }],
    ["text", { mime: "text/plain" }],
    ["text", { mime: "application/msword" }],
    ["sheet", { mime: "text/csv" }],
    ["code", { mime: "application/json" }],
    ["archive", { mime: "application/zip" }],
    ["file", { mime: "application/octet-stream" }],
    ["file", {}],
    ["disabled", { kind: "other", disabled: true }],
  ])("%s: %o", (icon, extra) => {
    const { container } = render(<EntryIcon entry={entry(extra)} />);
    const svg = container.querySelector("svg")!;
    expect(svg).toHaveAttribute("data-icon", icon);
    expect(svg).toHaveAttribute("aria-hidden", "true");
    expect(svg).toHaveClass("text-muted");
  });
});
