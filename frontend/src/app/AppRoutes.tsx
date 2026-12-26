import { Navigate, Route, Routes } from "react-router";
import { AccountPage } from "@/features/account/AccountPage";
import { LoginPage } from "@/features/auth/LoginPage";
import { RequireAdmin } from "@/features/auth/RequireAdmin";
import { RequireAuth } from "@/features/auth/RequireAuth";
import { WelcomeFoldersPage } from "@/features/auth/WelcomeFoldersPage";
import { WelcomePage } from "@/features/auth/WelcomePage";
import { NotFoundPage } from "@/features/errors/NotFoundPage";
import { ExplorerRoute } from "@/features/explorer/ExplorerPage";
import { HomePage } from "@/features/shares/HomePage";
import { TransfersPage } from "@/features/transfers/TransfersPage";
import { TrashPage } from "@/features/trash/TrashPage";
import { SettingsPage } from "@/features/updates/SettingsPage";
import { UserDetailPage } from "@/features/users/UserDetailPage";
import { UsersPage } from "@/features/users/UsersPage";
import { AppShell } from "./AppShell";

// Pantallas de REQUIREMENTS §7 incluidas en la fase 1 (ADR 0023, punto 7) y el
// navegador de la fase 2 (ADR 0024), con la gestión y la papelera de la fase 3 (ADR 0025).
export function AppRoutes() {
  return (
    <Routes>
      <Route path="/bienvenida" element={<WelcomePage />} />
      <Route path="/login" element={<LoginPage />} />
      <Route element={<RequireAuth />}>
        <Route path="bienvenida/carpetas" element={<WelcomeFoldersPage />} />
        <Route element={<AppShell />}>
          <Route index element={<HomePage />} />
          <Route path="s/:shareId/*" element={<ExplorerRoute />} />
          <Route path="transferencias" element={<TransfersPage />} />
          <Route path="papelera" element={<TrashPage />} />
          <Route path="cuenta" element={<AccountPage />} />
          <Route path="admin" element={<RequireAdmin />}>
            <Route index element={<Navigate to="usuarios" replace />} />
            <Route path="usuarios" element={<UsersPage />} />
            <Route path="usuarios/:id" element={<UserDetailPage />} />
            <Route path="ajustes" element={<SettingsPage />} />
          </Route>
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Route>
    </Routes>
  );
}
