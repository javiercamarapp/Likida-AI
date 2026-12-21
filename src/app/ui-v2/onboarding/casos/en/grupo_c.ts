import type { CasosGrupo } from '../tipos';

// English (US) copy of `../grupo_c.ts`: same routes, same number of steps, same stages.
export const CASOS_C_EN: CasosGrupo = {
  '/dashboard/conexiones': {
    titulo: 'Example: you connect your fleet GPS',
    pasos: [
      { etapa: 'entra', ancla: 'conexiones.credenciales', titulo: 'You enter the GPS access',
        texto: 'Your GPS provider gives you a token or a user. You enter it once and it is stored encrypted; the panel only gets hints back, never the full secret.' },
      { etapa: 'procesa', ancla: 'conexiones.estado', titulo: 'It is tested against the real system',
        texto: 'Saving does not connect. When you press Test connection, Likida really calls the provider and records what it answered. Only what was measured is marked Ready.' },
      { etapa: 'decide', ancla: 'conexiones.estado', titulo: 'If it fails, it says what is missing',
        texto: 'If the test fails or could not be measured, the row says so with its cause instead of turning green. Each source shows as up to date, late, down or not connected.',
        persona: 'The fleet owner enters and tests the access. If your systems area uses a firewall, it authorizes the Likida outbound address.' },
      { etapa: 'sale', ancla: 'conexiones.estado', titulo: 'The source feeds your agents',
        texto: 'Once the test passes, the source syncs and your agents work with that data. If a system of yours uses the Likida API, its key is issued in API keys.' },
    ],
  },
  '/dashboard/puesta-en-marcha': {
    titulo: 'Example: you add your transport system',
    pasos: [
      { etapa: 'entra', ancla: 'asistente.lista', titulo: 'You provide a file or the API',
        texto: 'The transport system step moves forward in two ways: you provide a sample file or your system connects through the API.' },
      { etapa: 'procesa', ancla: 'asistente.lista', titulo: 'Likida measures the real signal',
        texto: 'Each step relies on a measured signal, such as the file received or the credential tested. What could not be read says no data; nothing is marked ready out of courtesy.' },
      { etapa: 'decide', ancla: 'asistente.detalle', titulo: 'Each step says whose it is',
        texto: 'If a step does not move, it says whose gap it is: your side, the systems area of your transport system, Likida or management. Each ready is labeled measured or declared.',
        persona: 'You declare what cannot be measured, such as the email received, and it shows as your declaration. Skipping a step requires you to give the reason.' },
      { etapa: 'sale', ancla: 'asistente.avance', titulo: 'Progress only counts what is ready',
        texto: 'The bar adds up only the steps truly finished. The ones under Later do not count toward progress. How to get it gives you ready texts for systems and management.' },
    ],
  },
  '/dashboard/soporte': {
    titulo: 'Example: you open a ticket for a problem',
    pasos: [
      { etapa: 'entra', titulo: 'You open the ticket with context',
        texto: 'You write the subject, pick the category and the priority, and in the detail you say which screen, what you expected and what happened.' },
      { etapa: 'procesa', titulo: 'It joins the queue with its deadline',
        texto: 'The ticket stays in your open list with its status. If it has an agreed response deadline, its clock runs; if nobody set one, it is marked no deadline, not overdue.' },
      { etapa: 'decide', titulo: 'The Likida team handles it',
        texto: 'The Likida team sees it in its escalation inbox and answers inside the ticket thread.',
        persona: 'You follow the conversation and decide when to close it. If the problem happens again, you can reopen it.' },
      { etapa: 'sale', titulo: 'The full conversation stays',
        texto: 'Every message stays in the thread, with its status: open, in progress, waiting, resolved or closed. The subject of each row opens that conversation.' },
    ],
  },
  '/dashboard/usuarios': {
    titulo: 'Example: you invite your accountant',
    pasos: [
      { etapa: 'entra', ancla: 'pantalla.titulo', titulo: 'You enter email and role',
        texto: 'In Invite you type the person email and pick their role. There is no password to make up.' },
      { etapa: 'procesa', titulo: 'They get an access link',
        texto: 'The person signs in with a link sent to that email. If the access email did not go out, the screen says so and you can hand them the panel link yourself.' },
      { etapa: 'decide', titulo: 'The role defines what they see',
        texto: 'The owner sees everything. The accountant sees money and tax, but does not dispatch. The dispatch lead operates without seeing money. Payroll sees only settlement counts.',
        persona: 'Only the owner invites, changes roles and deactivates. Give the minimum role the person needs.' },
      { etapa: 'sale', titulo: 'They sign in and see only theirs',
        texto: 'The person sees only the screens of their role. Later you can change their role, close their sessions, resend the access or deactivate them.' },
    ],
  },
  '/dashboard/agentes': {
    titulo: 'Example: you review your agents in a minute',
    pasos: [
      { etapa: 'entra', ancla: 'pantalla.titulo', titulo: 'You see which are active',
        texto: 'Each card is an agent in your account with what it actually did. If a measure does not exist yet, the card says so.' },
      { etapa: 'procesa', titulo: 'You compare what was sent with what is pending',
        texto: 'At the top is what your agents sent this week and what is waiting for a decision today.' },
      { etapa: 'decide', titulo: 'You open the one that needs you',
        texto: 'You go to the agent’s inbox and resolve what is pending there.',
        persona: 'You decide what gets approved: the agent proposes and stops when it needs a person.' },
      { etapa: 'sale', titulo: 'You know what comes next',
        texto: 'Agents marked “Coming soon” explain what they will do once they are active in your account.' },
    ],
  },
};
