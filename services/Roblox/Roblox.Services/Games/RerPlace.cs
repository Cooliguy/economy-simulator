using System.Text;
using System.Text.Json;

namespace Roblox.Services;

/// <summary>
/// The RE:R place file: a JSON document with "format": "rer-place". The full rules live in
/// services/rer-engine/src/place.js (the game server checks every place against them before running it);
/// this is the website's quick check before storing an upload, plus the template for new places.
/// </summary>
public static class RerPlace
{
    public const string Format = "rer-place";
    public const int Version = 1;
    public const int MaxBytes = 8 * 1024 * 1024;
    public const int MaxParts = 10000;
    public const int MaxScripts = 200;
    public const int MaxScriptBytes = 100 * 1024;

    /// <summary>A new place: a baseplate, a spawn and a starter script (same as the engine's defaultPlace()).</summary>
    public static string DefaultPlaceJson(string name = "Baseplate")
    {
        var doc = new
        {
            format = Format,
            version = Version,
            name,
            settings = new { },
            parts = new object[]
            {
                new { id = "baseplate", name = "Baseplate", position = new[] { 0, -0.5, 0 }, size = new[] { 512, 1, 512 }, color = "#5c8a4a", material = "grass" },
                new { id = "spawn", name = "Spawn", kind = "spawn", position = new[] { 0, 0.5, 0 }, size = new[] { 6, 1, 6 }, color = "#e8e8e8", material = "smooth" },
            },
            scripts = new object[]
            {
                new
                {
                    id = "welcome",
                    name = "Welcome",
                    source = "-- Runs on the game server. See the scripting guide in the builder (Help > Scripting).\n" +
                             "game.onPlayerJoin(function(player)\n" +
                             "  chat.system(player.name .. \" joined the game\")\n" +
                             "end)\n",
                },
            },
        };
        return JsonSerializer.Serialize(doc);
    }

    /// <summary>
    /// The main map: a classic grey baseplate that everyone can hang out on. The website makes it once, owned by
    /// the site owner (see RerGameService.EnsureMainPlace); after that the owner edits it in the builder.
    /// </summary>
    public static string MainPlaceJson()
    {
        var doc = new
        {
            format = Format,
            version = Version,
            name = "Baseplate",
            settings = new { skyColor = "#8ec9f5", fogEnd = 2000 },
            parts = new object[]
            {
                new { id = "baseplate", name = "Baseplate", position = new[] { 0, -10, 0 }, size = new[] { 512, 20, 512 }, color = "#63676b", material = "plastic" },
                new { id = "spawn", name = "SpawnLocation", kind = "spawn", position = new[] { 0, 0.5, 0 }, size = new[] { 12, 1, 12 }, color = "#a3a2a5", material = "smooth" },
            },
            scripts = new object[]
            {
                new
                {
                    id = "welcome",
                    name = "Welcome",
                    source = "-- The main map. Edit it in the builder like any other place.\n" +
                             "game.onPlayerJoin(function(player)\n" +
                             "  chat.system(\"Welcome to Retro Economy: Redux, \" .. player.name .. \"!\")\n" +
                             "end)\n",
                },
            },
        };
        return JsonSerializer.Serialize(doc);
    }

    public static Stream DefaultPlaceStream(string name = "Baseplate")
    {
        return new MemoryStream(Encoding.UTF8.GetBytes(DefaultPlaceJson(name)));
    }

    /// <summary>Returns null when the place looks right, otherwise a message for the uploader.</summary>
    public static string? Check(byte[] data)
    {
        if (data.Length == 0) return "The place file is empty.";
        if (data.Length > MaxBytes) return "The place file is larger than 8 MB.";
        JsonDocument doc;
        try
        {
            doc = JsonDocument.Parse(data, new JsonDocumentOptions { MaxDepth = 32 });
        }
        catch (Exception)
        {
            return "The place file is not valid JSON. Save it again from the RE:R builder.";
        }
        using (doc)
        {
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object) return "The place file must be a JSON object.";
            if (!root.TryGetProperty("format", out var format) || format.ValueKind != JsonValueKind.String || format.GetString() != Format)
                return "This is not an RE:R place file. Places are made in the RE:R builder.";
            if (!root.TryGetProperty("version", out var v) || v.ValueKind != JsonValueKind.Number || !v.TryGetInt32(out var version) || version < 1 || version > Version)
                return "This place was saved by a newer or unknown version of the builder.";
            if (root.TryGetProperty("parts", out var parts))
            {
                if (parts.ValueKind != JsonValueKind.Array) return "The place's parts must be a list.";
                if (parts.GetArrayLength() > MaxParts) return "The place has more than " + MaxParts + " parts.";
            }
            if (root.TryGetProperty("scripts", out var scripts))
            {
                if (scripts.ValueKind != JsonValueKind.Array) return "The place's scripts must be a list.";
                if (scripts.GetArrayLength() > MaxScripts) return "The place has more than " + MaxScripts + " scripts.";
                foreach (var s in scripts.EnumerateArray())
                {
                    if (s.ValueKind != JsonValueKind.Object || !s.TryGetProperty("source", out var source) || source.ValueKind != JsonValueKind.String)
                        return "Every script needs source text.";
                    if (Encoding.UTF8.GetByteCount(source.GetString()!) > MaxScriptBytes) return "A script is larger than 100 KB.";
                }
            }
        }
        return null;
    }

    public static async Task<byte[]> ReadAll(Stream stream)
    {
        using var ms = new MemoryStream();
        var buffer = new byte[81920];
        int read;
        while ((read = await stream.ReadAsync(buffer)) > 0)
        {
            ms.Write(buffer, 0, read);
            if (ms.Length > MaxBytes + 1) break; // stop reading early; Check() reports the size
        }
        return ms.ToArray();
    }
}
