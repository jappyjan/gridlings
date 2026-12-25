import type { LegalTexts } from "../en/legal.ts"

// Projet de texte, voir ../en/legal.ts. Ici, on vouvoie.
export const fr: LegalTexts = {
  noOperator: "Les coordonnées de l’exploitant de ce site n’ont pas encore été renseignées.",
  notLoaded: "Les coordonnées n’ont pas pu être chargées. Vérifiez votre connexion et rechargez la page.",
  noPage: "Cette page n’a pas pu être chargée. Vérifiez votre connexion et rechargez-la.",
  runs: "Qui exploite ce site",

  first: "Gridlings a besoin de très peu d’informations sur vous. Vous pouvez dessiner, partager et exporter sans compte. Il n’y a ni publicité, ni pistage, ni analyse des visites.",
  responsible: "Responsable du traitement",

  visit: "Lorsque vous visitez le site",
  visitAddress: "Votre navigateur transmet son adresse internet à chaque requête. Le serveur l’utilise pour vous répondre et pour limiter ce qu’une même adresse peut faire, afin que personne ne puisse surcharger le site. Elle est conservée uniquement dans la mémoire vive du serveur, n’est écrite dans aucun fichier et disparaît au plus tard au redémarrage du serveur.",
  visitCloudflare: "Les requêtes passent par Cloudflare, Inc., qui protège le site contre les attaques. Cloudflare voit votre adresse ainsi que ce que vous envoyez et recevez, éventuellement aussi aux États-Unis.",
  visitBasis: "Base légale : notre intérêt légitime à disposer d’un site qui fonctionne et qui est sûr (art. 6, par. 1, point f) du RGPD).",

  draw: "Ce que vous dessinez",
  drawStored: "Le serveur enregistre chaque mini : le dessin, son nom, ses couleurs et ses réglages d’impression, ainsi qu’un historique des dernières modifications. Chaque modification est associée à son heure, au nom que vous vous êtes donné (« {author} » si vous avez commencé la mini sans choisir de nom ; « {guest} » dans les plus anciennes) et à un code qui vous représente dans cette seule mini, afin que vous puissiez annuler vos propres modifications. Ce code est calculé à partir d’un secret présent dans votre navigateur, que le serveur n’enregistre pas. Il en va de même pour les noms que les agents se donnent.",
  drawVersions: "Pendant que l’on dessine, le serveur conserve aussi des versions antérieures du dessin, sans noms : une toutes les 15 minutes au plus, et d’autant moins qu’elles sont anciennes, pendant un an environ au maximum. Elles disparaissent avec la mini.",
  drawLinks: "Toute personne qui possède le lien de dessin d’une mini peut voir tout cela et y dessiner. Avec le seul lien de visite, on voit le dessin, son nom, ses couleurs, ses réglages d’impression et le nombre de personnes présentes, mais ni les noms ni l’historique. Si vous ouvrez une mini dans un slicer à partir d’ici, le slicer récupère le fichier d’impression au moyen d’un lien temporaire. Pendant 10 minutes, toute personne qui possède ce lien peut obtenir le fichier d’impression, avec le dessin tel qu’il est à ce moment-là. Le slicer peut conserver le lien dans son journal sur votre ordinateur. N’écrivez rien de privé dans une mini ou dans votre nom.",
  drawNames: "Pour ouvrir une mini à partir d’un lien partagé, il faut d’abord saisir un nom. Vous le choisissez librement, il n’a pas à être votre vrai nom, et personne ne le vérifie. Si vous pouvez dessiner, toutes les personnes qui ont le lien de dessin le voient, et il est enregistré avec vos modifications. Si vous ne faites que regarder, seule la personne à l’origine de la mini le voit, et uniquement tant que la page est ouverte chez vous : le serveur le garde en mémoire vive et ne l’enregistre pas. La personne à l’origine de la mini est celle qui l’a commencée ou celle qui l’a dans sa galerie.",
  drawBasis: "Base légale : ces données sont nécessaires pour fournir ce que vous demandez (art. 6, par. 1, point b) du RGPD). Pour l’affichage des noms des personnes qui regardent : notre intérêt légitime et celui de la personne à l’origine de la mini à savoir avec qui elle est partagée (art. 6, par. 1, point f) du RGPD).",

  browser: "Dans votre navigateur",
  browserKeeps: "Votre navigateur conserve sur votre appareil :",
  browserList: [
    "le nom que vous avez choisi et le secret qui permet de vous reconnaître dans une mini",
    "la langue et l’imprimante que vous avez choisies",
    "une liste des minis que vous avez ouvertes récemment, avec leurs liens",
    "une copie de chacune de ces minis, pour que vous puissiez la regarder sans connexion",
    "l’application elle-même : ses pages, ses images et ses programmes, pour qu’elle s’ouvre sans connexion",
  ],
  browserSecret: "pour les minis que vous avez commencées, un secret qui le montre et vous permet de les conserver",
  withoutSecret: "pour les minis que vous avez commencées, un secret qui le montre",
  browserCopies: "Une copie contient le dessin avec son nom, ses couleurs et ses réglages d’impression, le lien avec lequel vous l’avez ouvert, l’heure de la copie et, si elle est connue, la date de suppression de la mini. Elle ne contient ni noms de personnes ni historique. Elle est effacée dès que la mini ne fait plus partie des 12 dernières ouvertes, ou dès que votre navigateur apprend du serveur que la mini a été supprimée ou que son lien a été remplacé. Votre navigateur ne peut l’apprendre qu’avec une connexion. D’ici là, une copie peut encore exister alors que la mini a déjà été supprimée.",
  browserAuthor: "Pour une mini que vous avez commencée, le serveur conserve une forme brouillée de ce secret, afin de vous reconnaître comme son auteur ou autrice. Le secret ne peut pas en être déduit.",
  browserDelete: "Tous les autres éléments de cette liste restent sur votre appareil jusqu’à ce que vous effaciez les données du site dans votre navigateur. Ces données s’y trouvent parce que les fonctions que vous utilisez en ont besoin.",
  browserSession: "Tant que l’onglet est ouvert, le navigateur retient aussi quelle mini vous souhaitez conserver pendant que vous vous connectez, ce que la page suivante doit vous indiquer et la langue dans laquelle vous avez ouvert le site. Ces informations disparaissent à la fermeture de l’onglet.",
  browserDraft: "Si vous changez de langue au milieu d’un formulaire concernant une formule, le navigateur retient ce que vous y avez saisi jusqu’à ce que la page soit de nouveau ouverte. Les données de carte n’en font jamais partie.",
  withoutSession: "Tant que l’onglet est ouvert, le navigateur retient aussi ce que la page suivante doit vous indiquer et la langue dans laquelle vous avez ouvert le site. Ces informations disparaissent à la fermeture de l’onglet.",
  browserCookies: "Des cookies ne sont déposés que dans trois cas : si vous choisissez une langue ou installez l’application, un cookie qui ne contient que cette langue, pendant un an ; si vous vous connectez, un cookie pour l’aller-retour vers GitHub, pendant dix minutes, et un autre qui maintient votre connexion pendant 30 jours au plus. Aucun ne sert à autre chose.",
  withoutCookies: "Un cookie n’est déposé que si vous choisissez une langue ou installez l’application. Il ne contient que cette langue, reste un an et ne sert à rien d’autre.",

  account: "Si vous vous connectez",
  accountGitHub: "Vous vous connectez avec GitHub. GitHub (GitHub, Inc., États-Unis) apprend que vous vous connectez ici ; sa propre déclaration de confidentialité s’y applique. GitHub nous indique qui vous êtes, et nous ne conservons que le numéro de votre compte GitHub. Nous n’enregistrons ni votre nom, ni votre nom d’utilisateur, ni votre adresse e-mail, ni votre photo, ni le jeton d’accès de GitHub.",
  accountGitHubShop: "Nous n’enregistrons une adresse e-mail que si vous commandez une formule : celle que vous y saisissez.",
  accountStores: "Nous enregistrons :",
  accountList: ["un identifiant de compte aléatoire et le numéro de votre compte GitHub", "la date de création du compte et les limites qui s’y appliquent", "quelles minis sont à vous et depuis quand", "pour chaque connexion, une forme brouillée du cookie et sa date d’expiration"],
  accountOthers: "Personne d’autre ne voit quelles minis sont à vous. Les personnes présentes dans un dessin voient seulement que quelqu’un le conserve.",
  accountBasis: "Base légale : ces données sont nécessaires pour fournir votre compte (art. 6, par. 1, point b) du RGPD).",

  plan: "Si vous achetez une formule",
  planList: [
    "le pays et l’adresse e-mail que vous saisissez",
    "votre contrat : son numéro, la formule, le prix, la langue, ses dates de début et de fin, et ce qui vous a été envoyé pour le confirmer",
    "vos paiements et remboursements : montant, date, résultat et numéros attribués par SumUp",
    "pour un abonnement, un code avec lequel SumUp peut débiter à nouveau votre carte enregistrée. Il n’est d’aucune utilité pour qui que ce soit d’autre",
  ],
  planPays: "Le paiement est traité par SumUp, une société de paiement établie dans l’UE. Son formulaire n’est chargé que sur la page où vous payez, et les données de votre carte vont de là directement à SumUp, jamais à notre serveur. SumUp obtient alors votre adresse internet et les données de votre carte, et de notre part le montant, le numéro du contrat et, pour un abonnement, un numéro de client aléatoire. SumUp peut déposer des cookies dans son formulaire et en est seul responsable : sa propre déclaration de confidentialité s’applique. Lorsqu’un abonnement prend fin ou est résilié, nous faisons supprimer la carte enregistrée chez SumUp.",
  planMails: "Nous vous écrivons uniquement au sujet de votre formule : confirmations, reçus, rappels et réponses. Un service de messagerie achemine ces e-mails pour nous et voit votre adresse et leur contenu. Tant qu’il n’a pas pris un e-mail en charge, celui-ci attend sur notre serveur, pendant 30 jours au plus. Ils ne contiennent aucune publicité.",
  planCopies: "Pour notre comptabilité, une copie de chaque paiement et de chaque remboursement est aussi conservée dans un logiciel de comptabilité que nous exploitons nous-mêmes : la date, le montant, la formule et la période, le pays, le numéro du contrat et le numéro que SumUp a attribué au paiement. Votre adresse e-mail et votre compte n’en font pas partie.",
  planForms: "Si vous utilisez les formulaires de résiliation ou de rétractation, nous utilisons vos indications pour vous répondre. Nous confirmons la réception à l’adresse que vous donnez. Si votre demande ne peut pas être exécutée automatiquement, ou si vous avez donné un motif, elle est aussi envoyée par e-mail à l’exploitant de ce site.",
  planBasis: "Base légale : le contrat conclu avec vous (art. 6, par. 1, point b) du RGPD) et nos obligations de tenir une comptabilité et d’accepter la rétractation d’un contrat dans un délai de {withdraw} jours (art. 6, par. 1, point c) du RGPD).",

  time: "Durées de conservation",
  timeList: [
    "Une mini que personne ne conserve est supprimée {hours} après sa dernière modification, avec son historique et ses versions antérieures.",
    "Une mini dans un compte peut être modifiée pendant {free}, est ensuite en lecture seule pendant {locked}, puis est supprimée avec son historique et ses versions antérieures. D’autres limites peuvent s’appliquer à un compte.",
    "Nous retenons pendant 90 jours qu’une mini a été supprimée : uniquement les codes de ses liens, la raison et l’heure, afin que ses liens puissent l’indiquer.",
    "Votre compte existe jusqu’à ce que vous le supprimiez. Vous pouvez le faire vous-même sur la page du compte. Cela efface en une fois le compte, le numéro de votre compte GitHub, toutes les connexions et toutes vos minis.",
    "Des sauvegardes sont effectuées pour éviter les pertes de données. Ce qui a été supprimé y reste pendant {backup} au plus.",
  ],
  timePlan: [
    "Une commande jamais payée est supprimée 30 jours après sa clôture, avec le pays et l’adresse e-mail.",
    "Ce que la loi nous oblige à conserver au sujet d’un achat reste {keep} ans après la fin de l’année au cours de laquelle le contrat a pris fin, même si vous supprimez votre compte : numéro du contrat, formule, pays, langue, prix, paiements et remboursements avec leurs dates et numéros. Votre adresse e-mail, la confirmation et le lien avec votre compte sont supprimés avec le compte.",
  ],
  timeCopies: "Les copies des paiements et des remboursements dans notre comptabilité restent aussi longtemps que ce que nous devons conserver au sujet de l’achat.",
  withoutTime: "Les minis restent jusqu’à ce que l’exploitant de ce site les supprime. Des sauvegardes sont effectuées pour éviter les pertes de données et sont conservées pendant {backup} au plus.",

  others: "Qui d’autre traite les données",
  othersWho: "Les entreprises qui fournissent le serveur et le stockage des sauvegardes traitent les données pour notre compte. Nous ne les vendons pas et ne les transmettons à personne d’autre.",
  othersWhoShop: "Les entreprises qui fournissent le serveur et le stockage des sauvegardes et qui acheminent nos e-mails traitent les données pour notre compte. SumUp reçoit ce qui est nécessaire à un paiement, comme décrit plus haut. À part cela, nous ne les vendons pas et ne les transmettons à personne d’autre.",

  rights: "Vos droits",
  rightsList: "Vous pouvez demander une copie de vos données, les faire rectifier ou effacer, faire limiter leur utilisation, les recevoir dans un format courant et vous opposer à leur utilisation lorsqu’elle repose sur notre intérêt légitime. Écrivez au contact ci-dessus en indiquant votre identifiant de compte, car nous ne pouvons pas vous retrouver par votre nom. Vous pouvez à tout moment enregistrer vous-même chaque mini dans un fichier.",
  withoutRights: "Vous pouvez demander une copie de vos données, les faire rectifier ou effacer, faire limiter leur utilisation, les recevoir dans un format courant et vous opposer à leur utilisation lorsqu’elle repose sur notre intérêt légitime. Écrivez au contact ci-dessus. Vous pouvez à tout moment enregistrer vous-même chaque mini dans un fichier.",
  rightsComplain: "Vous pouvez aussi introduire une réclamation auprès d’une autorité de protection des données, par exemple celle de votre lieu de résidence.",
}
