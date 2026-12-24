import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/PasswordInput";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { Logo } from "@/components/Logo";
import { useAuth } from "@/lib/auth";
import { TRIAL_DAYS } from "@shared/plan-access";
import { MIN_PASSWORD_LENGTH } from "@shared/account";
import { REGISTER_TITLE } from "@shared/page-titles";

const schema = z.object({
  name: z.string().trim().min(2, "Indiquez votre nom"),
  email: z.string().trim().email("Adresse e-mail incomplète ou mal écrite"),
  password: z.string().min(MIN_PASSWORD_LENGTH, `${MIN_PASSWORD_LENGTH} caractères au minimum`),
});

/** Lot 3c — code de parrainage : /inscription?parrain=CODE (converti en /#/inscription?parrain=CODE). */
function referralCodeFromUrl(): string | null {
  const q = window.location.hash.split("?")[1] || window.location.search.slice(1);
  const code = new URLSearchParams(q).get("parrain");
  return code && /^[A-Za-z0-9]{4,16}$/.test(code) ? code.toUpperCase() : null;
}

export default function Register() {
  const [, navigate] = useLocation();
  const [referralCode] = useState(referralCodeFromUrl);
  const { data: marraine } = useQuery<{ name: string } | null>({
    queryKey: ["/api/public/referral", referralCode],
    enabled: !!referralCode,
  });
  const { toast } = useToast();
  const { refetch } = useAuth();
  const [loading, setLoading] = useState(false);
  const [emailTaken, setEmailTaken] = useState(false);

  const form = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { name: "", email: "", password: "" },
  });

  useEffect(() => { document.title = REGISTER_TITLE; }, []);

  async function onSubmit(values: z.infer<typeof schema>) {
    setLoading(true);
    setEmailTaken(false);
    try {
      await apiRequest("POST", "/api/auth/register", { ...values, ...(referralCode ? { referralCode } : {}) });
      await queryClient.invalidateQueries({ queryKey: ["/api/auth/me"] });
      await refetch();
      toast({ title: "Bienvenue", description: `Un e-mail de confirmation part à ${values.email}.` });
      navigate("/app/onboarding");
    } catch (e: any) {
      setEmailTaken(e.code === "EMAIL_TAKEN");
      const field = e.body?.field;
      form.setError(field === "name" || field === "email" || field === "password" ? field : "root", { message: e.message });
    } finally { setLoading(false); }
  }

  return (
    <div className="min-h-screen leaf-bg flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <Link href="/" className="mb-6 inline-flex items-center tactile:min-h-11"><Logo /></Link>
          <h1 className="mb-2 text-3xl">Créer mon compte</h1>
          <p className="text-muted-foreground">Essai de {TRIAL_DAYS} jours avec toutes les fonctions, sans carte bancaire.</p>
          {marraine?.name && (
            <p className="mt-2 text-sm font-semibold text-primary" data-testid="text-referred-by">Recommandée par {marraine.name}</p>
          )}
        </div>
        <div className="card-naturo">
          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
              <FormField control={form.control} name="name" render={({ field }) => (
                <FormItem>
                  <FormLabel>Votre nom complet</FormLabel>
                  <FormControl><Input autoComplete="name" placeholder="Marie Dupont" {...field} data-testid="input-name" /></FormControl>
                  <FormMessage />
                </FormItem>
              )} />
              <FormField control={form.control} name="email" render={({ field }) => (
                <FormItem>
                  <FormLabel>Adresse e-mail</FormLabel>
                  <FormControl><Input type="email" autoComplete="email" placeholder="vous@exemple.fr" {...field} data-testid="input-email" /></FormControl>
                  <FormMessage />
                  {emailTaken && (
                    <p className="text-sm">
                      <Link href="/login" className="font-bold text-primary underline underline-offset-4" data-testid="link-existing-account">Connectez-vous</Link>
                      {" "}ou <Link href="/forgot-password" className="font-bold text-primary underline underline-offset-4">retrouvez votre mot de passe</Link>.
                    </p>
                  )}
                </FormItem>
              )} />
              <FormField control={form.control} name="password" render={({ field }) => (
                <FormItem>
                  <FormLabel>Mot de passe</FormLabel>
                  <FormControl><PasswordInput autoComplete="new-password" {...field} data-testid="input-password" /></FormControl>
                  {!form.formState.errors.password && <FormDescription>{MIN_PASSWORD_LENGTH} caractères au minimum.</FormDescription>}
                  <FormMessage />
                </FormItem>
              )} />
              {form.formState.errors.root && (
                <p role="alert" className="text-sm font-medium text-destructive" data-testid="text-form-error">{form.formState.errors.root.message}</p>
              )}
              <Button type="submit" disabled={loading} size="lg" className="w-full" data-testid="button-submit-register">
                {loading ? "Création…" : "Créer mon compte"}
              </Button>
            </form>
          </Form>
          {/* Lot 1 (action 11, décision 6) — mention obligatoire de la purge des
              comptes gratuits inactifs, affichée à l'inscription. */}
          <p className="mt-4 text-center text-xs text-muted-foreground" data-testid="text-purge-mention">
            Un compte gratuit inactif pendant 12 mois est supprimé automatiquement, avec toutes ses données.
          </p>
        </div>
        <div className="mt-6 text-center text-sm text-muted-foreground">
          Vous avez déjà un compte ? <Link href="/login" className="inline-flex items-center font-bold text-primary underline-offset-4 hover:underline tactile:min-h-11" data-testid="link-to-login">Se connecter</Link>
        </div>
      </div>
    </div>
  );
}
