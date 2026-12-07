import { Navigate, Route, Routes } from "react-router";
import { AccountPage } from "@/features/account/AccountPage";
import { LoginPage } from "@/features/auth/LoginPage";
import { RequireAdmin } from "@/features/auth/RequireAdmin";
import { RequireAuth } from "@/features/auth/RequireAuth";
import { WelcomePage } from "@/features/auth/WelcomePage";
import { NotFoundPage } from "@/features/errors/NotFoundPage";
import { ExplorerRoute } from "@/features/explorer/ExplorerPage";
import { HomePage } from "@/features/shares/HomePage";
import { UserDetailPage } from "@/features/users/UserDetailPage";
import { UsersPage } from "@/features/users/UsersPage";
import { AppShell } from "./AppShell";

// Pantallas de REQUIREMENTS §7 incluidas en la fase 1 (ADR 0023, punto 7) y el
// navegador de solo lectura de la fase 2 (ADR 0024).
export function AppRoutes() {
  return (
    <Routes>
      <Route path="/bienvenida" element={<WelcomePage />} />
      <Route path="/login" element={<LoginPage />} />
      <Route element={<RequireAuth />}>
        <Route element={<AppShell />}>
          <Route index element={<HomePage />} />
          <Route path="s/:shareId/*" element={<ExplorerRoute />} />
          <Route path="cuenta" element={<AccountPage />} />
          <Route path="admin" element={<RequireAdmin />}>
            <Route index element={<Navigate to="usuarios" replace />} />
            <Route path="usuarios" element={<UsersPage />} />
            <Route path="usuarios/:id" element={<UserDetailPage />} />
          </Route>
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Route>
    </Routes>
  );
}
