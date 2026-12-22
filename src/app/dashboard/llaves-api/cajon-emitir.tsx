'use client';

import { useActionState, useId } from 'react';
import { Cajon } from '@/app/ui-proto/capas';
import { Boton } from '@/app/ui-proto/piezas';
import { useAbrirPorUrl } from '@/app/ui-proto/logica/abrir-por-url';
import type { OpcionArea } from '@/lib/auth/llave-api-escritura';
import { useT } from '@/lib/i18n/proveedor';
import { resto as restoEs } from '@/lib/i18n/es/resto';
import { FormaEmision, type AccionForma } from './forma';

/** «Emitir llave» en cajón. El resultado (con el secreto, que solo existe en esa respuesta) vive aquí y no dentro del cajón: cerrarlo por error y
 *  volver a abrirlo lo sigue enseñando. Se abre con el botón o con `?abrir=emitir-llave`. El botón de emitir va en el pie, apunta a la forma con
 *  `form=` y se deshabilita mientras corre (emitir no es idempotente: el doble clic daría dos llaves). */
export function CajonEmitirLlave({ titulo, disparador, abiertoInicial = false, accion, areas, vigencias, vigenciaDefault }: {
  titulo: string;
  disparador: string;
  abiertoInicial?: boolean;
  accion: AccionForma;
  areas: ReadonlyArray<OpcionArea>;
  vigencias: ReadonlyArray<{ valor: string; rotulo: string }>;
  vigenciaDefault: string;
}) {
  const { t } = useT('resto', restoEs);
  const idForma = useId();
  const { abierto, abrir, cerrar } = useAbrirPorUrl({ id: 'emitir-llave', abiertoInicial });
  const [estado, despachar, pendiente] = useActionState(accion, null);
  return (
    <>
      <Boton variante="p" icono="key" aria-haspopup="dialog" onClick={abrir}>{disparador}</Boton>
      <Cajon abierto={abierto} alCerrar={cerrar} titulo={titulo}
        pie={<Boton type="submit" form={idForma} variante="p" icono="key" disabled={pendiente} aria-busy={pendiente}>{pendiente ? t('llaves.emitiendo') : t('llaves.emitir_llave')}</Boton>}>
        <FormaEmision estado={estado} despachar={despachar} idForma={idForma} areas={areas} vigencias={vigencias} vigenciaDefault={vigenciaDefault} />
      </Cajon>
    </>
  );
}
