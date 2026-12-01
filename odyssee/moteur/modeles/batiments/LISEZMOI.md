# Bâtiments d'Odyssée (branche `remake-gen4`)

Bâtiments modelés dans Blender (scripts `ODY_batiments.py`, `ODY_village1.py`, `ODY_village2.py` rangés dans le .blend
d'Odyssée, onglet Scripting), puis préparés pour le moteur :

- tous les objets d'un asset (bâtiment, portes, battants, emblème…) sont fusionnés en **un seul maillage**, origine au
  point de pose ;
- les matériaux procéduraux sont **cuits dans une texture** (2048 × 2048, JPEG) avec Cycles : couleur + lumière douce
  du ciel et d'un soleil du nord-ouest (le haut gauche de l'écran, comme le rendu remake). Le moteur les affiche sans
  lumière (comme la DS) et le rendu remake leur ajoute les ombres portées ;
- un matériau, une texture, un fichier `.glb` par asset.

| Fichier | Remplace (n° du jeu) |
|---|---|
| `Maison_joueur.glb` | 20 (maison du héros) — gabarit exact ; aussi 312, 313 |
| `Labo.glb` | (ancien labo de Bourg Geon, gabarit exact du n° 21 ; plus utilisé) |
| `Maison_A.glb`, `Maison_B.glb` | 22, 23 — gabarit exact ; aussi des maisons d'autres villes |
| `Centre_soins.glb` | 40 (centre Pokémon), 2, 62 — gabarit du jeu, élargi |
| `Boutique.glb` | 39, 1, 63 (boutiques), réduite à 68 % |
| `Chaumiere.glb`, `Maison_ronde.glb`, `Maison_parisienne.glb`, `Maison_parisienne_2.glb`, `Maison_colombage.glb`, `Maison_verte.glb`, `Maison_bleue.glb` | les maisons des autres villes (voir `remplacements.json`, clé `_jeu`) |
| `Labo_observatoire.glb` | 21 (labo de Bourg Geon) et 314 (labo de Bourg Palette), mis à l'échelle |
| `Panneau_poteau.glb`, `Panneau_affichage.glb` | panneaux 29–34 |
| `Eolienne.glb` + `Eolienne_rotor.glb` | 27 (éoliennes de Bourg Geon), le rotor tourne |
| `Jardiniere_fleurs.glb` | 52 (jardinière de Ville Griotte) ; `Parterre_tulipes.glb` : 51 |
| `Cloture_section.glb`, `Cloture_poteau.glb`, `Tulipes_*.glb` | posés par le rendu remake à la place des clôtures blanches et des parterres de tulipes dessinés dans les cartes |

Les maisons qui ne sont pas au gabarit exact sont mises à l'échelle (`echelle`) et décalées (`decalage`) pour que
leur porte tombe sur la porte du jeu (là où est le téléporteur) et qu'elles ne débordent pas trop de l'emprise.
Les portes du jeu posées devant un bâtiment remplacé sont enlevées (liste `portes` de `remplacements.json`) : nos
bâtiments ont leurs propres portes. Tout ce qui n'est pas listé garde le modèle du jeu en attendant.
