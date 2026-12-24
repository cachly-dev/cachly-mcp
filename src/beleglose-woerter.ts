/**
 * Wörter, die in einer Frage stehen, aber nichts über ihr THEMA sagen.
 *
 * Die Zurückhaltung (abstention.ts) fragt: steht ein getipptes Wort im Treffer?
 * Bis 23.12.2026 zählten dabei "welches", "brauche", "lange" oder "best" so viel
 * wie ein Fachwort. In großen Beständen fängt die Häufigkeit (wort-gewicht.ts)
 * einen Teil ab, aber nicht in einem zweisprachigen Bestand: "welches" steht dort
 * in 2 von 499 Lektionen und galt als selten. In kleinen Brains (unter 200
 * Lektionen, also bei fast jedem neuen Nutzer) gab es gar keinen Abzug.
 *
 * Das hier ist eine geschlossene Wortklasse (Fragewörter, Hilfs- und
 * Allerweltsverben, Mengen- und Gradwörter), keine Liste aus Messfragen. Wer
 * ergänzt, prüft: Könnte das Wort allein der Grund sein, warum jemand GENAU
 * diese Lektion sucht? Dann gehört es nicht hierher ("build", "start", "cache").
 *
 * Nur der BELEG ändert sich. Rangfolge und Trefferliste sehen diese Datei nie.
 * Besteht eine Frage ausschließlich aus solchen Wörtern, zählen sie weiter
 * (siehe search.ts): dann sind sie alles, was der Mensch getippt hat.
 *
 * Stoppwörter (search.ts) stehen hier nicht: die Zerlegung wirft sie schon vorher weg.
 *
 * Schreibweise: klein, Umlaute als ae/oe/ue/ss (faltung unten).
 */
const DEUTSCH = `
welch welche welcher welches welchen welchem wieso weshalb wozu womit woher wohin wieviel wieviele worauf woran wodurch
bin bist seid gewesen wuerden waere waeren wurden worden haette haetten kannst koennt koennten koennen darfst duerfen duerfte
musst muesst muessen muesste muessten sollst sollten sollt willst wollt moechten moechtest mochte lass lasse lassen laesst
mache machst macht machen gemacht tun tut tue getan gehe gehst geht gehen ging gegangen komme kommst kommt kommen kam
bekomme bekommst bekommt bekommen kriege kriegt kriegen gebe gibt gib geben gab nehme nimmt nehmen nimm
brauche brauchst braucht brauchen benoetige benoetigt benoetigen bleibe bleibt bleiben blieb halte haelt halten
bringe bringt bringen stelle stellt stellen setze setzt setzen lege legt legen finde findet finden gefunden
sage sagt sagen heisst heissen weiss wissen kenne kennt kennen erkenne erkennt erkennen sehe sieht sehen
passe passt passen helfe hilft helfen lerne lernt lernen nutze nutzt nutzen benutze benutzt benutzen verwende verwendet verwenden
funktioniert funktionieren klappt stimmt stimme werde wirst werdet
lang lange laenger oft haeufig selten immer niemals wieder gerade jetzt gleich sofort bald spaeter frueher heute
gut gute guter gutes guten besser beste bester bestes besten am schnell schneller schnellsten langsam richtig richtige richtigen falsch
gross grosse grosser grossen klein kleine kleinen hoch hohe tief viele wenig wenige weniger mehrere etwas nichts alles allem
anders andere anderer anderes anderen selbst einfach eigentlich ueberhaupt etwa ungefaehr genug sowie sowohl damit dabei dazu davon dafuer daran darauf
weg zu zum zur im ins ans beim vom fuers ob wenn als dass nun ja nein bitte danke meine meinen meinem meiner deine deinen unsere unseren ihre ihren ihrem
stehe steht stehen stand ab ploetzlich vielleicht wirklich
jemand niemand irgendwie irgendwas einmal zweimal dreimal erste ersten erster tag tage tagen
`;
const ENGLISCH = `
me we us you he she they them itself himself myself yourself
cannot can't couldn't don't doesn't didn't won't isn't aren't wasn't i'm it's that's what's
done get gets getting got gotten give gives given giving goes going gone went comes coming came
make makes making made take takes taking took taken put puts keep keeps keeping kept let lets
need needs needed want wants wanted like likes know knows knew known think thinks thought say says said tell tells told
see sees seen saw look looks looking find finds found use uses used using work works working worked
help helps helped try tries tried must ought able
way ways thing things something anything nothing everything someone anyone kind sort lot lots bit
good better best bad worse worst right wrong new old big small large little long short high low fast slow easy hard safe less least
first last next time times day days year years usually ever now today later soon maybe perhaps please thanks
actually really there's one two three via etc whether though although however else instead
`;

/** Klein, Umlaute und ß in ihre Umschrift — "für" und "fuer" sind dasselbe Wort. */
export function falte(wort: string): string {
  return wort.toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[’]/g, "'");
}

const LISTE: ReadonlySet<string> = new Set(`${DEUTSCH} ${ENGLISCH}`.split(/\s+/).filter(Boolean));

/** Sagt dieses getippte Wort nichts über das Thema der Frage? */
export function istBeleglos(wort: string): boolean {
  return LISTE.has(falte(wort));
}
