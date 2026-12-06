import { useEffect, useState } from "react";

/**
 * Cuenta atrás en segundos hasta `deadline` (ms desde epoch). Devuelve 0 al terminar.
 * Se calcula contra el reloj para no desviarse si la pestaña estuvo en segundo plano.
 */
export function useCountdown(deadline: number | null): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (deadline === null) return;
    setNow(Date.now());
    const timer = window.setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= deadline) window.clearInterval(timer);
    }, 250);
    return () => window.clearInterval(timer);
  }, [deadline]);

  if (deadline === null) return 0;
  return Math.max(0, Math.ceil((deadline - now) / 1000));
}
