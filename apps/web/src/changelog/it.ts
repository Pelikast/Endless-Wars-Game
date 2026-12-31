/** The changes of each version, in Italian (en.ts says the shape). */
import type { Notes } from './types.js';

export const it: Notes = {
  '0.5.1': [
    "Classifiche e podi mostrano le unità perse (il teschio) tra i giorni e il tempo, su una sola riga, con grado e punteggio nelle missioni.",
    "Preparare una missione è più semplice: la prima pagina raccoglie ciò che conta per la classifica (difficoltà, il tuo CO quando il gioco ti lascia scegliere, correzione dei bug) e «Personalizza» riunisce tutto il resto, eserciti e regole, in una sola pagina.",
    "Anche le mappe della Sala di guerra si giocano con le tue regole: nebbia, meteo, fondi, limiti e poteri dei CO.",
    "Prima di giocare vedi sempre se la partita è classificata e, se non lo è, quale impostazione la esclude. Un promemoria appare dopo la vittoria.",
  ],
  '0.5.0': [
    "Mappe versus e Design Room: una nuova pagina di regole della partita imposta nebbia, meteo, fondi iniziali, entrate, limite di giorni, proprietà per vincere e poteri, come sulle cartucce. Una partita con regole modificate non vale per la classifica.",
    "La scheda di un’unità ha una pagina dei danni: quanto infligge a ogni altra unità e quanto ne subisce.",
    "Il menu della partita mostra i CO in gioco: punti di forza, debolezze e poteri.",
    "Nuova opzione per disattivare l’animazione di cattura.",
    "Sfida del giorno: Indietro riporta subito al menu principale, e le sfide precedenti mostrano i CO, la mappa e i tre migliori punteggi.",
    "Regole di AW2: il meteorite di Sturm sceglie il bersaglio come nell’originale. Regole di DS: i poteri di Eagle fanno agire di nuovo le sue unità, tranne la fanteria. Una partita classificata iniziata prima di questa versione può risultare non verificata.",
  ],
  '0.4.5': [
    "Sulla mappa, le unità di ogni esercito guardano ora verso gli avversari, da qualunque lato inizino: a volte davano loro le spalle.",
  ],
  '0.4.4': [
    "Sfida del giorno: tutto sta sullo schermo di un telefono senza scorrere, e i tre migliori punteggi del livello scelto compaiono subito sotto la difficoltà.",
    "Scelta di una missione o di una mappa dei giochi originali: l’anteprima mostra i CO che si affrontano attorno alla mappa e i tre migliori punteggi online, al posto del tuo record. Il tuo grado resta nell’elenco.",
  ],
  '0.4.3': [
    "Il computer di AW1 gioca in modo molto più vicino all’originale: sono corrette 43 differenze con il codice della cartuccia, nelle catture, nei trasporti, negli acquisti e negli attacchi.",
    "I bug dei giochi originali si correggono ora per gruppi: cinque scelte per AW1, tre per AW2, ognuna con la sua spiegazione. Si possono correggere altri dodici bug di AW1.",
    "Le partite online sono protette meglio dagli imbrogli: il server controlla ogni ordine in modo più severo.",
    "Una partita classificata di AW1 iniziata prima di questa versione può risultare «non verificata», perché il suo computer è cambiato.",
  ],
  '0.4.2': [
    "Ogni bug dei giochi originali si corregge separatamente: un menu nelle regole della partita, con una scelta e una spiegazione per bug. Di base tutto resta come nell’originale; se ne correggi almeno uno, la partita conta nella classifica delle partite corrette.",
    "Nuova correzione per AW1 e AW2: il computer conta le proprietà neutrali da catturare quando compra la fanteria.",
    "In AW1 e AW2, il computer valuta le minacce intorno a sé in modo più simile all’originale.",
    "Giocare una mappa della community non cancella più la partita in corso senza chiedere.",
    "Il pulsante Indietro del browser funziona nelle pagine di aiuto e privacy.",
  ],
  '0.4.1': [
    "Sfida del giorno, nel menu principale: ogni giorno alle 4:00 (ora di Parigi), una nuova mappa con i due comandanti sorteggiati, una classifica per difficoltà, e le sfide precedenti restano giocabili.",
    "Sbarco come nei giochi originali: una riga per ogni unità trasportata, ciascuna mostrata sulla sua casella prima di confermare. Un nemico che non vedevi, nella nebbia o sott’acqua, tende un’imboscata all’unità invece di causare un errore.",
    "La scheda di un trasporto mostra le unità a bordo.",
    "Ogni missione della campagna comincia con il suo comandante originale.",
    "L’elenco delle mappe della community ha più spazio.",
    "Battaglie HD-2D: esplosioni, lampi e parti delle unità non saltano e non lampeggiano più, e i pannelli dei PV restano fermi.",
  ],
  '0.4.0': [
    "I tuoi punteggi non si perdono più: una vittoria resta in attesa sul tuo dispositivo e viene inviata quando accedi o torni online. Vengono inviati anche i tuoi record precedenti a questa versione, segnati come «non verificato».",
    "Le mappe versus hanno classifiche proprie, a livello Facile e Media.",
    "Le missioni di AW1 finiscono come nell’originale: unità da proteggere, limiti di giorni e scene di vittoria.",
    "Fiumi, strade, tubi e coste si raccordano bene su ogni mappa, con la grafica di tutti e tre i giochi.",
    "Le unità guardano dove si muovono, e il Cannone nero può puntare a sinistra e a destra.",
    "Menu più chiari: opzioni in schede, Ricomincia a portata di mano, filtri per le mappe della community e il tuo account nelle Opzioni.",
    "Questo elenco delle novità, nei Riconoscimenti.",
    "Ricarica le tue ROM per avere i nuovi disegni e i finali delle missioni.",
  ],
  '0.3.7': [
    "In AW1 e AW2 il computer vede attraverso la nebbia come nell’originale, tranne nei boschi e nelle scogliere.",
    "L’unione delle unità in AW1 segue le regole dell’originale.",
    "In AW2 si può attraversare un tubo distrutto.",
  ],
  '0.3.6': [
    "Il computer dà la caccia ai sottomarini e conduce gli attacchi in modo più vicino all’originale in AW1 e AW2.",
    "La fortuna fissa di alcune missioni di AW1 ha un’opzione a parte.",
    "Gli indicatori dei PV non spariscono più sulla scacchiera HD-2D.",
  ],
  '0.3.5': [
    "Le mappe possono avere cinque eserciti.",
    "Il menu di produzione scorre con il gamepad.",
    "I campi delle dimensioni dell’editor non sono più coperti dalla tastiera di un telefono tenuto in orizzontale.",
  ],
  '0.3.4': [
    "Per impostazione predefinita il computer gioca con i bug dei giochi originali; un’opzione li corregge, con classifiche a parte.",
    "Meteo casuale, su Captain Drake! e nell’editor.",
  ],
  '0.3.3': [
    "Gli eserciti nemici di AW1 attaccano dal primo giorno, come nell’originale.",
    "In AW1 le navi non bloccano più i propri porti.",
  ],
  '0.3.2': [
    "Una battaglia online non ancora iniziata si può annullare o abbandonare.",
  ],
  '0.3.1': [
    "Le battaglie online hanno il loro posto nel menu principale.",
    "Un esercito destinato al computer può essere affidato a un giocatore.",
  ],
  '0.3.0': [
    "Battaglie online sulle mappe delle tue ROM, con eserciti del computer e squadre.",
    "Entra in una battaglia con un semplice codice.",
  ],
  '0.2.3': [
    "Il computer di AW1 e AW2 attacca e compra unità in modo più simile all’originale.",
    "Selezionando un cannone si vede sempre la sua zona di tiro.",
  ],
  '0.2.2': [
    "Il quartier generale e gli edifici di AW2 sono disegnati correttamente.",
    "La campagna difficile di AW2 segue l’ordine del gioco.",
  ],
  '0.2.1': [
    "La Sala di guerra e le mappe versus sono più facili da trovare nella schermata delle campagne.",
    "Le liste seguono il cursore quando giochi con un gamepad.",
  ],
  '0.2.0': [
    "Battaglie online: gioca contro altre persone, a turno, con una notifica quando tocca a te.",
  ],
  '0.1.12': [
    "Preparazione delle battaglie online.",
  ],
  '0.1.11': [
    "Preparazione delle battaglie online: le notifiche.",
  ],
  '0.1.10': [
    "In AW1 e AW2 le unità danneggiate del computer restano nelle loro città per farsi riparare e continuano a sparare da lì.",
  ],
  '0.1.9': [
    "Il computer di AW1 sceglie i suoi attacchi come nell’originale.",
  ],
  '0.1.8': [
    "Le ultime scene di missione senza un momento noto si leggono nelle note della missione.",
  ],
  '0.1.7': [
    "DS: il Black Onyx di Crystal Calamity.",
  ],
  '0.1.6': [
    "DS: il limite di tempo di Reclaim the Skies e Crystal Calamity.",
  ],
  '0.1.5': [
    "DS: il colpo del Black Arc in Victory or Death! e l’Oozium di Means to an End.",
  ],
  '0.1.4': [
    "Le scene delle missioni DS partono al momento giusto.",
  ],
  '0.1.3': [
    "Le scene delle missioni di AW2 partono al momento giusto.",
  ],
  '0.1.2': [
    "L’Addestramento di AW1 ti guida passo passo, come nell’originale.",
  ],
  '0.1.1': [
    "Il nemico gioca nelle prime missioni di Addestramento di AW1.",
  ],
  '0.1.0': [
    "Prima versione pubblica: le campagne di AW1, AW2 e DS dalle tue ROM, l’editor di mappe, le mappe della community e le classifiche.",
  ],
};
