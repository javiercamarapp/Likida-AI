import { describe, it, expect } from 'vitest';
import { avisoSimplificado, avisoIntegral, versionAvisoVigente, type DatosIntegral } from './privacidad';

// ═══════════════════════════════════════════════════════════════════════════
// A66-LEG-02 — El art. 16 fr. II obliga a que la modalidad SIMPLIFICADA lleve al
// menos las fracciones I a IV del art. 15, y la fr. II es «los datos personales
// que serán sometidos a tratamiento, identificando aquéllos que son sensibles».
//
// El simplificado es el ÚNICO aviso que el titular recibe (`processor.ts:2018` y
// `:2195` lo mandan por WhatsApp y sellan la constancia). El integral vive en
// `/aviso/<flota>` y nadie se lo manda. Así que un concepto que solo declara el
// integral es un concepto del que hay constancia de haber informado... sin
// haberlo informado.
//
// La regla ya estaba escrita en el propio archivo (`privacidad.ts:322-326`,
// auditoría 28 LEG-A3): «El simplificado y el integral de una misma flota no
// pueden declarar cosas distintas». La 65 subió la nota legal +2.0 por «el aviso
// ya enumera la nómina» — cierto del integral, falso del que llega.
// ═══════════════════════════════════════════════════════════════════════════

const base: DatosIntegral = {
  razonSocial: 'TRANSPORTES DEL SURESTE SA DE CV',
  nombreFlota: 'Transportes del Sureste',
  domicilio: 'Av. Industria 400, Monterrey, NL',
  urlAvisoIntegral: 'https://app.likida.ai/aviso/t-sureste',
  gps: 'sin_conector',
};

/** Los conceptos de nómina que el INTEGRAL declara en `seccionNomina`. */
const CONCEPTOS = ['pensión alimenticia', 'IMSS', 'Infonavit', 'Fonacot'];

describe('A66-LEG-02 · paridad simplificado ↔ integral sobre la nómina', () => {
  it('el integral los declara (línea base: la sección existe y nombra los conceptos)', () => {
    const texto = avisoIntegral({ ...base, nominaPorCorreo: true })
      .flatMap((s) => [s.titulo, ...s.parrafos]).join('\n');
    for (const c of CONCEPTOS) expect(texto, `el integral no nombra ${c}`).toContain(c);
  });

  it('el simplificado de esa MISMA flota también los declara', () => {
    const texto = avisoSimplificado({ ...base, nominaPorCorreo: true });
    for (const c of CONCEPTOS) {
      expect(texto, `el simplificado no nombra ${c}: hay constancia de informar de menos`).toContain(c);
    }
  });

  it('la flota que NO manda nómina por correo no recibe el renglón: el aviso no declara de más', () => {
    const texto = avisoSimplificado({ ...base, nominaPorCorreo: false });
    expect(texto).not.toContain('pensión alimenticia');
    expect(avisoSimplificado(base)).not.toContain('pensión alimenticia');
  });

  it('declarar la nómina mueve la versión, así que el aviso bueno se reenvía solo (art. 15 fr. VI)', () => {
    const sin = versionAvisoVigente({ ...base, nominaPorCorreo: false });
    const con = versionAvisoVigente({ ...base, nominaPorCorreo: true });
    expect(con.version).not.toBe(sin.version);
    expect(con.texto).not.toBe(sin.texto);
  });
});
