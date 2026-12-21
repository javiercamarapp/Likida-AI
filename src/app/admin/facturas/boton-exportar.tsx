'use client';

import { useState, useTransition } from 'react';
import { Boton } from '@/app/ui-proto/piezas';
import { RespuestaBo, type ResultadoBo } from '../bo/campos';
import { accionExportarFacturas } from './acciones';
import { useT } from '@/lib/i18n/proveedor';
import { admin_dinero } from '@/lib/i18n/es/admin_dinero';

// El botón «Exportar CSV»: pide el archivo a la acción de servidor (que valida, arma, asienta la bitácora y devuelve el texto) y lo
// entrega como descarga desde el navegador. Los filtros viajan como campos ocultos de la propia forma: la acción los vuelve a validar.
export function BotonExportarFacturas({ estado, desde, hasta, deshabilitado }: { estado?: string; desde?: string; hasta?: string; deshabilitado?: boolean }) {
  const { t } = useT('admin_dinero', admin_dinero);
  const [pendiente, empezar] = useTransition();
  const [mensaje, setMensaje] = useState<ResultadoBo>(null);

  function exportar(fd: FormData) {
    setMensaje(null);
    empezar(async () => {
      const r = await accionExportarFacturas(fd);
      if (!r.ok) { setMensaje({ error: r.error }); return; }
      const url = URL.createObjectURL(new Blob([r.csv], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url; a.download = r.nombre;
      document.body.appendChild(a); a.click(); a.remove();
      URL.revokeObjectURL(url);
      setMensaje({ ok: `${t(r.filas === 1 ? 'neg5.fa_exportada.uno' : 'neg5.fa_exportada.otros', { n: r.filas })}${r.aviso ? ` ${r.aviso}` : ''}` });
    });
  }

  return (
    <form action={exportar}>
      <input type="hidden" name="estado" value={estado ?? ''} />
      <input type="hidden" name="desde" value={desde ?? ''} />
      <input type="hidden" name="hasta" value={hasta ?? ''} />
      <Boton type="submit" variante="s" icono="download" disabled={pendiente || deshabilitado}>{t('neg5.fa_exportar_csv')}</Boton>
      <RespuestaBo estado={mensaje} />
    </form>
  );
}
