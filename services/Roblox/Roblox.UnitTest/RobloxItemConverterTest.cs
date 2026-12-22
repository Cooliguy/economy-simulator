using System.Numerics;
using System.Text;
using Roblox.Services;
using SixLabors.ImageSharp;
using SixLabors.ImageSharp.PixelFormats;

namespace Roblox.UnitTest;

/// <summary>Reading Roblox models and meshes, and turning a Roblox accessory into an RE:R one.</summary>
public class RobloxItemConverterTest
{
    // ----- building small Roblox files -----

    private static byte[] Interleave(uint[] values)
    {
        var n = values.Length;
        var r = new byte[n * 4];
        for (var i = 0; i < n; i++)
        {
            r[i] = (byte)(values[i] >> 24);
            r[n + i] = (byte)(values[i] >> 16);
            r[2 * n + i] = (byte)(values[i] >> 8);
            r[3 * n + i] = (byte)values[i];
        }
        return r;
    }

    private static byte[] Ints(params int[] v) => Interleave(v.Select(x => (uint)(x << 1 ^ x >> 31)).ToArray());

    private static byte[] Floats(params float[] v) =>
        Interleave(v.Select(f => { var b = (uint)BitConverter.SingleToInt32Bits(f); return b << 1 | b >> 31; }).ToArray());

    private static byte[] Str(string s)
    {
        var b = Encoding.UTF8.GetBytes(s);
        return BitConverter.GetBytes(b.Length).Concat(b).ToArray();
    }

    /// <summary>One instance per class; values per property. compress: 0 none, 1 LZ4 (literals only), 2 zstd.</summary>
    private sealed class BinaryModel
    {
        public readonly List<(string cls, List<(string name, byte type, byte[] value)> props, int parent)> items = new();

        public int Add(string cls, int parent = -1)
        {
            items.Add((cls, new(), parent));
            return items.Count - 1;
        }

        public void Prop(int item, string name, byte type, byte[] value) => items[item].props.Add((name, type, value));
        public void String(int item, string name, string value) => Prop(item, name, 0x01, Str(value));
        public void Vector3(int item, string name, Vector3 v) => Prop(item, name, 0x0E, Floats(v.X).Concat(Floats(v.Y)).Concat(Floats(v.Z)).ToArray());
        public void CFrame(int item, string name, Vector3 p, byte rotationId = 2) =>
            Prop(item, name, 0x10, new[] { rotationId }.Concat(Floats(p.X)).Concat(Floats(p.Y)).Concat(Floats(p.Z)).ToArray());

        private static byte[] Chunk(string name, byte[] data, int compress)
        {
            var head = Encoding.ASCII.GetBytes(name.PadRight(4, '\0'));
            byte[] packed;
            if (compress == 0) packed = data;
            else if (compress == 1) packed = Lz4Literals(data);
            else
            {
                using var z = new ZstdSharp.Compressor();
                packed = z.Wrap(data).ToArray();
            }
            return head.Concat(BitConverter.GetBytes(compress == 0 ? 0 : packed.Length)).Concat(BitConverter.GetBytes(data.Length))
                .Concat(new byte[4]).Concat(packed).ToArray();
        }

        private static byte[] Lz4Literals(byte[] data)
        {
            var o = new List<byte>();
            var n = data.Length;
            o.Add((byte)(Math.Min(n, 15) << 4));
            if (n >= 15)
            {
                var rest = n - 15;
                while (rest >= 255) { o.Add(255); rest -= 255; }
                o.Add((byte)rest);
            }
            o.AddRange(data);
            return o.ToArray();
        }

        public byte[] Build(int compress)
        {
            var o = new List<byte>();
            o.AddRange(Encoding.ASCII.GetBytes("<roblox!"));
            o.AddRange(new byte[] { 0x89, 0xFF, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0 });
            o.AddRange(BitConverter.GetBytes(items.Count));
            o.AddRange(BitConverter.GetBytes(items.Count));
            o.AddRange(new byte[8]);
            for (var i = 0; i < items.Count; i++)
            {
                var inst = BitConverter.GetBytes(i).Concat(Str(items[i].cls)).Append((byte)0).Concat(BitConverter.GetBytes(1)).Concat(Ints(i)).ToArray();
                o.AddRange(Chunk("INST", inst, compress));
            }
            for (var i = 0; i < items.Count; i++)
            {
                foreach (var (name, type, value) in items[i].props.Prepend(("Name", (byte)0x01, Str(items[i].cls))))
                    o.AddRange(Chunk("PROP", BitConverter.GetBytes(i).Concat(Str(name)).Append(type).Concat(value).ToArray(), compress));
            }
            // referents are stored as differences
            var children = Enumerable.Range(0, items.Count).ToArray();
            var parents = items.Select(t => t.parent).ToArray();
            int[] Deltas(int[] v) => v.Select((x, i) => i == 0 ? x : x - v[i - 1]).ToArray();
            var prnt = new byte[] { 0 }.Concat(BitConverter.GetBytes(items.Count)).Concat(Ints(Deltas(children))).Concat(Ints(Deltas(parents))).ToArray();
            o.AddRange(Chunk("PRNT", prnt, compress));
            o.AddRange(Chunk("END", Encoding.ASCII.GetBytes("</roblox>"), 0));
            return o.ToArray();
        }
    }

    /// <summary>A unit cube (-0.5..0.5) as a version 2 mesh: 24 vertices, 12 triangles.</summary>
    private static (Vector3[] p, Vector3[] n, Vector2[] uv, int[] idx) Cube()
    {
        var p = new List<Vector3>(); var n = new List<Vector3>(); var uv = new List<Vector2>(); var idx = new List<int>();
        foreach (var axis in new[] { Vector3.UnitX, Vector3.UnitY, Vector3.UnitZ, -Vector3.UnitX, -Vector3.UnitY, -Vector3.UnitZ })
        {
            var u = MathF.Abs(axis.Y) > 0.5f ? Vector3.UnitX : Vector3.UnitY;
            var v = Vector3.Cross(axis, u);
            var b = p.Count;
            foreach (var (s, t) in new[] { (-1, -1), (1, -1), (1, 1), (-1, 1) })
            {
                p.Add((axis + u * s + v * t) / 2);
                n.Add(axis);
                uv.Add(new Vector2((s + 1) / 2f, (t + 1) / 2f));
            }
            idx.AddRange(new[] { b, b + 1, b + 2, b, b + 2, b + 3 });
        }
        return (p.ToArray(), n.ToArray(), uv.ToArray(), idx.ToArray());
    }

    private static void Vertices(List<byte> o, (Vector3[] p, Vector3[] n, Vector2[] uv, int[] idx) m)
    {
        for (var i = 0; i < m.p.Length; i++)
        {
            foreach (var f in new[] { m.p[i].X, m.p[i].Y, m.p[i].Z, m.n[i].X, m.n[i].Y, m.n[i].Z, m.uv[i].X, m.uv[i].Y }) o.AddRange(BitConverter.GetBytes(f));
            o.AddRange(new byte[] { 0, 0, 0, 127, 255, 255, 255, 255 }); // tangent, colour
        }
    }

    private static byte[] MeshV2()
    {
        var m = Cube();
        var o = new List<byte>(Encoding.ASCII.GetBytes("version 2.00\n"));
        o.AddRange(BitConverter.GetBytes((ushort)12)); o.Add(40); o.Add(12);
        o.AddRange(BitConverter.GetBytes(m.p.Length)); o.AddRange(BitConverter.GetBytes(m.idx.Length / 3));
        Vertices(o, m);
        foreach (var i in m.idx) o.AddRange(BitConverter.GetBytes(i));
        return o.ToArray();
    }

    private static byte[] MeshV4(bool withLods)
    {
        var m = Cube();
        // a second (smaller) level of detail that must be left out
        var idx = withLods ? m.idx.Concat(new[] { 0, 1, 2 }).ToArray() : m.idx;
        var o = new List<byte>(Encoding.ASCII.GetBytes("version 4.00\n"));
        o.AddRange(BitConverter.GetBytes((ushort)24)); o.AddRange(BitConverter.GetBytes((ushort)0));
        o.AddRange(BitConverter.GetBytes(m.p.Length)); o.AddRange(BitConverter.GetBytes(idx.Length / 3));
        o.AddRange(BitConverter.GetBytes((ushort)(withLods ? 3 : 0))); o.AddRange(BitConverter.GetBytes((ushort)0));
        o.AddRange(BitConverter.GetBytes(0)); o.AddRange(BitConverter.GetBytes((ushort)0)); o.Add(0); o.Add(0);
        Vertices(o, m);
        foreach (var i in idx) o.AddRange(BitConverter.GetBytes(i));
        if (withLods) foreach (var l in new[] { 0, 12, 13 }) o.AddRange(BitConverter.GetBytes(l));
        return o.ToArray();
    }

    private static byte[] MeshV6(uint coreVersion = 1)
    {
        var m = Cube();
        var body = new List<byte>();
        body.AddRange(BitConverter.GetBytes(m.p.Length));
        Vertices(body, m);
        body.AddRange(BitConverter.GetBytes(m.idx.Length / 3));
        foreach (var i in m.idx) body.AddRange(BitConverter.GetBytes(i));
        var o = new List<byte>(Encoding.ASCII.GetBytes("version 6.00\n"));
        o.AddRange(Encoding.ASCII.GetBytes("COREMESH"));
        o.AddRange(BitConverter.GetBytes(coreVersion));
        o.AddRange(BitConverter.GetBytes(body.Count));
        o.AddRange(body);
        return o.ToArray();
    }

    private static byte[] MeshV1()
    {
        var m = Cube();
        var sb = new StringBuilder("version 1.00\n").Append(m.idx.Length / 3).Append('\n');
        foreach (var i in m.idx)
            sb.Append($"[{m.p[i].X * 2},{m.p[i].Y * 2},{m.p[i].Z * 2}][{m.n[i].X},{m.n[i].Y},{m.n[i].Z}][{m.uv[i].X},{1 - m.uv[i].Y},0]");
        return Encoding.ASCII.GetBytes(sb.ToString());
    }

    private static byte[] RedPicture(int size)
    {
        using var img = new Image<Rgba32>(size, size, new Rgba32(255, 0, 0, 255));
        using var ms = new MemoryStream();
        img.SaveAsPng(ms);
        return ms.ToArray();
    }

    private static void KeepAvatar(string name, RerAccessory.Model model)
    {
        var dir = Environment.GetEnvironmentVariable("RER_RENDER_PREVIEW");
        if (string.IsNullOrEmpty(dir)) return;
        var look = new RerRenderer.AvatarLook();
        look.accessories.Add(model);
        File.WriteAllBytes(Path.Combine(dir, name), RerRenderer.RenderAvatar(look).thumbnail);
    }

    // ----- tests -----

    [Theory]
    [InlineData(0)]
    [InlineData(1)]
    [InlineData(2)]
    public void ReadsBinaryModels(int compress)
    {
        var b = new BinaryModel();
        var acc = b.Add("Accessory");
        var handle = b.Add("Part", acc);
        b.String(handle, "Name", "Handle");
        var mesh = b.Add("SpecialMesh", handle);
        b.String(mesh, "MeshId", "http://www.roblox.com/asset/?id=111");
        b.Vector3(mesh, "Scale", new Vector3(1, 2, 3));
        var att = b.Add("Attachment", handle);
        b.String(att, "Name", "HatAttachment");
        b.CFrame(att, "CFrame", new Vector3(0, -0.25f, 0));

        var top = RobloxFiles.ReadModel(b.Build(compress));
        var a = Assert.Single(top);
        Assert.Equal("Accessory", a.className);
        var h = Assert.Single(a.children);
        Assert.Equal("Handle", h.Name);
        Assert.Equal(2, h.children.Count);
        var sm = h.children.Single(c => c.className == "SpecialMesh");
        Assert.Equal(111, RobloxFiles.ContentAssetId(sm.Get<string>("MeshId")));
        Assert.Equal(new Vector3(1, 2, 3), sm.GetValue<Vector3>("Scale"));
        var cf = h.children.Single(c => c.className == "Attachment").GetValue<Matrix4x4>("CFrame");
        Assert.Equal(new Vector3(0, -0.25f, 0), cf!.Value.Translation);
        Assert.Equal(Vector3.UnitX, Vector3.TransformNormal(Vector3.UnitX, cf.Value));
    }

    [Fact]
    public void SpecialRotationsAreRotations()
    {
        var count = 0;
        for (byte id = 1; id <= 36; id++)
        {
            float[] r;
            try { r = RobloxFiles.SpecialRotation(id); }
            catch (RobloxFiles.BadFileException) { continue; }
            count++;
            var m = RobloxFiles.CFrame(Vector3.Zero, r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[7], r[8]);
            Assert.Equal(1, m.GetDeterminant(), 3);
        }
        Assert.Equal(24, count);
        Assert.Equal(new float[] { 1, 0, 0, 0, 1, 0, 0, 0, 1 }, RobloxFiles.SpecialRotation(2));
    }

    [Fact]
    public void ReadsXmlModels()
    {
        var xml = "<roblox version=\"4\">\n" +
                  "  <Item class=\"Shirt\" referent=\"RBX1\">\n" +
                  "    <Properties>\n" +
                  "      <string name=\"Name\">Shirt</string>\n" +
                  "      <Content name=\"ShirtTemplate\"><url>rbxassetid://4242</url></Content>\n" +
                  "    </Properties>\n" +
                  "  </Item>\n" +
                  "</roblox>";
        Assert.Equal(4242, RobloxItemConverter.ClothingTemplateId(Encoding.UTF8.GetBytes(xml)));
    }

    [Fact]
    public void ReadsClothingFromBinary()
    {
        var b = new BinaryModel();
        var p = b.Add("Pants");
        b.String(p, "PantsTemplate", "http://www.roblox.com/asset/?id=777");
        Assert.Equal(777, RobloxItemConverter.ClothingTemplateId(b.Build(1)));
    }

    [Fact]
    public void ReadsMeshVersions()
    {
        var v1 = MeshV1();
        foreach (var data in new[] { v1, MeshV2(), MeshV4(false), MeshV4(true), MeshV6() })
        {
            var m = RobloxFiles.ReadMesh(data);
            Assert.Equal(data == v1 ? 36 : 24, m.position.Length); // version 1 meshes have three points per triangle
            Assert.Equal(36, m.index.Length);
            var min = m.position.Aggregate(new Vector3(float.MaxValue), Vector3.Min);
            var max = m.position.Aggregate(new Vector3(float.MinValue), Vector3.Max);
            Assert.Equal(new Vector3(-0.5f), min);
            Assert.Equal(new Vector3(0.5f), max);
        }
        // version 1 counts v from the bottom; the reader turns it the same way as the others
        Assert.Equal(RobloxFiles.ReadMesh(MeshV2()).uv[0], RobloxFiles.ReadMesh(MeshV1()).uv[0]);
    }

    [Fact]
    public void RefusesDracoMeshes()
    {
        var e = Assert.Throws<RobloxFiles.BadFileException>(() => RobloxFiles.ReadMesh(MeshV6(2)));
        Assert.Contains("Draco", e.Message);
        Assert.Throws<RobloxFiles.BadFileException>(() => RobloxFiles.ReadMesh(Encoding.ASCII.GetBytes("hello")));
    }

    private static (Vector3 min, Vector3 max) Bounds(RerAccessory.Model model)
    {
        var all = model.parts.SelectMany(p => p.position).ToArray();
        return (all.Aggregate(new Vector3(float.MaxValue), Vector3.Min), all.Aggregate(new Vector3(float.MinValue), Vector3.Max));
    }

    private static void Near(Vector3 expected, Vector3 actual)
    {
        Assert.True(Vector3.Distance(expected, actual) < 1e-3f, $"expected {expected}, got {actual}");
    }

    [Fact]
    public async Task HatSitsOnTheHead()
    {
        var b = new BinaryModel();
        var acc = b.Add("Accessory");
        var handle = b.Add("Part", acc);
        b.String(handle, "Name", "Handle");
        var mesh = b.Add("SpecialMesh", handle);
        b.String(mesh, "MeshId", "rbxassetid://10");
        b.String(mesh, "TextureId", "rbxassetid://11");
        b.Vector3(mesh, "Scale", new Vector3(1.2f, 0.5f, 1.2f));
        b.Vector3(mesh, "Offset", new Vector3(0, 0, -0.1f));
        var att = b.Add("Attachment", handle);
        b.String(att, "Name", "HatAttachment");
        b.CFrame(att, "CFrame", new Vector3(0, -0.25f, 0));

        var fetched = new List<long>();
        var glb = await RobloxItemConverter.AccessoryToGlb(b.Build(1), id =>
        {
            fetched.Add(id);
            return Task.FromResult(id == 10 ? MeshV4(true) : RedPicture(2048));
        });
        Assert.Equal(new long[] { 10, 11 }, fetched);

        var model = RerAccessory.Read(glb);
        KeepAvatar("roblox-hat-avatar.png", model);
        var part = Assert.Single(model.parts);
        Assert.Equal(12, part.index.Length / 3);
        Assert.NotNull(part.picture);
        using (var pic = Image.Load(part.picture))
            Assert.Equal(1024, pic.Width); // made small enough for RE:R
        // the handle's centre is 0.25 above the head's top (5.1): y 5.35, the mesh 0.5 tall, moved 0.1 to the front (-Z)
        var (min, max) = Bounds(model);
        Near(new Vector3(-0.6f, 5.1f, -0.7f), min);
        Near(new Vector3(0.6f, 5.6f, 0.5f), max);
    }

    [Fact]
    public async Task OldHatsUseTheirAttachmentPoint()
    {
        var b = new BinaryModel();
        var hat = b.Add("Hat");
        b.CFrame(hat, "AttachmentPoint", new Vector3(0, -0.5f, 0));
        var handle = b.Add("Part", hat);
        b.String(handle, "Name", "Handle");
        b.Prop(handle, "Color3uint8", 0x1A, new byte[] { 0, 255, 0 });
        var mesh = b.Add("SpecialMesh", handle);
        b.String(mesh, "MeshId", "http://www.roblox.com/asset/?id=5");

        var model = RerAccessory.Read(await RobloxItemConverter.AccessoryToGlb(b.Build(0), _ => Task.FromResult(MeshV2())));
        // the head's top (5) is 0.5 below the handle's centre: the cube spans 5 .. 6
        var (min, max) = Bounds(model);
        Near(new Vector3(-0.5f, 5, -0.5f), min);
        Near(new Vector3(0.5f, 6, 0.5f), max);
        var part = Assert.Single(model.parts);
        Assert.Null(part.picture);
        Assert.True(part.color.Y > 0.9f && part.color.X < 0.1f, "the handle's green colour");
    }

    [Fact]
    public async Task MeshPartsAreStretchedToTheirSize()
    {
        var b = new BinaryModel();
        var acc = b.Add("Accessory");
        var handle = b.Add("MeshPart", acc);
        b.String(handle, "Name", "Handle");
        b.String(handle, "MeshId", "rbxassetid://20");
        b.Vector3(handle, "size", new Vector3(2, 1, 1));
        var att = b.Add("Attachment", handle);
        b.String(att, "Name", "BodyBackAttachment");
        b.CFrame(att, "CFrame", new Vector3(0, 0, -0.5f));

        var model = RerAccessory.Read(await RobloxItemConverter.AccessoryToGlb(b.Build(2), _ => Task.FromResult(MeshV6())));
        KeepAvatar("roblox-back-avatar.png", model);
        // body back (0, 3, 0.5) with the handle's centre 0.5 behind it
        var (min, max) = Bounds(model);
        Near(new Vector3(-1, 2.5f, 0.5f), min);
        Near(new Vector3(1, 3.5f, 1.5f), max);
    }

    [Fact]
    public async Task ExplainsWhatIsMissing()
    {
        var b = new BinaryModel();
        b.Add("Accessory");
        var e = await Assert.ThrowsAsync<RerAccessory.BadModelException>(() =>
            RobloxItemConverter.AccessoryToGlb(b.Build(0), _ => Task.FromResult(Array.Empty<byte>())));
        Assert.Contains("no Handle", e.Message);
        await Assert.ThrowsAsync<RerAccessory.BadModelException>(() =>
            RobloxItemConverter.AccessoryToGlb(Encoding.ASCII.GetBytes("not a model"), _ => Task.FromResult(Array.Empty<byte>())));
    }
}
