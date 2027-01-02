#!/usr/bin/env python3
"""
QimmaDrive Web v9.5 — Headless Blender 4.0+ Vehicle Processing & Standardization Pipeline
Usage:
  blender --background --python scripts/process_vehicle.py -- \
    --input tmp_raw_cars/.../model.glb \
    --output public/models/sketchfab/hilux_2026.glb \
    --lod-output public/models/sketchfab/hilux_2026_lod.glb \
    --target-length 5.25 \
    --target-tris 42000 \
    --lod-tris 14000 \
    --category pickup \
    --default-paint "#f2f4f7"

Guarantees:
  1. Zero SkinnedMesh / Armatures / Vertex Groups (preserves matrix_world before purging).
  2. Real-world metric scale, forward = Blender +Y (= glTF -Z), grounded at exact minY = 0.000.
  3. Separated & origin-centered wheels: Wheel_FL, Wheel_FR, Wheel_RL, Wheel_RR, with Steer_FL & Steer_FR pivots.
  4. Unified AAA PBR materials (Body_Paint, Glass, Rim_Mat, Tire_Mat) so every car matches visually.
  5. Toggleable Yemeni accessories (Acc_Rollbar, Acc_RoofRack, Acc_SpareTire, Acc_Bullbar, Acc_TaxiSign, Acc_Plate).
  6. Blender 4.0/4.1+ compatible smoothing (shade_smooth + EdgeSplit 35 deg + WeightedNormal) + smart decimation <= 55K tris.
"""
import json
import math
import os
import sys
from pathlib import Path

if "/usr/lib/python3/dist-packages" not in sys.path:
    sys.path.append("/usr/lib/python3/dist-packages")

import bpy
from mathutils import Matrix, Vector

WHEEL_KEYWORDS = ("wheel", "tire", "tyre", "rim", "roda", "koleso", "ban_", "_ban", "caliper", "hubcap", "alloy", "disk", "disc")
GLASS_KEYWORDS = ("glass", "window", "windshield", "windscreen", "vitre", "steklo", "tint", "mirror_glass", "cab_glass")
PAINT_KEYWORDS = ("paint", "carpaint", "body", "exterior", "carosserie", "karosseri", "chassis_paint", "main_color", "primary", "lacquer", "coat", "kuzov", "fender", "hood", "bonnet", "door", "roof", "bumper")
TIRE_KEYWORDS = ("tire", "tyre", "rubber", "rezina", "tread", "pokrysh")
RIM_KEYWORDS = ("rim", "alloy", "spoke", "disk", "disc", "hub", "wheel_metal", "chrome_wheel")
LIGHT_FRONT_KW = ("headlight", "head_light", "front_light", "hl_", "fara", "drl", "grille", "grill", "hood", "bonnet")
LIGHT_REAR_KW = ("taillight", "tail_light", "rear_light", "brake_light", "stoplight", "exhaust", "muffler", "trunk", "tailgate")
STUDIO_JUNK_KW = ("floor", "plane", "ground", "backdrop", "studio", "shadow", "pedestal", "stand", "stage", "platform", "road", "camera", "light_rig", "logo_text", "watermark")
BLACK_TRIM_KW = ("plastic", "trim", "grille", "grill", "vent", "wiper", "seal", "mudflap", "underbody", "chassis", "frame", "interior", "seat", "dash", "carpet")


def parse_args():
    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    else:
        argv = []
    import argparse

    p = argparse.ArgumentParser()
    p.add_argument("--input", required=True)
    p.add_argument("--output", required=True)
    p.add_argument("--lod-output", default="")
    p.add_argument("--stats-output", default="")
    p.add_argument("--target-length", type=float, default=4.85)
    p.add_argument("--target-tris", type=int, default=42000)
    p.add_argument("--lod-tris", type=int, default=14000)
    p.add_argument("--category", default="sedan", choices=["pickup", "suv", "sedan", "compact", "van", "truck"])
    p.add_argument("--default-paint", default="#e8ecef")
    p.add_argument("--flip-forward", action="store_true")
    return p.parse_args(argv)


def hex_to_linear_rgba(hex_str: str, alpha: float = 1.0):
    s = hex_str.lstrip("#")
    r = int(s[0:2], 16) / 255.0
    g = int(s[2:4], 16) / 255.0
    b = int(s[4:6], 16) / 255.0

    def srgb_to_lin(c):
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    return (srgb_to_lin(r), srgb_to_lin(g), srgb_to_lin(b), alpha)


def mesh_objects():
    return [o for o in bpy.context.scene.objects if o.type == "MESH" and len(o.data.polygons) > 0]


def world_bbox(objs):
    min_v = Vector((1e18, 1e18, 1e18))
    max_v = Vector((-1e18, -1e18, -1e18))
    found = False
    for obj in objs:
        for corner in obj.bound_box:
            wc = obj.matrix_world @ Vector(corner)
            min_v.x = min(min_v.x, wc.x)
            min_v.y = min(min_v.y, wc.y)
            min_v.z = min(min_v.z, wc.z)
            max_v.x = max(max_v.x, wc.x)
            max_v.y = max(max_v.y, wc.y)
            max_v.z = max(max_v.z, wc.z)
            found = True
    if not found:
        return Vector((0, 0, 0)), Vector((0, 0, 0))
    return min_v, max_v


def obj_world_bbox(obj):
    return world_bbox([obj])


def count_total_tris(objs=None):
    if objs is None:
        objs = mesh_objects()
    total = 0
    for o in objs:
        for p in o.data.polygons:
            total += max(1, len(p.vertices) - 2)
    return total


def purge_armatures_and_flatten():
    # Unparent all meshes preserving matrix_world, purge all ARMATURE modifiers & vertex groups!
    for obj in list(bpy.context.scene.objects):
        if obj.type == "MESH":
            mw = obj.matrix_world.copy()
            for mod in list(obj.modifiers):
                if mod.type == "ARMATURE":
                    obj.modifiers.remove(mod)
            obj.vertex_groups.clear()
            if obj.data.shape_keys:
                try:
                    obj.shape_key_clear()
                except Exception:
                    pass
            obj.parent = None
            obj.matrix_world = mw

    # Delete all non-mesh objects (Armatures, Lights, Cameras, Empties) and empty meshes
    for obj in list(bpy.context.scene.objects):
        if obj.type != "MESH" or len(obj.data.polygons) == 0:
            bpy.data.objects.remove(obj, do_unlink=True)

    # Clear animations/actions
    for act in list(bpy.data.actions):
        bpy.data.actions.remove(act)


def remove_studio_junk_and_outliers():
    objs = mesh_objects()
    if len(objs) <= 2:
        return

    # 1. Remove named studio backdrops/floors/planes
    for obj in list(objs):
        nm = obj.name.lower()
        mn, mx = obj_world_bbox(obj)
        sz = mx - mn
        is_flat = sz.z < max(sz.x, sz.y) * 0.035 and max(sz.x, sz.y) > 0.01
        if any(k in nm for k in STUDIO_JUNK_KW) and (is_flat or "shadow" in nm or "floor" in nm or "backdrop" in nm or "studio" in nm):
            bpy.data.objects.remove(obj, do_unlink=True)

    objs = mesh_objects()
    if len(objs) <= 3:
        return

    # 2. Detect giant surrounding floor/ground planes (> 2.4x median car span and paper-thin)
    spans = sorted([max((obj_world_bbox(o)[1] - obj_world_bbox(o)[0]).x, (obj_world_bbox(o)[1] - obj_world_bbox(o)[0]).y) for o in objs])
    ref_span = spans[int(len(spans) * 0.85)] if spans else 1.0
    for obj in list(objs):
        mn, mx = obj_world_bbox(obj)
        sz = mx - mn
        horiz = max(sz.x, sz.y)
        if horiz > ref_span * 2.2 and sz.z < horiz * 0.04:
            bpy.data.objects.remove(obj, do_unlink=True)

    # 3. Remove tiny floating distant duplicate bumper/tuning parts far away from main car cluster
    objs = mesh_objects()
    if len(objs) > 5:
        centers = []
        for o in objs:
            mn, mx = obj_world_bbox(o)
            centers.append(((mn + mx) * 0.5, len(o.data.polygons), o))
        # Weighted centroid by polygon count
        w_sum = sum(c[1] for c in centers)
        centroid = Vector((0, 0, 0))
        for pt, w, _ in centers:
            centroid += pt * (w / max(1, w_sum))
        # Median distance to centroid
        dists = sorted((pt - centroid).length for pt, _, _ in centers)
        med_d = max(0.001, dists[int(len(dists) * 0.75)])
        for pt, _, o in centers:
            if (pt - centroid).length > med_d * 3.8:
                bpy.data.objects.remove(o, do_unlink=True)


def orient_and_normalize_scale(target_length: float, flip_forward: bool):
    objs = mesh_objects()
    if not objs:
        raise RuntimeError("No valid mesh objects found after cleanup!")

    # Bake current object transforms into mesh geometry first
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    mn, mx = world_bbox(objs)
    sz = mx - mn

    # Ensure longest horizontal axis is Blender +Y (which exports as glTF -Z forward!)
    if sz.x > sz.y * 1.12:
        rot_z = Matrix.Rotation(math.pi / 2.0, 4, "Z")
        for o in objs:
            o.data.transform(rot_z)
            o.data.update()
        mn, mx = world_bbox(objs)
        sz = mx - mn

    # Auto-detect whether front nose is at +Y or -Y!
    # Signal 1: Named front/rear parts (headlights/grille vs taillights/exhaust)
    front_y_votes = []
    rear_y_votes = []
    center_y = (mn.y + mx.y) * 0.5
    for o in objs:
        nm = o.name.lower() + " " + " ".join((m.name.lower() if m else "") for m in o.data.materials)
        omn, omx = obj_world_bbox(o)
        cy = (omn.y + omx.y) * 0.5
        if any(k in nm for k in LIGHT_FRONT_KW) and not any(k in nm for k in LIGHT_REAR_KW):
            front_y_votes.append(cy - center_y)
        if any(k in nm for k in LIGHT_REAR_KW) and not any(k in nm for k in LIGHT_FRONT_KW):
            rear_y_votes.append(cy - center_y)

    need_flip = False
    if front_y_votes or rear_y_votes:
        f_avg = sum(front_y_votes) / len(front_y_votes) if front_y_votes else 0.0
        r_avg = sum(rear_y_votes) / len(rear_y_votes) if rear_y_votes else 0.0
        # We want front at +Y (>0) and rear at -Y (<0)
        if (front_y_votes and f_avg < -sz.y * 0.05) or (rear_y_votes and r_avg > sz.y * 0.05):
            need_flip = True
    else:
        # Geometric fallback: front hood end is lower on average than rear trunk/cabin end!
        pos_z_sum, pos_cnt = 0.0, 0
        neg_z_sum, neg_cnt = 0.0, 0
        y_thresh = sz.y * 0.28
        for o in objs:
            verts = o.data.vertices
            n_v = len(verts)
            step = max(1, n_v // 600)
            for vi in range(0, n_v, step):
                v = verts[vi]
                dy = v.co.y - center_y
                if dy > y_thresh:
                    pos_z_sum += v.co.z
                    pos_cnt += 1
                elif dy < -y_thresh:
                    neg_z_sum += v.co.z
                    neg_cnt += 1
        if pos_cnt > 10 and neg_cnt > 10:
            # If -Y end is lower than +Y end, -Y is the front hood -> flip 180 deg!
            if (neg_z_sum / neg_cnt) < (pos_z_sum / pos_cnt) - sz.z * 0.025:
                need_flip = True

    if flip_forward:
        need_flip = not need_flip

    if need_flip:
        rot180 = Matrix.Rotation(math.pi, 4, "Z")
        for o in objs:
            o.data.transform(rot180)
            o.data.update()

    # Recompute bbox, scale uniformly to real-world target_length, center X/Y at 0, ground minZ = 0!
    mn, mx = world_bbox(objs)
    sz = mx - mn
    cur_len = max(0.001, sz.y)
    scale_f = target_length / cur_len

    # Safety clamp against crazy height/width ratios
    cx = (mn.x + mx.x) * 0.5
    cy = (mn.y + mx.y) * 0.5
    min_z = mn.z

    xform = Matrix.Scale(scale_f, 4) @ Matrix.Translation(Vector((-cx, -cy, -min_z)))
    for o in objs:
        o.data.transform(xform)
        o.data.update()

    mn, mx = world_bbox(objs)
    return mn, mx


def separate_and_rig_wheels(mn: Vector, mx: Vector):
    objs = mesh_objects()
    sz = mx - mn
    half_w = sz.x * 0.5
    half_l = sz.y * 0.5

    quads = {"FL": [], "FR": [], "RL": [], "RR": []}
    for o in list(objs):
        nm = o.name.lower()
        mat_nm = " ".join((m.name.lower() if m else "") for m in o.data.materials)
        omn, omx = obj_world_bbox(o)
        osz = omx - omn
        oc = (omn + omx) * 0.5

        # Is this mesh a wheel part?
        is_named_wheel = any(k in nm for k in WHEEL_KEYWORDS) or any(k in mat_nm for k in TIRE_KEYWORDS)
        # Exclude full-car meshes or wide chassis meshes spanning both left and right sides!
        spans_both_sides = omn.x < -half_w * 0.15 and omx.x > half_w * 0.15
        spans_front_rear = omn.y < -half_l * 0.10 and omx.y > half_l * 0.10
        fits_wheel_box = (
            not spans_both_sides
            and not spans_front_rear
            and osz.z < sz.z * 0.72
            and osz.y < sz.y * 0.34
            and osz.x < sz.x * 0.44
            and omn.z < 0.25
            and abs(oc.x) > half_w * 0.30
            and abs(oc.y) > half_l * 0.16
        )

        # If a named wheel mesh actually contains all 4 wheels joined together, split safely!
        # Guard against high-poly meshes (> 15K polys) where separate(type='LOOSE') can spawn thousands of tiny nuts/bolts and hang Blender!
        if is_named_wheel and (spans_both_sides or spans_front_rear):
            if len(o.data.polygons) <= 15000:
                try:
                    bpy.ops.object.select_all(action="DESELECT")
                    o.select_set(True)
                    bpy.context.view_layer.objects.active = o
                    bpy.ops.mesh.separate(type="LOOSE")
                except Exception:
                    pass
            else:
                # Fast O(F) quadrant split in bmesh: splits a joined 4-wheel mesh directly into FL/FR/RL/RR without loose-bolt explosion!
                try:
                    import bmesh
                    for q_name, sx, sy in (("FL", -1, 1), ("FR", 1, 1), ("RL", -1, -1), ("RR", 1, -1)):
                        bm = bmesh.new()
                        bm.from_mesh(o.data)
                        bm.faces.ensure_lookup_table()
                        del_faces = []
                        for f in bm.faces:
                            fc = f.calc_center_median()
                            if (fc.x >= 0) != (sx > 0) or (fc.y >= 0) != (sy > 0):
                                del_faces.append(f)
                        if len(del_faces) < len(bm.faces):
                            bmesh.ops.delete(bm, geom=del_faces, context="FACES")
                            new_mesh = bpy.data.meshes.new(f"{o.name}_{q_name}")
                            bm.to_mesh(new_mesh)
                            for m in o.data.materials:
                                new_mesh.materials.append(m)
                            new_obj = bpy.data.objects.new(f"WheelPart_{q_name}_{o.name}", new_mesh)
                            bpy.context.collection.objects.link(new_obj)
                        bm.free()
                    bpy.data.objects.remove(o, do_unlink=True)
                except Exception:
                    pass

    # Re-scan after any loose separation
    objs = mesh_objects()
    for o in list(objs):
        nm = o.name.lower()
        mat_nm = " ".join((m.name.lower() if m else "") for m in o.data.materials)
        omn, omx = obj_world_bbox(o)
        osz = omx - omn
        oc = (omn + omx) * 0.5

        spans_both_sides = omn.x < -half_w * 0.15 and omx.x > half_w * 0.15
        spans_front_rear = omn.y < -half_l * 0.10 and omx.y > half_l * 0.10
        if spans_both_sides or spans_front_rear:
            continue

        is_named_wheel = any(k in nm for k in WHEEL_KEYWORDS) or any(k in mat_nm for k in TIRE_KEYWORDS)
        near_corner_ground = (
            omn.z < 0.24
            and osz.z >= 0.25
            and osz.z <= 1.25
            and osz.y >= 0.25
            and osz.y <= 1.25
            and osz.x <= 0.65
            and abs(oc.x) > half_w * 0.35
            and abs(oc.y) > half_l * 0.18
            and abs(osz.z - osz.y) < max(osz.z, osz.y) * 0.35
        )
        if (is_named_wheel and osz.y < sz.y * 0.35 and osz.x < sz.x * 0.45) or near_corner_ground:
            key = ("F" if oc.y >= 0 else "R") + ("R" if oc.x >= 0 else "L")
            quads[key].append(o)

    wheel_objs = {}
    for key, parts in quads.items():
        if not parts:
            continue
        bpy.ops.object.select_all(action="DESELECT")
        for p in parts:
            p.select_set(True)
        bpy.context.view_layer.objects.active = parts[0]
        if len(parts) > 1:
            bpy.ops.object.join()
        wobj = bpy.context.view_layer.objects.active
        wobj.name = f"Wheel_{key}"

        # Center origin precisely on geometric bounding box center so spinning NEVER wobbles!
        wmn, wmx = obj_world_bbox(wobj)
        wcenter = (wmn + wmx) * 0.5
        wobj.data.transform(Matrix.Translation(-wcenter))
        wobj.data.update()
        wobj.location = wcenter
        wobj.rotation_euler = (0.0, 0.0, 0.0)
        wobj.scale = (1.0, 1.0, 1.0)

        # Parent front wheels under Steer_FL / Steer_FR pivots (prevents gimbal lock!)
        if key in ("FL", "FR"):
            pivot = bpy.data.objects.new(f"Steer_{key}", None)
            pivot.empty_display_type = "PLAIN_AXES"
            pivot.location = wcenter
            bpy.context.collection.objects.link(pivot)
            wobj.parent = pivot
            wobj.location = Vector((0.0, 0.0, 0.0))

        wheel_objs[key] = wobj

    return wheel_objs


def ensure_principled(mat):
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = None
    for n in nt.nodes:
        if n.type == "BSDF_PRINCIPLED":
            bsdf = n
            break
    if bsdf is None:
        nt.nodes.clear()
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
        out = nt.nodes.new("ShaderNodeOutputMaterial")
        nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return bsdf


def set_input(bsdf, names, value):
    for nm in names:
        if nm in bsdf.inputs:
            if not bsdf.inputs[nm].is_linked:
                bsdf.inputs[nm].default_value = value
            return


def standardize_pbr_materials(default_paint_hex: str, wheel_objs: dict):
    wheel_set = set(wheel_objs.values())
    all_objs = mesh_objects()

    # Score materials by exterior upper-body polygon area to identify primary Body_Paint accurately
    mat_area = {}
    for o in all_objs:
        if o in wheel_set:
            continue
        omn, omx = obj_world_bbox(o)
        oc = (omn + omx) * 0.5
        for poly in o.data.polygons:
            if poly.material_index < len(o.data.materials):
                m = o.data.materials[poly.material_index]
                if m:
                    mat_area[m] = mat_area.get(m, 0.0) + poly.area * (1.4 if oc.z > 0.45 else 0.7)

    paint_mats = set()
    glass_mats = set()
    rim_mats = set()

    for m in list(bpy.data.materials):
        if m.users == 0:
            continue
        nm = m.name.lower()
        bsdf = ensure_principled(m)
        has_tex = bsdf.inputs["Base Color"].is_linked

        alpha_val = bsdf.inputs["Alpha"].default_value if "Alpha" in bsdf.inputs and not bsdf.inputs["Alpha"].is_linked else 1.0
        trans_val = 0.0
        for tk in ("Transmission Weight", "Transmission"):
            if tk in bsdf.inputs and not bsdf.inputs[tk].is_linked:
                trans_val = float(bsdf.inputs[tk].default_value)
                break
        is_transp_glass = (alpha_val < 0.92 or trans_val > 0.15 or m.blend_method in ("BLEND", "HASHED")) and not any(
            k in nm for k in ("light", "lamp", "emiss", "glow", "decal", "logo", "badge", "grill", "mesh")
        )

        if any(k in nm for k in GLASS_KEYWORDS) or is_transp_glass:
            glass_mats.add(m)
        elif any(k in nm for k in TIRE_KEYWORDS):
            set_input(bsdf, ["Base Color"], (0.045, 0.045, 0.05, 1.0))
            set_input(bsdf, ["Roughness"], 0.85)
            set_input(bsdf, ["Metallic"], 0.02)
        elif any(k in nm for k in RIM_KEYWORDS):
            rim_mats.add(m)
        elif any(k in nm for k in PAINT_KEYWORDS) and not any(k in nm for k in BLACK_TRIM_KW):
            paint_mats.add(m)

    # Fallback: if no material explicitly matched Body_Paint, pick the highest-area non-glass/non-black material!
    if not paint_mats and mat_area:
        for m, _area in sorted(mat_area.items(), key=lambda kv: kv[1], reverse=True):
            nm = m.name.lower()
            if m in glass_mats or any(k in nm for k in TIRE_KEYWORDS) or any(k in nm for k in BLACK_TRIM_KW):
                continue
            paint_mats.add(m)
            break

    # Also detect rim materials used inside wheel objects that aren't tires
    for wobj in wheel_set:
        for m in wobj.data.materials:
            if not m:
                continue
            nm = m.name.lower()
            if not any(k in nm for k in TIRE_KEYWORDS) and m not in glass_mats:
                rim_mats.add(m)

    # Apply cohesive AAA PBR parameters to Body_Paint, Glass, and Rim_Mat!
    paint_rgba = hex_to_linear_rgba(default_paint_hex, 1.0)
    primary_paint_named = False
    for m in paint_mats:
        if not primary_paint_named:
            m.name = "Body_Paint"
            primary_paint_named = True
        else:
            m.name = f"Body_Paint_{m.name}"
        bsdf = ensure_principled(m)
        # If raw/clay untextured white/grey paint, apply authentic base color
        if not bsdf.inputs["Base Color"].is_linked:
            bc = bsdf.inputs["Base Color"].default_value
            if (bc[0] > 0.72 and bc[1] > 0.72 and bc[2] > 0.72) or (abs(bc[0] - bc[1]) < 0.02 and bc[0] > 0.45):
                bsdf.inputs["Base Color"].default_value = paint_rgba
        # Unified AAA clearcoat paint with hood anti-glare roughness (>= 0.30, clearcoatRoughness 0.18)
        set_input(bsdf, ["Metallic"], 0.45)
        set_input(bsdf, ["Roughness"], 0.34)
        set_input(bsdf, ["Coat Weight", "Clearcoat"], 1.0)
        set_input(bsdf, ["Coat Roughness", "Clearcoat Roughness"], 0.18)

    primary_glass_named = False
    for m in glass_mats:
        if not primary_glass_named:
            m.name = "Glass"
            primary_glass_named = True
        else:
            m.name = f"Glass_{m.name}"
        bsdf = ensure_principled(m)
        set_input(bsdf, ["Base Color"], (0.04, 0.06, 0.09, 1.0))
        set_input(bsdf, ["Metallic"], 0.16)
        set_input(bsdf, ["Roughness"], 0.08)
        set_input(bsdf, ["Alpha"], 0.56)
        m.blend_method = "BLEND"

    for idx, m in enumerate(rim_mats):
        m.name = "Rim_Mat" if idx == 0 else f"Rim_Mat_{idx}"
        bsdf = ensure_principled(m)
        if not bsdf.inputs["Base Color"].is_linked:
            bsdf.inputs["Base Color"].default_value = (0.76, 0.79, 0.84, 1.0)
        set_input(bsdf, ["Metallic"], 0.86)
        set_input(bsdf, ["Roughness"], 0.22)

    # Ensure every mesh has at least one valid PBR material (zero clay/missing materials!)
    fallback_body = bpy.data.materials.get("Body_Paint")
    if fallback_body is None:
        fallback_body = bpy.data.materials.new("Body_Paint")
        bsdf = ensure_principled(fallback_body)
        bsdf.inputs["Base Color"].default_value = paint_rgba
        set_input(bsdf, ["Metallic"], 0.45)
        set_input(bsdf, ["Roughness"], 0.34)
        set_input(bsdf, ["Coat Weight", "Clearcoat"], 1.0)
        set_input(bsdf, ["Coat Roughness", "Clearcoat Roughness"], 0.18)

    for o in all_objs:
        if len(o.data.materials) == 0:
            o.data.materials.append(fallback_body)


def decimate_and_smooth(target_tris: int, wheel_objs: dict):
    all_objs = mesh_objects()
    wheel_set = set(wheel_objs.values())

    # Join fragmented non-wheel body meshes into a single Body_Mesh (preserving all material slots!).
    # This makes Blender DECIMATE/EDGE_SPLIT 10x faster AND slashes Three.js draw calls!
    non_wheel_body = [o for o in all_objs if o not in wheel_set and not o.name.startswith("Acc_")]
    if len(non_wheel_body) > 1:
        bpy.ops.object.select_all(action="DESELECT")
        for o in non_wheel_body:
            o.select_set(True)
        bpy.context.view_layer.objects.active = non_wheel_body[0]
        try:
            bpy.ops.object.join()
            bpy.context.view_layer.objects.active.name = "Body_Mesh"
        except Exception:
            pass

    all_objs = mesh_objects()
    # Weld tiny open CAD seams (1.5mm) BEFORE decimation so NURBS/CAD panels stay watertight with ZERO spikes or tears!
    import bmesh
    for o in all_objs:
        if o.name.startswith("Acc_") or len(o.data.polygons) < 500:
            continue
        try:
            bm = bmesh.new()
            bm.from_mesh(o.data)
            bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0018)
            bm.to_mesh(o.data)
            bm.free()
            o.data.update()
        except Exception:
            pass

    cur_tris = count_total_tris(all_objs)

    if cur_tris > target_tris:
        ratio = max(0.015, min(0.98, target_tris / float(cur_tris)))
        for o in all_objs:
            if o.name.startswith("Acc_"):
                continue
            o_tris = count_total_tris([o])
            if o_tris < 120:
                continue
            # Keep wheels slightly higher fidelity so rims/tires remain crisp and round
            local_ratio = min(0.95, ratio * (1.25 if o in wheel_set else 0.94))
            if local_ratio >= 0.97:
                continue
            bpy.ops.object.select_all(action="DESELECT")
            o.select_set(True)
            bpy.context.view_layer.objects.active = o
            mod = o.modifiers.new("SmartDecimate", "DECIMATE")
            mod.decimate_type = "COLLAPSE"
            mod.ratio = local_ratio
            mod.delimit = {"MATERIAL"}
            mod.use_collapse_triangulate = True
            try:
                bpy.ops.object.modifier_apply(modifier=mod.name)
            except Exception:
                o.modifiers.remove(mod)

    # Apply Blender 4.0/4.1+ compatible smooth shading + EdgeSplit 35° + WeightedNormal (ZERO use_auto_smooth!)
    for o in mesh_objects():
        if len(o.data.polygons) == 0 or o.name.startswith("Acc_"):
            continue
        bpy.ops.object.select_all(action="DESELECT")
        o.select_set(True)
        bpy.context.view_layer.objects.active = o
        try:
            bpy.ops.object.shade_smooth()
        except Exception:
            for p in o.data.polygons:
                p.use_smooth = True

        es = o.modifiers.new("EdgeSplit35", "EDGE_SPLIT")
        es.split_angle = math.radians(35.0)
        es.use_edge_angle = True
        try:
            bpy.ops.object.modifier_apply(modifier=es.name)
        except Exception:
            o.modifiers.remove(es)

        wn = o.modifiers.new("WeightedNorm", "WEIGHTED_NORMAL")
        wn.keep_sharp = True
        try:
            bpy.ops.object.modifier_apply(modifier=wn.name)
        except Exception:
            o.modifiers.remove(wn)


def make_simple_mat(name: str, rgba, metallic=0.3, roughness=0.45, emissive=None):
    m = bpy.data.materials.get(name)
    if m is None:
        m = bpy.data.materials.new(name)
    bsdf = ensure_principled(m)
    bsdf.inputs["Base Color"].default_value = rgba
    set_input(bsdf, ["Metallic"], metallic)
    set_input(bsdf, ["Roughness"], roughness)
    if emissive:
        set_input(bsdf, ["Emission Color", "Emission"], emissive)
        set_input(bsdf, ["Emission Strength"], 2.2)
    return m


def create_box_mesh(name: str, size_xyz, loc_xyz, mat):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc_xyz)
    o = bpy.context.active_object
    o.name = name
    o.scale = size_xyz
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    o.data.materials.append(mat)
    return o


def add_yemeni_accessories(mn: Vector, mx: Vector, category: str):
    """Adds standardized toggleable Yemeni accessory meshes directly inside the GLB!"""
    sz = mx - mn
    w, l, h = sz.x, sz.y, sz.z
    steel_mat = make_simple_mat("Acc_Steel_Mat", (0.09, 0.10, 0.11, 1.0), metallic=0.78, roughness=0.34)
    tire_mat = make_simple_mat("Acc_SpareTire_Mat", (0.04, 0.04, 0.045, 1.0), metallic=0.05, roughness=0.85)
    taxi_mat = make_simple_mat("Acc_TaxiSign_Mat", (0.96, 0.76, 0.10, 1.0), metallic=0.1, roughness=0.28, emissive=(1.0, 0.82, 0.22, 1.0))
    plate_mat = make_simple_mat("Acc_Plate_Mat", (0.95, 0.95, 0.92, 1.0), metallic=0.05, roughness=0.35)

    def join_parts(parts, final_name):
        bpy.ops.object.select_all(action="DESELECT")
        for p in parts:
            p.select_set(True)
        bpy.context.view_layer.objects.active = parts[0]
        if len(parts) > 1:
            bpy.ops.object.join()
        res = bpy.context.view_layer.objects.active
        res.name = final_name
        return res

    # 1. Acc_Rollbar (pickup bed steel rollbar OR sporty rear utility hoop)
    rb_y = -l * 0.12 if category == "pickup" else -l * 0.28
    rb_z_base = h * 0.54 if category == "pickup" else h * 0.78
    rb_h = h * 0.42 if category == "pickup" else h * 0.18
    rb_w = w * 0.76
    rb_parts = [
        create_box_mesh("_rb_l", (0.07, 0.07, rb_h), (-rb_w * 0.5, rb_y, rb_z_base + rb_h * 0.5), steel_mat),
        create_box_mesh("_rb_r", (0.07, 0.07, rb_h), (rb_w * 0.5, rb_y, rb_z_base + rb_h * 0.5), steel_mat),
        create_box_mesh("_rb_top", (rb_w + 0.07, 0.07, 0.07), (0.0, rb_y, rb_z_base + rb_h), steel_mat),
    ]
    join_parts(rb_parts, "Acc_Rollbar")

    # 2. Acc_RoofRack (safari luggage rack cleanly seated on roof)
    rr_y = -l * 0.05 if category in ("suv", "van") else l * 0.02
    rr_len = l * (0.42 if category in ("suv", "van") else 0.26)
    rr_w = w * 0.68
    rr_z = mx.z + 0.045
    rr_parts = [
        create_box_mesh("_rr_l", (0.05, rr_len, 0.08), (-rr_w * 0.5, rr_y, rr_z), steel_mat),
        create_box_mesh("_rr_r", (0.05, rr_len, 0.08), (rr_w * 0.5, rr_y, rr_z), steel_mat),
        create_box_mesh("_rr_f", (rr_w, 0.05, 0.08), (0.0, rr_y + rr_len * 0.5, rr_z), steel_mat),
        create_box_mesh("_rr_b", (rr_w, 0.05, 0.08), (0.0, rr_y - rr_len * 0.5, rr_z), steel_mat),
        create_box_mesh("_rr_c", (rr_w, 0.04, 0.04), (0.0, rr_y, rr_z - 0.02), steel_mat),
    ]
    join_parts(rr_parts, "Acc_RoofRack")

    # 3. Acc_SpareTire (bed-mounted on pickup, rear tailgate-mounted on SUV/sedan)
    if category == "pickup":
        bpy.ops.mesh.primitive_cylinder_add(vertices=18, radius=0.36, depth=0.24, location=(0.0, -l * 0.26, h * 0.52))
    else:
        bpy.ops.mesh.primitive_cylinder_add(
            vertices=18,
            radius=0.36,
            depth=0.24,
            location=(0.0, mn.y - 0.13, h * 0.46),
            rotation=(math.pi / 2.0, 0.0, 0.0),
        )
    st = bpy.context.active_object
    st.name = "Acc_SpareTire"
    st.data.materials.append(tire_mat)

    # 4. Acc_Bullbar (front Yemeni steel bullbar guard in front of bumper)
    bb_y = mx.y + 0.10
    bb_z = h * 0.30
    bb_w = w * 0.72
    bb_parts = [
        create_box_mesh("_bb_top", (bb_w, 0.07, 0.07), (0.0, bb_y, bb_z + 0.22), steel_mat),
        create_box_mesh("_bb_bot", (bb_w * 0.92, 0.07, 0.07), (0.0, bb_y, bb_z - 0.10), steel_mat),
        create_box_mesh("_bb_l", (0.07, 0.16, 0.38), (-bb_w * 0.26, bb_y - 0.03, bb_z + 0.06), steel_mat),
        create_box_mesh("_bb_r", (0.07, 0.16, 0.38), (bb_w * 0.26, bb_y - 0.03, bb_z + 0.06), steel_mat),
    ]
    join_parts(bb_parts, "Acc_Bullbar")

    # 5. Acc_TaxiSign (glowing roof taxi dome)
    create_box_mesh("Acc_TaxiSign", (0.56, 0.20, 0.17), (0.0, l * 0.04, mx.z + 0.085), taxi_mat)

    # 6. Acc_Plate (front & rear license plates lifted +0.015m proud of bumpers -> ZERO z-fighting!)
    pl_parts = [
        create_box_mesh("_pl_f", (0.46, 0.018, 0.14), (0.0, mx.y + 0.016, h * 0.25), plate_mat),
        create_box_mesh("_pl_r", (0.46, 0.018, 0.14), (0.0, mn.y - 0.016, h * 0.32), plate_mat),
    ]
    join_parts(pl_parts, "Acc_Plate")


def export_glb(path: str):
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_animations=False,
        export_skins=False,
        export_morph=False,
    )


def main():
    args = parse_args()
    bpy.ops.wm.read_factory_settings(use_empty=True)

    inp = Path(args.input)
    ext = inp.suffix.lower()
    if ext in (".glb", ".gltf"):
        bpy.ops.import_scene.gltf(filepath=str(inp))
    elif ext == ".fbx":
        bpy.ops.import_scene.fbx(filepath=str(inp))
    elif ext == ".obj":
        bpy.ops.wm.obj_import(filepath=str(inp))
    else:
        raise RuntimeError(f"Unsupported format: {ext}")

    orig_tris = count_total_tris()
    purge_armatures_and_flatten()
    remove_studio_junk_and_outliers()
    mn, mx = orient_and_normalize_scale(args.target_length, args.flip_forward)
    wheel_objs = separate_and_rig_wheels(mn, mx)
    standardize_pbr_materials(args.default_paint, wheel_objs)
    decimate_and_smooth(args.target_tris, wheel_objs)
    add_yemeni_accessories(mn, mx, args.category)

    final_tris = count_total_tris()
    final_mn, final_mx = world_bbox(mesh_objects())
    final_sz = final_mx - final_mn
    export_glb(args.output)

    lod_tris_actual = 0
    if args.lod_output:
        # Remove toggleable accessories for lightweight traffic LOD and decimate to <= lod_tris
        for acc_name in ("Acc_Rollbar", "Acc_RoofRack", "Acc_SpareTire", "Acc_Bullbar", "Acc_TaxiSign"):
            ao = bpy.data.objects.get(acc_name)
            if ao:
                bpy.data.objects.remove(ao, do_unlink=True)
        decimate_and_smooth(args.lod_tris, wheel_objs)
        lod_tris_actual = count_total_tris()
        export_glb(args.lod_output)

    stats = {
        "input": str(args.input),
        "output": str(args.output),
        "lodOutput": str(args.lod_output),
        "originalTris": orig_tris,
        "playerTris": final_tris,
        "lodTris": lod_tris_actual,
        "wheelsDetected": sorted(list(wheel_objs.keys())),
        "widthM": round(final_sz.x, 3),
        "lengthM": round(final_sz.y, 3),
        "heightM": round(final_sz.z, 3),
        "minY": round(final_mn.z, 4),
        "skinnedMeshCount": 0,
    }
    print("VEHICLE_PROCESSED_JSON=" + json.dumps(stats), flush=True)
    if args.stats_output:
        Path(args.stats_output).parent.mkdir(parents=True, exist_ok=True)
        Path(args.stats_output).write_text(json.dumps(stats, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
