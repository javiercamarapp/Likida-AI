import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { CONFIG_CONDUCTOR_DEFAULT } from '@/lib/likida/conductor/config';
import { FUNCIONES_FASE2, valoresDeForma } from '@/lib/likida/conductor/config_forma';
import { VistaConfigConductor } from './vista';

const accion = async () => null;
const props = (p: Partial<Parameters<typeof VistaConfigConductor>[0]> = {}): Parameters<typeof VistaConfigConductor>[0] => ({
  sufijo: '', config: { ...CONFIG_CONDUCTOR_DEFAULT }, valores: valoresDeForma({ ...CONFIG_CONDUCTOR_DEFAULT }),
  contactos: [{ nivel: 1, nombre: 'Patio Norte', telefono: '523312345678', terminalId: 'p1' }],
  patios: [{ id: 'p1', nombre: 'Tlaquepaque' }], puedeEditar: true, accionGuardar: accion, ...p,
});
/** La etiqueta <input …> completa de un campo, sin depender del orden en que React escribe los atributos. */
const campo = (html: string, nombre: string): string => html.match(new RegExp(`<(?:input|select)[^>]*name="${nombre}"[^>]*>`))?.[0] ?? '';
const pintar = (p?: Partial<Parameters<typeof VistaConfigConductor>[0]>) => renderToStaticMarkup(<VistaConfigConductor {...props(p)} />);

describe('la configuración del agente Conductor (pantalla)', () => {
  it('trae cada perilla de la estrategia con su valor actual', () => {
    const html = pintar();
    expect(html).toContain('name="f_solicitudesMin"');
    expect(html).toContain('value="0, 15, 30, 45"');
    for (const k of ['escalarTrasMin', 'segundoNivelMin', 'topeDiarioChofer', 'horaInicio', 'horaFin', 'toleranciaUbicacionM', 'ventanaUbicacionMin', 'estadiaAlertaCargaMin']) {
      expect(html, k).toContain(`name="f_${k}"`);
    }
    for (const d of [1, 2, 3, 4, 5, 6, 7]) expect(html).toContain(`name="f_dia_${d}"`);
    expect(html).toContain('Guardar configuración');
  });

  it('muestra los contactos existentes y filas en blanco para nuevos, con los patios de la flota', () => {
    const html = pintar();
    expect(html).toContain('value="Patio Norte"');
    expect(html).toContain('value="3312345678"');            // sin el 52: es lo que se teclea
    expect(html).toContain('name="c_nombre_3"');            // 1 existente + 3 en blanco
    expect(html).not.toContain('name="c_nombre_4"');
    expect(html).toContain('name="c_filas" value="4"');
    expect(html).toContain('Tlaquepaque');
  });

  it('las alertas de estadía apagadas se muestran vacías (no «0»)', () => {
    const html = pintar();
    const c = campo(html, 'f_estadiaAlertaCargaMin');
    expect(c).toContain('placeholder="vacío = sin alerta"');
    expect(c).not.toContain('value="0"');
    expect(c).toContain('value=""');
  });

  it('quien solo mira (jefe de tráfico) ve todo deshabilitado y SIN botón de guardar', () => {
    const html = pintar({ puedeEditar: false });
    expect(html).not.toContain('Guardar configuración');
    expect(html).toContain('Solo el dueño de la flota cambia esta configuración');
    expect(campo(html, 'f_topeDiarioChofer')).toContain('disabled');
    expect(campo(pintar(), 'f_topeDiarioChofer')).not.toContain('disabled');
  });

  it('lectura caída: lo dice y NO enseña un formulario con defaults como si fueran lo guardado', () => {
    const html = pintar({ config: null, valores: null });
    expect(html).toContain('No se pudo leer la configuración');
    expect(html).not.toContain('name="f_solicitudesMin"');
  });

  it('el aviso del servidor usa el componente único del panel (role=alert / status), no uno local', async () => {
    const { AvisoResultado } = await import('../../../../admin/ui/aviso-resultado');
    expect(renderToStaticMarkup(<AvisoResultado estado={{ ok: false, error: 'La escalera necesita…' }} />)).toContain('role="alert"');
    expect(renderToStaticMarkup(<AvisoResultado estado={{ ok: true, mensaje: 'Configuración guardada.' }} />)).toContain('role="status"');
  });
});

describe('perfil, umbrales y ventana en texto llano (T-A5-10)', () => {
  const radios = (html: string) => html.match(/<input[^>]*name="f_perfilSeguimiento"[^>]*>/g) ?? [];

  it('ofrece los dos perfiles con sus etiquetas exactas y marca el guardado (ciclo completo por omisión)', () => {
    const html = pintar();
    expect(html).toContain('¿Qué sigue el agente?');
    expect(html).toContain('Solo lo esencial');
    expect(html).toContain('Ciclo completo');
    expect(html).toContain('Salida de carga, dónde está y no se ha reportado.');
    const r = radios(html);
    expect(r).toHaveLength(2);
    expect(r.find((x) => x.includes('value="completo"'))).toContain('checked');
    expect(r.find((x) => x.includes('value="esenciales"'))).not.toContain('checked');
  });

  it('con el perfil «esenciales» guardado, es ese el marcado', () => {
    const config = { ...CONFIG_CONDUCTOR_DEFAULT, perfilSeguimiento: 'esenciales' as const };
    const r = radios(pintar({ config, valores: valoresDeForma(config) }));
    expect(r.find((x) => x.includes('value="esenciales"'))).toContain('checked');
    expect(r.find((x) => x.includes('value="completo"'))).not.toContain('checked');
  });

  it('pinta los cinco umbrales con el valor guardado y la ayuda de «primera propuesta»', () => {
    const config = { ...CONFIG_CONDUCTOR_DEFAULT, gpsObsoletoMin: 33, detenidoMin: 77, segundoAvisoMin: 11, escalarSenalMin: 22, silencioRespuestaMin: 99 };
    const html = pintar({ config, valores: valoresDeForma(config) });
    expect(html).toContain('Estos tiempos son una primera propuesta; ajústalos con tus supervisores');
    const esperado: Record<string, string> = { gpsObsoletoMin: '33', detenidoMin: '77', segundoAvisoMin: '11', escalarSenalMin: '22', silencioRespuestaMin: '99' };
    for (const [k, v] of Object.entries(esperado)) expect(campo(html, `f_${k}`), k).toContain(`value="${v}"`);
  });

  it('muestra la zona de la flota como texto (sin campo editable) y no avisa si es la esperada', () => {
    const html = pintar();
    expect(html).toContain('America/Mexico_City');
    expect(html).toContain('solo lectura');
    expect(html).not.toContain('name="f_zonaHoraria"');
    expect(html).not.toContain('distinta de la esperada');
  });

  it('avisa en palabras cuando la zona no es la esperada', () => {
    const config = { ...CONFIG_CONDUCTOR_DEFAULT, zonaHoraria: 'America/Matamoros' };
    const html = pintar({ config, valores: valoresDeForma(config) });
    expect(html).toContain('La zona horaria de tu flota es America/Matamoros, distinta de la esperada (America/Mexico_City)');
  });

  it('quien solo mira ve el perfil y los umbrales deshabilitados', () => {
    const html = pintar({ puedeEditar: false });
    expect(campo(html, 'f_gpsObsoletoMin')).toContain('disabled');
    expect(html).toMatch(/<fieldset[^>]*disabled=""[^>]*><legend[^>]*>Perfil de seguimiento/);
  });
});

describe('«Operadores con el agente» en la configuración (antes «del piloto») (T-A5-03)', () => {
  const dato = (n: number) => ({ id: `id-${n}`, nombre: `Operador ${n}`, telefono: `5233100${String(n).padStart(5, '0')}` });
  const datos = (voluntarios: number, tope = 6, candidatos = 2) => ({
    tope, busqueda: '', voluntarios: Array.from({ length: voluntarios }, (_, i) => dato(i + 1)), candidatos: Array.from({ length: candidatos }, (_, i) => dato(i + 50)),
  });
  const conPiloto = (d: ReturnType<typeof datos> | null, p: Partial<Parameters<typeof VistaConfigConductor>[0]> = {}) =>
    pintar({ voluntarios: d, accionAlta: accion, accionBaja: accion, ...p });

  it('enseña el contador «n de 6»', () => {
    expect(conPiloto(datos(0))).toContain('0 de 6 operadores con el agente');
    expect(conPiloto(datos(4))).toContain('4 de 6 operadores con el agente');
    expect(conPiloto(datos(2, 3))).toContain('2 de 3 operadores con el agente');
  });

  it('lista a los voluntarios con su botón de retirar y a los candidatos para agregar (teléfono sin el 52)', () => {
    const html = conPiloto(datos(2));
    expect(html).toContain('Operador 1');
    expect(html).toContain('3310000001<'); // grep-limpio:ok
    expect(html).not.toContain('523310000001'); // grep-limpio:ok
    expect(html).toContain('name="operadorId" value="id-1"');
    expect(html).toMatch(/>Retirar</);
    expect(html).toMatch(/>Agregar</);
    expect(html).toContain('value="id-50"');
  });

  it('el jefe de tráfico (solo mira) ve la lista y el contador pero NO agrega ni retira', () => {
    const html = conPiloto(datos(2), { puedeEditar: false });
    expect(html).toContain('2 de 6 operadores con el agente');
    expect(html).not.toMatch(/>Retirar</);
    expect(html).not.toMatch(/>Agregar</);
    expect(html).toContain('Solo el dueño de la flota cambia qué operadores usan el agente');
  });

  it('la búsqueda conserva la flota elegida (?tenant=…) pero no arrastra la búsqueda anterior', () => {
    const html = conPiloto(datos(0), { sufijo: '?tenant=abc&q=viejo' });
    expect(html).toContain('<input type="hidden" name="tenant" value="abc"/>');
    expect(html).not.toContain('value="viejo"');
  });

  it('lectura caída: lo dice y no inventa un «0 de 6»', () => {
    const html = conPiloto(null);
    expect(html).toContain('No se pudo leer la lista de operadores con el agente');
    expect(html).not.toContain('de 6 operadores con el agente');
  });

  it('sin los datos del piloto (pantalla vieja), la sección no aparece y lo demás sigue igual', () => {
    const html = pintar();
    expect(html).not.toContain('Operadores del piloto');
    expect(html).toContain('Guardar configuración');
  });
});

describe('las funciones opcionales', () => {
  it('pinta las once con su casilla, apagadas de origen, y no ofrece habilitar al agente', () => {
    const html = pintar();
    expect(html).toContain('name="f_fase2"');
    expect(FUNCIONES_FASE2).toHaveLength(11);
    for (const k of FUNCIONES_FASE2) {
      expect(campo(html, `f_${k}`), k).not.toBe('');
      expect(campo(html, `f_${k}`), k).not.toContain('checked');
    }
    expect(html).toContain('0 de 11 encendidas');
    expect(html).not.toContain('agenteChoferHabilitado');
  });

  it('dice lo que falta solo donde falta', () => {
    expect(pintar({ requisitosFase2: { patioEntregaActivo: ['patios'] } })).toContain('Faltan patios en el catálogo');
    expect(pintar({ requisitosFase2: {} })).not.toContain('Faltan patios en el catálogo');
  });

  it('con el perfil que obliga la compuerta: va encendida, no se puede apagar y no se ofrece escribir sin GPS', () => {
    const config = { ...CONFIG_CONDUCTOR_DEFAULT, compuertaMovimientoActiva: true };
    const html = pintar({ config, valores: valoresDeForma(config), compuertaFija: true });
    expect(campo(html, 'f_compuertaMovimientoActiva')).toContain('type="hidden"');
    expect(campo(html, 'f_sinGpsPermite')).toBe('');
    expect(html).toContain('no se puede apagar');
  });

  it('quien no administra las ve deshabilitadas', () => {
    const html = pintar({ puedeEditar: false });
    for (const k of FUNCIONES_FASE2) expect(campo(html, `f_${k}`), k).toContain('disabled');
  });

  it('conserva el tiempo de un cliente que ya no está en la lista', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const config = { ...CONFIG_CONDUCTOR_DEFAULT, estadiaDescargaMinPorCliente: { [id]: 240 } };
    const html = pintar({ config, valores: valoresDeForma(config) });
    expect(html).toContain('Cliente que ya no está en la lista');
    expect(campo(html, 'e_min_0')).toContain('value="240"');
  });
});
