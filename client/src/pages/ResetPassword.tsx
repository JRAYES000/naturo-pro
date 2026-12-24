import { useEffect, useState } from "react";
import { Link, useParams, useLocation } from "wouter";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { PasswordInput } from "@/components/PasswordInput";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { Logo } from "@/components/Logo";
import { MIN_PASSWORD_LENGTH } from "@shared/account";

const schema = z.object({
  password: z.string().min(MIN_PASSWORD_LENGTH, `${MIN_PASSWORD_LENGTH} caractères au minimum`),
  confirm: z.string(),
}).refine((d) => d.password === d.confirm, {
  message: "Les mots de passe ne correspondent pas",
  path: ["confirm"],
});

export default function ResetPassword() {
  const params = useParams<{ token: string }>();
  const token = params.token;
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const [loading, setLoading] = useState(false);
  const [expired, setExpired] = useState(false);

  const form = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { password: "", confirm: "" },
  });

  const title = expired ? "Ce lien n'est plus valable" : "Nouveau mot de passe";
  useEffect(() => { document.title = `${title} · Naturo Pro`; }, [title]);

  async function onSubmit(values: z.infer<typeof schema>) {
    setLoading(true);
    try {
      await apiRequest("POST", "/api/auth/reset-password", {
        token,
        password: values.password,
      });
      toast({ title: "Mot de passe changé", description: "Connectez-vous avec le nouveau.", variant: "success" });
      navigate("/login");
    } catch (e: any) {
      // Seul un lien refusé demande d'en recevoir un autre : le reste se corrige ou se retente ici.
      if (e.status === 404 || e.status === 410 || e.body?.field === "token") setExpired(true);
      else form.setError(e.body?.field === "password" ? "password" : "root", { message: e.message });
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen leaf-bg flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <Link href="/" className="mb-6 inline-flex items-center tactile:min-h-11"><Logo /></Link>
          <h1 className="mb-2 text-3xl">{title}</h1>
          {!expired && <p className="text-muted-foreground">Il remplacera l'ancien sur tous vos appareils.</p>}
        </div>
        <div className="card-naturo">
          {expired ? (
            <div className="space-y-4 py-2 text-center" role="alert">
              <p className="text-muted-foreground">Il est incomplet, déjà utilisé ou vieux de plus d'une heure. Votre mot de passe n'a pas changé.</p>
              <Button asChild size="lg" className="w-full">
                <Link href="/forgot-password" data-testid="link-forgot-password">Recevoir un nouveau lien</Link>
              </Button>
            </div>
          ) : (
            <Form {...form}>
              <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
                <FormField control={form.control} name="password" render={({ field }) => (
                  <FormItem>
                    <FormLabel>Nouveau mot de passe</FormLabel>
                    <FormControl>
                      <PasswordInput autoComplete="new-password" {...field} data-testid="input-password" />
                    </FormControl>
                    {!form.formState.errors.password && <FormDescription>{MIN_PASSWORD_LENGTH} caractères au minimum.</FormDescription>}
                    <FormMessage />
                  </FormItem>
                )} />
                <FormField control={form.control} name="confirm" render={({ field }) => (
                  <FormItem>
                    <FormLabel>Confirmer le mot de passe</FormLabel>
                    <FormControl>
                      <PasswordInput autoComplete="new-password" {...field} data-testid="input-confirm" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )} />
                {form.formState.errors.root && (
                  <p role="alert" className="text-sm font-medium text-destructive" data-testid="text-form-error">{form.formState.errors.root.message}</p>
                )}
                <Button
                  type="submit"
                  disabled={loading}
                  size="lg" className="w-full"
                  data-testid="button-submit-reset"
                >
                  {loading ? "Mise à jour…" : "Changer mon mot de passe"}
                </Button>
              </form>
            </Form>
          )}
        </div>
        <div className="mt-6 text-center text-sm text-muted-foreground">
          <Link href="/login" className="inline-flex items-center font-bold text-primary underline-offset-4 hover:underline tactile:min-h-11" data-testid="link-back-login">Retour à la connexion</Link>
        </div>
      </div>
    </div>
  );
}
