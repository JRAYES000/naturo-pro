/**
 * Enregistrement automatique d'un texte long. Trois règles, chacune née d'une perte de données :
 * seuls les champs modifiés partent, cumulés jusqu'à un envoi réussi ; jamais deux envois à la
 * fois, sinon l'ancien texte peut arriver après le nouveau ; un échec garde la saisie et se voit.
 */
export type AutosaveState = {
  status: "idle" | "saving" | "saved" | "error";
  /** Heure du dernier enregistrement réussi. */
  savedAt: number | null;
  error: Error | null;
};

export class Autosave<T extends object> {
  /** Champs tapés qui ne sont pas encore en base. */
  pending: Partial<T> = {};
  state: AutosaveState = { status: "idle", savedAt: null, error: null };
  private timer: ReturnType<typeof setTimeout> | undefined;
  private sending: Promise<void> | null = null;
  private listeners = new Set<() => void>();

  constructor(private send: (changes: Partial<T>) => Promise<unknown>, private delay = 800) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  getState = () => this.state;

  private set(patch: Partial<AutosaveState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }

  edit(change: Partial<T>) {
    Object.assign(this.pending, change);
    this.set({ status: "saving", error: null });
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), this.delay);
  }

  /** Envoie tout de suite ce qui attend. `true` : plus rien à enregistrer. */
  async flush(): Promise<boolean> {
    clearTimeout(this.timer);
    while (this.sending) await this.sending;
    if (Object.keys(this.pending).length === 0) return true;
    const batch = this.pending;
    this.pending = {};
    this.set({ status: "saving", error: null });
    let failure: Error | null = null;
    this.sending = this.send(batch).then(
      () => {},
      (e) => {
        failure = e instanceof Error ? e : new Error(String(e));
        this.pending = { ...batch, ...this.pending };
      },
    );
    await this.sending;
    this.sending = null;
    if (failure) {
      this.set({ status: "error", error: failure });
      return false;
    }
    const more = Object.keys(this.pending).length > 0;
    this.set({ status: more ? "saving" : "saved", savedAt: Date.now() });
    return !more;
  }
}
