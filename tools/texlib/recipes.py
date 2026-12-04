"""Generated layer recipes by the name used after "gen:" in texture_sources.json.
Each takes (ctx, spec) and returns a Mat; ctx.get(name) gives another built layer, ctx.scan(id) a raw scan."""
from . import fluid_recipes, plant_recipes, rock_recipes, wood_recipes

RECIPES = {
    'grass_side': plant_recipes.grass_side,
    'leaves': plant_recipes.leaves,
    'pine_leaves': plant_recipes.pine_leaves,
    'tall_grass': plant_recipes.tall_grass,
    'flower_red': plant_recipes.flower_red,
    'flower_yellow': plant_recipes.flower_yellow,
    'torch': plant_recipes.torch,
    'moss': rock_recipes.moss,
    'ore': rock_recipes.ore,
    'forge_front': rock_recipes.forge_front,
    'log_top': wood_recipes.log_top,
    'chest': wood_recipes.chest,
    'workbench_top': wood_recipes.workbench_top,
    'workbench_side': wood_recipes.workbench_side,
    'hay': wood_recipes.hay,
    'water': fluid_recipes.water,
    'lava': fluid_recipes.lava,
    'ice': fluid_recipes.ice,
    'glass': fluid_recipes.glass,
}
