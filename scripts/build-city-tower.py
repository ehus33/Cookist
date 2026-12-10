"""Run with Blender --background --python-exit-code 1 --python scripts/build-city-tower.py."""

from pathlib import Path

import bpy


bpy.ops.wm.read_factory_settings(use_empty=True)


def material(name, color, metallic=0, roughness=.5):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    shader = mat.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = (*color, 1)
    shader.inputs["Metallic"].default_value = metallic
    shader.inputs["Roughness"].default_value = roughness
    return mat


stone = material("Limestone", (.69, .60, .47))
concrete = material("Paving", (.39, .40, .37))
aluminum = material("Anodized aluminum", (.19, .24, .26), .65)
glass = material("Blue tinted glass", (.075, .23, .33), .45, .23)
warm_glass = material("Warm tinted glass", (.29, .21, .12), .25, .28)
roof = material("Roof membrane", (.10, .12, .13))
green = material("Planter foliage", (.19, .30, .10))


def module(name):
    obj = bpy.data.objects.new(name, None)
    bpy.context.collection.objects.link(obj)
    return obj


def box(parent, name, center, size, mat, bevel=.04):
    bpy.ops.mesh.primitive_cube_add(size=1, location=center)
    obj = bpy.context.object
    obj.name = name
    obj.parent = parent
    obj.dimensions = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.data.materials.append(mat)
    if bevel:
        mod = obj.modifiers.new("Rounded edges", "BEVEL")
        mod.width = bevel
        mod.segments = 2
        obj.modifiers.new("Surface normals", "WEIGHTED_NORMAL")


base = module("TowerBase")
box(base, "Sidewalk", (0, 0, .12), (21, 17, .24), concrete, .12)
box(base, "Lobby core", (0, 0, 1.65), (13.8, 10.8, 3.3), stone)
box(base, "Lobby glazing", (0, 0, 1.75), (14, 11, 2.65), glass)
box(base, "Entrance door", (0, -5.56, 1.35), (2.9, .16, 2.3), aluminum)
box(base, "Entry canopy", (0, -6.25, 2.75), (5, 2.5, .25), stone)
for x in (-5.5, 5.5):
    box(base, "Planter", (x, -7, .42), (2.8, 1, .62), stone)
    box(base, "Planting", (x, -7, .82), (2.6, .86, .45), green, .2)

floor = module("TowerFloor")
box(floor, "Curtain wall", (0, 0, 2), (14, 11, 3.8), glass)
box(floor, "Floor band", (0, 0, .18), (14.26, 11.26, .36), stone)
box(floor, "Spandrel", (0, 0, 3.79), (14.13, 11.13, .41), aluminum)
for side in (-1, 1):
    for x in (-7, -5.25, -3.5, -1.75, 0, 1.75, 3.5, 5.25, 7):
        box(floor, "Front mullion", (x, side * 5.53, 2), (.11, .13, 3.64), aluminum, .015)
    for y in (-3.67, -1.83, 0, 1.83, 3.67):
        box(floor, "Side mullion", (side * 7.03, y, 2), (.13, .11, 3.64), aluminum, .015)
box(floor, "Warm office window", (-2.62, -5.51, 2), (1.6, .03, 2.95), warm_glass)

cap = module("TowerRoof")
box(cap, "Cornice", (0, 0, .2), (14.55, 11.55, .4), stone)
box(cap, "Roof deck", (0, 0, .48), (14.16, 11.16, .24), roof)
for side in (-1, 1):
    box(cap, "Long parapet", (0, side * 5.63, .75), (14.5, .23, .75), stone)
    box(cap, "Side parapet", (side * 7.13, 0, .75), (.23, 11.2, .75), stone)
box(cap, "Mechanical penthouse", (2.8, 1, 1.45), (4.2, 3, 1.8), aluminum)
box(cap, "Penthouse roof", (2.8, 1, 2.4), (4.45, 3.25, .22), stone)
for x in (-3.8, -.9):
    box(cap, "Vent housing", (x, -1.8, 1.05), (2, 1.4, 1), aluminum)

output = Path(__file__).resolve().parents[1] / "apps/web/public/city-assets/glass_tower.glb"
bpy.ops.export_scene.gltf(filepath=str(output), export_format="GLB", export_apply=True)
