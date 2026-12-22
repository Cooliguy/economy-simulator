using System.Numerics;
using System.Text;
using Roblox.Services;
using SixLabors.ImageSharp;
using SixLabors.ImageSharp.PixelFormats;

namespace Roblox.UnitTest;

public class RerAccessoryTest
{
    private static void Keep(string name, byte[] data)
    {
        var dir = Environment.GetEnvironmentVariable("RER_RENDER_PREVIEW");
        if (!string.IsNullOrEmpty(dir)) File.WriteAllBytes(Path.Combine(dir, name), data);
    }

    /// <summary>A closed cylinder around the Y axis (glTF space), from y0 to y1.</summary>
    private static RerAccessory.GlbMesh Cylinder(string name, float radius, float y0, float y1, Vector4 color, Vector3 centre = default, int sides = 24)
    {
        var pos = new List<Vector3>();
        var nrm = new List<Vector3>();
        var uv = new List<Vector2>();
        var idx = new List<int>();
        for (var i = 0; i <= sides; i++)
        {
            var a = i / (float)sides * MathF.PI * 2;
            var d = new Vector3(MathF.Cos(a), 0, MathF.Sin(a));
            pos.Add(centre + d * radius + new Vector3(0, y0, 0));
            pos.Add(centre + d * radius + new Vector3(0, y1, 0));
            nrm.Add(d);
            nrm.Add(d);
            uv.Add(new Vector2(i / (float)sides, 1));
            uv.Add(new Vector2(i / (float)sides, 0));
        }
        for (var i = 0; i < sides; i++)
        {
            int a = i * 2, b = a + 1, c = a + 2, d = a + 3;
            idx.AddRange(new[] { a, b, c, c, b, d });
        }
        foreach (var (y, up) in new[] { (y1, 1f), (y0, -1f) })
        {
            var mid = pos.Count;
            pos.Add(centre + new Vector3(0, y, 0));
            nrm.Add(new Vector3(0, up, 0));
            uv.Add(new Vector2(0.5f, 0.5f));
            for (var i = 0; i <= sides; i++)
            {
                var a = i / (float)sides * MathF.PI * 2;
                pos.Add(centre + new Vector3(MathF.Cos(a) * radius, y, MathF.Sin(a) * radius));
                nrm.Add(new Vector3(0, up, 0));
                uv.Add(new Vector2(0.5f, 0.5f));
            }
            for (var i = 0; i < sides; i++)
            {
                if (up > 0) idx.AddRange(new[] { mid, mid + i + 2, mid + i + 1 });
                else idx.AddRange(new[] { mid, mid + i + 1, mid + i + 2 });
            }
        }
        return new RerAccessory.GlbMesh { name = name, position = pos.ToArray(), normal = nrm.ToArray(), uv = uv.ToArray(), index = idx.ToArray(), color = color };
    }

    private static byte[] StripePng()
    {
        using var img = new Image<Rgba32>(8, 8);
        for (var y = 0; y < 8; y++)
        for (var x = 0; x < 8; x++)
            img[x, y] = y is 3 or 4 ? new Rgba32(250, 210, 40) : new Rgba32(255, 255, 255);
        using var ms = new MemoryStream();
        img.SaveAsPng(ms);
        return ms.ToArray();
    }

    /// <summary>A red top hat with a yellow band, sitting on the head, and a green feather at the front (+Z in glTF).</summary>
    public static byte[] TestHat()
    {
        var crown = Cylinder("Crown", 0.45f, 5.05f, 5.9f, new Vector4(0.6f, 0.02f, 0.02f, 1));
        crown.png = StripePng();
        return RerAccessory.WriteGlb(new[]
        {
            Cylinder("Brim", 0.8f, 5.0f, 5.08f, new Vector4(0.08f, 0.08f, 0.08f, 1)),
            crown,
            Cylinder("Feather", 0.08f, 5.1f, 5.7f, new Vector4(0.05f, 0.6f, 0.05f, 1), new Vector3(0, 0, 0.46f), 8),
        });
    }

    [Fact]
    public void ReadsAHatAndTurnsItToFaceLikeTheCharacter()
    {
        var glb = TestHat();
        Keep("test-hat.glb", glb);
        var model = RerAccessory.Read(glb);
        Assert.Equal(3, model.parts.Count);
        Assert.NotNull(model.parts[1].picture);
        Assert.NotNull(model.parts[1].uv);
        Assert.Null(model.parts[0].uv); // no picture: no picture coordinates
        // the feather was at glTF +Z (the front); the character faces -Z
        var feather = model.parts[2].position.Aggregate(Vector3.Zero, (a, b) => a + b) / model.parts[2].position.Length;
        Assert.True(feather.Z < -0.3f, $"feather at {feather}");
        // linear 0.6 red -> sRGB about 0.8
        Assert.InRange(model.parts[1].color.X, 0.78f, 0.82f);

        var json = Encoding.UTF8.GetString(RerAccessory.ToGameJson(model));
        Assert.StartsWith("{\"format\":\"rer-accessory-1\"", json);
        Assert.Contains("\"picture\":\"data:image/png;base64,", json);
        using var doc = System.Text.Json.JsonDocument.Parse(json);
        Assert.Equal(3, doc.RootElement.GetProperty("parts").GetArrayLength());
    }

    [Fact]
    public void DrawsTheHatAloneAndOnTheAvatar()
    {
        var model = RerAccessory.Read(TestHat());
        var thumb = RerRenderer.RenderAccessory(model);
        Keep("hat-thumbnail.png", thumb);
        using (var img = Image.Load<Rgba32>(thumb))
        {
            Assert.Equal(420, img.Width);
            Assert.Equal(0, img[2, 2].A);
            var mid = img[210, 230];
            Assert.True(mid.A == 255 && mid.R > mid.G + 60, $"hat middle colour {mid}");
        }

        var look = new RerRenderer.AvatarLook();
        var (plain, _) = RerRenderer.RenderAvatar(look);
        look.accessories.Add(model);
        var (withHat, headshot) = RerRenderer.RenderAvatar(look);
        Keep("avatar-hat.png", withHat);
        Keep("headshot-hat.png", headshot);
        Assert.NotEqual(plain, withHat);
        using var a = Image.Load<Rgba32>(withHat);
        // the top of the picture now shows the hat: some strongly red pixels in the upper part
        var red = 0;
        for (var y = 0; y < 120; y++)
        for (var x = 0; x < 420; x++)
        {
            var p = a[x, y];
            if (p.A == 255 && p.R > 150 && p.G < 80) red++;
        }
        Assert.True(red > 200, $"red hat pixels: {red}");
    }

    [Fact]
    public void TheTemplateIsAValidModelAroundTheCharacter()
    {
        var glb = RerRenderer.AccessoryTemplateGlb();
        Keep("rer-accessory-template.glb", glb);
        var model = RerAccessory.Read(glb);
        Assert.Equal(6, model.parts.Count);
        var maxY = model.parts.SelectMany(p => p.position).Max(v => v.Y);
        Assert.InRange(maxY, 5.0f, 5.2f); // the top of the head
    }

    [Fact]
    public void RefusesFilesItCannotUse()
    {
        Assert.Throws<RerAccessory.BadModelException>(() => RerAccessory.Read(Encoding.UTF8.GetBytes("not a model at all")));
        // far away from the character
        var far = RerAccessory.WriteGlb(new[] { Cylinder("Far", 0.5f, 40, 41, Vector4.One) });
        var e = Assert.Throws<RerAccessory.BadModelException>(() => RerAccessory.Read(far));
        Assert.Contains("too far", e.Message);
        // an outside file
        var hat = TestHat();
        var jsonLength = (int)BitConverter.ToUInt32(hat, 12);
        var json = Encoding.UTF8.GetString(hat, 20, jsonLength);
        var withUri = json.Replace("\"buffers\":[{", "\"buffers\":[{\"uri\":\"x.bin\",");
        Assert.NotEqual(json, withUri);
        var e2 = Assert.Throws<RerAccessory.BadModelException>(() => RerAccessory.Read(Rebuild(hat, withUri)));
        Assert.Contains("outside files", e2.Message);
        // compression it can't read
        var draco = json.Replace("\"asset\":{", "\"extensionsRequired\":[\"KHR_draco_mesh_compression\"],\"asset\":{");
        var e3 = Assert.Throws<RerAccessory.BadModelException>(() => RerAccessory.Read(Rebuild(hat, draco)));
        Assert.Contains("Draco", e3.Message);
        // cut short
        Assert.Throws<RerAccessory.BadModelException>(() => RerAccessory.Read(hat.Take(hat.Length / 2).ToArray()));
    }

    /// <summary>The same .glb with another JSON chunk.</summary>
    private static byte[] Rebuild(byte[] glb, string json)
    {
        var oldJson = (int)BitConverter.ToUInt32(glb, 12);
        var bin = glb.Skip(20 + oldJson).ToArray();
        var j = Encoding.UTF8.GetBytes(json);
        var padded = (j.Length + 3) & ~3;
        using var ms = new MemoryStream();
        using var w = new BinaryWriter(ms);
        w.Write(0x46546C67u);
        w.Write(2u);
        w.Write((uint)(12 + 8 + padded + bin.Length));
        w.Write((uint)padded);
        w.Write(0x4E4F534Au);
        w.Write(j);
        for (var i = j.Length; i < padded; i++) w.Write((byte)0x20);
        w.Write(bin);
        w.Flush();
        return ms.ToArray();
    }
}
