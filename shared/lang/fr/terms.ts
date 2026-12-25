import type { TermsTexts } from "../en/terms.ts"

// Drafts, for the owner of the site to have checked. The withdrawal notice follows the model of the EU (Directive 2011/83, Annex I).
export const fr: TermsTexts = {
  title: "Conditions des formules payantes",
  intro: "Ces conditions s’appliquent si vous achetez une formule. Pour un usage privé, dessiner, partager et exporter sont gratuits et ne nécessitent aucun contrat.",
  noSeller: "Les coordonnées figurent sur /imprint.",
  sections: [
    { title: "Qui vend", body: ["{seller}"] },
    { title: "Ce que vous achetez", body: [
      "Avec une formule payante, vous pouvez garder autant de minis que vous le souhaitez dans votre galerie et les modifier aussi longtemps que la formule est active. Sans formule, vous pouvez garder {minis} minis, modifier chacune pendant {free}, puis la regarder et l’exporter pendant encore {locked} ; elle est ensuite supprimée. Dessiner, partager, obtenir des fichiers 3D et enregistrer les minis dans des fichiers est gratuit pour tout le monde. Ce que vous pouvez faire de vos créations est indiqué sous « Usage commercial ». Il vous faut un compte ici, un navigateur et une connexion internet.",
    ] },
    { title: "Usage commercial", id: "commercial", body: [
      "Sans formule, ainsi qu’avec l’abonnement mensuel, l’abonnement annuel et la formule à vie, Gridlings est réservé à un usage privé : pour vous-même, pour faire un cadeau, ou pour une école, une association ou un makerspace. Donner vos modèles gratuitement sur des sites comme Printables est aussi un usage privé, même si vous recevez des points pour cela.",
      "L’abonnement annuel pour usage commercial vous permet en plus de gagner de l’argent avec ce que vous créez ici : vendre des impressions et des fichiers, imprimer pour des clients et les utiliser dans votre entreprise. Il vaut pour vous, ou pour une seule entreprise.",
      "Ce que vous avez fabriqué pour la vente pendant sa durée, vous pouvez encore le vendre une fois qu’il a pris fin. Pour en fabriquer davantage pour la vente, il vous le faut de nouveau.",
      "Il ne vous donne aucun droit appartenant à d’autres, par exemple sur le dessin d’une autre personne ou sur des personnages et des marques connus.",
    ] },
    { title: "Qui peut acheter", body: [
      "Les formules payantes s’adressent aux particuliers de 18 ans ou plus qui résident dans un État membre de l’Union européenne. L’abonnement pour usage commercial s’adresse aussi aux entreprises qui y sont établies.",
      "Ces conditions sont les mêmes pour toutes les personnes qui achètent, y compris le droit de rétractation et tout le reste.",
    ] },
    { title: "Conclusion du contrat", body: [
      "Vous choisissez une formule et saisissez votre pays et votre adresse e-mail. Un récapitulatif affiche encore une fois toutes les données avant la commande, et vous pouvez les y corriger. En cliquant sur « Commander avec obligation de paiement », vous faites une offre ferme. Le contrat est conclu lorsque votre paiement est arrivé et que votre formule commence, en général en quelques secondes. Nous le confirmons par e-mail, avec les présentes conditions et le détail de votre commande. Vous pouvez aussi les télécharger sur la page de votre compte. Le contrat est conclu en français.",
    ] },
    { title: "Prix et paiement", body: [
      "Les prix affichés sont des prix totaux. {noVat} Vous payez d’avance, dans le formulaire de paiement ; un abonnement nécessite une carte. Le paiement est traité par SumUp, dont le formulaire recueille les données de votre carte ; elles ne parviennent jamais à notre serveur. Pour un abonnement, votre carte est enregistrée chez SumUp et débitée pour chaque nouvelle période.",
      "Le prix de votre abonnement reste celui convenu aussi longtemps qu’il est en cours.",
    ] },
    { title: "Renouvellement", body: [
      "Un abonnement dure un mois ou un an, selon la formule choisie, et se renouvelle pour la même durée jusqu’à sa résiliation. Le prix est débité le jour du renouvellement.",
      "Avant le renouvellement d’une année, nous vous le rappelons par e-mail {remind} à l’avance. Après chaque débit, nous envoyons un reçu.",
      "Si un débit échoue, nous vous en informons par e-mail et réessayons {retry} et {last} jours après l’échéance. Votre formule continue pendant ce temps. Si le dernier essai échoue aussi, l’abonnement prend fin. Vous ne devez rien pour cette période, et il n’y a pas de frais.",
    ] },
    { title: "Résiliation d’un abonnement", body: [
      "Vous pouvez résilier à tout moment, sur la page de votre compte ou avec « Résilier un contrat ici » en bas de chaque page. L’abonnement prend alors fin avec la période payée. Plus rien n’est débité ensuite, et nous faisons aussitôt supprimer votre carte chez SumUp.",
      "À partir de la deuxième année d’un abonnement annuel, vous pouvez aussi y mettre fin immédiatement. Nous remboursons alors le prix des jours restants.",
      "Le droit de résilier le contrat pour motif grave n’est pas affecté.",
    ] },
    { title: "Formule à vie", body: [
      "{lifetime} Vous payez une seule fois, et rien ne se renouvelle.",
    ] },
    { title: "Passer à une autre formule", body: [
      "Si vous avez un abonnement mensuel ou annuel et achetez la formule à vie ou l’abonnement pour usage commercial, le prix des jours restants de la période payée est déduit du premier paiement, et l’abonnement en cours prend fin. Si vous vous rétractez de cet achat, nous vous remboursons ce que vous avez payé pour lui, et votre abonnement reprend pour les jours qui restaient. Il ne se renouvelle pas.",
      "Si vous avez la formule à vie, vous pouvez ajouter l’abonnement pour usage commercial une fois passés les {withdraw} jours pour vous rétracter de la formule à vie. Celle-ci est alors en attente, et reprend d’elle-même quand cet abonnement prend fin, quelle qu’en soit la raison.",
    ] },
    { title: "Après la fin de votre formule", body: [
      "Lorsqu’un abonnement prend fin, toutes vos minis restent modifiables pendant encore {free}. Elles passent alors en lecture seule pendant {locked}, puis sont supprimées. Vous pouvez à tout moment les enregistrer toutes dans des fichiers.",
      "Après une rétractation ou un paiement contesté auprès de la banque, les limites gratuites habituelles s’appliquent aussitôt. Ce qui les dépasse reste en lecture seule pendant au moins {locked} avant d’être supprimé.",
    ] },
    { title: "Si vous supprimez votre compte", body: ["Votre formule prend fin aussitôt. Dans les {withdraw} jours suivant l’achat, vous récupérez tout ce que vous avez payé pour elle. Dans une année renouvelée, vous récupérez le prix des jours restants. Sinon, rien n’est remboursé."] },
    { title: "Si Gridlings est arrêté", body: ["Nous vous en informons par e-mail au moins 30 jours à l’avance, afin que vous puissiez enregistrer vos minis. Nous remboursons le prix des jours d’abonnement payés qui ne peuvent plus être utilisés."] },
    { title: "Vos droits en cas de défaut", body: ["Les droits que la loi vous accorde lorsqu’un service numérique présente des défauts s’appliquent pleinement."] },
    { title: "Droit applicable et litiges", body: ["Le droit allemand s’applique. Si le droit du pays où vous résidez vous protège mieux en tant que consommateur, vous conservez cette protection. Nous ne sommes ni tenus ni disposés à participer à une procédure de règlement des litiges devant un organisme de médiation de la consommation."] },
  ],
  withdrawal: [
    { title: "Droit de rétractation", body: [
      "Vous avez le droit de vous rétracter du présent contrat sans donner de motif dans un délai de {withdraw} jours. Le délai de rétractation expire {withdraw} jours après le jour de la conclusion du contrat.",
      "Pour exercer le droit de rétractation, vous devez nous notifier votre décision de rétractation du présent contrat au moyen d’une déclaration dénuée d’ambiguïté (par exemple, e-mail ou lettre envoyée par la poste) :\n{seller}",
      "Vous pouvez aussi utiliser « Renoncer au contrat ici » en bas de chaque page, ou la page de votre compte. Nous vous envoyons alors sans délai un accusé de réception par e-mail. Vous pouvez utiliser le modèle de formulaire ci-dessous, mais ce n’est pas obligatoire.",
      "Pour que le délai de rétractation soit respecté, il suffit que vous transmettiez votre communication relative à l’exercice du droit de rétractation avant l’expiration du délai de rétractation.",
    ] },
    { title: "Effets de la rétractation", body: [
      "En cas de rétractation de votre part du présent contrat, nous vous rembourserons tous les paiements reçus de vous pour ce contrat, sans retard excessif et, en tout état de cause, au plus tard {withdraw} jours à compter du jour où nous sommes informés de votre décision. Nous procéderons au remboursement en utilisant le même moyen de paiement que celui que vous aurez utilisé ; ce remboursement n’occasionnera pas de frais pour vous. Nous ne déduisons rien pour la période pendant laquelle vous avez utilisé la formule.",
    ] },
    { title: "Modèle de formulaire de rétractation", body: [
      "Si vous souhaitez vous rétracter du contrat, vous pouvez compléter et renvoyer le présent formulaire.",
      "À l’attention de :\n{seller}",
      "Je vous notifie par la présente ma rétractation du contrat portant sur la prestation de service suivante : formule payante pour Gridlings\nNuméro de contrat :\nCommandé le :\nNom :\nAdresse e-mail :\nDate :\nSignature (uniquement en cas de notification sur papier) :",
    ] },
  ],
}
