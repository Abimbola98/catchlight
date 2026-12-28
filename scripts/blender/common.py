"""Shared utilities for headless Blender (bpy) asset scripts in Catchlight.

Run scripts with:
  blender --background --factory-startup --python-exit-code 1 --python <script.py> -- [args]
"""

from __future__ import annotations

import os
import sys
from typing import Iterable, Sequence, Tuple

import bpy
import bmesh


def cli_args(argv: Sequence[str] | None = None) -> list[str]:
    """Return arguments passed after `--` to a Blender Python script."""
    args = list(sys.argv if argv is None else argv)
    return args[args.index("--") + 1 :] if "--" in args else []


def reset_scene() -> None:
    """Clear all objects, meshes, materials, and orphaned data blocks."""
    bpy.ops.wm.read_factory_settings(use_empty=True)


def blender_to_set(v: Tuple[float, float, float]) -> Tuple[float, float, float]:
    """Convert Blender Z-up metres to Catchlight Set Y-up metres (+Z toward camera)."""
    x, y, z = v
    return (x, z, -y)


def blender_to_location(v: Tuple[float, float, float]) -> Tuple[float, float, float]:
    """Convert Blender Z-up metres to Catchlight Location 3D (+X west, +Y up, +Z north)."""
    x, y, z = v
    return (-x, z, y)


def prepare_mesh(
    obj: bpy.types.Object,
    *,
    triangulate: bool = True,
    recalc_normals: bool = True,
    max_tris: int | None = None,
) -> int:
    """Apply object transforms, optionally triangulate and fix outward normals, and return triangle count."""
    if obj.type != "MESH":
        raise TypeError(f"Expected MESH object, got {obj.type!r} ({obj.name})")

    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    bm = bmesh.new()
    bm.from_mesh(obj.data)
    if triangulate:
        bmesh.ops.triangulate(bm, faces=bm.faces[:])
    if recalc_normals:
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()

    obj.data.calc_loop_triangles()
    tri_count = len(obj.data.loop_triangles)
    if max_tris is not None and tri_count > max_tris:
        raise ValueError(
            f"Mesh {obj.name!r} has {tri_count} triangles, exceeding budget of {max_tris}"
        )
    return tri_count


def export_glb(
    filepath: str,
    *,
    objects: Iterable[bpy.types.Object] | None = None,
    draco: bool = False,
) -> str:
    """Export the scene (or given objects) as a Y-up binary glTF (.glb) file."""
    os.makedirs(os.path.dirname(os.path.abspath(filepath)), exist_ok=True)
    use_selection = objects is not None
    if use_selection:
        bpy.ops.object.select_all(action="DESELECT")
        for obj in objects:
            obj.select_set(True)

    bpy.ops.export_scene.gltf(
        filepath=filepath,
        export_format="GLB",
        use_selection=use_selection,
        export_yup=True,
        export_apply=True,
        export_normals=True,
        export_texcoords=True,
        export_materials="EXPORT",
        export_draco_mesh_compression_enable=draco,
    )
    return filepath
