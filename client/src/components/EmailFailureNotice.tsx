import { useQuery } from "@tanstack/react-query";
import { MailWarning } from "lucide-react";
import { Notice } from "@/components/Notice";
import { formatDate } from "@/lib/format";

/**
 * Dernier e-mail refusé, avec quoi faire. Le serveur l'efface dès qu'un envoi réussit : une clé
 * révoquée arrêtait les rappels sans que rien ne le montre.
 */
export function EmailFailureNotice() {
  const { data } = useQuery<{ user: { lastEmailError?: string | null; lastEmailErrorAt?: number | null } }>({ queryKey: ["/api/profile"] });
  const user = data?.user;
  if (!user?.lastEmailError) return null;
  return (
    <Notice
      className="mb-6"
      tone="danger"
      icon={MailWarning}
      role="status"
      title={`Un e-mail n'est pas parti${user.lastEmailErrorAt ? ` le ${formatDate(user.lastEmailErrorAt)}` : ""}`}
      testid="banner-email-failure"
    >
      {user.lastEmailError}
    </Notice>
  );
}
