'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Boton } from '@/app/ui-proto/piezas';
import { AvisoResultado } from '@/app/ui-proto/resultado';
import type { ResultadoAccion } from '@/app/ui-proto/logica/resultado';
import { useT } from '@/lib/i18n/proveedor';
import { resto as restoEs } from '@/lib/i18n/es/resto';
import { leerEventoRegistro, META_APP_ID, META_SDK_VERSION, OPCIONES_LOGIN, URL_SDK_FACEBOOK } from '@/lib/meta/registro_insertado_publico';

interface Fb {
  init(o: Record<string, unknown>): void;
  login(cb: (r: { authResponse?: { code?: string } | null }) => void, o: Record<string, unknown>): void;
}
const sdk = () => (window as unknown as { FB?: Fb }).FB;

/** Lo que tarda como mucho la ventana en decir qué número se eligió, después de dar el permiso. */
const ESPERA_NUMERO_MS = 4_000;

/**
 * El botón que abre el registro de WhatsApp de Meta. El SDK de Facebook se carga solo en esta pantalla y desde un script propio ya
 * autorizado (como Turnstile), porque la CSP lo permite únicamente aquí. La CSP es la del documento con que se entró al panel: si se llegó
 * navegando desde otra pantalla, se recarga una vez para recibir la de ésta.
 */
export function ConectarWhatsApp({ conectar, otro }: {
  conectar: (p: { code: string; phoneNumberId: string | null }) => Promise<ResultadoAccion>;
  otro: boolean;
}) {
  const { t } = useT('resto', restoEs);
  const router = useRouter();
  const [fase, setFase] = useState<'cargando' | 'listo' | 'conectando'>('cargando');
  const [aviso, setAviso] = useState<ResultadoAccion>(null);
  const numero = useRef<string | null>(null);
  const avisado = useRef<(() => void) | null>(null);

  useEffect(() => {
    const entrada = performance.getEntriesByType('navigation')[0];
    if (entrada && new URL(entrada.name).pathname.replace(/\/$/, '') !== window.location.pathname.replace(/\/$/, '')) {
      window.location.reload();
      return;
    }
    const escuchar = (e: MessageEvent) => {
      const ev = leerEventoRegistro(e.origin, e.data);
      if (ev?.tipo !== 'fin') return;
      numero.current = ev.phoneNumberId;
      avisado.current?.();
    };
    const iniciar = () => {
      const fb = sdk();
      if (!fb) return;
      fb.init({ appId: META_APP_ID, autoLogAppEvents: false, xfbml: false, version: META_SDK_VERSION });
      setFase('listo');
    };
    const fallo = () => { setFase('listo'); setAviso({ error: t('cxwa.sin_sdk') }); };
    window.addEventListener('message', escuchar);
    let s: HTMLScriptElement | null = null;
    if (sdk()) queueMicrotask(iniciar);
    else {
      s = document.createElement('script');
      s.src = URL_SDK_FACEBOOK;
      s.async = true;
      s.crossOrigin = 'anonymous';
      s.addEventListener('load', iniciar);
      s.addEventListener('error', fallo);
      document.head.appendChild(s);
    }
    return () => {
      window.removeEventListener('message', escuchar);
      s?.removeEventListener('load', iniciar);
      s?.removeEventListener('error', fallo);
    };
  }, [t]);

  async function terminar(code: string) {
    setFase('conectando');
    // El permiso y el número llegan por dos caminos y en cualquier orden. Si el número no llega, el servidor lo resuelve cuando hay uno solo.
    if (!numero.current) {
      await new Promise<void>((listo) => { avisado.current = listo; setTimeout(listo, ESPERA_NUMERO_MS); });
      avisado.current = null;
    }
    try {
      setAviso(await conectar({ code, phoneNumberId: numero.current }));
      router.refresh();
    } catch { setAviso({ error: t('cxwa.e.guardar') }); }
    setFase('listo');
  }

  function abrir() {
    const fb = sdk();
    if (!fb) { setAviso({ error: t('cxwa.sin_sdk') }); return; }
    numero.current = null;
    setAviso(null);
    // La función que recibe el SDK no puede ser `async`: la rechaza.
    fb.login((r) => {
      const code = r.authResponse?.code;
      if (code) void terminar(code); else setAviso({ error: t('cxwa.cancelado') });
    }, OPCIONES_LOGIN);
  }

  return (
    <div>
      <Boton variante="p" icono="wa" disabled={fase !== 'listo'} aria-busy={fase === 'conectando'} onClick={abrir}>
        {fase === 'cargando' ? t('cxwa.cargando') : fase === 'conectando' ? t('cxwa.conectando') : otro ? t('cxwa.abrir_otro') : t('cxwa.abrir')}
      </Boton>
      {fase === 'conectando' ? <p className="muted sm mt-s" role="status">{t('cxwa.conectando.sub')}</p> : null}
      <AvisoResultado estado={aviso} compacto />
    </div>
  );
}
