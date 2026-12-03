"""Home hero studio set, rendered in Blender (Cycles): an arched niche set into a cream wall, a steel podium with a
black platter in front of it, soft studio light and real shadows.

The flat wall and the floor are shadow catchers: the PNG is transparent there except for the shadows, so it sits on
the CSS wall and floor of any width. The niche, its frame, the gem and the podium render solid.

Run (macOS / Windows, Blender 5.x on PATH):
  blender -b -P scripts/blender/hero-stage.py -- --theme light --out <dir> [--samples 192] [--width 1500]
Then `node scripts/blender/hero-stage-webp.mjs <dir>` turns the PNGs into public/hero/*.webp.

The image box is the hero stage (`.hero-stage`) widened to [-25%, 125%] across and [-2%, 108%] down. The script
prints where the floor line, platter and arch land in stage percentages (STAGE_JSON) for the CSS slots.
"""

import json
import math
import os
import sys

import bmesh
import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector

args = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []


def arg(name, default):
    return args[args.index(name) + 1] if name in args else default


THEME = arg("--theme", "light")
OUT = arg("--out", os.path.join(os.getcwd(), "hero-render"))
SAMPLES = int(arg("--samples", "192"))
WIDTH = int(arg("--width", "1500"))
DARK = THEME == "dark"

# Image box in stage units: x from -0.25 to 1.25, y from -0.02 to 1.08 (stage aspect 4:5.2).
BOX_W, BOX_H = 1.5, 1.1
ASPECT = (BOX_H * 5.2) / (BOX_W * 4)
HEIGHT = round(WIDTH * ASPECT)

# Set dimensions (metres). Wall front at y = 0, floor at z = 0, camera looks along +y.
ARCH_OUT_W, ARCH_OUT_H = 1.52, 2.36
ARCH_IN_W, ARCH_IN_H = 1.30, 2.22
RECESS_D = 0.32
TRACK_W, TRACK_H = 1.2, 2.14

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


# ---------- materials ----------
def principled(name, color, rough, metal=0.0, coat=0.0, aniso=0.0, bump=0.0):
    m = bpy.data.materials.new(name)
    nt = m.node_tree
    p = nt.nodes["Principled BSDF"]
    p.inputs["Base Color"].default_value = (*color, 1)
    p.inputs["Roughness"].default_value = rough
    p.inputs["Metallic"].default_value = metal
    p.inputs["Coat Weight"].default_value = coat
    p.inputs["Anisotropic"].default_value = aniso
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


def srgb(r, g, b):
    f = lambda c: (c / 255) / 12.92 if c / 255 <= 0.04045 else (((c / 255) + 0.055) / 1.055) ** 2.4
    return (f(r), f(g), f(b))


plaster = principled("plaster", srgb(36, 33, 30) if DARK else srgb(194, 184, 168), 0.9, bump=0.08)
plaster_back = principled("plaster-back", srgb(32, 30, 27) if DARK else srgb(186, 176, 160), 0.92, bump=0.08)
steel = principled("steel", srgb(128, 126, 122), 0.32, metal=1.0, aniso=0.55)
steel_bright = principled("steel-bright", srgb(232, 230, 226), 0.14, metal=1.0)
dark_metal = principled("dark-metal", srgb(26, 26, 28), 0.32, metal=0.9, coat=0.4)
groove = principled("groove", srgb(10, 10, 11), 0.6, metal=0.4)
obsidian = principled("obsidian", srgb(7, 7, 8), 0.38, metal=0.0, coat=0.0)
obsidian.node_tree.nodes["Principled BSDF"].inputs["Specular IOR Level"].default_value = 0.12
pearl = principled("pearl", srgb(238, 232, 220) if not DARK else srgb(150, 144, 134), 0.18, metal=0.85, coat=0.6)
catcher = principled("catcher", srgb(200, 200, 200), 0.9)


def link(obj, mat):
    obj.data.materials.append(mat)
    scene.collection.objects.link(obj)
    return obj


def smooth(obj, angle=35):
    for poly in obj.data.polygons:
        poly.use_smooth = True
    try:
        bpy.context.view_layer.objects.active = obj
        obj.select_set(True)
        bpy.ops.object.shade_auto_smooth(angle=math.radians(angle))
        obj.select_set(False)
    except Exception:
        pass


# ---------- shapes ----------
def arch_points(w, h, n=72, bottom=0.0):
    """Arch outline in (x, z): up the left side, over the half circle, down the right side."""
    r = w / 2
    pts = [(-r, bottom), (-r, h - r)]
    for k in range(1, n):
        a = math.pi - math.pi * k / n
        pts.append((r * math.cos(a), h - r + r * math.sin(a)))
    pts += [(r, h - r), (r, bottom)]
    return pts


def horseshoe_curve(name, w_out, h_out, w_in, h_in, half_thick, bevel, y_front, mat):
    """A raised arch rim (outer outline, then the inner one back), extruded toward the camera with rounded edges."""
    outer = arch_points(w_out, h_out, bottom=-0.06)
    inner = list(reversed(arch_points(w_in, h_in, bottom=-0.06)))
    cu = bpy.data.curves.new(name, "CURVE")
    cu.dimensions = "2D"
    cu.fill_mode = "BOTH"
    cu.extrude = half_thick
    cu.bevel_depth = bevel
    cu.bevel_resolution = 6
    sp = cu.splines.new("POLY")
    pts = outer + inner
    sp.points.add(len(pts) - 1)
    for p, (x, z) in zip(sp.points, pts):
        p.co = (x, z, 0, 1)
    sp.use_cyclic_u = True
    ob = bpy.data.objects.new(name, cu)
    ob.rotation_euler = (math.pi / 2, 0, 0)
    ob.location = (0, y_front - (half_thick + bevel), 0)
    link(ob, mat)
    bpy.context.view_layer.update()
    # Make it a mesh so it can be smoothed like everything else.
    bpy.context.view_layer.objects.active = ob
    ob.select_set(True)
    bpy.ops.object.convert(target="MESH")
    ob.select_set(False)
    smooth(ob, 50)
    return ob


def niche_cavity():
    """Side walls, floor and back of the recess, open at the front."""
    me = bpy.data.meshes.new("niche")
    bm = bmesh.new()
    pts = arch_points(ARCH_IN_W, ARCH_IN_H)
    front = [bm.verts.new((x, -0.03, z)) for x, z in pts]
    back = [bm.verts.new((x, RECESS_D, z)) for x, z in pts]
    for i in range(len(pts) - 1):
        bm.faces.new((front[i], front[i + 1], back[i + 1], back[i]))
    bm.faces.new((front[-1], front[0], back[0], back[-1]))  # niche floor
    bm.faces.new(list(reversed(back)))
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new("niche", me)
    link(ob, plaster_back)
    # Soften the inner corners a touch.
    bev = ob.modifiers.new("bevel", "BEVEL")
    bev.width = 0.02
    bev.segments = 4
    bev.limit_method = "ANGLE"
    smooth(ob, 40)
    return ob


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
    scene.collection.objects.link(ob)
    return ob


def box(name, size, loc, mat, bevel=0.0, seg=6):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc)
    ob = bpy.context.active_object
    ob.name = name
    ob.scale = size
    bpy.ops.object.transform_apply(scale=True)
    ob.data.materials.append(mat)
    if bevel:
        m = ob.modifiers.new("bevel", "BEVEL")
        m.width = bevel
        m.segments = seg
    smooth(ob)
    return ob


def cyl(name, r, z0, h, mat, bevel=0.0, y=0.0, seg=6):
    bpy.ops.mesh.primitive_cylinder_add(vertices=192, radius=r, depth=h, location=(0, y, z0 + h / 2))
    ob = bpy.context.active_object
    ob.name = name
    ob.data.materials.append(mat)
    if bevel:
        m = ob.modifiers.new("bevel", "BEVEL")
        m.width = bevel
        m.segments = seg
        m.limit_method = "ANGLE"
    smooth(ob, 30)
    return ob


# ---------- the set ----------
# Flat wall (shadow catcher) with the arch opening cut through it.
wall = box("wall", (14, 0.04, 9), (0, 0.02, 4.5), catcher)
cutter = prism("cutter", arch_points(ARCH_IN_W + 0.01, ARCH_IN_H + 0.005, bottom=-0.5), -1, 1)
mod = wall.modifiers.new("cut", "BOOLEAN")
mod.operation = "DIFFERENCE"
mod.solver = "EXACT"
mod.object = cutter
bpy.context.view_layer.objects.active = wall
bpy.ops.object.modifier_apply(modifier="cut")
bpy.data.objects.remove(cutter)
wall.is_shadow_catcher = True

# Floor in front of the wall (shadow catcher).
bpy.ops.mesh.primitive_plane_add(size=1, location=(0, -6, 0))
floor = bpy.context.active_object
floor.scale = (16, 12, 1)
floor.data.materials.append(catcher)
floor.is_shadow_catcher = True

niche_cavity()
frame = horseshoe_curve("frame", ARCH_OUT_W, ARCH_OUT_H, ARCH_IN_W - 0.02, ARCH_IN_H - 0.01, 0.014, 0.02, 0.0, plaster)
track = horseshoe_curve("track", TRACK_W + 0.02, TRACK_H + 0.01, TRACK_W - 0.02, TRACK_H - 0.01, 0.002, 0.008, RECESS_D, plaster_back)

# Diamond at the crown.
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
gem.scale = (0.06, 0.05, 0.085)
gem.location = (0, -0.06, ARCH_OUT_H + 0.01)
link(gem, pearl)

# Podium: two brushed-steel slabs with a dark seam, a dark drum, a black glass platter with a bright rim.
PY = -0.62
box("base-lo", (1.72, 0.86, 0.15), (0, PY, 0.075), steel, bevel=0.035)
box("seam", (1.68, 0.82, 0.03), (0, PY, 0.16), groove)
box("base-hi", (1.72, 0.86, 0.11), (0, PY, 0.225), steel, bevel=0.035)
box("panel-line", (0.006, 0.004, 0.24), (-0.36, PY - 0.431, 0.14), groove)
cyl("drum-foot", 0.64, 0.28, 0.012, steel_bright, bevel=0.004, y=PY)
cyl("drum", 0.62, 0.292, 0.07, dark_metal, bevel=0.01, y=PY)
cyl("platter", 0.67, 0.362, 0.034, obsidian, bevel=0.008, y=PY)
bpy.ops.mesh.primitive_torus_add(major_radius=0.67, minor_radius=0.005, major_segments=256, minor_segments=12, location=(0, PY, 0.394))
rim = bpy.context.active_object
rim.data.materials.append(steel_bright)
smooth(rim, 60)
PLATTER_TOP = 0.396

# ---------- light ----------
world = bpy.data.worlds.new("world")
scene.world = world
world.use_nodes = True
wn = world.node_tree
env = wn.nodes.new("ShaderNodeTexEnvironment")
hdr_dir = os.path.join(os.path.dirname(bpy.app.binary_path), "..", "Resources", f"{bpy.app.version[0]}.{bpy.app.version[1]}", "datafiles", "studiolights", "world")
if not os.path.isdir(hdr_dir):
    hdr_dir = os.path.join(bpy.utils.system_resource("DATAFILES"), "studiolights", "world")
env.image = bpy.data.images.load(os.path.join(hdr_dir, "interior.exr"))
bg = wn.nodes["Background"]
bg.inputs["Strength"].default_value = 0.08 if DARK else 0.2
wn.links.new(env.outputs["Color"], bg.inputs["Color"])


def area(name, loc, target, size, energy, color):
    ld = bpy.data.lights.new(name, "AREA")
    ld.shape = "DISK"
    ld.size = size
    ld.energy = energy
    ld.color = color
    ob = bpy.data.objects.new(name, ld)
    ob.location = loc
    d = Vector(target) - Vector(loc)
    ob.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(ob)


k = 0.45 if DARK else 1.0
area("key", (-4.2, -3.6, 4.4), (0.2, 0, 0.9), 2.0, 1700 * k, (1.0, 0.92, 0.82))
area("fill", (4.5, -3.5, 1.8), (0, 0, 0.8), 4.0, 120 * k, (0.92, 0.95, 1.0))
area("top", (0.4, -1.6, 4.4), (0, -0.5, 0), 2.6, 140 * k, (1.0, 0.97, 0.92))

# ---------- camera ----------
cam_d = bpy.data.cameras.new("cam")
cam_d.lens = 96
cam_d.sensor_fit = "HORIZONTAL"
cam_d.sensor_width = 36
cam = bpy.data.objects.new("cam", cam_d)
cam.location = (0, -8, 1.9)
cam_d.shift_y = (1.08 - 1.9) / 3.0
cam.rotation_euler = (math.pi / 2, 0, 0)
scene.collection.objects.link(cam)
scene.camera = cam

# ---------- render ----------
r = scene.render
r.engine = "CYCLES"
r.resolution_x, r.resolution_y = WIDTH, HEIGHT
r.resolution_percentage = 100
r.film_transparent = True
r.image_settings.file_format = "PNG"
r.image_settings.color_mode = "RGBA"
r.image_settings.color_depth = "16"
scene.view_settings.view_transform = "AgX"
scene.view_settings.look = "AgX - Base Contrast"
scene.view_settings.exposure = 0.0
cy = scene.cycles
cy.samples = SAMPLES
cy.use_denoising = True
cy.max_bounces = 8
try:
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "METAL" if sys.platform == "darwin" else "OPTIX"
    prefs.refresh_devices()
    print("DEVICES", [(d.name, d.type) for d in prefs.devices])
    for d in prefs.devices:
        d.use = True
    cy.device = "GPU"
except Exception as e:
    print("GPU not available, using CPU:", e)

os.makedirs(OUT, exist_ok=True)
r.filepath = os.path.join(OUT, f"stage-{THEME}.png")
bpy.ops.render.render(write_still=True)


# ---------- where things land, in stage percentages ----------
def stage(p):
    c = world_to_camera_view(scene, cam, Vector(p))
    return (round((c.x * BOX_W - 0.25) * 100, 2), round(((1 - c.y) * BOX_H - 0.02) * 100, 2))


info = {
    "floorLine": stage((0, 0, 0))[1],
    "platterTop": stage((0, PY, PLATTER_TOP)),
    "platterFront": stage((0, PY - 0.67, PLATTER_TOP)),
    "platterBack": stage((0, PY + 0.67, PLATTER_TOP)),
    "platterLeft": stage((-0.67, PY, PLATTER_TOP)),
    "platterRight": stage((0.67, PY, PLATTER_TOP)),
    "podiumLeftBottom": stage((-0.86, PY - 0.43, 0)),
    "podiumRightBottom": stage((0.86, PY - 0.43, 0)),
    "archInnerLeft": stage((-ARCH_IN_W / 2, 0, 1.2)),
    "archInnerRight": stage((ARCH_IN_W / 2, 0, 1.2)),
    "archInnerTop": stage((0, 0, ARCH_IN_H)),
    "gem": stage((0, -0.06, ARCH_OUT_H)),
}
print("STAGE_JSON " + json.dumps(info))
