import type { LegalTexts } from "../en/legal.ts"

// Borrador, véase ../en/legal.ts. Aquí se trata de usted.
export const es: LegalTexts = {
  noOperator: "Todavía no se han indicado los datos del responsable de este sitio.",
  notLoaded: "No se han podido cargar los datos. Compruebe su conexión y vuelva a cargar la página.",
  noPage: "No se ha podido cargar esta página. Compruebe su conexión y vuelva a cargarla.",
  runs: "Quién gestiona este sitio",

  first: "Gridlings necesita saber muy poco de usted. Puede dibujar, compartir y exportar sin cuenta. No hay publicidad, ni seguimiento, ni análisis de las visitas.",
  responsible: "Responsable del tratamiento",

  visit: "Cuando visita el sitio",
  visitAddress: "Su navegador envía su dirección de internet con cada solicitud. El servidor la utiliza para responderle y para limitar lo que puede hacer una misma dirección, de modo que nadie pueda sobrecargar el sitio. Se guarda solo en la memoria del servidor, no se escribe en ningún archivo y desaparece, como muy tarde, cuando el servidor se reinicia.",
  visitCloudflare: "Las solicitudes pasan por Cloudflare, Inc., que protege el sitio contra ataques. Cloudflare ve su dirección y lo que usted envía y recibe, posiblemente también en EE. UU.",
  visitBasis: "Base jurídica: nuestro interés legítimo en un sitio que funcione y sea seguro (art. 6.1.f del RGPD).",

  draw: "Lo que dibuja",
  drawStored: "El servidor guarda cada mini: el dibujo, su nombre, sus colores y sus ajustes de impresión, y un historial de los últimos cambios. Cada cambio incluye su hora, el nombre que usted se ha puesto («{author}» si empezó la mini y no eligió ninguno; «{guest}» en las más antiguas) y un código que le representa solo en esa mini, para que pueda deshacer sus propios cambios. El código se calcula a partir de un secreto que está en su navegador y que el servidor no guarda. Lo mismo se aplica a los nombres que se ponen los agentes.",
  drawVersions: "Mientras se dibuja, el servidor conserva también versiones anteriores del dibujo, sin nombres: como máximo una cada 15 minutos, y menos cuanto más antiguas son, durante aproximadamente un año como mucho. Desaparecen con la mini.",
  drawLinks: "Todas las personas que tienen el enlace para dibujar de una mini pueden ver todo esto y dibujar en ella. Con el enlace para mirar solo se ven el dibujo, su nombre, sus colores, sus ajustes de impresión y cuántas personas hay, pero no los nombres ni el historial. Si abre una mini en un laminador desde aquí, el laminador obtiene el archivo de impresión mediante un enlace temporal. Durante 10 minutos, quien tenga ese enlace puede obtener el archivo de impresión, con el dibujo tal como esté en ese momento. El laminador puede guardar el enlace en el registro que tiene en el ordenador de usted. No escriba nada privado en una mini ni en su nombre.",
  drawNames: "Para abrir una mini con un enlace compartido hay que escribir antes un nombre. Lo elige usted, no tiene que ser el verdadero y nadie lo comprueba. Si puede dibujar, lo ven todas las personas que tienen el enlace para dibujar, y se guarda con sus cambios. Si solo mira, lo ve únicamente la persona de quien es la mini, y solo mientras usted tiene la página abierta: el servidor lo mantiene en su memoria y no lo guarda. La mini es de la persona que la empezó o de la que la tiene en su galería.",
  drawBasis: "Base jurídica: necesitamos estos datos para prestar lo que usted solicita (art. 6.1.b del RGPD). En cuanto a que la persona de quien es la mini vea los nombres de quienes miran: nuestro interés legítimo y el suyo en saber con quién se comparte (art. 6.1.f del RGPD).",

  browser: "En su navegador",
  browserKeeps: "Su navegador guarda en su dispositivo:",
  browserList: [
    "el nombre que ha elegido y el secreto que permite reconocerle en una mini",
    "el idioma y la impresora que ha elegido",
    "una lista de las minis que ha abierto recientemente, con sus enlaces",
    "una copia de cada una de esas minis, para que pueda verla sin conexión",
    "la propia aplicación: sus páginas, imágenes y programas, para que se abra sin conexión",
  ],
  browserSecret: "para las minis que ha empezado, un secreto que lo demuestra y le permite conservarlas",
  withoutSecret: "para las minis que ha empezado, un secreto que lo demuestra",
  browserCopies: "Una copia contiene el dibujo con su nombre, sus colores y sus ajustes de impresión, el enlace con el que lo abrió, la hora de la copia y, si se conoce, cuándo se eliminará la mini. No contiene nombres de personas ni historial. Se elimina en cuanto la mini deja de estar entre las 12 últimas abiertas, o cuando su navegador sabe por el servidor que la mini se ha eliminado o que su enlace se ha sustituido. Su navegador solo puede saberlo con conexión. Hasta entonces, una copia puede seguir ahí aunque la mini ya se haya eliminado.",
  browserAuthor: "Para una mini que ha empezado, el servidor guarda una forma cifrada irreversible de ese secreto, para reconocerle como su autor o autora. El secreto no se puede deducir de ella.",
  browserDelete: "Todo lo demás de esta lista permanece en su dispositivo hasta que borre los datos del sitio en su navegador. Está ahí porque lo necesitan las funciones que usted utiliza.",
  browserSession: "Mientras la pestaña está abierta, el navegador recuerda también qué mini quiere conservar mientras inicia sesión, qué tiene que decirle la página siguiente y en qué idioma llegó al sitio. Esto se elimina al cerrar la pestaña.",
  browserDraft: "Si cambia de idioma en medio de un formulario sobre un plan, el navegador recuerda lo que haya escrito en él hasta que la página se abra de nuevo. Nunca incluye datos de la tarjeta.",
  withoutSession: "Mientras la pestaña está abierta, el navegador recuerda también qué tiene que decirle la página siguiente y en qué idioma llegó al sitio. Esto se elimina al cerrar la pestaña.",
  browserCookies: "Solo se utilizan cookies para tres cosas: si elige un idioma o instala la aplicación, una que contiene únicamente ese idioma, durante un año; si inicia sesión, una para ir a GitHub y volver, durante diez minutos, y otra que mantiene su sesión iniciada hasta 30 días. Ninguna se utiliza para nada más.",
  withoutCookies: "Solo se utiliza una cookie si elige un idioma o instala la aplicación. Contiene únicamente ese idioma, dura un año y no se utiliza para nada más.",

  account: "Si inicia sesión",
  accountGitHub: "La sesión se inicia con GitHub. GitHub (GitHub, Inc., EE. UU.) sabe entonces que usted inicia sesión aquí; allí se aplica su propia declaración de privacidad. GitHub nos indica quién es usted, y nosotros conservamos únicamente el número de su cuenta de GitHub. No guardamos su nombre, su nombre de usuario, su correo electrónico, su foto ni el token de acceso de GitHub.",
  accountGitHubShop: "Solo guardamos un correo electrónico si contrata un plan: el que indique allí.",
  accountStores: "Guardamos:",
  accountList: ["un identificador de cuenta aleatorio y el número de su cuenta de GitHub", "cuándo se creó la cuenta y qué límites se le aplican", "qué minis son suyas y desde cuándo", "por cada inicio de sesión, una forma cifrada irreversible de la cookie y cuándo caduca"],
  accountOthers: "A nadie más se le muestra qué minis son suyas. Quienes están en un dibujo solo ven que alguien lo conserva.",
  accountBasis: "Base jurídica: necesitamos estos datos para prestarle el servicio de cuenta (art. 6.1.b del RGPD).",

  plan: "Si compra un plan",
  planList: [
    "el país y el correo electrónico que indique",
    "su contrato: su número, el plan, el precio, el idioma, cuándo empezó y cuándo termina, y lo que se le envió para confirmarlo",
    "sus pagos y reembolsos: importe, fecha, resultado y los números que les dio SumUp",
    "en una suscripción, un código con el que SumUp puede volver a cobrar en su tarjeta guardada. No le sirve a nadie más",
  ],
  planPays: "El pago lo gestiona SumUp, una empresa de pagos de la UE. Su formulario se carga únicamente en la página en la que usted paga, y los datos de su tarjeta van de allí directamente a SumUp, nunca a nuestro servidor. SumUp conoce entonces su dirección de internet y los datos de su tarjeta y, por nuestra parte, el importe, el número de contrato y, en una suscripción, un número de cliente aleatorio. SumUp puede utilizar cookies en su formulario y es responsable de ello: se aplica su propia declaración de privacidad. Cuando una suscripción termina o se cancela, hacemos que SumUp elimine la tarjeta guardada.",
  planMails: "Solo le escribimos sobre su plan: confirmaciones, recibos, recordatorios y respuestas. Un servicio de correo entrega estos mensajes por encargo nuestro y ve su dirección y el contenido. Hasta que acepta un mensaje, este espera en nuestro servidor, 30 días como máximo. No contienen publicidad.",
  planCopies: "Para nuestra contabilidad, también se guarda una copia de cada pago y de cada reembolso en un programa de contabilidad que gestionamos nosotros mismos: la fecha, el importe, el plan y el periodo, el país, el número de contrato y el número que SumUp dio al pago. Su correo electrónico y su cuenta no forman parte de ella.",
  planForms: "Si utiliza los formularios para cancelar o desistir, usamos lo que indique para responderle. Confirmamos la recepción a la dirección que nos dé. Si no se puede tramitar automáticamente o ha indicado un motivo, se envía también por correo al responsable de este sitio.",
  planBasis: "Base jurídica: el contrato con usted (art. 6.1.b del RGPD) y nuestras obligaciones de llevar la contabilidad y de deshacer un contrato en un plazo de {withdraw} días (art. 6.1.c del RGPD).",

  time: "Cuánto tiempo se conserva todo",
  timeList: [
    "Una mini que nadie conserva se elimina {hours} después de su último cambio, con su historial y sus versiones anteriores.",
    "Una mini de una cuenta se puede cambiar durante {free}, después es de solo lectura durante {locked} y a continuación se elimina con su historial y sus versiones anteriores. Una cuenta puede tener otros límites.",
    "Recordamos durante 90 días que una mini se eliminó: solo los códigos de sus enlaces, el motivo y la hora, para que sus enlaces puedan indicarlo.",
    "Su cuenta permanece hasta que usted la elimine. Puede hacerlo en la página de la cuenta. Con ello se eliminan a la vez la cuenta, el número de su cuenta de GitHub, todas las sesiones y todas sus minis.",
    "Se hacen copias de seguridad para evitar la pérdida de datos. Lo que se ha eliminado permanece en ellas hasta {backup}.",
  ],
  timePlan: [
    "Un pedido que nunca se paga se elimina 30 días después de cerrarse, con el país y el correo electrónico.",
    "Lo que la ley nos obliga a conservar sobre una compra permanece {keep} años después del final del año en que terminó el contrato, aunque elimine su cuenta: número de contrato, plan, país, idioma, precios, pagos y reembolsos con sus fechas y números. Su correo electrónico, la confirmación y el vínculo con su cuenta se eliminan con la cuenta.",
  ],
  timeCopies: "Las copias de los pagos y reembolsos en nuestra contabilidad permanecen tanto tiempo como lo que debemos conservar sobre la compra.",
  withoutTime: "Las minis permanecen hasta que el responsable de este sitio las elimina. Se hacen copias de seguridad para evitar la pérdida de datos y se conservan hasta {backup}.",

  others: "Quién más trata los datos",
  othersWho: "Las empresas que proporcionan el servidor y el almacenamiento de las copias de seguridad tratan los datos por encargo nuestro. No los vendemos ni los cedemos a nadie más.",
  othersWhoShop: "Las empresas que proporcionan el servidor y el almacenamiento de las copias de seguridad y que entregan nuestros correos tratan los datos por encargo nuestro. SumUp recibe lo necesario para un pago, como se describe arriba. Aparte de eso, no los vendemos ni los cedemos a nadie más.",

  rights: "Sus derechos",
  rightsList: "Puede solicitar una copia de sus datos, pedir que se corrijan o se borren, pedir que se limite su uso, recibirlos en un formato habitual y oponerse a su uso cuando se base en nuestro interés legítimo. Escriba al contacto indicado arriba y mencione su identificador de cuenta, porque no podemos encontrarle por su nombre. Puede guardar usted cada mini en un archivo en cualquier momento.",
  withoutRights: "Puede solicitar una copia de sus datos, pedir que se corrijan o se borren, pedir que se limite su uso, recibirlos en un formato habitual y oponerse a su uso cuando se base en nuestro interés legítimo. Escriba al contacto indicado arriba. Puede guardar usted cada mini en un archivo en cualquier momento.",
  rightsComplain: "También puede presentar una reclamación ante una autoridad de protección de datos, por ejemplo la de su lugar de residencia.",
}
