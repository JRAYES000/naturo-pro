import { useEffect, useState } from "react";
import { Link, useLocation } from "wouter";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/PasswordInput";
import { Button } from "@/components/ui/button";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { Logo } from "@/components/Logo";
import { needsOnboarding, takeRequestedRoute, useAuth } from "@/lib/auth";
import { LOGIN_TITLE } from "@shared/page-titles";

const schema = z.object({
  email: z.string().email("Adresse e-mail incomplète ou mal écrite"),
  password: z.string().min(1, "Mot de passe requis"),
});

export default function Login() {
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const { user, refetch } = useAuth();
  const [loading, setLoading] = useState(false);
  // Lot 2c — seconde étape : défi signé renvoyé par le serveur pour un compte protégé.
  const [challenge, setChallenge] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [useBackup, setUseBackup] = useState(false);
  const [codeError, setCodeError] = useState("");

  const form = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { email: "", password: "" },
  });

  useEffect(() => { document.title = LOGIN_TITLE; }, []);
  // Session ouverte, à l'instant ou depuis un passage précédent : on n'a rien à demander.
  useEffect(() => {
    if (!user) return;
    navigate(needsOnboarding(user) ? "/app/onboarding" : takeRequestedRoute(), { replace: true });
  }, [user, navigate]);

  async function onSubmit(values: z.infer<typeof schema>) {
    setLoading(true);
    try {
      const data: any = await (await apiRequest("POST", "/api/auth/login", values)).json();
      if (data?.twoFactorRequired && data.challenge) {
        setChallenge(data.challenge);
        setCode("");
        return;
      }
      await refetch();
    } catch (e: any) {
      form.setError("root", { message: e.message || "Adresse e-mail ou mot de passe incorrect. Vérifiez les deux, ou choisissez un nouveau mot de passe." });
    } finally { setLoading(false); }
  }

  async function verify(value = code) {
    if (!challenge || value.trim().length < 6) return;
    setLoading(true);
    setCodeError("");
    try {
      const data: any = await (await apiRequest("POST", "/api/auth/2fa/verify", { challenge, code: value.trim() })).json();
      if (data?.usedBackupCode) {
        toast({ title: "Code de secours utilisé", description: `Il vous en reste ${data.backupCodesLeft}. Vous pouvez en générer de nouveaux dans Paramètres.` });
      }
      await refetch();
    } catch (e: any) {
      setCode("");
      // Défi expiré : retour à l'étape mot de passe.
      if (/reconnectez-vous/i.test(e.message || "")) {
        setChallenge(null);
        form.setError("root", { message: e.message });
      } else {
        setCodeError(e.message || "Code incorrect");
      }
    } finally { setLoading(false); }
  }

  return (
    <div className="min-h-screen leaf-bg flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <Link href="/" className="mb-6 inline-flex items-center tactile:min-h-11"><Logo /></Link>
          <h1 className="mb-2 text-3xl">{challenge ? "Vérification en deux étapes" : "Heureux de vous revoir"}</h1>
          <p className="text-muted-foreground">
            {challenge
              ? (useBackup ? "Saisissez l'un de vos codes de secours." : "Saisissez le code à 6 chiffres de votre application d'authentification.")
              : "Connectez-vous pour accéder à votre cabinet."}
          </p>
        </div>
        <div className="card-naturo">
          {challenge ? (
            <form onSubmit={(e) => { e.preventDefault(); verify(); }} className="space-y-4" data-testid="form-2fa">
              {useBackup ? (
                <Input value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" aria-label="Code de secours" aria-describedby="login-code-error" placeholder="abcd-efgh" autoFocus data-testid="input-2fa-backup" />
              ) : (
                <div className="flex justify-center">
                  <InputOTP maxLength={6} value={code} inputMode="numeric" autoComplete="one-time-code" aria-label="Code à 6 chiffres" aria-describedby="login-code-error" autoFocus
                    onChange={(v) => { setCode(v); if (v.length === 6) verify(v); }} data-testid="input-2fa-code">
                    <InputOTPGroup>
                      {[0, 1, 2, 3, 4, 5].map((i) => <InputOTPSlot key={i} index={i} />)}
                    </InputOTPGroup>
                  </InputOTP>
                </div>
              )}
              <p id="login-code-error" role="alert" className="text-center text-sm font-medium text-destructive empty:hidden">{codeError}</p>
              <Button type="submit" disabled={loading || code.trim().length < 6} size="lg" className="w-full" data-testid="button-submit-2fa">
                {loading ? "Vérification…" : "Valider"}
              </Button>
              <div className="flex flex-wrap justify-between gap-x-4 text-sm">
                <button type="button" className="font-semibold text-muted-foreground hover:text-primary tactile:min-h-11" onClick={() => { setUseBackup(!useBackup); setCode(""); setCodeError(""); }} data-testid="button-toggle-backup">
                  {useBackup ? "Utiliser l'application" : "Utiliser un code de secours"}
                </button>
                <button type="button" className="font-semibold text-muted-foreground hover:text-primary tactile:min-h-11" onClick={() => { setChallenge(null); setCode(""); setUseBackup(false); setCodeError(""); }}>
                  Retour
                </button>
              </div>
            </form>
          ) : (
          <>
          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
              <FormField control={form.control} name="email" render={({ field }) => (
                <FormItem>
                  <FormLabel>Adresse e-mail</FormLabel>
                  <FormControl><Input type="email" autoComplete="email" placeholder="vous@exemple.fr" {...field} data-testid="input-email" /></FormControl>
                  <FormMessage />
                </FormItem>
              )} />
              <FormField control={form.control} name="password" render={({ field }) => (
                <FormItem>
                  <FormLabel>Mot de passe</FormLabel>
                  <FormControl><PasswordInput autoComplete="current-password" {...field} data-testid="input-password" /></FormControl>
                  <FormMessage />
                </FormItem>
              )} />
              {form.formState.errors.root && (
                <p role="alert" className="text-sm font-medium text-destructive" data-testid="text-form-error">{form.formState.errors.root.message}</p>
              )}
              <Button type="submit" disabled={loading} size="lg" className="w-full" data-testid="button-submit-login">
                {loading ? "Connexion…" : "Se connecter"}
              </Button>
            </form>
          </Form>
          <div className="mt-4 text-center">
            <Link
              href="/forgot-password"
              className="inline-flex items-center text-sm font-semibold text-muted-foreground hover:text-primary tactile:min-h-11"
              data-testid="link-forgot-password"
            >
              Mot de passe oublié ?
            </Link>
          </div>
          </>
          )}
        </div>

        <div className="mt-6 text-center text-sm text-muted-foreground">
          Pas encore de compte ? <Link href="/inscription" className="inline-flex items-center font-bold text-primary underline-offset-4 hover:underline tactile:min-h-11" data-testid="link-to-register">Créer un compte</Link>
        </div>
        {import.meta.env.DEV && (
          <p className="mt-4 text-center text-xs text-muted-foreground">
            Compte de démo : <code className="rounded-sm bg-secondary px-1.5 py-0.5">marie@demo.fr</code> / <code className="rounded-sm bg-secondary px-1.5 py-0.5">demo1234</code>
          </p>
        )}
      </div>
    </div>
  );
}
