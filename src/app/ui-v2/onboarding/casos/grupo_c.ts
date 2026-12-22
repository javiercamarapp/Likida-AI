import type { CasosGrupo } from './tipos';

// Casos por pantalla, grupo C: href -> caso (en español). El inglés vive en `./en/grupo_c.ts` con las mismas rutas.
// Solo pantallas que son entrada del menú para algún rol o perfil (las pestañas hermanas, como Llaves de API o Cotizador, no abren caso propio).
export const CASOS_C: CasosGrupo = {
  '/dashboard/conexiones': {
    titulo: 'Ejemplo: conectas el GPS de tu flota',
    pasos: [
      { etapa: 'entra', ancla: 'conexiones.credenciales', titulo: 'Capturas el acceso del GPS',
        texto: 'Tu proveedor de GPS te da un token o un usuario. Lo capturas una vez y se guarda cifrado; al panel solo vuelven pistas, nunca el secreto completo.' },
      { etapa: 'procesa', ancla: 'conexiones.estado', titulo: 'Se prueba contra el sistema real',
        texto: 'Guardar no conecta. Al apretar Probar conexión, Likida llama de verdad al proveedor y sella lo que contestó. Solo se marca Listo lo que se midió.' },
      { etapa: 'decide', ancla: 'conexiones.estado', titulo: 'Si falla, dice qué falta',
        texto: 'Si la prueba falla o no se pudo medir, el renglón lo dice con su causa en lugar de pintarse en verde. Cada fuente se ve al día, atrasada, caída o sin conectar.',
        persona: 'El dueño de la flota captura y prueba el acceso. Si tu área de sistemas usa firewall, ella autoriza la dirección de salida de Likida.' },
      { etapa: 'sale', ancla: 'conexiones.estado', titulo: 'La fuente alimenta a tus agentes',
        texto: 'Con la prueba aprobada, la fuente sincroniza y tus agentes trabajan con esos datos. Si un sistema tuyo consume la API de Likida, su llave se emite en Llaves de API.' },
    ],
  },
  '/dashboard/puesta-en-marcha': {
    titulo: 'Ejemplo: sumas tu sistema de transporte',
    pasos: [
      { etapa: 'entra', ancla: 'asistente.lista', titulo: 'Entregas un archivo o la API',
        texto: 'El paso de tu sistema de transporte se avanza de dos formas: entregas un archivo de muestra o se conecta tu sistema por API.' },
      { etapa: 'procesa', ancla: 'asistente.lista', titulo: 'Likida mide la señal real',
        texto: 'Cada paso se apoya en una señal medida, como el archivo recibido o la credencial probada. Lo que no se pudo leer dice sin dato; no se marca listo por cortesía.' },
      { etapa: 'decide', ancla: 'asistente.detalle', titulo: 'Cada paso dice de quién es',
        texto: 'Si un paso no avanza, dice de quién es la falta: tu lado, el área de sistemas de tu sistema de transporte, Likida o gerencia. Cada listo se rotula medido o declarado.',
        persona: 'Tú declaras lo que no se puede medir, como el correo recibido, y se muestra como declaración tuya. Omitir un paso exige que cuentes el motivo.' },
      { etapa: 'sale', ancla: 'asistente.avance', titulo: 'El avance solo cuenta lo listo',
        texto: 'La barra suma solo los pasos terminados de verdad. Los de Después no cuentan para el avance. Cómo conseguirlo te da textos listos para sistemas y gerencia.' },
    ],
  },
  '/dashboard/soporte': {
    titulo: 'Ejemplo: abres un ticket por un problema',
    pasos: [
      { etapa: 'entra', titulo: 'Abres el ticket con contexto',
        texto: 'Escribes el asunto, eliges la categoría y la prioridad, y en el detalle dices qué pantalla, qué esperabas y qué pasó.' },
      { etapa: 'procesa', titulo: 'Entra a la cola con su plazo',
        texto: 'El ticket queda en tu lista de abiertos con su estado. Si tiene plazo pactado de respuesta, corre su reloj; si nadie le puso plazo, se marca sin plazo, no vencido.' },
      { etapa: 'decide', titulo: 'El equipo de Likida lo atiende',
        texto: 'El equipo de Likida lo ve en su bandeja de escalaciones y responde dentro del hilo del ticket.',
        persona: 'Tú sigues la conversación y decides cuándo cerrarlo. Si el problema vuelve a pasar, puedes reabrirlo.' },
      { etapa: 'sale', titulo: 'Queda la conversación completa',
        texto: 'Cada mensaje queda en el hilo, con su estado: abierto, en proceso, esperando, resuelto o cerrado. El asunto de cada fila abre esa conversación.' },
    ],
  },
  '/dashboard/usuarios': {
    titulo: 'Ejemplo: invitas a tu contador',
    pasos: [
      { etapa: 'entra', ancla: 'pantalla.titulo', titulo: 'Capturas correo y rol',
        texto: 'En Invitar escribes el correo de la persona y eliges su rol. No hay contraseña que inventar.' },
      { etapa: 'procesa', titulo: 'Recibe un enlace de acceso',
        texto: 'La persona entra con un enlace que llega a ese correo. Si el correo de acceso no salió, la pantalla lo dice y puedes pasarle la liga del panel tú mismo.' },
      { etapa: 'decide', titulo: 'El rol define lo que ve',
        texto: 'El dueño ve todo. El contador ve el dinero y lo fiscal, pero no despacha. El jefe de tráfico opera sin ver dinero. Nómina ve solo conteos de liquidaciones.',
        persona: 'Solo el dueño invita, cambia roles y da de baja. Da el rol mínimo que la persona necesite.' },
      { etapa: 'sale', titulo: 'Entra y ve solo lo suyo',
        texto: 'La persona ve únicamente las pantallas de su rol. Después puedes cambiarle el rol, cerrar sus sesiones, reenviarle el acceso o darla de baja.' },
    ],
  },
  '/dashboard/agentes': {
    titulo: 'Ejemplo: revisas a tus agentes en un minuto',
    pasos: [
      { etapa: 'entra', ancla: 'pantalla.titulo', titulo: 'Ves cuáles están activos',
        texto: 'Cada tarjeta es un agente de tu cuenta con lo que hizo de verdad. Si una medida no existe todavía, la tarjeta lo dice.' },
      { etapa: 'procesa', titulo: 'Comparas lo enviado con lo pendiente',
        texto: 'Arriba está lo que tus agentes enviaron en la semana y lo que hoy espera una decisión.' },
      { etapa: 'decide', titulo: 'Abres el que te necesita',
        texto: 'Entras a la bandeja del agente y resuelves ahí lo pendiente.',
        persona: 'Tú decides qué se aprueba: el agente propone y se detiene cuando necesita a una persona.' },
      { etapa: 'sale', titulo: 'Sabes qué viene después',
        texto: 'Los agentes marcados «Próximamente» explican qué harán cuando se activen en tu cuenta.' },
    ],
  },
};
