// La hoja de muestra de la capa visual: renders, escena, placas, recuadros, botones y todas las gráficas con datos de EJEMPLO.
//   SALIDA=<archivo.html> npx vitest run --config vitest.manual.config.ts pruebas-manuales/muestra-visual.prueba.ts
// Usa los componentes REALES y el CSS real; las rutas de imagen apuntan a `public/` de este repositorio.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { mxnEntero } from '@/lib/formato';
import { Boton, FilaKpi, FilaLista, Insignia, Kpi, Lista, Rejilla, Tarjeta, Vacio } from '@/app/ui-proto/piezas';
import { Barras, BarrasH, Dona, Embudo, Leyenda, Linea, Progreso, Spark } from '@/app/ui-proto/graficas';
import { CuadroVisual, EscenaFija, Ilustracion, PlacaIcono, RENDERS } from '@/app/ui-proto/visual/ilustracion';
import { Anillo, Calendario, Cascada, Comparacion, Franja, Puntos, Recorrido } from '@/app/ui-proto/visual/graficas-visual';

const RAIZ = process.cwd();

const Seccion = ({ titulo, children }: { titulo: string; children: ReactNode }) => <section className="ms"><h2>{titulo}</h2>{children}</section>;
const dias = Array.from({ length: 28 }, (_, i) => ({ dia: `2026-12-${String(i + 1).padStart(2, '0')}`, valor: i === 11 ? null : [0, 2, 5, 3, 7, 1, 0][i % 7], texto: `${i + 1} dic` }));
const dinero = (v: number) => mxnEntero(v, 'es');

const hoja = (
  <div className="sk-app" style={{ display: 'block' }}><main className="anim" style={{ maxWidth: 1240, margin: '0 auto', padding: '32px 20px 80px' }}>
    <h1 style={{ fontSize: 34 }}>Hoja de muestra · Likida</h1>
    <p className="muted">Las piezas reales del sistema con datos de ejemplo. Nada de esto sale de una cuenta.</p>
    <Seccion titulo="Escena (Blender)">
      <div className="vz-escena"><video autoPlay muted playsInline controls poster="/images/visual/escena-ruta.webp"><source src="/images/visual/escena-ruta.mp4" type="video/mp4" /></video></div>
      <div className="mt"><Rejilla cols="g2"><EscenaFija escena="patio" alt="Maqueta de un patio de maniobras" /><EscenaFija escena="caseta" alt="Maqueta de una caseta" /></Rejilla></div>
    </Seccion>
    <Seccion titulo="Renders (Higgsfield)"><div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(150px,1fr))', gap: 16 }}>{RENDERS.map((r) => <div key={r} className="card" style={{ padding: 14, textAlign: 'center' }}><Ilustracion nombre={r} lado={120} clase="ms-c" /><span className="muted sm">{r}</span></div>)}</div></Seccion>
    <Seccion titulo="Placas y botones">
      <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}><PlacaIcono icono="truck" /><PlacaIcono icono="toll" /><PlacaIcono icono="receipt" tam="l" /><PlacaIcono icono="checkc" tono="ok" /><PlacaIcono icono="alert" tono="alerta" /><PlacaIcono icono="alert" tono="critico" /><PlacaIcono icono="live" tono="dark" /><Boton variante="p" icono="live">Principal</Boton><Boton icono="receipt">Secundario</Boton><Boton variante="g">Discreto</Boton><Insignia tono="ok">Conciliada</Insignia><Insignia tono="alerta">Por revisar</Insignia><Insignia tono="critico">Retenida</Insignia></div>
    </Seccion>
    <Seccion titulo="Recuadros">
      <Rejilla cols="g2"><CuadroVisual render="tractocamion" titulo="Tu primer viaje" acciones={<Boton variante="p">Empezar</Boton>}>Conecta tu sistema y Likida arma el resto.</CuadroVisual><CuadroVisual oscuro render="caseta" titulo="Peajes" acciones={<Boton variante="p">Abrir</Boton>}>Cada cruce contra su viaje.</CuadroVisual></Rejilla>
      <div className="mt"><FilaKpi><Kpi tono="acc" icono="truck" etiqueta="En ruta" valor="6" sub="salieron 12 en 14 días" grafica={<Spark valores={[1, 3, 2, 4, 3, 6]} />} /><Kpi icono="receipt" etiqueta="Por decidir" valor="4" sub="2 retenidas" grafica={<Spark valores={[6, 5, 7, 4, 5, 4]} />} /><Kpi icono="toll" etiqueta="Casetas" valor="18" sub="sin conciliar" grafica={<Progreso pct={72} />} /><Kpi icono="doc" etiqueta="Carta Porte" valor="3" sub="9 de 12 listas" grafica={<Progreso pct={75} />} /></FilaKpi></div>
      <div className="mt"><Rejilla cols="g2"><Tarjeta titulo="Fila enriquecida"><Lista><FilaLista icono="receipt" titulo="Liquidación A-104" sub="Espera una decisión" fin={<Insignia tono="alerta">Por revisar</Insignia>} chevron /><FilaLista icono="toll" titulo="Cruce sin respaldo" sub="Caseta de ejemplo" fin={<Insignia>Por verificar</Insignia>} chevron /></Lista></Tarjeta><Tarjeta titulo="Vacío"><Vacio icono="toll" titulo="Aún no hay cruces" sub="Sube el archivo de tu proveedor de tag." /></Tarjeta></Rejilla></div>
    </Seccion>
    <Seccion titulo="Gráficas nuevas"><Rejilla cols="g2">
      <Tarjeta titulo="Franja · ¿de qué está hecho?"><Franja aria="Cruces" total={100} partes={[{ etiqueta: 'Conciliadas', valor: 72, tono: 'tinta' }, { etiqueta: 'Por verificar', valor: 18, tono: 'medio' }, { etiqueta: 'Sin respaldo', valor: 10, tono: 'critico' }]} /></Tarjeta>
      <Tarjeta titulo="Cascada · ¿cómo se llegó?"><Cascada aria="Viaje" formato={dinero} inicio={{ etiqueta: 'Percepciones', valor: 8300 }} pasos={[{ etiqueta: 'Anticipo', valor: -1000 }, { etiqueta: 'Préstamo', valor: -400 }]} fin={{ etiqueta: 'Neto a pagar', valor: 6900 }} /></Tarjeta>
      <Tarjeta titulo="Anillo · ¿cuánto va?"><Anillo aria="Listas" hecho={9} total={12} sub={<><b>9 de 12</b><p className="muted sm">Cartas Porte completas</p></>} /></Tarjeta>
      <Tarjeta titulo="Calendario · ¿qué días?"><Calendario aria="Comprobaciones por día" iniciales={['L', 'M', 'M', 'J', 'V', 'S', 'D']} dias={dias} leyenda={{ menos: 'Menos', mas: 'Más', sinDato: 'Sin dato' }} /></Tarjeta>
      <Tarjeta titulo="Recorrido · ¿en qué paso va?"><Recorrido aria="Viaje" hitos={[{ etiqueta: 'Salida', detalle: '3 dic, 8:10', estado: 'hecho' }, { etiqueta: 'Evidencias', detalle: '6 de 6', estado: 'hecho' }, { etiqueta: 'Cuadre', detalle: 'En revisión', estado: 'ahora' }, { etiqueta: 'Pago', estado: 'falta' }]} /></Tarjeta>
      <Tarjeta titulo="Puntos · ¿cuántos de cuántos?"><Puntos aria="Unidades" partes={[{ etiqueta: 'Con señal', valor: 14, tono: 'tinta' }, { etiqueta: 'Sin señal', valor: 4, tono: 'alerta' }]} /></Tarjeta>
      <Tarjeta titulo="Comparación · ¿más que antes?"><Comparacion actual={{ etiqueta: 'Diciembre', valor: 42 }} anterior={{ etiqueta: 'Noviembre', valor: 35 }} /></Tarjeta>
      <Tarjeta variante="dark" titulo="En la tarjeta oscura"><Franja aria="Neto" partes={[{ etiqueta: 'Enviadas', valor: 30, tono: 'tinta' }, { etiqueta: 'Por enviar', valor: 12, tono: 'medio' }]} /></Tarjeta>
    </Rejilla></Seccion>
    <Seccion titulo="Gráficas que ya estaban"><Rejilla cols="g3">
      <Tarjeta titulo="Barras"><Barras valores={[3, 5, 2, 7, 6]} etiquetas={['L', 'M', 'M', 'J', 'V']} hi={4} /></Tarjeta>
      <Tarjeta titulo="Línea"><Linea valores={[3, 5, 4, 7, 6, 8]} etiquetas={['1', '2', '3', '4', '5', '6']} /></Tarjeta>
      <Tarjeta titulo="Dona"><div className="row dona-fila"><Dona centro="72%" partes={[{ etiqueta: 'a', valor: 72 }, { etiqueta: 'b', valor: 28 }]} /><Leyenda partes={[{ etiqueta: 'Conciliadas', valor: 72 }, { etiqueta: 'Resto', valor: 28 }]} /></div></Tarjeta>
      <Tarjeta titulo="Barras horizontales"><BarrasH filas={[{ etiqueta: 'Diésel', valor: 62 }, { etiqueta: 'Casetas', valor: 28 }, { etiqueta: 'Otros', valor: 10 }]} /></Tarjeta>
      <Tarjeta titulo="Embudo"><Embudo filas={[{ etiqueta: 'Contacto', valor: 40 }, { etiqueta: 'Cita', valor: 12 }, { etiqueta: 'Piloto', valor: 3 }]} /></Tarjeta>
    </Rejilla></Seccion>
  </main></div>
);

export function escribirMuestra(destino: string): void {
  const css = readFileSync(join(RAIZ, 'src/app/ui-proto/proto.css'), 'utf8');
  const cuerpo = renderToStaticMarkup(hoja);
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Likida · Hoja de muestra</title><style>*{box-sizing:border-box;margin:0;padding:0}${css}.ms{margin-top:44px}.ms>h2{font-size:20px;margin-bottom:14px}.ms-c{margin:0 auto 6px}</style></head><body>${cuerpo}</body></html>`
    .replace(/(["(\s])\/(images|fonts)\//g, `$1file://${encodeURI(RAIZ)}/public/$2/`);
  writeFileSync(destino, html);
}
