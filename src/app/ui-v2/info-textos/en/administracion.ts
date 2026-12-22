import type { InfoTexto } from '../../info-catalogo';
import type { INFO_ADMIN } from '../administracion';
import { V } from './constructores';

// Textos de ⓘ en inglés (US): administración y cuenta. Mismas claves y mismo orden que `../administracion.ts`.
export const INFO_ADMIN_EN: Record<keyof typeof INFO_ADMIN, InfoTexto> = {
  // ── arco ──
  'arco.por_responder': V(
    'To answer', 'ARCO requests from your drivers that have not been answered yet.',
    'Counts your fleet’s requests with «received» or «in process» status. If the reading fails it shows «—», not 0.',
    'Table of your fleet’s ARCO requests, complete (no date cutoff), read when the page opens.',
    'Open the list below and answer each one.',
  ),
  'arco.vencen_pronto': V(
    'Due soon', 'Requests to answer whose deadline falls today or within the next 5 days.',
    'Of the requests to answer, counts those whose due date is between today and 5 days from now, both included. Those already overdue do not count here.',
    'Due date saved on each request; «today» is the Mexico date when the page opens. If the reading fails it shows «—».',
    'Answer the ones with the nearest date first.',
  ),
  'arco.vencidas': V(
    'Overdue, unanswered', 'Requests to answer whose due date has already passed.',
    'Of the requests to answer, counts those that were due before today. One that is due today does not count as overdue yet.',
    'Due date saved on each request, compared with today’s date in Mexico. If the reading fails it shows «—», not 0.',
    'Answer these first from the list.',
  ),
  // ── carta_porte_docs ──
  'carta_porte_docs.tiempo_ahorrado': V(
    'Time saved per shipment', 'Estimate of minutes saved compared with entering the shipment by hand.',
    'Average of max(0, 12 min of manual entry minus the measured review minutes) per measured approved document. The 12 min is a design assumption, not a measurement.',
    'Review time measured from when the document is opened until it is approved, only on approved documents that carry it. With none measured it shows «—».',
  ),
  'carta_porte_docs.correo': V(
    'Your fleet’s email', 'Own mailbox where your customers can send documents.',
    'Not calculated: shows the mailbox address and its status, and lets you save the list of your customers’ senders.',
    'Your fleet’s mailbox configuration. Without an activated mailbox, the address does not exist.',
    'Activate the mailbox and enter your customers’ senders.',
  ),
  'carta_porte_docs.whatsapp': V(
    'WhatsApp', 'Explains how to forward a customer’s document by WhatsApp.',
    'Not calculated: it is help text about which formats are accepted automatically and what caption a photo must carry.',
    'Fixed text on the screen; the channel works in fleets that activated the mailbox.',
  ),
  'carta_porte_docs.formatos': V(
    'Formats Likida already knows', 'Format profiles learned from the documents you have approved.',
    'Not calculated: lists each profile with its format, active version and number of recognized fields, and lets you go back to an earlier version.',
    'Your fleet’s saved profiles. With none, no document has been approved yet to create the first one.',
    'Open a profile and use «Go back to this one» if a new version reads worse.',
  ),
  'carta_porte_docs.exportar': V(
    'Export approved documents', 'Downloads of approved documents and custom output formats.',
    'Not calculated: generates the file when you download it, only with approved documents, in the standard format or in one you declare.',
    'Your fleet’s approved documents and the target formats you have saved.',
    'Download the standard one or declare a target format.',
  ),
  // ── configuracion ──
  'configuracion.empresa': V(
    'The company', 'Your fleet’s RFC, against which each expense CFDI is validated.',
    'Not calculated: shows the saved RFC. If it does not match the receiver on the receipt, the engine marks the CFDI as unverifiable.',
    'Your fleet’s configuration. The main RFC is not edited here.',
  ),
  'configuracion.ajustes': V(
    'Your operation settings', 'Parameters the engine uses to reconcile your trips.',
    'Not calculated: it is a form with fuel efficiency, load factor, diesel price, deviation threshold and chart of accounts. The server validates the values when saving.',
    'Your fleet’s configuration. The kilometers example comes from the most recent trip that has kilometers driven.',
    'Adjust the values and save.',
  ),
  'configuracion.unidades': V(
    'Calibrated units', 'Plates with their own efficiency and tank, which win over the default value.',
    'Not calculated: lists each plate with its base efficiency and tank capacity as saved.',
    'Your fleet’s configuration. With no calibrated plates, all use the default efficiency above.',
  ),
  // ── conocimiento ──
  'conocimiento.ficha': V(
    'Regulatory sheet', 'A regulation that one of your settlement’s figures depends on, with its verification status.',
    'Not calculated: each sheet shows its instrument, article or rule, its verification status and where it is applied in the calculation. With an unverified or contradicted sheet, Likida states nothing.',
    'Corpus of regulations included in the application; it is the same for all fleets. «Reviewed on» is the sheet’s verification date.',
    'Open «Read the source» and confirm with your accountant before deciding on a corroborated sheet.',
  ),
  // ── conversaciones ──
  'conversaciones.mensajes': V(
    'Messages in the listed threads', 'Messages saved in the threads listed below.',
    'Adds up the messages of the listed threads, which are at most the 30 most recent. If there are more threads, the figure does not include them.',
    'Recent window of each conversation: the latest turns are saved, not the full history.',
  ),
  // ── descarga_sat ──
  'descarga_sat.intro': V(
    'SAT mailbox download', 'Explains what this screen downloads from the SAT mailbox and what is needed to use it.',
    'Not calculated: it is context text. It says the e.firma is not stored in Likida and shows whether a provider is connected or the reason why not.',
    'Status of the download provider’s configuration when the page opens.',
  ),
  'descarga_sat.bajados': V(
    'CFDI downloaded from the mailbox', 'Total of unique CFDI that have been downloaded from your fleet’s SAT mailbox.',
    'Counts all the downloaded-receipt rows of your fleet. The same fiscal folio does not enter twice. It is the total the other four figures are split from.',
    'Your fleet’s downloaded receipts, counted in the database, with no date window. If the reading fails it shows «could not be read», not 0.',
  ),
  'descarga_sat.casados': V(
    'Matched an expense on their own', 'Downloaded CFDI that ended up linked to an expense without intervention.',
    'Counts the downloaded receipts with «matched» status.',
    'Your fleet’s downloaded receipts, counted in the database, with no date window.',
    'Open «the ones that already matched» to see the list.',
  ),
  'descarga_sat.ambiguos': V(
    'Waiting for you to decide', 'Downloaded CFDI with several possible expenses and none chosen.',
    'Counts the downloaded receipts with «ambiguous» status. Likida does not guess which expense it belongs to.',
    'Your fleet’s downloaded receipts, counted in the database, with no date window.',
    'Open «the ones waiting for your decision» and choose the expense.',
  ),
  'descarga_sat.disponibles': V(
    'No expense that matches', 'Downloaded CFDI that no expense of your fleet claims.',
    'Counts the downloaded receipts with «available» status.',
    'Your fleet’s downloaded receipts, counted in the database, with no date window.',
    'Open «the ones no expense claims» and check whether an expense still needs to be captured.',
  ),
  // ── importador ──
  'importador.carga': V(
    'Upload from Excel or CSV', 'Bulk upload in three steps: template, file review and confirmation.',
    'Not calculated: reviewing the file writes nothing and counts the rows that would enter, those that already existed and those with a problem. It writes only if you confirm; the server validates everything again.',
    'The file you upload (CSV or Excel, with the maximum MB and rows the screen states) and your fleet’s existing data.',
    'Download the template, upload your file, review the problems and confirm.',
  ),
  'importador.nuevas': V(
    'Rows that would enter', 'File rows that would be added or linked on confirming.',
    'Before confirming it is a forecast: it counts the rows read that meet the rules. After confirming, the label changes and it is the number of rows that were written.',
    'The reviewed file, compared with your fleet’s data.',
    'Confirm only if the number and the sample match what you expected.',
  ),
  'importador.ya_estaban': V(
    'Already there', 'File rows that already exist in your fleet and are not touched.',
    'Counts the rows read that are already in your fleet. They are neither modified nor duplicated.',
    'The reviewed file, compared with your fleet’s data.',
  ),
  'importador.con_problema': V(
    'With a problem', 'File rows that do not enter, each with its reason.',
    'Counts the rows that fail validation (file, yard, another fleet or inactive). The list shows up to 300 problems; this figure is the total.',
    'The reviewed file, compared with your fleet’s data.',
    'Download the errors CSV, fix the file and review it again.',
  ),
  // ── soporte ──
  'soporte.abiertos': V(
    'Open', 'Your fleet’s support tickets that are neither resolved nor closed.',
    'Counts the tickets with a status other than «resolved» and «closed».',
    'All your fleet’s support tickets, with no date window, read when the page opens.',
    'Open a ticket’s subject to see the conversation with Likida.',
  ),
  // ── suscripcion ──
  'suscripcion.plan': V(
    'Your plan', 'Contracted plan, monthly fee, start date and next billing date.',
    'Not calculated: they are the saved details of your subscription. With no price configured or no billing date, it says so instead of showing 0.',
    'Your fleet’s subscription read when the page opens. If the reading fails, the page says so and does not claim you have none.',
  ),
};
