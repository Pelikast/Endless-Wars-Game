---
name: pixel-art-ui
description: Règles de pixel art et d'interface « console GBA/DS » d'Endless Wars. À lire avant de dessiner ou de modifier le logo, les icônes, l'écran d'importation, l'écran titre, les menus, les cadres de fenêtres, les curseurs, les polices ou les animations d'interface du client web (apps/web), et avant de valider des captures de ces écrans.
---

# Pixel art et interface d'Endless Wars

Endless Wars doit ressembler à un jeu de console portable (GBA, DS), sans rien copier des jeux d'origine. Ce skill complète le skill officiel `frontend-design` d'Anthropic. En cas de conflit, ce skill prime pour le style : le style console assume les majuscules, les cadres épais et les animations de menu.

## 1. Règles juridiques (non négociables)

- **Rien des ROMs dans git** : ni ROM, ni image, son, police ou texte extraits, ni capture d'écran du jeu. Ce qui vient des ROMs est extrait à l'exécution, sur l'appareil du joueur (kits dans IndexedDB ou l'OPFS), comme `packages/rom` le fait déjà.
- **Identité originale** : le logo « ENDLESS WARS », les icônes et tout repli dessiné sont des créations du projet. Ne jamais reproduire, décalquer, recomposer ou imiter de près le logo « Advance Wars », sa police de titre, un personnage, un sprite ou un écran des jeux. « Dans l'esprit GBA », oui ; « qui ressemble à l'original », non.
- Pas de marques « Advance Wars », Nintendo ou Intelligent Systems dans l'interface, sauf dans les Crédits (« Jeu de fans non officiel et gratuit, sans lien avec Nintendo ni Intelligent Systems. Nécessite vos propres copies des jeux. »).
- Ne jamais indiquer où trouver des ROMs ; seulement « à partir de votre propre cartouche ».
- Polices : uniquement sous licence libre (OFL ou équivalent), embarquées dans le bundle avec leur licence, ou dessinées par nous. La police d'un jeu n'est utilisée que si elle est extraite à l'exécution de la ROM du joueur.
- Les captures de contrôle vont dans le dossier scratchpad de la session et au propriétaire (SendUserFile), jamais dans le dépôt.

## 2. Grille, résolution, mise à l'échelle

- Résolution logique : 240×160 pour un habillage GBA, 256×192 pour un habillage DS (un écran). Les écrans en DOM suivent une grille de 8 px logiques.
- **Mise à l'échelle entière uniquement** : facteur = plus grand entier qui tient dans la fenêtre (au moins 1), le reste en marge sobre (couleur de fond du thème, ou cadre de 8 px). Jamais de ×1,5.
- `image-rendering: pixelated` sur les canvas et les images ; `ctx.imageSmoothingEnabled = false` ; positions et tailles arrondies au pixel logique (`Math.round` après la mise à l'échelle, pas avant) ; aucun `transform: scale()` non entier sur du pixel art ; pas de `filter: blur` ni d'ombres CSS floues sur les éléments pixel.
- Les textes en DOM restent du vrai texte (accessibilité, traduction) : taille en multiples de 8 px logiques, interlignage aligné sur la grille, lignes assez hautes pour les jambages (g, p) quand une boîte coupe son contenu.
- Exception voulue par le propriétaire (29/10/2026) : le **zoom de la carte en partie et dans l'éditeur est libre** (pincement sans paliers) ; le plateau est dessiné à la taille nette la plus proche puis mis à l'échelle du petit reste.
- Penser aux écrans à haute densité : le facteur se calcule en pixels physiques (`devicePixelRatio`), pour que chaque pixel logique couvre un nombre entier de pixels de l'écran.

## 3. Couleur

- Couleurs en 15 bits comme sur GBA : chaque composante est un multiple de 8 (0, 8, … 248) ; pour convertir depuis BGR555 : `c5 << 3 | c5 >> 2`.
- Palette limitée par élément : environ 16 couleurs au plus (dont la transparence) pour un sprite ou une fenêtre, et une palette d'interface commune d'une vingtaine de couleurs, définie une seule fois (variables CSS ou module TS).
- **Pas de noir pur pour les contours** : bleu nuit (#181830 environ) ou brun très foncé selon le thème. Pas de blanc pur en grande surface.
- Ombrage par paliers de 2 à 4 tons par matière (clair, base, ombre, contour), avec un léger décalage de teinte : ombres vers le bleu ou le violet, lumières vers le jaune. Jamais de dégradé lisse sur du pixel art ; un dégradé est une suite de bandes nettes.
- Tramage (damier 1×1 ou 2×2) seulement pour une transition voulue (ciel, métal), jamais comme bruit.
- Couleurs d'armée : reprendre `armyColor` du thème du projet. Contraste du texte d'au moins 4,5:1 (WCAG AA) sur son fond.

## 4. Dessin

- **Lumière en haut à gauche**, partout et toujours. Reflet en haut à gauche, ombre en bas à droite, ombre portée nette décalée de 1 à 2 px vers le bas et la droite.
- Contours de 1 px, continus ; contour intérieur plus clair (« selout ») permis pour séparer les matières.
- Pas de **pixels orphelins** (un pixel isolé de couleur différente) ni de **doubles** en escalier (L de 2 px dans une courbe) : les courbes suivent des paliers réguliers (1-1-2-2-3, pas 1-3-1-2).
- Pas de « pillow shading » (ombre qui suit le contour tout autour) : l'ombre dépend de la lumière.
- Lisibilité d'abord : une silhouette doit se reconnaître en une seule couleur. Vérifier à ×1 et à ×4.

## 5. Logo « ENDLESS WARS »

- Original, commité, dessiné dans le code : matrice de pixels (tableau de chaînes, un caractère par couleur de la palette du logo) ou SVG fait de rectangles entiers, rendu dans un canvas. Aucun outil externe ni image téléchargée.
- Lettres capitales épaisses (fût de 3 à 4 px logiques), chasse régulière, crénage à la main (paires A-W, W-A, S-S), lisibles à la taille compacte (hauteur d'environ 16 px) comme à la grande (environ 32 à 48 px de haut sur 240 de large).
- Volume : face avec dégradé par paliers (métal : 3 à 4 bandes horizontales, reflet en haut), biseau ou extrusion de 2 à 3 px vers le bas et la droite, contour sombre de 1 à 2 px autour de l'ensemble, ombre portée.
- Touche militaire au choix, sobre : étoile, chevrons, plaque rivetée, bande de camouflage. Pas de casque, d'unité ni de symbole repris d'un jeu.
- Déclinaisons : titre, en-tête compact, icônes PWA 192 et 512 (logo ou emblème seul, marges de sécurité pour les icônes masquables), favicon 32 et 16 (emblème seul, retravaillé à la main, pas réduit).
- Animation : entrée (chute avec rebond de 2 à 3 images, ou apparition par colonnes), puis reflet diagonal qui traverse les lettres toutes les 4 à 6 s, à paliers.

## 6. Fenêtres, curseurs, polices

- **Cadres en 9 tranches** : 4 coins, 4 bords et un centre, en tuiles de 8×8 répétées (jamais étirées de façon non entière). Taille d'une fenêtre = multiple de 8 px logiques. Bord épais (2 à 3 px visibles), coins arrondis par paliers, léger biseau intérieur, ombre portée nette. Les cadres extraits de la ROM principale se découpent de la même façon.
- **Curseur** : main ou flèche de 8 à 16 px qui oscille de 1 à 2 px (2 à 4 images, environ 4 images/s). L'élément choisi est mis en valeur sans changer de taille : fond plus clair, bordure, texte qui change de couleur.
- **Focus clavier visible** : le curseur sert d'indicateur de focus (avec un aria-current ou un focus réel sur un vrai bouton).
- **Police** (décision du propriétaire du 29/10/2026 : Tiny5 trop pixel, peu lisible) : le texte en DOM est en **Chakra Petch** (OFL, graisse 500), compromis entre le pixel et une police moderne sobre ; une police pixel (Tiny5) ne sert plus qu'aux mots dessinés pixel par pixel dans les toiles. Toute police reste libre et embarquée couvrant tous les accents de fr, en, es, de, it, pt (é è ê à ç ñ ü ö ä ß ò ù õ ã, guillemets « » et ¿ ¡). Prévoir des textes jusqu'à 40 % plus longs (allemand) : retour à la ligne, défilement, jamais de texte coupé ni réduit.
- Texte qui s'écrit, texte qui clignote : par paliers (`steps()`), pas de fondu.

## 7. Animation et mouvement

- Pixel art animé à 8 à 12 images/s, à paliers (sprite sheets ou `steps()`). Les déplacements d'interface (glissement d'un panneau, défilement d'une liste) sont fluides à 60 images/s, avec des positions arrondies au pixel logique.
- Transitions d'écran courtes, de 150 à 250 ms : volet, rideau à bandes de 8 px, glissement. Une seule transition à la fois, et l'entrée clavier reste possible pendant qu'elle se joue.
- Clignotement « Appuyez sur une touche » : cycle d'environ 1,6 s, par paliers (visible environ 1 s, caché environ 0,6 s).
- `prefers-reduced-motion` : transitions coupées (passage direct), parallaxe et reflet arrêtés, clignotement gardé mais plus lent.
- Animer seulement `transform` et `opacity` en DOM ; pour le canvas, une seule boucle `requestAnimationFrame`, arrêtée quand l'écran est caché (`visibilitychange`).

## 8. Sons

- Sons d'interface (déplacement, validation, retour, erreur) tirés de la ROM principale s'ils sont extraits, sinon petits sons synthétisés originaux (WebAudio, ondes carrées ou triangle, moins de 150 ms). Volume réglé par les Options.
- L'audio ne démarre qu'après la première interaction (l'écran titre sert à ça).

## 9. Contrôle avant de pousser

Pour chaque écran modifié, capturer avec Playwright en 390×844, 844×390 et 1280×800, plus un zoom à ×4 sur le logo, le curseur et un coin de fenêtre, puis vérifier :

1. Aucun pixel flou (bords nets à ×4), aucune mise à l'échelle non entière, rien de décalé d'un demi-pixel.
2. Contours continus, pas de pixels orphelins ni d'escaliers irréguliers, lumière cohérente (haut à gauche).
3. Couleurs : palette respectée, contraste du texte suffisant.
4. Alignement sur la grille de 8 px, marges égales, rien qui déborde dans la safe-area.
5. Textes : accents bien rendus, allemand non coupé, chaînes toutes traduites (pas de clé i18n visible).
6. Navigation : clavier, manette et toucher mènent partout ; Échap ou B revient en arrière ; le focus est toujours visible.
7. Règles juridiques de la section 1 respectées (rien des ROMs dans `git status`).

Corriger avant de pousser, puis envoyer les meilleures captures au propriétaire.
