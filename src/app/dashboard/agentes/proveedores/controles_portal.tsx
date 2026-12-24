'use client';

import { useActionState, useEffect } from 'react';
import { useFormStatus } from 'react-dom';
import { useRouter } from 'next/navigation';
import { RotateCcw, Send } from 'lucide-react';
import { Boton, BotonConfirmar, CampoSelect, CampoTexto, Icono } from '@/app/dashboard/agentes/piezas';
import type { AccionProveedores } from './controles';
import { useIdioma, useT } from '@/lib/i18n/proveedor';
import { agentes as agentesEs } from '@/lib/i18n/es/agentes';

// Invitar, reenviar y revocar el acceso al portal de proveedores (1045). El permiso vive en cada server action, no aquí.

function useRefrescar(estado: { aviso?: string } | null) {
  const router = useRouter();
  useEffect(() => { if (estado?.aviso) router.refresh(); }, [estado, router]);
}

function Mensaje({ estado }: { estado: { error?: string; aviso?: string } | null }) {
  if (estado?.error) return <p role="alert" className="ag-msg" data-tono="bad">{estado.error}</p>;
  if (estado?.aviso) return <p role="status" className="ag-msg">{estado.aviso}</p>;
  return null;
}

function Enviar({ texto, pendiente, icono, suave }: { texto: string; pendiente: string; icono: React.ReactNode; suave?: boolean }) {
  const { pending } = useFormStatus();
  return <Boton type="submit" tamano="sm" variante={suave ? 'secondary' : 'primary'} loading={pending} icono={icono}>{pending ? pendiente : texto}</Boton>;
}

export function FormaInvitar({ invitar }: { invitar: AccionProveedores }) {
  const { t: tx } = useT('agentes', agentesEs);
  const idioma = useIdioma();
  const [estado, accion] = useActionState(invitar, null);
  useRefrescar(estado);
  return (
    <form action={accion} className="ag-forma">
      <div className="ag-cols">
        <div className="ag-pila--s">
          <CampoTexto etiqueta={tx('ppv.rfc')} name="rfc" required maxLength={15} autoComplete="off" autoCapitalize="characters" spellCheck={false} />
          <CampoTexto tipo="email" etiqueta={tx('ppv.correo')} name="correo" required maxLength={254} autoComplete="off" />
        </div>
        <div className="ag-pila--s">
          <CampoTexto etiqueta={tx('ppv.nombre')} name="nombre" maxLength={120} autoComplete="off" />
          <CampoSelect etiqueta={tx('ppv.idioma')} name="idioma" defaultValue={idioma}>
            <option value="es">{tx('ppv.idioma.es')}</option>
            <option value="en">{tx('ppv.idioma.en')}</option>
          </CampoSelect>
        </div>
      </div>
      <div className="row"><Enviar texto={tx('ppv.invitar')} pendiente={tx('ppv.enviando')} icono={<Icono icono={Send} tam={14} />} /></div>
      <Mensaje estado={estado} />
    </form>
  );
}

export function BotonesAcceso({ id, rfc, correo, reenviar, revocar }: {
  id: string; rfc: string; correo: string; reenviar: AccionProveedores; revocar: AccionProveedores;
}) {
  const { t: tx } = useT('agentes', agentesEs);
  const [r, accionReenviar] = useActionState(reenviar, null);
  const [v, accionRevocar] = useActionState(revocar, null);
  useRefrescar(r);
  useRefrescar(v);
  return (
    <div className="ag-pila--s">
      <div className="row">
        <form action={accionReenviar}>
          <input type="hidden" name="id" value={id} />
          <Enviar suave texto={tx('ppv.reenviar')} pendiente={tx('ppv.enviando')} icono={<Icono icono={RotateCcw} tam={14} />} />
        </form>
        <form action={accionRevocar}>
          <input type="hidden" name="id" value={id} />
          <BotonConfirmar etiqueta={tx('ppv.revocar')} titulo={tx('ppv.revocar.titulo', { rfc })}
            descripcion={tx('ppv.revocar.texto', { correo })} etiquetaConfirmar={tx('ppv.revocar.si')} />
        </form>
      </div>
      <Mensaje estado={r} />
      <Mensaje estado={v} />
    </div>
  );
}
