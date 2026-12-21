'use client';

import { useActionState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Ban } from 'lucide-react';
import { AvisoResultado, BotonConfirmar, CampoTextarea, Icono, type ResultadoUI } from '../piezas';
import './peajes.css';
import { useT } from '@/lib/i18n/proveedor';
import { agentes as agentesEs } from '@/lib/i18n/es/agentes';

export type EstadoAnular = { ok?: string; error?: string } | null;
export type AccionAnular = (prev: EstadoAnular, fd: FormData) => Promise<EstadoAnular>;

/**
 * «Anular desglose»: para el archivo subido por error. Pide un MOTIVO (obligatorio:
 * una anulación sin porqué es la que nadie puede defender), lo dice todo en el
 * diálogo —qué deja de contar y que el archivo correcto puede volver a mandarse— y
 * no borra nada: el desglose queda de constancia con quién y por qué.
 */
export function BotonAnular({ anular, desgloseId }: { anular: AccionAnular; desgloseId: string }) {
  const { t: tx } = useT('agentes', agentesEs);
  const [estado, accion, pendiente] = useActionState(anular, null);
  const router = useRouter();

  useEffect(() => {
    if (estado?.ok) router.refresh();
  }, [estado, router]);

  return (
    <form action={accion} className="rv-pj-control">
      <input type="hidden" name="desglose" value={desgloseId} />
      <BotonConfirmar
        etiqueta={tx('rest.anular')} icono={<Icono icono={Ban} tam={14} />} titulo={tx('rest.anular_este_desglose')} etiquetaConfirmar={tx('rest.anular_desglose')} deshabilitado={pendiente}
        descripcion={(
          <div className="rv-pj-dialogo">
            <p>{tx('rest.deja_de_aparecer_aqui_de_contar')}</p>
            <CampoTextarea etiqueta={tx('rest.motivo_obligatorio_hasta_500_caracteres')} name="motivo" required maxLength={500} rows={3} />
          </div>
        )}
      />
      <AvisoResultado estado={estado as ResultadoUI} compacto />
    </form>
  );
}
