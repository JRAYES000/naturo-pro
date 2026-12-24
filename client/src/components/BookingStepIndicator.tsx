import { Check } from "lucide-react";

const STEPS = ["Prestation", "Date", "Créneau", "Coordonnées"];

/** Étapes de la réservation, de 1 à 4. Collées sous l'en-tête (65 px) au téléphone. */
export function BookingStepIndicator({ currentStep }: { currentStep: number }) {
  return (
    <nav
      aria-label="Étapes de la réservation"
      className="sticky top-[65px] z-20 -mx-4 mb-6 bg-background px-4 pb-3 pt-3 sm:static sm:mx-0 sm:mb-8 sm:p-0"
      data-testid="booking-step-indicator"
    >
      <div className="sm:hidden">
        <p className="mb-2 text-sm text-muted-foreground" data-testid="text-step-mobile">
          Étape {currentStep} sur {STEPS.length} : <span className="font-bold text-primary">{STEPS[currentStep - 1]}</span>
        </p>
        <div className="flex gap-1.5" aria-hidden="true">
          {STEPS.map((label, i) => (
            <span key={label} className={`h-1.5 flex-1 rounded-full ${i < currentStep ? "bg-primary" : "bg-secondary"}`} />
          ))}
        </div>
      </div>

      <ol className="hidden items-center sm:flex" data-testid="step-indicator-desktop">
        {STEPS.map((label, i) => {
          const idx = i + 1;
          const done = idx < currentStep;
          const active = idx === currentStep;
          return (
            <li key={label} className="flex flex-1 items-center last:flex-none" aria-current={active ? "step" : undefined}>
              <div className="flex w-20 flex-col items-center gap-1.5">
                <span
                  className={`flex h-8 w-8 items-center justify-center rounded-full text-sm font-bold ${
                    done || active ? "bg-primary text-primary-foreground" : "bg-secondary text-secondary-foreground"
                  } ${active ? "ring-4 ring-secondary" : ""}`}
                  data-testid={`step-circle-${idx}`}
                >
                  {done ? <Check className="h-4 w-4" aria-label="Étape terminée" /> : idx}
                </span>
                <span className={`whitespace-nowrap text-xs font-semibold ${done || active ? "text-primary" : "text-muted-foreground"}`}>{label}</span>
              </div>
              {idx < STEPS.length && <span className={`-mx-4 mb-5 h-px flex-1 ${done ? "bg-primary" : "bg-border"}`} aria-hidden="true" />}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
