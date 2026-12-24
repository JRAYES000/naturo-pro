/**
 * Dictée vocale via la Web Speech API du navigateur (Chrome, Edge, Safari) : gratuite,
 * sans envoi à nos serveurs. `supported` est faux ailleurs (Firefox) : masquer le bouton.
 */
import { useCallback, useEffect, useRef, useState } from "react";

const ERRORS: Record<string, string> = {
  "not-allowed": "Micro bloqué : autorisez-le pour ce site dans votre navigateur, puis réessayez.",
  "service-not-allowed": "Micro bloqué : autorisez-le pour ce site dans votre navigateur, puis réessayez.",
  "audio-capture": "Aucun micro trouvé : branchez-en un, puis réessayez.",
  network: "La dictée a besoin d'Internet : vérifiez votre connexion.",
};

/** `onError` reçoit une phrase à afficher ; un silence ou un arrêt volontaire n'en est pas une. */
export function useDictation(onText: (text: string) => void, onError?: (message: string) => void) {
  const Ctor: any = typeof window !== "undefined" ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition : null;
  const [listening, setListening] = useState(false);
  const recRef = useRef<any>(null);
  const onTextRef = useRef(onText);
  onTextRef.current = onText;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const stop = useCallback(() => { recRef.current?.stop(); }, []);
  /** Arrête en jetant ce qui n'est pas encore écrit : le message vient de partir. */
  const cancel = useCallback(() => { if (recRef.current) { recRef.current.onresult = null; recRef.current.abort(); } }, []);

  const start = useCallback(() => {
    if (!Ctor || recRef.current) return;
    const rec = new Ctor();
    rec.lang = "fr-FR";
    rec.continuous = true;
    rec.interimResults = false;
    rec.onresult = (e: any) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal) onTextRef.current(e.results[i][0].transcript.trim());
      }
    };
    rec.onend = () => { recRef.current = null; setListening(false); };
    rec.onerror = (e: any) => {
      recRef.current = null;
      setListening(false);
      if (ERRORS[e?.error]) onErrorRef.current?.(ERRORS[e.error]);
    };
    recRef.current = rec;
    try {
      rec.start();
    } catch {
      recRef.current = null;
      return onErrorRef.current?.("La dictée n'a pas pu démarrer, réessayez.");
    }
    setListening(true);
  }, [Ctor]);

  useEffect(() => () => recRef.current?.abort(), []);

  return { supported: !!Ctor, listening, start, stop, cancel };
}
