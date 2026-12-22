# ui-proto: el sistema visual del prototipo «01 · Base»

Este es el único sistema de estilos del panel nuevo. Copia `~/likida-rediseno-skipper/prototipo/01-base.html`: tipografía Urbanist, paleta en grises con negro como color de acción, barra superior en píldora, riel negro flotante, dock en móvil y entradas animadas.

Desde el 21 de diciembre de 2026 lo usan el marco de `/dashboard` y el de `/admin`, además del Inicio (`dashboard/inicio-proto.tsx`) y Agentes (`dashboard/agentes/vista.tsx`).

## Archivos

| Archivo | Qué contiene |
|---|---|
| `proto.css` | Los tokens y todas las clases (`.sk-*` del marco y `.card`, `.kpi`, `.tbl`, `.ins`… de las piezas). Va sin capa y se carga al final, así gana a `globals.css` y a ui-v2. Los tokens cuelgan de `.sk-app` y `.sk-capa`, nunca de `:root`. |
| `piezas.tsx` | Las piezas de página: `EncabezadoPagina`, `Tarjeta`, `FilaKpi`/`Kpi`, `Insignia`, `Etiqueta`, `Boton`/`BotonEnlace`, `Vacio`, `SinDato`, `Rejilla`, `Pila`, `Lista`/`FilaLista`, `Tabla`, `Pestanas`, `Chips`. |
| `graficas.tsx` | Gráficas SVG sin librería: `Barras`, `BarrasH`, `Linea`, `Dona`, `Leyenda`, `Progreso`, `Spark`, `Embudo`. |
| `cifra.tsx` | `<Cifra valor formato info>`: anima el conteo, muestra «sin dato» si el valor es `null` y explica de dónde sale la cifra con la clave `info` de `ui-v2/info-catalogo`. `info` es obligatorio. |
| `capas.tsx` | `Modal`, `Cajon`, `Confirmar` y `BotonConfirmar`, con el aspecto del prototipo sobre el motor único de overlays de ui-v2 (foco, Esc, scroll lock). `Prensa` da el efecto de pulsación. |
| `cargas.tsx` | `CargaPagina`, lo que pintan todos los `loading.tsx`: las clases reales con barras grises. La forma de cada ruta (pestañas, cifras, filtros, cuerpo) está en `logica/forma-carga.ts`; una ruta que no aparece usa cifras, filtros y tabla. |
| `resultado.tsx` | `AvisoResultado`: lo que respondió un formulario, junto a sus campos. |
| `error-panel.tsx` | `ErrorPanel`, la pantalla de error de los segmentos. |
| `avisos/` | La bandeja de Notificaciones y sus preferencias. Las fuentes de datos siguen en `ui-v2/avisos/fuente-*`. |
| `notificaciones.tsx` | Los avisos flotantes: `ProveedorNotificaciones`, `useNotificar` y `useNotificarResultado`. |
| `info.ts` | La entrada al catálogo de explicaciones de cifras (`infoDe`, `InfoClave`). |
| `logica/` | Lo que no pinta: estado de tabla por URL, abrir un cajón por URL, leer el resultado de una acción, textos comunes y `cx`. ui-v2 conserva reenvíos a estos archivos hasta que nadie los importe por la ruta anterior. |
| `iconos.tsx` | Los íconos de trazo del prototipo: `<Icono nombre>` y la lista `NOMBRES`. |
| `marco/marco.tsx` | `MarcoProto`, el marco completo. Lo forman la barra con grupos en píldora, el buscador Ctrl K, la campana, el menú de avatar, el riel, el dock de móvil y la hoja «Más». |
| `marco/tipos.ts` | Los tipos de datos del marco (`DestinoMarco`, `GrupoMarco`, `Buscable`, `CampanaMarco`) y las funciones puras de ruta activa y de filtro del buscador. |
| `marco/salir.tsx` | `SalirMarco`, el formulario «Cerrar sesión» que llama a la server action del layout. |

## Reglas

1. **El marco solo recibe datos.** Cada layout arma un objeto con grupos, riel, dock, menú de cuenta y buscables, y se lo pasa a `MarcoProto`.
   - `/dashboard` lo arma en `dashboard/marco/menu-dashboard.ts`, con `puedeVerRuta` según rol y perfil.
   - `/admin` lo arma en `admin/marco/menu-admin.ts`.
   - El marco no decide permisos: lo que no llega en el objeto no se pinta.
2. **Ninguna cifra inventada.**
   - Si un dato no se pudo leer, se muestra `<SinDato />` o `<Cifra valor={null}>`, nunca un 0.
   - Los números se formatean solo con `lib/formato.ts`.
3. **Las pantallas viejas van envueltas.**
   - Una página que todavía usa piezas de ui-v2 se pinta dentro de `EnvolturaLegada` (`dashboard/marco/envoltura-legada.tsx`). Esa envoltura pone `[data-ui="v2"].tema-neutro.sk-legado` y con eso esas páginas conservan sus tokens.
   - Al portar una página a ui-proto, agrega su ruta a `marco/rutas-proto.ts`.
4. **Un solo motor de overlays.** Usa `Modal` y `Cajon` de `capas.tsx`; no escribas un `<dialog>` propio. La guarda `overlays_guarda` lo vigila.
5. **Sin azul y sin naranja de interfaz.**
   - El acento es negro.
   - El rojo de `--senal` solo va en `.punto` y en `.contador`.
   - Las guardas `sin_azul_cromo` y `senal_solo_punto` lo vigilan.
6. **Un token por línea** en los bloques de tokens de `proto.css`. La guarda `tokens_definidos` solo reconoce una definición al principio de línea.
7. **Movimiento.** Toda animación va dentro de `prefers-reduced-motion: no-preference`.
8. **Accesibilidad.**
   - Solo un `nav` principal visible a la vez: la píldora en escritorio, el dock en móvil.
   - El destino activo lleva `aria-current`.
   - Hay un enlace «Saltar al contenido».
   - Los objetivos táctiles miden 44 px con `pointer: coarse`.

## Idiomas

- Los textos del marco, del Inicio y de Agentes viven en el namespace `proto` (`src/lib/i18n/{es,en}/proto.ts`).
- Los nombres de destino salen de `nav.n.<slug>` del namespace `shell`, igual que las pestañas. Un nombre nuevo de menú necesita su clave en los dos idiomas.
- En `DestinoMarco`, `sub` es una **clave** de `proto`, no un texto.

## El superadmin y sus dos menús

- Sin flota elegida, `/admin` pinta solo el back-office. Con una flota elegida, los dos layouts suman los grupos de esa flota.
- `/dashboard` recibe el back-office por la prop `backOffice` de `MarcoDashboard`, solo para el superadmin y nunca mientras previsualiza otro rol (`?rol=`).
- `extraCuenta` y `extraCajon` añaden renglones al menú de la cuenta y a la hoja «Más». Hoy llevan el botón que relanza el recorrido guiado.

## Pendiente

- **Pantallas por portar.** Las rutas que no están en `marco/rutas-proto.ts` siguen con piezas de ui-v2 dentro de `EnvolturaLegada`.
