'use client';

import { useActionState, useRef, useState } from 'react';
import { useFormStatus } from 'react-dom';
import { useRouter } from 'next/navigation';
import { Boton } from '../ui-proto/piezas';
import { useT } from '@/lib/i18n/proveedor';
import { publico } from '@/lib/i18n/es/publico';
import { MAX_ARCHIVO_SUBIDA_BYTES } from '@/lib/http/subidas_formulario';
import type { ArchivoSubido } from '@/lib/likida/portal_proveedor/subida';
import { aceptarInvitacionAccion, pedirCodigoAccion, verificarCodigoAccion, type EstadoAcceso } from './acciones';

// Los formularios del portal del proveedor. Nada de lo que comprueban aquí decide: todo se valida otra vez en el servidor.

function Enviar({ texto, pendiente }: { texto: string; pendiente: string }) {
  const { pending } = useFormStatus();
  return <Boton type="submit" variante="p" disabled={pending}>{pending ? pendiente : texto}</Boton>;
}
const Falla = ({ estado }: { estado: EstadoAcceso }) => (estado ? <p role="alert" className="acceso-nota">{estado.error}</p> : null);

export function FormaCorreo() {
  const { t } = useT('publico', publico);
  const [estado, accion] = useActionState(pedirCodigoAccion, null);
  return (
    <form action={accion} className="acceso-forma">
      <label className="fld"><span>{t('prv.entrar.correo')}</span>
        <input className="inp" type="email" name="correo" required maxLength={254} autoComplete="email" />
      </label>
      <Falla estado={estado} />
      <Enviar texto={t('prv.entrar.boton')} pendiente={t('prv.entrar.enviando')} />
    </form>
  );
}

export function FormaCodigo() {
  const { t } = useT('publico', publico);
  const [estado, accion] = useActionState(verificarCodigoAccion, null);
  return (
    <form action={accion} className="acceso-forma">
      <label className="fld"><span>{t('prv.codigo.campo')}</span>
        <input className="inp" name="codigo" required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,9}" maxLength={9} />
      </label>
      <Falla estado={estado} />
      <Enviar texto={t('prv.codigo.boton')} pendiente={t('prv.codigo.entrando')} />
    </form>
  );
}

export function FormaAceptar({ token }: { token: string }) {
  const { t } = useT('publico', publico);
  const [estado, accion] = useActionState(aceptarInvitacionAccion, null);
  return (
    <form action={accion} className="acceso-forma">
      <input type="hidden" name="token" value={token} />
      <Falla estado={estado} />
      <Enviar texto={t('prv.inv.boton')} pendiente={t('prv.inv.aceptando')} />
    </form>
  );
}

const MAX_ARCHIVOS = 5;

export function FormaSubir() {
  const { t } = useT('publico', publico);
  const router = useRouter();
  const campo = useRef<HTMLInputElement>(null);
  const [nombres, setNombres] = useState<string[]>([]);
  const [subiendo, setSubiendo] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resultado, setResultado] = useState<ArchivoSubido[]>([]);

  const subir = async (e: React.FormEvent) => {
    e.preventDefault();
    const elegidos = [...(campo.current?.files ?? [])];
    setError(null);
    setResultado([]);
    if (elegidos.length === 0) return setError(t('prv.subir.elige'));
    if (elegidos.length > MAX_ARCHIVOS || elegidos.reduce((s, a) => s + a.size, 0) > MAX_ARCHIVO_SUBIDA_BYTES) return setError(t('prv.subir.grande'));
    const cuerpo = new FormData();
    for (const a of elegidos) cuerpo.append('archivo', a);
    setSubiendo(true);
    try {
      const res = await fetch('/api/proveedor/subir', { method: 'POST', body: cuerpo });
      const r = (await res.json().catch(() => null)) as { archivos?: ArchivoSubido[] } | null;
      if (res.ok && r?.archivos) {
        setResultado(r.archivos);
        if (campo.current) campo.current.value = '';
        setNombres([]);
        router.refresh();
      } else {
        setError(t(res.status === 401 ? 'prv.subir.sesion' : res.status === 413 ? 'prv.subir.grande' : res.status === 429 ? 'prv.limite' : 'prv.subir.error'));
      }
    } catch {
      setError(t('prv.subir.red'));
    }
    setSubiendo(false);
  };

  return (
    <form onSubmit={subir} className="acceso-forma">
      <div className="acceso-archivo row">
        <input ref={campo} id="prv-archivos" className="sr" type="file" multiple accept=".xml,.pdf,text/xml,application/xml,application/pdf"
          aria-label={t('prv.subir.campo')} aria-describedby="prv-elegidos"
          onChange={(e) => setNombres([...(e.currentTarget.files ?? [])].map((a) => a.name))} />
        <label htmlFor="prv-archivos" className="btn btn-s">{t('prv.subir.elegir')}</label>
        <span id="prv-elegidos" className="muted sm">{nombres.length > 0 ? nombres.join(', ') : t('prv.subir.ninguno')}</span>
      </div>
      {error ? <p role="alert" className="acceso-nota">{error}</p> : null}
      <div role="status">
        {resultado.length > 0 ? (
          <div className="acceso-nota">
            <strong>{t('prv.subir.resultado')}</strong>
            <ul className="acceso-lista">{resultado.map((a, i) => <li key={i}>{a.nombre}: {t(`prv.r.${a.resultado}`)}</li>)}</ul>
          </div>
        ) : null}
      </div>
      <Boton type="submit" variante="p" disabled={subiendo}>{subiendo ? t('prv.subir.subiendo') : t('prv.subir.boton')}</Boton>
    </form>
  );
}
