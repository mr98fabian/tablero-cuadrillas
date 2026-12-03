import { useCallback, useRef, useState } from 'react';

type Rec = {
  lang: string;
  interimResults: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start: () => void;
  stop: () => void;
};

const Ctor = (): (new () => Rec) | undefined =>
  typeof window === 'undefined'
    ? undefined
    : ((window as unknown as Record<string, unknown>).SpeechRecognition ??
        (window as unknown as Record<string, unknown>).webkitSpeechRecognition) as (new () => Rec) | undefined;

/** Dictado opcional. Si el navegador no lo soporta o no hay red, `supported` es false y no se muestra. */
export function useVoice(lang: 'es' | 'en', onText: (text: string) => void) {
  const [listening, setListening] = useState(false);
  const rec = useRef<Rec | null>(null);
  const supported = !!Ctor() && (typeof navigator === 'undefined' || navigator.onLine);

  const toggle = useCallback(() => {
    if (rec.current) {
      rec.current.stop();
      return;
    }
    const C = Ctor();
    if (!C) return;
    const r = new C();
    r.lang = lang === 'es' ? 'es-US' : 'en-US';
    r.interimResults = false;
    r.onresult = (e) => {
      const text = Array.from(e.results)
        .map((x) => x[0]!.transcript)
        .join(' ')
        .trim();
      if (text) onText(text);
    };
    r.onend = r.onerror = () => {
      rec.current = null;
      setListening(false);
    };
    rec.current = r;
    setListening(true);
    try {
      r.start();
    } catch {
      rec.current = null;
      setListening(false);
    }
  }, [lang, onText]);

  return { supported, listening, toggle };
}
