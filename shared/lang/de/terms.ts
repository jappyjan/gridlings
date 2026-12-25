import type { TermsTexts } from "../en/terms.ts"

// Drafts, for the owner of the site to have checked. The withdrawal notice follows the model of the EU (Directive 2011/83, Annex I).
export const de: TermsTexts = {
  title: "AGB für bezahlte Pläne",
  intro: "Diese Bedingungen gelten, wenn Sie einen Plan kaufen. Für private Nutzung sind Zeichnen, Teilen und Exportieren kostenlos und brauchen keinen Vertrag.",
  noSeller: "Die Angaben stehen unter /imprint.",
  sections: [
    { title: "Wer verkauft", body: ["{seller}"] },
    { title: "Was Sie kaufen", body: [
      "Mit einem bezahlten Plan können Sie beliebig viele Minis in Ihrer Galerie behalten und ändern, solange der Plan läuft. Ohne Plan können Sie {minis} Minis behalten, jedes {free} ändern und danach noch {locked} ansehen und exportieren; dann wird es gelöscht. Zeichnen, Teilen, 3D-Dateien und das Speichern von Minis als Dateien sind für alle kostenlos. Was Sie mit dem tun dürfen, was Sie hier machen, steht unter „Kommerzielle Nutzung“. Sie brauchen hier ein Konto, einen Browser und eine Internetverbindung.",
    ] },
    { title: "Kommerzielle Nutzung", id: "commercial", body: [
      "Ohne Plan sowie mit dem Monatsabo, dem Jahresabo und dem unbefristeten Plan ist Gridlings für private Nutzung: für Sie selbst, als Geschenk oder für eine Schule, einen Verein oder einen Makerspace. Auch wenn Sie Ihre Modelle auf Seiten wie Printables kostenlos weitergeben, ist das private Nutzung, selbst wenn Sie dafür Punkte bekommen.",
      "Mit dem Jahresabo für kommerzielle Nutzung dürfen Sie außerdem mit dem, was Sie hier machen, Geld verdienen: Drucke und Dateien verkaufen, für Kunden drucken und beides in Ihrem Unternehmen nutzen. Es gilt für Sie oder für ein einzelnes Unternehmen.",
      "Was Sie während der Laufzeit für den Verkauf hergestellt haben, dürfen Sie auch danach noch verkaufen. Um mehr für den Verkauf herzustellen, brauchen Sie es wieder.",
      "Es gibt Ihnen keine Rechte, die anderen gehören, etwa an einer Zeichnung von jemand anderem oder an bekannten Figuren und Marken.",
    ] },
    { title: "Wer kaufen kann", body: [
      "Bezahlte Pläne richten sich an Privatpersonen ab 18 Jahren, die in einem Mitgliedstaat der Europäischen Union wohnen. Das Abo für kommerzielle Nutzung richtet sich auch an Unternehmen dort.",
      "Diese Bedingungen gelten für alle, die kaufen, gleichermaßen, mit dem Widerrufsrecht und allem anderen, was darin steht.",
    ] },
    { title: "Wie der Vertrag zustande kommt", body: [
      "Sie wählen einen Plan und geben Ihr Land und Ihre E-Mail-Adresse ein. Vor der Bestellung zeigt eine Übersicht noch einmal alles, und Sie können es dort korrigieren. Mit „Zahlungspflichtig bestellen“ geben Sie ein verbindliches Angebot ab. Der Vertrag kommt zustande, wenn Ihre Zahlung eingegangen ist und Ihr Plan beginnt, in der Regel innerhalb von Sekunden. Wir bestätigen ihn per E-Mail, zusammen mit diesen Bedingungen und den Angaben zu Ihrer Bestellung. Sie können beides auch auf Ihrer Kontoseite herunterladen. Vertragssprache ist Deutsch.",
    ] },
    { title: "Preise und Zahlung", body: [
      "Die angezeigten Preise sind Gesamtpreise. {noVat} Sie zahlen im Voraus über das Zahlungsformular; ein Abo braucht eine Karte. Die Zahlung wickelt SumUp ab. Das Formular von SumUp nimmt Ihre Kartendaten entgegen; sie erreichen nie unseren Server. Bei einem Abo wird Ihre Karte bei SumUp gespeichert und für jeden neuen Zeitraum belastet.",
      "Der Preis Ihres Abos bleibt wie vereinbart, solange es läuft.",
    ] },
    { title: "Verlängerung", body: [
      "Ein Abo läuft je nach gewähltem Plan einen Monat oder ein Jahr und verlängert sich um dieselbe Zeit, bis es gekündigt wird. Der Preis wird am Tag der Verlängerung abgebucht.",
      "Bevor sich ein Jahr verlängert, erinnern wir Sie {remind} vorher per E-Mail. Nach jeder Abbuchung schicken wir einen Beleg.",
      "Schlägt eine Abbuchung fehl, teilen wir Ihnen das per E-Mail mit und versuchen es {retry} und {last} Tage nach der Fälligkeit erneut. Ihr Plan läuft in dieser Zeit weiter. Schlägt auch der letzte Versuch fehl, endet das Abo. Für diese Zeit schulden Sie nichts, und es fällt keine Gebühr an.",
    ] },
    { title: "Kündigung eines Abos", body: [
      "Sie können jederzeit kündigen, auf Ihrer Kontoseite oder mit „Verträge hier kündigen“ am Ende jeder Seite. Das Abo endet dann mit dem bezahlten Zeitraum. Danach wird nichts mehr abgebucht, und wir lassen Ihre Karte bei SumUp sofort entfernen.",
      "Ab dem zweiten Jahr eines Jahresabos können Sie es auch sofort beenden. Wir erstatten dann den Preis der restlichen Tage.",
      "Das Recht zur Kündigung aus wichtigem Grund bleibt unberührt.",
    ] },
    { title: "Unbefristeter Plan", body: [
      "{lifetime} Sie zahlen einmal, und nichts verlängert sich.",
    ] },
    { title: "Wechsel zu einem anderen Plan", body: [
      "Wenn Sie ein Monats- oder Jahresabo haben und den unbefristeten Plan oder das Abo für kommerzielle Nutzung kaufen, wird der Preis der restlichen Tage des bezahlten Zeitraums von der ersten Zahlung abgezogen, und das bisherige Abo endet. Widerrufen Sie diesen Kauf, erhalten Sie zurück, was Sie dafür bezahlt haben, und Ihr Abo läuft für die restlichen Tage weiter. Es verlängert sich nicht.",
      "Wenn Sie den unbefristeten Plan haben, können Sie das Abo für kommerzielle Nutzung hinzufügen, sobald die {withdraw} Tage für den Widerruf des unbefristeten Plans vorbei sind. Der unbefristete Plan ruht dann und läuft von selbst weiter, wenn dieses Abo endet, aus welchem Grund auch immer.",
    ] },
    { title: "Nach dem Ende Ihres Plans", body: [
      "Wenn ein Abo endet, lassen sich alle Ihre Minis noch {free} ändern. Dann sind sie {locked} schreibgeschützt und werden danach gelöscht. Sie können jederzeit alle als Dateien speichern.",
      "Nach einem Widerruf oder einer zurückgebuchten Zahlung gelten sofort die üblichen kostenlosen Grenzen. Was darüber liegt, ist mindestens {locked} schreibgeschützt, bevor es gelöscht wird.",
    ] },
    { title: "Wenn Sie Ihr Konto löschen", body: ["Ihr Plan endet sofort. Innerhalb von {withdraw} Tagen nach dem Kauf erhalten Sie alles zurück, was Sie dafür bezahlt haben. In einem verlängerten Jahr erhalten Sie den Preis der restlichen Tage zurück. Sonst wird nichts erstattet."] },
    { title: "Wenn Gridlings eingestellt wird", body: ["Wir teilen es Ihnen mindestens 30 Tage vorher per E-Mail mit, damit Sie Ihre Minis speichern können. Wir erstatten den Preis der Tage eines Abos, die bezahlt sind, aber nicht mehr genutzt werden können."] },
    { title: "Ihre Rechte bei Mängeln", body: ["Es gelten uneingeschränkt die gesetzlichen Rechte bei Mängeln digitaler Dienstleistungen."] },
    { title: "Recht und Streitigkeiten", body: ["Es gilt deutsches Recht. Schützt das Recht des Landes, in dem Sie wohnen, Sie als Verbraucherin oder Verbraucher besser, bleibt Ihnen dieser Schutz erhalten. Wir sind weder verpflichtet noch bereit, an Streitbeilegungsverfahren vor einer Verbraucherschlichtungsstelle teilzunehmen."] },
  ],
  withdrawal: [
    { title: "Widerrufsrecht", body: [
      "Sie haben das Recht, binnen {withdraw} Tagen ohne Angabe von Gründen diesen Vertrag zu widerrufen. Die Widerrufsfrist beträgt {withdraw} Tage ab dem Tag des Vertragsabschlusses.",
      "Um Ihr Widerrufsrecht auszuüben, müssen Sie uns mittels einer eindeutigen Erklärung (z. B. per E-Mail oder mit einem Brief) über Ihren Entschluss, diesen Vertrag zu widerrufen, informieren:\n{seller}",
      "Sie können dafür auch „Vertrag hier widerrufen“ am Ende jeder Seite oder Ihre Kontoseite verwenden. Wir bestätigen Ihnen den Eingang dann unverzüglich per E-Mail. Sie können das Muster-Widerrufsformular unten verwenden, das jedoch nicht vorgeschrieben ist.",
      "Zur Wahrung der Widerrufsfrist reicht es aus, dass Sie die Mitteilung über die Ausübung des Widerrufsrechts vor Ablauf der Widerrufsfrist absenden.",
    ] },
    { title: "Folgen des Widerrufs", body: [
      "Wenn Sie diesen Vertrag widerrufen, haben wir Ihnen alle Zahlungen, die wir für diesen Vertrag von Ihnen erhalten haben, unverzüglich und spätestens binnen {withdraw} Tagen ab dem Tag zurückzuzahlen, an dem die Mitteilung über Ihren Widerruf bei uns eingegangen ist. Für diese Rückzahlung verwenden wir dasselbe Zahlungsmittel, das Sie eingesetzt haben; Ihnen werden dafür keine Entgelte berechnet. Für die Zeit, in der Sie den Plan genutzt haben, ziehen wir nichts ab.",
    ] },
    { title: "Muster-Widerrufsformular", body: [
      "Wenn Sie den Vertrag widerrufen wollen, können Sie dieses Formular ausfüllen und zurücksenden.",
      "An:\n{seller}",
      "Hiermit widerrufe ich den von mir abgeschlossenen Vertrag über die Erbringung der folgenden Dienstleistung: bezahlter Plan für Gridlings\nVertragsnummer:\nBestellt am:\nName:\nE-Mail-Adresse:\nDatum:\nUnterschrift (nur bei Mitteilung auf Papier):",
    ] },
  ],
}
