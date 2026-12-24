import { useMutation } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import { useUploads } from "@/features/transfers/UploadsProvider";
import { api } from "@/lib/api";

/** Cierra la sesión y va al login. */
export function useLogout() {
  const navigate = useNavigate();
  const uploads = useUploads();
  return useMutation({
    // Las subidas sin terminar se cancelan antes, mientras hay sesión para hacerlo.
    mutationFn: async () => {
      await uploads.cancelAll();
      await api.logout();
    },
    // Aunque falle (sesión ya caducada…), se va al login, que descarta el estado local.
    onSettled: () => {
      uploads.reset();
      navigate("/login", { replace: true });
    },
  });
}
