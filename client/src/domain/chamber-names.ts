export const ADJECTIVES: readonly string[] = [
  "Sunken", "Drowned", "Ashen", "Hollow", "Weeping", "Forgotten", "Silent", "Shattered",
  "Crooked", "Gilded", "Rotting", "Sleeping", "Burning", "Frozen", "Whispering", "Nameless",
  "Hungry", "Black", "Pale", "Crimson", "Withered", "Ruined", "Buried", "Cursed",
  "Haunted", "Moonlit", "Shrouded", "Flooded", "Smoldering", "Lost", "Bleeding", "Iron",
  "Bone", "Salt", "Thorned", "Veiled", "Last", "Lonely", "Broken", "Wailing",
];

export const PLACES: readonly string[] = [
  "Vault", "Hall", "Crypt", "Barrow", "Chapel", "Ossuary", "Keep", "Tower",
  "Catacomb", "Sepulchre", "Abbey", "Cellar", "Mill", "Gallows", "Well", "Bridge",
  "Harbor", "Forge", "Library", "Cloister", "Mire", "Fen", "Warren", "Lighthouse",
  "Asylum", "Manor", "Shrine", "Grotto", "Bastion", "Archive", "Garden", "Market",
  "Ferry", "Gate", "Tomb", "Labyrinth", "Inn", "Mine", "Chantry", "Citadel",
];

function pick(words: readonly string[], random: () => number): string {
  return words[Math.min(words.length - 1, Math.floor(random() * words.length))]!;
}

export function generateChamberName(random: () => number = Math.random): string {
  return `The ${pick(ADJECTIVES, random)} ${pick(PLACES, random)}`;
}
