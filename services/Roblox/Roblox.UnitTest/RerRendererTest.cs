using Roblox.Services;
using SixLabors.ImageSharp;
using SixLabors.ImageSharp.PixelFormats;

namespace Roblox.UnitTest;

public class RerRendererTest
{
    /// <summary>Set RER_RENDER_PREVIEW to a folder to keep the pictures for a look.</summary>
    private static void Keep(string name, byte[] png)
    {
        var dir = Environment.GetEnvironmentVariable("RER_RENDER_PREVIEW");
        if (!string.IsNullOrEmpty(dir)) File.WriteAllBytes(Path.Combine(dir, name), png);
    }

    [Fact]
    public void DrawsAnAvatarAndHeadshot()
    {
        var look = new RerRenderer.AvatarLook();
        look.colors["torso"] = "#0d69ac";
        look.colors["head"] = "#f5cd30";
        var (thumb, head) = RerRenderer.RenderAvatar(look);
        Keep("avatar.png", thumb);
        Keep("headshot.png", head);
        using var a = Image.Load<Rgba32>(thumb);
        using var h = Image.Load<Rgba32>(head);
        Assert.Equal(420, a.Width);
        Assert.Equal(150, h.Width);
        // the corner is see-through, the middle (the torso) is blue
        Assert.Equal(0, a[2, 2].A);
        var mid = a[210, 210];
        Assert.True(mid.A == 255 && mid.B > mid.R, $"torso colour {mid}");
    }

    [Fact]
    public void DrawsAPlace()
    {
        var png = RerRenderer.RenderPlace(System.Text.Encoding.UTF8.GetBytes(RerPlace.MainPlaceJson()), 640, 360);
        Assert.NotNull(png);
        Keep("place.png", png!);
        using var img = Image.Load<Rgba32>(png!);
        Assert.Equal(640, img.Width);
        Assert.Equal(360, img.Height);
        Assert.Equal(255, img[320, 300].A);
        Assert.Null(RerRenderer.RenderPlace(System.Text.Encoding.UTF8.GetBytes("{\"not\":\"a place\"}"), 64, 64));
        Assert.Null(RerRenderer.RenderPlace(new byte[] { 1, 2, 3 }, 64, 64));
    }
}
