"""Renders references/<camera>.png from measurements.json, independently of the web page.

blender --background --factory-startup --python reference.py
"""
import json, math, os
import bpy
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
spec = json.load(open(os.path.join(HERE, 'measurements.json')))


def linear(hex_color):
    def channel(i):
        c = int(hex_color[i:i + 2], 16) / 255
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return (channel(1), channel(3), channel(5), 1)


def lathe(profile, sides):
    verts = [(r * math.cos(2 * math.pi * k / sides), r * math.sin(2 * math.pi * k / sides), z)
             for r, z in profile for k in range(sides)]
    faces = [(i * sides + k, i * sides + (k + 1) % sides, (i + 1) * sides + (k + 1) % sides, (i + 1) * sides + k)
             for i in range(len(profile) - 1) for k in range(sides)]
    return verts, faces


def box(b):
    (x0, y0, z0), (x1, y1, z1) = b['min'], b['max']
    verts = [(x, y, z) for z in (z0, z1) for x, y in ((x0, y0), (x1, y0), (x1, y1), (x0, y1))]
    return verts, [(3, 2, 1, 0), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]


bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
for part in spec['parts']:
    mesh = bpy.data.meshes.new(part['name'])
    verts, faces = box(part['box']) if 'box' in part else lathe(part['profile'], part['sides'])
    mesh.from_pydata(verts, [], faces)
    material = bpy.data.materials.new(part['name'])
    material.use_nodes = True
    nodes = material.node_tree.nodes
    nodes.clear()
    diffuse, output = nodes.new('ShaderNodeBsdfDiffuse'), nodes.new('ShaderNodeOutputMaterial')
    diffuse.inputs['Color'].default_value = linear(part['color'])
    material.node_tree.links.new(diffuse.outputs[0], output.inputs['Surface'])
    mesh.materials.append(material)
    scene.collection.objects.link(bpy.data.objects.new(part['name'], mesh))

for i, light in enumerate(spec['lights']):
    data = bpy.data.lights.new(f'sun{i}', 'SUN')
    data.energy, data.angle, data.use_shadow = light['strength'], 0, False
    obj = bpy.data.objects.new(f'sun{i}', data)
    obj.rotation_euler = Vector(light['from']).to_track_quat('Z', 'Y').to_euler()
    scene.collection.objects.link(obj)

# The sky shows behind the model but does not light it.
scene.world = bpy.data.worlds.new('sky')
scene.world.use_nodes = True
tree = scene.world.node_tree
background = tree.nodes['Background']
background.inputs['Color'].default_value = linear(spec['sky'])
tree.links.new(tree.nodes.new('ShaderNodeLightPath').outputs['Is Camera Ray'], background.inputs['Strength'])

scene.render.engine = 'CYCLES'
scene.cycles.device, scene.cycles.samples, scene.cycles.max_bounces = 'CPU', 32, 0
scene.cycles.use_denoising = False
scene.render.threads_mode, scene.render.threads = 'FIXED', 4
scene.render.resolution_x, scene.render.resolution_y = 480, 270
scene.view_settings.view_transform = 'Standard'
scene.render.image_settings.color_mode = 'RGB'

for name, view in spec['cameras'].items():
    data = bpy.data.cameras.new(name)
    data.sensor_fit, data.angle = 'VERTICAL', math.radians(view['fov'])
    camera = bpy.data.objects.new(name, data)
    camera.location = view['position']
    camera.rotation_euler = (Vector(view['target']) - camera.location).to_track_quat('-Z', 'Y').to_euler()
    scene.collection.objects.link(camera)
    scene.camera = camera
    scene.render.filepath = os.path.join(HERE, 'references', f'{name}.png')
    bpy.ops.render.render(write_still=True)
