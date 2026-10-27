# Endless Wars

*(anciennement « Advance Wars Maker », nom provisoire)*

Un « Mario Maker » pour Advance Wars : éditeur de cartes, partage communautaire, notes et classements, avec les règles fidèles d'Advance Wars 1, 2 et Dual Strike, mélangeables carte par carte. PWA jouable au tactile, à la souris, au clavier et à la manette.

## Principe « apporte ta propre ROM »

Le dépôt ne contient **aucun asset** des jeux originaux (sprites, sons, musiques, textes). Au premier lancement, le jeu les extrait localement depuis les dumps du joueur. Seuls les chiffres de règles (tables de dégâts, stats), nécessaires au serveur pour valider les classements, sont dans le dépôt.

**Ne jamais commiter de ROM** (`*.gba`, `*.nds` sont ignorés par `.gitignore`).

## Structure

- `packages/engine` — moteur de règles en TypeScript pur, déterministe (rejouable à l'identique côté serveur).
- `apps/web` — client PWA (rendu WebGL).
- `docs/research` — notes tirées des décompilations (formules, structures de données).

## Développement

```sh
npm install
npm test
```
