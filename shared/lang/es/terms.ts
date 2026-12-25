import type { TermsTexts } from "../en/terms.ts"

// Drafts, for the owner of the site to have checked. The withdrawal notice follows the model of the EU (Directive 2011/83, Annex I).
export const es: TermsTexts = {
  title: "Condiciones de los planes de pago",
  intro: "Estas condiciones se aplican si compra un plan. Para uso privado, dibujar, compartir y exportar es gratis y no requiere ningún contrato.",
  noSeller: "Los datos están en /imprint.",
  sections: [
    { title: "Quién vende", body: ["{seller}"] },
    { title: "Qué compra", body: [
      "Con un plan de pago puede quedarse con todas las minis que quiera en su galería y cambiarlas mientras el plan esté activo. Sin él, puede quedarse con {minis} minis, cambiar cada una durante {free}, y mirarla y exportarla durante {locked} más; después se elimina. Dibujar, compartir, los archivos 3D y guardar minis como archivos es gratis para todo el mundo. Lo que puede hacer con sus creaciones está en «Uso comercial». Necesita una cuenta aquí, un navegador y una conexión a internet.",
    ] },
    { title: "Uso comercial", id: "commercial", body: [
      "Sin plan, y con la suscripción mensual, la suscripción anual y el plan de por vida, Gridlings es para uso privado: para usted, para regalar o para una escuela, una asociación o un makerspace. Compartir gratis sus modelos en sitios como Printables también es uso privado, aunque reciba puntos por ello.",
      "La suscripción anual para uso comercial le permite además ganar dinero con lo que hace aquí: vender impresiones y archivos, imprimir para clientes y usarlos en su negocio. Es para usted o para un solo negocio.",
      "Lo que haya hecho para vender mientras estaba activa puede seguir vendiéndolo cuando haya terminado. Para hacer más para vender, la necesita de nuevo.",
      "No le da derechos que pertenecen a otros, por ejemplo sobre un dibujo de otra persona o sobre personajes y marcas conocidos.",
    ] },
    { title: "Quién puede comprar", body: [
      "Los planes de pago son para particulares de 18 años o más que residan en un Estado miembro de la Unión Europea. La suscripción para uso comercial es también para empresas establecidas allí.",
      "Estas condiciones son las mismas para todas las personas que compran, con el derecho de desistimiento y todo lo demás que contienen.",
    ] },
    { title: "Cómo se celebra el contrato", body: [
      "Usted elige un plan e indica su país y su correo electrónico. Antes del pedido, un resumen vuelve a mostrar todos los datos, y allí puede corregirlos. Con «Pedido con obligación de pago» hace una oferta vinculante. El contrato se celebra cuando llega su pago y empieza su plan, normalmente en cuestión de segundos. Lo confirmamos por correo electrónico, con estas condiciones y los datos de su pedido. También puede descargarlos en la página de su cuenta. El contrato se celebra en español.",
    ] },
    { title: "Precios y pago", body: [
      "Los precios indicados son precios totales. {noVat} Usted paga por adelantado, en el formulario de pago; una suscripción requiere una tarjeta. El pago lo gestiona SumUp, cuyo formulario recoge los datos de su tarjeta; estos nunca llegan a nuestro servidor. En una suscripción, su tarjeta se guarda en SumUp y se cobra en ella cada nuevo periodo.",
      "El precio de su suscripción se mantiene como se acordó mientras esté activa.",
    ] },
    { title: "Renovación", body: [
      "Una suscripción dura un mes o un año, según el plan elegido, y se renueva por el mismo tiempo hasta que se cancele. El precio se cobra el día de la renovación.",
      "Antes de que se renueve un año, se lo recordamos por correo electrónico con {remind} de antelación. Después de cada cobro enviamos un recibo.",
      "Si un cobro falla, se lo comunicamos por correo electrónico y lo intentamos de nuevo {retry} y {last} días después del vencimiento. Mientras tanto, su plan continúa. Si también falla el último intento, la suscripción termina. No debe nada por ese tiempo y no hay ningún recargo.",
    ] },
    { title: "Cancelación de una suscripción", body: [
      "Puede cancelar en cualquier momento, en la página de su cuenta o con «Cancelar contratos aquí» al pie de cada página. La suscripción termina entonces cuando acaba el periodo pagado. Después no se cobra nada, y hacemos que SumUp elimine su tarjeta de inmediato.",
      "A partir del segundo año de una suscripción anual, también puede terminarla de inmediato. En ese caso le devolvemos el precio de los días que quedan.",
      "El derecho a resolver el contrato por causa justificada no se ve afectado.",
    ] },
    { title: "Plan de por vida", body: [
      "{lifetime} Usted paga una vez y no se renueva nada.",
    ] },
    { title: "Cambio a otro plan", body: [
      "Si tiene una suscripción mensual o anual y compra el plan de por vida o la suscripción para uso comercial, el precio de los días que quedan del periodo pagado se descuenta del primer pago y la suscripción anterior termina. Si desiste de esa compra, recupera lo que pagó por ella y su suscripción continúa por los días que quedaban. No se renueva.",
      "Si tiene el plan de por vida, puede añadir la suscripción para uso comercial cuando hayan pasado los {withdraw} días para desistir del plan de por vida. Este queda entonces en espera y continúa por sí solo cuando esa suscripción termina, por el motivo que sea.",
    ] },
    { title: "Después del final de su plan", body: [
      "Cuando termina una suscripción, todas sus minis se pueden cambiar durante otros {free}. Luego quedan como solo lectura durante {locked} y después se eliminan. Puede guardarlas todas como archivos en cualquier momento.",
      "Tras un desistimiento o un pago devuelto por el banco, se aplican de inmediato los límites gratuitos habituales. Lo que los supera queda como solo lectura durante al menos {locked} antes de eliminarse.",
    ] },
    { title: "Si elimina su cuenta", body: ["Su plan termina de inmediato. En los {withdraw} días posteriores a la compra, recupera todo lo que pagó por él. En un año renovado, recupera el precio de los días que quedan. En los demás casos no se devuelve nada."] },
    { title: "Si Gridlings se cierra", body: ["Se lo comunicamos por correo electrónico al menos 30 días antes, para que pueda guardar sus minis. Le devolvemos el precio de los días de suscripción pagados que ya no se puedan utilizar."] },
    { title: "Sus derechos si algo no funciona", body: ["Se aplican plenamente los derechos que la ley le concede cuando un servicio digital tiene defectos."] },
    { title: "Derecho aplicable y litigios", body: ["Se aplica el derecho alemán. Si el derecho del país en el que reside le protege mejor como consumidor, conserva esa protección. No estamos obligados ni dispuestos a participar en procedimientos de resolución de litigios ante un organismo de arbitraje de consumo."] },
  ],
  withdrawal: [
    { title: "Derecho de desistimiento", body: [
      "Tiene usted derecho a desistir del presente contrato en un plazo de {withdraw} días sin necesidad de justificación. El plazo de desistimiento expirará a los {withdraw} días del día de la celebración del contrato.",
      "Para ejercer el derecho de desistimiento, deberá usted notificarnos su decisión de desistir del contrato a través de una declaración inequívoca (por ejemplo, un correo electrónico o una carta enviada por correo postal):\n{seller}",
      "También puede utilizar «Desistir del contrato aquí» al pie de cada página, o la página de su cuenta. En ese caso le confirmamos sin demora la recepción por correo electrónico. Podrá utilizar el modelo de formulario de desistimiento que figura a continuación, aunque su uso no es obligatorio.",
      "Para cumplir el plazo de desistimiento, basta con que la comunicación relativa al ejercicio por su parte del derecho de desistimiento sea enviada antes de que venza el plazo de desistimiento.",
    ] },
    { title: "Consecuencias del desistimiento", body: [
      "En caso de desistimiento por su parte, le devolveremos todos los pagos recibidos de usted por este contrato sin ninguna demora indebida y, en todo caso, a más tardar {withdraw} días a partir de la fecha en la que se nos informe de su decisión de desistir. Procederemos a efectuar dicho reembolso utilizando el mismo medio de pago empleado por usted; no incurrirá en ningún gasto como consecuencia del reembolso. No descontamos nada por el tiempo en que utilizó el plan.",
    ] },
    { title: "Modelo de formulario de desistimiento", body: [
      "Si desea desistir del contrato, puede cumplimentar este formulario y enviarlo.",
      "A la atención de:\n{seller}",
      "Por la presente le comunico que desisto de mi contrato de prestación del siguiente servicio: plan de pago de Gridlings\nNúmero de contrato:\nPedido el:\nNombre:\nCorreo electrónico:\nFecha:\nFirma (solo si el presente formulario se presenta en papel):",
    ] },
  ],
}
