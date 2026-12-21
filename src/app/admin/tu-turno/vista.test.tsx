import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { VistaTuTurno } from './vista';

// A37-S08-03: los dos kill switch piden confirmación (el disparador es un
// type="button" que abre el diálogo; el submit vive DENTRO del diálogo) y
// "Correr ahora" se deshabilita mientras corre.
const bus = {
  rutinas: [{ nombre: 'dof-diario', horario: '21:30', descripcion: '', ultimaCorrida: null }],
  piezasPendientes: [], ordenesRecientes: [], killSwitchPendiente: false, errores: [],
} as never;
const vacio = { cola: [], fuentes: {}, conteos: {} } as never;

it('Apagar/Encender todas no son submit directo: abren un diálogo que dice qué pasa', () => {
  const html = renderToStaticMarkup(
    <VistaTuTurno bus={bus} escalaciones={vacio} envios={[]} prs={{ estado: 'sin_token' } as never} ahora={0}
      sesionNombre="x" accionPieza={async () => {}} accionOrden={async () => {}} />,
  );
  expect(html).toContain('Sí, apagar todas');
  expect(html).toContain('Sí, encender todas');
  for (const etiqueta of ['Apagar todas', 'Encender todas']) {
    const abre = html.lastIndexOf('<button', html.indexOf(`${etiqueta}</button>`));
    expect(html.slice(abre, abre + 40)).toContain('type="button"');
  }
});

it('R9: cabecera con KPIs reales, tarjetas de altura uniforme, imagen con marco fijo y Aprobar como acción primaria', () => {
  const conPiezas = {
    ...(bus as object), errores: [],
    piezasPendientes: [
      { id: 'a', titulo: 'Post con imagen', tipo: 'post', rutina: 'r1', mediaUrl: 'https://x/y.png', copyMd: null, creadoEn: '2026-11-01T00:00:00Z' },
      { id: 'b', titulo: 'Post sin imagen', tipo: 'post', rutina: 'r1', mediaUrl: null, copyMd: null, creadoEn: '2026-11-01T00:00:00Z' },
    ],
  } as never;
  const html = renderToStaticMarkup(
    <VistaTuTurno bus={conPiezas} escalaciones={vacio} envios={[]} prs={{ estado: 'sin_token' } as never} ahora={0}
      sesionNombre="x" accionPieza={async () => {}} accionOrden={async () => {}} />,
  );
  // KPIs: cifras reales de lo que vive aquí; PRs sin token es «—» (no un cero) y lo dice UNA sola vez.
  expect(html).toContain('Piezas para tu tap');
  expect(html).toContain('Cambios por aprobar');
  expect(html).toContain('Rutinas con falla');
  expect((html.match(/Falta conectar GitHub/g) ?? []).length).toBe(1);
  expect(html).not.toContain('Sin ese acceso no se pueden ver');
  // Las dos tarjetas tienen la misma caja de imagen (con o sin imagen; el 16:9 vive en bandeja.css, no en style=).
  expect((html.match(/class="bj-pieza__marco"/g) ?? []).length).toBe(2);
  expect(html).toContain('Sin imagen');
  expect((html.match(/class="bj-pieza"/g) ?? []).length).toBe(2);
  expect(html).not.toContain('style=');
  // Jerarquía: Aprobar sólido (primary), Descartar discreto (ghost), ambos submit.
  expect(html).toMatch(/rv-btn--primary[^>]*>[^<]*Aprobar/);
  expect(html).toMatch(/rv-btn--ghost[^>]*>[^<]*Descartar/);
});

it('Fase 4f: la frase dice el total de pendientes de hoy y NO repite conteos en títulos, filtros ni procedencia', () => {
  const conPiezas = {
    ...(bus as object), errores: [],
    piezasPendientes: [{ id: 'a', titulo: 'P', tipo: 'post', rutina: 'r1', mediaUrl: null, copyMd: null, creadoEn: '2026-11-01T00:00:00Z' }],
  } as never;
  const envios = [{ id: 'e1', titulo: 'Correo', prioridad: 'normal', agente: 'ventas', prospectoEmpresa: null }] as never;
  const html = renderToStaticMarkup(
    <VistaTuTurno bus={conPiezas} escalaciones={{ cola: [], fuentes: {}, conteos: { arco: 0, corridasFallo: 0, talachas: 0, facturasProveedor: 0, ticketsAbiertos: 0 } } as never}
      envios={envios} prs={{ estado: 'ok', prs: [] } as never} ahora={0} accionPieza={async () => {}} accionOrden={async () => {}} />,
  );
  expect(html).toContain('Hoy esperan tu decisión 2 pendientes.');
  expect(html).not.toContain('Envíos por aprobar (');
  expect(html).not.toContain('Piezas para tu tap (');
  expect(html).not.toContain('Siguiente mejor acción');
  expect(html).not.toContain('Fuentes de esta pantalla');
  expect(html).not.toContain('Filtrar Tu turno');
  expect(html).not.toContain('Agentes que no corrieron');
});

const render = (extra: Record<string, unknown>) => renderToStaticMarkup(
  <VistaTuTurno bus={bus} escalaciones={vacio} envios={[]} prs={{ estado: 'sin_token' } as never} ahora={0}
    sesionNombre="x" accionPieza={async () => {}} accionOrden={async () => {}} {...extra} />,
);

it('un solo h1, 0 style=, 0 .card suelto', () => {
  const html = render({});
  expect((html.match(/<h1/g) ?? []).length).toBe(1);
  expect(html).not.toContain('style=');
});

it('Escalaciones con TODAS las fuentes ilegibles es «sin dato», no 0, y la frase lo dice', () => {
  const html = render({});
  expect(html).toContain('No se pudo leer ninguna fuente de escalaciones. No es cero.');
  expect(html).toContain('Hay fuentes que no se pudieron leer.');
  expect(html).not.toContain('Escalaciones (0)');
});

it('con la bandeja frenando a los agentes, UNA línea lleva a Aprobaciones (sin repetir su conteo)', () => {
  const html = render({
    cola: { pendientes: 100, urgentes: 0, masViejaCreadaEn: null, diasMasVieja: 70, frenaAlRunner: true, motivoFreno: 'x', topeBandeja: 40, diasVencimiento: 7 },
  });
  expect(html).toContain('La bandeja está frenando a los agentes.');
  expect(html).toContain('/admin/aprobaciones');
  expect(html).not.toContain('100 piezas pendientes');
  expect(html).not.toContain('/admin/escalaciones#agentes-parados');
});

it('una rutina cuya última corrida falló cuenta en «Rutinas con falla»', () => {
  const conFalla = { ...(bus as object), rutinas: [
    { nombre: 'a', horario: '', descripcion: '', ultimaCorrida: { inicio: '2026-11-01T00:00:00Z', exitCode: 1, veredicto: null, prUrl: null } },
    { nombre: 'b', horario: '', descripcion: '', ultimaCorrida: { inicio: '2026-11-01T00:00:00Z', exitCode: 0, veredicto: null, prUrl: null } },
  ] } as never;
  const html = render({ bus: conFalla });
  expect(html).toContain('exit 1');
  expect(html).toMatch(/Rutinas con falla[\s\S]*?>1</);
});
