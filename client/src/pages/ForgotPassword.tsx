import { useEffect, useState } from "react";
import { Link } from "wouter";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { apiRequest } from "@/lib/queryClient";
import { Logo } from "@/components/Logo";

const schema = z.object({
  email: z.string().email("Adresse e-mail incomplète ou mal écrite"),
});

export default function ForgotPassword() {
  const [loading, setLoading] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const form = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { email: "" },
  });

  useEffect(() => { document.title = "Mot de passe oublié · Naturo Pro"; }, []);

  async function onSubmit(values: z.infer<typeof schema>) {
    setLoading(true);
    try {
      await apiRequest("POST", "/api/auth/forgot-password", values);
      setSubmitted(true);
    } catch (e: any) {
      // Rien n'est parti (réseau, trop d'essais, panne) : le dire ne révèle pas si le compte existe.
      form.setError("root", { message: e.message || "La demande n'a pas pu partir. Réessayez dans un instant." });
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen leaf-bg flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <Link href="/" className="mb-6 inline-flex items-center tactile:min-h-11"><Logo /></Link>
          <h1 className="mb-2 text-3xl">{submitted ? "Consultez vos e-mails" : "Mot de passe oublié"}</h1>
          {!submitted && <p className="text-muted-foreground">Indiquez votre adresse : nous vous enverrons un lien.</p>}
        </div>
        <div className="card-naturo">
          {submitted ? (
            <div className="space-y-3 py-2 text-center" role="status">
              <p className="font-semibold text-heading [overflow-wrap:anywhere]">
                Si un compte existe avec {form.getValues("email")}, un lien vient de partir.
              </p>
              <p className="text-sm text-muted-foreground">Il reste valable une heure. Pensez à regarder dans vos indésirables.</p>
              <Button variant="outline" onClick={() => setSubmitted(false)} data-testid="button-forgot-again">Changer d'adresse ou renvoyer</Button>
            </div>
          ) : (
            <Form {...form}>
              <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
                <FormField control={form.control} name="email" render={({ field }) => (
                  <FormItem>
                    <FormLabel>Adresse e-mail</FormLabel>
                    <FormControl>
                      <Input type="email" autoComplete="email" placeholder="vous@exemple.fr" {...field} data-testid="input-email" />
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
                  data-testid="button-submit-forgot"
                >
                  {loading ? "Envoi…" : "Envoyer le lien"}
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
