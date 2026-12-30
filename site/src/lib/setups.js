// Set-ups d'équipe (site des amis seulement) : tailles d'équipe et côtés.
export const FORMATS = [['duo', 'Duo'], ['trio', 'Trio'], ['5-stack', '5 stack']];
export const COTES = [['attaque', 'Attaque'], ['defense', 'Défense']];

// Un set-up par fichier dans src/data/setups/. Positions en fraction de la mini map (0 à 1).
// vue : [x, y, taille] = partie carrée de la map affichée ; smokes[].type : 'default' ou 'specifique'.
const files = import.meta.glob('../data/setups/*.json', { eager: true });
export const setups = Object.values(files).map((m) => m.default ?? m).sort((a, b) => a.id.localeCompare(b.id));
export const setupsFor = (map, format, cote) => setups.filter((s) => s.map === map && (!format || s.format === format) && (!cote || s.cote === cote));

// Rayon réel d'une smoke (~4,1 m) sur chaque mini map = 410 × xMultiplier de la map (valorant-api.com).
export const RAYON_SMOKE = { Summit: 0.031, Bind: 0.0242, Haven: 0.031 };
