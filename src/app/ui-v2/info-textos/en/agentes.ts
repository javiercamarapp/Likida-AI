import type { InfoTexto } from '../../info-catalogo';
import type { INFO_AGENTES } from '../agentes';
import { V } from './constructores';

// English help texts (ⓘ): watch, carta porte, driver and toll agents. Same keys, same order as ../agentes.ts.
export const INFO_AGENTES_EN: Record<keyof typeof INFO_AGENTES, InfoTexto> = {

  // ═══ Carta Porte · customer catalog ═══
  'carta_porte_catalogo.numero_interno': V(
    'Customer internal number', 'The number by which the company’s system knows the paying customer.',
    'It calculates nothing: it shows the saved number and lets you enter or correct it. If it is missing, the document is not linked and the agent does not make it up.',
    'Your fleet’s catalog for the chosen customer. Roles with permission on this screen edit it.',
  ),
  'carta_porte_catalogo.cliente': V(
    'Customer details', 'Name, RFC and email of the chosen customer.',
    'It calculates nothing: it shows what is saved and lets you correct it. The agent uses the email to recognize who an incoming document belongs to.',
    'Your fleet’s customers. It does not change their credit, contact or phone.',
  ),
  'carta_porte_catalogo.distancias': V(
    'Route distances', 'Kilometers for each of the customer’s routes, by postal code or by municipality.',
    'Lists the saved routes of the chosen customer. A route is one way: the return is another row. Up to 200 rows are drawn at a time.',
    'Your fleet’s catalog for that customer. It is loaded with a CSV.',
  ),
  'carta_porte_catalogo.tramo': V(
    'Mexican leg', 'Where an export ends and where an import starts for this customer.',
    'With a rule saved, the agent uses that end before checking the document. Without a rule it leaves origin and destination as they appear.',
    'Your fleet’s rule and addresses for that customer.',
  ),
  'carta_porte_catalogo.productos': V(
    'Customer products', 'The customer’s products with their SAT code, unit, packaging and tariff fraction.',
    'Lists the saved rows of the chosen customer and sorts them by SKU. The filter searches SKU, description, code, unit and fraction; up to 200 rows are drawn at a time.',
    'Your fleet’s catalog for that customer. If it is so large that only a part was read, the screen warns you.',
    'Edit a row by opening it or add one with “Add a row”.',
  ),
  'carta_porte_catalogo.partes': V(
    'Senders and recipients', 'The customer’s senders and recipients with their RFC and address.',
    'Lists the saved rows of the chosen customer, sorted by role and alias. The filter searches role, alias, legal name, RFC, postal code, municipality and state; up to 200 rows are drawn at a time.',
    'Your fleet’s catalog for that customer. If it is so large that only a part was read, the screen warns you.',
    'Edit a row by opening it or add one with “Add a row”.',
  ),


  // ═══ Drivers · board (figures and panels) ═══
  'conductores.viajes_en_curso': V(
    'Trips in progress', 'Trips in your fleet that are still open or in reconciliation.',
    'Exact count in the database of trips with open or in-reconciliation status. If it could not be counted, it shows “—”, not 0.',
    'All of your fleet’s trips in progress, not a sample. Read when the page opens.',
  ),
  'conductores.aceptados': V(
    'Accepted', 'Trips in progress that the driver accepted by saying yes.',
    'Counts the open or in-reconciliation trips with an acceptance time, excluding those that came in through a file import. If it could not be counted, it shows “—”.',
    'Your fleet’s trips in progress, exact count when the page opens.',
  ),
  'conductores.importados': V(
    'Tracked by import', 'Trips in progress that came in by file, without the driver accepting them.',
    'Counts the open or in-reconciliation trips with an acceptance time whose origin is the import. They are not added to “Accepted”.',
    'Your fleet’s trips in progress, exact count when the page opens.',
  ),
  'conductores.esperan': V(
    'Awaiting acceptance', 'Trips in progress notified to the driver who has not yet replied and have not been escalated.',
    'Counts the open or in-reconciliation trips with a notice, no acceptance and no escalation. If it could not be counted, it shows “—”.',
    'Your fleet’s trips in progress, exact count when the page opens.',
    'Review the trips still not accepted in the table.',
  ),
  'conductores.escalados': V(
    'Not accepted in time', 'Trips in progress the driver did not accept by the deadline and that were already reported to the dispatcher.',
    'Counts the open or in-reconciliation trips with a time of notice to the dispatcher and no acceptance. It does not count escalated milestones of accepted trips: those appear in the table.',
    'Your fleet’s trips in progress, exact count when the page opens.',
  ),
  'conductores.cola': V(
    'Awaiting acceptance', 'List of notified trips with no reply, the most urgent first.',
    'Lists the trips with a notice, no acceptance and no escalation, sorted by the age of the notice, with the hours elapsed and how many notices were sent. At the deadline the screen indicates, the agent escalates on its own.',
    'Your fleet’s trips. Up to 20 are listed; the exact total is counted separately and the screen says how many remain to be listed.',
    'If there are trips with no notice, the Notify button is in Dispatch.',
  ),
  'conductores.bitacora': V(
    'Log', 'The latest stamps for notice, acceptance, escalation and arrival of recent trips.',
    'Flattens each trip’s stamps (notified, accepted, rejected, escalated, arrived, unloading, returning), distinguishes those that came in by import and shows the 15 most recent.',
    'The 60 most recent trips of your fleet, as the screen says; it is not a complete history.',
  ),
  'conductores.insights': V(
    'Period insights', 'Summary of what happened, what it means and what to do about the period’s milestones.',
    'Counts recorded milestones and how many nobody entered, those corrected by the office, the measured delays from the GPS and from the driver, and the exceptions. Avoided calls are an estimate and are only calculated if you entered your baseline.',
    'Milestones of your fleet’s trips in the last days you choose in the indicators filter, with the same yard, customer and driver filters. If the read reaches its cap, the screen warns you.',
    'Act on the “What to do” items; enter your baseline in Settings if you want to see avoided calls.',
  ),

  // ═══ Drivers · milestone board ═══
  'conductores_tablero.viajes_en_curso': V(
    'Trips being tracked', 'Open and accepted trips, most urgent on top.',
    'Each row is a trip with its current milestone, since when it is due, its status and the main reason if it needs attention. Sorted by the severity of the reason, then by status, then by how overdue it is.',
    'Your fleet’s trips with the yard, customer and driver filters. There is a cap on trips per read: if exceeded, the screen warns that trips are missing and asks you to filter.',
    'Use the filters to see the rest when the cap warning appears.',
  ),
  'conductores_tablero.excepciones': V(
    'What to handle', 'What calls for a decision from you on this trip, most urgent first.',
    'Gathers the exceptions of this trip (for example escalated and unhandled, no report, late, location with no match) and sorts them by severity.',
    'The board’s trips with their filters. The action buttons only appear if your role can assign.',
    'Open each exception and use its button to enter, handle or validate the milestone.',
  ),
  'conductores_tablero.reubicaciones': V(
    'Relocations by customer', 'Times and minutes each customer relocated the drivers.',
    'Per customer, adds up relocations and minutes, from the first to the last recorded change, and in how many trips with data they occurred. A customer with no driver responses shows “No data”, not 0.',
    'Arrivals with a driver report on the board’s trips. It only appears if your fleet turned on the arrival report. The CSV serves as evidence.',
    'Download the CSV when you need to dispute a “did not show up”.',
  ),

  // ═══ Drivers · dwell times ═══
  'conductores_estadias.paradas': V(
    'Period stops', 'Loading and unloading stops with a recorded arrival in the period.',
    'Counts each stop with an arrival time, of any status (closed, in progress, no departure, inconsistent hours). The note separates closed and in progress.',
    'Your fleet’s trips whose arrival notice falls in the period, in Mexico days and both inclusive, with your yard, customer and driver filters. The read has a cap and the screen warns if it is exceeded.',
  ),
  'conductores_estadias.medio_carga': V(
    'Average time at loading', 'Average minutes of loading stops already closed.',
    'Averages the minutes between arrival and departure of closed loadings with valid minutes. With none closed, it shows “—”, not 0.',
    'The stops you see in the table, with their filters. The note says how many it was calculated over.',
  ),
  'conductores_estadias.medio_descarga': V(
    'Average time at unloading', 'Average minutes of unloading stops already closed.',
    'Averages the minutes between arrival and departure of closed unloadings with valid minutes. With none closed, it shows “—”, not 0.',
    'The stops you see in the table, with their filters. The note says how many it was calculated over.',
  ),
  'conductores_estadias.en_anden': V(
    'At the dock now', 'Stops with a recorded arrival and no departure notice.',
    'Counts the stops in progress: they arrived and have not yet reported their departure. Their time runs up to this moment and does not count as closed.',
    'The stops of the chosen period and filters, calculated when the page opens.',
  ),

  // ═══ Drivers · sites catalog ═══
  'conductores_sitios.registrados': V(
    'Registered sites', 'Customers, plants, docks and yards with their center and radius.',
    'It calculates nothing: it lists the sites with type, code, coordinates, radius, customer and data origin (manual entry or CSV). The search filters by name or code.',
    'Your fleet’s sites catalog. If there are more than are listed, the screen asks you to refine the search. Each arrival is validated against these sites; Edit and Archive are only seen by the owner or the traffic manager.',
  ),
  'conductores_sitios.textos_sin_sitio': V(
    'Texts without a site', 'Frequent origin and destination texts that are not yet linked to any site.',
    'Counts, among the open trips of the last days the screen shows, the origin and destination texts that repeat most and are not linked to a site. When in doubt, nothing is assigned.',
    'Your fleet’s open trips. If there are more trips than were read, the screen warns that the count is from a sample. Assigning and uploading equivalences is only available to the owner or the traffic manager.',
    'Tell the system what each text is: a site in your catalog, an instruction or something to ignore.',
  ),

  // ═══ Drivers · settings ═══
  'conductores_config.rutas': V(
    'Authorized Google Maps routes', 'Base of pre-made routes, by corridor and optionally by site.',
    'You import a routes CSV. The agent never builds or fixes a link: only maps.app.goo.gl or google.com/maps links are accepted, and an expired route is treated as if it did not exist. Each row is approved or rejected on its own and uploading the same file again changes nothing.',
    'The file you upload. This panel only appears if your role can assign.',
  ),
  'conductores_config.documentos_cliente': V(
    'Documents each customer requests', 'Which papers each customer asks for when the trip closes and which are indispensable.',
    'You register documents per customer (for example signed carta porte, customs entry, phytosanitary certificate) and mark the indispensable ones. A customer with no documents of its own stays as it is today: only the proof of delivery is requested.',
    'Your fleet’s active customers and the documents you save. This panel only appears if your role can assign.',
  ),


  // ═══ Tolls · panels ═══
  'peajes.desglose_proveedor': V(
    'Toll provider breakdown', 'Matching of the provider’s Excel, CSV or PDF against the trips’ toll expenses.',
    'Matches each line against the toll expenses by date (plus or minus one day) and amount, using each unit’s TAG to break ties. Each line ends up “matches”, “does not match” or “no counterpart”. What the data cannot support is not alleged.',
    'The file you upload. It shows the 8 most recent breakdowns that are not voided; you choose the one you open from the list.',
    'Upload the file, press “Reconcile” and review the buckets.',
  ),


  // ═══ Tolls · settings ═══
  'peajes_config.buzon': V(
    'Provider automatic mailbox', 'Signed mailbox through which the provider or a script sends the file for each cutoff.',
    'Turns the mailbox on or off and shows its URL, the fleet header and the signing key. Submissions are validated with the signature; without the server secret the mailbox rejects every submission.',
    'Status of your fleet’s mailbox. The signing key, rotating and turning off are only seen by whoever manages the fleet.',
    'Rotate the key if you suspect it was exposed: the previous one stops working instantly.',
  ),
  'peajes_config.mapeo': V(
    'Column mapping by provider', 'Which column in each provider’s file is date, toll booth, amount and so on.',
    'You declare per provider the columns by their exact header or by their letter. Date, toll booth and amount are required; time, TAG, unit and class are optional. With no mapping, the columns are detected by name. Saving the same provider replaces its mapping.',
    'Your fleet’s saved mappings.',
  ),
  'peajes_config.tags': V(
    'Toll TAGs by unit', 'Which TAG belongs to which unit.',
    'With the TAG registered, the matching knows which unit passed, breaks ties between two equal expenses and warns if the TAG belongs to a different unit than the trip’s. Removing a TAG flags for review the crossings after that date.',
    'Your fleet’s TAGs; the first 300 are shown. The bulk upload accepts a CSV with tag, unit and provider.',
  ),
  'peajes_config.casetas': V(
    'Toll booth catalog', 'Toll booths by name, with highway, whether they charge per pass and optional coordinates.',
    'Only the name is required. With coordinates, the GPS can be used to validate that the unit was there. It starts empty on purpose: Likida does not make up coordinates. Uploading the same name again updates its data.',
    'Your fleet’s toll booth catalog; the first 300 are shown. With no catalog, matching by toll booth stays “no data”, never an accusation.',
  ),
  'peajes_config.geocercas': V(
    'Geofences', 'Circles with a center and radius for yards, origins, destinations and points of interest.',
    'You save name, type, latitude, longitude and radius. The same name updates the geofence. Dwell times, the briefing and invoicing use them.',
    'Your fleet’s geofences. It is not shown if your fleet is on the five-agent profile.',
  ),
  'peajes_config.cursos': V(
    'Courses (authorized routes)', 'Toll booths that each unit or agreement may cross.',
    'A pass through a toll booth outside the course appears in the claim report as “Crossing outside course”. With no declared course, nothing is claimed for this reason. You upload CSV or Excel with code, name, unit, agreement and toll booths.',
    'Your fleet’s courses; the first 300 are shown. The polyline corridor is accepted, but the real format of your routes is still pending. It is not shown on the five-agent profile.',
  ),

  // ═══ Tolls · claim ═══
  'peajes_reclamacion.cruces': V(
    'Crossings to request review', 'Crossings in the breakdown with evidence to request a review from the provider.',
    'Only lines with evidence against the charge enter, each with a single reason (the strongest) and its confidence. “No data” does not count as evidence. The claimable amount is the sum of those crossings; it does not mean the charge is improper.',
    'The provider breakdown you opened, with your fleet’s GPS and courses. With the five-agent profile, the crossings are called candidates and there are no downloads.',
    'Review each crossing and decide yourself whether to request the review.',
  ),
  'peajes_reclamacion.leyendas': V(
    'What it means and what it does not assert', 'Report notices about its limits.',
    'It calculates nothing: it shows the notices that accompany the report so that it is read without overstating what it asserts.',
    'Text of the claim report itself.',
  ),


  // ═══ Vigía · board panels ═══
  'vigia.cola_aprobacion': V(
    'Approval queue', 'Replies drafted by the agent that are waiting for you to approve them.',
    'Lists each draft with the customer’s message, the detected intent, the risk and the signals. The replies also reach you over WhatsApp with buttons.',
    'Your fleet’s outgoing messages pending approval, the 50 oldest. The owner or the manager decides; other roles only see the text.',
    'Edit the draft if needed and approve or discard it.',
  ),
  'vigia.configuracion': V(
    'Settings and SLA', 'Whether the agent is on, its approval mode, its times and retention.',
    'It calculates nothing: it shows the saved values. The owner edits them in the form; everyone else sees them as a list.',
    'Your fleet’s agent settings. Only the fleet owner changes these values.',
  ),
  'vigia.bitacora': V(
    'Log', 'The agent’s latest actions and who handles them, without customer text.',
    'Lists the most recent events with their plain-language name, the level if applicable and the time. It does not store customers’ text or their phone numbers.',
    'The 40 most recent events of your fleet.',
  ),
  'vigia.clientes_autorizados': V(
    'Authorized customers', 'Customer numbers the agent may serve, with their consent.',
    'Lists your fleet’s contacts with customer, name, last 4 digits of the phone, status and consent date. Only these numbers receive service from the agent.',
    'Your fleet’s contacts that have not been suppressed, up to 200. The owner authorizes, removes or suppresses; other roles only view.',
  ),
  'vigia.directores': V(
    'Who the agent notifies', 'List of people it notifies when a customer waits too long or gets upset.',
    'Notifies level 1 and, if nobody responds, level 2, by WhatsApp, email or both. With no list, it notifies as usual: the customer’s owner or the fleet manager (level 1) and the owner (level 2). If someone has only email and the fallback is off, the screen flags it.',
    'Your fleet’s list of directors, up to 40. Only the owner edits it.',
  ),
  'vigia.servicio': V(
    'Who it notifies when there is no data', 'Customer service people the agent notifies if it does not have the data.',
    'When a customer asks something the system does not have, the agent notifies these people privately. With no list, it notifies as usual: the customer’s owner or the fleet manager. It allows up to 10 people.',
    'Your fleet’s customer service list. Only the owner edits it; whoever only views sees the phone masked and no email.',
  ),
  'vigia.correos': V(
    'Email notices', 'Latest notices attempted by email because WhatsApp did not go out.',
    'Lists each attempt with its status (in progress, sent, rejected, missing configuration or network failure), its level and the time.',
    'The 15 most recent notices of your fleet. If it says “missing configuration”, Likida’s email is not yet turned on for your fleet.',
  ),


  // ═══ Vigía · unattended conversations ═══
  'vigia_sin_atender.lista': V(
    'Unattended conversations', 'Customer messages in the exported chats that the team has not answered.',
    'With no AI model: it gathers the customer’s consecutive messages that no team message followed and compares them with the fleet’s deadline (shorter for critical customers and for urgent matters). It sets high priority if there is urgency, an important topic or a question past its deadline. Times are measured against the export’s time, not against today.',
    'Exported chats you uploaded to your fleet’s groups (the most recent messages of each). It is not real time: it arrives as late as you upload the chat.',
    'Answer the high-priority ones first and upload a new chat to refresh the list.',
  ),
  'vigia_sin_atender.correo': V(
    'Email summary', 'Email with the unattended conversations for the people on the current shift.',
    'Builds an email with the group, the priority, the time without a reply and the reason; it does not carry the message text. It goes to customer service and to the current shift’s directors; to the owner only if there is a high alert in a critical group. Sending it twice in a row in the same shift normally does not duplicate it, but this is not guaranteed: press the button only once.',
    'Emails of customer service and of the agent’s directors list, with their shift and your fleet’s holidays. It only goes out when whoever manages presses the button and sending is turned on on the platform and for your fleet.',
  ),

  // ═══ Vigía · groups and history ═══
  'vigia_historial.grupos': V(
    'Groups', 'Your customers’ WhatsApp groups, with their critical mark and their history.',
    'It calculates nothing: it lists each group with its customer, whether it is critical and how many messages it has uploaded. The agent does not read the groups live.',
    'Groups you registered in your fleet. Marking as critical and deleting them is done only by the fleet owner.',
  ),
  'vigia_historial.rapidas': V(
    'Approved quick replies', 'Replies you approved for questions similar to those your customers have already asked.',
    'When a customer writes something the agent does not understand and it resembles one of these questions, the draft goes out with the reply you approved. It always reaches you for approval before it is sent.',
    'Your fleet’s quick replies. The owner or the manager approves and removes them. With the five-agent profile it is not shown.',
    'Approve them from the report’s frequently asked questions.',
  ),
  'vigia_historial.reporte': V(
    'History report', 'Analysis of the chats you uploaded: frequent questions, topics and times.',
    'Analyzes the imported messages with no AI model: topics come from keyword rules and what does not fit stays in “Others”. It can be downloaded as Excel or PDF.',
    'Chats you uploaded, from the chosen group or from all. It uses up to the 50,000 most recent messages and warns if there are more.',
  ),
  'vigia_historial.pendientes': V(
    'Pending in the uploaded chat', 'Customer messages that the team did not answer in the exported chat.',
    'Detects the customer’s messages with no team reply within one hour, with a high or normal level. It hides “thanks”, monitoring notices and what has already been answered. Age is measured against the file’s last message, not against today.',
    'It is a snapshot of the moment of the export, not a live board.',
  ),
  'vigia_historial.tiempos': V(
    'Team response time', 'Median and 90th percentile of how long your team takes to reply.',
    'For each customer message that asks for something, measures the minutes until the team’s next reply. It shows the median, the 90th percentile and how many waits went past the threshold, and includes the messages nobody answered.',
    'Chats uploaded for the chosen group or for all. Greetings and thanks do not count as waits.',
  ),
  'vigia_historial.faqs': V(
    'Frequently asked questions', 'Similar customer questions that repeat, with the answer your team usually gives.',
    'Groups questions with words in common and shows those that repeat at least 2 times, with how many times and over how many days. It leaves out complaints and requests to speak with a person. The typical answer is the one the team gave most often within the following hour.',
    'Chats uploaded for the chosen group or for all.',
    'If your role approves, turn it into a quick reply from here.',
  ),
  'vigia_historial.temas': V(
    'Topics and trend', 'How many customer messages there are per topic and whether they are rising or falling.',
    'Counts the customer messages per topic and compares the last 4 weeks against the previous 4. With less than 8 weeks of chat it says “Short history”, not a change.',
    'Chats uploaded for the chosen group or for all. Topics come from keywords.',
  ),

  // ═══ Vigía · import status ═══
  'vigia_importacion.subir': V(
    'Upload the day’s schedule', 'Upload of the schedule CSV to calculate the status of each container.',
    'You choose the terminal and upload the file; the status is derived from its TRANSITO and CCP columns. Only the file is read: nothing is saved or written to any other system.',
    'The file you upload, up to 12 MB. The Excel with colors (.xlsx) is not read yet: save it as CSV.',
  ),
  'vigia_importacion.estatus_dia': V(
    'Status by day', 'Import containers by day, with their status derived from the schedule.',
    'Counts distinct containers per day in the import section and splits them among in yard, pending crossing, en route, documents ready, pending requirement and no status. Rows with no section date are not counted.',
    'The file you just uploaded. It is derived from the schedule and not verified against Track & Trace.',
    'Download the CSV to paste it into your schedule.',
  ),
  'vigia_importacion.incoherencias': V(
    'Rows that do not match', 'Schedule rows where TRANSITO and CCP contradict each other.',
    'Flags two cases: documents at “LISTO” with an empty TRANSITO column, and a container “EN RUTA” with documents still pending a requirement.',
    'The file you just uploaded; the first ones are listed and the rest are in the CSV.',
    'Fix those rows in your schedule.',
  ),
  'vigia_importacion.track_trace': V(
    'Comparison with Track & Trace', 'Containers where the schedule and Track & Trace do not agree.',
    'If Track & Trace were connected, it would compare the schedule’s status with its own. Today it says it is not connected and there is nothing to compare against.',
    'Track & Trace is not connected on this screen, so no comparison is shown.',
  ),

  // ═══ Vigía · dispatch schedule ═══
  'vigia_programa.subir': V(
    'Upload the day’s schedule', 'Upload of the dispatch schedule CSV so the agent notifies your customers.',
    'You choose the terminal and upload the day’s full file. If it was already loaded, nothing is duplicated; if it changed, what changed is saved.',
    'The file you upload, up to the cap the screen states, not counting empty columns. Only the owner or the fleet manager uploads; the rest see the screen without uploading. With the agent off it is saved, but customers are not notified.',
  ),
  'vigia_programa.entendi': V(
    'What I understood', 'Summary of what was read and saved from the file.',
    'Says how many rows it read, over how many days and how many could not be read, and what it saved: new rows, rows with changes and unchanged rows. Rows that no longer come are left hidden, not deleted.',
    'The file you just uploaded.',
  ),
  'vigia_programa.descarte': V(
    'What I discarded', 'Rows of the file that could not be read, with their reason.',
    'Lists the first discarded rows with their line in the file and the reason, for example that it carried no container, unit or customer, and how many more there are.',
    'The file you just uploaded.',
  ),
  'vigia_programa.por_dia': V(
    'By day', 'Schedule rows by day, with how many have no container and how many carry a notice.',
    'Groups the rows read by their section date and counts, per day, rows, rows without a container and rows with a notice.',
    'The file you just uploaded.',
  ),
  'vigia_programa.revisar': V(
    'Rows worth reviewing', 'Schedule rows with notices that a person should look at.',
    'Lists the first rows that carry notices, with their line in the file, their date and the text of each notice, and how many more there are.',
    'The file you just uploaded.',
    'Fix those rows in your schedule and upload it again.',
  ),
};
