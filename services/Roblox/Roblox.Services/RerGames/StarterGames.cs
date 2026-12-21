using System.Text.Json;
using Dapper;
using Roblox.Models.Assets;
using Type = Roblox.Models.Assets.Type;

namespace Roblox.Services;

/// <summary>
/// The RE:R starter games (place files in RerGames, listed in RerGames/games.json; made by RerGames/tools/make_games.js).
/// Each one is made once, owned by the site owner, next to the main map; rer_setting remembers which were made
/// ("starter_game:lava-obby"), so the owner can edit, rename or close a game afterwards and it stays that way.
/// </summary>
public class StarterGamesService : ServiceBase, IService
{
    private class GameEntry
    {
        public string file { get; set; } = "";
        public string name { get; set; } = "";
        public string description { get; set; } = "";
    }

    private static string LoadResource(string name)
    {
        using var stream = typeof(StarterGamesService).Assembly.GetManifestResourceStream("RerGames/" + name)
                           ?? throw new InvalidOperationException(name + " is not built into Roblox.Services");
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    }

    /// <summary>Makes the starter games that were not made yet. Returns how many were made.</summary>
    public async Task<int> EnsureStarterGames()
    {
        var ownerId = Configuration.OwnerUserId;
        if (ownerId == 0) return 0;
        var ownerExists = await db.QuerySingleOrDefaultAsync<long?>("SELECT id FROM \"user\" WHERE id = :id", new { id = ownerId });
        if (ownerExists == null) return 0;

        var entries = JsonSerializer.Deserialize<List<GameEntry>>(LoadResource("games.json")) ?? new();
        var made = 0;
        foreach (var entry in entries)
        {
            var key = "starter_game:" + entry.file;
            var known = await db.QuerySingleOrDefaultAsync<string?>("SELECT value FROM rer_setting WHERE key = :key", new { key });
            if (known != null) continue;
            try
            {
                var json = LoadResource(entry.file + ".json");
                var problem = RerPlace.Check(System.Text.Encoding.UTF8.GetBytes(json));
                if (problem != null)
                {
                    Console.WriteLine($"[warning] starter game {entry.file} is not a usable place: {problem}");
                    continue;
                }
                // Each game gets its own services, and its picture is drawn here (not in the background), so one
                // game's work can never share a database transaction with the next one.
                using var assets = ServiceProvider.GetOrCreate<AssetsService>(this);
                using var games = ServiceProvider.GetOrCreate<GamesService>(this);
                await using var content = new MemoryStream(System.Text.Encoding.UTF8.GetBytes(json));
                var place = await assets.CreateAsset(entry.name, entry.description, ownerId, CreatorType.User, ownerId, content,
                    Type.Place, Genre.All, ModerationStatus.ReviewApproved, DateTime.UtcNow, DateTime.UtcNow, 0, true);
                await games.CreateUniverse(place.assetId);
                await db.ExecuteAsync(
                    "INSERT INTO rer_setting (key, value, updated_at) VALUES (:key, :v, now()) ON CONFLICT (key) DO UPDATE SET value = :v, updated_at = now()",
                    new { key, v = place.assetId.ToString() });
                try
                {
                    await assets.RenderAssetAsync(place.assetId, Type.Place);
                }
                catch (Exception e)
                {
                    Console.WriteLine($"[warning] starter game {entry.file}: no picture yet: {e.Message}");
                }
                made++;
            }
            catch (Exception e)
            {
                Console.WriteLine($"[warning] starter game {entry.file} could not be made: {e.Message}");
            }
        }
        if (made > 0) Console.WriteLine("[info] made {0} starter games", made);
        return made;
    }

    public bool IsReusable() => false;
    public bool IsThreadSafe() => false;
}
