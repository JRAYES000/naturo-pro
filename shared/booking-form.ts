/**
 * Coordonnées demandées à la réservation : mêmes règles et mêmes messages à l'écran et sur le serveur.
 *
 * Les longueurs suivent les colonnes de la base et la limite de Stripe (500 caractères par valeur) :
 * au-delà, le paiement de l'acompte était refusé et le rendez-vous confirmé sans être payé.
 */
import { z } from "zod";

export const BOOKING_LIMITS = { name: 100, email: 255, phone: 50, notes: 500, address: 300 } as const;

const required = (label: string, message: string, max: number) =>
  z.string({ required_error: message, invalid_type_error: message }).trim().min(1, message).max(max, `${label} : ${max} caractères au plus.`);

/** `atHome` : séance au domicile de la cliente, son adresse devient obligatoire. */
export function bookingContactSchema(atHome: boolean) {
  return z.object({
    firstName: required("Prénom", "Indiquez votre prénom.", BOOKING_LIMITS.name),
    lastName: required("Nom", "Indiquez votre nom.", BOOKING_LIMITS.name),
    email: required("Adresse e-mail", "Indiquez votre adresse e-mail.", BOOKING_LIMITS.email).pipe(z.string().email("Vérifiez votre adresse e-mail.")),
    phone: required("Numéro de téléphone", "Indiquez votre numéro de téléphone.", BOOKING_LIMITS.phone)
      .pipe(z.string().min(4, "Vérifiez votre numéro de téléphone.")),
    address: atHome
      ? required("Adresse du rendez-vous", "Indiquez l'adresse du rendez-vous.", BOOKING_LIMITS.address)
      : z.string().optional(),
    notes: z.string().trim().max(BOOKING_LIMITS.notes, `Votre message : ${BOOKING_LIMITS.notes} caractères au plus.`).optional(),
  });
}

export type BookingContact = z.infer<ReturnType<typeof bookingContactSchema>>;

/** Lieu enregistré sur un rendez-vous au domicile de la cliente. */
export const homeLocation = (address: string) => `À domicile : ${address}`;
