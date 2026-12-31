/** The changes of each version, in Spanish (en.ts says the shape). */
import type { Notes } from './types.js';

export const es: Notes = {
  '0.5.1': [
    "Las clasificaciones y los podios muestran las unidades perdidas (la calavera) entre los días y el tiempo, en una sola línea, con el rango y la puntuación en las misiones.",
    "Preparar una misión es más sencillo: la primera página reúne lo que cuenta para la clasificación (dificultad, tu CO cuando el juego te deja elegir, corrección de errores) y «Personalizar» junta todo lo demás, ejércitos y reglas, en una sola página.",
    "Los mapas de la Sala de guerra también se juegan con tus propias reglas: niebla, clima, fondos, límites y poderes de los CO.",
    "Antes de jugar siempre ves si la partida es clasificatoria y, si no, qué ajuste la saca de la clasificación. Un aviso lo recuerda tras la victoria.",
  ],
  '0.5.0': [
    "Mapas versus y de Design Room: una nueva página de reglas de la partida ajusta la niebla, el clima, los fondos iniciales, los ingresos, el límite de días, las propiedades para ganar y los poderes, como en los cartuchos. Una partida con reglas cambiadas no puntúa en la clasificación.",
    "La información de una unidad tiene una página de daños: lo que inflige a cada unidad y lo que recibe de ella.",
    "El menú de la partida muestra los CO que juegan: puntos fuertes, puntos débiles y poderes.",
    "Nueva opción para desactivar la animación de captura.",
    "Desafío del día: Volver lleva directamente al menú principal, y los desafíos anteriores muestran sus CO, su mapa y las tres mejores puntuaciones.",
    "Reglas de AW2: el meteorito de Sturm elige su objetivo como en el original. Reglas de DS: los poderes de Eagle permiten que sus unidades vuelvan a actuar, salvo la infantería. Una partida clasificatoria empezada antes de esta versión puede aparecer como no verificada.",
  ],
  '0.4.5': [
    "En el mapa, las unidades de cada ejército miran ahora hacia sus adversarios, empiecen en el lado que empiecen: a veces les daban la espalda.",
  ],
  '0.4.4': [
    "Desafío del día: todo cabe en la pantalla de un teléfono sin desplazarse, y las tres mejores puntuaciones del nivel elegido aparecen justo debajo de la dificultad.",
    "Elección de una misión o de un mapa de los juegos originales: la vista previa muestra a los CO que se enfrentan alrededor del mapa y las tres mejores puntuaciones en línea, en lugar de tu récord. Tu rango sigue en la lista.",
  ],
  '0.4.3': [
    "El ordenador de AW1 juega de forma mucho más parecida al original: se han corregido 43 diferencias con el código del cartucho, en sus capturas, transportes, compras y ataques.",
    "Los errores de los juegos originales se corrigen ahora por grupos: cinco opciones para AW1 y tres para AW2, cada una con su explicación. Se pueden corregir doce errores más de AW1.",
    "Las partidas en línea están mejor protegidas contra las trampas: el servidor comprueba cada orden con más rigor.",
    "Una partida clasificatoria de AW1 empezada antes de esta versión puede aparecer como «no verificada», porque su ordenador ha cambiado.",
  ],
  '0.4.2': [
    "Cada error de los juegos originales se corrige por separado: un menú en las reglas de la partida, con una opción y una explicación por error. Por defecto todo queda como en el original; si corriges al menos uno, la partida cuenta en la clasificación de partidas corregidas.",
    "Nueva corrección para AW1 y AW2: el ordenador cuenta las propiedades neutrales por capturar cuando compra su infantería.",
    "En AW1 y AW2, el ordenador juzga las amenazas a su alrededor de forma más parecida al original.",
    "Jugar un mapa de la comunidad ya no borra la partida en curso sin preguntar.",
    "El botón Atrás del navegador funciona en las páginas de ayuda y privacidad.",
  ],
  '0.4.1': [
    "Desafío del día, en el menú principal: cada día a las 4:00 (hora de París), un mapa nuevo con los dos comandantes sorteados, una clasificación por dificultad, y los desafíos anteriores siguen disponibles.",
    "Desembarco como en los juegos originales: una línea por unidad transportada, cada una mostrada en su casilla antes de confirmar. Un enemigo que no veías, en la niebla o bajo el agua, embosca a la unidad en lugar de provocar un error.",
    "La ficha de un transporte muestra las unidades que lleva.",
    "Cada misión de campaña empieza con su comandante original.",
    "La lista de mapas de la comunidad tiene más espacio.",
    "Combates HD-2D: las explosiones, los destellos y las partes de las unidades ya no saltan ni parpadean, y los paneles de PV se quedan quietos.",
  ],
  '0.4.0': [
    "Tus puntuaciones ya no se pierden: una victoria espera en tu dispositivo y se envía cuando inicias sesión o vuelves a tener conexión. Tus récords anteriores a esta versión también se envían, marcados como «sin verificar».",
    "Los mapas versus tienen sus propias clasificaciones, en Fácil y Media.",
    "Las misiones de AW1 terminan como en el original: unidades que proteger, límites de días y escenas de victoria.",
    "Ríos, carreteras, tuberías y costas encajan bien en todos los mapas, con los gráficos de los tres juegos.",
    "Las unidades miran hacia donde se mueven, y el Cañón negro puede apuntar a izquierda y derecha.",
    "Menús más claros: opciones en pestañas, Reiniciar a mano, filtros para los mapas de la comunidad y tu cuenta en Opciones.",
    "Esta lista de cambios, en los Créditos.",
    "Vuelve a cargar tus ROMs para tener los nuevos dibujos y finales de misión.",
  ],
  '0.3.7': [
    "En AW1 y AW2, el ordenador ve a través de la niebla como en el original, salvo en bosques y arrecifes.",
    "Unir unidades en AW1 sigue las reglas del original.",
    "En AW2 se puede cruzar una tubería destruida.",
  ],
  '0.3.6': [
    "El ordenador caza submarinos y ataca de forma más parecida al original en AW1 y AW2.",
    "La suerte fija de algunas misiones de AW1 tiene su propia opción.",
    "Los indicadores de PV ya no desaparecen en el tablero HD-2D.",
  ],
  '0.3.5': [
    "Los mapas pueden tener cinco ejércitos.",
    "El menú de construcción se desplaza con un mando.",
    "Los campos de tamaño del editor ya no quedan tapados por el teclado de un móvil en horizontal.",
  ],
  '0.3.4': [
    "El ordenador juega por defecto con los errores de los juegos originales; una opción los corrige, con sus propias clasificaciones.",
    "Clima aleatorio, en Captain Drake! y en el editor.",
  ],
  '0.3.3': [
    "Los ejércitos enemigos de AW1 atacan desde el primer día, como en el original.",
    "En AW1, los barcos ya no bloquean sus propios puertos.",
  ],
  '0.3.2': [
    "Una batalla en línea que no ha empezado se puede cancelar o abandonar.",
  ],
  '0.3.1': [
    "Las batallas en línea tienen su propio lugar en el menú principal.",
    "Un ejército pensado para el ordenador se puede dar a un jugador.",
  ],
  '0.3.0': [
    "Batallas en línea en los mapas de tus ROMs, con ejércitos del ordenador y equipos.",
    "Únete a una batalla con un código sencillo.",
  ],
  '0.2.3': [
    "El ordenador de AW1 y AW2 ataca y compra unidades de forma más parecida al original.",
    "Al seleccionar un cañón siempre se ve su zona de tiro.",
  ],
  '0.2.2': [
    "El cuartel general y los edificios de AW2 se dibujan correctamente.",
    "La campaña difícil de AW2 sigue el orden del juego.",
  ],
  '0.2.1': [
    "La Sala de guerra y los mapas versus se encuentran más fácil en la pantalla de campañas.",
    "Las listas siguen al cursor cuando juegas con un mando.",
  ],
  '0.2.0': [
    "Batallas en línea: juega contra otras personas, por turnos, con una notificación cuando te toca.",
  ],
  '0.1.12': [
    "Preparación de las batallas en línea.",
  ],
  '0.1.11': [
    "Preparación de las batallas en línea: notificaciones.",
  ],
  '0.1.10': [
    "En AW1 y AW2, las unidades dañadas del ordenador se quedan en sus ciudades para repararse y siguen disparando desde allí.",
  ],
  '0.1.9': [
    "El ordenador de AW1 elige sus ataques como en el original.",
  ],
  '0.1.8': [
    "Las últimas escenas de misión sin un momento conocido se pueden leer en las notas de la misión.",
  ],
  '0.1.7': [
    "DS: el Black Onyx de Crystal Calamity.",
  ],
  '0.1.6': [
    "DS: el límite de tiempo de Reclaim the Skies y Crystal Calamity.",
  ],
  '0.1.5': [
    "DS: el ataque del Black Arc en Victory or Death! y el Oozium de Means to an End.",
  ],
  '0.1.4': [
    "Las escenas de las misiones de DS se muestran en el momento justo.",
  ],
  '0.1.3': [
    "Las escenas de las misiones de AW2 se muestran en el momento justo.",
  ],
  '0.1.2': [
    "El Entrenamiento de AW1 te guía paso a paso, como en el original.",
  ],
  '0.1.1': [
    "El enemigo juega en las primeras misiones de Entrenamiento de AW1.",
  ],
  '0.1.0': [
    "Primera versión pública: las campañas de AW1, AW2 y DS a partir de tus propias ROMs, el editor de mapas, los mapas de la comunidad y las clasificaciones.",
  ],
};
