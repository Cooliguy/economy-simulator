using System.Numerics;
using System.Text.Json;
using SixLabors.ImageSharp;
using SixLabors.ImageSharp.PixelFormats;
using SixLabors.ImageSharp.Processing;

namespace Roblox.Services;

/// <summary>
/// RE:R's own picture renderer: draws avatars (the blocky character the game app uses, with body colours, face,
/// shirt, pants and t-shirt) and places (their parts) without the old Roblox renderer. It casts one ray per pixel
/// through a small scene of boxes, cylinders and spheres, so it needs no graphics card. Pictures are drawn at 3x
/// and scaled down for smooth edges.
/// </summary>
public static class RerRenderer
{
    // ----- the clothing template (585 x 559), the same layout the game app uses -----
    public const int TemplateW = 585;
    public const int TemplateH = 559;

    private static readonly Dictionary<string, int[]> TorsoPanels = new()
    {
        ["+y"] = new[] { 231, 8, 128, 64 }, ["-y"] = new[] { 231, 204, 128, 64 },
        ["-z"] = new[] { 231, 74, 128, 128 }, ["+z"] = new[] { 427, 74, 128, 128 },
        ["+x"] = new[] { 165, 74, 64, 128 }, ["-x"] = new[] { 361, 74, 64, 128 },
    };
    private static readonly Dictionary<string, int[]> RightLimbPanels = new()
    {
        ["+y"] = new[] { 217, 289, 64, 64 }, ["-y"] = new[] { 217, 485, 64, 64 },
        ["-z"] = new[] { 217, 355, 64, 128 }, ["+z"] = new[] { 85, 355, 64, 128 },
        ["+x"] = new[] { 151, 355, 64, 128 }, ["-x"] = new[] { 19, 355, 64, 128 },
    };
    private static readonly Dictionary<string, int[]> LeftLimbPanels = new()
    {
        ["+y"] = new[] { 308, 289, 64, 64 }, ["-y"] = new[] { 308, 485, 64, 64 },
        ["-z"] = new[] { 308, 355, 64, 128 }, ["+z"] = new[] { 440, 355, 64, 128 },
        ["+x"] = new[] { 506, 355, 64, 128 }, ["-x"] = new[] { 374, 355, 64, 128 },
    };
    private static readonly int[] TorsoArea = { 0, 0, TemplateW, 280 };
    private static readonly int[] RightLimbArea = { 0, 280, 295, TemplateH - 280 };
    private static readonly int[] LeftLimbArea = { 295, 280, TemplateW - 295, TemplateH - 280 };

    private enum Shape { Box, Cylinder, Ball }

    private sealed class Solid
    {
        public Shape shape;
        public Vector3 min, max; // world-space bounds (no rotation for avatars; places use rotate())
        public Matrix4x4 toLocal = Matrix4x4.Identity; // world -> part space (centred, unrotated)
        public Matrix4x4 toWorldNormal = Matrix4x4.Identity;
        public Vector3 half; // half size in part space
        public Vector3 color = new(0.64f, 0.64f, 0.65f);
        public float alpha = 1;
        public Image<Rgba32>? template; // clothing template for this part
        public Dictionary<string, int[]>? panels;
        public Func<float, float, Vector4?>? face; // head front: (u, v) -> colour with alpha
    }

    private readonly struct Hit
    {
        public readonly float t;
        public readonly Vector3 normal; // world space
        public readonly Vector3 local; // hit point in part space
        public readonly Solid solid;
        public Hit(float t, Vector3 normal, Vector3 local, Solid solid)
        {
            this.t = t;
            this.normal = normal;
            this.local = local;
            this.solid = solid;
        }
    }

    // ----- avatars -----

    public sealed class AvatarLook
    {
        public Dictionary<string, string> colors = new(); // head, torso, leftArm, rightArm, leftLeg, rightLeg: #rrggbb
        public Image<Rgba32>? face, shirt, pants, tshirt;
        /// <summary>Worn accessories (hats and the like), already read from their .glb files.</summary>
        public List<RerAccessory.Model> accessories = new();
        /// <summary>Body parts that take the place of the plain ones, by slot (head, torso, leftArm ...).</summary>
        public Dictionary<string, RerAccessory.Model> bodyParts = new();
        /// <summary>Gear held in the right hand (the arm is raised forward, as in games).</summary>
        public RerAccessory.Model? gear;
    }

    /// <summary>The full-body picture (420 x 420) and the headshot (150 x 150), as PNG bytes.</summary>
    public static (byte[] thumbnail, byte[] headshot) RenderAvatar(AvatarLook look)
    {
        var pieces = BuildCharacter(look);
        try
        {
            var cam = Camera(yawDegrees: 22, pitchDegrees: 12);
            var thumb = RasterAvatar(pieces, cam, 420, MeshBounds(pieces, cam, 0.06f));
            // the headshot frames the head and what is worn on it (hats, hair: accessories whose middle is up at the head)
            var onHead = pieces.Where(p => p.slot == "head" || (p.accessory && p.slot == null && (p.model.min.Y + p.model.max.Y) / 2 >= 4));
            var headshot = RasterAvatar(pieces, cam, 150, MeshBounds(onHead, cam, 0.12f));
            return (thumb, headshot);
        }
        finally
        {
            DisposePictures(pieces);
        }
    }

    private static void DisposePictures(List<Piece> pieces)
    {
        foreach (var t in pieces.Select(p => p.template).Where(t => t != null).Distinct()) t!.Dispose();
        foreach (var t in pieces.Select(p => p.picture).Where(t => t != null).Distinct()) t!.Dispose();
    }

    /// <summary>
    /// A model item's catalog picture (420 x 420 PNG): the model alone, seen like the avatar pictures. Body parts
    /// draw their skin parts in grey (the colour the player picks shows in games).
    /// </summary>
    public static byte[] RenderAccessory(RerAccessory.Model model, bool bodyPart = false, bool gear = false)
    {
        var pieces = AccessoryPieces(model, bodyPart ? new Vector3(0.64f, 0.635f, 0.647f) : null, gear ? RerAccessory.Joint("rightArm") : null);
        if (gear)
        {
            // gear is shown as it is held out in games (made with the arm hanging down)
            foreach (var p in pieces) p.rotation = Matrix4x4.CreateRotationX(MathF.PI / 2);
        }
        try
        {
            var cam = Camera(yawDegrees: 22, pitchDegrees: 12);
            return RasterAvatar(pieces, cam, 420, MeshBounds(pieces, cam, 0.1f));
        }
        finally
        {
            DisposePictures(pieces);
        }
    }

    /// <summary>
    /// A model's parts as pieces to draw. With joint, the parts are moved so the joint is their origin (body parts and
    /// gear, which swing from a joint). With skin, pure white parts take that colour.
    /// </summary>
    private static List<Piece> AccessoryPieces(RerAccessory.Model model) => AccessoryPieces(model, null);

    private static List<Piece> AccessoryPieces(RerAccessory.Model model, Vector3? skin, Vector3? joint = null, bool leaveOutSkin = false)
    {
        var result = new List<Piece>();
        var shift = joint ?? Vector3.Zero;
        foreach (var part in model.parts)
        {
            if (leaveOutSkin && RerAccessory.IsSkin(part)) continue;
            Image<Rgba32>? picture = null;
            if (part.picture != null && part.uv != null)
            {
                try
                {
                    picture = Image.Load<Rgba32>(part.picture);
                }
                catch (Exception)
                {
                    picture = null; // checked on upload; draw the plain colour if it fails now
                }
            }
            var model3 = new ModelPart
            {
                position = joint == null ? part.position : part.position.Select(v => v - shift).ToArray(),
                normal = part.normal, uv = picture != null ? part.uv : null, index = part.index,
            };
            model3.min = model3.position.Aggregate(new Vector3(float.MaxValue), Vector3.Min);
            model3.max = model3.position.Aggregate(new Vector3(float.MinValue), Vector3.Max);
            result.Add(new Piece
            {
                model = model3, offset = shift,
                color = skin != null && RerAccessory.IsSkin(part) ? skin.Value : new Vector3(part.color.X, part.color.Y, part.color.Z),
                accessory = true, picture = picture, opacity = part.color.W,
            });
        }
        return result;
    }

    /// <summary>
    /// The accessory template: the character as a .glb file in accessory space (body units, feet at the origin,
    /// facing +Z, glTF's front), to build accessories around in Blender.
    /// </summary>
    public static byte[] AccessoryTemplateGlb()
    {
        var m = Model.Value;
        var parts = new (string name, string part, Vector3 joint, Vector4 color)[]
        {
            ("Head", "head", new Vector3(0, 4, 0), new Vector4(0.89f, 0.58f, 0.33f, 1)),
            ("Torso", "torso", new Vector3(0, 2, 0), new Vector4(0.05f, 0.21f, 0.69f, 1)),
            ("RightArm", "rightArm", new Vector3(1.5f, 4, 0), new Vector4(0.89f, 0.58f, 0.33f, 1)),
            ("LeftArm", "leftArm", new Vector3(-1.5f, 4, 0), new Vector4(0.89f, 0.58f, 0.33f, 1)),
            ("RightLeg", "rightLeg", new Vector3(0.5f, 2, 0), new Vector4(0.03f, 0.05f, 0.1f, 1)),
            ("LeftLeg", "leftLeg", new Vector3(-0.5f, 2, 0), new Vector4(0.03f, 0.05f, 0.1f, 1)),
        };
        return RerAccessory.WriteGlb(parts.Select(p =>
        {
            var mp = m[p.part];
            // character space faces -Z; glTF's front is +Z: a half turn around Y
            return new RerAccessory.GlbMesh
            {
                name = p.name,
                position = mp.position.Select(v => v + p.joint).Select(v => new Vector3(-v.X, v.Y, -v.Z)).ToArray(),
                normal = mp.normal.Select(v => new Vector3(-v.X, v.Y, -v.Z)).ToArray(),
                index = mp.index,
                color = p.color,
            };
        }));
    }

    // ----- the character model: the same mesh the game app draws (services/rer-client, from r6_rigged.fbx) -----

    private sealed class ModelPart
    {
        public Vector3[] position = Array.Empty<Vector3>();
        public Vector3[] normal = Array.Empty<Vector3>();
        public Vector2[]? uv;
        public int[] index = Array.Empty<int>();
        public Vector3 min, max; // bounds in part space
        public Vector2 faceU, faceV; // head only: texture u = faceU.X * x + faceU.Y, v = faceV.X * y + faceV.Y
    }

    private static readonly Lazy<Dictionary<string, ModelPart>> Model = new(LoadModel);

    private static Dictionary<string, ModelPart> LoadModel()
    {
        using var stream = typeof(RerRenderer).Assembly.GetManifestResourceStream("character-mesh.json")
                           ?? throw new InvalidOperationException("character-mesh.json is not built into Roblox.Services");
        using var doc = JsonDocument.Parse(stream);
        var result = new Dictionary<string, ModelPart>();
        foreach (var prop in doc.RootElement.GetProperty("parts").EnumerateObject())
        {
            float[] Floats(string key) => prop.Value.GetProperty(key).EnumerateArray().Select(e => e.GetSingle()).ToArray();
            var pos = Floats("position");
            var nrm = Floats("normal");
            var part = new ModelPart
            {
                position = Enumerable.Range(0, pos.Length / 3).Select(i => new Vector3(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2])).ToArray(),
                normal = Enumerable.Range(0, nrm.Length / 3).Select(i => new Vector3(nrm[i * 3], nrm[i * 3 + 1], nrm[i * 3 + 2])).ToArray(),
                index = prop.Value.GetProperty("index").EnumerateArray().Select(e => e.GetInt32()).ToArray(),
            };
            if (prop.Value.TryGetProperty("uv", out _))
            {
                var uv = Floats("uv");
                part.uv = Enumerable.Range(0, uv.Length / 2).Select(i => new Vector2(uv[i * 2], uv[i * 2 + 1])).ToArray();
            }
            if (prop.Value.TryGetProperty("faceMap", out var fm))
            {
                var u = fm.GetProperty("u").EnumerateArray().Select(e => e.GetSingle()).ToArray();
                var v = fm.GetProperty("v").EnumerateArray().Select(e => e.GetSingle()).ToArray();
                part.faceU = new Vector2(u[0], u[1]);
                part.faceV = new Vector2(v[0], v[1]);
            }
            part.min = part.position.Aggregate(new Vector3(float.MaxValue), Vector3.Min);
            part.max = part.position.Aggregate(new Vector3(float.MinValue), Vector3.Max);
            result[prop.Name] = part;
        }
        return result;
    }

    private sealed class Piece
    {
        public ModelPart model = new();
        public Vector3 offset; // where the part's joint sits, in body units (the torso is 2 x 2 x 1)
        public Vector3 color;
        public Image<Rgba32>? template;
        public Dictionary<string, int[]>? panels;
        public bool isHead;
        public Func<float, float, Vector4?>? face; // head: picture coordinates (u, v) -> colour with alpha
        public bool accessory; // drawn from both sides; colour = picture x colour
        public Image<Rgba32>? picture;
        public float opacity = 1;
        /// <summary>The body part this piece belongs to (head, torso ...; null for accessories).</summary>
        public string? slot;
        /// <summary>A turn about the joint (the right arm raised to hold gear), applied before offset.</summary>
        public Matrix4x4 rotation = Matrix4x4.Identity;
        /// <summary>A head made by a player: the face goes flat onto its front (head units, like the plain head).</summary>
        public bool planarFace;
    }

    private static List<Piece> BuildCharacter(AvatarLook look)
    {
        Vector3 C(string key, string def) => ParseColor(look.colors.GetValueOrDefault(key), ParseColor(def, Vector3.One));
        var head = C("head", "#f2c79b");
        var torso = C("torso", "#3d7fd9");
        var leftArm = C("leftArm", "#f2c79b");
        var rightArm = C("rightArm", "#f2c79b");
        var leftLeg = C("leftLeg", "#33415c");
        var rightLeg = C("rightLeg", "#33415c");

        // Clothing: the torso and arms share one texture, the legs another (like the game app).
        Image<Rgba32>? upper = null, lower = null;
        if (look.shirt != null || look.pants != null || look.tshirt != null)
        {
            upper = new Image<Rgba32>(TemplateW, TemplateH);
            Fill(upper, TorsoArea, torso);
            Fill(upper, RightLimbArea, rightArm);
            Fill(upper, LeftLimbArea, leftArm);
            if (look.pants != null) BlendTemplate(upper, look.pants, TorsoArea);
            if (look.shirt != null) BlendTemplate(upper, look.shirt, null);
            if (look.tshirt != null) BlendTShirt(upper, look.tshirt);
        }
        if (look.pants != null)
        {
            lower = new Image<Rgba32>(TemplateW, TemplateH);
            Fill(lower, RightLimbArea, rightLeg);
            Fill(lower, LeftLimbArea, leftLeg);
            BlendTemplate(lower, look.pants, null);
        }

        var m = Model.Value;
        var faceImage = look.face;
        // Joints as in the game app: hips at 2, shoulders at 4; the figure faces -Z, its left side is at -X.
        var accessories = look.accessories.SelectMany(AccessoryPieces);
        Func<float, float, Vector4?> faceOf = faceImage != null ? (u, v) => Sample(faceImage, u, v) : DefaultFace;
        var pieces = new List<Piece>
        {
            new() { model = m["torso"], color = torso, template = upper, panels = TorsoPanels, slot = "torso" },
            new() { model = m["rightArm"], color = rightArm, template = upper, panels = RightLimbPanels, slot = "rightArm" },
            new() { model = m["leftArm"], color = leftArm, template = upper, panels = LeftLimbPanels, slot = "leftArm" },
            new() { model = m["rightLeg"], color = rightLeg, template = lower, panels = RightLimbPanels, slot = "rightLeg" },
            new() { model = m["leftLeg"], color = leftLeg, template = lower, panels = LeftLimbPanels, slot = "leftLeg" },
            new() { model = m["head"], color = head, isHead = true, face = faceOf, slot = "head" },
        };
        var result = new List<Piece>();
        foreach (var piece in pieces)
        {
            var joint = RerAccessory.Joint(piece.slot!);
            piece.offset = joint;
            if (!look.bodyParts.TryGetValue(piece.slot!, out var custom))
            {
                result.Add(piece);
                continue;
            }
            // A body part item: its skin parts become one piece that wears the body colour, clothing and face like
            // the plain part; its other parts keep their own colours.
            var skin = custom.parts.Where(RerAccessory.IsSkin).ToList();
            if (skin.Count > 0)
            {
                var merged = new ModelPart();
                var positions = new List<Vector3>();
                var normals = new List<Vector3>();
                var index = new List<int>();
                foreach (var p in skin)
                {
                    var start = positions.Count;
                    positions.AddRange(p.position.Select(v => v - joint));
                    normals.AddRange(p.normal);
                    index.AddRange(p.index.Select(i => i + start));
                }
                merged.position = positions.ToArray();
                merged.normal = normals.ToArray();
                merged.index = index.ToArray();
                merged.min = merged.position.Aggregate(new Vector3(float.MaxValue), Vector3.Min);
                merged.max = merged.position.Aggregate(new Vector3(float.MinValue), Vector3.Max);
                piece.model = merged;
                piece.planarFace = piece.isHead;
                result.Add(piece);
            }
            foreach (var extra in AccessoryPieces(custom, null, joint, leaveOutSkin: true))
            {
                extra.slot = piece.slot;
                result.Add(extra);
            }
        }
        if (look.gear != null)
        {
            // Holding gear: the right arm is raised straight forward, and the gear (made with the arm hanging) turns with it.
            var raise = Matrix4x4.CreateRotationX(MathF.PI / 2);
            foreach (var p in result.Where(p => p.slot == "rightArm")) p.rotation = raise;
            foreach (var g in AccessoryPieces(look.gear, null, RerAccessory.Joint("rightArm")))
            {
                g.slot = "gear";
                g.rotation = raise;
                result.Add(g);
            }
        }
        return result.Concat(accessories).ToList();
    }

    private static (Vector2 min, Vector2 max) MeshBounds(IEnumerable<Piece> pieces, Cam cam, float margin)
    {
        var min = new Vector2(float.MaxValue);
        var max = new Vector2(float.MinValue);
        foreach (var p in pieces)
        foreach (var v in p.model.position)
        {
            var w = Vector3.Transform(v, p.rotation) + p.offset;
            var s = new Vector2(Vector3.Dot(w, cam.right), Vector3.Dot(w, cam.up));
            min = Vector2.Min(min, s);
            max = Vector2.Max(max, s);
        }
        var size = max - min;
        var side = Math.Max(size.X, size.Y) * (1 + 2 * margin); // square, centred
        var mid = (min + max) / 2;
        return (mid - new Vector2(side / 2), mid + new Vector2(side / 2));
    }

    /// <summary>Draw the character's triangles with a depth buffer (3x size, then scaled down for smooth edges).</summary>
    private static byte[] RasterAvatar(List<Piece> pieces, Cam cam, int size, (Vector2 min, Vector2 max) view)
    {
        const int ss = 3;
        var n = size * ss;
        var scale = Math.Max(view.max.X - view.min.X, view.max.Y - view.min.Y) / n;
        var centre = (view.min + view.max) / 2;
        var light = Vector3.Normalize(new Vector3(0.45f, 0.8f, -0.55f));
        var depth = new float[n * n];
        Array.Fill(depth, float.MaxValue);
        var pixels = new Rgba32[n * n];

        foreach (var piece in pieces)
        {
            var m = piece.model;
            var turned = !piece.rotation.IsIdentity;
            var screen = m.position.Select(v =>
            {
                var w = (turned ? Vector3.Transform(v, piece.rotation) : v) + piece.offset;
                return new Vector3(
                    (Vector3.Dot(w, cam.right) - centre.X) / scale + n / 2f,
                    n / 2f - (Vector3.Dot(w, cam.up) - centre.Y) / scale,
                    Vector3.Dot(w, cam.forward));
            }).ToArray();
            for (var t = 0; t + 2 < m.index.Length; t += 3)
            {
                int i0 = m.index[t], i1 = m.index[t + 1], i2 = m.index[t + 2];
                Vector3 a = screen[i0], b = screen[i1], c = screen[i2];
                var area = (b.X - a.X) * (c.Y - a.Y) - (b.Y - a.Y) * (c.X - a.X);
                if (MathF.Abs(area) < 1e-6f) continue;
                // which side of the part this triangle faces (for the clothing template), as the game app decides
                var geo = Vector3.Cross(m.position[i1] - m.position[i0], m.position[i2] - m.position[i0]);
                var backSide = Vector3.Dot(turned ? Vector3.TransformNormal(geo, piece.rotation) : geo, cam.forward) > 0;
                if (backSide && !piece.accessory) continue; // facing away (accessories show both sides, like in the game)
                var side = SideOf(geo);
                int x0 = Math.Max(0, (int)MathF.Floor(Math.Min(a.X, Math.Min(b.X, c.X))));
                int x1 = Math.Min(n - 1, (int)MathF.Ceiling(Math.Max(a.X, Math.Max(b.X, c.X))));
                int y0 = Math.Max(0, (int)MathF.Floor(Math.Min(a.Y, Math.Min(b.Y, c.Y))));
                int y1 = Math.Min(n - 1, (int)MathF.Ceiling(Math.Max(a.Y, Math.Max(b.Y, c.Y))));
                for (var py = y0; py <= y1; py++)
                for (var px = x0; px <= x1; px++)
                {
                    float x = px + 0.5f, y = py + 0.5f;
                    var w0 = ((b.X - x) * (c.Y - y) - (b.Y - y) * (c.X - x)) / area;
                    var w1 = ((c.X - x) * (a.Y - y) - (c.Y - y) * (a.X - x)) / area;
                    var w2 = 1 - w0 - w1;
                    if (w0 < -1e-4f || w1 < -1e-4f || w2 < -1e-4f) continue;
                    var z = w0 * a.Z + w1 * b.Z + w2 * c.Z;
                    var k = py * n + px;
                    if (z >= depth[k]) continue;
                    var colour = piece.color;
                    if (piece.accessory)
                    {
                        var alpha = piece.opacity;
                        if (piece.picture != null && m.uv != null)
                        {
                            var uv = w0 * m.uv[i0] + w1 * m.uv[i1] + w2 * m.uv[i2];
                            var tex = Sample(piece.picture, uv.X - MathF.Floor(uv.X), uv.Y - MathF.Floor(uv.Y)) ?? Vector4.One;
                            colour *= new Vector3(tex.X, tex.Y, tex.Z);
                            alpha *= tex.W;
                        }
                        if (alpha < 0.5f) continue; // see-through parts of a picture (hair strands, lace): cut out, as in the game
                    }
                    depth[k] = z;
                    var local = w0 * m.position[i0] + w1 * m.position[i1] + w2 * m.position[i2];
                    var normal = Vector3.Normalize(w0 * m.normal[i0] + w1 * m.normal[i1] + w2 * m.normal[i2]);
                    if (turned) normal = Vector3.TransformNormal(normal, piece.rotation);
                    if (backSide) normal = -normal;
                    if (piece.template != null && piece.panels != null)
                        colour = TemplateColour(piece, side, local);
                    if (piece.planarFace && piece.face != null && side == "-z")
                    {
                        // a player-made head: the face lies flat on its front, the same size as on the plain head
                        var f = piece.face((0.6f - local.X) / 1.2f, (1.1f - local.Y) / 1.2f);
                        if (f != null) colour = Vector3.Lerp(colour, new Vector3(f.Value.X, f.Value.Y, f.Value.Z), f.Value.W);
                    }
                    else if (piece.isHead && !piece.planarFace && m.uv != null && piece.face != null)
                    {
                        // the model's texture coordinates, back to head units, then to the face picture
                        var uv = w0 * m.uv[i0] + w1 * m.uv[i1] + w2 * m.uv[i2];
                        var hx = (uv.X - m.faceU.Y) / m.faceU.X;
                        var hy = (uv.Y - m.faceV.Y) / m.faceV.X;
                        var f = piece.face((0.6f - hx) / 1.2f, (1.1f - hy) / 1.2f);
                        if (f != null) colour = Vector3.Lerp(colour, new Vector3(f.Value.X, f.Value.Y, f.Value.Z), f.Value.W);
                    }
                    var lit = 0.58f + 0.42f * Math.Max(0, Vector3.Dot(normal, light));
                    var o = colour * lit;
                    pixels[k] = new Rgba32((byte)Math.Clamp(o.X * 255, 0, 255), (byte)Math.Clamp(o.Y * 255, 0, 255), (byte)Math.Clamp(o.Z * 255, 0, 255), 255);
                }
            }
        }

        using var img = Image.LoadPixelData<Rgba32>(pixels, n, n);
        img.Mutate(c => c.Resize(new ResizeOptions { Size = new Size(size, size), Sampler = KnownResamplers.Box, PremultiplyAlpha = true }));
        using var ms = new MemoryStream();
        img.SaveAsPng(ms);
        return ms.ToArray();
    }

    private static string SideOf(Vector3 n)
    {
        float ax = MathF.Abs(n.X), ay = MathF.Abs(n.Y), az = MathF.Abs(n.Z);
        if (ax >= ay && ax >= az) return n.X > 0 ? "+x" : "-x";
        if (ay >= az) return n.Y > 0 ? "+y" : "-y";
        return n.Z > 0 ? "+z" : "-z";
    }

    private static Vector3 TemplateColour(Piece piece, string side, Vector3 local)
    {
        var m = piece.model;
        var size = m.max - m.min;
        var fx = (local.X - m.min.X) / size.X;
        var fy = (local.Y - m.min.Y) / size.Y;
        var fz = (local.Z - m.min.Z) / size.Z;
        float px, py;
        switch (side)
        {
            case "-z": px = 1 - fx; py = 1 - fy; break;
            case "+z": px = fx; py = 1 - fy; break;
            case "+x": px = 1 - fz; py = 1 - fy; break;
            case "-x": px = fz; py = 1 - fy; break;
            case "+y": px = 1 - fx; py = 1 - fz; break;
            default: px = 1 - fx; py = fz; break;
        }
        var r = piece.panels![side];
        var x = (int)(r[0] + 0.5f + Math.Clamp(px, 0, 1) * (r[2] - 1));
        var y = (int)(r[1] + 0.5f + Math.Clamp(py, 0, 1) * (r[3] - 1));
        var p = piece.template![Math.Min(x, TemplateW - 1), Math.Min(y, TemplateH - 1)];
        return new Vector3(p.R / 255f, p.G / 255f, p.B / 255f);
    }

    private static Vector3 ParseColor(string? hex, Vector3 fallback)
    {
        if (hex == null || hex.Length != 7 || hex[0] != '#') return fallback;
        try
        {
            var v = Convert.ToInt32(hex.Substring(1), 16);
            return new Vector3(((v >> 16) & 255) / 255f, ((v >> 8) & 255) / 255f, (v & 255) / 255f);
        }
        catch (FormatException)
        {
            return fallback;
        }
    }

    private static Rgba32 ToRgba(Vector3 c) => new((byte)(c.X * 255), (byte)(c.Y * 255), (byte)(c.Z * 255), 255);

    private static void Fill(Image<Rgba32> img, int[] area, Vector3 color)
    {
        var c = ToRgba(color);
        for (var y = area[1]; y < area[1] + area[3]; y++)
        for (var x = area[0]; x < area[0] + area[2]; x++)
            img[x, y] = c;
    }

    private static void BlendPixel(Image<Rgba32> dst, int x, int y, Rgba32 s)
    {
        if (s.A == 0) return;
        var d = dst[x, y];
        float a = s.A / 255f, inv = 1 - a;
        float outA = a + d.A / 255f * inv;
        if (outA <= 0) return;
        byte Mix(byte sc, byte dc) => (byte)Math.Clamp((sc * a + dc * (d.A / 255f) * inv) / outA, 0, 255);
        dst[x, y] = new Rgba32(Mix(s.R, d.R), Mix(s.G, d.G), Mix(s.B, d.B), (byte)(outA * 255));
    }

    /// <summary>Draw a clothing picture stretched over the whole template, optionally only inside one area.</summary>
    private static void BlendTemplate(Image<Rgba32> dst, Image<Rgba32> picture, int[]? area)
    {
        using var scaled = picture.Clone(c => c.Resize(TemplateW, TemplateH));
        int x0 = area?[0] ?? 0, y0 = area?[1] ?? 0, w = area?[2] ?? TemplateW, h = area?[3] ?? TemplateH;
        for (var y = y0; y < y0 + h; y++)
        for (var x = x0; x < x0 + w; x++)
            BlendPixel(dst, x, y, scaled[x, y]);
    }

    /// <summary>A t-shirt picture fitted (not stretched) onto the front of the torso.</summary>
    private static void BlendTShirt(Image<Rgba32> dst, Image<Rgba32> picture)
    {
        var p = TorsoPanels["-z"];
        var scale = Math.Min((float)p[2] / picture.Width, (float)p[3] / picture.Height);
        var w = Math.Max(1, (int)Math.Round(picture.Width * scale));
        var h = Math.Max(1, (int)Math.Round(picture.Height * scale));
        using var scaled = picture.Clone(c => c.Resize(w, h));
        var ox = p[0] + (p[2] - w) / 2;
        var oy = p[1] + (p[3] - h) / 2;
        for (var y = 0; y < h; y++)
        for (var x = 0; x < w; x++)
            BlendPixel(dst, ox + x, oy + y, scaled[x, y]);
    }

    private static Vector4? Sample(Image<Rgba32> img, float u, float v)
    {
        if (u < 0 || u >= 1 || v < 0 || v >= 1) return null;
        var p = img[Math.Min(img.Width - 1, (int)(u * img.Width)), Math.Min(img.Height - 1, (int)(v * img.Height))];
        return new Vector4(p.R / 255f, p.G / 255f, p.B / 255f, p.A / 255f);
    }

    // The classic smiley, in head units: x across (+x is the character's right), y up, the middle at y 0.5.
    private static readonly Vector2[] SmileCurve = Enumerable.Range(0, 41).Select(i =>
    {
        var t = i / 40f;
        var a = new Vector2(-0.19f, 0.44f);
        var c = new Vector2(0, 0.1f);
        var b = new Vector2(0.19f, 0.44f);
        return (1 - t) * (1 - t) * a + 2 * (1 - t) * t * c + t * t * b;
    }).ToArray();

    private static Vector4? DefaultFace(float u, float v)
    {
        // back from picture coordinates (u 0 = the character's right side, v 0 = top) to head units
        var x = 0.6f - u * 1.2f;
        var y = 1.1f - v * 1.2f;
        foreach (var ex in new[] { -0.11f, 0.11f })
        {
            var dx = (x - ex) / 0.034f;
            var dy = (y - 0.66f) / 0.075f;
            if (dx * dx + dy * dy <= 1) return new Vector4(0.067f, 0.067f, 0.067f, 1);
        }
        var p = new Vector2(x, y);
        for (var i = 0; i < SmileCurve.Length - 1; i++)
        {
            if (DistanceToSegment(p, SmileCurve[i], SmileCurve[i + 1]) <= 0.0275f) return new Vector4(0.067f, 0.067f, 0.067f, 1);
        }
        return null;
    }

    private static float DistanceToSegment(Vector2 p, Vector2 a, Vector2 b)
    {
        var ab = b - a;
        var t = Math.Clamp(Vector2.Dot(p - a, ab) / ab.LengthSquared(), 0, 1);
        return Vector2.Distance(p, a + ab * t);
    }

    // ----- places -----

    /// <summary>A picture of a place (its parts) from above at an angle, as PNG bytes. Null if it is not a place file.</summary>
    public static byte[]? RenderPlace(byte[] placeJson, int width, int height)
    {
        JsonDocument doc;
        try
        {
            doc = JsonDocument.Parse(placeJson);
        }
        catch (JsonException)
        {
            return null;
        }
        using (doc)
        {
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object || !root.TryGetProperty("format", out var f) || f.GetString() != RerPlace.Format) return null;
            var sky = new Vector3(0.557f, 0.788f, 0.961f);
            if (root.TryGetProperty("settings", out var settings) && settings.ValueKind == JsonValueKind.Object &&
                settings.TryGetProperty("skyColor", out var skyEl) && skyEl.ValueKind == JsonValueKind.String)
                sky = ParseColor(skyEl.GetString(), sky);

            var solids = new List<Solid>();
            if (root.TryGetProperty("parts", out var parts) && parts.ValueKind == JsonValueKind.Array)
            {
                foreach (var p in parts.EnumerateArray())
                {
                    if (solids.Count >= 5000) break;
                    var s = PlacePart(p);
                    if (s != null) solids.Add(s);
                }
            }
            var cam = Camera(yawDegrees: 35, pitchDegrees: 30);
            // Frame the place: everything except huge floors decides the view, so a lone baseplate still fills it.
            var focus = solids.Where(s => (s.max - s.min).Length() < 200).ToList();
            if (focus.Count == 0) focus = solids;
            var bounds = focus.Count == 0 ? (min: new Vector2(-30, -20), max: new Vector2(30, 20)) : Bounds(focus, cam, 0.15f);
            // keep a sensible zoom: at least 40 studs across
            var size = bounds.max - bounds.min;
            var mid = (bounds.max + bounds.min) / 2;
            var span = Math.Max(Math.Max(size.X, size.Y * width / (float)height), 40);
            bounds = (mid - new Vector2(span, span * height / width) / 2, mid + new Vector2(span, span * height / width) / 2);
            return Draw(solids, cam, width, bounds, transparent: false, height: height, sky: sky);
        }
    }

    private static Vector3? Vec(JsonElement p, string key)
    {
        if (!p.TryGetProperty(key, out var v) || v.ValueKind != JsonValueKind.Array || v.GetArrayLength() != 3) return null;
        var a = v.EnumerateArray().Select(e => e.ValueKind == JsonValueKind.Number ? e.GetSingle() : float.NaN).ToArray();
        if (a.Any(float.IsNaN)) return null;
        return new Vector3(a[0], a[1], a[2]);
    }

    private static Solid? PlacePart(JsonElement p)
    {
        if (p.ValueKind != JsonValueKind.Object) return null;
        var pos = Vec(p, "position") ?? Vector3.Zero;
        var size = Vec(p, "size") ?? new Vector3(4, 1, 2);
        var rot = Vec(p, "rotation") ?? Vector3.Zero;
        float transparency = p.TryGetProperty("transparency", out var tr) && tr.ValueKind == JsonValueKind.Number ? tr.GetSingle() : 0;
        if (transparency >= 0.98f) return null;
        var color = ParseColor(p.TryGetProperty("color", out var c) && c.ValueKind == JsonValueKind.String ? c.GetString() : null, new Vector3(0.64f, 0.64f, 0.65f));
        var shapeName = p.TryGetProperty("shape", out var sh) && sh.ValueKind == JsonValueKind.String ? sh.GetString() : "block";
        var shape = shapeName == "ball" ? Shape.Ball : shapeName == "cylinder" ? Shape.Cylinder : Shape.Box;
        // Rotation in degrees, Euler order XYZ like the game app (three.js). System.Numerics multiplies row vectors,
        // so the matrices go in the opposite order.
        const float d2r = MathF.PI / 180;
        var rotation = Matrix4x4.CreateRotationZ(rot.Z * d2r) * Matrix4x4.CreateRotationY(rot.Y * d2r) * Matrix4x4.CreateRotationX(rot.X * d2r);
        var toWorld = rotation * Matrix4x4.CreateTranslation(pos);
        Matrix4x4.Invert(toWorld, out var toLocal);
        var half = size / 2;
        // world bounds of the rotated box
        var min = new Vector3(float.MaxValue);
        var max = new Vector3(float.MinValue);
        for (var i = 0; i < 8; i++)
        {
            var corner = new Vector3((i & 1) == 0 ? -half.X : half.X, (i & 2) == 0 ? -half.Y : half.Y, (i & 4) == 0 ? -half.Z : half.Z);
            var w = Vector3.Transform(corner, toWorld);
            min = Vector3.Min(min, w);
            max = Vector3.Max(max, w);
        }
        return new Solid
        {
            shape = shape,
            min = min,
            max = max,
            half = half,
            toLocal = toLocal,
            toWorldNormal = rotation,
            color = color,
            alpha = 1 - transparency,
        };
    }

    // ----- camera and drawing -----

    private sealed class Cam
    {
        public Vector3 forward, right, up;
    }

    /// <summary>An orthographic camera in front of the character (which faces -Z), turned and tilted down a little.</summary>
    private static Cam Camera(float yawDegrees, float pitchDegrees)
    {
        float yaw = yawDegrees * MathF.PI / 180, pitch = pitchDegrees * MathF.PI / 180;
        // direction from the subject towards the camera
        var toCam = new Vector3(MathF.Sin(yaw) * MathF.Cos(pitch), MathF.Sin(pitch), -MathF.Cos(yaw) * MathF.Cos(pitch));
        var forward = -toCam;
        var right = Vector3.Normalize(Vector3.Cross(forward, Vector3.UnitY));
        var up = Vector3.Cross(right, forward);
        return new Cam { forward = forward, right = right, up = up };
    }

    private static (Vector2 min, Vector2 max) Bounds(IEnumerable<Solid> solids, Cam cam, float? margin)
    {
        var min = new Vector2(float.MaxValue);
        var max = new Vector2(float.MinValue);
        foreach (var s in solids)
        {
            for (var i = 0; i < 8; i++)
            {
                var corner = new Vector3((i & 1) == 0 ? s.min.X : s.max.X, (i & 2) == 0 ? s.min.Y : s.max.Y, (i & 4) == 0 ? s.min.Z : s.max.Z);
                var p = new Vector2(Vector3.Dot(corner, cam.right), Vector3.Dot(corner, cam.up));
                min = Vector2.Min(min, p);
                max = Vector2.Max(max, p);
            }
        }
        var pad = (max - min) * (margin ?? 0.06f);
        return (min - pad, max + pad);
    }

    private static byte[] Draw(List<Solid> scene, Cam cam, int width, (Vector2 min, Vector2 max) view, bool transparent, int? height = null, Vector3? sky = null)
    {
        var h = height ?? width;
        const int ss = 3; // supersampling
        int W = width * ss, H = h * ss;
        // fit the view into the picture, keeping proportions
        var size = view.max - view.min;
        var scale = Math.Max(size.X / W, size.Y / H);
        var centre = (view.max + view.min) / 2;
        var light = Vector3.Normalize(new Vector3(0.45f, 0.8f, -0.55f));
        var skyColor = sky ?? Vector3.One;

        using var img = new Image<Rgba32>(W, H);
        var origin0 = -cam.forward * 2000; // in front of everything; not too far, or float precision gets noisy
        Parallel.For(0, H, py =>
        {
            for (var px = 0; px < W; px++)
            {
                var sx = centre.X + (px + 0.5f - W / 2f) * scale;
                var sy = centre.Y - (py + 0.5f - H / 2f) * scale;
                var origin = origin0 + cam.right * sx + cam.up * sy;
                var colour = Trace(scene, origin, cam.forward, light, out var alpha);
                if (!transparent)
                {
                    colour = colour * alpha + skyColor * (1 - alpha);
                    alpha = 1;
                }
                img[px, py] = new Rgba32(
                    (byte)Math.Clamp(colour.X * 255, 0, 255),
                    (byte)Math.Clamp(colour.Y * 255, 0, 255),
                    (byte)Math.Clamp(colour.Z * 255, 0, 255),
                    (byte)Math.Clamp(alpha * 255, 0, 255));
            }
        });
        // Scale down with premultiplied alpha so edges don't get dark fringes.
        img.Mutate(c => c.Resize(new ResizeOptions { Size = new Size(width, h), Sampler = KnownResamplers.Box, PremultiplyAlpha = true }));
        using var ms = new MemoryStream();
        img.SaveAsPng(ms);
        return ms.ToArray();
    }

    private static Vector3 Trace(List<Solid> scene, Vector3 origin, Vector3 dir, Vector3 light, out float alpha)
    {
        // Collect hits front to back and blend see-through parts over what is behind them (up to 4 layers).
        var list = new List<Hit>(4);
        foreach (var s in scene)
        {
            if (!RayAabb(origin, dir, s.min, s.max)) continue;
            var hit = Intersect(s, origin, dir);
            if (hit != null) list.Add(hit.Value);
        }
        alpha = 0;
        if (list.Count == 0) return Vector3.Zero;
        list.Sort((a, b) => a.t.CompareTo(b.t));
        var colour = Vector3.Zero;
        var remaining = 1f;
        foreach (var hit in list.Take(4))
        {
            var (c, a) = Shade(hit, light);
            colour += c * a * remaining;
            alpha += a * remaining;
            remaining *= 1 - a;
            if (remaining < 0.02f) break;
        }
        if (alpha > 0) colour /= alpha;
        return colour;
    }

    private static bool RayAabb(Vector3 o, Vector3 d, Vector3 min, Vector3 max)
    {
        float tmin = float.MinValue, tmax = float.MaxValue;
        for (var i = 0; i < 3; i++)
        {
            var oi = i == 0 ? o.X : i == 1 ? o.Y : o.Z;
            var di = i == 0 ? d.X : i == 1 ? d.Y : d.Z;
            var lo = i == 0 ? min.X : i == 1 ? min.Y : min.Z;
            var hi = i == 0 ? max.X : i == 1 ? max.Y : max.Z;
            if (MathF.Abs(di) < 1e-9f)
            {
                if (oi < lo || oi > hi) return false;
                continue;
            }
            var t1 = (lo - oi) / di;
            var t2 = (hi - oi) / di;
            if (t1 > t2) (t1, t2) = (t2, t1);
            tmin = Math.Max(tmin, t1);
            tmax = Math.Min(tmax, t2);
            if (tmin > tmax) return false;
        }
        return tmax >= 0;
    }

    private static Hit? Intersect(Solid s, Vector3 worldOrigin, Vector3 worldDir)
    {
        var o0 = Vector3.Transform(worldOrigin, s.toLocal);
        var d = Vector3.TransformNormal(worldDir, s.toLocal);
        // Start the ray at its closest point to the part's centre (and add that distance back at the end): solving
        // from far away loses float precision and makes round shapes noisy.
        var shift = -Vector3.Dot(o0, d) / Vector3.Dot(d, d);
        var hit = IntersectLocal(s, o0 + d * shift, d);
        return hit == null ? null : new Hit(hit.Value.t + shift, hit.Value.normal, hit.Value.local, s);
    }

    private static Hit? IntersectLocal(Solid s, Vector3 o, Vector3 d)
    {
        var hf = s.half;
        switch (s.shape)
        {
            case Shape.Ball:
            {
                // an ellipsoid filling the part: scale to a unit sphere
                var os = o / hf;
                var ds = d / hf;
                float a = Vector3.Dot(ds, ds), b = 2 * Vector3.Dot(os, ds), c = Vector3.Dot(os, os) - 1;
                var disc = b * b - 4 * a * c;
                if (disc < 0) return null;
                var t = (-b - MathF.Sqrt(disc)) / (2 * a);
                var local = o + d * t;
                var n = Vector3.Normalize(local / (hf * hf));
                return new Hit(t, Vector3.Normalize(Vector3.TransformNormal(n, s.toWorldNormal)), local, s);
            }
            case Shape.Cylinder:
            {
                // Standing along Y and filling the part (an elliptic cylinder for uneven sizes), like the game app.
                var os = new Vector3(o.X / hf.X, o.Y, o.Z / hf.Z);
                var ds = new Vector3(d.X / hf.X, d.Y, d.Z / hf.Z);
                float best = float.MaxValue;
                var normal = Vector3.Zero;
                float a = ds.X * ds.X + ds.Z * ds.Z;
                if (a > 1e-12f)
                {
                    float b = 2 * (os.X * ds.X + os.Z * ds.Z), c = os.X * os.X + os.Z * os.Z - 1;
                    var disc = b * b - 4 * a * c;
                    if (disc >= 0)
                    {
                        var t = (-b - MathF.Sqrt(disc)) / (2 * a);
                        var y = os.Y + ds.Y * t;
                        if (MathF.Abs(y) <= hf.Y)
                        {
                            best = t;
                            var p = os + ds * t;
                            normal = Vector3.Normalize(new Vector3(p.X / hf.X, 0, p.Z / hf.Z));
                        }
                    }
                }
                foreach (var capY in new[] { hf.Y, -hf.Y })
                {
                    if (MathF.Abs(ds.Y) < 1e-12f) continue;
                    var t = (capY - os.Y) / ds.Y;
                    if (t >= best) continue;
                    var p = os + ds * t;
                    if (p.X * p.X + p.Z * p.Z > 1) continue;
                    best = t;
                    normal = new Vector3(0, Math.Sign(capY), 0);
                }
                if (best == float.MaxValue) return null;
                return new Hit(best, Vector3.Normalize(Vector3.TransformNormal(normal, s.toWorldNormal)), o + d * best, s);
            }
            default:
            {
                float tmin = float.MinValue, tmax = float.MaxValue;
                var axis = 0;
                var sign = 0f;
                for (var i = 0; i < 3; i++)
                {
                    var oi = i == 0 ? o.X : i == 1 ? o.Y : o.Z;
                    var di = i == 0 ? d.X : i == 1 ? d.Y : d.Z;
                    var hi = i == 0 ? hf.X : i == 1 ? hf.Y : hf.Z;
                    if (MathF.Abs(di) < 1e-9f)
                    {
                        if (oi < -hi || oi > hi) return null;
                        continue;
                    }
                    var t1 = (-hi - oi) / di;
                    var t2 = (hi - oi) / di;
                    var s1 = -1f;
                    if (t1 > t2)
                    {
                        (t1, t2) = (t2, t1);
                        s1 = 1f;
                    }
                    if (t1 > tmin)
                    {
                        tmin = t1;
                        axis = i;
                        sign = s1;
                    }
                    tmax = Math.Min(tmax, t2);
                    if (tmin > tmax) return null;
                }
                var n = axis == 0 ? new Vector3(sign, 0, 0) : axis == 1 ? new Vector3(0, sign, 0) : new Vector3(0, 0, sign);
                return new Hit(tmin, Vector3.Normalize(Vector3.TransformNormal(n, s.toWorldNormal)), o + d * tmin, s);
            }
        }
    }

    private static (Vector3 colour, float alpha) Shade(Hit hit, Vector3 light)
    {
        var s = hit.solid;
        var baseColour = s.color;
        if (s.template != null && s.panels != null && s.shape == Shape.Box)
        {
            var t = SampleTemplate(s, hit);
            if (t != null) baseColour = t.Value;
        }
        if (s.face != null && hit.normal.Y < 0.5f && hit.local.Z < 0)
        {
            // planar projection of the face picture onto the front of the head
            var u = (0.6f - hit.local.X) / 1.2f;
            var v = (0.6f - hit.local.Y) / 1.2f; // local y: -0.6 (bottom) .. 0.6 (top)
            var f = s.face(u, v);
            if (f != null) baseColour = Vector3.Lerp(baseColour, new Vector3(f.Value.X, f.Value.Y, f.Value.Z), f.Value.W);
        }
        var diffuse = Math.Max(0, Vector3.Dot(hit.normal, light));
        var lit = 0.58f + 0.42f * diffuse;
        return (baseColour * lit, s.alpha);
    }

    private static Vector3? SampleTemplate(Solid s, Hit hit)
    {
        var n = Vector3.TransformNormal(hit.normal, Matrix4x4.Identity);
        string side;
        float ax = MathF.Abs(n.X), ay = MathF.Abs(n.Y), az = MathF.Abs(n.Z);
        if (ax >= ay && ax >= az) side = n.X > 0 ? "+x" : "-x";
        else if (ay >= az) side = n.Y > 0 ? "+y" : "-y";
        else side = n.Z > 0 ? "+z" : "-z";
        var r = s.panels![side];
        var fx = (hit.local.X + s.half.X) / (2 * s.half.X);
        var fy = (hit.local.Y + s.half.Y) / (2 * s.half.Y);
        var fz = (hit.local.Z + s.half.Z) / (2 * s.half.Z);
        float px, py;
        switch (side)
        {
            case "-z": px = 1 - fx; py = 1 - fy; break;
            case "+z": px = fx; py = 1 - fy; break;
            case "+x": px = 1 - fz; py = 1 - fy; break;
            case "-x": px = fz; py = 1 - fy; break;
            case "+y": px = 1 - fx; py = 1 - fz; break;
            default: px = 1 - fx; py = fz; break;
        }
        var x = (int)(r[0] + Math.Clamp(px, 0, 1) * (r[2] - 1));
        var y = (int)(r[1] + Math.Clamp(py, 0, 1) * (r[3] - 1));
        var p = s.template![x, y];
        return new Vector3(p.R / 255f, p.G / 255f, p.B / 255f);
    }
}
