/** The changes of each version, in French (en.ts says the shape). */
import type { Notes } from './types.js';

export const fr: Notes = {
  '0.5.1': [
    "Les classements et podiums montrent les unités perdues (la tête de mort) entre les jours et le temps, sur une seule ligne, avec le rang et le score pour les missions.",
    "Préparer une mission est plus simple : la première page réunit ce qui compte au classement (difficulté, ton CO quand le jeu te laisse choisir, correction des bugs), et « Personnaliser » rassemble tout le reste, armées et règles, sur une seule page.",
    "Les cartes de la Salle de guerre se jouent aussi avec tes propres règles : brouillard, météo, fonds, limites et pouvoirs des CO.",
    "Avant de jouer, tu vois toujours si la partie est classée, et sinon quel réglage la sort du classement. Un rappel s’affiche après la victoire.",
  ],
  '0.5.0': [
    "Cartes versus et Design Room : une nouvelle page « Règles de la partie » règle le brouillard, la météo, les fonds de départ, les revenus, la limite de jours, les propriétés pour gagner et les pouvoirs, comme sur les cartouches. Une partie aux règles modifiées n’est pas classée.",
    "La fiche d’une unité a une page « Dégâts » : ce qu’elle inflige à chaque autre unité et ce qu’elle en subit.",
    "Le menu de la partie présente les CO qui jouent : forces, faiblesses et pouvoirs.",
    "Nouvelle option pour couper l’animation de capture.",
    "Défi du jour : le bouton Retour ramène directement au menu principal, et les défis précédents montrent leurs CO, leur carte et les trois meilleurs scores.",
    "Règles d’AW2 : le météore de Sturm choisit sa cible comme dans l’original. Règles de DS : les pouvoirs d’Eagle font de nouveau rejouer ses unités, sauf les fantassins. Une partie classée commencée avant cette version peut être indiquée comme non vérifiée.",
  ],
  '0.4.5': [
    "Sur la carte, les unités de chaque armée regardent maintenant vers leurs adversaires, quel que soit leur côté de départ : elles leur tournaient parfois le dos.",
  ],
  '0.4.4': [
    "Défi du jour : tout tient sur l’écran d’un téléphone sans défiler, et les trois meilleurs scores du niveau choisi s’affichent directement sous la difficulté.",
    "Choix d’une mission ou d’une carte des jeux d’origine : l’aperçu montre les CO qui s’affrontent autour de la carte et les trois meilleurs scores en ligne, à la place de ton record. Ton rang reste dans la liste.",
  ],
  '0.4.3': [
    "L’ordinateur d’AW1 joue de façon bien plus proche de l’original : 43 différences avec le code de la cartouche sont corrigées, dans ses captures, ses transports, ses achats et ses attaques.",
    "Les bugs des jeux d’origine se corrigent maintenant par groupes : cinq choix pour AW1, trois pour AW2, chacun avec son explication. Douze bugs d’AW1 de plus peuvent être corrigés.",
    "Les parties en ligne sont mieux protégées contre la triche : le serveur contrôle chaque ordre plus strictement.",
    "Une partie classée d’AW1 commencée avant cette version peut être marquée « non vérifié », car son ordinateur a changé.",
  ],
  '0.4.2': [
    "Chaque bug des jeux d’origine se corrige séparément : un menu dans les règles de la partie, avec un choix et une explication par bug. Tout reste comme dans l’original par défaut ; en corriger au moins un te place dans le classement des parties corrigées.",
    "Nouvelle correction pour AW1 et AW2 : l’ordinateur compte les propriétés neutres à capturer quand il achète son infanterie.",
    "Dans AW1 et AW2, l’ordinateur juge les menaces autour de lui d’une façon plus proche de l’original.",
    "Jouer une carte communautaire n’efface plus la partie en cours sans demander.",
    "Le bouton Retour du navigateur fonctionne sur les pages d’aide et de confidentialité.",
  ],
  '0.4.1': [
    "Défi du jour, dans le menu principal : chaque jour à 4 h (heure de Paris), une nouvelle carte avec les deux CO tirés au sort, un classement par difficulté, et les défis précédents toujours jouables.",
    "Déchargement comme dans les jeux d’origine : une ligne par unité transportée, chacune montrée sur sa case avant de valider. Un ennemi que tu ne voyais pas, dans le brouillard ou sous l’eau, piège l’unité au lieu de causer une erreur.",
    "La fiche d’un transport montre les unités à son bord.",
    "Chaque mission de campagne commence avec son CO d’origine.",
    "La liste des cartes communautaires a plus de place.",
    "Combats HD-2D : les explosions, les éclairs et les morceaux d’unités ne sautent plus et ne clignotent plus, et les panneaux de PV restent en place.",
  ],
  '0.4.0': [
    "Tes scores ne se perdent plus : une victoire attend sur ton appareil et part quand tu te connectes ou reviens en ligne. Tes records d’avant cette version partent aussi, marqués « non vérifié ».",
    "Les cartes versus ont leurs propres classements, en Facile et Moyen.",
    "Les missions d’AW1 finissent comme dans l’original : unités à protéger, limites de jours et scènes de victoire.",
    "Rivières, routes, pipelines et côtes se raccordent bien sur toutes les cartes, avec les graphismes des trois jeux.",
    "Les unités regardent là où elles vont, et le Black Cannon peut viser à gauche et à droite.",
    "Menus plus clairs : options en onglets, Recommencer à portée de main, filtres pour les cartes communautaires et ton compte dans les Options.",
    "Cette liste des changements, dans les Crédits.",
    "Recharge tes ROMs pour avoir les nouveaux dessins et les fins de mission.",
  ],
  '0.3.7': [
    "Dans AW1 et AW2, l’ordinateur voit à travers le brouillard comme dans l’original, sauf dans les bois et les récifs.",
    "La fusion d’unités dans AW1 suit les règles de l’original.",
    "Dans AW2, on peut traverser un pipeline détruit.",
  ],
  '0.3.6': [
    "L’ordinateur chasse les sous-marins et mène ses attaques d’une façon plus proche de l’original dans AW1 et AW2.",
    "La chance fixe de certaines missions d’AW1 a sa propre option.",
    "Les pastilles de PV ne disparaissent plus sur le plateau HD-2D.",
  ],
  '0.3.5': [
    "Les cartes peuvent avoir cinq armées.",
    "Le menu de production défile à la manette.",
    "Les champs de taille de l’éditeur ne sont plus cachés par le clavier d’un téléphone tenu à l’horizontale.",
  ],
  '0.3.4': [
    "L’ordinateur joue par défaut avec les bugs des jeux d’origine ; une option les corrige, avec ses propres classements.",
    "Météo aléatoire, sur Captain Drake! et dans l’éditeur.",
  ],
  '0.3.3': [
    "Les armées ennemies d’AW1 attaquent dès le premier jour, comme dans l’original.",
    "Dans AW1, les navires ne bloquent plus leurs propres ports.",
  ],
  '0.3.2': [
    "Une bataille en ligne qui n’a pas commencé peut être annulée ou quittée.",
  ],
  '0.3.1': [
    "Les batailles en ligne ont leur propre place dans le menu principal.",
    "Une armée prévue pour l’ordinateur peut être donnée à un joueur.",
  ],
  '0.3.0': [
    "Batailles en ligne sur les cartes de tes ROMs, avec armées de l’ordinateur et équipes.",
    "Rejoins une bataille avec un code simple.",
  ],
  '0.2.3': [
    "L’ordinateur d’AW1 et AW2 attaque et achète ses unités d’une façon plus proche de l’original.",
    "Sélectionner un canon montre toujours sa zone de tir.",
  ],
  '0.2.2': [
    "Le QG et les bâtiments d’AW2 sont dessinés correctement.",
    "La campagne difficile d’AW2 suit l’ordre du jeu.",
  ],
  '0.2.1': [
    "La Salle de guerre et les cartes versus sont plus faciles à trouver dans l’écran des campagnes.",
    "Les listes suivent le curseur quand tu joues à la manette.",
  ],
  '0.2.0': [
    "Batailles en ligne : joue contre d’autres personnes, chacun son tour, avec une notification quand c’est à toi.",
  ],
  '0.1.12': [
    "Préparation des batailles en ligne.",
  ],
  '0.1.11': [
    "Préparation des batailles en ligne : les notifications.",
  ],
  '0.1.10': [
    "Dans AW1 et AW2, les unités abîmées de l’ordinateur restent dans leurs villes pour être réparées, et continuent de tirer de là.",
  ],
  '0.1.9': [
    "L’ordinateur d’AW1 choisit ses attaques comme dans l’original.",
  ],
  '0.1.8': [
    "Les dernières scènes de mission sans moment connu se lisent dans les notes de la mission.",
  ],
  '0.1.7': [
    "DS : le Black Onyx de Crystal Calamity.",
  ],
  '0.1.6': [
    "DS : la limite de temps de Reclaim the Skies et de Crystal Calamity.",
  ],
  '0.1.5': [
    "DS : la frappe du Black Arc dans Victory or Death! et l’Oozium de Means to an End.",
  ],
  '0.1.4': [
    "Les scènes des missions DS se jouent au bon moment.",
  ],
  '0.1.3': [
    "Les scènes des missions d’AW2 se jouent au bon moment.",
  ],
  '0.1.2': [
    "L’Entraînement d’AW1 te guide pas à pas, comme dans l’original.",
  ],
  '0.1.1': [
    "L’ennemi joue dans les premières missions d’Entraînement d’AW1.",
  ],
  '0.1.0': [
    "Première version publique : les campagnes d’AW1, AW2 et DS à partir de tes propres ROMs, l’éditeur de carte, les cartes communautaires et les classements.",
  ],
};
