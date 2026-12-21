'use client';

import { useT } from '@/lib/i18n/proveedor';
import { dinero } from '@/lib/i18n/es/dinero';
import { useActionState, useState } from 'react';
import { useFormStatus } from 'react-dom';
import { Boton } from '@/app/ui-proto/piezas';
import { AvisoResultado } from '@/app/admin/ui/aviso-resultado';
import { BotonConfirmar } from '@/app/admin/ui/confirmar';
import { resto as restoEs } from '@/lib/i18n/es/resto';

// ═══════════════════════════════════════════════════════════════════════════
// LA PANTALLA DE "MIS REGLAS" — lado del navegador.
//
// El catálogo viaja como PROP y no por import: `catalogo.ts` es puro, pero el
// resto de la cadena (`traductor`, `repo`) arrastra `supabaseAdmin`, y la
// costumbre de la casa —`MODOS_TARIFA` en clientes, `AREAS_DE_LLAVE` en
// llaves-api— es que el dato del servidor baje como prop.
//
// DOS PASOS SIEMPRE, y es la pieza que sostiene el diseño: escribir la frase
// NO enciende nada. Lo que se guarda es la interpretación, y hasta que la
// persona lee "voy a avisarte cuando…" y aprieta el botón, la regla no vigila.
// La base lo exige además (`regla_vigilancia_activa_confirmada`, 0229), así
// que este flujo no es la única defensa — es la que se ve.
// ═══════════════════════════════════════════════════════════════════════════

export interface CampoPlantilla {
  nombre: string;
  etiqueta: string;
  tipo: 'numero' | 'opcion';
  opciones?: ReadonlyArray<{ valor: string; rotulo: string }>;
  sufijo?: string;
}

export interface PlantillaEnPantalla {
  id: string;
  titulo: string;
  queVigila: string;
  ejemplos: readonly string[];
  campos: readonly CampoPlantilla[];
}

export type ResultadoForma =
  | { ok: true; mensaje: string }
  | { ok: false; error: string; puedoVigilar?: string[] }
  | null;
export type AccionForma = (previo: ResultadoForma, fd: FormData) => Promise<ResultadoForma>;

function Resultado({ estado }: { estado: ResultadoForma }) {
  const { t: tr } = useT('dinero', dinero);
  if (!estado) return null;
  if (estado.ok) return <div className="cta-arriba"><AvisoResultado estado={{ ok: true, mensaje: estado.mensaje }} compacto /></div>;
  return (
    <div className="cta-arriba">
      <AvisoResultado estado={{ ok: false, error: estado.error }} compacto />
      {/* La mitad honesta de la negativa: un «no puedo» a secas deja a la persona adivinando qué sí. */}
      {estado.puedoVigilar && estado.puedoVigilar.length > 0 ? (
        <div className="cta-arriba">
          <p className="li-t">{tr('reglas.forma.estoEsLoQue')}</p>
          <ul className="cta-lista">{estado.puedoVigilar.map((linea) => <li key={linea}>{linea}</li>)}</ul>
        </div>
      ) : null}
    </div>
  );
}

function BotonEnvio({ etiqueta, variante = 's' }: { etiqueta: string; variante?: 'p' | 's' }) {
  const { t } = useT('resto', restoEs);
  const { pending } = useFormStatus();
  return <Boton type="submit" variante={variante} disabled={pending} aria-busy={pending || undefined}>{pending ? t('cta.enviando') : etiqueta}</Boton>;
}

/**
 * El campo de texto libre. Lo único que hace es MANDAR LA FRASE a interpretar:
 * el botón dice "Interpretar" y no "Crear regla" a propósito — prometer que
 * ya quedó creada sería mentir sobre el paso que falta.
 */
export function FormaEscribirRegla({ accion, ejemplos }: {
  accion: AccionForma;
  ejemplos: readonly string[];
}) {
  const { t: tr } = useT('dinero', dinero);
  const [estado, despachar] = useActionState(accion, null);
  const [texto, setTexto] = useState('');

  return (
    <form action={despachar}>
      <div className="fld">
        <label htmlFor="regla-texto">{tr('reglas.forma.deQueQuieresQue')}</label>
        <textarea className="txt" id="regla-texto" name="texto" required maxLength={400} rows={3} aria-describedby="regla-ayuda"
          value={texto} onChange={(e) => setTexto(e.target.value)} placeholder={tr('reglas.forma.avisameSiUnGasto')} />
        <span className="muted sm" id="regla-ayuda">{tr('reglas.forma.escribeloComoSeLo')}</span>
      </div>
      <div className="row cta-ejemplos">
        {ejemplos.map((e) => <button key={e} type="button" className="chip" onClick={() => setTexto(e)}>{e}</button>)}
      </div>
      <BotonEnvio etiqueta={tr('reglas.forma.interpretar')} variante="p" />
      <Resultado estado={estado} />
    </form>
  );
}

/**
 * El camino SIN modelo: elegir la vigilancia de la lista y teclear sus
 * números. Existe para que el producto no dependa del proveedor —y para que
 * una flota que agotó su techo de IA del día siga pudiendo declarar reglas.
 */
export function FormaElegirAMano({ accion, plantillas }: {
  accion: AccionForma;
  plantillas: readonly PlantillaEnPantalla[];
}) {
  const { t: tr } = useT('dinero', dinero);
  const [estado, despachar] = useActionState(accion, null);
  const [elegida, setElegida] = useState(plantillas[0]?.id ?? '');
  const plantilla = plantillas.find((p) => p.id === elegida) ?? plantillas[0];

  if (!plantilla) return null;

  return (
    <form action={despachar}>
      <div className="fld">
        <label htmlFor="regla-plantilla">{tr('reglas.forma.vigilancia')}</label>
        <select className="sel" id="regla-plantilla" name="plantilla" value={elegida} onChange={(e) => setElegida(e.target.value)} aria-describedby="regla-que">
          {plantillas.map((p) => <option key={p.id} value={p.id}>{p.titulo}</option>)}
        </select>
        <span className="muted sm" id="regla-que">{plantilla.queVigila}</span>
      </div>
      <div className="frow">
        {plantilla.campos.map((c) => (
          <div className="fld" key={c.nombre}>
            <label htmlFor={`p-${c.nombre}`}>{`${c.etiqueta}${c.sufijo ? ` (${c.sufijo})` : ''}`}</label>
            {c.tipo === 'opcion' ? (
              <select className="sel" id={`p-${c.nombre}`} name={`p_${c.nombre}`}>
                {(c.opciones ?? []).map((o) => <option key={o.valor} value={o.valor}>{o.rotulo}</option>)}
              </select>
            ) : <input className="inp" id={`p-${c.nombre}`} name={`p_${c.nombre}`} type="number" step="any" min="0" required />}
          </div>
        ))}
      </div>
      <BotonEnvio etiqueta={tr('reglas.forma.prepararLaRegla')} />
      <Resultado estado={estado} />
    </form>
  );
}

/** Un botón que manda un id: confirmar, pausar y reanudar son esta forma con otra etiqueta. */
export function BotonDeRegla({ accion, id, etiqueta, variante = 's' }: { accion: AccionForma; id: string; etiqueta: string; variante?: 'p' | 's' }) {
  const [estado, despachar] = useActionState(accion, null);
  return (
    <form action={despachar}>
      <input type="hidden" name="id" value={id} />
      <BotonEnvio etiqueta={etiqueta} variante={variante} />
      {estado && !estado.ok ? <Resultado estado={estado} /> : null}
    </form>
  );
}

/** Borrar una regla con el diálogo de confirmación único del panel: dice lo que se pierde (la regla y la memoria de lo que ya avisó). */
export function BorrarRegla({ accion, id }: { accion: AccionForma; id: string }) {
  const { t: tr } = useT('dinero', dinero);
  const [estado, despachar] = useActionState(accion, null);
  return (
    <form action={despachar}>
      <input type="hidden" name="id" value={id} />
      <BotonConfirmar etiqueta={tr('reglas.forma.borrar')} tono="peligro" etiquetaConfirmar={tr('reglas.forma.siBorrarla')}
        titulo={tr('reglas.forma.borrarEstaRegla')} descripcion={tr('reglas.forma.seVaLaRegla')} className="btn btn-g" />
      {estado && !estado.ok ? <Resultado estado={estado} /> : null}
    </form>
  );
}

/**
 * El límite de frecuencia de UNA regla (0520): cuántos avisos como máximo en 24 h y cuántas horas de separación entre dos avisos. Lo que se
 * pospone no se pierde: sale agrupado en el siguiente aviso permitido.
 */
export function FormaFrecuencia({ accion, id, maxAvisosDia, minHorasEntreAvisos }: {
  accion: AccionForma; id: string; maxAvisosDia: number; minHorasEntreAvisos: number;
}) {
  const { t: tr } = useT('dinero', dinero);
  const [estado, despachar] = useActionState(accion, null);
  return (
    <form action={despachar}>
      <input type="hidden" name="id" value={id} />
      <div className="frow">
        <div className="fld"><label htmlFor={`max-${id}`}>{tr('reglas.forma.maximoDeAvisosEn')}</label>
          <input className="inp" id={`max-${id}`} type="number" name="maxAvisosDia" min={1} max={24} step={1} required defaultValue={maxAvisosDia} /></div>
        <div className="fld"><label htmlFor={`min-${id}`}>{tr('reglas.forma.horasEntreUnAviso')}</label>
          <input className="inp" id={`min-${id}`} type="number" name="minHorasEntreAvisos" min={0} max={168} step={1} required defaultValue={minHorasEntreAvisos} /></div>
      </div>
      <BotonEnvio etiqueta={tr('reglas.forma.guardarLimite')} />
      <Resultado estado={estado} />
    </form>
  );
}
