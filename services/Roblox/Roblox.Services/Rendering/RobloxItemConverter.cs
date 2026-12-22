using System.Numerics;
using SixLabors.ImageSharp;
using SixLabors.ImageSharp.Formats.Png;
using SixLabors.ImageSharp.PixelFormats;
using SixLabors.ImageSharp.Processing;

namespace Roblox.Services;

/// <summary>
/// Turns a creator's own Roblox accessory or clothing into an RE:R item: accessories become RE:R 3D models (.glb),
/// placed on the body the way Roblox's R6 character wears them (one body unit is one stud, and the body parts are
/// where R6 has them), and clothing becomes its template picture.
/// </summary>
public static class RobloxItemConverter
{
    /// <summary>Downloads one Roblox asset (a mesh or a picture) by id.</summary>
    public delegate Task<byte[]> Fetch(long assetId);

    // where R6 (and the RE:R body) has each attachment, feet at y = 0, the character facing -Z
    private static readonly Dictionary<string, Vector3> BodyAttachments = new()
    {
        ["HatAttachment"] = new(0, 5.1f, 0),
        ["HairAttachment"] = new(0, 5.1f, 0),
        ["FaceFrontAttachment"] = new(0, 4.5f, -0.6f),
        ["FaceCenterAttachment"] = new(0, 4.5f, 0),
        ["NeckAttachment"] = new(0, 4, 0),
        ["BodyFrontAttachment"] = new(0, 3, -0.5f),
        ["BodyBackAttachment"] = new(0, 3, 0.5f),
        ["LeftCollarAttachment"] = new(-1, 4, 0),
        ["RightCollarAttachment"] = new(1, 4, 0),
        ["WaistFrontAttachment"] = new(0, 2, -0.5f),
        ["WaistCenterAttachment"] = new(0, 2, 0),
        ["WaistBackAttachment"] = new(0, 2, 0.5f),
        ["LeftShoulderAttachment"] = new(-1.5f, 4, 0),
        ["RightShoulderAttachment"] = new(1.5f, 4, 0),
        ["LeftFootAttachment"] = new(-0.5f, 0, 0),
        ["RightFootAttachment"] = new(0.5f, 0, 0),
    };

    private static readonly Vector3 HeadTop = new(0, 5, 0); // where hats without an attachment sit (old Hat items)

    private static RobloxFiles.Instance FindAccessory(List<RobloxFiles.Instance> top)
    {
        var all = top.SelectMany(t => t.Descendants().Prepend(t)).ToList();
        return all.FirstOrDefault(i => i.IsA("Accessory", "Hat", "Accoutrement"))
               ?? all.FirstOrDefault(i => i.Child("Handle") != null)
               ?? throw new RerAccessory.BadModelException("This Roblox item has no accessory in it.");
    }

    /// <summary>Converts a Roblox accessory model file into an RE:R accessory (.glb). Throws BadModelException with the reason.</summary>
    public static async Task<byte[]> AccessoryToGlb(byte[] modelFile, Fetch fetch)
    {
        List<RobloxFiles.Instance> top;
        try { top = RobloxFiles.ReadModel(modelFile); }
        catch (RobloxFiles.BadFileException e) { throw new RerAccessory.BadModelException(e.Message); }

        var accessory = FindAccessory(top);
        var handle = accessory.Child("Handle") ?? throw new RerAccessory.BadModelException("This Roblox accessory has no Handle.");

        // the mesh and its picture
        string? meshContent, textureContent;
        Func<RobloxFiles.Mesh, Matrix4x4> meshToHandle;
        var tint = Vector3.One;
        var special = handle.children.FirstOrDefault(c => c.IsA("SpecialMesh", "FileMesh"));
        if (handle.IsA("MeshPart"))
        {
            meshContent = handle.Get<string>("MeshId") ?? handle.Get<string>("MeshID");
            textureContent = handle.Get<string>("TextureID") ?? handle.Get<string>("TextureId");
            var size = handle.GetValue<Vector3>("size") ?? handle.GetValue<Vector3>("Size") ?? Vector3.One;
            // a MeshPart stretches its mesh to the part's size
            meshToHandle = m =>
            {
                var min = m.position.Aggregate(new Vector3(float.MaxValue), Vector3.Min);
                var max = m.position.Aggregate(new Vector3(float.MinValue), Vector3.Max);
                var extent = Vector3.Max(max - min, new Vector3(1e-4f));
                var s = size / extent;
                return Matrix4x4.CreateTranslation(-(min + max) / 2) * Matrix4x4.CreateScale(s);
            };
        }
        else if (special != null)
        {
            meshContent = special.Get<string>("MeshId");
            textureContent = special.Get<string>("TextureId");
            var scale = special.GetValue<Vector3>("Scale") ?? Vector3.One;
            var offset = special.GetValue<Vector3>("Offset") ?? Vector3.Zero;
            tint = special.GetValue<Vector3>("VertexColor") ?? Vector3.One;
            meshToHandle = _ => Matrix4x4.CreateScale(scale) * Matrix4x4.CreateTranslation(offset);
        }
        else
        {
            throw new RerAccessory.BadModelException("This Roblox accessory has no mesh (its Handle has no SpecialMesh and isn't a MeshPart).");
        }
        var meshId = RobloxFiles.ContentAssetId(meshContent)
                     ?? throw new RerAccessory.BadModelException("This Roblox accessory's mesh is not a Roblox asset.");
        var textureId = RobloxFiles.ContentAssetId(textureContent);

        // where the handle sits on the body
        Matrix4x4 handleToBody;
        var attachment = handle.children.FirstOrDefault(c => c.IsA("Attachment") && BodyAttachments.ContainsKey(c.Name));
        if (attachment != null)
        {
            var local = attachment.GetValue<Matrix4x4>("CFrame") ?? Matrix4x4.Identity;
            if (!Matrix4x4.Invert(local, out var inverse)) throw new RerAccessory.BadModelException("The accessory's attachment is broken.");
            handleToBody = inverse * Matrix4x4.CreateTranslation(BodyAttachments[attachment.Name]);
        }
        else
        {
            // old hats: AttachmentPoint is where the head's top is, in the handle's space
            var point = accessory.GetValue<Matrix4x4>("AttachmentPoint") ?? Matrix4x4.Identity;
            if (!Matrix4x4.Invert(point, out var inverse)) throw new RerAccessory.BadModelException("The accessory's attachment point is broken.");
            handleToBody = inverse * Matrix4x4.CreateTranslation(HeadTop);
        }

        RobloxFiles.Mesh mesh;
        try { mesh = RobloxFiles.ReadMesh(await fetch(meshId)); }
        catch (RobloxFiles.BadFileException e) { throw new RerAccessory.BadModelException(e.Message); }
        if (mesh.index.Length / 3 > RerAccessory.MaxTriangles || mesh.position.Length > RerAccessory.MaxVertices)
            throw new RerAccessory.BadModelException($"The accessory's mesh is too detailed for RE:R (at most {RerAccessory.MaxTriangles} triangles).");

        byte[]? png = null;
        if (textureId != null) png = PictureToPng(await fetch(textureId.Value));

        var toBody = meshToHandle(mesh) * handleToBody;
        if (!Matrix4x4.Invert(toBody, out var inv)) throw new RerAccessory.BadModelException("The accessory has a broken size.");
        var normalMatrix = Matrix4x4.Transpose(inv);

        // body space faces -Z; the .glb's front is +Z (a half turn around Y, as RerAccessory reads it back)
        var glb = new RerAccessory.GlbMesh
        {
            name = accessory.Name,
            position = mesh.position.Select(p => Vector3.Transform(p, toBody)).Select(v => new Vector3(-v.X, v.Y, -v.Z)).ToArray(),
            normal = mesh.normal.Select(n =>
            {
                var t = Vector3.TransformNormal(n, normalMatrix);
                t = t.LengthSquared() > 1e-12f ? Vector3.Normalize(t) : Vector3.UnitY;
                return new Vector3(-t.X, t.Y, -t.Z);
            }).ToArray(),
            uv = png != null ? mesh.uv : null,
            index = mesh.index,
            png = png,
        };
        if (toBody.GetDeterminant() < 0) // a mirrored scale turns the triangles inside out
            for (var t = 0; t + 2 < glb.index.Length; t += 3)
                (glb.index[t + 1], glb.index[t + 2]) = (glb.index[t + 2], glb.index[t + 1]);

        var srgb = png != null ? tint : HandleColour(handle) * tint;
        glb.color = new Vector4(ToLinear(srgb.X), ToLinear(srgb.Y), ToLinear(srgb.Z), 1);

        var bytes = RerAccessory.WriteGlb(new[] { glb });
        RerAccessory.Read(bytes); // the same checks an upload gets (size on the body, limits)
        return bytes;
    }

    private static Vector3 HandleColour(RobloxFiles.Instance handle)
    {
        var c = handle.GetValue<Vector4>("Color3uint8") ?? handle.GetValue<Vector4>("Color");
        return c != null ? new Vector3(c.Value.X, c.Value.Y, c.Value.Z) : new Vector3(0.64f, 0.64f, 0.64f);
    }

    private static float ToLinear(float c) => c <= 0.04045f ? c / 12.92f : MathF.Pow((c + 0.055f) / 1.055f, 2.4f);

    /// <summary>Any picture as a PNG RE:R accepts in an accessory (at most 1024 pixels a side and 1 MB).</summary>
    public static byte[] PictureToPng(byte[] picture)
    {
        Image<Rgba32> image;
        try { image = Image.Load<Rgba32>(picture); }
        catch (Exception) { throw new RerAccessory.BadModelException("The accessory's picture can't be read."); }
        using (image)
        {
            var side = RerAccessory.MaxPictureSide;
            while (true)
            {
                if (image.Width > side || image.Height > side)
                    image.Mutate(x => x.Resize(new ResizeOptions { Size = new Size(side, side), Mode = ResizeMode.Max }));
                using var ms = new MemoryStream();
                image.Save(ms, new PngEncoder { CompressionLevel = PngCompressionLevel.BestCompression });
                if (ms.Length <= RerAccessory.MaxPictureBytes) return ms.ToArray();
                side /= 2;
                if (side < 64) throw new RerAccessory.BadModelException("The accessory's picture is too big.");
            }
        }
    }

    /// <summary>The template picture's asset id in a Roblox shirt, pants or t-shirt model file.</summary>
    public static long ClothingTemplateId(byte[] modelFile)
    {
        List<RobloxFiles.Instance> top;
        try { top = RobloxFiles.ReadModel(modelFile); }
        catch (RobloxFiles.BadFileException e) { throw new RerAccessory.BadModelException(e.Message); }
        foreach (var inst in top.SelectMany(t => t.Descendants().Prepend(t)))
        {
            var content = inst.className switch
            {
                "Shirt" => inst.Get<string>("ShirtTemplate"),
                "Pants" => inst.Get<string>("PantsTemplate"),
                "ShirtGraphic" => inst.Get<string>("Graphic"),
                _ => null,
            };
            var id = RobloxFiles.ContentAssetId(content);
            if (id != null) return id.Value;
        }
        throw new RerAccessory.BadModelException("This Roblox clothing has no template picture in it.");
    }
}
