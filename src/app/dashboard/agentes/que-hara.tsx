'use client';

import { useState } from 'react';
import { proto as protoEs } from '@/lib/i18n/es/proto';
import { useT } from '@/lib/i18n/proveedor';
import { Boton, Insignia } from '@/app/ui-proto/piezas';
import { Icono } from '@/app/ui-proto/iconos';
import { Modal } from '@/app/ui-proto/capas';

/** «Qué hará»: el anuncio de un agente que esta flota todavía no enciende. Texto fijo, sin datos ni acciones. */
export function QueHara({ nombre, queHara, puntos }: { nombre: string; queHara: string; puntos: readonly string[] }) {
  const { t } = useT('proto', protoEs);
  const [abierto, setAbierto] = useState(false);
  return (
    <>
      <Boton variante="s" icono="eye" aria-label={t('ag.que_hara_a', { nombre })} onClick={() => setAbierto(true)}>{t('ag.que_hara')}</Boton>
      <Modal abierto={abierto} titulo={nombre} alCerrar={() => setAbierto(false)} acciones={[{ texto: t('m.cerrar') }]}>
        <div className="row mb"><Insignia>{t('ini.ag.prox')}</Insignia><Icono nombre="lock" /><span className="muted">{t('ag.hasta')}</span></div>
        <p>{queHara}</p>
        <ul className="lista-puntos">{puntos.map((p) => <li key={p}>{p}</li>)}</ul>
        <p className="muted sm">{t('ag.nota')}</p>
      </Modal>
    </>
  );
}
