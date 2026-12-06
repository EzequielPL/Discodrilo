import { PageHeader } from "@/components/ui/Section";
import { useCurrentUser } from "@/features/auth/session";
import { ChangePasswordForm } from "./ChangePasswordForm";
import { TokensSection } from "./TokensSection";

export function AccountPage() {
  const me = useCurrentUser();
  return (
    <>
      <PageHeader title="Mi cuenta">
        <p className="text-sm text-muted">
          Conectado como <span className="font-medium text-fg">{me.username}</span>
        </p>
      </PageHeader>
      <div className="flex flex-col gap-6">
        <ChangePasswordForm />
        <TokensSection />
      </div>
    </>
  );
}
