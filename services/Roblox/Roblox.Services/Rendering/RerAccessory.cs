using System.Numerics;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using SixLabors.ImageSharp;
using SixLabors.ImageSharp.PixelFormats;

namespace Roblox.Services;

/// <summary>
/// RE:R accessories (hats, hair and the other accessory types): 3D models uploaded as .glb files (glTF 2.0
/// binary, what Blender exports). The model is built around the character as the accessory template shows it:
/// one unit is one body unit (the torso is 2 x 2 x 1, the head 1.2 wide), the feet stand at the origin, up is +Y
/// and the character faces +Z (glTF's "front"; Blender's front view). Every accessory hangs on the body, so it
/// moves with the character.
///
/// Only plain meshes are read: triangles, a colour per material and at most one picture each (PNG or JPEG,
/// inside the file). Anything else (outside files, compression extensions, animations) is refused or ignored,
/// so what the website draws and what the game app draws are the same.
/// </summary>
public static class RerAccessory
{
    public const int MaxFileBytes = 4 * 1024 * 1024;
    public const int MaxTriangles = 20000;
    public const int MaxVertices = 40000;
    public const int MaxParts = 32;
    public const int MaxPictures = 4;
    public const int MaxPictureSide = 1024;
    public const int MaxPictureBytes = 1024 * 1024;
    /// <summary>Where an accessory may reach, in body units (character space: the figure faces -Z).</summary>
    public static readonly Vector3 BoundsMin = new(-4, -0.5f, -4);
    public static readonly Vector3 BoundsMax = new(4, 10, 4);

    public static readonly Models.Assets.Type[] Types =
    {
        Models.Assets.Type.Hat, Models.Assets.Type.HairAccessory, Models.Assets.Type.FaceAccessory,
        Models.Assets.Type.NeckAccessory, Models.Assets.Type.ShoulderAccessory, Models.Assets.Type.FrontAccessory,
        Models.Assets.Type.BackAccessory, Models.Assets.Type.WaistAccessory,
    };

    public static bool IsAccessory(Models.Assets.Type type) => Types.Contains(type);

    /// <summary>
    /// Body parts (heads, torsos, arms, legs) are .glb models too, built around the same template. Each one takes the
    /// place of that part of the character and swings from its joint. Parts coloured pure white (#ffffff, no picture)
    /// are "skin": they take the player's body colour, and shirts, pants and faces are drawn on them.
    /// </summary>
    public static readonly Models.Assets.Type[] BodyPartTypes =
    {
        Models.Assets.Type.Head, Models.Assets.Type.Torso, Models.Assets.Type.LeftArm,
        Models.Assets.Type.RightArm, Models.Assets.Type.LeftLeg, Models.Assets.Type.RightLeg,
    };

    public static bool IsBodyPart(Models.Assets.Type type) => BodyPartTypes.Contains(type);

    /// <summary>
    /// Every item that is an RE:R .glb model: accessories, body parts and gear. Gear is made around the template
    /// with the character standing still, held in its right hand; in games the right arm is raised forward when
    /// the gear is out, and the gear turns with it.
    /// </summary>
    public static bool IsModelItem(Models.Assets.Type type) =>
        IsAccessory(type) || IsBodyPart(type) || type == Models.Assets.Type.Gear;

    /// <summary>The body part a type replaces, by the name games use ("head", "torso", "leftArm" ...), or null.</summary>
    public static string? BodySlot(Models.Assets.Type type) => type switch
    {
        Models.Assets.Type.Head => "head",
        Models.Assets.Type.Torso => "torso",
        Models.Assets.Type.LeftArm => "leftArm",
        Models.Assets.Type.RightArm => "rightArm",
        Models.Assets.Type.LeftLeg => "leftLeg",
        Models.Assets.Type.RightLeg => "rightLeg",
        _ => null,
    };

    /// <summary>Where each body part's joint is, in character space (body units; the figure faces -Z, its right at +X).</summary>
    public static Vector3 Joint(string slot) => slot switch
    {
        "head" => new Vector3(0, 4, 0),
        "torso" => new Vector3(0, 2, 0),
        "rightArm" => new Vector3(1.5f, 4, 0),
        "leftArm" => new Vector3(-1.5f, 4, 0),
        "rightLeg" => new Vector3(0.5f, 2, 0),
        "leftLeg" => new Vector3(-0.5f, 2, 0),
        _ => Vector3.Zero,
    };

    /// <summary>A "skin" part of a body part: pure white with no picture, so it takes the body colour.</summary>
    public static bool IsSkin(Part p) =>
        p.picture == null && p.color.X >= 0.999f && p.color.Y >= 0.999f && p.color.Z >= 0.999f && p.color.W >= 0.999f;

    /// <summary>A problem with an uploaded model, in words for the person who uploaded it.</summary>
    public class BadModelException : Exception
    {
        public BadModelException(string message) : base(message) { }
    }

    public sealed class Part
    {
        /// <summary>Character space, body units: the figure faces -Z, its feet at the origin.</summary>
        public Vector3[] position = Array.Empty<Vector3>();
        public Vector3[] normal = Array.Empty<Vector3>();
        /// <summary>Picture coordinates, (0, 0) at the picture's top left.</summary>
        public Vector2[]? uv;
        public int[] index = Array.Empty<int>();
        /// <summary>sRGB colour (0..1) and opacity.</summary>
        public Vector4 color = Vector4.One;
        public byte[]? picture;
        public string? pictureType;
    }

    public sealed class Model
    {
        public List<Part> parts = new();
        public int Triangles => parts.Sum(p => p.index.Length / 3);
    }

    public static bool LooksLikeGlb(byte[] data) =>
        data.Length >= 12 && BitConverter.ToUInt32(data, 0) == 0x46546C67;

    /// <summary>Read and check an uploaded .glb file. Throws BadModelException with the reason when it can't be used.</summary>
    public static Model Read(byte[] data)
    {
        if (data.Length > MaxFileBytes) throw new BadModelException($"The model file is too large (the limit is {MaxFileBytes / 1024 / 1024} MB).");
        if (!LooksLikeGlb(data)) throw new BadModelException("This is not a .glb file. Export your model from Blender as glTF Binary (.glb).");
        if (BitConverter.ToUInt32(data, 4) != 2) throw new BadModelException("Only glTF 2.0 .glb files can be used.");
        var total = BitConverter.ToUInt32(data, 8);
        if (total > data.Length || total < 20) throw new BadModelException("The .glb file is cut short.");

        // chunks: JSON first, then (optionally) the binary buffer
        JsonNode? json = null;
        byte[] bin = Array.Empty<byte>();
        var at = 12;
        while (at + 8 <= total)
        {
            var length = (int)BitConverter.ToUInt32(data, at);
            var type = BitConverter.ToUInt32(data, at + 4);
            at += 8;
            if (length < 0 || at + (long)length > total) throw new BadModelException("The .glb file is cut short.");
            if (type == 0x4E4F534A && json == null)
            {
                try
                {
                    json = JsonNode.Parse(Encoding.UTF8.GetString(data, at, length), documentOptions: new JsonDocumentOptions { MaxDepth = 64 });
                }
                catch (JsonException)
                {
                    throw new BadModelException("The .glb file's description can't be read.");
                }
            }
            else if (type == 0x004E4942 && bin.Length == 0)
            {
                bin = new byte[length];
                Array.Copy(data, at, bin, 0, length);
            }
            at += (length + 3) & ~3;
        }
        if (json is not JsonObject root) throw new BadModelException("The .glb file has no description.");
        return new Reader(root, bin).Read();
    }

    private sealed class Reader
    {
        private readonly JsonObject root;
        private readonly byte[] bin;
        private readonly Model model = new();
        private int vertices;
        private readonly Dictionary<int, (byte[] data, string type)> pictures = new();

        public Reader(JsonObject root, byte[] bin)
        {
            this.root = root;
            this.bin = bin;
        }

        private JsonArray List(string key) => root[key] as JsonArray ?? new JsonArray();

        private static int Int(JsonNode? n, int fallback = -1)
        {
            if (n is JsonValue v && v.TryGetValue<double>(out var d) && d >= 0 && d <= int.MaxValue && Math.Floor(d) == d) return (int)d;
            return fallback;
        }

        private static float[]? Floats(JsonNode? n, int count)
        {
            if (n is not JsonArray a || a.Count != count) return null;
            var result = new float[count];
            for (var i = 0; i < count; i++)
            {
                if (a[i] is not JsonValue v || !v.TryGetValue<double>(out var d) || !double.IsFinite(d)) return null;
                result[i] = (float)d;
            }
            return result;
        }

        public Model Read()
        {
            var version = (root["asset"] as JsonObject)?["version"]?.ToString() ?? "";
            if (!version.StartsWith("2")) throw new BadModelException("Only glTF 2.0 files can be used.");
            if (root["extensionsRequired"] is JsonArray required && required.Count > 0)
                throw new BadModelException("The model needs " + string.Join(", ", required.Select(r => r?.ToString())) +
                                            ", which RE:R does not read. In Blender's export settings turn off compression (Draco) and other extras.");
            foreach (var b in List("buffers"))
                if (b is JsonObject bo && bo["uri"] != null)
                    throw new BadModelException("The model uses outside files. Export it as glTF Binary (.glb), which keeps everything in one file.");
            foreach (var img in List("images"))
                if (img is JsonObject io && io["uri"] != null)
                    throw new BadModelException("A picture of the model is an outside file. Export as glTF Binary (.glb) so pictures are inside it.");

            var scenes = List("scenes");
            var nodes = List("nodes");
            var roots = new List<int>();
            var sceneIndex = Int(root["scene"], 0);
            if (scenes.Count > 0)
            {
                if (sceneIndex >= scenes.Count) sceneIndex = 0;
                foreach (var n in (scenes[sceneIndex] as JsonObject)?["nodes"] as JsonArray ?? new JsonArray()) roots.Add(Int(n));
            }
            else
            {
                // no scene: every node that is nobody's child
                var children = new HashSet<int>();
                foreach (var n in nodes)
                foreach (var c in (n as JsonObject)?["children"] as JsonArray ?? new JsonArray())
                    children.Add(Int(c));
                for (var i = 0; i < nodes.Count; i++)
                    if (!children.Contains(i)) roots.Add(i);
            }

            var visited = new HashSet<int>();
            foreach (var r in roots) Walk(r, Matrix4x4.Identity, visited, 0);

            if (model.parts.Count == 0 || model.Triangles == 0) throw new BadModelException("The model has no triangles to show.");
            CheckBounds();
            return model;
        }

        private void Walk(int nodeIndex, Matrix4x4 parent, HashSet<int> visited, int depth)
        {
            var nodes = List("nodes");
            if (nodeIndex < 0 || nodeIndex >= nodes.Count || depth > 32 || !visited.Add(nodeIndex)) return;
            if (nodes[nodeIndex] is not JsonObject node) return;
            var local = Matrix4x4.Identity;
            var m = Floats(node["matrix"], 16);
            if (m != null)
            {
                // glTF stores column-major matrices for column vectors; read in order, that is the row-vector form.
                local = new Matrix4x4(m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8], m[9], m[10], m[11], m[12], m[13], m[14], m[15]);
            }
            else
            {
                var t = Floats(node["translation"], 3) ?? new float[] { 0, 0, 0 };
                var r = Floats(node["rotation"], 4) ?? new float[] { 0, 0, 0, 1 };
                var s = Floats(node["scale"], 3) ?? new float[] { 1, 1, 1 };
                var q = new Quaternion(r[0], r[1], r[2], r[3]);
                q = q.Length() > 1e-6f ? Quaternion.Normalize(q) : Quaternion.Identity;
                local = Matrix4x4.CreateScale(s[0], s[1], s[2]) * Matrix4x4.CreateFromQuaternion(q) * Matrix4x4.CreateTranslation(t[0], t[1], t[2]);
            }
            var world = local * parent;
            var meshIndex = Int(node["mesh"]);
            if (meshIndex >= 0) AddMesh(meshIndex, world);
            foreach (var c in node["children"] as JsonArray ?? new JsonArray())
                Walk(Int(c), world, visited, depth + 1);
        }

        private void AddMesh(int meshIndex, Matrix4x4 world)
        {
            var meshes = List("meshes");
            if (meshIndex >= meshes.Count || meshes[meshIndex] is not JsonObject mesh) throw new BadModelException("The model points at a mesh that isn't there.");
            Matrix4x4.Invert(world, out var inverse);
            var normalMatrix = Matrix4x4.Transpose(inverse);
            var flipWinding = world.GetDeterminant() < 0;
            foreach (var p in mesh["primitives"] as JsonArray ?? new JsonArray())
            {
                if (p is not JsonObject prim) continue;
                var mode = Int(prim["mode"], 4);
                if (mode != 4) continue; // points and lines: nothing to draw
                if (prim["attributes"] is not JsonObject attrs || attrs["POSITION"] == null) continue;
                if (model.parts.Count >= MaxParts) throw new BadModelException($"The model has too many parts (the limit is {MaxParts}). Join meshes that share a material.");

                var positions = ReadVectors(Int(attrs["POSITION"]), "VEC3", 3);
                var count = positions.Length / 3;
                vertices += count;
                if (vertices > MaxVertices) throw new BadModelException($"The model has too many points (the limit is {MaxVertices}). Simplify it (Decimate in Blender).");
                var normals = attrs["NORMAL"] != null ? ReadVectors(Int(attrs["NORMAL"]), "VEC3", 3) : null;
                if (normals != null && normals.Length != positions.Length) normals = null;
                var uvs = attrs["TEXCOORD_0"] != null ? ReadVectors(Int(attrs["TEXCOORD_0"]), "VEC2", 2) : null;
                if (uvs != null && uvs.Length / 2 != count) uvs = null;

                int[] index;
                if (prim["indices"] != null)
                {
                    var raw = ReadVectors(Int(prim["indices"]), "SCALAR", 1);
                    index = raw.Select(f => (int)f).ToArray();
                }
                else
                {
                    index = Enumerable.Range(0, count - count % 3).ToArray();
                }
                if (index.Length % 3 != 0) throw new BadModelException("A mesh of the model has a broken triangle list.");
                foreach (var i in index)
                    if (i < 0 || i >= count) throw new BadModelException("A mesh of the model points at a point that isn't there.");
                if (model.Triangles + index.Length / 3 > MaxTriangles)
                    throw new BadModelException($"The model has too many triangles (the limit is {MaxTriangles}). Simplify it (Decimate in Blender).");
                if (flipWinding)
                    for (var t = 0; t + 2 < index.Length; t += 3)
                        (index[t + 1], index[t + 2]) = (index[t + 2], index[t + 1]);

                // to character space: glTF's front is +Z, the character faces -Z (a half turn around Y)
                var part = new Part { index = index, position = new Vector3[count], normal = new Vector3[count] };
                for (var i = 0; i < count; i++)
                {
                    var v = Vector3.Transform(new Vector3(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]), world);
                    part.position[i] = new Vector3(-v.X, v.Y, -v.Z);
                    if (!float.IsFinite(v.X) || !float.IsFinite(v.Y) || !float.IsFinite(v.Z)) throw new BadModelException("The model has a broken point.");
                }
                if (normals != null)
                {
                    for (var i = 0; i < count; i++)
                    {
                        var n = Vector3.TransformNormal(new Vector3(normals[i * 3], normals[i * 3 + 1], normals[i * 3 + 2]), normalMatrix);
                        n = n.LengthSquared() > 1e-12f ? Vector3.Normalize(n) : Vector3.UnitY;
                        part.normal[i] = new Vector3(-n.X, n.Y, -n.Z);
                    }
                }
                else
                {
                    ComputeNormals(part);
                }
                if (uvs != null)
                {
                    part.uv = new Vector2[count];
                    for (var i = 0; i < count; i++) part.uv[i] = new Vector2(uvs[i * 2], uvs[i * 2 + 1]);
                }
                ApplyMaterial(part, Int(prim["material"]));
                if (part.picture == null) part.uv = null;
                model.parts.Add(part);
            }
        }

        private static void ComputeNormals(Part part)
        {
            var acc = new Vector3[part.position.Length];
            for (var t = 0; t + 2 < part.index.Length; t += 3)
            {
                int a = part.index[t], b = part.index[t + 1], c = part.index[t + 2];
                var n = Vector3.Cross(part.position[b] - part.position[a], part.position[c] - part.position[a]);
                acc[a] += n;
                acc[b] += n;
                acc[c] += n;
            }
            for (var i = 0; i < acc.Length; i++)
                part.normal[i] = acc[i].LengthSquared() > 1e-12f ? Vector3.Normalize(acc[i]) : Vector3.UnitY;
        }

        private void ApplyMaterial(Part part, int materialIndex)
        {
            var materials = List("materials");
            if (materialIndex < 0 || materialIndex >= materials.Count || materials[materialIndex] is not JsonObject mat)
            {
                part.color = new Vector4(0.8f, 0.8f, 0.8f, 1); // glTF's default material is white; a light grey reads better
                return;
            }
            var pbr = mat["pbrMetallicRoughness"] as JsonObject;
            var factor = Floats(pbr?["baseColorFactor"], 4) ?? new float[] { 1, 1, 1, 1 };
            part.color = new Vector4(ToSrgb(factor[0]), ToSrgb(factor[1]), ToSrgb(factor[2]), Math.Clamp(factor[3], 0, 1));
            if (Int((pbr?["baseColorTexture"] as JsonObject)?["texCoord"], 0) != 0) return; // only the first coordinate set is read
            var textureIndex = Int((pbr?["baseColorTexture"] as JsonObject)?["index"]);
            if (textureIndex < 0) return;
            var textures = List("textures");
            if (textureIndex >= textures.Count || textures[textureIndex] is not JsonObject tex) return;
            var source = Int(tex["source"]);
            if (source < 0) return;
            var pic = Picture(source);
            part.picture = pic.data;
            part.pictureType = pic.type;
        }

        private (byte[] data, string type) Picture(int imageIndex)
        {
            if (pictures.TryGetValue(imageIndex, out var known)) return known;
            if (pictures.Count >= MaxPictures) throw new BadModelException($"The model uses too many pictures (the limit is {MaxPictures}).");
            var images = List("images");
            if (imageIndex >= images.Count || images[imageIndex] is not JsonObject img) throw new BadModelException("The model points at a picture that isn't there.");
            var bytes = ViewBytes(Int(img["bufferView"]));
            if (bytes.Length > MaxPictureBytes) throw new BadModelException($"A picture of the model is too large (the limit is {MaxPictureBytes / 1024} KB).");
            string type;
            if (bytes.Length > 8 && bytes[0] == 0x89 && bytes[1] == 0x50 && bytes[2] == 0x4E && bytes[3] == 0x47) type = "image/png";
            else if (bytes.Length > 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF) type = "image/jpeg";
            else throw new BadModelException("A picture of the model is not a PNG or JPEG.");
            var info = Image.Identify(bytes);
            if (info == null) throw new BadModelException("A picture of the model can't be read.");
            if (info.Width > MaxPictureSide || info.Height > MaxPictureSide)
                throw new BadModelException($"A picture of the model is {info.Width} x {info.Height}; the limit is {MaxPictureSide} x {MaxPictureSide}.");
            return pictures[imageIndex] = (bytes, type);
        }

        private byte[] ViewBytes(int viewIndex)
        {
            var (offset, length, _) = View(viewIndex);
            var result = new byte[length];
            Array.Copy(bin, offset, result, 0, length);
            return result;
        }

        private (int offset, int length, int stride) View(int viewIndex)
        {
            var views = List("bufferViews");
            if (viewIndex < 0 || viewIndex >= views.Count || views[viewIndex] is not JsonObject view)
                throw new BadModelException("The model points at data that isn't there.");
            if (Int(view["buffer"], 0) != 0) throw new BadModelException("The model's data is not inside the .glb file.");
            var offset = Int(view["byteOffset"], 0);
            var length = Int(view["byteLength"]);
            if (length < 0 || offset < 0 || (long)offset + length > bin.Length) throw new BadModelException("The .glb file is cut short.");
            return (offset, length, Int(view["byteStride"], 0));
        }

        /// <summary>An accessor's values as floats (normalized integers become 0..1; indices stay whole numbers).</summary>
        private float[] ReadVectors(int accessorIndex, string wantType, int components)
        {
            var accessors = List("accessors");
            if (accessorIndex < 0 || accessorIndex >= accessors.Count || accessors[accessorIndex] is not JsonObject acc)
                throw new BadModelException("The model points at data that isn't there.");
            if (acc["sparse"] != null) throw new BadModelException("The model uses sparse data, which RE:R does not read. Apply all shape keys before exporting.");
            if ((acc["type"]?.ToString() ?? "") != wantType) throw new BadModelException("The model has data of an unexpected kind.");
            var componentType = Int(acc["componentType"]);
            var size = componentType switch { 5120 or 5121 => 1, 5122 or 5123 => 2, 5125 or 5126 => 4, _ => 0 };
            if (size == 0) throw new BadModelException("The model has data of an unexpected kind.");
            var normalized = acc["normalized"] is JsonValue nv && nv.TryGetValue<bool>(out var nb) && nb;
            var count = Int(acc["count"]);
            if (count < 0 || count > MaxVertices * 3) throw new BadModelException($"The model has too many points (the limit is {MaxVertices}).");
            var result = new float[count * components];
            if (acc["bufferView"] == null) return result; // all zeros, as glTF says
            var (viewOffset, viewLength, viewStride) = View(Int(acc["bufferView"]));
            var elementSize = size * components;
            var stride = viewStride > 0 ? viewStride : elementSize;
            var start = Int(acc["byteOffset"], 0);
            if (count > 0 && (long)start + (long)stride * (count - 1) + elementSize > viewLength)
                throw new BadModelException("The .glb file is cut short.");
            for (var i = 0; i < count; i++)
            {
                var at = viewOffset + start + i * stride;
                for (var c = 0; c < components; c++)
                {
                    var p = at + c * size;
                    float v = componentType switch
                    {
                        5126 => BitConverter.ToSingle(bin, p),
                        5125 => BitConverter.ToUInt32(bin, p),
                        5123 => normalized ? BitConverter.ToUInt16(bin, p) / 65535f : BitConverter.ToUInt16(bin, p),
                        5122 => normalized ? Math.Max(BitConverter.ToInt16(bin, p) / 32767f, -1) : BitConverter.ToInt16(bin, p),
                        5121 => normalized ? bin[p] / 255f : bin[p],
                        _ => normalized ? Math.Max((sbyte)bin[p] / 127f, -1) : (sbyte)bin[p],
                    };
                    if (!float.IsFinite(v)) throw new BadModelException("The model has a broken number.");
                    result[i * components + c] = v;
                }
            }
            return result;
        }

        private void CheckBounds()
        {
            var min = new Vector3(float.MaxValue);
            var max = new Vector3(float.MinValue);
            foreach (var p in model.parts)
            foreach (var v in p.position)
            {
                min = Vector3.Min(min, v);
                max = Vector3.Max(max, v);
            }
            if (min.X < BoundsMin.X || min.Y < BoundsMin.Y || min.Z < BoundsMin.Z || max.X > BoundsMax.X || max.Y > BoundsMax.Y || max.Z > BoundsMax.Z)
                throw new BadModelException(
                    $"The model reaches too far from the character (it spans x {min.X:0.##}..{max.X:0.##}, y {min.Y:0.##}..{max.Y:0.##}, z {min.Z:0.##}..{max.Z:0.##}). " +
                    "Build it around the accessory template: one unit is one body unit, the feet stand at the middle, the head is at 4 to 5.1 up.");
        }
    }

    private static float ToSrgb(float linear)
    {
        linear = Math.Clamp(linear, 0, 1);
        return linear <= 0.0031308f ? linear * 12.92f : 1.055f * MathF.Pow(linear, 1 / 2.4f) - 0.055f;
    }

    // ----- for the game app: the model as plain lists (character space, body units) -----

    /// <summary>The model as JSON for the game app, with pictures inside as data URLs.</summary>
    public static byte[] ToGameJson(Model model)
    {
        static string Num(float f) => MathF.Round(f, 4).ToString("0.####", System.Globalization.CultureInfo.InvariantCulture);
        var sb = new StringBuilder();
        sb.Append("{\"format\":\"rer-accessory-1\",\"parts\":[");
        for (var pi = 0; pi < model.parts.Count; pi++)
        {
            var p = model.parts[pi];
            if (pi > 0) sb.Append(',');
            sb.Append("{\"position\":[").AppendJoin(',', p.position.SelectMany(v => new[] { Num(v.X), Num(v.Y), Num(v.Z) })).Append(']');
            sb.Append(",\"normal\":[").AppendJoin(',', p.normal.SelectMany(v => new[] { Num(v.X), Num(v.Y), Num(v.Z) })).Append(']');
            if (p.uv != null) sb.Append(",\"uv\":[").AppendJoin(',', p.uv.SelectMany(v => new[] { Num(v.X), Num(v.Y) })).Append(']');
            sb.Append(",\"index\":[").AppendJoin(',', p.index).Append(']');
            sb.Append(",\"color\":\"").Append(Hex(p.color)).Append('"');
            sb.Append(",\"opacity\":").Append(Num(p.color.W));
            if (p.picture != null) sb.Append(",\"picture\":\"data:").Append(p.pictureType).Append(";base64,").Append(Convert.ToBase64String(p.picture)).Append('"');
            sb.Append('}');
        }
        sb.Append("]}");
        return Encoding.UTF8.GetBytes(sb.ToString());
    }

    private static string Hex(Vector4 c) =>
        "#" + string.Concat(new[] { c.X, c.Y, c.Z }.Select(f => ((int)Math.Round(Math.Clamp(f, 0, 1) * 255)).ToString("x2")));

    // ----- writing .glb files (the accessory template, and tests) -----

    public sealed class GlbMesh
    {
        public string name = "Mesh";
        /// <summary>glTF space: +Y up, front +Z.</summary>
        public Vector3[] position = Array.Empty<Vector3>();
        public Vector3[] normal = Array.Empty<Vector3>();
        public Vector2[]? uv;
        public int[] index = Array.Empty<int>();
        /// <summary>Linear colour, as glTF stores it.</summary>
        public Vector4 color = Vector4.One;
        public byte[]? png;
    }

    /// <summary>A .glb file with one node per mesh (no transforms).</summary>
    public static byte[] WriteGlb(IEnumerable<GlbMesh> meshList)
    {
        var bin = new MemoryStream();
        var views = new JsonArray();
        var accessors = new JsonArray();
        var meshes = new JsonArray();
        var nodes = new JsonArray();
        var materials = new JsonArray();
        var images = new JsonArray();
        var textures = new JsonArray();

        int AddView(byte[] bytes, int? target)
        {
            while (bin.Length % 4 != 0) bin.WriteByte(0);
            var view = new JsonObject { ["buffer"] = 0, ["byteOffset"] = bin.Length, ["byteLength"] = bytes.Length };
            if (target != null) view["target"] = target.Value;
            bin.Write(bytes);
            views.Add(view);
            return views.Count - 1;
        }

        int AddFloats(IEnumerable<float> values, int components, string type, bool minMax)
        {
            var arr = values.ToArray();
            var bytes = new byte[arr.Length * 4];
            Buffer.BlockCopy(arr, 0, bytes, 0, bytes.Length);
            var acc = new JsonObject
            {
                ["bufferView"] = AddView(bytes, 34962), ["componentType"] = 5126, ["count"] = arr.Length / components, ["type"] = type,
            };
            if (minMax)
            {
                var min = new JsonArray();
                var max = new JsonArray();
                for (var c = 0; c < components; c++)
                {
                    var col = arr.Where((_, i) => i % components == c).ToArray();
                    min.Add(col.Min());
                    max.Add(col.Max());
                }
                acc["min"] = min;
                acc["max"] = max;
            }
            accessors.Add(acc);
            return accessors.Count - 1;
        }

        foreach (var m in meshList)
        {
            var attributes = new JsonObject
            {
                ["POSITION"] = AddFloats(m.position.SelectMany(v => new[] { v.X, v.Y, v.Z }), 3, "VEC3", true),
                ["NORMAL"] = AddFloats(m.normal.SelectMany(v => new[] { v.X, v.Y, v.Z }), 3, "VEC3", false),
            };
            if (m.uv != null) attributes["TEXCOORD_0"] = AddFloats(m.uv.SelectMany(v => new[] { v.X, v.Y }), 2, "VEC2", false);
            var indexBytes = new byte[m.index.Length * 4];
            Buffer.BlockCopy(m.index, 0, indexBytes, 0, indexBytes.Length);
            accessors.Add(new JsonObject { ["bufferView"] = AddView(indexBytes, 34963), ["componentType"] = 5125, ["count"] = m.index.Length, ["type"] = "SCALAR" });
            var indices = accessors.Count - 1;

            var pbr = new JsonObject
            {
                ["baseColorFactor"] = new JsonArray(m.color.X, m.color.Y, m.color.Z, m.color.W), ["metallicFactor"] = 0, ["roughnessFactor"] = 0.8,
            };
            if (m.png != null)
            {
                images.Add(new JsonObject { ["bufferView"] = AddView(m.png, null), ["mimeType"] = "image/png" });
                textures.Add(new JsonObject { ["source"] = images.Count - 1 });
                pbr["baseColorTexture"] = new JsonObject { ["index"] = textures.Count - 1 };
            }
            materials.Add(new JsonObject { ["name"] = m.name, ["pbrMetallicRoughness"] = pbr });
            meshes.Add(new JsonObject
            {
                ["name"] = m.name,
                ["primitives"] = new JsonArray(new JsonObject { ["attributes"] = attributes, ["indices"] = indices, ["material"] = materials.Count - 1 }),
            });
            nodes.Add(new JsonObject { ["name"] = m.name, ["mesh"] = meshes.Count - 1 });
        }
        while (bin.Length % 4 != 0) bin.WriteByte(0);

        var root = new JsonObject
        {
            ["asset"] = new JsonObject { ["version"] = "2.0", ["generator"] = "Retro Economy: Redux" },
            ["scene"] = 0,
            ["scenes"] = new JsonArray(new JsonObject { ["nodes"] = new JsonArray(Enumerable.Range(0, nodes.Count).Select(i => (JsonNode)i).ToArray()) }),
            ["nodes"] = nodes,
            ["meshes"] = meshes,
            ["materials"] = materials,
            ["accessors"] = accessors,
            ["bufferViews"] = views,
            ["buffers"] = new JsonArray(new JsonObject { ["byteLength"] = bin.Length }),
        };
        if (images.Count > 0)
        {
            root["images"] = images;
            root["textures"] = textures;
        }
        var jsonBytes = Encoding.UTF8.GetBytes(root.ToJsonString());
        var jsonPadded = (jsonBytes.Length + 3) & ~3;
        var binBytes = bin.ToArray();
        using var output = new MemoryStream();
        using var w = new BinaryWriter(output);
        w.Write(0x46546C67u);
        w.Write(2u);
        w.Write((uint)(12 + 8 + jsonPadded + 8 + binBytes.Length));
        w.Write((uint)jsonPadded);
        w.Write(0x4E4F534Au);
        w.Write(jsonBytes);
        for (var i = jsonBytes.Length; i < jsonPadded; i++) w.Write((byte)0x20);
        w.Write((uint)binBytes.Length);
        w.Write(0x004E4942u);
        w.Write(binBytes);
        w.Flush();
        return output.ToArray();
    }
}
