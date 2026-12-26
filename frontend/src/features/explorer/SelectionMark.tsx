/** Marca de carpeta seleccionada: ocupa el sitio de su icono. Al lector se lo dice `aria-selected`. */
export function SelectionMark() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true" data-icon="selected" className="size-5 shrink-0">
      <circle cx="10" cy="10" r="10" fill="var(--color-accent)" />
      <path
        d="M5.8 10.4l2.9 2.9 5.6-6"
        fill="none"
        stroke="var(--color-surface)"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
