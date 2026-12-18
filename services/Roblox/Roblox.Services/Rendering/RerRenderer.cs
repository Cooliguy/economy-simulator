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
    }

    /// <summary>The full-body picture (420 x 420) and the headshot (150 x 150), as PNG bytes.</summary>
    public static (byte[] thumbnail, byte[] headshot) RenderAvatar(AvatarLook look)
    {
        var scene = BuildCharacter(look);
        var cam = Camera(yawDegrees: 22, pitchDegrees: 12);
        var thumb = Draw(scene, cam, 420, Bounds(scene, cam, null), transparent: true);
        var head = scene.Where(s => s.face != null).ToList();
        var headshot = Draw(scene, cam, 150, Bounds(head, cam, 0.2f), transparent: true);
        return (thumb, headshot);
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

    private static List<Solid> BuildCharacter(AvatarLook look)
    {
        Vector3 C(string key, string def) => ParseColor(look.colors.GetValueOrDefault(key), ParseColor(def, Vector3.One));
        var head = C("head", "#f5cd30");
        var torso = C("torso", "#0d69ac");
        var leftArm = C("leftArm", "#f5cd30");
        var rightArm = C("rightArm", "#f5cd30");
        var leftLeg = C("leftLeg", "#a4bd47");
        var rightLeg = C("rightLeg", "#a4bd47");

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

        Solid Part(Vector3 center, Vector3 size, Vector3 color, Image<Rgba32>? tex, Dictionary<string, int[]> panels) => new()
        {
            shape = Shape.Box,
            min = center - size / 2,
            max = center + size / 2,
            half = size / 2,
            toLocal = Matrix4x4.CreateTranslation(-center),
            color = color,
            template = tex,
            panels = panels,
        };

        var faceImage = look.face;
        var headSolid = new Solid
        {
            shape = Shape.Cylinder,
            min = new Vector3(-0.6f, 4.0f, -0.6f),
            max = new Vector3(0.6f, 5.2f, 0.6f),
            half = new Vector3(0.6f, 0.6f, 0.6f),
            toLocal = Matrix4x4.CreateTranslation(0, -4.6f, 0),
            color = head,
            face = faceImage != null ? (u, v) => Sample(faceImage, u, v) : DefaultFace,
        };

        return new List<Solid>
        {
            Part(new Vector3(0, 3, 0), new Vector3(2, 2, 1), torso, upper, TorsoPanels),
            Part(new Vector3(1.5f, 3, 0), new Vector3(1, 2, 1), rightArm, upper, RightLimbPanels),
            Part(new Vector3(-1.5f, 3, 0), new Vector3(1, 2, 1), leftArm, upper, LeftLimbPanels),
            Part(new Vector3(0.5f, 1, 0), new Vector3(1, 2, 1), rightLeg, lower, RightLimbPanels),
            Part(new Vector3(-0.5f, 1, 0), new Vector3(1, 2, 1), leftLeg, lower, LeftLimbPanels),
            headSolid,
        };
    }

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
