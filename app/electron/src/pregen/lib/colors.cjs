'use strict';
// Top-down map colors for blocks and biome tints. Names are without the "minecraft:" prefix.
const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

// tint kinds: 'grass', 'foliage', 'water'
const EXACT = {
  grass_block: ['#7fb238', 'grass'], short_grass: ['#7fb238', 'grass'], tall_grass: ['#7fb238', 'grass'], fern: ['#7fb238', 'grass'], large_fern: ['#7fb238', 'grass'],
  bush: ['#7fb238', 'grass'], sugar_cane: ['#7fb238', 'grass'], vine: ['#6a9a35', 'foliage'], lily_pad: ['#208030'],
  water: ['#3f76e4', 'water'], bubble_column: ['#3f76e4', 'water'], kelp: ['#3a7a3a'], kelp_plant: ['#3a7a3a'], seagrass: ['#3a8a3a'], tall_seagrass: ['#3a8a3a'],
  lava: ['#d45a12'], ice: ['#a0b4ff'], packed_ice: ['#8fa8f0'], blue_ice: ['#74a8fd'], frosted_ice: ['#a0b4ff'],
  snow: ['#fafcfc'], snow_block: ['#f4f8f8'], powder_snow: ['#f0f6f8'],
  sand: ['#dbd3a0'], red_sand: ['#be6621'], gravel: ['#8a8481'], suspicious_sand: ['#dbd3a0'], suspicious_gravel: ['#8a8481'],
  sandstone: ['#d8cf9c'], red_sandstone: ['#ba631c'], clay: ['#a0a6b4'], mud: ['#3c3940'], packed_mud: ['#8e6b4f'], mud_bricks: ['#89684f'],
  dirt: ['#866043'], coarse_dirt: ['#77553b'], rooted_dirt: ['#8f6a4c'], podzol: ['#5b3f18'], mycelium: ['#6f6265'], dirt_path: ['#94793f'], farmland: ['#5b3b20'],
  moss_block: ['#596e2d'], moss_carpet: ['#596e2d'], pale_moss_block: ['#6b7268'], pale_moss_carpet: ['#6b7268'],
  stone: ['#7d7d7d'], cobblestone: ['#7a7a7a'], mossy_cobblestone: ['#6e7a62'], andesite: ['#888888'], diorite: ['#bcbcbc'], granite: ['#956755'],
  deepslate: ['#505053'], cobbled_deepslate: ['#4d4d50'], tuff: ['#6c6d66'], calcite: ['#dfe0dc'], dripstone_block: ['#866b5c'], pointed_dripstone: ['#866b5c'],
  bedrock: ['#565656'], obsidian: ['#14121d'], crying_obsidian: ['#200a3c'], magma_block: ['#8e3f1f'], basalt: ['#4f4f55'], smooth_basalt: ['#48484e'], blackstone: ['#2a2328'],
  netherrack: ['#6f3535'], nether_wart_block: ['#731c1c'], warped_wart_block: ['#167e86'], crimson_nylium: ['#831f1f'], warped_nylium: ['#2b7265'],
  soul_sand: ['#513e32'], soul_soil: ['#4b392e'], glowstone: ['#d6b26b'], shroomlight: ['#f19a4d'], nether_bricks: ['#2c1519'], quartz_block: ['#ece6df'],
  end_stone: ['#dbde9e'], end_stone_bricks: ['#dade9d'], purpur_block: ['#a97da9'], chorus_plant: ['#5d395d'], chorus_flower: ['#977597'],
  terracotta: ['#985e43'], white_terracotta: ['#d1b2a1'], orange_terracotta: ['#a15325'], yellow_terracotta: ['#ba8523'], red_terracotta: ['#8f3d2e'],
  brown_terracotta: ['#4d3323'], light_gray_terracotta: ['#876b62'], gray_terracotta: ['#392a23'], black_terracotta: ['#251610'], cyan_terracotta: ['#565b5b'],
  pumpkin: ['#c6761d'], melon: ['#7f9d1a'], hay_block: ['#a68b0c'], bamboo: ['#5d8f1c'], cactus: ['#4f7a24'], dead_bush: ['#7a5a32'],
  oak_leaves: ['#59ae30', 'foliage'], jungle_leaves: ['#59ae30', 'foliage'], acacia_leaves: ['#59ae30', 'foliage'], dark_oak_leaves: ['#59ae30', 'foliage'], mangrove_leaves: ['#59ae30', 'foliage'],
  spruce_leaves: ['#619961'], birch_leaves: ['#80a755'], cherry_leaves: ['#e8b4cd'], azalea_leaves: ['#5c7a2c'], flowering_azalea_leaves: ['#6f7d3a'], pale_oak_leaves: ['#878d85'],
  mangrove_roots: ['#4a3b29'], muddy_mangrove_roots: ['#44382b'], brown_mushroom_block: ['#957051'], red_mushroom_block: ['#c52b28'], mushroom_stem: ['#cbc4b9'],
  glass: ['#c0d8e0'], tinted_glass: ['#2c2730'], amethyst_block: ['#8562c0'], budding_amethyst: ['#8562c0'], sculk: ['#0d1f26'], resin_block: ['#d76014'],
  bricks: ['#966153'], stone_bricks: ['#7a7a7a'], mossy_stone_bricks: ['#73795f'], prismarine: ['#63a199'], sea_lantern: ['#acc8be'],
  torch: ['#ffd34a'], lantern: ['#ffd34a'], campfire: ['#a05020'], bell: ['#d9b23d'], chest: ['#a2782f'], barrel: ['#7a5a35'], crafting_table: ['#865f36'],
  rail: ['#7a6a5a'], powered_rail: ['#7a6a5a'], redstone_wire: ['#a01010'], iron_block: ['#d8d8d8'], gold_block: ['#f4d63d'], diamond_block: ['#62ede4'],
  emerald_block: ['#2acb57'], lapis_block: ['#1f4ea0'], redstone_block: ['#b01a08'], copper_block: ['#c06c50'], coal_block: ['#101010'],
  sweet_berry_bush: ['#47713a'], cave_vines: ['#5b7a29'], big_dripleaf: ['#6e9a2a'], small_dripleaf: ['#6e9a2a'], spore_blossom: ['#d06fa8'],
};

const KEYWORDS = [
  [/_leaves$/, '#4f8a2c', 'foliage'], [/^(.*_)?log$|_wood$|_stem$|_hyphae$/, '#6b5232'], [/_planks$|_slab$|_stairs$|_fence|_door$|_trapdoor$|_sign$|_button$|_pressure_plate$/, '#a0814f'],
  [/^white_/, '#e9ecec'], [/^orange_/, '#f07613'], [/^magenta_/, '#bd44b3'], [/^light_blue_/, '#3aafd9'], [/^yellow_/, '#f8c527'], [/^lime_/, '#70b919'],
  [/^pink_/, '#ed8dac'], [/^gray_/, '#3e4447'], [/^light_gray_/, '#8e8e86'], [/^cyan_/, '#158991'], [/^purple_/, '#792aac'], [/^blue_/, '#35399d'],
  [/^brown_/, '#724728'], [/^green_/, '#546d1b'], [/^red_/, '#a12722'], [/^black_/, '#141519'],
  [/copper/, '#c06c50'], [/deepslate/, '#505053'], [/blackstone/, '#2a2328'], [/sandstone/, '#d8cf9c'], [/prismarine/, '#63a199'], [/quartz/, '#ece6df'],
  [/brick/, '#8a6a5a'], [/stone/, '#7d7d7d'], [/ore$/, '#7d7d7d'], [/coral/, '#c0607a'], [/tulip|poppy|rose|flower|dandelion|orchid|allium|bluet|daisy|cornflower|lily|peony|lilac|petals|eyeblossom|torchflower|pitcher/, '#7fb238', 'grass'],
  [/mushroom|fungus|roots|sprouts/, '#8a6a4a'], [/carpet$/, '#c0c0c0'], [/glass/, '#c0d8e0'], [/wall$/, '#7a7a7a'], [/ice/, '#a0b4ff'], [/snow/, '#f4f8f8'],
  [/crop|wheat|carrots|potatoes|beetroots|stem$/, '#6a9a2a'], [/sapling|propagule/, '#5a8a2a'], [/head$|skull$/, '#a08060'], [/bed$/, '#a12722'],
];

const cache = new Map();
function blockColor(name) {
  let c = cache.get(name);
  if (c) return c;
  const e = EXACT[name];
  if (e) c = { rgb: hex(e[0]), tint: e[1] || null };
  else {
    c = { rgb: hex('#8b7f72'), tint: null };
    for (const [re, col, tint] of KEYWORDS) if (re.test(name)) { c = { rgb: hex(col), tint: tint || null }; break; }
  }
  cache.set(name, c);
  return c;
}

// Biome tints: [grass, foliage, water]
const B = (g, f, w) => [hex(g), hex(f), hex(w)];
const DEFAULT_TINT = B('#91bd59', '#77ab2f', '#3f76e4');
const BIOMES = {
  plains: B('#91bd59', '#77ab2f', '#3f76e4'), sunflower_plains: B('#91bd59', '#77ab2f', '#3f76e4'), meadow: B('#83bb6d', '#63a948', '#0e4ecf'),
  forest: B('#79c05a', '#59ae30', '#3f76e4'), flower_forest: B('#79c05a', '#59ae30', '#3f76e4'), birch_forest: B('#88bb67', '#6ba941', '#3f76e4'),
  old_growth_birch_forest: B('#88bb67', '#6ba941', '#3f76e4'), dark_forest: B('#507a32', '#59ae30', '#3f76e4'), pale_garden: B('#778272', '#878d76', '#76889d'),
  taiga: B('#86b783', '#68a464', '#287082'), old_growth_pine_taiga: B('#86b87f', '#68a55f', '#3f76e4'), old_growth_spruce_taiga: B('#86b87f', '#68a55f', '#3f76e4'),
  snowy_taiga: B('#80b497', '#60a17b', '#3d57d6'), snowy_plains: B('#80b497', '#60a17b', '#3f76e4'), ice_spikes: B('#80b497', '#60a17b', '#3f76e4'),
  grove: B('#80b497', '#60a17b', '#3f76e4'), snowy_slopes: B('#80b497', '#60a17b', '#3f76e4'), jagged_peaks: B('#80b497', '#60a17b', '#3f76e4'), frozen_peaks: B('#80b497', '#60a17b', '#3f76e4'),
  stony_peaks: B('#9abe4b', '#82ac1e', '#3f76e4'), windswept_hills: B('#8ab689', '#6da36b', '#3f76e4'), windswept_forest: B('#8ab689', '#6da36b', '#3f76e4'),
  windswept_gravelly_hills: B('#8ab689', '#6da36b', '#3f76e4'), windswept_savanna: B('#bfb755', '#aea42a', '#3f76e4'),
  savanna: B('#bfb755', '#aea42a', '#2c8b9c'), savanna_plateau: B('#bfb755', '#aea42a', '#2c8b9c'),
  desert: B('#bfb755', '#aea42a', '#32a598'), badlands: B('#90814d', '#9e814d', '#4e7f81'), eroded_badlands: B('#90814d', '#9e814d', '#4e7f81'), wooded_badlands: B('#90814d', '#9e814d', '#4e7f81'),
  jungle: B('#59c93c', '#30bb0b', '#14a2c5'), sparse_jungle: B('#64c73f', '#3eb80f', '#0d8ae3'), bamboo_jungle: B('#59c93c', '#30bb0b', '#14a2c5'),
  swamp: B('#6a7039', '#6a7039', '#617b64'), mangrove_swamp: B('#6a7039', '#8db127', '#3a7a6a'), mushroom_fields: B('#55c93f', '#2bbb0f', '#8a8997'),
  river: B('#8eb971', '#71a74d', '#3f76e4'), frozen_river: B('#80b497', '#60a17b', '#185390'), beach: B('#91bd59', '#77ab2f', '#157cab'), snowy_beach: B('#83b593', '#64a278', '#1463a5'),
  stony_shore: B('#8ab689', '#6da36b', '#0d67bb'), cherry_grove: B('#b6db61', '#b6db61', '#5db7ef'),
  ocean: B('#8eb971', '#71a74d', '#1787d4'), deep_ocean: B('#8eb971', '#71a74d', '#1787d4'), warm_ocean: B('#8eb971', '#71a74d', '#02b0e5'),
  lukewarm_ocean: B('#8eb971', '#71a74d', '#0d96db'), deep_lukewarm_ocean: B('#8eb971', '#71a74d', '#0d96db'), cold_ocean: B('#8eb971', '#71a74d', '#2080c9'),
  deep_cold_ocean: B('#8eb971', '#71a74d', '#2080c9'), frozen_ocean: B('#80b497', '#60a17b', '#2570b5'), deep_frozen_ocean: B('#80b497', '#60a17b', '#2570b5'),
  dripstone_caves: B('#91bd59', '#77ab2f', '#3f76e4'), lush_caves: B('#91bd59', '#77ab2f', '#3f76e4'), deep_dark: B('#91bd59', '#77ab2f', '#3f76e4'),
};
function biomeTint(name) { return BIOMES[name] || DEFAULT_TINT; }

module.exports = { blockColor, biomeTint };
