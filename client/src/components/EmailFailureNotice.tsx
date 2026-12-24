import { useQuery } from "@tanstack/react-query";
import { MailWarning } from "lucide-react";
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
    <div role="status" className="mb-6 flex items-start gap-3 rounded-lg bg-red-100 px-4 py-3 text-sm text-red-900 dark:bg-red-500/15 dark:text-red-200" data-testid="banner-email-failure">
      <MailWarning className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div>
        <p className="font-bold">Un e-mail n'est pas parti{user.lastEmailErrorAt ? ` le ${formatDate(user.lastEmailErrorAt)}` : ""}</p>
        <p>{user.lastEmailError}</p>
      </div>
    </div>
  );
}
