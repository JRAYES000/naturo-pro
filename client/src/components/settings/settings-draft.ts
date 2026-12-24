/** Champs de Paramètres qui attendent « Enregistrer ». Les interrupteurs, eux, partent tout de suite. */
export function toDraft(u: any) {
  const s = (v: unknown) => (typeof v === "string" ? v : "");
  const n = (v: unknown, fallback: number) => (typeof v === "number" ? v : fallback);
  return {
    name: s(u?.name),
    // Clés jamais renvoyées par le serveur : vides, sauf saisie d'une nouvelle.
    resendApiKey: "",
    stripeSecretKey: "",
    emailFromAddress: s(u?.emailFromAddress),
    emailFromName: s(u?.emailFromName),
    emailReplyTo: s(u?.emailReplyTo),
    reminderHourLocal: n(u?.reminderHourLocal, 10),
    recapHourLocal: n(u?.recapHourLocal, 10),
    googleReviewUrl: s(u?.googleReviewUrl),
    stripeDepositPercent: n(u?.stripeDepositPercent, 0),
    billingCompanyName: s(u?.billingCompanyName),
    billingSiret: s(u?.billingSiret),
    billingAddress: s(u?.billingAddress),
    billingPostalCode: s(u?.billingPostalCode),
    billingCity: s(u?.billingCity),
    billingCountry: s(u?.billingCountry) || "France",
    billingIban: s(u?.billingIban),
    billingBic: s(u?.billingBic),
    billingLogoBase64: s(u?.billingLogoBase64),
    billingVatRate: n(u?.billingVatRate, 2000),
    billingLegalMention: s(u?.billingLegalMention),
    billingPaymentTerms: s(u?.billingPaymentTerms),
    billingLegalForm: s(u?.billingLegalForm),
    billingVatNumber: s(u?.billingVatNumber),
    billingVatRegime: s(u?.billingVatRegime) || (u?.billingVatEnabled ? "simplifie" : "franchise"),
    billingRcs: s(u?.billingRcs),
    billingShareCapital: s(u?.billingShareCapital),
    billingMediatorName: s(u?.billingMediatorName),
    billingMediatorUrl: s(u?.billingMediatorUrl),
  };
}

/** Place prévue en base. Le lien d'avis n'est pas coupé : une adresse tronquée ne mènerait nulle part. */
export const MAX_LENGTH: Partial<Record<string, number>> = {
  name: 255, resendApiKey: 150, stripeSecretKey: 150, emailFromAddress: 255, emailFromName: 255, emailReplyTo: 255,
  billingCompanyName: 255, billingSiret: 32, billingAddress: 500, billingPostalCode: 20, billingCity: 255,
  billingCountry: 100, billingIban: 64, billingBic: 32, billingLegalMention: 2000, billingPaymentTerms: 2000,
  billingVatNumber: 32, billingRcs: 255, billingShareCapital: 64, billingMediatorName: 255, billingMediatorUrl: 255,
};

export type SettingsDraft = ReturnType<typeof toDraft>;
export type DraftProps = {
  draft: SettingsDraft;
  edit: (patch: Partial<SettingsDraft>) => void;
  /** Message du serveur sous le champ qu'il nomme. */
  errorOf: (field: keyof SettingsDraft) => string | undefined;
};

/** Identifiant du champ à l'écran : sert à y amener le curseur après un refus. */
export const fieldId = (field: string) => `parametre-${field}`;
