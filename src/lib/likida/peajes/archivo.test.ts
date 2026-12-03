import { describe, it, expect, vi, afterEach } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import * as XLSX from 'xlsx';
import { matrizDeArchivoCatalogo, MAX_FILAS_LECTURA_CATALOGO, TOPE_COLUMNAS_CATALOGO } from './archivo';
import { MAX_PARTE_BYTES } from '../importacion/zip_seguro';
import { libroXlsxMinimoConHoja, celdaTexto, zipArtesanal, ceros } from '../importacion/zip_artesanal.test.util';

const xlsx = (filas: number): Uint8Array => {
  const hoja = XLSX.utils.aoa_to_sheet(Array.from({ length: filas }, (_, i) => [`T${i}`]));
  const libro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(libro, hoja, 'Hoja1');
  return new Uint8Array(XLSX.write(libro, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer);
};

describe('matrizDeArchivoCatalogo · A37-A2-15 lectura acotada', () => {
  it('un Excel normal se lee completo', () => {
    const r = matrizDeArchivoCatalogo('tags.xlsx', xlsx(30));
    expect(r.ok && r.matriz).toHaveLength(30);
  });

  it('un Excel con más filas que el tope de lectura se rechaza sin materializarlo entero', () => {
    const r = matrizDeArchivoCatalogo('tags.xlsx', xlsx(MAX_FILAS_LECTURA_CATALOGO + 500));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.motivo).toMatch(/demasiadas filas/i);
  });
});

afterEach(() => { vi.restoreAllMocks(); });

// F8: `sheetRows` corta las FILAS, no el ancho. Dos celdas sueltas (XFD1 y A40000) declaran un rectángulo de ~650 millones de
// celdas y `sheet_to_json({ defval: '' })` lo materializaba entero ANTES del recorte a TOPE_COLUMNAS_CATALOGO columnas.
// La prueba NO materializa nada (el convertidor se sustituye por uno que devuelve []): lo que se vigila es el RANGO que se le pide.
describe('matrizDeArchivoCatalogo · F8 el rectángulo declarado se acota antes de materializarlo', () => {
  const hojaDispersa = `<dimension ref="A1:XFD40000"/><sheetData><row r="1">${celdaTexto('A1', 'placa')}${celdaTexto('XFD1', 'lejos')}</row><row r="40000">${celdaTexto('A40000', 'fin')}</row></sheetData>`;

  it('dos celdas sueltas (XFD1 y A40000) no hacen que se pida el rectángulo completo: el ancho se topa en las columnas del catálogo', () => {
    const convertir = vi.spyOn(XLSX.utils, 'sheet_to_json').mockImplementation(() => []);
    const r = matrizDeArchivoCatalogo('disperso.xlsx', libroXlsxMinimoConHoja(hojaDispersa));
    expect(r.ok).toBe(true);
    expect(convertir).toHaveBeenCalledTimes(1);
    const opciones = convertir.mock.calls[0][1] as { range?: { s: { r: number; c: number }; e: { r: number; c: number } } };
    expect(opciones.range?.s).toEqual({ r: 0, c: 0 });
    expect(opciones.range?.e.c).toBe(TOPE_COLUMNAS_CATALOGO - 1);
  });

  // T1: `acotarRangoHoja` solo entendía columnas de 1-3 letras; una `!ref` como `A1:ZZZZ20` daba null y se leía sin rectángulo.
  it('una dimensión con columnas de más de 3 letras (A1:ZZZZ20) también se pide con el ancho del catálogo (T1)', () => {
    const convertir = vi.spyOn(XLSX.utils, 'sheet_to_json').mockImplementation(() => []);
    const hoja = `<dimension ref="A1:ZZZZ20"/><sheetData><row r="1">${celdaTexto('A1', 'tag')}${celdaTexto('B1', 'caseta')}</row></sheetData>`;
    const r = matrizDeArchivoCatalogo('ancho.xlsx', libroXlsxMinimoConHoja(hoja));
    expect(r.ok).toBe(true);
    expect(convertir).toHaveBeenCalledTimes(1);
    const opciones = convertir.mock.calls[0][1] as { range?: { s: { r: number; c: number }; e: { r: number; c: number } } };
    expect(opciones.range?.s).toEqual({ r: 0, c: 0 });
    expect(opciones.range?.e.c).toBe(TOPE_COLUMNAS_CATALOGO - 1);
  });

  it('una hoja cuya dimensión no se puede interpretar se rechaza con un mensaje controlado: no se lee sin límite (T1)', () => {
    const convertir = vi.spyOn(XLSX.utils, 'sheet_to_json').mockImplementation(() => []);
    const hoja = `<sheetData><row r="1">${celdaTexto('basura1', 'x')}</row></sheetData>`; // deja la `!ref` `1:A1`
    const r = matrizDeArchivoCatalogo('ilegible.xlsx', libroXlsxMinimoConHoja(hoja));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.motivo).toMatch(/No pude abrir el archivo/);
    expect(convertir).not.toHaveBeenCalled();
  });

  it('una hoja sin dimensión ni celdas (sin `!ref`) se lee vacía, sin error', () => {
    const r = matrizDeArchivoCatalogo('vacia.xlsx', libroXlsxMinimoConHoja('<sheetData/>'));
    expect(r).toEqual({ ok: true, matriz: [] });
  });

  it('lo que cabe en el ancho del catálogo se lee igual que antes: mismas filas y mismas columnas', () => {
    const hoja = `<dimension ref="A1:C3"/><sheetData><row r="1">${celdaTexto('A1', 'tag')}${celdaTexto('B1', 'caseta')}${celdaTexto('C1', 'clase')}</row>`
      + `<row r="2">${celdaTexto('A2', 'T1')}${celdaTexto('C2', '5')}</row><row r="3">${celdaTexto('B3', 'Norte')}</row></sheetData>`;
    const r = matrizDeArchivoCatalogo('chico.xlsx', libroXlsxMinimoConHoja(hoja));
    expect(r.ok && r.matriz).toEqual([['tag', 'caseta', 'clase'], ['T1', '', '5'], ['', 'Norte', '']]);
  });

  it('una fila con más columnas que el tope conserva solo las primeras TOPE_COLUMNAS_CATALOGO (el comportamiento de siempre)', () => {
    const fila = Array.from({ length: TOPE_COLUMNAS_CATALOGO + 36 }, (_, i) => `c${i}`);
    const libro = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(libro, XLSX.utils.aoa_to_sheet([fila]), 'Hoja1');
    const r = matrizDeArchivoCatalogo('ancho.xlsx', new Uint8Array(XLSX.write(libro, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer));
    expect(r.ok && r.matriz[0]).toHaveLength(TOPE_COLUMNAS_CATALOGO);
    expect(r.ok && r.matriz[0][TOPE_COLUMNAS_CATALOGO - 1]).toBe(`c${TOPE_COLUMNAS_CATALOGO - 1}`);
  });
});

// F57: la pre-revisión de la bomba de descompresión solo se activaba con PK\x03\x04 y se apoyaba en tamaños declarados.
describe('matrizDeArchivoCatalogo · F57 la bomba de descompresión se rechaza aunque mienta o cambie la firma', () => {
  const bomba = deflateRawSync(ceros(MAX_PARTE_BYTES + 1024 * 1024));
  const miente = { nombre: 'xl/worksheets/sheet1.xml', crudo: bomba, tamanoCentral: 10, tamanoLocal: 10 };

  it('una parte que declara 10 bytes pero se infla por encima del tope se rechaza con el motivo de descompresión', () => {
    const r = matrizDeArchivoCatalogo('bomba.xlsx', zipArtesanal([miente]));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.motivo).toMatch(/descomprimir/);
  });

  it('con la firma PK\\x01\\x02 (SheetJS la abre como zip; la pre-revisión no) también', () => {
    const r = matrizDeArchivoCatalogo('bomba.xlsx', zipArtesanal([miente], { prefijo: Uint8Array.of(0x50, 0x4b, 0x01, 0x02) }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.motivo).toMatch(/descomprimir/);
  });
});
