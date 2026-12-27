import type { InfoTexto } from '../../info-catalogo';
import type { INFO_OPERACION } from '../operacion';
import { V } from './constructores';

// English help texts (ⓘ): daily operations. Same keys, same order as ../operacion.ts.
export const INFO_OPERACION_EN: Record<keyof typeof INFO_OPERACION, InfoTexto> = {
  // ── trips ──
  'resumen.liquidado_semana': V(
    'Settled', 'What the settlements sent to the drivers added up to.',
    'Adds the total in pesos of the settlements sent in that period, by send date. Weeks run Monday to Sunday. Other currencies are counted apart.',
    'Settlements sent by your fleet, Mexico time.',
  ),
  'resumen.casetas_sin_conciliar': V(
    'Unreconciled tolls', 'Crossings this month that do not match an expense yet.',
    'Counts the crossings without backing and to verify, with the same rule as the reconciled log in Tolls.',
    'Current TAG statements, crossings of the current month.',
    'Open Tolls to review or claim them.',
  ),
  'resumen.viajes_escalados': V(
    'Escalated trips', 'Trips in progress whose driver did not answer the notices.',
    'Counts the open or squaring trips with an escalation mark and no acceptance.',
    'Trips of your fleet, right now.',
  ),
  'viajes.abiertos': V(
    'Open',
    'Trips in your fleet with open status.',
    'Counts the trips whose status is “open”. It does not include those already in reconciliation or settled.',
    'Your fleet’s trips table, read when the screen opens; no date filter. With no data “—” is shown, not zero.',
    'Use the “Open” filter in the log to see which ones they are.',
  ),
  'viajes.sin_liquidar': V(
    'Open, not settled',
    'Trips of your fleet that are not settled yet.',
    'Adds the trips with status “open” and those “being reconciled”, with no date filter.',
    'Your fleet’s trips table, read when the screen opens. If it could not be read it says “no data”, not zero.',
  ),
  'viajes.liquidados': V(
    'Settled',
    'Trips of your fleet with status settled.',
    'Counts the trips whose status is “settled”, with no date filter.',
    'Your fleet’s trips table, read when the screen opens. If it could not be read it says “no data”, not zero.',
  ),
  'viajes.por_revisar': V(
    'To review',
    'Receipts that arrived and could not be linked to any trip.',
    'Counts the receipts without a trip that nobody has resolved yet.',
    'Receipts received by your fleet, read when the screen opens. If it could not be read it says “no data”, not zero.',
    'Open them and choose the trip each one belongs to.',
  ),
  'viajes.escalados': V(
    'Escalated, not accepted',
    'Open or in-reconciliation trips that were escalated and the driver has not yet accepted.',
    'Counts the trips with open or in-reconciliation status that have an escalation date and no acceptance date.',
    'Your fleet’s trips table, read when the screen opens; no date filter. With no data “—” is shown, not zero.',
    'Use the “Escalated” filter in the log to see which ones they are; follow-up and the notice to the driver are done in Dispatch.',
  ),
  // ── drivers ──
  'operadores.licencias_por_vencer': V(
    'Licenses about to expire',
    'Active drivers whose license expires within the notice period.',
    'Counts the active drivers with an expiration date between today and the number of days shown in the figure’s label. A driver with no date entered is not counted.',
    'Your fleet’s driver roster, compared against today’s date in Mexico when the screen opens. With no data “—” is shown, not zero.',
    'Let the driver know and update their license date in The log when they renew it.',
  ),
  // ── yards ──
  'patios.lista': V(
    'Your yards',
    'Your fleet’s yards with how many drivers, units and traffic managers each one has.',
    'Per yard, counts the active drivers and units assigned to it and the assigned traffic managers. Those who have left do not count.',
    'Your fleet’s yards, drivers, units and traffic managers, read when the screen opens. If they could not be read, the screen says so instead of showing a partial list.',
    'Assign people and trucks to a yard from their record in Drivers and Units, or with the “patio” column of the bulk upload.',
  ),
  'patios.jefes': V(
    'Traffic managers by yard',
    'The users with the manager role in your fleet and the yard assigned to each one.',
    'It is not calculated: it is the list of manager users with the yard you assigned them. With a yard, the manager only corrects drivers, units and workdays of that yard; without a yard they see and correct the whole fleet.',
    'Your fleet’s users with the manager role, read when the screen opens. Only roles that manage the fleet see it.',
    'Assign or change each manager’s yard here; to add managers, invite them from Users.',
  ),
  // ── control desk (assistance) ──
  'asistencia.abiertas': V(
    'Open',
    'On-route assistance incidents that are still active.',
    'Counts the assistance incidents that have not been closed, of any priority.',
    'Your fleet’s assistance files (WhatsApp reports or camera events), read when the screen opens. Zero means there are none open, not that the read failed: if it fails, it says so.',
    'Handle the critical ones and those nobody has taken first.',
  ),
  'asistencia.criticas': V(
    'Critical',
    'Open incidents with critical priority.',
    'Counts the open incidents whose priority was set to critical when they were registered.',
    'Your fleet’s assistance files, read when the screen opens.',
    'Take control of each one to stop the automatic escalation and decide.',
  ),
  'asistencia.sin_tomar': V(
    'Not taken',
    'Open incidents that nobody has acknowledged from the desk.',
    'Counts the open incidents with no acknowledgment: automatic escalation keeps running on them.',
    'Your fleet’s assistance files, read when the screen opens.',
    'Press “Take control” so it is recorded under your name.',
  ),
  // ── emergencies ──
  'emergencias.poliza': V(
    'Policy',
    'Whether the fleet has the policy used by emergency escalation on file, and whether it is still valid.',
    'Reads the current policy on file: “Valid” if its validity date is today or later or no date was entered, “Expired” if it has passed, “No policy” if there is none.',
    'Your fleet’s policies entered on this screen, read when it opens. The insurer is not queried.',
    'Enter or replace the policy on this same card; without the claims 800 number, escalation can only say that it is missing.',
  ),
  'emergencias.proveedores': V(
    'Providers',
    'Tow trucks, tire shops and roadside mechanics entered by your fleet.',
    'Counts the providers in the fleet’s directory, verified or not.',
    'Your fleet’s emergency directory, entered by hand and read when the screen opens. The agent only uses phone numbers from here.',
    'Add the providers on your routes and mark them “Verified” only when someone has called and they answered.',
  ),
  'emergencias.contactos': V(
    'Contacts',
    'Emergency contacts entered for your fleet’s drivers.',
    'Counts the registered contacts (relatives or other people); it does not distinguish whether they agreed to receive notices.',
    'Emergency contacts entered on this screen, read when it opens. “Notify if there are injuries” starts switched off.',
    'Turn on the notice only for contacts who agreed to receive it.',
  ),
  // ── units ──
  'unidades.vencidas': V(
    'Expired',
    'Active units whose nearest-to-expire document has already expired.',
    'Counts the active units whose nearest-to-expire document (policy, SICT permit or inspection) has a date earlier than today.',
    'Your fleet’s active units, read when the screen opens; those retired do not count. With no data “—” is shown, not zero.',
    'Open “Edit unit” on the record to enter the renewal.',
  ),
  'unidades.por_vencer': V(
    'Expire in',
    'Active units with a document that expires within the notice period.',
    'Counts the active units whose nearest-to-expire document falls between today and the number of days shown in the figure’s label.',
    'Your fleet’s active units, read when the screen opens; those retired do not count. With no data “—” is shown, not zero.',
    'Schedule the renewal before the date.',
  ),
  'unidades.en_regla': V(
    'In compliance',
    'Active units with their documents entered and valid.',
    'Counts the active units whose three documents have a date and none expires within the notice period.',
    'Your fleet’s active units, read when the screen opens. A unit with no date entered does not count here: it appears as “no documents”.',
    'Nothing to do; check that the list below matches your files.',
  ),
  'unidades.sin_papeles': V(
    'No documents',
    'Active units for which nobody entered a validity date.',
    'Counts the active units with no date on any of the three documents. It is not known whether they are in compliance; that is why they do not count as valid.',
    'Your fleet’s active units, read when the screen opens. With no data “—” is shown, not zero.',
    'Enter the dates in “Edit unit” or load the fleet from Excel with the expiration columns.',
  ),
  // ── home (spend and savings strip on the owner’s Home) ──
  'despacho.viajes_activos': V(
    'Active trips',
    'Trips in your fleet that are still in progress today.',
    'Counts the trips with open or in-reconciliation status. Settled ones do not count.',
    'Your fleet’s trips table, read when the screen opens; it is a snapshot of this moment, with no history.',
    'Open “In progress” in Dispatch to see which ones they are and who still needs to be notified.',
  ),
  'despacho.sin_unidad': V(
    'No unit',
    'Trips in progress that do not yet have a unit assigned.',
    'Counts, among the open or in-reconciliation trips, those with no unit assigned.',
    'Your fleet’s trips table, read when the screen opens; it is a snapshot of this moment.',
    'Assign the unit from the Unit column of “In progress” in Dispatch.',
  ),
  'despacho.unidades_libres': V(
    'Available units',
    'Active units in your fleet with available status.',
    'Counts the active units whose status is “available”. Retired ones do not count.',
    'Your fleet’s units table, read when the screen opens. The status is the one entered, it is not deduced from trips.',
  ),
  'despacho.incidencias': V(
    'Open incidents',
    'Incidents in your fleet that are not yet resolved.',
    'Counts the incidents whose status is other than “resolved”, with no date limit.',
    'Your fleet’s incidents table, read when the screen opens.',
  ),
  'viajes_en_vivo.tareas': V(
    'Assistant tasks',
    'Tasks the assistant routed to a person that are still open.',
    'It is not calculated: it is the list of open tasks with their recipient, date and summary. If it could not be read, the screen says so and does not put “nothing pending”.',
    'Tasks the assistant escalated in your fleet, read when the screen opens. The “Mark as handled” button appears only if your role can handle them.',
    'Mark the task as handled once you have resolved it.',
  ),
  'agentes.activos': V(
    'Active agents', 'Agents your fleet can already use.',
    'Counts the agents your role opens that are not marked “Coming soon” and are turned on for your fleet.',
    'Your fleet’s configuration, read when the screen opens.',
  ),
  'agentes.sin_responder': V(
    'Unanswered conversations', 'Open conversations where a customer is waiting for a reply.',
    'Counts the active threads whose last customer message is still unanswered, past the deadline or not.',
    'The Customer service inbox, read when the screen opens.',
  ),
};
