"""Home hero studio set, built in Blender: an arched niche set into the wall (raised frame, deep recess, thin inner
rim, a diamond on a small mount) and a podium in front of it (wide brushed-steel base, a dark anodized drum standing
out of its front, a thin black platter with a steel rim).

Two modes, same geometry and light (soft key from the top left, cool rim from the back right, warm fill):

  --mode bake    Exports set.glb (geometry and UVs only) and the light baked into textures (Cycles): the plaster
                 parts as finished colour per theme, and the shadows the set casts on the wall and floor as
                 black-with-alpha, so they lie over the CSS wall and floor. The live three.js scene draws the plaster
                 unlit from these textures and lights the metal itself.
  --mode render  Renders the still (stage-<theme>.png): the same set from the live scene's resting camera, with the
                 wall and floor as shadow catchers. It shows before the live scene loads, and under reduced motion.

Run (macOS / Windows, Blender 5.x on PATH), then convert with hero-stage-webp.mjs:
  blender -b -P scripts/blender/hero-stage.py -- --mode bake --out <dir>
  blender -b -P scripts/blender/hero-stage.py -- --mode render --theme light --out <dir>
  blender -b -P scripts/blender/hero-stage.py -- --mode render --theme dark --out <dir>
  node scripts/blender/hero-stage-webp.mjs <dir>

Coordinates: Blender z up, wall front at y = 0, floor at z = 0, the camera looks along +y. glTF (y up) maps Blender
(x, y, z) to (x, z, -y). The live camera sits at three.js (0, 1.2, 4.5) with the set moved to z = -2, so here it is at
(0, -6.5, 1.2), level. The hero stage box (`.hero-stage`) spans x -1..1 and z STAGE_TOP..STAGE_TOP-2.6 on the wall
plane; the still covers that box widened to [-25%, 125%] across and [-2%, 112%] down.
"""

import json
import math
import os
import sys

import bmesh
import bpy
import numpy as np
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector

args = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []


def arg(name, default):
    return args[args.index(name) + 1] if name in args else default


MODE = arg("--mode", "render")
THEME = arg("--theme", "light")
OUT = arg("--out", os.path.join(os.getcwd(), "hero-render"))
SAMPLES = int(arg("--samples", "256"))
WIDTH = int(arg("--width", "1500"))

# Hero stage on the wall plane (metres) and the still's box around it, in stage units.
STAGE_W, STAGE_H, STAGE_TOP = 2.0, 2.6, 2.52
BOX_L, BOX_R, BOX_T, BOX_B = -0.25, 1.25, -0.02, 1.12
CAM = Vector((0, -6.5, 1.2))

# Niche.
ARCH_OUT_W, ARCH_OUT_H = 1.52, 2.36
ARCH_IN_W, ARCH_IN_H = 1.30, 2.22
RECESS_D = 0.32
TRACK_W, TRACK_H = 1.2, 2.14
# Podium.
PY = -0.62  # centre of the base, in front of the wall
BASE_W, BASE_D, BASE_H = 1.96, 0.94, 0.4
DRUM_R, DRUM_X, DRUM_Y = 0.56, 0.16, PY - 0.17
PLATTER_R = 0.76
PLATTER_TOP = BASE_H + 0.05

# Extents of the shadow planes exported for the live scene.
WALL_X, WALL_TOP = 1.75, 2.9
FLOOR_FRONT = -2.0

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
col = scene.collection


def srgb_to_lin(c):
    c = c / 255
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def srgb(r, g, b):
    return (srgb_to_lin(r), srgb_to_lin(g), srgb_to_lin(b))


# ---------- materials ----------
def principled(name, color, rough, metal=0.0, coat=0.0, aniso=0.0, bump=0.0, spec=0.5):
    m = bpy.data.materials.new(name)
    nt = m.node_tree
    p = nt.nodes["Principled BSDF"]
    p.inputs["Base Color"].default_value = (*color, 1)
    p.inputs["Roughness"].default_value = rough
    p.inputs["Metallic"].default_value = metal
    p.inputs["Coat Weight"].default_value = coat
    p.inputs["Anisotropic"].default_value = aniso
    p.inputs["Specular IOR Level"].default_value = spec
    if bump:
        # Fine plaster grain.
        n = nt.nodes.new("ShaderNodeTexNoise")
        n.inputs["Scale"].default_value = 180
        n.inputs["Detail"].default_value = 8
        b = nt.nodes.new("ShaderNodeBump")
        b.inputs["Strength"].default_value = bump
        b.inputs["Distance"].default_value = 0.002
        nt.links.new(n.outputs["Fac"], b.inputs["Height"])
        nt.links.new(b.outputs["Normal"], p.inputs["Normal"])
    return m


PLASTER = {"light": ((194, 184, 168), (186, 176, 160)), "dark": ((36, 33, 30), (32, 30, 27))}
M = {
    "plaster": principled("plaster", srgb(*PLASTER[THEME][0]), 0.9, bump=0.08),
    "plaster_back": principled("plaster_back", srgb(*PLASTER[THEME][1]), 0.92, bump=0.08),
    "steel": principled("steel", srgb(120, 118, 114), 0.35, metal=0.9, aniso=0.6),
    "steel_bright": principled("steel_bright", srgb(232, 230, 226), 0.15, metal=1.0),
    "anodized": principled("anodized", srgb(20, 20, 22), 0.22, metal=0.9, coat=0.6),
    "platter": principled("platter", srgb(12, 12, 14), 0.28, metal=0.6, spec=0.3),
    "pearl": principled("pearl", srgb(150, 144, 134) if THEME == "dark" else srgb(238, 232, 220), 0.18, metal=0.85, coat=0.6),
    "white": principled("white", (0.8, 0.8, 0.8), 0.9),
}


def select_only(ob):
    for o in scene.objects:
        o.select_set(False)
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob


def finish(ob, angle=40):
    """Applies modifiers (or converts a curve) and smooths, so what is baked is what is exported."""
    select_only(ob)
    bpy.ops.object.convert(target="MESH")
    for poly in ob.data.polygons:
        poly.use_smooth = True
    try:
        bpy.ops.object.shade_auto_smooth(angle=math.radians(angle))
        select_only(ob)
        bpy.ops.object.convert(target="MESH")
    except Exception:
        pass
    return ob


# ---------- shapes ----------
def arch_points(w, h, n=56, bottom=0.0):
    """Arch outline in (x, z): up the left side, over the half circle, down the right side."""
    r = w / 2
    pts = [(-r, bottom), (-r, h - r)]
    for k in range(1, n):
        a = math.pi - math.pi * k / n
        pts.append((r * math.cos(a), h - r + r * math.sin(a)))
    pts += [(r, h - r), (r, bottom)]
    return pts


def horseshoe(name, w_out, h_out, w_in, h_in, half_thick, bevel, y_front, mat):
    """A raised arch rim (outer outline, then the inner one back), extruded toward the camera with rounded edges."""
    pts = arch_points(w_out, h_out, bottom=-0.06) + list(reversed(arch_points(w_in, h_in, bottom=-0.06)))
    cu = bpy.data.curves.new(name, "CURVE")
    cu.dimensions = "2D"
    cu.fill_mode = "BOTH"
    cu.extrude = half_thick
    cu.bevel_depth = bevel
    cu.bevel_resolution = 4
    sp = cu.splines.new("POLY")
    sp.points.add(len(pts) - 1)
    for p, (x, z) in zip(sp.points, pts):
        p.co = (x, z, 0, 1)
    sp.use_cyclic_u = True
    ob = bpy.data.objects.new(name, cu)
    ob.rotation_euler = (math.pi / 2, 0, 0)
    ob.location = (0, y_front - (half_thick + bevel), 0)
    ob.data.materials.append(M[mat])
    col.objects.link(ob)
    bpy.context.view_layer.update()
    finish(ob, 50)
    select_only(ob)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    return ob


def niche():
    """Side walls, floor and back of the recess, open at the front, inner corners softened."""
    me = bpy.data.meshes.new("niche")
    bm = bmesh.new()
    pts = arch_points(ARCH_IN_W, ARCH_IN_H)
    front = [bm.verts.new((x, -0.03, z)) for x, z in pts]
    back = [bm.verts.new((x, RECESS_D, z)) for x, z in pts]
    for i in range(len(pts) - 1):
        bm.faces.new((front[i], front[i + 1], back[i + 1], back[i]))
    bm.faces.new((front[-1], front[0], back[0], back[-1]))
    bm.faces.new(list(reversed(back)))
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new("niche", me)
    ob.data.materials.append(M["plaster_back"])
    col.objects.link(ob)
    bev = ob.modifiers.new("bevel", "BEVEL")
    bev.width = 0.025
    bev.segments = 4
    bev.limit_method = "ANGLE"
    return finish(ob)


def prism(name, pts, y0, y1):
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    a = [bm.verts.new((x, y0, z)) for x, z in pts]
    b = [bm.verts.new((x, y1, z)) for x, z in pts]
    n = len(pts)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((a[i], a[j], b[j], b[i]))
    bm.faces.new(list(reversed(a)))
    bm.faces.new(b)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    col.objects.link(ob)
    return ob


def box(name, size, loc, mat, bevel=0.0, seg=6):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc)
    ob = bpy.context.active_object
    ob.name = name
    ob.scale = size
    bpy.ops.object.transform_apply(scale=True)
    ob.data.materials.append(M[mat])
    if bevel:
        m = ob.modifiers.new("bevel", "BEVEL")
        m.width = bevel
        m.segments = seg
    return finish(ob)


def cyl(name, r, z0, h, mat, x=0.0, y=0.0, bevel=0.0, seg=5, verts=128):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=r, depth=h, location=(x, y, z0 + h / 2))
    ob = bpy.context.active_object
    ob.name = name
    ob.data.materials.append(M[mat])
    if bevel:
        m = ob.modifiers.new("bevel", "BEVEL")
        m.width = bevel
        m.segments = seg
        m.limit_method = "ANGLE"
    return finish(ob, 30)


def planar_uv(ob, axis_u, axis_v, u0, u1, v0, v1):
    me = ob.data
    uv = me.uv_layers.new(name="UVMap")
    for loop in me.loops:
        co = me.vertices[loop.vertex_index].co
        uv.data[loop.index].uv = ((co[axis_u] - u0) / (u1 - u0), (co[axis_v] - v0) / (v1 - v0))


# ---------- build the set ----------
# Wall (front face only, with the arch opening) and floor in front of it. In bake mode these receive the shadows;
# in render mode they are shadow catchers, and larger.
wall_x, wall_top = (WALL_X, WALL_TOP) if MODE == "bake" else (7, 6)
bpy.ops.mesh.primitive_grid_add(x_subdivisions=8, y_subdivisions=8, size=1, location=(0, 0, wall_top / 2))
wall = bpy.context.active_object
wall.name = "wall_shadow"
wall.rotation_euler = (math.pi / 2, 0, 0)
wall.scale = (wall_x * 2, wall_top, 1)
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
cutter = prism("cutter", arch_points(ARCH_IN_W + 0.01, ARCH_IN_H + 0.005, bottom=-0.5), -1, 1)
mod = wall.modifiers.new("cut", "BOOLEAN")
mod.operation = "DIFFERENCE"
mod.solver = "EXACT"
mod.object = cutter
finish(wall)
bpy.data.objects.remove(cutter)
wall.data.materials.clear()  # the boolean leaves an empty slot behind
wall.data.materials.append(M["white"])

floor_x, floor_front = (WALL_X, FLOOR_FRONT) if MODE == "bake" else (8, -12)
bpy.ops.mesh.primitive_plane_add(size=1, location=(0, floor_front / 2, 0))
floor = bpy.context.active_object
floor.name = "floor_shadow"
floor.scale = (floor_x * 2, -floor_front, 1)
bpy.ops.object.transform_apply(location=True, scale=True)
floor.data.materials.append(M["white"])

niche()
horseshoe("frame", ARCH_OUT_W, ARCH_OUT_H, ARCH_IN_W - 0.02, ARCH_IN_H - 0.01, 0.014, 0.022, 0.0, "plaster")
horseshoe("track", TRACK_W + 0.02, TRACK_H + 0.01, TRACK_W - 0.02, TRACK_H - 0.01, 0.002, 0.008, RECESS_D, "plaster_back")

# Diamond on a small rounded mount at the crown.
bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=16, radius=0.05, location=(0, -0.045, ARCH_OUT_H - 0.005))
mount = bpy.context.active_object
mount.name = "gem_mount"
mount.scale = (1.2, 0.5, 0.8)
bpy.ops.object.transform_apply(scale=True)
mount.data.materials.append(M["plaster"])
finish(mount, 80)
me = bpy.data.meshes.new("gem")
bm = bmesh.new()
v = [bm.verts.new(p) for p in [(0, 0, 1), (0, 0, -1), (1, 0, 0), (-1, 0, 0), (0, -0.7, 0), (0, 0.7, 0)]]
for a, b in [(2, 4), (4, 3), (3, 5), (5, 2)]:
    bm.faces.new((v[0], v[a], v[b]))
    bm.faces.new((v[1], v[b], v[a]))
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
bm.to_mesh(me)
bm.free()
gem = bpy.data.objects.new("gem", me)
gem.scale = (0.055, 0.045, 0.08)
gem.location = (0, -0.08, ARCH_OUT_H + 0.05)
gem.data.materials.append(M["pearl"])
col.objects.link(gem)
select_only(gem)
bpy.ops.object.transform_apply(location=True, scale=True)

# Podium.
box("base", (BASE_W, BASE_D, BASE_H), (0, PY, BASE_H / 2), "steel", bevel=0.06, seg=8)
cyl("drum_foot", DRUM_R + 0.012, 0, 0.03, "steel_bright", x=DRUM_X, y=DRUM_Y, bevel=0.008)
cyl("drum", DRUM_R, 0.03, BASE_H - 0.045, "anodized", x=DRUM_X, y=DRUM_Y, bevel=0.012)
cyl("platter_rim", PLATTER_R + 0.015, BASE_H, 0.016, "steel_bright", y=PY, bevel=0.006)
cyl("platter", PLATTER_R, BASE_H + 0.016, PLATTER_TOP - BASE_H - 0.016, "platter", y=PY, bevel=0.01)

SET = ["niche", "frame", "track", "gem_mount", "gem", "base", "drum_foot", "drum", "platter_rim", "platter"]

# ---------- light ----------
world = bpy.data.worlds.new("world")
scene.world = world
world.use_nodes = True
wn = world.node_tree
env = wn.nodes.new("ShaderNodeTexEnvironment")
env.image = bpy.data.images.load(os.path.join(bpy.utils.system_resource("DATAFILES"), "studiolights", "world", "interior.exr"))
bg = wn.nodes["Background"]
bg.inputs["Strength"].default_value = 0.2
wn.links.new(env.outputs["Color"], bg.inputs["Color"])


def area(name, loc, target, size, energy, color):
    ld = bpy.data.lights.new(name, "AREA")
    ld.shape = "DISK"
    ld.size = size
    ld.energy = energy
    ld.color = color
    ob = bpy.data.objects.new(name, ld)
    ob.location = loc
    ob.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    col.objects.link(ob)


area("key", (-4.2, -3.6, 4.4), (0.2, 0, 0.9), 2.0, 1700, (1.0, 0.92, 0.82))
area("rim", (3.2, 1.5, 3.4), (0, -0.6, 0.6), 1.2, 260, (0.9, 0.94, 1.0))
area("fill", (4.5, -3.5, 1.8), (0, 0, 0.8), 4.0, 120, (0.92, 0.95, 1.0))
area("top", (0.4, -1.6, 4.4), (0, -0.5, 0), 2.6, 140, (1.0, 0.97, 0.92))

# ---------- camera: the live scene's resting view, cropped to the still's box ----------
D = -CAM.y
box_w = (BOX_R - BOX_L) * STAGE_W
box_h = (BOX_B - BOX_T) * STAGE_H
box_cz = STAGE_TOP - (BOX_T + BOX_B) / 2 * STAGE_H
HEIGHT = round(WIDTH * box_h / box_w)
cam_d = bpy.data.cameras.new("cam")
cam_d.sensor_fit = "HORIZONTAL"
cam_d.sensor_width = 36
cam_d.lens = 36 * D / box_w
cam_d.shift_y = (box_cz - CAM.z) / box_w
cam = bpy.data.objects.new("cam", cam_d)
cam.location = CAM
cam.rotation_euler = (math.pi / 2, 0, 0)
col.objects.link(cam)
scene.camera = cam

# ---------- render settings ----------
r = scene.render
r.engine = "CYCLES"
cy = scene.cycles
cy.samples = SAMPLES
cy.max_bounces = 8
try:
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "METAL" if sys.platform == "darwin" else "OPTIX"
    prefs.refresh_devices()
    for d in prefs.devices:
        d.use = True
    cy.device = "GPU"
except Exception as e:
    print("GPU not available, using CPU:", e)
os.makedirs(OUT, exist_ok=True)
scene.view_settings.view_transform = "Standard"


def stage_pct(p):
    c = world_to_camera_view(scene, cam, Vector(p))
    return (round((BOX_L + c.x * (BOX_R - BOX_L)) * 100, 2), round((BOX_T + (1 - c.y) * (BOX_B - BOX_T)) * 100, 2))


if MODE == "render":
    r.resolution_x, r.resolution_y = WIDTH, HEIGHT
    r.resolution_percentage = 100
    r.film_transparent = True
    r.image_settings.file_format = "PNG"
    r.image_settings.color_mode = "RGBA"
    r.image_settings.color_depth = "16"
    cy.use_denoising = True
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Base Contrast"
    # The catchers still show in reflections: give them the wall's plaster so the metal reflects the room.
    for ob in (wall, floor):
        ob.data.materials[0] = M["plaster"]
    wall.is_shadow_catcher = True
    floor.is_shadow_catcher = True
    r.filepath = os.path.join(OUT, f"stage-{THEME}.png")
    bpy.ops.render.render(write_still=True)
    info = {
        "floorLine": stage_pct((0, 0, 0))[1],
        "platterTop": stage_pct((0, PY, PLATTER_TOP)),
        "platterFront": stage_pct((0, PY - PLATTER_R, PLATTER_TOP)),
        "drumFrontBottom": stage_pct((DRUM_X, DRUM_Y - DRUM_R, 0)),
        "gemTop": stage_pct((0, -0.08, ARCH_OUT_H + 0.13)),
    }
    print("STAGE_JSON " + json.dumps(info))
    sys.exit(0)

# ---------- bake ----------
r.bake.margin = 16
r.bake.use_clear = True


def uv_unwrap(ob):
    select_only(ob)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.01)
    bpy.ops.object.mode_set(mode="OBJECT")


def bake(ob, size, kind, pass_filter=None):
    """Bakes into a float image through a temporary active image node; returns an (h, w, 4) linear array."""
    w, h = size
    img = bpy.data.images.new(f"{ob.name}-{kind}", w, h, alpha=True, float_buffer=True)
    added = []
    for slot in ob.material_slots:
        nt = slot.material.node_tree
        n = nt.nodes.new("ShaderNodeTexImage")
        n.image = img
        nt.nodes.active = n
        added.append((nt, n))
    select_only(ob)
    if pass_filter:
        bpy.ops.object.bake(type=kind, pass_filter=pass_filter)
    else:
        bpy.ops.object.bake(type=kind)
    a = np.empty(w * h * 4, np.float32)
    img.pixels.foreach_get(a)
    for nt, n in added:
        nt.nodes.remove(n)
    bpy.data.images.remove(img)
    return a.reshape(h, w, 4)


def blur(a, rad):
    """Separable box blur, twice (close to a Gaussian), over the first two axes."""
    for _ in range(2):
        for axis in (0, 1):
            pad = [(rad + 1, rad) if i == axis else (0, 0) for i in range(a.ndim)]
            c = np.cumsum(np.pad(a, pad, mode="edge"), axis=axis)
            n = c.shape[axis]
            a = (np.take(c, range(2 * rad + 1, n), axis=axis) - np.take(c, range(0, n - 2 * rad - 1), axis=axis)) / (2 * rad + 1)
    return a


def save_png(arr, path):
    """Writes an (h, w, 4) array of 0..1 values as they are (no colour transform)."""
    h, w = arr.shape[:2]
    img = bpy.data.images.new(os.path.basename(path), w, h, alpha=True)
    img.colorspace_settings.name = "Non-Color"
    img.pixels.foreach_set(np.clip(arr, 0, 1).astype(np.float32).ravel())
    img.filepath_raw = path
    img.file_format = "PNG"
    img.save()
    bpy.data.images.remove(img)


def lin_to_srgb(x):
    x = np.clip(x, 0, None)
    return np.where(x <= 0.0031308, x * 12.92, 1.055 * np.power(x, 1 / 2.4) - 0.055)


SIZES = {"niche": 1024, "frame": 1024, "track": 512, "gem_mount": 128}
for n in SIZES:
    uv_unwrap(scene.objects[n])
planar_uv(wall, 0, 2, -WALL_X, WALL_X, 0, WALL_TOP)
planar_uv(floor, 0, 1, -WALL_X, WALL_X, FLOOR_FRONT, 0)

# Shadows on the wall and floor: diffuse light with the set in place over the light without it.
cy.samples = 1024
SH = {"wall_shadow": (1024, round(1024 * WALL_TOP / (2 * WALL_X))), "floor_shadow": (1024, round(1024 * -FLOOR_FRONT / (2 * WALL_X)))}
lit = {n: bake(scene.objects[n], SH[n], "DIFFUSE", {"DIRECT", "INDIRECT"}) for n in SH}
for n in SET:
    scene.objects[n].hide_render = True
bare = {n: bake(scene.objects[n], SH[n], "DIFFUSE", {"DIRECT", "INDIRECT"}) for n in SH}
for n in SET:
    scene.objects[n].hide_render = False
EDGE = 0.1
for n in SH:
    a = blur(lit[n][..., :3].mean(axis=2), 3)
    b = blur(bare[n][..., :3].mean(axis=2), 3)
    shade = np.clip(1 - a / np.maximum(b, 1e-4), 0, 1)
    shade[b < 1e-4] = 0
    h, w = shade.shape
    u = np.linspace(0, 1, w)[None, :]
    v = np.linspace(0, 1, h)[:, None]
    fade = np.minimum(np.clip(u / EDGE, 0, 1), np.clip((1 - u) / EDGE, 0, 1))
    # The wall fades out at its top, the floor at its front (v runs bottom to top in the image).
    fade = fade * (np.clip((1 - v) / EDGE, 0, 1) if n == "wall_shadow" else np.clip(v / EDGE, 0, 1))
    out = np.zeros((h, w, 4))
    out[..., 0], out[..., 1], out[..., 2] = 0.16, 0.11, 0.07
    out[..., 3] = np.clip(shade * 1.15, 0, 1) * fade
    save_png(out, os.path.join(OUT, f"bake-{n}.png"))

# Plaster parts, per theme: full light, scaled so the frame's face matches the CSS wall colour of that theme.
cy.samples = 512
TARGET = {"light": (233, 227, 216), "dark": (46, 41, 37)}
for theme in ("light", "dark"):
    M["plaster"].node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (*srgb(*PLASTER[theme][0]), 1)
    M["plaster_back"].node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (*srgb(*PLASTER[theme][1]), 1)
    baked = {n: bake(scene.objects[n], (s, s), "COMBINED") for n, s in SIZES.items()}
    f = baked["frame"]
    face = f[f[..., 3] > 0.5][:, :3]
    # Soft film curve y = 1 - exp(-k x) per channel, with k set so the frame's median lands on the target colour:
    # highlights roll off instead of clipping, as in the still.
    target = np.array([srgb_to_lin(c) for c in TARGET[theme]])
    k = -np.log(1 - target) / np.median(face, axis=0)
    print("CURVE", theme, k)
    for n, a in baked.items():
        out = np.ones_like(a)
        out[..., :3] = lin_to_srgb(1 - np.exp(-blur(a[..., :3], 1) * k))
        save_png(out, os.path.join(OUT, f"bake-{n}-{theme}.png"))

# Geometry for the live scene.
for o in scene.objects:
    o.select_set(o.name in SET + ["wall_shadow", "floor_shadow"])
bpy.ops.export_scene.gltf(
    filepath=os.path.join(OUT, "set.glb"),
    export_format="GLB",
    use_selection=True,
    export_apply=True,
    export_yup=True,
    export_materials="PLACEHOLDER",
    export_texcoords=True,
    export_normals=True,
)
print("BAKE_DONE")
