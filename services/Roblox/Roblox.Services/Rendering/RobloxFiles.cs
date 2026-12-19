using System.Globalization;
using System.Numerics;
using System.Text;
using System.Text.RegularExpressions;
using System.Xml.Linq;

namespace Roblox.Services;

/// <summary>
/// Reads the Roblox files needed to bring a creator's own Roblox items into RE:R: models (.rbxm, binary or XML),
/// only as far as instances, their parents and a few property types go, and meshes (versions 1 to 6).
/// </summary>
public static class RobloxFiles
{
    public class BadFileException : Exception
    {
        public BadFileException(string message) : base(message) { }
    }

    /// <summary>A Roblox CFrame as a System.Numerics matrix (row vectors: world = Vector3.Transform(local, m)).</summary>
    public static Matrix4x4 CFrame(Vector3 position, float r00, float r01, float r02, float r10, float r11, float r12, float r20, float r21, float r22) =>
        new(r00, r10, r20, 0,
            r01, r11, r21, 0,
            r02, r12, r22, 0,
            position.X, position.Y, position.Z, 1);

    public sealed class Instance
    {
        public string className = "";
        public Instance? parent;
        public readonly List<Instance> children = new();
        /// <summary>string, bool, int, float, Vector3, Matrix4x4 (CFrame) or Vector4 (a colour, 0-1, W = 1).</summary>
        public readonly Dictionary<string, object> properties = new(StringComparer.OrdinalIgnoreCase);

        public string Name => Get<string>("Name") ?? className;
        public T? Get<T>(string name) where T : class => properties.TryGetValue(name, out var v) ? v as T : null;
        public T? GetValue<T>(string name) where T : struct => properties.TryGetValue(name, out var v) && v is T t ? t : null;
        public bool IsA(params string[] classes) => classes.Contains(className);
        public IEnumerable<Instance> Descendants() => children.SelectMany(c => c.Descendants().Prepend(c));
        public Instance? Child(string name) => children.FirstOrDefault(c => c.Name == name);
        public override string ToString() => $"{className} {Name}";
    }

    // ----- models -----

    private static readonly byte[] BinaryMagic = Encoding.ASCII.GetBytes("<roblox!");

    /// <summary>The top instances of a Roblox model file (binary or XML).</summary>
    public static List<Instance> ReadModel(byte[] data)
    {
        if (data.Length >= 8 && data.AsSpan(0, 8).SequenceEqual(BinaryMagic)) return ReadBinaryModel(data);
        var start = Encoding.UTF8.GetString(data, 0, Math.Min(data.Length, 200)).TrimStart('\uFEFF', ' ', '\r', '\n', '\t');
        if (start.StartsWith("<roblox", StringComparison.Ordinal)) return ReadXmlModel(data);
        throw new BadFileException("This is not a Roblox model file.");
    }

    private sealed class Cursor
    {
        private readonly byte[] b;
        public int pos;
        private readonly int end;
        public Cursor(byte[] bytes, int start = 0, int? length = null) { b = bytes; pos = start; end = start + (length ?? bytes.Length - start); }
        public bool AtEnd => pos >= end;
        private void Need(int n) { if (n < 0 || pos + n > end) throw new BadFileException("The Roblox file ends too early."); }
        public byte Byte() { Need(1); return b[pos++]; }
        public byte[] Bytes(int n) { Need(n); var r = b.AsSpan(pos, n).ToArray(); pos += n; return r; }
        public uint U32() { Need(4); var v = BitConverter.ToUInt32(b, pos); pos += 4; return v; }
        public int I32() => (int)U32();
        public ushort U16() { Need(2); var v = BitConverter.ToUInt16(b, pos); pos += 2; return v; }
        public float F32() { Need(4); var v = BitConverter.ToSingle(b, pos); pos += 4; return v; }
        public string Str() { var n = I32(); Need(n); var s = Encoding.UTF8.GetString(b, pos, n); pos += n; return s; }

        /// <summary>n big-endian 32-bit values stored byte plane by byte plane.</summary>
        public uint[] Interleaved(int n)
        {
            Need(n * 4);
            var r = new uint[n];
            for (var i = 0; i < n; i++)
                r[i] = (uint)(b[pos + i] << 24 | b[pos + n + i] << 16 | b[pos + 2 * n + i] << 8 | b[pos + 3 * n + i]);
            pos += n * 4;
            return r;
        }

        public int[] Ints(int n) => Interleaved(n).Select(v => (int)(v >> 1) ^ -(int)(v & 1)).ToArray();

        public float[] Floats(int n) => Interleaved(n).Select(v => BitConverter.Int32BitsToSingle((int)(v >> 1 | v << 31))).ToArray();

        public int[] Referents(int n)
        {
            var r = Ints(n);
            for (var i = 1; i < n; i++) r[i] += r[i - 1];
            return r;
        }
    }

    private static List<Instance> ReadBinaryModel(byte[] data)
    {
        var head = new Cursor(data, 14);
        head.U16(); // version
        head.I32(); // class count
        head.I32(); // instance count
        head.Bytes(8);

        var classes = new Dictionary<int, (string name, int[] refs)>();
        var byRef = new Dictionary<int, Instance>();
        var parents = new List<(int child, int parent)>();
        var pos = head.pos;
        while (true)
        {
            var c = new Cursor(data, pos);
            var name = Encoding.ASCII.GetString(c.Bytes(4));
            var packed = (int)c.U32();
            var size = (int)c.U32();
            c.U32();
            if (packed < 0 || size < 0 || size > 64 * 1024 * 1024) throw new BadFileException("The Roblox model has a broken part.");
            var raw = packed == 0 ? c.Bytes(size) : Unpack(c.Bytes(packed), size);
            pos = c.pos;
            if (name.StartsWith("END")) break;
            var r = new Cursor(raw);
            switch (name)
            {
                case "INST":
                {
                    var id = r.I32();
                    var className = r.Str();
                    r.Byte();
                    var count = r.I32();
                    var refs = r.Referents(count);
                    classes[id] = (className, refs);
                    foreach (var re in refs) byRef[re] = new Instance { className = className };
                    break;
                }
                case "PROP":
                {
                    var id = r.I32();
                    var prop = r.Str();
                    var type = r.Byte();
                    if (!classes.TryGetValue(id, out var cls)) break;
                    var values = ReadValues(r, type, cls.refs.Length);
                    if (values == null) break;
                    for (var i = 0; i < cls.refs.Length; i++) byRef[cls.refs[i]].properties[prop] = values[i];
                    break;
                }
                case "PRNT":
                {
                    r.Byte();
                    var count = r.I32();
                    var children = r.Referents(count);
                    var parentRefs = r.Referents(count);
                    for (var i = 0; i < count; i++) parents.Add((children[i], parentRefs[i]));
                    break;
                }
            }
        }

        foreach (var (child, parent) in parents)
        {
            if (!byRef.TryGetValue(child, out var ch) || !byRef.TryGetValue(parent, out var pa)) continue;
            ch.parent = pa;
            pa.children.Add(ch);
        }
        return byRef.Values.Where(i => i.parent == null).ToList();
    }

    /// <summary>Property values of one property for every instance of a class, or null for types not needed here.</summary>
    private static object[]? ReadValues(Cursor r, byte type, int n)
    {
        switch (type)
        {
            case 0x01: // String (also Content and ProtectedString in older files)
                return Enumerable.Range(0, n).Select(_ => (object)r.Str()).ToArray();
            case 0x02: // Bool
                return Enumerable.Range(0, n).Select(_ => (object)(r.Byte() != 0)).ToArray();
            case 0x03: // Int
                return r.Ints(n).Select(v => (object)v).ToArray();
            case 0x04: // Float
                return r.Floats(n).Select(v => (object)v).ToArray();
            case 0x0C: // Color3
            {
                var x = r.Floats(n); var y = r.Floats(n); var z = r.Floats(n);
                return Enumerable.Range(0, n).Select(i => (object)new Vector4(x[i], y[i], z[i], 1)).ToArray();
            }
            case 0x0E: // Vector3
            {
                var x = r.Floats(n); var y = r.Floats(n); var z = r.Floats(n);
                return Enumerable.Range(0, n).Select(i => (object)new Vector3(x[i], y[i], z[i])).ToArray();
            }
            case 0x10: // CFrame
            {
                var rotations = new float[n][];
                for (var i = 0; i < n; i++)
                {
                    var id = r.Byte();
                    rotations[i] = id == 0 ? Enumerable.Range(0, 9).Select(_ => r.F32()).ToArray() : SpecialRotation(id);
                }
                var x = r.Floats(n); var y = r.Floats(n); var z = r.Floats(n);
                return Enumerable.Range(0, n).Select(i =>
                {
                    var m = rotations[i];
                    return (object)CFrame(new Vector3(x[i], y[i], z[i]), m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8]);
                }).ToArray();
            }
            case 0x1A: // Color3uint8
            {
                var rr = r.Bytes(n); var gg = r.Bytes(n); var bb = r.Bytes(n);
                return Enumerable.Range(0, n).Select(i => (object)new Vector4(rr[i] / 255f, gg[i] / 255f, bb[i] / 255f, 1)).ToArray();
            }
            default:
                return null;
        }
    }

    /// <summary>
    /// The 24 right-angle rotations binary files store as one byte: id - 1 = 6 * (right vector) + (up vector), each a
    /// NormalId (0 +X, 1 +Y, 2 +Z, 3 -X, 4 -Y, 5 -Z). Gives the rotation rows R00..R22.
    /// </summary>
    public static float[] SpecialRotation(byte id)
    {
        static Vector3 Axis(int n) => n switch
        {
            0 => Vector3.UnitX, 1 => Vector3.UnitY, 2 => Vector3.UnitZ,
            3 => -Vector3.UnitX, 4 => -Vector3.UnitY, 5 => -Vector3.UnitZ,
            _ => throw new BadFileException("The Roblox model has a broken rotation."),
        };
        if (id < 1 || id > 36) throw new BadFileException("The Roblox model has a broken rotation.");
        var right = Axis((id - 1) / 6);
        var up = Axis((id - 1) % 6);
        if (Math.Abs(Vector3.Dot(right, up)) > 0.5f) throw new BadFileException("The Roblox model has a broken rotation.");
        var back = Vector3.Cross(right, up);
        // columns are right, up, back
        return new[] { right.X, up.X, back.X, right.Y, up.Y, back.Y, right.Z, up.Z, back.Z };
    }

    private static byte[] Unpack(byte[] packed, int size)
    {
        if (packed.Length >= 4 && packed[0] == 0x28 && packed[1] == 0xB5 && packed[2] == 0x2F && packed[3] == 0xFD)
        {
            using var z = new ZstdSharp.Decompressor();
            var outBuf = z.Unwrap(packed).ToArray();
            if (outBuf.Length != size) throw new BadFileException("The Roblox model has a broken part.");
            return outBuf;
        }
        return Lz4Block(packed, size);
    }

    /// <summary>LZ4 block format (no frame).</summary>
    public static byte[] Lz4Block(byte[] src, int size)
    {
        var dst = new byte[size];
        int s = 0, d = 0;
        while (s < src.Length)
        {
            var token = src[s++];
            var lit = token >> 4;
            if (lit == 15)
            {
                byte b;
                do { if (s >= src.Length) throw new BadFileException("The Roblox model has a broken part."); b = src[s++]; lit += b; } while (b == 255);
            }
            if (s + lit > src.Length || d + lit > size) throw new BadFileException("The Roblox model has a broken part.");
            Buffer.BlockCopy(src, s, dst, d, lit);
            s += lit; d += lit;
            if (s >= src.Length) break;
            if (s + 2 > src.Length) throw new BadFileException("The Roblox model has a broken part.");
            var offset = src[s] | src[s + 1] << 8;
            s += 2;
            var len = token & 15;
            if (len == 15)
            {
                byte b;
                do { if (s >= src.Length) throw new BadFileException("The Roblox model has a broken part."); b = src[s++]; len += b; } while (b == 255);
            }
            len += 4;
            if (offset == 0 || offset > d || d + len > size) throw new BadFileException("The Roblox model has a broken part.");
            for (var i = 0; i < len; i++, d++) dst[d] = dst[d - offset];
        }
        if (d != size) throw new BadFileException("The Roblox model has a broken part.");
        return dst;
    }

    private static List<Instance> ReadXmlModel(byte[] data)
    {
        XDocument doc;
        try
        {
            using var ms = new MemoryStream(data);
            doc = XDocument.Load(ms, LoadOptions.None);
        }
        catch (Exception)
        {
            throw new BadFileException("The Roblox model file is broken.");
        }
        var root = doc.Root ?? throw new BadFileException("The Roblox model file is broken.");
        return root.Elements("Item").Select(e => XmlItem(e, null)).ToList();
    }

    private static float F(XElement e, string name) =>
        float.TryParse(e.Element(name)?.Value, NumberStyles.Float, CultureInfo.InvariantCulture, out var f) ? f : 0;

    private static Instance XmlItem(XElement item, Instance? parent)
    {
        var inst = new Instance { className = item.Attribute("class")?.Value ?? "", parent = parent };
        foreach (var p in item.Element("Properties")?.Elements() ?? Enumerable.Empty<XElement>())
        {
            var name = p.Attribute("name")?.Value;
            if (name == null) continue;
            object? value = p.Name.LocalName switch
            {
                "string" or "ProtectedString" => p.Value,
                "Content" or "ContentId" => p.Element("url")?.Value ?? (p.HasElements ? "" : p.Value),
                "bool" => p.Value.Trim() == "true",
                "int" => int.TryParse(p.Value, out var i) ? i : 0,
                "float" => float.TryParse(p.Value, NumberStyles.Float, CultureInfo.InvariantCulture, out var f) ? f : 0f,
                "Vector3" => new Vector3(F(p, "X"), F(p, "Y"), F(p, "Z")),
                "Color3" => new Vector4(F(p, "R"), F(p, "G"), F(p, "B"), 1),
                "Color3uint8" => uint.TryParse(p.Value, out var u)
                    ? new Vector4((u >> 16 & 255) / 255f, (u >> 8 & 255) / 255f, (u & 255) / 255f, 1)
                    : null,
                "CoordinateFrame" or "CFrame" => CFrame(new Vector3(F(p, "X"), F(p, "Y"), F(p, "Z")),
                    F(p, "R00"), F(p, "R01"), F(p, "R02"), F(p, "R10"), F(p, "R11"), F(p, "R12"), F(p, "R20"), F(p, "R21"), F(p, "R22")),
                _ => null,
            };
            if (value != null) inst.properties[name] = value;
        }
        foreach (var child in item.Elements("Item")) inst.children.Add(XmlItem(child, inst));
        return inst;
    }

    /// <summary>The asset id in a Roblox content link (rbxassetid://1, http://www.roblox.com/asset/?id=1, ...), or null.</summary>
    public static long? ContentAssetId(string? content)
    {
        if (string.IsNullOrWhiteSpace(content)) return null;
        var m = Regex.Match(content, @"^\s*rbxassetid://(\d+)", RegexOptions.IgnoreCase);
        if (!m.Success) m = Regex.Match(content, @"[?&]id=(\d+)", RegexOptions.IgnoreCase);
        if (!m.Success) m = Regex.Match(content, @"^\s*(\d+)\s*$");
        return m.Success && long.TryParse(m.Groups[1].Value, out var id) && id > 0 ? id : null;
    }

    // ----- meshes -----

    public sealed class Mesh
    {
        public Vector3[] position = Array.Empty<Vector3>();
        public Vector3[] normal = Array.Empty<Vector3>();
        /// <summary>Texture coordinates with (0, 0) at the top left of the picture, as glTF has them.</summary>
        public Vector2[] uv = Array.Empty<Vector2>();
        public int[] index = Array.Empty<int>();
    }

    public const int MaxMeshVertices = 200000;
    public const int MaxMeshFaces = 200000;

    public static Mesh ReadMesh(byte[] data)
    {
        var nl = Array.IndexOf(data, (byte)'\n', 0, Math.Min(data.Length, 32));
        if (nl < 0) throw new BadFileException("This is not a Roblox mesh file.");
        var header = Encoding.ASCII.GetString(data, 0, nl).Trim();
        if (!header.StartsWith("version ")) throw new BadFileException("This is not a Roblox mesh file.");
        var version = header.Substring(8);
        var mesh = version switch
        {
            "1.00" or "1.01" => ReadMeshV1(data, nl + 1, version == "1.00"),
            "2.00" or "3.00" or "3.01" => ReadMeshV2V3(data, nl + 1, version != "2.00"),
            "4.00" or "4.01" or "5.00" => ReadMeshV4V5(data, nl + 1, version == "5.00"),
            "6.00" or "7.00" => ReadMeshChunked(data, nl + 1),
            _ => throw new BadFileException($"Roblox mesh version {version} can't be read yet."),
        };
        foreach (var i in mesh.index)
            if (i < 0 || i >= mesh.position.Length) throw new BadFileException("The Roblox mesh is broken.");
        return mesh;
    }

    private static Mesh ReadMeshV1(byte[] data, int start, bool halfSize)
    {
        var text = Encoding.ASCII.GetString(data, start, data.Length - start);
        var lines = text.Split('\n', 2);
        if (lines.Length < 2 || !int.TryParse(lines[0].Trim(), out var faces) || faces < 0 || faces > MaxMeshFaces)
            throw new BadFileException("The Roblox mesh is broken.");
        var vectors = Regex.Matches(lines[1], @"\[([^\]]*)\]").Select(m => m.Groups[1].Value.Split(',')
            .Select(s => float.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out var f) ? f : float.NaN).ToArray()).ToList();
        if (vectors.Count < faces * 9 || vectors.Take(faces * 9).Any(v => v.Length < 3 || v.Any(float.IsNaN)))
            throw new BadFileException("The Roblox mesh is broken.");
        var n = faces * 3;
        var mesh = new Mesh { position = new Vector3[n], normal = new Vector3[n], uv = new Vector2[n], index = Enumerable.Range(0, n).ToArray() };
        for (var i = 0; i < n; i++)
        {
            var p = vectors[i * 3]; var no = vectors[i * 3 + 1]; var t = vectors[i * 3 + 2];
            mesh.position[i] = new Vector3(p[0], p[1], p[2]) * (halfSize ? 0.5f : 1f);
            var nv = new Vector3(no[0], no[1], no[2]);
            mesh.normal[i] = nv.LengthSquared() > 1e-12f ? Vector3.Normalize(nv) : Vector3.UnitY;
            mesh.uv[i] = new Vector2(t[0], 1 - t[1]); // version 1 meshes count v from the bottom
        }
        return mesh;
    }

    private static void ReadVertices(Cursor c, Mesh mesh, int count, int size)
    {
        if (count < 0 || count > MaxMeshVertices || size < 32) throw new BadFileException("The Roblox mesh is too big or broken.");
        mesh.position = new Vector3[count];
        mesh.normal = new Vector3[count];
        mesh.uv = new Vector2[count];
        for (var i = 0; i < count; i++)
        {
            var at = c.pos;
            mesh.position[i] = new Vector3(c.F32(), c.F32(), c.F32());
            var n = new Vector3(c.F32(), c.F32(), c.F32());
            mesh.normal[i] = n.LengthSquared() > 1e-12f ? Vector3.Normalize(n) : Vector3.UnitY;
            mesh.uv[i] = new Vector2(c.F32(), c.F32());
            c.pos = at;
            c.Bytes(size);
        }
    }

    private static int[] ReadFaces(Cursor c, int count, int size)
    {
        if (count < 0 || count > MaxMeshFaces || size < 12) throw new BadFileException("The Roblox mesh is too big or broken.");
        var index = new int[count * 3];
        for (var i = 0; i < count; i++)
        {
            var at = c.pos;
            index[i * 3] = c.I32(); index[i * 3 + 1] = c.I32(); index[i * 3 + 2] = c.I32();
            c.pos = at;
            c.Bytes(size);
        }
        return index;
    }

    /// <summary>Only the most detailed level of detail.</summary>
    private static int[] FirstLod(int[] index, uint[] lods)
    {
        if (lods.Length < 2) return index;
        var from = (int)lods[0];
        var to = (int)lods[1];
        if (from < 0 || to <= from || to * 3 > index.Length) return index;
        return index.AsSpan(from * 3, (to - from) * 3).ToArray();
    }

    private static Mesh ReadMeshV2V3(byte[] data, int start, bool hasLods)
    {
        var c = new Cursor(data, start);
        var headerSize = c.U16();
        var vertexSize = c.Byte();
        var faceSize = c.Byte();
        ushort lodSize = 0, lodCount = 0;
        if (hasLods) { lodSize = c.U16(); lodCount = c.U16(); }
        var vertexCount = c.I32();
        var faceCount = c.I32();
        c.pos = start + headerSize;
        var mesh = new Mesh();
        ReadVertices(c, mesh, vertexCount, vertexSize);
        var index = ReadFaces(c, faceCount, faceSize);
        var lods = new uint[hasLods ? lodCount : 0];
        for (var i = 0; i < lods.Length; i++) { var at = c.pos; lods[i] = c.U32(); c.pos = at; c.Bytes(Math.Max((int)lodSize, 4)); }
        mesh.index = FirstLod(index, lods);
        return mesh;
    }

    private static Mesh ReadMeshV4V5(byte[] data, int start, bool v5)
    {
        var c = new Cursor(data, start);
        var headerSize = c.U16();
        c.U16(); // lod type
        var vertexCount = c.I32();
        var faceCount = c.I32();
        var lodCount = c.U16();
        var boneCount = c.U16();
        c.pos = start + headerSize;
        var mesh = new Mesh();
        ReadVertices(c, mesh, vertexCount, 40);
        if (boneCount > 0) c.Bytes(vertexCount * 8); // skinning
        var index = ReadFaces(c, faceCount, 12);
        var lods = Enumerable.Range(0, lodCount).Select(_ => c.U32()).ToArray();
        mesh.index = FirstLod(index, lods);
        return mesh;
    }

    private static Mesh ReadMeshChunked(byte[] data, int start)
    {
        var c = new Cursor(data, start);
        Mesh? mesh = null;
        uint[] lods = Array.Empty<uint>();
        while (!c.AtEnd)
        {
            var name = Encoding.ASCII.GetString(c.Bytes(8));
            var version = c.U32();
            var size = c.I32();
            var body = c.Bytes(size);
            var b = new Cursor(body);
            if (name == "COREMESH")
            {
                if (version != 1)
                    throw new BadFileException("This Roblox mesh is compressed in a way RE:R can't read (Draco). Export it from Roblox Studio instead (see the page's help).");
                mesh = new Mesh();
                var vc = b.I32();
                ReadVertices(b, mesh, vc, 40);
                var fc = b.I32();
                mesh.index = ReadFaces(b, fc, 12);
            }
            else if (name == "LODS\0\0\0\0" && version == 1)
            {
                b.U16(); // lod type
                b.Byte(); // high quality lods
                var n = b.I32();
                if (n is > 0 and < 64) lods = Enumerable.Range(0, n).Select(_ => b.U32()).ToArray();
            }
        }
        if (mesh == null) throw new BadFileException("The Roblox mesh has no shape in it.");
        mesh.index = FirstLod(mesh.index, lods);
        return mesh;
    }
}
