import type { LegalTexts } from "../en/legal.ts"

// Entwurf, siehe ../en/legal.ts. Hier wird gesiezt.
export const de: LegalTexts = {
  noOperator: "Die Angaben zum Betreiber dieser Website sind noch nicht eingetragen.",
  notLoaded: "Die Angaben konnten nicht geladen werden. Prüfen Sie Ihre Verbindung und laden Sie die Seite neu.",
  noPage: "Diese Seite konnte nicht geladen werden. Prüfen Sie Ihre Verbindung und laden Sie sie neu.",
  runs: "Wer diese Website betreibt",

  first: "Gridlings braucht sehr wenig über Sie zu wissen. Sie können ohne Konto zeichnen, teilen und Dateien laden. Es gibt keine Werbung, keine Verfolgung und keine Auswertung der Besuche.",
  responsible: "Wer verantwortlich ist",

  visit: "Wenn Sie die Website besuchen",
  visitAddress: "Ihr Browser sendet bei jeder Anfrage seine Internetadresse mit. Der Server verwendet sie, um Ihnen zu antworten und um zu begrenzen, wie viel eine einzelne Adresse tun kann, damit niemand die Website überlastet. Sie liegt nur im Arbeitsspeicher des Servers, wird in keine Datei geschrieben und ist spätestens nach einem Neustart des Servers gelöscht.",
  visitCloudflare: "Anfragen laufen über Cloudflare, Inc., das die Website vor Angriffen schützt. Cloudflare sieht Ihre Adresse und was Sie senden und empfangen, möglicherweise auch in den USA.",
  visitBasis: "Rechtsgrundlage: unser berechtigtes Interesse an einer Website, die funktioniert und sicher ist (Art. 6 Abs. 1 Buchst. f DSGVO).",

  draw: "Was Sie zeichnen",
  drawStored: "Der Server speichert jedes Mini: die Zeichnung, ihren Namen, ihre Farben und Druckeinstellungen und einen Verlauf der letzten Änderungen. Zu jeder Änderung gehören die Uhrzeit, der Name, den Sie sich selbst gegeben haben („{author}“, wenn Sie das Mini begonnen und keinen gewählt haben; „{guest}“ bei älteren), und ein Code, der in diesem einen Mini für Sie steht, damit Sie Ihre eigenen Änderungen rückgängig machen können. Der Code wird aus einem Geheimnis in Ihrem Browser berechnet, das der Server nicht speichert. Dasselbe gilt für die Namen, die Agenten sich selbst geben.",
  drawVersions: "Während gezeichnet wird, bewahrt der Server auch frühere Versionen der Zeichnung auf, ohne Namen: höchstens alle 15 Minuten eine, und je älter, desto weniger, bis zu etwa einem Jahr lang. Sie verschwinden zusammen mit dem Mini.",
  drawLinks: "Alle, die den Link zum Zeichnen haben, können das alles sehen und darauf zeichnen. Wer nur den Link zum Ansehen hat, sieht die Zeichnung, ihren Namen, ihre Farben und Druckeinstellungen und wie viele Personen da sind, aber keine Namen und keinen Verlauf. Wenn Sie ein Mini von hier aus in einem Slicer öffnen, holt der Slicer die Druckdatei über einen vorübergehenden Link. Wer diesen Link hat, kann 10 Minuten lang die Druckdatei abrufen, mit der Zeichnung in ihrem dann aktuellen Stand. Der Slicer kann den Link in seinem Protokoll auf Ihrem Computer behalten. Schreiben Sie nichts Privates in ein Mini oder in Ihren Namen.",
  drawNames: "Wer ein Mini über einen geteilten Link öffnet, muss zuerst einen Namen eingeben. Sie wählen ihn selbst, es muss nicht Ihr richtiger sein, und niemand prüft ihn. Wenn Sie zeichnen können, sehen ihn alle, die den Link zum Zeichnen haben, und er wird mit Ihren Änderungen gespeichert. Wenn Sie nur zusehen, sieht ihn nur die Person, von der das Mini stammt, und nur solange Sie die Seite geöffnet haben: Der Server behält ihn im Arbeitsspeicher und speichert ihn nicht. Von einer Person stammt ein Mini, wenn sie es begonnen hat oder in ihrer Galerie behält.",
  drawBasis: "Rechtsgrundlage: Wir brauchen dies, um bereitzustellen, was Sie anfordern (Art. 6 Abs. 1 Buchst. b DSGVO). Dass die Person, von der das Mini stammt, die Namen der Zusehenden sieht: unser und ihr berechtigtes Interesse daran zu wissen, mit wem ein Mini geteilt wird (Art. 6 Abs. 1 Buchst. f DSGVO).",

  browser: "In Ihrem Browser",
  browserKeeps: "Ihr Browser bewahrt auf Ihrem Gerät auf:",
  browserList: [
    "den Namen, den Sie gewählt haben, und das Geheimnis, an dem Sie in einem Mini wiedererkannt werden",
    "die Sprache und den Drucker, die Sie gewählt haben",
    "eine Liste der Minis, die Sie zuletzt geöffnet haben, mit ihren Links",
    "eine Kopie jedes dieser Minis, damit Sie es ohne Verbindung ansehen können",
    "die App selbst: ihre Seiten, Bilder und Programme, damit sie sich ohne Verbindung öffnen lässt",
  ],
  browserSecret: "für Minis, die Sie begonnen haben, ein Geheimnis, das dies zeigt und mit dem Sie sie behalten können",
  withoutSecret: "für Minis, die Sie begonnen haben, ein Geheimnis, das dies zeigt",
  browserCopies: "Eine Kopie enthält die Zeichnung mit Namen, Farben und Druckeinstellungen, den Link, mit dem Sie sie geöffnet haben, den Zeitpunkt der Kopie und, falls bekannt, wann das Mini entfernt wird. Sie enthält keine Namen von Personen und keinen Verlauf. Sie wird gelöscht, sobald das Mini nicht mehr zu den 12 zuletzt geöffneten gehört oder Ihr Browser vom Server erfährt, dass das Mini entfernt oder sein Link ersetzt wurde. Das kann Ihr Browser nur mit Verbindung erfahren. Bis dahin kann eine Kopie noch vorhanden sein, obwohl das Mini schon entfernt ist.",
  browserAuthor: "Zu einem Mini, das Sie begonnen haben, speichert der Server eine unkenntlich gemachte Form dieses Geheimnisses, um Sie als Urheber oder Urheberin zu erkennen. Das Geheimnis lässt sich daraus nicht errechnen.",
  browserDelete: "Alles andere in dieser Liste bleibt auf Ihrem Gerät, bis Sie die Daten der Website in Ihrem Browser löschen. Es ist dort, weil die Funktionen, die Sie verwenden, es brauchen.",
  browserSession: "Solange der Tab geöffnet ist, merkt sich der Browser außerdem, welches Mini Sie behalten möchten, während Sie sich anmelden, was die nächste Seite Ihnen mitzuteilen hat und in welcher Sprache Sie auf die Website gekommen sind. Das ist gelöscht, wenn Sie den Tab schließen.",
  browserDraft: "Wenn Sie mitten in einem Formular zu einem Plan die Sprache wechseln, merkt sich der Browser, was Sie dort eingegeben haben, bis die Seite wieder geöffnet ist. Kartendaten sind nie dabei.",
  withoutSession: "Solange der Tab geöffnet ist, merkt sich der Browser außerdem, was die nächste Seite Ihnen mitzuteilen hat und in welcher Sprache Sie auf die Website gekommen sind. Das ist gelöscht, wenn Sie den Tab schließen.",
  browserCookies: "Cookies werden nur für drei Dinge gesetzt: Wenn Sie eine Sprache wählen oder die App installieren, eines, das nichts als diese Sprache enthält, für ein Jahr; wenn Sie sich anmelden, eines für den Weg zu GitHub und zurück, für zehn Minuten, und eines, das Sie bis zu 30 Tage lang angemeldet hält. Keines davon wird für etwas anderes verwendet.",
  withoutCookies: "Ein Cookie wird nur gesetzt, wenn Sie eine Sprache wählen oder die App installieren. Es enthält nichts als diese Sprache, bleibt ein Jahr lang und wird für nichts anderes verwendet.",

  account: "Wenn Sie sich anmelden",
  accountGitHub: "Sie melden sich mit GitHub an. GitHub (GitHub, Inc., USA) erfährt, dass Sie sich hier anmelden; dort gilt die Datenschutzerklärung von GitHub. GitHub teilt uns mit, wer Sie sind, und wir behalten nur die Nummer Ihres GitHub-Kontos. Ihren Namen, Benutzernamen, Ihre E-Mail-Adresse, Ihr Bild und das Zugriffstoken von GitHub speichern wir nicht.",
  accountGitHubShop: "Nur wenn Sie einen Plan bestellen, speichern wir eine E-Mail-Adresse: diejenige, die Sie dort eingeben.",
  accountStores: "Wir speichern:",
  accountList: ["eine zufällige Konto-ID und die Nummer Ihres GitHub-Kontos", "wann das Konto angelegt wurde und welche Grenzen dafür gelten", "welche Minis Ihnen gehören und seit wann", "zu jeder Anmeldung eine unkenntlich gemachte Form des Cookies und wann es abläuft"],
  accountOthers: "Niemandem sonst wird gezeigt, welche Minis Ihnen gehören. Wer in einer Zeichnung ist, sieht nur, dass jemand sie behält.",
  accountBasis: "Rechtsgrundlage: Wir brauchen dies, um Ihr Konto bereitzustellen (Art. 6 Abs. 1 Buchst. b DSGVO).",

  plan: "Wenn Sie einen Plan kaufen",
  planList: [
    "das Land und die E-Mail-Adresse, die Sie eingeben",
    "Ihren Vertrag: seine Nummer, den Plan, den Preis, die Sprache, wann er begonnen hat und endet und was wir Ihnen zur Bestätigung geschickt haben",
    "Ihre Zahlungen und Rückzahlungen: Betrag, Zeitpunkt, Ergebnis und die Nummern, die SumUp ihnen gegeben hat",
    "bei einem Abo einen Code, mit dem SumUp Ihre gespeicherte Karte erneut belasten kann. Für alle anderen ist er nutzlos",
  ],
  planPays: "Die Zahlung wickelt SumUp ab, ein Zahlungsunternehmen in der EU. Das Formular von SumUp wird nur auf der Seite geladen, auf der Sie bezahlen, und Ihre Kartendaten gehen von dort direkt an SumUp, nie an unseren Server. SumUp erfährt dabei Ihre Internetadresse und Ihre Kartendaten und von uns den Betrag, die Vertragsnummer und bei einem Abo eine zufällige Kundennummer. SumUp kann in seinem Formular Cookies setzen und ist dafür selbst verantwortlich; es gilt die Datenschutzerklärung von SumUp. Wenn ein Abo endet oder gekündigt wird, lassen wir die gespeicherte Karte bei SumUp entfernen.",
  planMails: "Wir schreiben Ihnen nur zu Ihrem Plan: Bestätigungen, Belege, Erinnerungen und Antworten. Ein E-Mail-Dienst stellt diese E-Mails für uns zu und sieht Ihre Adresse und den Inhalt. Bis er eine E-Mail übernommen hat, wartet sie auf unserem Server, höchstens 30 Tage. Werbung enthalten sie nicht.",
  planCopies: "Für unsere Buchführung speichern wir außerdem eine Kopie jeder Zahlung und Rückzahlung in einem Buchhaltungsprogramm, das wir selbst betreiben: Datum, Betrag, Plan und Zeitraum, Land, Vertragsnummer und die Nummer, die SumUp der Zahlung gegeben hat. Ihre E-Mail-Adresse und Ihr Konto gehören nicht dazu.",
  planForms: "Wenn Sie die Formulare zum Kündigen oder Widerrufen verwenden, nutzen wir Ihre Angaben, um Ihnen zu antworten. Wir bestätigen den Eingang an die angegebene Adresse. Lässt sich Ihr Anliegen nicht automatisch ausführen oder haben Sie einen Grund genannt, geht es außerdem per E-Mail an den Betreiber dieser Website.",
  planBasis: "Rechtsgrundlage: der Vertrag mit Ihnen (Art. 6 Abs. 1 Buchst. b DSGVO) und unsere Pflichten, Bücher zu führen und einen Vertrag innerhalb von {withdraw} Tagen rückabzuwickeln (Art. 6 Abs. 1 Buchst. c DSGVO).",

  time: "Wie lange etwas bleibt",
  timeList: [
    "Ein Mini, das niemand behält, wird {hours} nach der letzten Änderung entfernt, mit seinem Verlauf und den früheren Versionen.",
    "Ein Mini in einem Konto kann {free} lang geändert werden, ist dann {locked} lang schreibgeschützt und wird danach mit seinem Verlauf und den früheren Versionen gelöscht. Für ein Konto können andere Grenzen gelten.",
    "Wir merken uns 90 Tage lang, dass ein Mini entfernt wurde: nur die Codes in seinen Links, den Grund und den Zeitpunkt, damit die Links es mitteilen können.",
    "Ihr Konto bleibt, bis Sie es löschen. Das können Sie auf der Kontoseite selbst tun. Dabei werden das Konto, die Nummer Ihres GitHub-Kontos, alle Anmeldungen und alle Ihre Minis auf einmal gelöscht.",
    "Zum Schutz vor Datenverlust werden Sicherungen gemacht. Was gelöscht wurde, bleibt darin bis zu {backup} lang erhalten.",
  ],
  timePlan: [
    "Eine Bestellung, die nie bezahlt wird, wird 30 Tage, nachdem sie geschlossen wurde, gelöscht, mit dem Land und der E-Mail-Adresse.",
    "Was wir zu einem Kauf gesetzlich aufbewahren müssen, bleibt {keep} Jahre nach dem Ende des Jahres gespeichert, in dem der Vertrag geendet hat, auch wenn Sie Ihr Konto löschen: Vertragsnummer, Plan, Land, Sprache, Preise, Zahlungen und Rückzahlungen mit ihren Daten und Nummern. Ihre E-Mail-Adresse, die Bestätigung und die Verbindung zu Ihrem Konto werden mit dem Konto gelöscht.",
  ],
  timeCopies: "Die Kopien der Zahlungen und Rückzahlungen in unserer Buchführung bleiben so lange wie das, was wir zu dem Kauf aufbewahren müssen.",
  withoutTime: "Minis bleiben, bis der Betreiber dieser Website sie entfernt. Zum Schutz vor Datenverlust werden Sicherungen gemacht und bis zu {backup} lang aufbewahrt.",

  others: "Wer sonst mit den Daten umgeht",
  othersWho: "Die Unternehmen, die den Server und den Speicher für die Sicherungen bereitstellen, verarbeiten die Daten für uns. Wir verkaufen sie nicht und geben sie an niemanden sonst weiter.",
  othersWhoShop: "Die Unternehmen, die den Server und den Speicher für die Sicherungen bereitstellen und unsere E-Mails zustellen, verarbeiten die Daten für uns. SumUp erhält, was für eine Zahlung nötig ist, wie oben beschrieben. Davon abgesehen verkaufen wir die Daten nicht und geben sie an niemanden sonst weiter.",

  rights: "Ihre Rechte",
  rightsList: "Sie können eine Kopie Ihrer Daten verlangen, sie berichtigen oder löschen lassen, ihre Verwendung einschränken lassen, sie in einem gängigen Format erhalten und der Verwendung widersprechen, soweit sie auf unserem berechtigten Interesse beruht. Schreiben Sie an den oben genannten Kontakt und nennen Sie Ihre Konto-ID, denn über Ihren Namen können wir Sie nicht finden. Jedes Mini können Sie jederzeit selbst als Datei speichern.",
  withoutRights: "Sie können eine Kopie Ihrer Daten verlangen, sie berichtigen oder löschen lassen, ihre Verwendung einschränken lassen, sie in einem gängigen Format erhalten und der Verwendung widersprechen, soweit sie auf unserem berechtigten Interesse beruht. Schreiben Sie an den oben genannten Kontakt. Jedes Mini können Sie jederzeit selbst als Datei speichern.",
  rightsComplain: "Sie können sich auch bei einer Datenschutzbehörde beschweren, zum Beispiel bei der an Ihrem Wohnort.",
}
